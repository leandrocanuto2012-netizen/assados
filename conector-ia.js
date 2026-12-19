'use strict';
/**
 * Conector para IAs e ferramentas externas (somente leitura).
 *
 * O ADM de cada empresa cria chaves de API PRÓPRIAS da empresa, com
 * nome e escopos de leitura (resumo financeiro, vendas, estoque,
 * contas). A chave em texto puro é mostrada UMA vez, na criação;
 * no banco fica só o hash SHA-256 (a chave tem 256 bits aleatórios,
 * então hash rápido é suficiente e a comparação é em tempo
 * constante). Revogar (individual ou todas) vale na hora: a próxima
 * chamada com a chave recebe 401.
 *
 * Formato da chave: lca_<id>_<segredo>
 *   id      = 12 hex (identificador público, localiza o registro)
 *   segredo = 32 bytes aleatórios em base64url (nunca guardado)
 *
 * Este módulo é puro (sem banco, sem rede): geração/hash da chave,
 * estado (chaves + auditoria), validação de escopos, fatiamento do
 * diagnóstico por escopo e o OpenAPI. O servidor
 * (server-supabase.js) cuida de sessão do ADM, persistência
 * (configuracoes_sistema, chave `conector_ia_estado`, JSON por
 * empresa — sobrevive a restart sem migração), limite de uso e das
 * rotas:
 *
 *   GET  /api/conector-ia                      (ADM ou funcionário
 *        liberado: lista + auditoria no alcance de cada um)
 *   GET  /api/conector-ia/acesso               (logado: tem acesso?)
 *   POST /api/conector-ia/liberacoes           (ADM: libera/altera
 *        funcionário — gerar/usar/revogar/revogar-todos + teto)
 *   POST /api/conector-ia/liberacoes/:id/revogar (ADM: corta o
 *        funcionário na hora E revoga as chaves vinculadas a ele)
 *   POST /api/conector-ia/chaves               (ADM: cria, mostra 1 vez)
 *   POST /api/conector-ia/chaves/:id/revogar   (ADM: revoga uma)
 *   POST /api/conector-ia/chaves/revogar-todas (ADM: revoga todas)
 *   POST /api/conector-ia/webhooks             (ADM ou funcionário
 *        com pode_webhooks: cadastra, segredo mostrado uma vez)
 *   POST /api/conector-ia/webhooks/:id/revogar | /revogar-todos
 *   POST /api/conector-ia/webhooks/:id/teste   (enfileira 'teste')
 *   GET  /api/conector/v1/quem-sou             (chave: empresa+escopos)
 *   GET  /api/conector/v1/resumo               (escopo resumo_financeiro)
 *   GET  /api/conector/v1/vendas               (escopo vendas)
 *   GET  /api/conector/v1/estoque              (escopo estoque)
 *   GET  /api/conector/v1/contas               (escopo contas)
 *   GET  /api/conector/v1/openapi.json         (público, sem dados)
 *
 * Autenticação das rotas /v1: header `X-Api-Key: lca_...` ou
 * `Authorization: Bearer lca_...`. Sem chave/inválida/revogada =
 * 401; chave válida sem o escopo do endpoint = 403. Nunca sai dado
 * de outra empresa (a empresa vem da chave), nunca senhas nem dados
 * pessoais — só agregados (nome de produto no estoque é catálogo,
 * não dado pessoal).
 */
const crypto = require('node:crypto');

const CHAVES_ATIVAS_MAX = 10;
const CHAVES_GUARDADAS_MAX = 50;
const AUDITORIA_MAX = 400;
const NOME_MAX = 80;

const ESCOPOS = [
  { id: 'resumo_financeiro', rotulo: 'Resumo financeiro', descricao: 'Faturamento (mês atual, mês anterior, 90 dias), resultado e margem de 90 dias.' },
  { id: 'vendas', rotulo: 'Vendas', descricao: 'Quantidade de vendas e ticket médio (90 dias) e faturamento por período.' },
  { id: 'estoque', rotulo: 'Estoque', descricao: 'Itens com saldo, valor em estoque e produtos abaixo do mínimo.' },
  { id: 'contas', rotulo: 'Contas', descricao: 'Contas a receber/pagar abertas, vencidas e a vencer (agregados, sem nomes).' },
  { id: 'ambiente', rotulo: 'Ambiente (agente)', descricao: 'Visão de ambiente para agente analisar: segmento, carteira agregada e as fatias dos demais escopos da chave.' },
  { id: 'agenda', rotulo: 'Agenda', descricao: 'Compromissos próximos (título e horário, sem descrição).' },
  { id: 'tarefas', rotulo: 'Tarefas', descricao: 'Anotações/tarefas abertas (título e data).' },
  { id: 'vencimentos', rotulo: 'Vencimentos', descricao: 'Contas vencendo em 7/30 dias e vencidas (agregados).' },
  { id: 'pedidos', rotulo: 'Pedidos', descricao: 'Pedidos recentes da loja e vendas (agregados, sem cliente).' },
  { id: 'clientes', rotulo: 'Clientes (agregado)', descricao: 'Contagem de clientes ativos, sem dado pessoal.' },
  { id: 'funcionarios', rotulo: 'Funcionários (agregado)', descricao: 'Contagem por cargo/status, sem nomes nem salários.' }
];
const ESCOPOS_IDS = ESCOPOS.map(e => e.id);

// Endpoint /v1 -> escopo exigido (quem-sou: qualquer chave válida).
const ENDPOINTS = [
  { caminho: '/api/conector/v1/quem-sou', escopo: null, descricao: 'Empresa e escopos da chave (teste de conexão).' },
  { caminho: '/api/conector/v1/resumo', escopo: 'resumo_financeiro', descricao: 'Resumo financeiro agregado.' },
  { caminho: '/api/conector/v1/vendas', escopo: 'vendas', descricao: 'Vendas agregadas.' },
  { caminho: '/api/conector/v1/estoque', escopo: 'estoque', descricao: 'Estoque agregado + abaixo do mínimo.' },
  { caminho: '/api/conector/v1/contas', escopo: 'contas', descricao: 'Contas agregadas (abertas, vencidas, a vencer).' },
  { caminho: '/api/conector/v1/agenda', escopo: 'agenda', descricao: 'Compromissos próximos.' },
  { caminho: '/api/conector/v1/tarefas', escopo: 'tarefas', descricao: 'Tarefas/anotações abertas.' },
  { caminho: '/api/conector/v1/vencimentos', escopo: 'vencimentos', descricao: 'Vencimentos próximos e vencidos.' },
  { caminho: '/api/conector/v1/pedidos', escopo: 'pedidos', descricao: 'Pedidos recentes agregados.' },
  { caminho: '/api/conector/v1/clientes', escopo: 'clientes', descricao: 'Clientes agregados.' },
  { caminho: '/api/conector/v1/funcionarios', escopo: 'funcionarios', descricao: 'Funcionários agregados.' },
  { caminho: '/api/conector/v1/ambiente', escopo: 'ambiente', descricao: 'Visão de ambiente da empresa para agente (segmento, carteira agregada e fatias dos escopos concedidos).' }
];

function arred2(v) { return Math.round((Number(v) || 0) * 100) / 100; }

function hashChave(chaveTexto) {
  return crypto.createHash('sha256').update(String(chaveTexto || ''), 'utf8').digest('hex');
}

// Comparação em tempo constante entre o hash da chave recebida e o
// hash guardado (ambos SHA-256 hex de tamanho fixo).
function hashConfere(chaveTexto, hashGuardado) {
  const guardado = String(hashGuardado || '');
  if (!/^[0-9a-f]{64}$/.test(guardado)) return false;
  const a = Buffer.from(hashChave(chaveTexto), 'hex');
  const b = Buffer.from(guardado, 'hex');
  return crypto.timingSafeEqual(a, b);
}

// Extrai o id público da chave recebida; formato errado = null
// (o servidor responde 401 sem confirmar nada).
function analisarChave(recebida) {
  const m = /^lca_([0-9a-f]{12})_([A-Za-z0-9_-]{40,})$/.exec(String(recebida || '').trim());
  return m ? { id: m[1] } : null;
}

function normalizarPor(por) {
  if (!por || typeof por !== 'object') return null;
  const id = por.id !== undefined && por.id !== null && por.id !== '' ? String(por.id) : null;
  const matricula = por.matricula ? String(por.matricula) : null;
  const nome = por.nome ? String(por.nome) : null;
  if (!id && !matricula && !nome) return null;
  return { id, matricula, nome };
}
// Dono/vínculo da chave com um funcionário (quem pode usar e cuja
// revogação de acesso revoga a chave). Chave do ADM sem dono = null.
function normalizarDono(dono) {
  const d = normalizarPor(dono);
  return d && d.id ? d : null;
}

function validarEscopos(bruto, { permitirVazio = false } = {}) {
  if (!Array.isArray(bruto) || (!bruto.length && !permitirVazio)) {
    return { erro: 'Escolha pelo menos um escopo de leitura para o conector.' };
  }
  const escopos = [];
  for (const item of bruto) {
    const id = String(item || '').trim();
    if (!ESCOPOS_IDS.includes(id)) return { erro: 'Escopo desconhecido: ' + id + '. Escopos válidos: ' + ESCOPOS_IDS.join(', ') + '.' };
    if (!escopos.includes(id)) escopos.push(id);
  }
  return { escopos };
}

function validarNome(bruto) {
  const nome = String(bruto || '').trim().replace(/\s+/g, ' ');
  if (!nome) return { erro: 'Dê um nome ao conector (ex.: "Assistente de relatórios") para reconhecer e revogar depois.' };
  if (nome.length > NOME_MAX) return { erro: 'Nome do conector muito longo (máximo ' + NOME_MAX + ' caracteres).' };
  return { nome };
}

function estadoPadrao() {
  return { chaves: [], auditoria: [], liberacoes: [], webhooks: [], entregas: [] };
}

// Teto de escopos do funcionário: tudo que ele concede/usa precisa
// estar dentro do teto que o ADM liberou para ele.
function escoposDentroDoTeto(escopos, teto) {
  const limite = new Set(Array.isArray(teto) ? teto : []);
  return (Array.isArray(escopos) ? escopos : []).every(e => limite.has(e));
}

const RESULTADOS_AUDITORIA = ['ok', 'negado_escopo', 'negado_agente_desligado', 'negado_revogada', 'negado_limite',
  'criou_chave', 'revogou_chave', 'revogou_todas',
  'liberou_funcionario', 'alterou_liberacao', 'revogou_funcionario',
  'criou_webhook', 'revogou_webhook', 'revogou_todos_webhooks',
  'webhook_entregue', 'webhook_falhou'];

function normalizarEstado(bruto) {
  const estado = estadoPadrao();
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return estado;
  if (Array.isArray(bruto.chaves)) {
    estado.chaves = bruto.chaves
      .filter(c => c && /^[0-9a-f]{12}$/.test(String(c.id || ''))
        && /^[0-9a-f]{64}$/.test(String(c.hash || '')))
      .map(c => ({
        id: String(c.id),
        nome: String(c.nome || 'Conector').slice(0, NOME_MAX),
        prefixo: 'lca_' + String(c.id),
        hash: String(c.hash),
        escopos: (Array.isArray(c.escopos) ? c.escopos : []).filter(e => ESCOPOS_IDS.includes(e)),
        criada_em: c.criada_em ? String(c.criada_em) : null,
        criada_por: normalizarPor(c.criada_por),
        dono: normalizarDono(c.dono),
        revogada_em: c.revogada_em ? String(c.revogada_em) : null,
        revogada_por: c.revogada_em ? normalizarPor(c.revogada_por) : null,
        ultimo_uso_em: c.ultimo_uso_em ? String(c.ultimo_uso_em) : null
      }))
      .slice(-CHAVES_GUARDADAS_MAX);
  }
  if (Array.isArray(bruto.auditoria)) {
    estado.auditoria = bruto.auditoria
      .filter(a => a && a.em && RESULTADOS_AUDITORIA.includes(a.resultado))
      .map(a => ({
        em: String(a.em),
        tipo: a.tipo === 'gestao' ? 'gestao' : 'uso',
        resultado: a.resultado,
        chave_id: a.chave_id ? String(a.chave_id) : null,
        chave_nome: a.chave_nome ? String(a.chave_nome).slice(0, NOME_MAX) : null,
        endpoint: a.endpoint ? String(a.endpoint) : null,
        escopo: a.escopo && ESCOPOS_IDS.includes(a.escopo) ? a.escopo : null,
        por: normalizarPor(a.por),
        alvo: normalizarPor(a.alvo)
      }))
      .slice(-AUDITORIA_MAX);
  }
  if (Array.isArray(bruto.liberacoes)) {
    const vistos = new Set();
    estado.liberacoes = bruto.liberacoes
      .filter(l => l && l.funcionario_id !== undefined && l.funcionario_id !== null && l.funcionario_id !== '')
      .map(l => ({
        funcionario_id: String(l.funcionario_id),
        matricula: l.matricula ? String(l.matricula) : null,
        nome: l.nome ? String(l.nome) : null,
        pode_gerar: l.pode_gerar === true,
        pode_usar: l.pode_usar === true,
        pode_revogar: l.pode_revogar === true,
        pode_revogar_todos: l.pode_revogar_todos === true,
        pode_webhooks: l.pode_webhooks === true,
        escopos: (Array.isArray(l.escopos) ? l.escopos : []).filter(e => ESCOPOS_IDS.includes(e)),
        liberado_em: l.liberado_em ? String(l.liberado_em) : null,
        liberado_por: normalizarPor(l.liberado_por),
        atualizado_em: l.atualizado_em ? String(l.atualizado_em) : null,
        atualizado_por: normalizarPor(l.atualizado_por)
      }))
      .filter(l => {
        if (vistos.has(l.funcionario_id)) return false;
        vistos.add(l.funcionario_id);
        return l.pode_gerar || l.pode_usar || l.pode_revogar || l.pode_revogar_todos || l.pode_webhooks;
      });
  }
  estado.webhooks = normalizarWebhooks(bruto.webhooks);
  estado.entregas = normalizarEntregas(bruto.entregas);
  return estado;
}

function liberacaoDe(estado, funcionarioId) {
  const e = normalizarEstado(estado);
  return e.liberacoes.find(l => l.funcionario_id === String(funcionarioId ?? '')) || null;
}

// Registro público da chave (o que a tela e as respostas mostram):
// nunca o hash, nunca a chave.
function chavePublica(c) {
  return {
    id: c.id,
    nome: c.nome,
    prefixo: c.prefixo,
    escopos: [...c.escopos],
    criada_em: c.criada_em,
    criada_por: c.criada_por,
    dono: c.dono || null,
    revogada: !!c.revogada_em,
    revogada_em: c.revogada_em,
    revogada_por: c.revogada_por,
    ultimo_uso_em: c.ultimo_uso_em
  };
}

function registrarAuditoria(estado, entrada) {
  estado.auditoria = [...estado.auditoria, {
    em: String(entrada.em),
    tipo: entrada.tipo === 'gestao' ? 'gestao' : 'uso',
    resultado: entrada.resultado,
    chave_id: entrada.chave_id || null,
    chave_nome: entrada.chave_nome || null,
    endpoint: entrada.endpoint || null,
    escopo: entrada.escopo || null,
    por: normalizarPor(entrada.por),
    alvo: normalizarPor(entrada.alvo)
  }].slice(-AUDITORIA_MAX);
  return estado;
}

// Cria a chave: devolve o estado novo, o registro guardado (só hash)
// e a chave em texto puro — esta última existe só nesta resposta.
function criarChave(estadoAtual, { nome, escopos, por, em, dono }) {
  const estado = normalizarEstado(estadoAtual);
  const ativas = estado.chaves.filter(c => !c.revogada_em);
  if (ativas.length >= CHAVES_ATIVAS_MAX) {
    return { erro: 'Limite de ' + CHAVES_ATIVAS_MAX + ' conectores ativos por empresa. Revogue um conector que não usa mais para criar outro.' };
  }
  let id = crypto.randomBytes(6).toString('hex');
  while (estado.chaves.some(c => c.id === id)) id = crypto.randomBytes(6).toString('hex');
  const chaveTexto = 'lca_' + id + '_' + crypto.randomBytes(32).toString('base64url');
  const registro = {
    id,
    nome,
    prefixo: 'lca_' + id,
    hash: hashChave(chaveTexto),
    escopos: [...escopos],
    criada_em: String(em),
    criada_por: normalizarPor(por),
    dono: normalizarDono(dono),
    revogada_em: null,
    revogada_por: null,
    ultimo_uso_em: null
  };
  estado.chaves = [...estado.chaves, registro].slice(-CHAVES_GUARDADAS_MAX);
  registrarAuditoria(estado, {
    em, tipo: 'gestao', resultado: 'criou_chave',
    chave_id: id, chave_nome: nome, por
  });
  return { estado, registro, chaveTexto };
}

// Revoga UMA chave. Idempotente: já revogada = mudou=false.
function revogarChave(estadoAtual, { id, por, em }) {
  const estado = normalizarEstado(estadoAtual);
  const registro = estado.chaves.find(c => c.id === String(id || ''));
  if (!registro) return { estado, existe: false, mudou: false };
  if (registro.revogada_em) return { estado, existe: true, mudou: false, registro };
  registro.revogada_em = String(em);
  registro.revogada_por = normalizarPor(por);
  registrarAuditoria(estado, {
    em, tipo: 'gestao', resultado: 'revogou_chave',
    chave_id: registro.id, chave_nome: registro.nome, por
  });
  return { estado, existe: true, mudou: true, registro };
}

// Revoga TODAS as ativas de uma vez (auditoria: uma linha por chave
// + a linha-resumo 'revogou_todas' com quem fez).
function revogarTodas(estadoAtual, { por, em }) {
  const estado = normalizarEstado(estadoAtual);
  const ativas = estado.chaves.filter(c => !c.revogada_em);
  for (const registro of ativas) {
    registro.revogada_em = String(em);
    registro.revogada_por = normalizarPor(por);
    registrarAuditoria(estado, {
      em, tipo: 'gestao', resultado: 'revogou_chave',
      chave_id: registro.id, chave_nome: registro.nome, por
    });
  }
  if (ativas.length) {
    registrarAuditoria(estado, {
      em, tipo: 'gestao', resultado: 'revogou_todas',
      chave_id: null, chave_nome: ativas.length + ' conector(es)', por
    });
  }
  return { estado, revogadas: ativas.length };
}

// Libera (ou altera) o acesso de um funcionário ao conector: o que
// ele pode fazer (gerar chaves, usar/ler, revogar as dele, revogar
// todas) e o TETO de escopos que ele pode conceder/usar. O ADM
// mantém acesso total sempre; funcionário sem liberação não acessa
// tela nem rotas de gestão (checagem no servidor a cada chamada).
function liberarFuncionario(estadoAtual, { funcionario, permissoes, escopos, por, em }) {
  const estado = normalizarEstado(estadoAtual);
  const id = String(funcionario.id);
  const existente = estado.liberacoes.find(l => l.funcionario_id === id) || null;
  const liberacao = {
    funcionario_id: id,
    matricula: funcionario.matricula ? String(funcionario.matricula) : null,
    nome: funcionario.nome ? String(funcionario.nome) : null,
    pode_gerar: permissoes.pode_gerar === true,
    pode_usar: permissoes.pode_usar === true,
    pode_revogar: permissoes.pode_revogar === true,
    pode_revogar_todos: permissoes.pode_revogar_todos === true,
    pode_webhooks: permissoes.pode_webhooks === true,
    escopos: [...escopos],
    liberado_em: existente ? existente.liberado_em : String(em),
    liberado_por: existente ? existente.liberado_por : normalizarPor(por),
    atualizado_em: String(em),
    atualizado_por: normalizarPor(por)
  };
  estado.liberacoes = existente
    ? estado.liberacoes.map(l => (l.funcionario_id === id ? liberacao : l))
    : [...estado.liberacoes, liberacao];
  registrarAuditoria(estado, {
    em, tipo: 'gestao',
    resultado: existente ? 'alterou_liberacao' : 'liberou_funcionario',
    chave_id: null, chave_nome: liberacao.nome, por,
    alvo: { id, matricula: liberacao.matricula, nome: liberacao.nome }
  });
  return { estado, liberacao, nova: !existente };
}

// Revoga a liberação do funcionário: corta o acesso dele na hora
// (sessão aberta inclusive — a checagem é por chamada) E revoga
// todas as chaves vinculadas a ele (dono ou criador). É a regra mais
// segura: chave que o funcionário gerou/conhece não sobrevive à
// saída dele; o ADM cria outra se a ferramenta continuar.
function revogarFuncionario(estadoAtual, { funcionarioId, por, em }) {
  const estado = normalizarEstado(estadoAtual);
  const id = String(funcionarioId ?? '');
  const liberacao = estado.liberacoes.find(l => l.funcionario_id === id) || null;
  const vinculadas = estado.chaves.filter(c => !c.revogada_em
    && ((c.dono && c.dono.id === id) || (c.criada_por && c.criada_por.id === id)));
  const webhooksVinculados = estado.webhooks.filter(w => !w.revogada_em
    && ((w.dono && w.dono.id === id) || (w.criada_por && w.criada_por.id === id)));
  if (!liberacao && !vinculadas.length && !webhooksVinculados.length) return { estado, existe: false, revogadas: 0, webhooksRevogados: 0 };
  estado.liberacoes = estado.liberacoes.filter(l => l.funcionario_id !== id);
  for (const registro of vinculadas) {
    registro.revogada_em = String(em);
    registro.revogada_por = normalizarPor(por);
    registrarAuditoria(estado, {
      em, tipo: 'gestao', resultado: 'revogou_chave',
      chave_id: registro.id, chave_nome: registro.nome, por,
      alvo: liberacao
        ? { id, matricula: liberacao.matricula, nome: liberacao.nome }
        : (vinculadas[0].dono || vinculadas[0].criada_por)
    });
  }
  for (const webhook of webhooksVinculados) {
    webhook.revogada_em = String(em);
    webhook.revogada_por = normalizarPor(por);
    cancelarEntregasDoWebhook(estado, webhook.id);
    registrarAuditoria(estado, {
      em, tipo: 'gestao', resultado: 'revogou_webhook',
      chave_id: webhook.id, chave_nome: webhook.nome, por,
      alvo: liberacao
        ? { id, matricula: liberacao.matricula, nome: liberacao.nome }
        : { id, matricula: null, nome: null }
    });
  }
  registrarAuditoria(estado, {
    em, tipo: 'gestao', resultado: 'revogou_funcionario',
    chave_id: null,
    chave_nome: liberacao ? liberacao.nome : null,
    por,
    alvo: liberacao
      ? { id, matricula: liberacao.matricula, nome: liberacao.nome }
      : { id, matricula: null, nome: null }
  });
  return { estado, existe: true, revogadas: vinculadas.length, webhooksRevogados: webhooksVinculados.length, liberacao };
}

// Uso da chave (sucesso ou negado) na auditoria + último uso.
function registrarUso(estadoAtual, { em, chaveId, endpoint, escopo, resultado }) {
  const estado = normalizarEstado(estadoAtual);
  const registro = estado.chaves.find(c => c.id === String(chaveId || ''));
  if (resultado === 'ok' && registro) registro.ultimo_uso_em = String(em);
  registrarAuditoria(estado, {
    em, tipo: 'uso', resultado,
    chave_id: registro ? registro.id : (chaveId || null),
    chave_nome: registro ? registro.nome : null,
    endpoint, escopo
  });
  return estado;
}

// ---------------------------------------------------------------------------
// Fatias por escopo a partir do diagnóstico agregado (ponte-edras.js
// montarDiagnostico) + detalhes agregados de estoque/contas.
// ---------------------------------------------------------------------------
function fatiarDiagnostico(diagnostico, escopo) {
  const base = {
    empresa: diagnostico.empresa,
    gerado_em: diagnostico.gerado_em,
    periodo: diagnostico.periodo
  };
  if (escopo === 'resumo_financeiro') {
    return { ...base, faturamento: diagnostico.faturamento, resultado: diagnostico.resultado, clientes: diagnostico.clientes };
  }
  if (escopo === 'vendas') {
    return { ...base, vendas: diagnostico.vendas, faturamento: diagnostico.faturamento };
  }
  if (escopo === 'estoque') {
    return { ...base, estoque: diagnostico.estoque };
  }
  if (escopo === 'contas') {
    return { ...base, contas: diagnostico.contas };
  }
  return base;
}

// Produtos abaixo do mínimo (nome de catálogo + saldo + mínimo),
// ordenados pelo maior rombo; teto de 50 linhas.
function detalheEstoque({ estoque, produtos }) {
  const produtoPorId = new Map((produtos || []).filter(p => p).map(p => [String(p.id), p]));
  const porProduto = new Map();
  for (const linha of estoque || []) {
    if (!linha || linha.produto_id === undefined || linha.produto_id === null) continue;
    const chave = String(linha.produto_id);
    const qty = Number(linha.qty ?? linha.quantidade ?? 0) || 0;
    const minimoLinha = Number(linha.estoque_minimo ?? 0) || 0;
    const atual = porProduto.get(chave) || { qty: 0, minimo: 0 };
    atual.qty += qty;
    if (minimoLinha > atual.minimo) atual.minimo = minimoLinha;
    porProduto.set(chave, atual);
  }
  const abaixo = [];
  for (const [chave, agg] of porProduto) {
    const produto = produtoPorId.get(chave);
    const minimoProduto = Number(produto && produto.estoque_minimo) || 0;
    const minimo = minimoProduto > 0 ? minimoProduto : agg.minimo;
    if (minimo > 0 && agg.qty < minimo) {
      abaixo.push({
        produto: produto && produto.nome ? String(produto.nome) : ('Produto ' + chave),
        saldo: arred2(agg.qty),
        estoque_minimo: arred2(minimo)
      });
    }
  }
  abaixo.sort((a, b) => (b.estoque_minimo - b.saldo) - (a.estoque_minimo - a.saldo));
  return { abaixo_minimo: abaixo.slice(0, 50) };
}

const STATUS_CONTA_ABERTA = ['ABERTO', 'ABERTA', 'PENDENTE', 'AGUARDANDO_CAIXA', 'VENCIDO', 'VENCIDA'];
const TIPOS_RECEBER = ['RECEBER', 'RECEITA', 'CREDITO', 'CRÉDITO'];
const TIPOS_PAGAR = ['PAGAR', 'DESPESA', 'DEBITO', 'DÉBITO'];

// A vencer nos próximos 7/30 dias, por lado (agregado, sem nomes de
// clientes/fornecedores).
function detalheContas({ contas, hojeISO, dataSP }) {
  const dia = (v) => {
    if (!v) return '';
    const s = String(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    return typeof dataSP === 'function' ? dataSP(v) : s.slice(0, 10);
  };
  const norm = (v) => String(v || '').trim().toUpperCase();
  const hoje = String(hojeISO).slice(0, 10);
  const somarDias = (iso, dias) => {
    const d = new Date(iso + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + dias);
    return d.toISOString().slice(0, 10);
  };
  const abertas = (contas || []).filter(c => c && STATUS_CONTA_ABERTA.includes(norm(c.status)));
  const janela = (dias) => {
    const ate = somarDias(hoje, dias);
    const soma = (tipos) => arred2(abertas
      .filter(c => tipos.includes(norm(c.tipo)))
      .filter(c => { const v = dia(c.vencimento); return v && v >= hoje && v <= ate; })
      .reduce((s, c) => s + (Number(c.valor_aberto ?? c.valor ?? 0) || 0), 0));
    return { a_receber: soma(TIPOS_RECEBER), a_pagar: soma(TIPOS_PAGAR) };
  };
  return { a_vencer_7d: janela(7), a_vencer_30d: janela(30) };
}


// ---------------------------------------------------------------------------
// Webhooks do conector: eventos reais do ERP entregues por HTTPS com
// assinatura HMAC-SHA256, fila persistida com retry/backoff e
// revogação imediata. O segredo é mostrado uma vez e guardado só
// CIFRADO (AES-256-GCM com chave mestra do ambiente do servidor —
// nunca texto puro no banco/log/auditoria). A entrega em si (DNS,
// SSRF, TLS pinado no IP validado, timeout) é do servidor.
// ---------------------------------------------------------------------------
const WEBHOOKS_ATIVOS_MAX = 10;
const ENTREGAS_MAX = 200;
const TENTATIVAS_MAX = 5;
// Backoff entre tentativas (a última falha vira 'falhou').
const BACKOFF_MS = [60000, 300000, 1800000, 7200000, 21600000];

const EVENTOS_WEBHOOK = [
  { id: 'venda_realizada', rotulo: 'Venda realizada', descricao: 'Caixa autenticou e concluiu uma venda (id, código, total, forma de pagamento, itens — sem nome do cliente).' },
  { id: 'novo_pedido_loja', rotulo: 'Novo pedido da loja', descricao: 'Pedido novo na loja online da empresa (número, total, tipo de entrega — sem nome/telefone).' },
  { id: 'assinatura_vencendo', rotulo: 'Assinatura vencendo', descricao: 'Assinatura/trial a 7, 3 ou 1 dia(s) do vencimento (verificação periódica de 6 em 6 horas).' },
  { id: 'assinatura_vencida', rotulo: 'Assinatura vencida', descricao: 'Assinatura vencida/bloqueada (verificação periódica, no máximo 1 aviso por semana de atraso).' },
  { id: 'conta_vencida', rotulo: 'Contas vencidas', descricao: 'Resumo diário de contas vencidas em aberto (quantidade e total, sem nomes).' },
  { id: 'estoque_minimo', rotulo: 'Estoque abaixo do mínimo', descricao: 'Resumo diário de produtos abaixo do estoque mínimo (nome do catálogo, saldo e mínimo).' },
  { id: 'ponte_edras_autorizada', rotulo: 'Diagnóstico EDRAS autorizado', descricao: 'ADM autorizou a ponte de diagnóstico do EDRAS 360°.' },
  { id: 'ponte_edras_revogada', rotulo: 'Diagnóstico EDRAS revogado', descricao: 'ADM revogou a ponte de diagnóstico do EDRAS 360°.' },
  { id: 'teste', rotulo: 'Teste', descricao: 'Evento de teste enviado pelo botão "Enviar teste" da tela.' }
];
const EVENTOS_WEBHOOK_IDS = EVENTOS_WEBHOOK.map(e => e.id);

function validarEventosWebhook(bruto) {
  if (!Array.isArray(bruto) || !bruto.length) {
    return { erro: 'Escolha pelo menos um evento para o webhook.' };
  }
  const eventos = [];
  for (const item of bruto) {
    const id = String(item || '').trim();
    if (!EVENTOS_WEBHOOK_IDS.includes(id)) return { erro: 'Evento desconhecido: ' + id + '. Eventos válidos: ' + EVENTOS_WEBHOOK_IDS.join(', ') + '.' };
    if (!eventos.includes(id)) eventos.push(id);
  }
  return { eventos };
}

// IP privado/reservado/link-local/metadata/loopback/multicast —
// qualquer um destes no destino (literal ou resolvido via DNS)
// recusa a entrega. Cobre IPv4 e IPv6 (incl. ::ffff: mapeado).
function ipBloqueado(ipBruto) {
  let ip = String(ipBruto || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if ([a, b, Number(v4[3]), Number(v4[4])].some(n => n > 255)) return true;
    if (a === 0 || a === 10 || a === 127) return true; // "esta rede", privado, loopback
    if (a === 169 && b === 254) return true; // link-local + metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true; // privado
    if (a === 192 && b === 168) return true; // privado
    if (a === 192 && b === 0) return true; // 192.0.0/24 + 192.0.2/24 TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a === 198 && b === 51) return true; // TEST-NET-2
    if (a === 203 && b === 0) return true; // TEST-NET-3
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT compartilhado
    if (a >= 224) return true; // multicast + reservado + broadcast
    return false;
  }
  if (ip.includes(':')) {
    if (ip === '::' || ip === '::1') return true; // não especificado, loopback
    const primeiro = ip.split(':')[0];
    const hexteto = parseInt(primeiro || '0', 16);
    if ((hexteto & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((hexteto & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
    if ((hexteto & 0xff00) === 0xff00) return true; // multicast
    if (ip.startsWith('2001:db8:') || ip === '2001:db8::') return true; // documentação
    if (ip.startsWith('64:ff9b:')) return true; // NAT64 (pode embutir IPv4 interno)
    return false;
  }
  return true; // não é IP reconhecível: bloqueia por segurança
}

// Validação sintática da URL do webhook (o DNS é validado na
// entrega, a cada tentativa). Só HTTPS na porta 443, sem credencial
// embutida, sem localhost/domínio interno, sem IP bloqueado literal.
function validarUrlWebhook(bruto, { permitirLocal = false } = {}) {
  const texto = String(bruto || '').trim();
  let url;
  try { url = new URL(texto); } catch (e) { return { erro: 'URL do webhook inválida.' }; }
  if (permitirLocal && url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)) {
    return { url: url.toString() }; // só em teste local controlado (env)
  }
  if (url.protocol !== 'https:') return { erro: 'A URL do webhook precisa ser HTTPS (http é recusado).' };
  if (url.username || url.password) return { erro: 'A URL do webhook não pode conter usuário/senha embutidos.' };
  if (url.port && url.port !== '443') return { erro: 'A URL do webhook precisa usar a porta 443 (padrão HTTPS).' };
  const host = url.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost')
    || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.intranet')
    || !host.includes('.')) {
    return { erro: 'A URL do webhook precisa apontar para um domínio público (localhost e domínios internos são recusados).' };
  }
  const ehIp = /^[\d.]+$/.test(host) || host.includes(':');
  if (ehIp && ipBloqueado(host)) {
    return { erro: 'A URL do webhook aponta para IP privado/reservado (recusado por segurança).' };
  }
  return { url: url.toString() };
}

// URL para exibição: origem + caminho mascarado (query pode conter
// token do receptor — nunca mostrar inteira na lista/auditoria).
function mascararUrlWebhook(urlTexto) {
  try {
    const url = new URL(String(urlTexto || ''));
    const caminho = url.pathname && url.pathname !== '/' ? '/…' : '';
    return url.protocol + '//' + url.host + caminho;
  } catch (e) { return '(url inválida)'; }
}

// Segredo do webhook cifrado em repouso: AES-256-GCM com chave
// derivada do material do ambiente (CONECTOR_WEBHOOK_CHAVE dedicada
// ou, na falta, a chave do Supabase que já é segredo do servidor).
// Sem material, o cadastro é recusado — nunca guarda texto puro.
function chaveMestraWebhook(material) {
  const texto = String(material || '');
  if (texto.length < 16) return null;
  return crypto.createHash('sha256').update('lca-webhook-v1:' + texto, 'utf8').digest();
}
function cifrarSegredoWebhook(segredoTexto, material) {
  const chave = chaveMestraWebhook(material);
  if (!chave) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', chave, iv);
  const ct = Buffer.concat([cipher.update(String(segredoTexto), 'utf8'), cipher.final()]);
  return 'v1.' + iv.toString('base64url') + '.' + cipher.getAuthTag().toString('base64url')
    + '.' + ct.toString('base64url');
}
function decifrarSegredoWebhook(cifrado, material) {
  const chave = chaveMestraWebhook(material);
  const partes = String(cifrado || '').split('.');
  if (!chave || partes.length !== 4 || partes[0] !== 'v1') return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', chave, Buffer.from(partes[1], 'base64url'));
    decipher.setAuthTag(Buffer.from(partes[2], 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(partes[3], 'base64url')), decipher.final()]).toString('utf8');
  } catch (e) { return null; }
}

// Assinatura do corpo: HMAC-SHA256(segredo, "<timestamp>.<corpo>").
// Header: X-LcA-Signature: t=<unix>,v1=<hex>. O receptor confere a
// assinatura e rejeita timestamp fora da tolerância (ex.: 5 min).
function assinarPayloadWebhook(segredo, timestampSegundos, corpoTexto) {
  const v1 = crypto.createHmac('sha256', String(segredo))
    .update(String(timestampSegundos) + '.' + String(corpoTexto), 'utf8').digest('hex');
  return 't=' + timestampSegundos + ',v1=' + v1;
}
function verificarAssinaturaWebhook(segredo, header, corpoTexto, agoraSegundos, toleranciaSegundos = 300) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(header || '').trim());
  if (!m) return false;
  const t = Number(m[1]);
  if (!Number.isFinite(t) || Math.abs(Number(agoraSegundos) - t) > toleranciaSegundos) return false;
  const esperado = crypto.createHmac('sha256', String(segredo))
    .update(t + '.' + String(corpoTexto), 'utf8').digest('hex');
  return crypto.timingSafeEqual(Buffer.from(esperado, 'hex'), Buffer.from(m[2], 'hex'));
}

function normalizarWebhooks(bruto) {
  if (!Array.isArray(bruto)) return [];
  return bruto
    .filter(w => w && /^[0-9a-f]{12}$/.test(String(w.id || '')) && w.url)
    .map(w => ({
      id: String(w.id),
      nome: String(w.nome || 'Webhook').slice(0, NOME_MAX),
      url: String(w.url),
      eventos: (Array.isArray(w.eventos) ? w.eventos : []).filter(e => EVENTOS_WEBHOOK_IDS.includes(e)),
      segredo_cifrado: w.segredo_cifrado ? String(w.segredo_cifrado) : null,
      criada_em: w.criada_em ? String(w.criada_em) : null,
      criada_por: normalizarPor(w.criada_por),
      dono: normalizarDono(w.dono),
      revogada_em: w.revogada_em ? String(w.revogada_em) : null,
      revogada_por: w.revogada_em ? normalizarPor(w.revogada_por) : null,
      ultimo_envio_em: w.ultimo_envio_em ? String(w.ultimo_envio_em) : null,
      ultimo_resultado: w.ultimo_resultado ? String(w.ultimo_resultado) : null
    }))
    .slice(-50);
}
function normalizarEntregas(bruto) {
  if (!Array.isArray(bruto)) return [];
  return bruto
    .filter(e => e && e.id && e.webhook_id && EVENTOS_WEBHOOK_IDS.includes(e.evento))
    .map(e => ({
      id: String(e.id),
      webhook_id: String(e.webhook_id),
      evento: e.evento,
      dedupe: e.dedupe ? String(e.dedupe) : null,
      dados: (e.dados && typeof e.dados === 'object' && !Array.isArray(e.dados)) ? e.dados : {},
      status: ['pendente', 'entregue', 'falhou', 'cancelada'].includes(e.status) ? e.status : 'pendente',
      tentativas: Number(e.tentativas) || 0,
      criada_em: e.criada_em ? String(e.criada_em) : null,
      proxima_tentativa_em: e.proxima_tentativa_em ? String(e.proxima_tentativa_em) : null,
      entregue_em: e.entregue_em ? String(e.entregue_em) : null,
      ultimo_status_http: Number(e.ultimo_status_http) || null,
      ultimo_erro: e.ultimo_erro ? String(e.ultimo_erro).slice(0, 300) : null
    }))
    .slice(-ENTREGAS_MAX);
}

function webhookPublico(w) {
  return {
    id: w.id,
    nome: w.nome,
    url_mascarada: mascararUrlWebhook(w.url),
    eventos: [...w.eventos],
    criada_em: w.criada_em,
    criada_por: w.criada_por,
    dono: w.dono || null,
    revogada: !!w.revogada_em,
    revogada_em: w.revogada_em,
    revogada_por: w.revogada_por,
    ultimo_envio_em: w.ultimo_envio_em,
    ultimo_resultado: w.ultimo_resultado
  };
}
function entregaPublica(e) {
  return {
    id: e.id, webhook_id: e.webhook_id, evento: e.evento, status: e.status,
    tentativas: e.tentativas, criada_em: e.criada_em,
    proxima_tentativa_em: e.proxima_tentativa_em, entregue_em: e.entregue_em,
    ultimo_status_http: e.ultimo_status_http, ultimo_erro: e.ultimo_erro
  };
}

// Cria o webhook: devolve o registro (segredo ainda em claro SÓ no
// retorno — o servidor cifra antes de gravar) e o segredo mostrado
// uma vez ao ADM/funcionário liberado.
function criarWebhook(estadoAtual, { nome, url, eventos, por, em, dono }) {
  const estado = normalizarEstado(estadoAtual);
  const ativos = estado.webhooks.filter(w => !w.revogada_em);
  if (ativos.length >= WEBHOOKS_ATIVOS_MAX) {
    return { erro: 'Limite de ' + WEBHOOKS_ATIVOS_MAX + ' webhooks ativos por empresa. Revogue um que não usa mais.' };
  }
  let id = crypto.randomBytes(6).toString('hex');
  while (estado.webhooks.some(w => w.id === id)) id = crypto.randomBytes(6).toString('hex');
  const segredoTexto = 'whsec_' + crypto.randomBytes(32).toString('base64url');
  const registro = {
    id, nome, url, eventos: [...eventos], segredo_cifrado: null,
    criada_em: String(em), criada_por: normalizarPor(por), dono: normalizarDono(dono),
    revogada_em: null, revogada_por: null, ultimo_envio_em: null, ultimo_resultado: null
  };
  estado.webhooks = [...estado.webhooks, registro].slice(-50);
  registrarAuditoria(estado, {
    em, tipo: 'gestao', resultado: 'criou_webhook',
    chave_id: id, chave_nome: nome, por
  });
  return { estado, registro, segredoTexto };
}

function cancelarEntregasDoWebhook(estado, webhookId) {
  let canceladas = 0;
  for (const entrega of estado.entregas) {
    if (entrega.webhook_id === webhookId && entrega.status === 'pendente') {
      entrega.status = 'cancelada';
      entrega.proxima_tentativa_em = null;
      canceladas += 1;
    }
  }
  return canceladas;
}

// Revoga UM webhook: fila pendente dele é cancelada e não entrega.
function revogarWebhook(estadoAtual, { id, por, em }) {
  const estado = normalizarEstado(estadoAtual);
  const registro = estado.webhooks.find(w => w.id === String(id || ''));
  if (!registro) return { estado, existe: false, mudou: false, canceladas: 0 };
  if (registro.revogada_em) return { estado, existe: true, mudou: false, registro, canceladas: 0 };
  registro.revogada_em = String(em);
  registro.revogada_por = normalizarPor(por);
  const canceladas = cancelarEntregasDoWebhook(estado, registro.id);
  registrarAuditoria(estado, {
    em, tipo: 'gestao', resultado: 'revogou_webhook',
    chave_id: registro.id, chave_nome: registro.nome, por
  });
  return { estado, existe: true, mudou: true, registro, canceladas };
}

function revogarTodosWebhooks(estadoAtual, { por, em }) {
  const estado = normalizarEstado(estadoAtual);
  const ativos = estado.webhooks.filter(w => !w.revogada_em);
  let canceladas = 0;
  for (const registro of ativos) {
    registro.revogada_em = String(em);
    registro.revogada_por = normalizarPor(por);
    canceladas += cancelarEntregasDoWebhook(estado, registro.id);
    registrarAuditoria(estado, {
      em, tipo: 'gestao', resultado: 'revogou_webhook',
      chave_id: registro.id, chave_nome: registro.nome, por
    });
  }
  if (ativos.length) {
    registrarAuditoria(estado, {
      em, tipo: 'gestao', resultado: 'revogou_todos_webhooks',
      chave_id: null, chave_nome: ativos.length + ' webhook(s)', por
    });
  }
  return { estado, revogados: ativos.length, canceladas };
}

// Enfileira um evento para cada webhook ativo assinante. Com
// `dedupe`, o mesmo evento não entra duas vezes para o mesmo
// webhook (eventos de estado avaliados periodicamente).
function enfileirarEventoWebhook(estadoAtual, { evento, dados, em, dedupe }) {
  const estado = normalizarEstado(estadoAtual);
  const criadas = [];
  for (const webhook of estado.webhooks) {
    if (webhook.revogada_em || !webhook.eventos.includes(evento)) continue;
    if (dedupe && estado.entregas.some(e => e.webhook_id === webhook.id
      && e.evento === evento && e.dedupe === dedupe && e.status !== 'cancelada')) continue;
    const entrega = {
      id: 'whd_' + crypto.randomBytes(8).toString('hex'),
      webhook_id: webhook.id,
      evento,
      dedupe: dedupe || null,
      dados: dados || {},
      status: 'pendente',
      tentativas: 0,
      criada_em: String(em),
      proxima_tentativa_em: String(em),
      entregue_em: null,
      ultimo_status_http: null,
      ultimo_erro: null
    };
    estado.entregas.push(entrega);
    criadas.push(entrega);
  }
  estado.entregas = estado.entregas.slice(-ENTREGAS_MAX);
  return { estado, criadas };
}

// Registra o resultado de uma tentativa: entregue (2xx), retry com
// backoff (falha transitória) ou falhou (teto de tentativas).
// `backoffBaseMs` permite acelerar em teste; produção usa BACKOFF_MS.
function registrarTentativaWebhook(estadoAtual, { entregaId, em, sucesso, statusHttp, erro, backoffBaseMs }) {
  const estado = normalizarEstado(estadoAtual);
  const entrega = estado.entregas.find(e => e.id === String(entregaId || ''));
  if (!entrega || entrega.status !== 'pendente') return { estado, entrega: entrega || null, mudou: false };
  const webhook = estado.webhooks.find(w => w.id === entrega.webhook_id);
  entrega.tentativas += 1;
  entrega.ultimo_status_http = Number(statusHttp) || null;
  if (sucesso) {
    entrega.status = 'entregue';
    entrega.entregue_em = String(em);
    entrega.proxima_tentativa_em = null;
    entrega.ultimo_erro = null;
    if (webhook) { webhook.ultimo_envio_em = String(em); webhook.ultimo_resultado = 'entregue'; }
    registrarAuditoria(estado, {
      em, tipo: 'uso', resultado: 'webhook_entregue',
      chave_id: entrega.webhook_id, chave_nome: webhook ? webhook.nome : null,
      endpoint: entrega.evento, escopo: null
    });
  } else {
    entrega.ultimo_erro = String(erro || 'falha na entrega').slice(0, 300);
    if (webhook) { webhook.ultimo_envio_em = String(em); webhook.ultimo_resultado = 'falha'; }
    if (entrega.tentativas >= TENTATIVAS_MAX) {
      entrega.status = 'falhou';
      entrega.proxima_tentativa_em = null;
      registrarAuditoria(estado, {
        em, tipo: 'uso', resultado: 'webhook_falhou',
        chave_id: entrega.webhook_id, chave_nome: webhook ? webhook.nome : null,
        endpoint: entrega.evento, escopo: null
      });
    } else {
      const espera = backoffBaseMs
        ? backoffBaseMs * Math.pow(2, entrega.tentativas - 1)
        : BACKOFF_MS[Math.min(entrega.tentativas - 1, BACKOFF_MS.length - 1)];
      entrega.proxima_tentativa_em = new Date(new Date(em).getTime() + espera).toISOString();
    }
  }
  return { estado, entrega, mudou: true };
}

// OpenAPI 3 simples (público: descreve o contrato, sem nenhum dado).
function openApi() {
  const caminhos = {};
  for (const e of ENDPOINTS) {
    caminhos[e.caminho] = {
      get: {
        summary: e.descricao,
        description: e.escopo
          ? 'Exige chave de API da empresa com o escopo "' + e.escopo + '". Sem chave/inválida/revogada: 401. Sem o escopo: 403.'
          : 'Exige qualquer chave de API válida da empresa. Sem chave/inválida/revogada: 401.',
        security: [{ ApiKeyAuth: [] }, { BearerAuth: [] }],
        responses: {
          200: { description: 'Dados agregados da empresa dona da chave (somente leitura).' },
          401: { description: 'Chave ausente, inválida ou revogada.' },
          403: { description: 'Chave válida sem o escopo deste endpoint.' },
          429: { description: 'Limite de uso da chave atingido; tente em instantes.' }
        }
      }
    };
  }
  return {
    openapi: '3.0.3',
    info: {
      title: 'LcA-ERP — Conector para IAs e ferramentas',
      version: '1.0.0',
      description: 'Leitura agregada por empresa com chave criada pelo ADM em Integrações / Conector IA. Escopos: ' + ESCOPOS_IDS.join(', ') + '. A chave é mostrada uma vez na criação e pode ser revogada a qualquer momento (efeito imediato). Documentação completa em docs/CONECTOR_IA.md no repositório.'
    },
    paths: caminhos,
    components: {
      securitySchemes: {
        ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-Api-Key' },
        BearerAuth: { type: 'http', scheme: 'bearer' }
      }
    }
  };
}

module.exports = {
  ESCOPOS,
  ESCOPOS_IDS,
  ENDPOINTS,
  CHAVES_ATIVAS_MAX,
  hashChave,
  hashConfere,
  analisarChave,
  validarEscopos,
  validarNome,
  estadoPadrao,
  normalizarEstado,
  chavePublica,
  criarChave,
  revogarChave,
  revogarTodas,
  liberacaoDe,
  liberarFuncionario,
  revogarFuncionario,
  escoposDentroDoTeto,
  registrarUso,
  fatiarDiagnostico,
  detalheEstoque,
  detalheContas,
  EVENTOS_WEBHOOK,
  EVENTOS_WEBHOOK_IDS,
  WEBHOOKS_ATIVOS_MAX,
  validarEventosWebhook,
  validarUrlWebhook,
  ipBloqueado,
  mascararUrlWebhook,
  cifrarSegredoWebhook,
  decifrarSegredoWebhook,
  assinarPayloadWebhook,
  verificarAssinaturaWebhook,
  webhookPublico,
  entregaPublica,
  criarWebhook,
  revogarWebhook,
  revogarTodosWebhooks,
  enfileirarEventoWebhook,
  registrarTentativaWebhook,
  openApi
};
