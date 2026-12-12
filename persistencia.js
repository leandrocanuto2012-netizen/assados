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
  const empresaPadrao = o.empresaPadrao || 1;
  const log = o.log || console;

  // foto: tabela -> Map(chave -> { json, valores }) do que o Supabase já
  // confirmou. Só avança depois de gravação confirmada — é ela que impede
  // foto antiga de sobrescrever dado novo e que revela as exclusões.
  const foto = new Map();
  const sujas = new Set();
  let geracao = 0; // sobe a cada marcarSujo; quem aguarda espera a sua geração
  let geracaoConfirmada = 0;
  let flushAtual = null;
  let timerRetry = null;
  let tentativasSeguidas = 0;
  let ultimaFalha = null;
  let ultimoSucessoEm = null;
  const avisosLegado = new Set(); // tabelas aguardando migração de chave composta
  const colunasInexistentes = new Map(); // tabela -> Set(colunas fora do schema vivo)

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
      log.warn(`[persistência] ${tabela}: constraint composta (${conflito}) ainda não existe — rode sql/23-multinegocio-chaves.sql no Supabase. Gravando com a chave legada (${conflitoLegado}) nesta janela.`);
      payload = dedupePorChave(dados, conflitoLegado, true);
      resultado = await executar(payload, conflitoLegado);
      resultado.legado = true;
    }
    if (resultado.error && erroSemColunaEmpresa(resultado.error)) {
      log.warn(`[persistência] ${tabela}: coluna empresa_id ausente — rode sql/23-multinegocio-chaves.sql no Supabase. Gravando sem empresa_id nesta janela.`);
      const lista = Array.isArray(payload) ? payload : [payload];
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

  function marcarSujo(lista) {
    const alvo = Array.isArray(lista) && lista.length ? lista : tabelas;
    alvo.forEach(t => sujas.add(t));
    geracao++;
    void flush();
    return geracao;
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
    const alterados = [...atuais.entries()].filter(([k, v]) => {
      const antes = fotoTabela.get(k);
      return !antes || antes.json !== v.json;
    });
    const excluidos = [...fotoTabela.entries()]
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
      aguardando_migracao_chave_composta: [...avisosLegado]
    };
  }

  return { registrarFotoInicial, marcarSujo, flush, aguardarConfirmacao, estado, upsertComFallback, geracaoAtual: () => geracao };
}

module.exports = { criarPersistencia };
