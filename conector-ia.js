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
const AUDITORIA_MAX = 200;
const NOME_MAX = 80;

const ESCOPOS = [
  { id: 'resumo_financeiro', rotulo: 'Resumo financeiro', descricao: 'Faturamento (mês atual, mês anterior, 90 dias), resultado e margem de 90 dias.' },
  { id: 'vendas', rotulo: 'Vendas', descricao: 'Quantidade de vendas e ticket médio (90 dias) e faturamento por período.' },
  { id: 'estoque', rotulo: 'Estoque', descricao: 'Itens com saldo, valor em estoque e produtos abaixo do mínimo.' },
  { id: 'contas', rotulo: 'Contas', descricao: 'Contas a receber/pagar abertas, vencidas e a vencer (agregados, sem nomes).' }
];
const ESCOPOS_IDS = ESCOPOS.map(e => e.id);

// Endpoint /v1 -> escopo exigido (quem-sou: qualquer chave válida).
const ENDPOINTS = [
  { caminho: '/api/conector/v1/quem-sou', escopo: null, descricao: 'Empresa e escopos da chave (teste de conexão).' },
  { caminho: '/api/conector/v1/resumo', escopo: 'resumo_financeiro', descricao: 'Resumo financeiro agregado.' },
  { caminho: '/api/conector/v1/vendas', escopo: 'vendas', descricao: 'Vendas agregadas.' },
  { caminho: '/api/conector/v1/estoque', escopo: 'estoque', descricao: 'Estoque agregado + abaixo do mínimo.' },
  { caminho: '/api/conector/v1/contas', escopo: 'contas', descricao: 'Contas agregadas (abertas, vencidas, a vencer).' }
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
  return { chaves: [], auditoria: [], liberacoes: [] };
}

// Teto de escopos do funcionário: tudo que ele concede/usa precisa
// estar dentro do teto que o ADM liberou para ele.
function escoposDentroDoTeto(escopos, teto) {
  const limite = new Set(Array.isArray(teto) ? teto : []);
  return (Array.isArray(escopos) ? escopos : []).every(e => limite.has(e));
}

const RESULTADOS_AUDITORIA = ['ok', 'negado_escopo', 'negado_revogada', 'negado_limite',
  'criou_chave', 'revogou_chave', 'revogou_todas',
  'liberou_funcionario', 'alterou_liberacao', 'revogou_funcionario'];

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
        escopos: (Array.isArray(l.escopos) ? l.escopos : []).filter(e => ESCOPOS_IDS.includes(e)),
        liberado_em: l.liberado_em ? String(l.liberado_em) : null,
        liberado_por: normalizarPor(l.liberado_por),
        atualizado_em: l.atualizado_em ? String(l.atualizado_em) : null,
        atualizado_por: normalizarPor(l.atualizado_por)
      }))
      .filter(l => {
        if (vistos.has(l.funcionario_id)) return false;
        vistos.add(l.funcionario_id);
        return l.pode_gerar || l.pode_usar || l.pode_revogar || l.pode_revogar_todos;
      });
  }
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
  if (!liberacao && !vinculadas.length) return { estado, existe: false, revogadas: 0 };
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
  registrarAuditoria(estado, {
    em, tipo: 'gestao', resultado: 'revogou_funcionario',
    chave_id: null,
    chave_nome: liberacao ? liberacao.nome : null,
    por,
    alvo: liberacao
      ? { id, matricula: liberacao.matricula, nome: liberacao.nome }
      : { id, matricula: null, nome: null }
  });
  return { estado, existe: true, revogadas: vinculadas.length, liberacao };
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
  openApi
};
