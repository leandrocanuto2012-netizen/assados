'use strict';
/**
 * Avaliação sigilosa de supervisores/líderes pela equipe — núcleo puro.
 * Estado por empresa em configuracoes_sistema (chave
 * 'avaliacao_lideranca', JSON, sem migração), mesmo padrão do
 * recrutamento/AGP. Sem solicitar avaliação, nada muda para a empresa
 * (Casa de Assados idêntica).
 *
 * Fluxo: ADM/RH liberado solicita (supervisores indicados, período,
 * questionário padrão configurável de perguntas nota 1–5 + ressalva
 * livre); todos os funcionários respondem no termômetro, uma resposta
 * por funcionário/supervisor/período (duplicidade recusada no
 * servidor, 409). SIGILO: o avaliado não sabe quem avaliou nem quem
 * mais foi indicado — respostas individuais com autor só o ADM vê;
 * RH liberado vê só o consolidado (e nem isso das solicitações em que
 * ele próprio é avaliado). Ressalvas chegam ao avaliado sem autor.
 * O consolidado só vai para a área do avaliado (Minha Avaliação)
 * depois da confirmação explícita do ADM/RH, conferida no servidor;
 * antes disso nada é enviado. Envio externo não é fingido.
 *
 * Ponte EDRAS: agregadoLideranca() devolve só agregados
 * { media, avaliados, respostas, periodo } — nenhum dado pessoal,
 * nenhum autor, nenhuma ressalva.
 */
const crypto = require('crypto');

const PERGUNTAS_PADRAO = [
  { id: 'comunicacao', texto: 'Comunica as orientações da equipe com clareza?' },
  { id: 'apoio', texto: 'Apoia a equipe quando surge um problema no trabalho?' },
  { id: 'justica', texto: 'Trata todos da equipe com justiça nas decisões e escalas?' },
  { id: 'organizacao', texto: 'Organiza bem as tarefas e prioridades do setor?' },
  { id: 'feedback', texto: 'Dá retorno (feedback) sobre o trabalho de forma respeitosa?' },
  { id: 'respeito', texto: 'Trata a equipe com respeito no dia a dia?' }
];
const LIMITES = { perguntas: 12, solicitacoes: 500, respostas: 20000, auditoria: 500 };

function estadoPadrao() {
  return { perguntas: PERGUNTAS_PADRAO.map(p => ({ ...p })), solicitacoes: [], respostas: [], auditoria: [] };
}
function arr(v) { return Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []; }
function texto(v, max) { return String(v == null ? '' : v).trim().slice(0, max); }
function chaveTexto(v) {
  return String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
}
function slug(v) {
  return chaveTexto(v).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}
function novoId(prefixo) { return prefixo + '-' + Date.now().toString(36) + '-' + crypto.randomBytes(5).toString('hex'); }
function arred2(v) { return Math.round((Number(v) || 0) * 100) / 100; }
function dataValida(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T12:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function normalizarPergunta(p) {
  if (!p || typeof p !== 'object') return null;
  const textoPergunta = texto(p.texto, 300);
  if (textoPergunta.length < 5) return null;
  const id = /^[A-Za-z0-9_-]{1,40}$/.test(String(p.id || '')) ? String(p.id) : (slug(textoPergunta) || 'pergunta');
  return { id, texto: textoPergunta };
}
function normalizarPerguntas(lista) {
  const perguntas = arr(lista).map(normalizarPergunta).filter(Boolean);
  const ids = new Set();
  return perguntas.filter(p => !ids.has(p.id) && ids.add(p.id)).slice(0, LIMITES.perguntas);
}
function normalizarEstado(bruto) {
  const b = (bruto && typeof bruto === 'object' && !Array.isArray(bruto)) ? bruto : {};
  const e = estadoPadrao();
  if (Array.isArray(b.perguntas) && b.perguntas.length) {
    const perguntas = normalizarPerguntas(b.perguntas);
    if (perguntas.length) e.perguntas = perguntas;
  }
  e.solicitacoes = arr(b.solicitacoes);
  e.respostas = arr(b.respostas);
  e.auditoria = arr(b.auditoria);
  return e;
}

// Valida o questionário configurado pelo RH: lista de textos (string)
// ou { id, texto }. Pergunta repetida (sem acento/caixa) é recusada.
function validarPerguntas(lista) {
  if (!Array.isArray(lista) || !lista.length) return { erro: 'Informe pelo menos uma pergunta no questionário.' };
  if (lista.length > LIMITES.perguntas) return { erro: 'Máximo de ' + LIMITES.perguntas + ' perguntas por questionário.' };
  const perguntas = [];
  const textos = new Set();
  const ids = new Set();
  for (let i = 0; i < lista.length; i++) {
    const bruto = lista[i];
    const textoPergunta = typeof bruto === 'string' ? bruto.trim()
      : (bruto && typeof bruto === 'object' && !Array.isArray(bruto) && typeof bruto.texto === 'string' ? bruto.texto.trim() : '');
    if (textoPergunta.length < 5) return { erro: 'Pergunta ' + (i + 1) + ': escreva a pergunta (pelo menos 5 letras).' };
    const limpo = textoPergunta.slice(0, 300);
    if (textos.has(chaveTexto(limpo))) return { erro: 'Pergunta repetida: "' + limpo + '". Deixe cada pergunta diferente.' };
    textos.add(chaveTexto(limpo));
    let id = (bruto && typeof bruto === 'object' && /^[A-Za-z0-9_-]{1,40}$/.test(String(bruto.id || '')))
      ? String(bruto.id) : (slug(limpo) || 'pergunta-' + (i + 1));
    if (ids.has(id)) id = id + '-' + (i + 1);
    ids.add(id);
    perguntas.push({ id, texto: limpo });
  }
  return { perguntas };
}

function validarPeriodo(inicio, fim) {
  if (!dataValida(inicio) || !dataValida(fim)) return { erro: 'Informe o período da avaliação com datas válidas (início e fim).' };
  if (inicio > fim) return { erro: 'Período inválido: a data de início é depois da data de fim.' };
  return { periodo_inicio: inicio, periodo_fim: fim };
}

// Nota do termômetro: inteiro de 1 a 5. Qualquer outra coisa é
// recusada — nunca vira nota inventada.
function notaValida(v) {
  let n = v;
  if (typeof n === 'string' && /^\d+$/.test(n.trim())) n = Number(n.trim());
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 5) return null;
  return n;
}

// Valida as notas de uma resposta contra as perguntas da solicitação:
// todas respondidas, nenhuma pergunta estranha.
function validarResposta(perguntas, notasBrutas, ressalvaBruta) {
  const notas = (notasBrutas && typeof notasBrutas === 'object' && !Array.isArray(notasBrutas)) ? notasBrutas : null;
  if (!notas) return { erro: 'Responda às perguntas com nota de 1 a 5.' };
  const ids = new Set(perguntas.map(p => p.id));
  for (const chave of Object.keys(notas)) {
    if (!ids.has(chave)) return { erro: 'Resposta com pergunta que não está no questionário — recarregue o termômetro e responda de novo.' };
  }
  const limpas = {};
  for (const p of perguntas) {
    const nota = notaValida(notas[p.id]);
    if (nota === null) return { erro: 'Dê nota de 1 a 5 na pergunta: "' + p.texto + '".' };
    limpas[p.id] = nota;
  }
  if (ressalvaBruta !== undefined && ressalvaBruta !== null && typeof ressalvaBruta !== 'string') {
    return { erro: 'A ressalva/comentário deve ser um texto.' };
  }
  return { notas: limpas, ressalva: texto(ressalvaBruta, 2000) };
}

function mediaNotas(notas) {
  const valores = Object.values(notas || {}).filter(v => typeof v === 'number' && Number.isFinite(v));
  if (!valores.length) return null;
  return arred2(valores.reduce((s, v) => s + v, 0) / valores.length);
}

// Consolidado de um avaliado numa solicitação, SEM autor: nota final
// (média de todas as notas), média por pergunta, contagem de
// respostas e ressalvas sem autor. Sem respostas: nota null (nunca
// inventada).
function consolidar(solicitacao, respostas) {
  const perguntas = normalizarPerguntas(solicitacao && solicitacao.perguntas);
  const lista = arr(respostas);
  const porPergunta = perguntas.map(p => {
    const valores = lista.map(r => r.notas && r.notas[p.id]).filter(v => typeof v === 'number' && Number.isFinite(v));
    return {
      pergunta_id: p.id, texto: p.texto,
      media: valores.length ? arred2(valores.reduce((s, v) => s + v, 0) / valores.length) : null,
      respostas: valores.length
    };
  });
  const todas = [];
  for (const r of lista) {
    for (const p of perguntas) {
      const v = r.notas && r.notas[p.id];
      if (typeof v === 'number' && Number.isFinite(v)) todas.push(v);
    }
  }
  return {
    nota_final: todas.length ? arred2(todas.reduce((s, v) => s + v, 0) / todas.length) : null,
    respostas_qtd: lista.length,
    por_pergunta: porPergunta,
    ressalvas: lista.map(r => texto(r.ressalva, 2000)).filter(Boolean)
  };
}

// Cargo que indica supervisão/liderança (para "todos os supervisores
// indicados" sem selecionar um a um). Sem cargo de liderança na
// empresa, o servidor orienta a selecionar manualmente.
function ehCargoLideranca(cargo) {
  return /supervisor|lider|líder|gerente|coordenador|encarregado|chefe/i.test(String(cargo || ''));
}

function auditar(estado, ator, acao, detalhe, agoraISO) {
  estado.auditoria = estado.auditoria || [];
  estado.auditoria.push({
    em: agoraISO,
    ator: ator ? { nome: texto(ator.nome, 120), matricula: texto(ator.matricula, 60) } : null,
    acao, detalhe: texto(detalhe, 500)
  });
  estado.auditoria = estado.auditoria.slice(-LIMITES.auditoria);
}

// ---------------------------------------------------------------------------
// Ponte EDRAS — pessoas.lideranca (contrato exato, só agregados):
// período mais recente (maior periodo_fim; desempate maior
// periodo_inicio) entre as solicitações; avaliados = supervisores
// indicados únicos naquele período, respostas = total de respostas
// do período, media = média de todas as notas (1–5) ou null sem
// resposta. Sem solicitação: media null, zeros, periodo null.
// Nenhum nome/matrícula/autor/ressalva sai daqui.
// ---------------------------------------------------------------------------
function agregadoLideranca(estadoBruto) {
  const vazio = { media: null, avaliados: 0, respostas: 0, periodo: null };
  const estado = (estadoBruto && typeof estadoBruto === 'object' && !Array.isArray(estadoBruto)) ? estadoBruto : null;
  if (!estado) return vazio;
  const solicitacoes = arr(estado.solicitacoes).filter(s =>
    dataValida(s.periodo_inicio) && dataValida(s.periodo_fim));
  if (!solicitacoes.length) return vazio;
  let periodoFim = '';
  let periodoInicio = '';
  for (const s of solicitacoes) {
    if (s.periodo_fim > periodoFim || (s.periodo_fim === periodoFim && s.periodo_inicio > periodoInicio)) {
      periodoFim = s.periodo_fim;
      periodoInicio = s.periodo_inicio;
    }
  }
  const doPeriodo = solicitacoes.filter(s => s.periodo_inicio === periodoInicio && s.periodo_fim === periodoFim);
  const idsSolicitacoes = new Set(doPeriodo.map(s => String(s.id)));
  const avaliados = new Set();
  for (const s of doPeriodo) {
    for (const a of arr(s.avaliados)) {
      if (a.id !== undefined && a.id !== null && String(a.id) !== '') avaliados.add(String(a.id));
    }
  }
  const perguntasPorSolicitacao = new Map(doPeriodo.map(s => [String(s.id), normalizarPerguntas(s.perguntas).map(p => p.id)]));
  const respostas = arr(estado.respostas).filter(r => idsSolicitacoes.has(String(r.solicitacao_id)));
  const notas = [];
  for (const r of respostas) {
    const ids = perguntasPorSolicitacao.get(String(r.solicitacao_id)) || [];
    for (const id of ids) {
      const v = r.notas && r.notas[id];
      if (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 5) notas.push(v);
    }
  }
  return {
    media: notas.length ? arred2(notas.reduce((s, v) => s + v, 0) / notas.length) : null,
    avaliados: avaliados.size,
    respostas: respostas.length,
    periodo: { inicio: periodoInicio, fim: periodoFim }
  };
}

module.exports = {
  PERGUNTAS_PADRAO, LIMITES,
  estadoPadrao, normalizarEstado, validarPerguntas, validarPeriodo,
  notaValida, validarResposta, mediaNotas, consolidar,
  ehCargoLideranca, agregadoLideranca, auditar, novoId, texto, dataValida
};
