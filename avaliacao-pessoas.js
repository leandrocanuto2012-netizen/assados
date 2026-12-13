'use strict';
/**
 * Avaliação de Pessoas (AGP) para RH — núcleo puro.
 * Estado por empresa em configuracoes_sistema (chave
 * 'avaliacao_pessoas', JSON, sem migração), mesmo padrão do
 * recrutamento. Sem gerar avaliação, nada muda para a empresa
 * (Casa de Assados idêntica).
 *
 * Regras:
 * - Critérios configuráveis com peso e fonte de dado automático
 *   (vendas, produção, ponto, tarefas ou manual). O dado automático
 *   é calculado do período a partir das coleções reais da empresa e
 *   mostrado como evidência ao lado da nota; a nota do critério
 *   (1 a 5) é sempre do avaliador — o sistema nunca inventa nota a
 *   partir de contagem nem dado que não existe. Fonte manual (ou
 *   sem registro no período) fica só com a nota do avaliador.
 * - Nota geral = média ponderada pelos pesos, entre 1 e 5.
 * - Emissão exige confirmação explícita (conferida no servidor):
 *   a prévia mostra quem recebe antes de gerar/enviar.
 * - Envio honesto: relatório fica na área do funcionário com
 *   notificação interna registrada; e-mail/WhatsApp externo só com
 *   transporte configurado — sem ele, registra "não enviado".
 * - Ponte EDRAS: agregadoAgp() devolve só agregados (média,
 *   distribuição, contagem, período) — nenhum dado pessoal.
 */
const crypto = require('crypto');

const FONTES = ['manual', 'vendas', 'producao', 'ponto', 'tarefas'];
const CRITERIOS_PADRAO = [
  { id: 'produtividade', nome: 'Produtividade', peso: 3, fonte: 'vendas' },
  { id: 'qualidade', nome: 'Qualidade', peso: 2, fonte: 'manual' },
  { id: 'pontualidade', nome: 'Pontualidade', peso: 2, fonte: 'ponto' },
  { id: 'trabalho-em-equipe', nome: 'Trabalho em equipe', peso: 1, fonte: 'manual' },
  { id: 'iniciativa', nome: 'Iniciativa', peso: 1, fonte: 'tarefas' }
];
const LIMITES = { criterios: 12, avaliacoes: 5000, auditoria: 500 };

function estadoPadrao() {
  return { criterios: CRITERIOS_PADRAO.map(c => ({ ...c })), avaliacoes: [], auditoria: [] };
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

function normalizarCriterio(c) {
  if (!c || typeof c !== 'object') return null;
  const nome = texto(c.nome, 80);
  const peso = Number(c.peso);
  if (nome.length < 2 || !Number.isFinite(peso) || peso <= 0 || peso > 100) return null;
  const id = /^[A-Za-z0-9_-]{1,40}$/.test(String(c.id || '')) ? String(c.id) : (slug(nome) || 'criterio');
  return { id, nome, peso, fonte: FONTES.includes(c.fonte) ? c.fonte : 'manual' };
}
function normalizarEstado(bruto) {
  const b = (bruto && typeof bruto === 'object' && !Array.isArray(bruto)) ? bruto : {};
  const e = estadoPadrao();
  if (Array.isArray(b.criterios) && b.criterios.length) {
    const criterios = b.criterios.map(normalizarCriterio).filter(Boolean);
    const ids = new Set();
    const unicos = criterios.filter(c => !ids.has(c.id) && ids.add(c.id));
    if (unicos.length) e.criterios = unicos.slice(0, LIMITES.criterios);
  }
  e.avaliacoes = arr(b.avaliacoes);
  e.auditoria = arr(b.auditoria);
  return e;
}

// Valida a configuração de critérios enviada pelo RH (nome, peso,
// fonte). Id preservado quando válido; senão nasce do nome. Nome
// repetido (sem acento/caixa) é recusado.
function validarCriterios(lista) {
  if (!Array.isArray(lista) || !lista.length) return { erro: 'Informe pelo menos um critério de avaliação.' };
  if (lista.length > LIMITES.criterios) return { erro: 'Máximo de ' + LIMITES.criterios + ' critérios por avaliação.' };
  const criterios = [];
  const nomes = new Set();
  const ids = new Set();
  for (let i = 0; i < lista.length; i++) {
    const c = lista[i];
    if (!c || typeof c !== 'object' || Array.isArray(c)) return { erro: 'Critério ' + (i + 1) + ' inválido — confira nome, peso e fonte.' };
    if (typeof c.nome !== 'string' || c.nome.trim().length < 2) return { erro: 'Critério ' + (i + 1) + ': informe o nome (pelo menos 2 letras).' };
    const nome = c.nome.trim().slice(0, 80);
    if (nomes.has(chaveTexto(nome))) return { erro: 'Critério repetido: "' + nome + '". Deixe cada critério com um nome diferente.' };
    nomes.add(chaveTexto(nome));
    let peso = c.peso;
    if (typeof peso === 'string' && /^\d+([.,]\d+)?$/.test(peso.trim())) peso = Number(peso.trim().replace(',', '.'));
    if (typeof peso !== 'number' || !Number.isFinite(peso) || peso <= 0 || peso > 100) {
      return { erro: 'Critério "' + nome + '": peso inválido — informe um número maior que zero (ex.: 1, 2 ou 3).' };
    }
    const fonte = c.fonte === undefined || c.fonte === null || c.fonte === '' ? 'manual' : c.fonte;
    if (!FONTES.includes(fonte)) return { erro: 'Critério "' + nome + '": fonte inválida. Use manual, vendas, producao, ponto ou tarefas.' };
    let id = /^[A-Za-z0-9_-]{1,40}$/.test(String(c.id || '')) ? String(c.id) : (slug(nome) || 'criterio-' + (i + 1));
    if (ids.has(id)) id = id + '-' + (i + 1);
    ids.add(id);
    criterios.push({ id, nome, peso, fonte });
  }
  return { criterios };
}

function validarPeriodo(inicio, fim) {
  if (!dataValida(inicio) || !dataValida(fim)) return { erro: 'Informe o período da avaliação com datas válidas (início e fim).' };
  if (inicio > fim) return { erro: 'Período inválido: a data de início é depois da data de fim.' };
  return { periodo_inicio: inicio, periodo_fim: fim };
}

// Nota do avaliador: número de 1 a 5 (aceita "4,5"). Qualquer outra
// coisa é recusada — nunca vira nota inventada.
function notaValida(v) {
  let n = v;
  if (typeof n === 'string' && /^\d+([.,]\d+)?$/.test(n.trim())) n = Number(n.trim().replace(',', '.'));
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 1 || n > 5) return null;
  return arred2(n);
}

// Média ponderada 1–5 com detalhe por critério. `notas` é um mapa
// criterio_id -> nota do avaliador; critério sem nota é erro (quem
// chama monta a mensagem com o nome do funcionário).
function calcular(criterios, notas) {
  const mapa = (notas && typeof notas === 'object' && !Array.isArray(notas)) ? notas : {};
  const detalhe = [];
  let somaPesos = 0;
  let somaPonderada = 0;
  for (const c of criterios) {
    const nota = notaValida(mapa[c.id]);
    if (nota === null) return { erro_criterio: c };
    detalhe.push({ criterio_id: c.id, nome: c.nome, peso: c.peso, fonte: c.fonte, nota });
    somaPesos += c.peso;
    somaPonderada += nota * c.peso;
  }
  if (!somaPesos) return { erro_criterio: criterios[0] || null };
  return { detalhe, nota_geral: arred2(somaPonderada / somaPesos) };
}

// ---------------------------------------------------------------------------
// Dados automáticos do período (evidência, não nota). Coleções já
// escopadas na empresa pelo servidor. `dia(v)` converte instante
// para AAAA-MM-DD no calendário da empresa; data pura passa direto.
// Sem registro, a contagem é zero real do sistema; fonte manual
// devolve null (só nota do avaliador).
// ---------------------------------------------------------------------------
function metricasFuncionario(funcionario, dados, periodo, dia) {
  const f = funcionario || {};
  const d = dados || {};
  const matricula = String(f.matricula || '').trim().toLowerCase();
  const noPeriodo = (v) => {
    const s = dia ? dia(v) : String(v || '').slice(0, 10);
    return !!s && s >= periodo.periodo_inicio && s <= periodo.periodo_fim;
  };
  const norm = (v) => String(v || '').trim().toUpperCase();

  const vendas = (Array.isArray(d.vendas) ? d.vendas : []).filter(v => v
    && matricula && String(v.operador_matricula || '').trim().toLowerCase() === matricula
    && !norm(v.status).includes('CANCEL') && !norm(v.status).includes('ESTORN')
    && noPeriodo(v.data || v.criado_em || v.created_at));
  const producao = (Array.isArray(d.producao) ? d.producao : []).filter(o => o
    && matricula && String(o.concluido_por || '').trim().toLowerCase() === matricula
    && norm(o.status) === 'CONCLUIDA'
    && noPeriodo(o.concluido_em || o.criado_em));
  const ponto = (Array.isArray(d.ponto) ? d.ponto : []).filter(p => p
    && String(p.funcionario_id) === String(f.id)
    && noPeriodo(p.data_registro || p.data || p.created_at));
  const tarefasChecklist = (Array.isArray(d.checklists) ? d.checklists : []).filter(c => c
    && (String(c.responsavel_execucao_id) === String(f.id) || String(c.iniciado_por) === String(f.id))
    && (c.finalizado === true || ['CONCLUIDO', 'CONCLUIDA', 'APROVADO'].includes(norm(c.status)))
    && noPeriodo(c.finalizado_em || c.data_execucao || c.iniciado_em || c.criado_em));
  const tarefasOs = (Array.isArray(d.ordens_servico) ? d.ordens_servico : []).filter(o => o
    && String(o.responsavel_id) === String(f.id)
    && ['CONCLUIDA', 'CONCLUIDO'].includes(norm(o.status))
    && noPeriodo(o.concluido_em || o.created_at || o.criado_em));
  const tarefasCrm = (Array.isArray(d.crm_atividades) ? d.crm_atividades : []).filter(a => a
    && String(a.vendedor_id) === String(f.id)
    && ['CONCLUIDA', 'CONCLUIDO', 'REALIZADA', 'REALIZADO'].includes(norm(a.status))
    && noPeriodo(a.concluido_em || a.atualizado_em || a.criado_em));

  return {
    vendas: { qtd: vendas.length, total: arred2(vendas.reduce((s, v) => s + (Number(v.total ?? v.valor_total ?? v.valor ?? 0) || 0), 0)) },
    producao: { ordens_concluidas: producao.length, quantidade: arred2(producao.reduce((s, o) => s + (Number(o.quantidade) || 0), 0)) },
    ponto: {
      dias_registrados: ponto.length,
      dias_completos: ponto.filter(p => norm(p.situacao) === 'COMPLETO' || (p.entrada && p.saida)).length,
      dias_incompletos: ponto.filter(p => norm(p.situacao) === 'INCOMPLETO' || !(p.entrada && p.saida)).length,
      horas_trabalhadas: arred2(ponto.reduce((s, p) => s + (Number(p.horas_trabalhadas) || 0), 0))
    },
    tarefas: { concluidas: tarefasChecklist.length + tarefasOs.length + tarefasCrm.length }
  };
}
// Dado automático de um critério: null quando a fonte é manual.
function dadoAutomatico(criterio, metricas) {
  if (!criterio || criterio.fonte === 'manual' || !metricas) return null;
  return metricas[criterio.fonte] || null;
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
// Ponte EDRAS — pessoas.agp (contrato exato, só agregados):
// avaliação mais recente por funcionário dentro do período mais
// recente (maior periodo_fim; desempate maior periodo_inicio).
// Sem avaliação: sem_dados true, media null, distribuição zerada.
// Nenhum nome/matrícula/e-mail sai daqui.
// ---------------------------------------------------------------------------
function agregadoAgp(estadoBruto) {
  const vazio = {
    sem_dados: true, media_geral: null,
    distribuicao: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 },
    avaliados: 0, periodo_inicio: null, periodo_fim: null
  };
  const estado = (estadoBruto && typeof estadoBruto === 'object' && !Array.isArray(estadoBruto)) ? estadoBruto : null;
  if (!estado) return vazio;
  const avaliacoes = arr(estado.avaliacoes).filter(a =>
    dataValida(a.periodo_inicio) && dataValida(a.periodo_fim)
    && typeof a.nota_geral === 'number' && Number.isFinite(a.nota_geral)
    && a.funcionario_id !== undefined && a.funcionario_id !== null && String(a.funcionario_id) !== '');
  if (!avaliacoes.length) return vazio;
  let periodoFim = '';
  let periodoInicio = '';
  for (const a of avaliacoes) {
    if (a.periodo_fim > periodoFim || (a.periodo_fim === periodoFim && a.periodo_inicio > periodoInicio)) {
      periodoFim = a.periodo_fim;
      periodoInicio = a.periodo_inicio;
    }
  }
  const recentes = new Map();
  for (const a of avaliacoes) {
    if (a.periodo_inicio !== periodoInicio || a.periodo_fim !== periodoFim) continue;
    const chave = String(a.funcionario_id);
    const atual = recentes.get(chave);
    if (!atual || String(a.gerado_em || '') >= String(atual.gerado_em || '')) recentes.set(chave, a);
  }
  const lista = [...recentes.values()];
  if (!lista.length) return vazio;
  const distribuicao = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
  let soma = 0;
  for (const a of lista) {
    const nota = Math.min(5, Math.max(1, a.nota_geral));
    soma += nota;
    distribuicao[String(Math.min(5, Math.max(1, Math.round(nota))))] += 1;
  }
  return {
    sem_dados: false,
    media_geral: arred2(soma / lista.length),
    distribuicao,
    avaliados: lista.length,
    periodo_inicio: periodoInicio,
    periodo_fim: periodoFim
  };
}

module.exports = {
  FONTES, CRITERIOS_PADRAO, LIMITES,
  estadoPadrao, normalizarEstado, validarCriterios, validarPeriodo,
  notaValida, calcular, metricasFuncionario, dadoAutomatico,
  agregadoAgp, auditar, novoId, texto, dataValida
};
