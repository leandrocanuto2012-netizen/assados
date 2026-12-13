'use strict';
/**
 * Administrador Geral da plataforma LcA-ERP — metadados de plataforma.
 *
 * Módulo puro (sem banco, sem rede): resume, por empresa, SOMENTE
 * metadados de plataforma — contagens de usuários/unidades, última
 * atividade registrada em sessão e estado da ponte EDRAS — e a saúde
 * do sistema. Nunca lê nem devolve dados internos de empresa alguma
 * (vendas, clientes, financeiro, funcionários identificados): quem
 * chama (server-supabase.js) passa as coleções e só saem contagens,
 * datas e estados. Sem registro real, o retorno é null/"nunca" —
 * nada é inventado.
 *
 * Quem pode ver é decisão do servidor (allowlist da plataforma
 * PLATAFORMA_ADMIN_MATRICULAS/ADMIN_EMAIL ou ADM total da empresa 1,
 * mesmo mecanismo do card de visitas); este módulo não autoriza nada.
 */

function empresaIdDeRegistro(registro, empresaPadrao) {
  const n = Number(registro && registro.empresa_id);
  return Number.isFinite(n) && n > 0 ? n : empresaPadrao;
}

function daEmpresa(lista, empresaId, empresaPadrao) {
  const alvo = Number(empresaId);
  return (Array.isArray(lista) ? lista : [])
    .filter((r) => r && typeof r === 'object' && empresaIdDeRegistro(r, empresaPadrao) === alvo);
}

// Usuários = funcionários cadastrados na empresa (contagem apenas).
// Ativo segue a mesma regra do restante do ERP: ativo !== false e
// status diferente de INATIVO.
function contarUsuarios(funcionarios, empresaId, empresaPadrao = 1) {
  const lista = daEmpresa(funcionarios, empresaId, empresaPadrao);
  const ativos = lista.filter((f) => f.ativo !== false
    && String(f.status || '').toUpperCase() !== 'INATIVO').length;
  return { total: lista.length, ativos };
}

// Unidades ativas da empresa; filial = tipo 'filial' ou e_matriz false
// (mesma regra de usoAssinaturaEmpresa no servidor).
function contarUnidades(unidades, empresaId, empresaPadrao = 1) {
  const lista = daEmpresa(unidades, empresaId, empresaPadrao)
    .filter((u) => u.ativo !== false);
  const filiais = lista.filter((u) => String(u.tipo || '').toLowerCase() === 'filial'
    || u.e_matriz === false).length;
  return { total: lista.length, filiais, matrizes: lista.length - filiais };
}

// Última atividade REAL registrada: a sessão de login mais recente da
// empresa (criada_em/ultimo_uso da tabela sessoes). Sessões expiradas
// são limpas periodicamente pelo servidor, então isto é "último login
// ainda registrado", não histórico completo. Sem sessão registrada,
// null — a tela mostra "sem registro". Sessão de diretoria de grupo
// não pertence a empresa nenhuma e nunca conta.
function ultimaAtividadeEmpresa(sessoes, empresaId, empresaPadrao = 1) {
  let maior = null;
  for (const s of daEmpresa(sessoes, empresaId, empresaPadrao)) {
    if (s.tipo_sessao === 'diretoria') continue;
    for (const campo of ['ultimo_uso', 'criada_em']) {
      const bruto = s[campo];
      if (!bruto) continue;
      const ms = Date.parse(bruto);
      if (Number.isFinite(ms) && (maior === null || ms > maior)) maior = ms;
    }
  }
  return maior === null ? null : new Date(maior).toISOString();
}

function porResumo(por) {
  if (!por || typeof por !== 'object') return null;
  const matricula = por.matricula ? String(por.matricula) : null;
  const nome = por.nome ? String(por.nome) : null;
  if (!matricula && !nome) return null;
  return { matricula, nome };
}

// Estado da ponte EDRAS a partir do estado já normalizado por
// ponte-edras.js: autorizada (opt-in vigente), revogada (já autorizou
// e revogou) ou nunca (sem histórico de autorização). Quem/quando só
// sai do que está registrado (autorizado_por/em e histórico).
function estadoPonteEdras(estado) {
  const e = (estado && typeof estado === 'object' && !Array.isArray(estado)) ? estado : {};
  const historico = (Array.isArray(e.historico) ? e.historico : [])
    .filter((h) => h && (h.acao === 'autorizou' || h.acao === 'revogou') && h.em);
  const ultimaMudanca = historico.length ? historico[historico.length - 1] : null;
  const leituras = (Array.isArray(e.leituras) ? e.leituras : [])
    .filter((l) => l && l.em && l.resultado);
  const ultimaLeitura = leituras.length ? leituras[leituras.length - 1] : null;
  const autorizado = e.autorizado === true;
  const situacao = autorizado ? 'autorizada' : (historico.length ? 'revogada' : 'nunca');
  return {
    situacao,
    situacao_rotulo: { autorizada: 'Autorizada', revogada: 'Revogada', nunca: 'Nunca autorizou' }[situacao],
    autorizado,
    autorizado_em: autorizado && e.autorizado_em ? String(e.autorizado_em) : null,
    autorizado_por: autorizado ? porResumo(e.autorizado_por) : null,
    ultima_mudanca: ultimaMudanca
      ? { acao: ultimaMudanca.acao, em: String(ultimaMudanca.em), por: porResumo(ultimaMudanca.por) }
      : null,
    ultima_leitura: ultimaLeitura
      ? { em: String(ultimaLeitura.em), resultado: String(ultimaLeitura.resultado) }
      : null
  };
}

// Saúde do sistema a partir do que o servidor já sabe (STATUS_BANCO,
// fila de persistência, instância): sem segredo, sem URL de banco,
// sem dado de empresa. Falha da fila sai resumida (tabelas + erro
// truncado), nunca com o conteúdo dos registros.
function resumoSaude({ banco, persistenciaEstado, usandoSupabase, falhaArquivoLocal,
  instancia, assinaturaModo, sql33Ok, pixConfigurada, ponteConfigurada, agora } = {}) {
  const b = (banco && typeof banco === 'object') ? banco : {};
  const tabelasComErro = Array.isArray(b.tabelas_com_erro) ? b.tabelas_com_erro.map(String) : [];
  let fila;
  if (persistenciaEstado && typeof persistenciaEstado === 'object') {
    const pendentes = Array.isArray(persistenciaEstado.pendentes)
      ? persistenciaEstado.pendentes.map(String) : [];
    const falha = persistenciaEstado.ultima_falha;
    fila = {
      tipo: 'supabase',
      pendentes,
      total_pendentes: pendentes.length,
      tentativas_seguidas: Number(persistenciaEstado.tentativas_seguidas) || 0,
      ultimo_sucesso_em: persistenciaEstado.ultimo_sucesso_em || null,
      ultima_falha: (falha && typeof falha === 'object')
        ? {
          em: falha.em || null,
          tentativa: Number(falha.tentativa) || 0,
          falhas: (Array.isArray(falha.falhas) ? falha.falhas : []).map((f) => ({
            tabela: String((f && f.tabela) || ''),
            erro: String((f && f.erro) || '').slice(0, 300)
          }))
        }
        : null,
      aguardando_migracao_chave_composta: Array.isArray(persistenciaEstado.aguardando_migracao_chave_composta)
        ? persistenciaEstado.aguardando_migracao_chave_composta.map(String) : [],
      conflitos_foto_velha_total: Number(
        persistenciaEstado.conflitos_foto_velha && persistenciaEstado.conflitos_foto_velha.total) || 0
    };
  } else {
    fila = {
      tipo: 'arquivo_local',
      pendentes: [],
      total_pendentes: 0,
      tentativas_seguidas: 0,
      ultimo_sucesso_em: null,
      ultima_falha: falhaArquivoLocal
        ? { em: null, tentativa: 0, falhas: [{ tabela: 'arquivo_local', erro: String(falhaArquivoLocal).slice(0, 300) }] }
        : null,
      aguardando_migracao_chave_composta: [],
      conflitos_foto_velha_total: 0
    };
  }
  const conectado = b.conectado === true;
  return {
    ok: conectado && tabelasComErro.length === 0 && fila.total_pendentes === 0 && !fila.ultima_falha,
    banco: {
      tipo: b.tipo || (usandoSupabase ? 'supabase' : 'local'),
      conectado,
      usando_supabase: usandoSupabase === true,
      tabelas_carregadas: Number.isFinite(Number(b.tabelas_carregadas)) ? Number(b.tabelas_carregadas) : null,
      total_tabelas: Number.isFinite(Number(b.total_tabelas)) ? Number(b.total_tabelas) : null,
      tabelas_com_erro: tabelasComErro
    },
    fila_persistencia: fila,
    instancia: (instancia && typeof instancia === 'object')
      ? {
        modo_estrito: instancia.modo_estrito === true,
        outra_instancia: instancia.outra_instancia || null
      }
      : null,
    assinatura: {
      modo: assinaturaModo || null,
      sql33_ok: sql33Ok === true,
      pix_configurada: pixConfigurada === true
    },
    ponte_edras_configurada: ponteConfigurada === true,
    hora: agora || null
  };
}

module.exports = {
  contarUsuarios,
  contarUnidades,
  ultimaAtividadeEmpresa,
  estadoPonteEdras,
  resumoSaude
};
