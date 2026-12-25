'use strict';
/**
 * persistencia.js — gravação confirmada do LcA-ERP no Supabase (2026-12-12).
 *
 * Diagnóstico profundo (item 2): o banco inteiro vive em memória, as
 * escritas respondiam sucesso antes de persistir e a gravação posterior
 * fazia upsert das tabelas inteiras a partir da foto em memória; a fila
 * desistia após 3 tentativas; restart/deploy nessa janela perdia escrita
 * já confirmada; exclusão só removendo do array ressuscitava após restart
 * (upsert não apaga linha no Supabase); uma segunda instância
 * sobrescreveria dados novos com a foto antiga dela.
 *
 * Correção incremental (sem redesenho total):
 *  (a) quem escreve pode AGUARDAR a confirmação (aguardarConfirmacao):
 *      sucesso só depois de persistido, ou erro claro para repetir com
 *      segurança (a idempotência de criação já publicada evita duplicar);
 *  (b) persiste por REGISTRO alterado: compara a memória com a foto do
 *      que já foi confirmado no Supabase e sobe só o que mudou;
 *  (c) exclusão vira DELETE real no Supabase — não ressuscita no restart;
 *  (d) a fila NÃO desiste em silêncio: falha fica registrada com contexto
 *      (tabela, registros, erro, tentativa) e retenta com backoff até
 *      gravar; tabela nenhuma fica "travada para sempre";
 *  (e) LIMITE RESTANTE — INSTÂNCIA ÚNICA: o estado de trabalho continua
 *      sendo a memória de UM processo. Rodar duas instâncias ao mesmo
 *      tempo continua proibido até o redesenho completo (escrita direto
 *      no banco por transação): a foto antiga da segunda instância pode
 *      sobrescrever dado novo da primeira nos registros que ela tocar.
 *      O diff por registro reduz o estrago (só sobe o que mudou naquela
 *      instância, nunca a tabela inteira), mas não elimina o risco.
 *      O servidor registra heartbeat em configuracoes_sistema e avisa
 *      alto no log se detectar outra instância viva (ver server).
 *  (f) TRAVA CONTRA FOTO VELHA (2026-12-12, item 5): nas tabelas
 *      críticas (opção tabelasProtegidas), antes de gravar um registro
 *      alterado/excluído a fila relê a linha atual no banco e faz merge
 *      em 3 vias (foto confirmada × banco × memória): campo que só o
 *      outro lado mudou é adotado (nada reverte em silêncio); campo que
 *      os dois lados mudaram para valores diferentes NÃO é sobrescrito
 *      — a escrita falha com conflito claro (503 para quem escreveu),
 *      a memória adota a versão do banco e repetir a operação já parte
 *      do dado atual. Id novo que já existe no banco (colisão de nextId
 *      entre instâncias) e exclusão de registro alterado pelo outro
 *      lado seguem a mesma regra. Isso não torna o sistema
 *      multi-instância (resta a janela entre conferir e gravar e os
 *      fluxos fora das tabelas protegidas), mas acaba com a perda
 *      silenciosa nos registros críticos. Ver
 *      docs/INSTANCIA_UNICA_E_CONFLITOS.md.
 *
 * id_config (log do Render 2026-12-12): configuracoes_sistema no banco
 * vivo tem a coluna id_config NOT NULL (com default de sequence). Linha
 * nova criada em memória nasce sem id_config; no upsert em lote o
 * PostgREST une as chaves de todas as linhas e a linha nova ia com
 * id_config NULL explícito — violava o NOT NULL e derrubava a gravação
 * da tabela inteira (chaves de idempotência não persistiam). Aqui as
 * linhas sem id_config sobem em lote separado, sem a coluna (o default
 * gera o valor), e o id gerado volta para a memória via select.
 */

const crypto = require('crypto');
// Tabelas legadas cujo id é UUID no banco vivo (nasceram assim; a
// conversão para bigint não se aplicou). Registro em memória com id
// numérico (criado por caminho antigo, ex.: pedido do bot de
// atendimento) envenenava a fila para sempre: todo retry falhava com
// "invalid input syntax for type uuid" e escrita confirmada ficava
// presa (reproduzido ao vivo em 2026-12-12, site_pedidos e
// gestao_lancamentos_contabeis com id "1"). Aqui o id inválido ganha
// UUID válido no próprio objeto em memória, com log alto do id antigo,
// e o registro persiste — nunca é descartado em silêncio.
const TABELAS_ID_UUID = new Set(['site_pedidos', 'gestao_lancamentos_contabeis']);
const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ATRASOS_RETRY_MS = [1000, 2000, 5000, 15000, 30000, 60000];
const TAMANHO_LOTE = 500;
// Trava de segurança contra exclusão em massa acidental (bug que esvazia
// um array apagaria a tabela no banco): acima disso a exclusão NÃO é
// aplicada, vira falha visível e só anda com liberação explícita do
// operador (PERSISTENCIA_PERMITIR_EXCLUSAO_EM_MASSA=1). Exclusões normais
// do ERP são de 1 registro (ou poucos, ex.: rollback de cadastro).
const EXCLUSAO_EM_MASSA_MIN = 100;

function erroSemChaveComposta(error) {
  const msg = String((error && error.message) || error || '');
  return (error && error.code === '42P10') || /no unique or exclusion constraint|ON CONFLICT specification/i.test(msg);
}
function erroSemColunaEmpresa(error) {
  const msg = String((error && error.message) || error || '');
  return /empresa_id/.test(msg) && /(column|schema cache|PGRST204|42703)/i.test(msg);
}
// Coluna que o código grava mas o schema vivo não tem (ex.: vendas.cliente
// — a coluna é cliente_nome; estoque.ultimo_ajuste; mov_estoque.saldo_apos,
// reproduzido ao vivo em 2026-12-12: uma venda do PDV envenenava a fila
// para sempre, porque todo retry mandava a coluna inexistente de novo).
// A coluna é removida do payload, o resto do registro persiste e o log
// avisa alto qual campo ficou de fora (correção é alinhar o código ou
// rodar a migração que cria a coluna).
function colunaDesconhecida(error) {
  const msg = String((error && error.message) || error || '');
  let m = msg.match(/Could not find the '([^']+)' column of/i);
  if (m) return m[1];
  m = msg.match(/column "?([a-zA-Z0-9_]+)"? of relation/i);
  if (m && /does not exist|42703/i.test(msg + ' ' + ((error && error.code) || ''))) return m[1];
  return null;
}

function criarPersistencia(opcoes) {
  const o = opcoes || {};
  const supabase = o.supabase;
  const tabelas = o.tabelas || [];
  const chaveConflito = o.chaveConflito || {};
  const chaveLegado = o.chaveLegado || {};
  const obterLinhas = o.obterLinhas; // (tabela) -> array em memória (referência viva)
  const prepararLinhas = o.prepararLinhas || ((tabela, linhas) => linhas); // normalizações 1:1
  const tabelasBloqueadas = o.tabelasBloqueadas || (() => new Set()); // falharam na carga: nunca gravar por cima
  const permitirExclusaoEmMassa = !!o.permitirExclusaoEmMassa;
  // Tabelas críticas com trava contra foto velha (ver cabeçalho, item f).
  const tabelasProtegidas = new Set(o.tabelasProtegidas || []);
  // Registro fora da trava mesmo em tabela protegida (ex.: heartbeat da
  // instância, que as duas instâncias escrevem de propósito no deploy).
  const registroForaDaTrava = o.registroForaDaTrava || (() => false);
  // Chaves de configuracoes_sistema cujo valor JSON é mapa mesclável
  // (versões/idempotência): os dois lados mexendo em chaves diferentes
  // do mapa não é conflito — mescla em vez de recusar.
  const chavesMesclaJSON = new Set(o.chavesMesclaJSON || []);
  const empresaPadrao = o.empresaPadrao || 1;
  const log = o.log || console;

  // foto: tabela -> Map(chave -> { json, valores }) do que o Supabase já
  // confirmou. Só avança depois de gravação confirmada — é ela que impede
  // foto antiga de sobrescrever dado novo e que revela as exclusões.
  const foto = new Map();
  const sujas = new Set();
  // Alias interno -> tabela real: pedidos_site e site_pedidos sao o MESMO
  // array em memoria, mas so site_pedidos (id UUID) e a tabela do banco;
  // marcar pedidos_site fazia upsert dos UUID na tabela legada bigint e
  // envenenava a fila para sempre (503 que gravava, 25/12).
  const ALIAS_TABELAS = { pedidos_site: 'site_pedidos' };
  const tabelasPorGeracao = new Map(); // geracao -> tabelas marcadas nela
  let geracao = 0; // sobe a cada marcarSujo; quem aguarda espera a sua geração
  let geracaoConfirmada = 0;
  let flushAtual = null;
  let timerRetry = null;
  let tentativasSeguidas = 0;
  let ultimaFalha = null;
  let ultimoSucessoEm = null;
  const avisosLegado = new Set(); // tabelas aguardando migração de chave composta
  const colunasInexistentes = new Map(); // tabela -> Set(colunas fora do schema vivo)
  const conflitosRecentes = []; // últimos conflitos de foto velha (visível em /api/status)
  let totalConflitos = 0;

  function camposChave(tabela) {
    return String(chaveConflito[tabela] || 'id').split(',').map(s => s.trim()).filter(Boolean);
  }
  function chaveDe(tabela, row) {
    if (!row || typeof row !== 'object') return null;
    const campos = camposChave(tabela);
    const valores = campos.map(c => row[c]);
    if (valores.some(v => v === null || v === undefined || v === '')) return null;
    return { texto: valores.map(v => String(v)).join('|'), valores };
  }

  // Remove duplicidades da chave de conflito dentro do lote (o Postgres
  // recusa upsert com a mesma chave duas vezes na mesma instrução). Na
  // chave legada (janela pré-sql/23) a linha da empresa 1 tem prioridade.
  function dedupePorChave(dados, conflito, preferirEmpresaPadrao) {
    if (!Array.isArray(dados) || !conflito || conflito === 'id') return dados;
    const chaves = conflito.split(',').map(s => s.trim()).filter(Boolean);
    const mapa = new Map();
    for (const r of dados) {
      if (!r || typeof r !== 'object') continue;
      const k = chaves.map(c => String(r[c] ?? '')).join('|');
      const atual = mapa.get(k);
      if (!atual) mapa.set(k, r);
      else if (preferirEmpresaPadrao) {
        if (Number(atual.empresa_id || empresaPadrao) !== empresaPadrao && Number(r.empresa_id || empresaPadrao) === empresaPadrao) mapa.set(k, r);
      } else mapa.set(k, r);
    }
    return [...mapa.values()];
  }

  // Upsert com os fallbacks da janela pré-migração (sql/23). Retorna
  // { error, data, enviados, legado } — `enviados` é o lote que de fato
  // foi gravado (na chave legada, linhas de outra empresa com a mesma
  // chave ficam de fora e NÃO podem avançar a foto).
  async function upsertComFallback(tabela, dados, conflito, conflitoLegado, retornar) {
    const executar = async (payload, conf) => {
      let q = supabase.from(tabela).upsert(payload, { onConflict: conf });
      if (retornar) q = q.select();
      const { data, error } = await q;
      return { data, error, enviados: Array.isArray(payload) ? payload : [payload], legado: false };
    };
    let payload = dedupePorChave(dados, conflito, false);
    // Colunas já descobertas fora do schema saem antes de mandar.
    const conhecidas = colunasInexistentes.get(tabela);
    if (conhecidas && conhecidas.size) {
      const lista = Array.isArray(payload) ? payload : [payload];
      payload = lista.map(r => { const c = { ...r }; conhecidas.forEach(col => delete c[col]); return c; });
      if (!Array.isArray(dados)) payload = payload[0];
    }
    let resultado = await executar(payload, conflito);
    // Coluna desconhecida nova: remove do payload e retenta (até 12),
    // em vez de envenenar a fila. Nunca remove campo da chave de conflito.
    for (let tentativa = 0; resultado.error && tentativa < 12; tentativa++) {
      const coluna = colunaDesconhecida(resultado.error);
      if (!coluna) break;
      const camposConflito = String(conflito || 'id').split(',').map(s => s.trim());
      if (camposConflito.includes(coluna)) break;
      if (!colunasInexistentes.has(tabela)) colunasInexistentes.set(tabela, new Set());
      colunasInexistentes.get(tabela).add(coluna);
      log.error(`[persistência] ${tabela}: coluna '${coluna}' não existe no schema vivo — gravando sem ela (o valor desse campo NÃO persiste). Alinhe o código ou rode a migração que cria a coluna.`);
      const lista = Array.isArray(payload) ? payload : [payload];
      payload = lista.map(r => { const c = { ...r }; delete c[coluna]; return c; });
      resultado = await executar(Array.isArray(dados) ? payload : payload[0], conflito);
    }
    if (resultado.error && conflitoLegado && conflitoLegado !== conflito && erroSemChaveComposta(resultado.error)) {
      // Isolamento (2026-12-14): sem a constraint composta (sql/23), a
      // chave legada global sobrescreveria a linha de OUTRA empresa.
      // Só a empresa padrão grava na chave legada; linha de outra
      // empresa NÃO é enviada — vira falha visível (503 limpo para
      // quem escreveu) até a sql/23 rodar. Nunca sobrescreve vizinho.
      const listaLegado = Array.isArray(dados) ? dados : [dados];
      const soPadrao = listaLegado.filter(r => {
        const emp = Number(r && r.empresa_id);
        return !Number.isFinite(emp) || emp <= 0 || emp === empresaPadrao;
      });
      const outras = listaLegado.length - soPadrao.length;
      if (outras > 0) {
        log.error(`[persistência] ${tabela}: constraint composta (${conflito}) ausente e ${outras} linha(s) de outra empresa NÃO foram gravadas na chave legada global para não sobrescrever outra empresa — rode sql/23-multinegocio-chaves.sql no Supabase do ERP.`);
      }
      if (!soPadrao.length) {
        return { data: null, enviados: [], legado: false,
          error: { code: 'SQL23_PENDENTE', message: 'chave composta ausente: rode sql/23-multinegocio-chaves.sql' } };
      }
      log.warn(`[persistência] ${tabela}: constraint composta (${conflito}) ainda não existe — rode sql/23-multinegocio-chaves.sql no Supabase. Gravando só linhas da empresa padrão com a chave legada (${conflitoLegado}) nesta janela.`);
      payload = dedupePorChave(soPadrao, conflitoLegado, true);
      resultado = await executar(payload, conflitoLegado);
      resultado.legado = true;
      if (outras > 0 && !resultado.error) {
        resultado = { data: resultado.data, enviados: resultado.enviados, legado: true,
          error: { code: 'SQL23_PENDENTE', message: 'linhas de outra empresa aguardando sql/23-multinegocio-chaves.sql' } };
      }
    }
    if (resultado.error && erroSemColunaEmpresa(resultado.error)) {
      // Sem coluna empresa_id, gravar linha de outra empresa misturaria
      // os dados: só a empresa padrão segue; o resto falha visível.
      const listaBruta = Array.isArray(payload) ? payload : [payload];
      const soPadrao2 = listaBruta.filter(r => {
        const emp = Number(r && r.empresa_id);
        return !Number.isFinite(emp) || emp <= 0 || emp === empresaPadrao;
      });
      if (!soPadrao2.length) {
        log.error(`[persistência] ${tabela}: coluna empresa_id ausente e nenhuma linha da empresa padrão — nada gravado para não misturar empresas. Rode sql/23-multinegocio-chaves.sql.`);
        return { data: null, enviados: [], legado: false,
          error: { code: 'SQL23_PENDENTE', message: 'coluna empresa_id ausente: rode sql/23-multinegocio-chaves.sql' } };
      }
      log.warn(`[persistência] ${tabela}: coluna empresa_id ausente — rode sql/23-multinegocio-chaves.sql no Supabase. Gravando sem empresa_id nesta janela.`);
      const lista = soPadrao2;
      const semEmpresa = lista.map(r => { const c = { ...r }; delete c.empresa_id; return c; });
      const conf = (conflitoLegado || conflito || 'id').split(',').map(s => s.trim()).filter(c => c && c !== 'empresa_id').join(',') || 'id';
      const lote = dedupePorChave(semEmpresa, conf, true);
      resultado = await executar(Array.isArray(dados) ? lote : lote[0], conf);
      resultado.legado = true;
    }
    return resultado;
  }

  async function apagarRegistros(tabela, excluidos) {
    const campos = camposChave(tabela);
    if (campos.length === 1) {
      const campo = campos[0];
      for (let i = 0; i < excluidos.length; i += 200) {
        const valores = excluidos.slice(i, i + 200).map(e => e.valores[0]);
        const { error } = await supabase.from(tabela).delete().in(campo, valores);
        if (error) return { error };
      }
      return { error: null };
    }
    // Chave composta: um delete por registro (são poucos: config/login/prefs).
    for (const e of excluidos) {
      let q = supabase.from(tabela).delete();
      campos.forEach((c, idx) => { q = q.eq(c, e.valores[idx]); });
      let { error } = await q;
      if (error && erroSemColunaEmpresa(error)) {
        // Janela pré-sql/23: sem a coluna empresa_id, apaga pela chave legada.
        let q2 = supabase.from(tabela).delete();
        campos.filter(c => c !== 'empresa_id').forEach((c) => { q2 = q2.eq(c, e.valores[campos.indexOf(c)]); });
        ({ error } = await q2);
      }
      if (error) return { error };
    }
    return { error: null };
  }

  // Foto inicial a partir do que foi carregado do Supabase no boot.
  function registrarFotoInicial() {
    for (const tabela of tabelas) {
      const linhas = obterLinhas(tabela) || [];
      const payload = prepararLinhas(tabela, linhas.slice());
      const mapa = new Map();
      payload.forEach((row) => {
        const k = chaveDe(tabela, row);
        if (k) mapa.set(k.texto, { json: JSON.stringify(row), valores: k.valores });
      });
      foto.set(tabela, mapa);
    }
    geracaoConfirmada = geracao;
  }

  // Linhas gravadas por fora da fila (upsert direto aguardado, ex.:
  // cadastro público de empresa) entram na foto confirmada: sem isso o
  // próximo flush tratava o registro recém-gravado como "novo que já
  // existe no banco" (conflito/adocao) e o saveDB de todas as tabelas
  // podia desfazer o cadastro em deploy sobreposto.
  function registrarConfirmados(tabela, linhas) {
    const fotoTabela = foto.get(tabela) || new Map();
    foto.set(tabela, fotoTabela);
    const payload = prepararLinhas(tabela, (linhas || []).slice());
    for (const row of payload) {
      const k = chaveDe(tabela, row);
      if (k) fotoTabela.set(k.texto, { json: JSON.stringify(row), valores: k.valores });
    }
  }

  // Linhas apagadas por fora da fila (delete direto aguardado, ex.:
  // limpeza total/excluir empresa) saem da foto confirmada: sem isso
  // o próximo flush enxergava exclusão em massa já feita no banco,
  // batia na trava anti-massa e a fila ficava falhando/retentando.
  function registrarExcluidosConfirmados(tabela, linhas) {
    const fotoTabela = foto.get(tabela);
    if (!fotoTabela) return;
    const payload = prepararLinhas(tabela, (linhas || []).slice());
    for (const row of payload) {
      const k = chaveDe(tabela, row);
      if (k) fotoTabela.delete(k.texto);
    }
  }

  function marcarSujo(lista) {
    const alvo = (Array.isArray(lista) && lista.length ? lista : tabelas)
      .map(t => ALIAS_TABELAS[t] || t);
    alvo.forEach(t => sujas.add(t));
    geracao++;
    tabelasPorGeracao.set(geracao, [...new Set(alvo)]);
    if (tabelasPorGeracao.size > 200) tabelasPorGeracao.delete(tabelasPorGeracao.keys().next().value);
    void flush();
    return geracao;
  }
  // Tabelas marcadas entre duas geracoes: a rota so responde 503 por
  // falha nas tabelas que ELA tocou; falha antiga de outra tabela nao
  // transforma salvamento confirmado em 503 (nem sucesso falso).
  function tabelasEntreGeracoes(inicio, fim) {
    const out = new Set();
    for (let g = inicio + 1; g <= fim; g++) (tabelasPorGeracao.get(g) || []).forEach(t => out.add(t));
    return out;
  }

  // Fidelidade: o banco vivo tem índice único ux_fidelidade_cliente
  // (cliente_id). Duas linhas em memória para o mesmo cliente (ex.:
  // cliente recriado reusando id, ou criação duplicada) derrubavam o
  // upsert por id com duplicate key e travavam a fila. Funde as
  // duplicadas em memória mantendo os maiores pontos/gasto (não perde
  // ponto de ninguém) e loga alto.
  function fundirFidelidadeDuplicada(linhas) {
    const porCliente = new Map();
    for (let i = linhas.length - 1; i >= 0; i--) {
      const r = linhas[i];
      if (!r || typeof r !== 'object' || r.cliente_id === null || r.cliente_id === undefined) continue;
      const k = String(r.cliente_id);
      const mantida = porCliente.get(k);
      if (!mantida) { porCliente.set(k, r); continue; }
      for (const campo of ['pontos_total', 'pontos_disponiveis', 'pontos_resgatados', 'valor_total_gasto']) {
        mantida[campo] = Math.max(Number(mantida[campo] || 0), Number(r[campo] || 0));
      }
      log.error(`[persistência] fidelidade: linhas duplicadas para cliente_id ${k} (ids ${mantida.id} e ${r.id}) fundidas mantendo os maiores pontos; a duplicada saiu da memória.`);
      linhas.splice(i, 1);
    }
  }

  // Recuperação do duplicate key de fidelidade: a linha já existe no
  // banco com OUTRO id (memória divergiu do banco). Adota o id real do
  // banco no objeto em memória e devolve true para retentar o upsert —
  // o registro persiste atualizando a linha certa, sem descartar dado.
  async function recuperarFidelidade(lote) {
    let recuperou = false;
    for (const entrada of lote) {
      const v = entrada[1];
      if (!v.row || v.row.cliente_id === null || v.row.cliente_id === undefined) continue;
      try {
        const { data, error } = await supabase.from('fidelidade').select('id,cliente_id').eq('cliente_id', v.row.cliente_id).maybeSingle();
        if (!error && data && String(data.id) !== String(v.row.id)) {
          log.error(`[persistência] fidelidade: cliente_id ${v.row.cliente_id} já existia no banco com id ${data.id}; memória tinha id ${v.row.id}. Adotando o id do banco e retentando.`);
          if (v.memoria && typeof v.memoria === 'object') v.memoria.id = data.id;
          v.row = { ...v.row, id: data.id };
          v.json = JSON.stringify(v.row);
          v.valores = [data.id];
          entrada[0] = String(data.id);
          recuperou = true;
        }
      } catch (e) { /* sem recuperação: a falha original segue visível */ }
    }
    return recuperou;
  }


  // ===== TRAVA CONTRA FOTO VELHA (merge em 3 vias) =====
  // atualizado_em/updated_at são metadado de escrita: divergência só
  // neles nunca é conflito nem reverte dado.
  const CAMPOS_IGNORADOS_TRAVA = new Set(['atualizado_em', 'updated_at']);
  function canonico(v) {
    if (Array.isArray(v)) return '[' + v.map(canonico).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonico(v[k])).join(',') + '}';
    }
    return JSON.stringify(v === undefined ? null : v);
  }
  // Igualdade tolerante às conversões do banco: número × texto numérico
  // (aberta_por é text e a memória guarda número), numeric arredondado
  // na escala da coluna, timestamptz com fuso × ISO com Z, date ×
  // datetime do mesmo dia, booleano × 'true'/'false', null × ausente.
  function valoresIguais(a, b) {
    if (a === null || a === undefined) return b === null || b === undefined;
    if (b === null || b === undefined) return false;
    if (typeof a === 'object' || typeof b === 'object') return canonico(a) === canonico(b);
    if (typeof a === 'boolean' || typeof b === 'boolean') return String(a) === String(b);
    const na = typeof a === 'number' ? a : (/^-?\d+(\.\d+)?$/.test(String(a).trim()) ? Number(a) : NaN);
    const nb = typeof b === 'number' ? b : (/^-?\d+(\.\d+)?$/.test(String(b).trim()) ? Number(b) : NaN);
    if (Number.isFinite(na) && Number.isFinite(nb)) return Math.abs(na - nb) <= 0.0011;
    const sa = String(a); const sb = String(b);
    if (sa === sb) return true;
    const dataSo = /^\d{4}-\d{2}-\d{2}$/;
    if (dataSo.test(sa) && sb.startsWith(sa)) return true;
    if (dataSo.test(sb) && sa.startsWith(sb)) return true;
    if (/^\d{4}-\d{2}-\d{2}T/.test(sa) && /^\d{4}-\d{2}-\d{2}T/.test(sb)) {
      const ta = Date.parse(sa); const tb = Date.parse(sb);
      if (Number.isFinite(ta) && Number.isFinite(tb)) return Math.abs(ta - tb) <= 1000;
    }
    return false;
  }
  function linhasIguaisTrava(tabela, x, y) {
    const desconhecidas = colunasInexistentes.get(tabela) || new Set();
    const campos = new Set([...Object.keys(x || {}), ...Object.keys(y || {})]);
    for (const campo of campos) {
      if (CAMPOS_IGNORADOS_TRAVA.has(campo) || desconhecidas.has(campo)) continue;
      if (!(campo in (y || {}))) continue; // coluna que o banco não devolve não compara
      if (!valoresIguais((x || {})[campo], y[campo])) return false;
    }
    return true;
  }
  function registrarConflito(tabela, chave, detalhe) {
    totalConflitos++;
    conflitosRecentes.push({ em: new Date().toISOString(), tabela, chave, detalhe });
    while (conflitosRecentes.length > 10) conflitosRecentes.shift();
    log.error(`[persistência] CONFLITO em ${tabela} (${chave}): ${detalhe} Nada foi sobrescrito; a memória adotou a versão do banco — confira e repita a operação se ainda fizer sentido.`);
  }
  // Adota a linha do banco na memória (mesmo objeto, referências vivas
  // continuam válidas) e na foto: a próxima escrita parte do dado atual.
  function adotarLinhaDoBanco(tabela, fotoTabela, chave, memoria, linhaBanco) {
    if (memoria && typeof memoria === 'object') {
      for (const k of Object.keys(memoria)) delete memoria[k];
      Object.assign(memoria, JSON.parse(JSON.stringify(linhaBanco)));
    }
    const preparada = prepararLinhas(tabela, [JSON.parse(JSON.stringify(linhaBanco))])[0];
    fotoTabela.set(chave, { json: JSON.stringify(preparada), valores: chaveDe(tabela, preparada).valores });
  }
  // Relê no banco as linhas alteradas/excluídas de uma tabela protegida.
  // Retorna Map(chave -> linha do banco) ou { erro }.
  async function relerLinhasDoBanco(tabela, chavesValores) {
    const campos = camposChave(tabela);
    const mapa = new Map();
    for (let i = 0; i < chavesValores.length; i += 200) {
      const lote = chavesValores.slice(i, i + 200);
      const { data, error } = await supabase.from(tabela).select('*').in(campos[0], lote.map(v => v[0]));
      if (error) return { erro: error };
      for (const linha of data || []) {
        // Janela pré-sql/23: sem empresa_id no banco, a linha legada é
        // da empresa padrão para fins de comparação.
        const copia = { ...linha };
        if (campos.includes('empresa_id') && (copia.empresa_id === null || copia.empresa_id === undefined)) copia.empresa_id = empresaPadrao;
        const k = chaveDe(tabela, copia);
        if (k) mapa.set(k.texto, copia);
      }
    }
    return { mapa };
  }
  // Merge em 3 vias dos alterados/excluídos. Devolve as listas já
  // filtradas (conflitos saem da gravação e viram falha clara) ou null
  // se a releitura falhou (não grava no escuro: falha + retry).
  async function conferirTravaFotoVelha(tabela, linhas, fotoTabela, alterados, excluidos, falhas) {
    const relevantesAlterados = alterados.filter(([, v]) => !registroForaDaTrava(tabela, v.row));
    const relevantesExcluidos = excluidos.filter(e => {
      const antes = fotoTabela.get(e.texto);
      return !registroForaDaTrava(tabela, antes ? JSON.parse(antes.json) : {});
    });
    if (!relevantesAlterados.length && !relevantesExcluidos.length) return { alterados, excluidos };
    const chavesValores = [
      ...relevantesAlterados.map(([, v]) => v.valores),
      ...relevantesExcluidos.map(e => e.valores)
    ];
    const { mapa, erro } = await relerLinhasDoBanco(tabela, chavesValores);
    if (erro) {
      falhas.push({ tabela, registros: chavesValores.length, operacao: 'conferir', erro: 'não foi possível conferir a versão atual no banco antes de gravar: ' + (erro.message || String(erro)) });
      sujas.add(tabela);
      return null;
    }
    const desconhecidas = colunasInexistentes.get(tabela) || new Set();
    const camposChaveSet = new Set(camposChave(tabela));
    const foraAlterados = new Set();
    const foraExcluidos = new Set();
    let conflitos = 0;
    for (const [chave, v] of relevantesAlterados) {
      const antes = fotoTabela.get(chave);
      const fotoRow = antes ? JSON.parse(antes.json) : null;
      const bancoRow = mapa.get(chave) || null;
      if (!bancoRow) {
        if (fotoRow) {
          // Excluído pelo outro lado enquanto editávamos aqui:
          // recriar ressuscitaria o registro. Adota a exclusão.
          conflitos++;
          registrarConflito(tabela, chave, 'o registro foi excluído no banco por outra instância/tela enquanto era editado aqui.');
          const idx = linhas.indexOf(v.memoria);
          if (idx >= 0) linhas.splice(idx, 1);
          fotoTabela.delete(chave);
          foraAlterados.add(chave);
        }
        continue; // novo de verdade: grava
      }
      if (!fotoRow) {
        // Id novo aqui, mas já existe no banco (colisão entre
        // instâncias ou retry de escrita já confirmada).
        if (linhasIguaisTrava(tabela, v.row, bancoRow)) {
          adotarLinhaDoBanco(tabela, fotoTabela, chave, v.memoria, bancoRow); // já estava gravado: idempotente
        } else {
          conflitos++;
          registrarConflito(tabela, chave, 'já existe no banco um registro diferente com a mesma chave (criado por outra instância/tela).');
          adotarLinhaDoBanco(tabela, fotoTabela, chave, v.memoria, bancoRow);
        }
        foraAlterados.add(chave);
        continue;
      }
      // Existente nos três lados: campo a campo.
      const campos = new Set([...Object.keys(fotoRow), ...Object.keys(v.row), ...Object.keys(bancoRow)]);
      const camposConflito = [];
      const camposAdotar = [];
      for (const campo of campos) {
        if (CAMPOS_IGNORADOS_TRAVA.has(campo) || camposChaveSet.has(campo) || desconhecidas.has(campo)) continue;
        if (!(campo in bancoRow)) continue;
        const mudouBanco = !valoresIguais(fotoRow[campo], bancoRow[campo]);
        if (!mudouBanco) continue;
        const mudouAqui = !valoresIguais(fotoRow[campo], v.row[campo]);
        if (!mudouAqui) { camposAdotar.push(campo); continue; }
        if (valoresIguais(v.row[campo], bancoRow[campo])) continue; // os dois chegaram ao mesmo valor
        // Mapa JSON mesclável (versões/idempotência): une as chaves.
        if (campo === 'valor' && tabela === 'configuracoes_sistema' && chavesMesclaJSON.has(String(v.row.chave || ''))) {
          try {
            const mapaBanco = JSON.parse(bancoRow.valor || '{}');
            const mapaAqui = JSON.parse(v.row.valor || '{}');
            if (mapaBanco && mapaAqui && typeof mapaBanco === 'object' && typeof mapaAqui === 'object'
                && !Array.isArray(mapaBanco) && !Array.isArray(mapaAqui)) {
              const mesclado = { ...mapaBanco };
              for (const [k, valorAqui] of Object.entries(mapaAqui)) {
                const valorBanco = mesclado[k];
                mesclado[k] = (typeof valorAqui === 'number' && typeof valorBanco === 'number')
                  ? Math.max(valorAqui, valorBanco) : valorAqui;
              }
              v.row = { ...v.row, valor: JSON.stringify(mesclado) };
              if (v.memoria && typeof v.memoria === 'object') v.memoria.valor = v.row.valor;
              v.json = JSON.stringify(v.row);
              continue;
            }
          } catch (e) { /* JSON ilegível: cai no conflito abaixo */ }
        }
        camposConflito.push(campo);
      }
      if (camposConflito.length) {
        conflitos++;
        registrarConflito(tabela, chave, 'o registro foi alterado no banco por outra instância/tela nos mesmos campos (' + camposConflito.join(', ') + ').');
        adotarLinhaDoBanco(tabela, fotoTabela, chave, v.memoria, bancoRow);
        foraAlterados.add(chave);
        continue;
      }
      // Sem conflito: adota o que só o banco mudou (nunca reverte) e
      // grava o que só aqui mudou, já sobre a versão atual.
      for (const campo of camposAdotar) {
        v.row = { ...v.row, [campo]: bancoRow[campo] };
        if (v.memoria && typeof v.memoria === 'object') v.memoria[campo] = bancoRow[campo];
      }
      if (camposAdotar.length) v.json = JSON.stringify(v.row);
    }
    for (const e of relevantesExcluidos) {
      const bancoRow = mapa.get(e.texto) || null;
      if (!bancoRow) continue; // já não existe: exclusão idempotente
      const antes = fotoTabela.get(e.texto);
      const fotoRow = antes ? JSON.parse(antes.json) : {};
      if (linhasIguaisTrava(tabela, fotoRow, bancoRow)) continue;
      conflitos++;
      registrarConflito(tabela, e.texto, 'o registro foi alterado no banco por outra instância/tela e a exclusão daqui não foi aplicada.');
      linhas.push(JSON.parse(JSON.stringify(bancoRow)));
      adotarLinhaDoBanco(tabela, fotoTabela, e.texto, linhas[linhas.length - 1], bancoRow);
      foraExcluidos.add(e.texto);
    }
    if (conflitos) {
      falhas.push({
        tabela, registros: conflitos, operacao: 'conflito',
        erro: conflitos + ' registro(s) alterado(s) por outra instância/tela ao mesmo tempo — nada foi sobrescrito e a tela já está com a versão atual do banco. Confira o registro e repita a operação se ainda fizer sentido.'
      });
    }
    return {
      alterados: alterados.filter(([k]) => !foraAlterados.has(k)),
      excluidos: excluidos.filter(e => !foraExcluidos.has(e.texto))
    };
  }

  async function gravarTabela(tabela, falhas) {
    const linhas = obterLinhas(tabela) || [];
    if (tabela === 'fidelidade') fundirFidelidadeDuplicada(linhas);
    // Tabela de id UUID: id numérico/inválido em memória ganha UUID
    // válido (ver TABELAS_ID_UUID) em vez de travar a fila para sempre.
    if (TABELAS_ID_UUID.has(tabela)) {
      for (const r of linhas) {
        if (r && typeof r === 'object' && !REGEX_UUID.test(String(r.id || ''))) {
          const antigo = r.id;
          r.id = crypto.randomUUID();
          log.error(`[persistência] ${tabela}: id inválido para uuid (${JSON.stringify(antigo)}) convertido para ${r.id} para poder persistir; nenhum dado descartado.`);
        }
      }
    }
    // Registro em tabela de id sem id: gera o próximo (mesma regra do
    // nextId do servidor) em vez de mandar id NULL para o banco.
    if (camposChave(tabela).join(',') === 'id' && !TABELAS_ID_UUID.has(tabela)) {
      let maior = 0;
      for (const r of linhas) { const n = Number(r && r.id); if (Number.isFinite(n) && n > maior) maior = n; }
      for (const r of linhas) {
        if (r && typeof r === 'object' && (r.id === null || r.id === undefined || r.id === '')) {
          r.id = ++maior;
          log.warn(`[persistência] ${tabela}: registro sem id ganhou id ${r.id} para poder persistir.`);
        }
      }
    }
    const payload = prepararLinhas(tabela, linhas.slice());
    const fotoTabela = foto.get(tabela) || new Map();
    foto.set(tabela, fotoTabela);
    const atuais = new Map();
    payload.forEach((row, i) => {
      const k = chaveDe(tabela, row);
      if (!k) { log.warn(`[persistência] ${tabela}: registro sem chave (${camposChave(tabela).join(',')}) ignorado na gravação.`); return; }
      if (atuais.has(k.texto)) log.warn(`[persistência] ${tabela}: chave duplicada em memória (${k.texto}); vale o último registro.`);
      atuais.set(k.texto, { json: JSON.stringify(row), valores: k.valores, row, memoria: linhas[i] });
    });
    let alterados = [...atuais.entries()].filter(([k, v]) => {
      const antes = fotoTabela.get(k);
      return !antes || antes.json !== v.json;
    });
    let excluidos = [...fotoTabela.entries()]
      .filter(([k]) => !atuais.has(k))
      // Chave inválida para uuid nunca existiu no banco (foi convertida
      // acima): excluir por ela falharia e travaria a fila de novo.
      .filter(([k, v]) => {
        if (TABELAS_ID_UUID.has(tabela) && !REGEX_UUID.test(String(v.valores[0] || ''))) {
          log.warn(`[persistência] ${tabela}: exclusão da chave inválida ${k} ignorada (registro convertido para UUID, nunca existiu no banco com esse id).`);
          fotoTabela.delete(k);
          return false;
        }
        return true;
      })
      .map(([k, v]) => ({ texto: k, valores: v.valores }));

    // (f) Trava contra foto velha nas tabelas críticas: relê o banco
    // e faz merge em 3 vias antes de gravar (ver conferirTravaFotoVelha).
    if (tabelasProtegidas.has(tabela) && (alterados.length || excluidos.length)) {
      const conferido = await conferirTravaFotoVelha(tabela, linhas, fotoTabela, alterados, excluidos, falhas);
      if (!conferido) return; // releitura falhou: não grava no escuro
      alterados = conferido.alterados;
      excluidos = conferido.excluidos;
    }

    // (b) Upsert só dos registros alterados/novos.
    let pendenteLegado = false;
    if (alterados.length) {
      // id_config: linhas novas de configuracoes_sistema sobem sem a
      // coluna (default da sequence gera) e recebem o id de volta.
      const grupos = tabela === 'configuracoes_sistema'
        ? [alterados.filter(([, v]) => v.row.id_config !== null && v.row.id_config !== undefined),
           alterados.filter(([, v]) => v.row.id_config === null || v.row.id_config === undefined)]
        : [alterados];
      for (const grupo of grupos) {
        if (!grupo.length) continue;
        const semIdConfig = tabela === 'configuracoes_sistema' && grupo === grupos[1];
        for (let i = 0; i < grupo.length; i += TAMANHO_LOTE) {
          const lote = grupo.slice(i, i + TAMANHO_LOTE);
          const dados = lote.map(([, v]) => {
            if (!semIdConfig) return v.row;
            const c = { ...v.row }; delete c.id_config; return c;
          });
          let resultado = await upsertComFallback(
            tabela, dados.length === 1 && semIdConfig ? dados[0] : dados,
            chaveConflito[tabela] || 'id', chaveLegado[tabela], semIdConfig);
          if (resultado.error && tabela === 'fidelidade' && /duplicate key|ux_fidelidade/i.test(String(resultado.error.message || resultado.error))) {
            if (await recuperarFidelidade(lote)) {
              const dadosRetry = lote.map(([, v]) => v.row);
              resultado = await upsertComFallback(tabela, dadosRetry, chaveConflito[tabela] || 'id', chaveLegado[tabela], false);
            }
          }
          if (resultado.error) {
            falhas.push({ tabela, registros: lote.length, operacao: 'gravar', chaves: lote.slice(0, 5).map(([k]) => k), erro: resultado.error.message || String(resultado.error) });
            sujas.add(tabela);
            return; // não tenta excluir com a gravação falhando
          }
          const enviados = new Set((resultado.enviados || []).map(r => {
            const k = chaveDe(tabela, r); return k ? k.texto : null;
          }).filter(Boolean));
          // Devolve o id_config gerado para a memória e para a foto.
          const gerados = new Map();
          if (semIdConfig && Array.isArray(resultado.data)) {
            for (const r of resultado.data) {
              const k = chaveDe(tabela, r);
              if (k && r.id_config !== null && r.id_config !== undefined) gerados.set(k.texto, r.id_config);
            }
          }
          for (const [k, v] of lote) {
            if (!enviados.has(k)) { pendenteLegado = true; continue; }
            if (gerados.has(k)) {
              if (v.memoria && typeof v.memoria === 'object') v.memoria.id_config = gerados.get(k);
              v.row = { ...v.row, id_config: gerados.get(k) };
              v.json = JSON.stringify(v.row);
            }
            fotoTabela.set(k, { json: v.json, valores: v.valores });
          }
          if (resultado.legado && pendenteLegado) {
            avisosLegado.add(tabela);
            log.warn(`[persistência] ${tabela}: parte dos registros aguarda a migração sql/23 (chave composta) para persistir; retentando em segundo plano.`);
          }
        }
      }
    }

    // (c) Exclusão vira DELETE real.
    if (excluidos.length) {
      if (!permitirExclusaoEmMassa && excluidos.length >= EXCLUSAO_EM_MASSA_MIN && excluidos.length > fotoTabela.size / 2) {
        const erro = `exclusão em massa bloqueada (${excluidos.length} de ${fotoTabela.size} registros) — se foi intencional, defina PERSISTENCIA_PERMITIR_EXCLUSAO_EM_MASSA=1 e reinicie`;
        log.error(`[persistência] ${tabela}: ${erro}.`);
        falhas.push({ tabela, registros: excluidos.length, operacao: 'excluir', erro });
        sujas.add(tabela);
        return;
      }
      const { error } = await apagarRegistros(tabela, excluidos);
      if (error) {
        falhas.push({ tabela, registros: excluidos.length, operacao: 'excluir', erro: error.message || String(error) });
        sujas.add(tabela);
        return;
      }
      excluidos.forEach(e => fotoTabela.delete(e.texto));
    }
    if (pendenteLegado) sujas.add(tabela); // retenta depois da migração, sem bloquear quem escreveu
  }

  async function flushInterno() {
    const falhas = [];
    const bloqueadas = tabelasBloqueadas();
    const lote = [...sujas];
    sujas.clear();
    for (const tabela of lote) {
      if (bloqueadas.has(tabela)) {
        // Tabela que falhou na carga do boot: a memória está vazia/incompleta
        // e gravar por cima destruiria o banco. Não grava, avisa, e o
        // próximo save tenta de novo (depois de restart com carga OK).
        log.warn(`[persistência] ${tabela}: tabela com erro na carga inicial — gravação suspensa para não sobrescrever o banco. Reinicie após corrigir a causa (ver /api/status).`);
        continue;
      }
      try {
        await gravarTabela(tabela, falhas);
      } catch (e) {
        falhas.push({ tabela, registros: 0, operacao: 'gravar', erro: (e && e.message) || String(e) });
        sujas.add(tabela);
      }
    }
    if (falhas.length) {
      tentativasSeguidas++;
      ultimaFalha = { em: new Date().toISOString(), tentativa: tentativasSeguidas, falhas };
      for (const f of falhas) {
        log.error(`[persistência] FALHA ao ${f.operacao} ${f.tabela} (${f.registros} registro(s)), tentativa ${tentativasSeguidas}: ${f.erro}. Retentando automaticamente — nada foi dado como salvo.`);
      }
      agendarRetry();
    } else {
      if (tentativasSeguidas > 0) log.log('[persistência] gravação recuperada após ' + tentativasSeguidas + ' tentativa(s) com falha.');
      tentativasSeguidas = 0;
      ultimoSucessoEm = new Date().toISOString();
      if (sujas.size) agendarRetry(60000); // pendência legada (pré-sql/23): ritmo lento
    }
    return { ok: falhas.length === 0, falhas };
  }

  function agendarRetry(atrasoMs) {
    if (timerRetry) return;
    const atraso = atrasoMs || ATRASOS_RETRY_MS[Math.min(tentativasSeguidas - 1, ATRASOS_RETRY_MS.length - 1)] || 60000;
    timerRetry = setTimeout(() => { timerRetry = null; void flush(); }, atraso);
    if (timerRetry.unref) timerRetry.unref();
  }

  // Um flush por vez; quem chega durante espera o mesmo e, se marcou
  // sujeira nova no caminho, roda mais uma rodada até cobrir a geração.
  function flush() {
    if (flushAtual) return flushAtual;
    flushAtual = (async () => {
      let resultado = { ok: true, falhas: [] };
      do {
        const alvo = geracao;
        resultado = await flushInterno();
        if (resultado.ok) geracaoConfirmada = Math.max(geracaoConfirmada, alvo);
      } while (resultado.ok && sujas.size && geracao > geracaoConfirmada);
      return resultado;
    })().finally(() => { flushAtual = null; });
    return flushAtual;
  }

  // (a) Aguarda a geração pedida estar confirmada no Supabase. Falha ou
  // timeout = { ok:false } para a rota responder erro claro (503) em vez
  // de sucesso falso; a fila continua retentando em segundo plano.
  async function aguardarConfirmacao(geracaoAlvo, timeoutMs) {
    const alvo = geracaoAlvo === undefined ? geracao : geracaoAlvo;
    if (geracaoConfirmada >= alvo && !sujas.size) return { ok: true, falhas: [] };
    const limite = timeoutMs || 10000;
    let timer = null;
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve({ ok: false, timeout: true, falhas: ultimaFalha ? ultimaFalha.falhas : [] }), limite); });
    try {
      const resultado = await Promise.race([flush(), timeout]);
      if (resultado.ok && geracaoConfirmada < alvo) return aguardarConfirmacao(alvo, limite);
      return resultado;
    } finally { clearTimeout(timer); }
  }

  function estado() {
    return {
      pendentes: [...sujas],
      tentativas_seguidas: tentativasSeguidas,
      ultima_falha: ultimaFalha,
      ultimo_sucesso_em: ultimoSucessoEm,
      aguardando_migracao_chave_composta: [...avisosLegado],
      conflitos_foto_velha: { total: totalConflitos, recentes: conflitosRecentes.slice() }
    };
  }

  return { registrarFotoInicial, registrarConfirmados, registrarExcluidosConfirmados, marcarSujo, flush, aguardarConfirmacao, estado, upsertComFallback, tabelasEntreGeracoes, geracaoAtual: () => geracao };
}

module.exports = { criarPersistencia };
