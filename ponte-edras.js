'use strict';
/**
 * Ponte autorizada LcA-ERP -> EDRAS 360° (diagnóstico).
 *
 * Regra de ouro: o EDRAS só lê o resumo de uma empresa se o ADM dela
 * autorizou explicitamente (opt-in registrado, revogável a qualquer
 * momento, revogação imediata). Sem opt-in, nada sai. O resumo é só
 * agregado financeiro/estoque — nunca senhas, nunca dados pessoais de
 * clientes ou funcionários.
 *
 * Este módulo é puro (sem banco, sem rede): comparação do segredo
 * compartilhado, estado da autorização e o cálculo do diagnóstico a
 * partir das coleções já escopadas na empresa — financeiro/estoque e,
 * quando o servidor passa `dados.recrutamento`, o bloco `pessoas`
 * (agregados de RH: vagas/candidatos só em contagens, sem nome,
 * e-mail ou documento de candidato; eNPS "melhor empresa para
 * trabalhar" sem dados enquanto não houver pesquisa de clima no ERP
 * — índice nunca inventado; e `pessoas.agp`, agregados da Avaliação
 * de Pessoas vindos de `dados.agp`: média/distribuição/contagem do
 * período mais recente, sem nenhum dado pessoal — sem avaliação,
 * sem_dados true e média null; e `pessoas.lideranca`, agregados da
 * avaliação sigilosa de supervisores vindos de `dados.lideranca`:
 * { media, avaliados, respostas, periodo } do período mais recente,
 * sem autor nem ressalva — sem solicitação, media null e periodo
 * null). Sem `dados.recrutamento`, sem `dados.agp` e sem
 * `dados.lideranca`, `pessoas` é null (sem fonte, não zero inventado).
 * O servidor
 * (server-supabase.js) cuida de sessão, persistência
 * (configuracoes_sistema, chave `ponte_edras_estado`, JSON por
 * empresa — sobrevive a restart sem migração) e das rotas:
 *
 *   GET  /api/ponte-edras/autorizacao   (ADM da empresa)
 *   POST /api/ponte-edras/autorizacao   (ADM: { autorizar: true|false })
 *   GET  /api/ponte-edras/ecossistema   (qualquer usuário logado da
 *        empresa: estado do selo LcA Dash AI / LcA ERP, só booleanos)
 *   GET  /api/ponte-edras/estado?empresa_id=<id>
 *        header X-Ponte-Secret: só { autorizado, autorizado_em }
 *        sem env -> 503 · segredo errado/ausente -> 401
 *        empresa inexistente -> 404 (só depois do segredo válido)
 *   GET  /api/ponte-edras/movimentacoes?empresa_id=<id>&data=AAAA-MM-DD
 *        mesmo segredo/opt-in do diagnóstico; linha do tempo real
 *        do dia (America/Sao_Paulo), sem senhas/documentos
 *   GET  /api/ponte-edras/diagnostico?empresa_id=<id>
 *        header X-Ponte-Secret = env PONTE_EDRAS_SECRET
 *        sem env -> 503 · segredo errado/ausente -> 401
 *        sem opt-in (ou revogado) -> 403 · autorizado -> 200 resumo
 *
 * O resumo inclui o bloco `tributos` plano (antiga x nova IBS/CBS,
 * destaque separado de recolher, aninhado preservado) para TODOS os
 * 17 segmentos e também sem segmento publicado (fallback padrão +
 * aviso_contador) — contrato em docs/ESPELHO_TRIBUTOS_EDRAS.md.
 */
const crypto = require('node:crypto');
const avaliacaoPessoas = require('./avaliacao-pessoas');
const avaliacaoLideranca = require('./avaliacao-lideranca');
// Fiação real do fiscal na ponte (2026-12-17): o servidor já importa
// esta ponte para a rota do diagnóstico, então o bloco `tributos`
// abaixo usa o mesmo calcularFiscal da Reforma Tributária em
// produção — não é código só de teste. Contrato em
// docs/ESPELHO_TRIBUTOS_EDRAS.md.
const fiscalReforma = require('./fiscal-reforma');
// ETL ligado a fluxo real (Leandro, 2026-12-29): montarMovimentacoes
// abaixo usa transformarLote de etl.js no miolo (validar instante/dia
// e formatar o item). Entrada/saida da rota identicas; ver
// docs/ARQUITETURA.md e testes/ponte-edras-etl-movimentacoes.test.js.
const { transformarLote } = require('./etl');

const HISTORICO_MAX = 100;
const LEITURAS_MAX = 100;

function arred2(v) { return Math.round((Number(v) || 0) * 100) / 100; }

// Comparação em tempo constante: os dois lados viram hash SHA-256 de
// tamanho fixo antes do timingSafeEqual, então nem o tamanho do
// segredo vaza pelo tempo de resposta.
function segredoConfere(recebido, esperado) {
  // Espaço/quebra de linha nas pontas (cola no Render) não faz parte
  // do segredo: o EDRAS já lê a env com strip, então o ERP corta os
  // dois lados igual — senão o mesmo valor colado com espaço final
  // num serviço só vira 401 "segredo recusado" sem motivo visível.
  const esp = String(esperado || '').trim();
  if (!esp) return false;
  const rec = String(recebido || '').trim();
  if (!rec) return false;
  const a = crypto.createHash('sha256').update(rec, 'utf8').digest();
  const b = crypto.createHash('sha256').update(esp, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function estadoPadrao() {
  return {
    autorizado: false,
    autorizado_em: null,
    autorizado_por: null, // { matricula, nome }
    historico: [], // [{ acao: 'autorizou'|'revogou', em, por: {matricula, nome} }]
    // [{ em, resultado: 'ok'|'sem_autorizacao' (diagnóstico) |
    //    'estado_autorizado'|'estado_sem_autorizacao' (selo/estado) }]
    leituras: []
  };
}

function normalizarPor(por) {
  if (!por || typeof por !== 'object') return null;
  const matricula = por.matricula ? String(por.matricula) : null;
  const nome = por.nome ? String(por.nome) : null;
  if (!matricula && !nome) return null;
  return { matricula, nome };
}

function normalizarEstado(bruto) {
  const estado = estadoPadrao();
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return estado;
  estado.autorizado = bruto.autorizado === true;
  estado.autorizado_em = estado.autorizado && bruto.autorizado_em ? String(bruto.autorizado_em) : null;
  estado.autorizado_por = estado.autorizado ? normalizarPor(bruto.autorizado_por) : null;
  if (Array.isArray(bruto.historico)) {
    estado.historico = bruto.historico
      .filter(h => h && (h.acao === 'autorizou' || h.acao === 'revogou') && h.em)
      .map(h => ({ acao: h.acao, em: String(h.em), por: normalizarPor(h.por) }))
      .slice(-HISTORICO_MAX);
  }
  if (Array.isArray(bruto.leituras)) {
    estado.leituras = bruto.leituras
      .filter(l => l && l.em && ['ok', 'sem_autorizacao', 'estado_autorizado', 'estado_sem_autorizacao'].includes(l.resultado))
      .map(l => ({ em: String(l.em), resultado: l.resultado }))
      .slice(-LEITURAS_MAX);
  }
  return estado;
}

// Autorizar/revogar. Idempotente: repetir o estado atual não mexe em
// autorizado_em nem duplica histórico (mudou=false). Revogar limpa
// autorizado_em/por do estado atual — quem/quando fica no histórico.
function aplicarAutorizacao(estadoAtual, { autorizar, por, em }) {
  const estado = normalizarEstado(estadoAtual);
  const alvo = autorizar === true;
  if (estado.autorizado === alvo) return { estado, mudou: false };
  const ator = normalizarPor(por);
  estado.autorizado = alvo;
  estado.autorizado_em = alvo ? String(em) : null;
  estado.autorizado_por = alvo ? ator : null;
  estado.historico = [...estado.historico, { acao: alvo ? 'autorizou' : 'revogou', em: String(em), por: ator }]
    .slice(-HISTORICO_MAX);
  return { estado, mudou: true };
}

// Indicador de ecossistema (selo do painel): verde "LcA Dash AI" só
// quando a empresa autorizou a ponte, a assinatura dela não está
// vencida/bloqueada (estados reais de assinatura.js) E a ponte está
// configurada no servidor (PONTE_EDRAS_SECRET presente — sem ele o
// EDRAS recebe 503 e não lê nada, então verde seria falso). Revogar,
// vencer, bloquear ou desconfigurar volta para o vermelho "LcA ERP"
// — o nome do sistema em que o cliente está. Trial/ativa/isenta/sem
// plano não desligam o selo por si sós: quem liga é o opt-in. É
// indicador visual; a regra de leitura do diagnóstico continua
// sendo só o opt-in (+ segredo, conferido na rota).
function estadoEcossistema({ autorizado, situacaoAssinatura, ponteConfigurada } = {}) {
  const optIn = autorizado === true;
  const situacao = String(situacaoAssinatura || '');
  if (!optIn) return { ligado: false, autorizado: false, motivo: 'sem_autorizacao' };
  if (situacao === 'bloqueada') return { ligado: false, autorizado: true, motivo: 'assinatura_bloqueada' };
  if (situacao === 'vencida') return { ligado: false, autorizado: true, motivo: 'assinatura_vencida' };
  if (ponteConfigurada === false) return { ligado: false, autorizado: true, motivo: 'ponte_nao_configurada' };
  return { ligado: true, autorizado: true, motivo: 'autorizado' };
}

function registrarLeitura(estadoAtual, { em, resultado }) {
  const estado = normalizarEstado(estadoAtual);
  estado.leituras = [...estado.leituras, { em: String(em), resultado }]
    .slice(-LEITURAS_MAX);
  return estado;
}

// ---------------------------------------------------------------------------
// Diagnóstico (resumo agregado, só da empresa pedida)
// Convenções iguais às do painel do grupo (resumoEmpresaGrupo):
// venda cancelada/estornada não conta; conta aberta = ABERTO/PENDENTE/
// VENCIDO etc.; despesa do período = conta a pagar baixada com data de
// pagamento no período (sem ela, vale o vencimento). Campo sem dado é
// 0 (contagem/soma) ou null (razão sem denominador) — nunca inventado.
// ---------------------------------------------------------------------------
const STATUS_CONTA_ABERTA = ['ABERTO', 'ABERTA', 'PENDENTE', 'AGUARDANDO_CAIXA', 'VENCIDO', 'VENCIDA'];
const STATUS_CONTA_BAIXADA = ['PAGO', 'BAIXADO', 'BAIXADA', 'QUITADO', 'QUITADA'];
const TIPOS_RECEBER = ['RECEBER', 'RECEITA', 'CREDITO', 'CRÉDITO'];
const TIPOS_PAGAR = ['PAGAR', 'DESPESA', 'DEBITO', 'DÉBITO'];

function somarDiasISO(iso, dias) {
  const d = new Date(String(iso).slice(0, 10) + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// Bloco `pessoas` (RH) a partir do estado de recrutamento da empresa
// ({ vagas, candidatos, etapas }, ver recrutamento.js). Só contagens:
// nenhum nome/e-mail/documento de candidato sai daqui. Sem estado
// (null/ausente) devolve null — sem fonte não é zero. Estado vazio
// real devolve zeros reais. eNPS: não existe pesquisa de clima no
// ERP hoje, então vai sempre sem dados (nunca índice inventado).
function montarPessoas(recrutamento, hojeISO, dia, agp, lideranca) {
  const temRecrutamento = recrutamento && typeof recrutamento === 'object' && !Array.isArray(recrutamento);
  const temAgp = agp && typeof agp === 'object' && !Array.isArray(agp);
  const temLideranca = lideranca && typeof lideranca === 'object' && !Array.isArray(lideranca);
  if (!temRecrutamento && !temAgp && !temLideranca) return null;
  if (!temRecrutamento) recrutamento = {};
  const vagas = (Array.isArray(recrutamento.vagas) ? recrutamento.vagas : []).filter(v => v && typeof v === 'object');
  const candidatos = (Array.isArray(recrutamento.candidatos) ? recrutamento.candidatos : []).filter(c => c && typeof c === 'object');
  const situacao = (c) => String(c.situacao || '').trim().toLowerCase();
  const publicadas = vagas.filter(v => v.publicada === true);
  // Aberta = publicada e prazo não vencido (sem prazo = aberta),
  // mesma regra de recrutamento.js:vagaAberta.
  const abertas = publicadas.filter(v => {
    if (!v.prazo) return true;
    const prazo = dia(v.prazo);
    return !!prazo && prazo >= hojeISO;
  });
  const vagasComContratado = new Set(candidatos
    .filter(c => situacao(c) === 'contratado' && c.vaga_id !== undefined && c.vaga_id !== null)
    .map(c => String(c.vaga_id)));
  const emProcesso = candidatos.filter(c => {
    const s = situacao(c);
    return s === '' || s === 'em_processo';
  });
  const porEtapa = new Map();
  for (const c of emProcesso) {
    // Só etapa_id em formato de identificador entra como chave —
    // texto livre nunca vira chave do resumo (não vaza dado pessoal).
    const etapa = String(c.etapa || '').trim();
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(etapa)) continue;
    porEtapa.set(etapa, (porEtapa.get(etapa) || 0) + 1);
  }
  return {
    vagas_publicadas_qtd: publicadas.length,
    vagas_abertas_qtd: abertas.length,
    vagas_nao_preenchidas_qtd: abertas
      .filter(v => v.id === undefined || v.id === null || !vagasComContratado.has(String(v.id))).length,
    candidatos_em_processo_qtd: emProcesso.length,
    candidatos_por_etapa: Object.fromEntries(porEtapa),
    banco_talentos_qtd: candidatos.filter(c => situacao(c) === 'banco_talentos').length,
    contratacoes_qtd: candidatos.filter(c => situacao(c) === 'contratado').length,
    melhor_empresa_para_trabalhar: { enps: null, respostas_qtd: 0, fonte: null, sem_dados: true },
    agp: avaliacaoPessoas.agregadoAgp(temAgp ? agp : null),
    lideranca: avaliacaoLideranca.agregadoLideranca(temLideranca ? lideranca : null)
  };
}

// Bloco `acessos` (espelho fora do posto/horário): contagens dos
// últimos 30 dias + últimos 10 eventos, a partir do estado de
// horário de acesso da empresa (dados.acessos). Espelho agregado:
// nome/matrícula do funcionário NÃO saem daqui (LGPD); IP também não. Sem registro nenhum =
// sem_dados true e contagens null — número nunca inventado.
// Não mexe em score nem em nível de confiança (isso é do EDRAS).
// Suporte master espelhado (só com ponte autorizada): liberação
// vigente, solicitação pendente e último relatório/log ao sair.
// Sem senha/token; ações só com data e descrição.
function montarSuporteMaster(bruto) {
  if (!bruto || typeof bruto !== 'object') return null;
  const texto = (v, max) => (typeof v === 'string' && v.trim()) ? v.trim().slice(0, max || 300) : null;
  const sol = (bruto.solicitacao && typeof bruto.solicitacao === 'object') ? bruto.solicitacao : null;
  const log = (bruto.ultimo_log && typeof bruto.ultimo_log === 'object') ? bruto.ultimo_log : null;
  const logGrupo = (bruto.ultimo_log_grupo && typeof bruto.ultimo_log_grupo === 'object') ? bruto.ultimo_log_grupo : null;
  const montarLog = (l) => l ? {
    em: texto(l.em, 40),
    mensagem: texto(l.mensagem, 500),
    acoes: (Array.isArray(l.acoes) ? l.acoes : []).slice(-50).map(a => ({
      em: texto(a && a.em, 40), acao: texto(a && a.acao, 160), por: texto(a && a.por, 120)
    })).filter(a => a.acao)
  } : null;
  return {
    liberado: bruto.liberado === true,
    solicitacao: sol ? {
      tipo: texto(sol.tipo, 60), status: texto(sol.status, 60),
      mensagem: texto(sol.mensagem, 500), por_nome: texto(sol.por_nome, 120), em: texto(sol.em, 40)
    } : null,
    ultimo_log: montarLog(log),
    ultimo_log_grupo: montarLog(logGrupo)
  };
}

function montarAcessos(estadoHorario, hojeISO, dia) {
  const lista = (estadoHorario && typeof estadoHorario === 'object'
    && Array.isArray(estadoHorario.acessos))
    ? estadoHorario.acessos.filter(a => a && typeof a === 'object' && a.em)
    : null;
  if (!lista || lista.length === 0) {
    return {
      sem_dados: true,
      total_30d: null,
      fora_horario_30d: null,
      liberados_por_codigo_30d: null,
      liberados_por_excecao_30d: null,
      recusados_30d: null,
      ultimos: []
    };
  }
  const fim = String(hojeISO).slice(0, 10);
  const inicio = somarDiasISO(fim, -29); // 30 dias, hoje incluso
  const noPeriodo = lista.filter(a => {
    const d = dia(a.em);
    return d && d >= inicio && d <= fim;
  });
  const ultimos = [...lista]
    .sort((a, b) => String(b.em).localeCompare(String(a.em)))
    .slice(0, 10)
    .map(a => ({
      em: a.em,
      fora_horario: a.fora_horario === true,
      liberado_por_codigo: a.liberado_por_codigo === true,
      liberado_por_excecao: a.liberado_por_excecao === true,
      resultado: a.resultado === 'recusado' ? 'recusado' : 'entrou'
    }));
  return {
    sem_dados: false,
    total_30d: noPeriodo.length,
    fora_horario_30d: noPeriodo.filter(a => a.fora_horario === true).length,
    liberados_por_codigo_30d: noPeriodo.filter(a => a.liberado_por_codigo === true).length,
    liberados_por_excecao_30d: noPeriodo.filter(a => a.liberado_por_excecao === true).length,
    recusados_30d: noPeriodo.filter(a => a.resultado === 'recusado').length,
    ultimos
  };
}


// Bloco `eventos` (espelho de eventos da loja): total, próximos 30
// dias, orçamentos e valor contratado dos próximos, a partir de
// dados.eventos (lista da empresa) + resumo de site_eventos quando
// vier. Nome do cliente do evento entra porque o relatório é do
// ADM/consultor da própria empresa; nenhum outro dado pessoal.
// Sem evento nenhum = sem_dados true e contagens null.
// Não mexe em score nem em nível de confiança.
function montarEventos(dadosEventos, hojeISO, dia) {
  const lista = (dadosEventos && typeof dadosEventos === 'object'
    && Array.isArray(dadosEventos.eventos))
    ? dadosEventos.eventos.filter(e => e && typeof e === 'object')
    : (Array.isArray(dadosEventos) ? dadosEventos.filter(e => e && typeof e === 'object') : null);
  const site = (dadosEventos && typeof dadosEventos === 'object'
    && dadosEventos.site && typeof dadosEventos.site === 'object')
    ? dadosEventos.site : null;
  if (!lista || lista.length === 0) {
    return {
      sem_dados: true, total: null, proximos_30d: null,
      orcamentos: null, valor_contratado_30d: null, ultimos: [],
      site: site ? { total_7d: Number(site.total_eventos) || 0 } : null
    };
  }
  const hoje = String(hojeISO).slice(0, 10);
  const ate = somarDiasISO(hoje, 30);
  const dataEvento = (e) => dia(e.data_evento || e.data);
  const proximos = lista.filter(e => {
    const d = dataEvento(e);
    return d && d >= hoje && d <= ate;
  });
  const normStatus = (e) => String(e.status || '').trim().toLowerCase();
  const ultimos = [...lista]
    .sort((a, b) => String(dataEvento(b) || b.created_at || '').localeCompare(String(dataEvento(a) || a.created_at || '')))
    .slice(0, 5)
    .map(e => ({
      nome_cliente: e.nome_cliente || e.nome || null,
      tipo: e.tipo || null,
      data_evento: dataEvento(e) || null,
      status: e.status || null
    }));
  return {
    sem_dados: false,
    total: lista.length,
    proximos_30d: proximos.length,
    orcamentos: lista.filter(e => normStatus(e) === 'orcamento').length,
    valor_contratado_30d: arred2(proximos.reduce((s, e) => s + (Number(e.valor_contrato ?? e.valor ?? 0) || 0), 0)),
    ultimos,
    site: site ? { total_7d: Number(site.total_eventos) || 0 } : null
  };
}

// ---------------------------------------------------------------------------
// Bloco `tributos` (espelho ERP -> EDRAS, todos os segmentos)
// Adaptador PLANO sobre o calcularFiscal aninhado (antiga/nova), que
// segue preservado dentro de tributos.antiga / tributos.nova.
// Destaque != recolher, nomes separados de propósito:
//   total_nova_destaque  = IBS+CBS destacados (nova.valores.destaque_total)
//   total_nova_recolher  = o que o cálculo existente trata como devido
//                          na normativa nova (nova.valor_recolher; em ano
//                          de teste 2025/2026 é 0, destaque sem recolher)
//   total_antiga_recolher = estimativa gerencial da normativa antiga
//                          (antiga.valor_imposto, por regime)
//   total_antiga/total_nova = aliases legados dos *_recolher (EDRAS atual)
// Componentes icms/iss/pis/cofins só vêm quando a alíquota antiga está
// cadastrada no item (antiga.breakdown); sem cadastro vão null —
// número nunca inventado, e a soma dos componentes não é o total
// antiga (que é estimador por regime). icms_residual/iss_residual:
// ICMS/ISS que segue na transição (competência 2027+, fator do
// breakdown antigo), fora do total_nova_recolher (que é IBS/CBS).
// Sem segmento publicado espelha igual: categoria padrao/geral do
// calcularFiscal + aviso_contador. Slug legado `mercado` = mercearia.
// Base: faturamento do mês atual do diagnóstico (competência do mês),
// salvo dados.base_tributos válido passado pelo servidor.
// ---------------------------------------------------------------------------
const SEGMENTO_LEGADO = { mercado: 'mercearia' };

function normalizarSlugSegmento(v) {
  const s = String(v === null || v === undefined ? '' : v)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().toLowerCase().replace(/[\s-]+/g, '_');
  return s || null;
}

function montarTributos({ empresa, dados, competencia, base, baseFonte }) {
  const emp = empresa || {};
  const d = dados || {};
  // Fonte fiscal: dados.fiscal/dados.empresa_fiscal (servidor, quando
  // passar empresaFiscal) tem precedência sobre campos soltos da
  // empresa. Hoje a rota passa só { id, nome }: cai no fallback
  // honesto (segmento null, padrao + aviso) sem travar o espelho.
  const fonte = (d.fiscal && typeof d.fiscal === 'object' && !Array.isArray(d.fiscal)) ? d.fiscal
    : (d.empresa_fiscal && typeof d.empresa_fiscal === 'object' && !Array.isArray(d.empresa_fiscal)) ? d.empresa_fiscal
    : {};
  const pegar = (...chaves) => {
    for (const c of chaves) {
      if (fonte[c] !== undefined && fonte[c] !== null && fonte[c] !== '') return fonte[c];
      if (emp[c] !== undefined && emp[c] !== null && emp[c] !== '') return emp[c];
    }
    return null;
  };
  const slugInformado = normalizarSlugSegmento(pegar('segmento'));
  const segmentoLegado = slugInformado && SEGMENTO_LEGADO[slugInformado] ? slugInformado : null;
  const segmento = segmentoLegado ? SEGMENTO_LEGADO[slugInformado] : slugInformado;
  const segmentoPublicado = !!(segmento && fiscalReforma.SEGMENTO_FISCAL[segmento]);
  const regime = String(pegar('regime', 'regime_tributario') || 'simples_nacional').trim().toLowerCase();
  const cnaeBruto = pegar('cnae_principal', 'cnae');
  const cnae = cnaeBruto && fiscalReforma.cnaeValido(cnaeBruto)
    ? fiscalReforma.mascaraCnae(cnaeBruto) : (cnaeBruto ? String(cnaeBruto) : null);
  const comp = /^\d{4}-\d{2}$/.test(String(competencia || ''))
    ? String(competencia) : new Date().toISOString().slice(0, 7);
  const baseNumero = Number(base);
  const baseValida = Number.isFinite(baseNumero) && baseNumero > 0 ? arred2(baseNumero) : 0;
  const item = (d.item_fiscal && typeof d.item_fiscal === 'object' && !Array.isArray(d.item_fiscal))
    ? d.item_fiscal : undefined;
  const calc = fiscalReforma.calcularFiscal({
    valor: baseValida,
    empresa: {
      segmento: segmentoPublicado ? segmento : undefined,
      regime,
      cnae_principal: cnae || '',
      cnaes_secundarios: pegar('cnaes_secundarios') || [],
      normativa_fiscal: pegar('normativa_fiscal') || 'automatica',
      categoria_fiscal_padrao: pegar('categoria_fiscal_padrao') || '',
      parametros_ibscbs: pegar('parametros_ibscbs') || {}
    },
    item,
    competencia: comp
  });
  const antiga = calc.antiga || {};
  const nova = calc.nova || {};
  const breakdown = antiga.breakdown || {};
  const valoresNova = nova.valores || {};
  const ano = Number(comp.slice(0, 4));
  const componente = (v) => (v === undefined || v === null ? null : arred2(v));
  const icmsResidual = ano >= 2027 ? componente(breakdown.icms) : null;
  const issResidual = ano >= 2027 ? componente(breakdown.iss) : null;
  const avisos = [];
  if (!segmento) avisos.push('confirmar com contador: empresa sem segmento publicado — categoria padrão (geral) aplicada no espelho de tributos');
  else if (!segmentoPublicado) avisos.push('confirmar com contador: segmento "' + segmento + '" não publicado — categoria padrão (geral) aplicada no espelho de tributos');
  if (segmentoLegado) avisos.push('segmento legado "' + segmentoLegado + '" espelhado como "' + segmento + '"');
  if (regime === 'mei') avisos.push('confirmar com contador: MEI — destaque IBS/CBS não é o recolhimento (DAS-MEI não modelado no cálculo); total_nova_recolher segue o cálculo existente');
  if (ano >= 2027 && icmsResidual === null && issResidual === null) {
    avisos.push('confirmar com contador: ICMS/ISS residual da transição sem alíquota cadastrada no item — fora do total_nova_recolher (IBS/CBS)');
  }
  for (const a of (nova.avisos || [])) if (!avisos.includes(a)) avisos.push(a);
  const totalAntigaRecolher = componente(antiga.valor_imposto);
  const totalNovaRecolher = componente(nova.valor_recolher);
  const totalNovaDestaque = componente(valoresNova.destaque_total);
  return {
    normativa: calc.normativa_efetiva,
    normativa_modo: calc.normativa_modo,
    competencia: comp,
    regime,
    segmento: segmento || null,
    segmento_publicado: segmentoPublicado,
    ...(segmentoLegado ? { segmento_legado: segmentoLegado } : {}),
    cnae,
    categoria_fiscal: nova.categoria_fiscal || null,
    categoria_origem: nova.categoria_origem || null,
    base_calculo: baseValida,
    base_fonte: baseFonte || 'faturamento_mes_atual',
    sem_dados: baseValida <= 0,
    total_antiga_recolher: totalAntigaRecolher,
    total_nova_recolher: totalNovaRecolher,
    total_nova_destaque: totalNovaDestaque,
    total_antiga: totalAntigaRecolher,
    total_nova: totalNovaRecolher,
    icms: componente(breakdown.icms),
    iss: componente(breakdown.iss),
    pis: componente(breakdown.pis),
    cofins: componente(breakdown.cofins),
    ibs: componente(valoresNova.ibs),
    cbs: componente(valoresNova.cbs),
    icms_residual: icmsResidual,
    iss_residual: issResidual,
    teste: nova.teste === true,
    recolhe: nova.recolhe === true,
    aviso_contador: avisos.length ? avisos.join('; ') : null,
    antiga,
    nova
  };
}


// ---------------------------------------------------------------------------
// Logistica e Armazens + Tesouraria (espelho autorizado, 23/12/2026)
// Agregados do segmento logistica_armazens e do caixa/tesouraria para o
// EDRAS enxergar a operacao logistica sem dado pessoal: contagens e
// somas por colecao, faturamento do cliente separado em movimentacao/
// transporte/armazenamento e saldo da tesouraria/caixas. Nome de cliente,
// lote, pallet e endereco NAO saem daqui. Sem fonte (empresa de outro
// segmento), o bloco e null — nunca zero inventado.
function montarLogistica(dadosLog, fim, dia) {
  if (!dadosLog || typeof dadosLog !== 'object' || Array.isArray(dadosLog)) return null;
  const lista = (c) => Array.isArray(dadosLog[c]) ? dadosLog[c].filter(r => r && typeof r === 'object') : [];
  const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
  const norm = (v) => String(v || '').trim().toUpperCase();
  const cargas = (colecao) => {
    const regs = lista(colecao);
    const ativas = regs.filter(r => !['EXPEDIDO', 'RETIRADO', 'CANCELADO'].includes(norm(r.status)));
    return {
      registros: regs.length,
      armazenadas: ativas.length,
      quantidade_armazenada: arred2(ativas.reduce((t, r) => t + num(r.quantidade), 0)),
      expedidas: regs.filter(r => ['EXPEDIDO', 'RETIRADO'].includes(norm(r.status))).length
    };
  };
  const inicioMes = String(fim).slice(0, 8) + '01';
  const faturamentos = lista('faturamentos_cliente')
    .filter(f => ['CONFIRMADA', 'FATURADA'].includes(norm(f.status)));
  const fatMes = faturamentos.filter(f => {
    const d = dia(f.data_hora_faturamento || f.criado_em) || (String(f.periodo || '') + '-01');
    return d >= inicioMes && d <= fim;
  });
  const somaFat = (regs, campo) => arred2(regs.reduce((t, f) => t + num(f[campo]), 0));
  const inicio90 = somarDiasISO(fim, -89);
  const fat90 = faturamentos.filter(f => {
    const d = dia(f.data_hora_faturamento || f.criado_em) || (String(f.periodo || '') + '-01');
    return d >= inicio90 && d <= fim;
  });
  const cobrancas = lista('cobrancas_movimentacao')
    .filter(c => ['CONFIRMADA', 'FATURADA'].includes(norm(c.status)));
  const confSaida = lista('conferencias_saida');
  return {
    segmento: 'logistica_armazens',
    armazem_seco: cargas('armazem_seco'),
    frio_sensivel: cargas('frio_sensivel'),
    etiquetas_entrada_qtd: lista('etiquetas_entrada').length,
    notas_movimentacao_qtd: lista('notas_movimentacao').length,
    conferencias_estoque_qtd: lista('conferencias_estoque').length,
    conferencias_saida_qtd: confSaida.length,
    inventarios_qtd: lista('inventarios_estoque').length,
    cobrancas_confirmadas: {
      qtd: cobrancas.length,
      valor: arred2(cobrancas.reduce((t, c) => t + num(c.valor_total ?? c.valor), 0))
    },
    faturamento_cliente: {
      qtd: faturamentos.length,
      total: somaFat(faturamentos, 'valor_total'),
      total_90d: somaFat(fat90, 'valor_total'),
      mes_atual_qtd: fatMes.length,
      mes_atual_total: somaFat(fatMes, 'valor_total'),
      mes_atual_movimentacao: somaFat(fatMes, 'movimentacao_valor'),
      mes_atual_transporte: somaFat(fatMes, 'transporte_valor'),
      mes_atual_armazenamento: somaFat(fatMes, 'armazenamento_valor')
    }
  };
}

function montarTesouraria(dadosTes, fim, dia) {
  if (!dadosTes || typeof dadosTes !== 'object' || Array.isArray(dadosTes)) return null;
  const registros = Array.isArray(dadosTes.registros) ? dadosTes.registros.filter(r => r && typeof r === 'object') : [];
  const caixas = Array.isArray(dadosTes.caixas) ? dadosTes.caixas.filter(r => r && typeof r === 'object') : [];
  const norm = (v) => String(v || '').trim().toLowerCase();
  const deHoje = registros.filter(r => dia(r.data) === fim);
  const abertaHoje = deHoje.find(r => norm(r.status) === 'aberta') || null;
  const ultima = registros.slice().sort((a, b) =>
    String(b.data || '').localeCompare(String(a.data || ''))
    || (Number(b.id) || 0) - (Number(a.id) || 0))[0] || null;
  const saldoDe = (r) => r ? arred2(Number(r.saldo_atual ?? r.saldo_final) || 0) : null;
  const caixasAbertos = caixas.filter(c => norm(c.status) === 'aberto');
  return {
    hoje_status: abertaHoje ? 'aberta' : (deHoje.length ? 'fechada' : 'sem_registro_hoje'),
    // Sem registro hoje, saldo e o do ultimo fechamento (com a
    // data de referencia), nunca 0 fingindo caixa vazio.
    saldo_atual: abertaHoje ? saldoDe(abertaHoje) : saldoDe(ultima),
    saldo_referencia_data: abertaHoje ? fim : (ultima ? dia(ultima.data) || null : null),
    caixas_abertos_qtd: caixasAbertos.length,
    caixas_abertos_saldo: arred2(caixasAbertos.reduce((t, c) => t + (Number(c.saldo_atual) || 0), 0))
  };
}

// Delivery/iFood agregado: pedidos da plataforma sem cliente,
// endereco ou item. Cancelado conta separado e fora da venda.
function montarDelivery(dadosDelivery, fim, dia) {
  if (!dadosDelivery || typeof dadosDelivery !== 'object') return null;
  const pedidos = (Array.isArray(dadosDelivery.pedidos) ? dadosDelivery.pedidos : [])
    .filter(p => p && typeof p === 'object'
      && ['ifood', 'delivery'].includes(String(p.origem || '').trim().toLowerCase()));
  if (!pedidos.length && dadosDelivery.conectado !== true) return null;
  const inicio30 = somarDiasISO(fim, -29);
  const norm = (v) => String(v || '').trim().toUpperCase();
  const cancelado = (p) => norm(p.status).includes('CANCEL')
    || norm(p.ifood_status).includes('CANCEL');
  const valor = (p) => Number(p.total ?? p.valor_total ?? p.valor ?? 0) || 0;
  const doPeriodo = (de) => pedidos.filter(p => {
    const d = dia(p.criado_em || p.created_at || p.data);
    return d && d >= de && d <= fim;
  });
  const hoje = doPeriodo(fim).filter(p => !cancelado(p));
  const mes = doPeriodo(inicio30);
  const mesValidos = mes.filter(p => !cancelado(p));
  const vendas30 = arred2(mesValidos.reduce((t, p) => t + valor(p), 0));
  return {
    conectado: dadosDelivery.conectado === true,
    pedidos_hoje_qtd: hoje.length,
    pedidos_30d_qtd: mesValidos.length,
    vendas_hoje: arred2(hoje.reduce((t, p) => t + valor(p), 0)),
    vendas_30d: vendas30,
    cancelados_30d_qtd: mes.filter(cancelado).length,
    ticket_medio_30d: mesValidos.length ? arred2(vendas30 / mesValidos.length) : null
  };
}

function montarEducacao(dados) {
  const edu = (dados && dados.educacao) || null;
  if (!edu || typeof edu !== 'object') return null;
  const lista = (c) => (Array.isArray(edu[c]) ? edu[c] : []);
  const freq = lista('frequencias');
  const presentes = freq.filter((f) => String(f.status || '') === 'Presente').length;
  const mens = lista('mensalidades').filter((m) => String(m.status || 'Aberta') !== 'Cancelada');
  const hojeISO = new Date().toISOString().slice(0, 10);
  const vencidas = mens.filter((m) => String(m.status || 'Aberta') === 'Aberta' && m.vencimento && m.vencimento < hojeISO);
  const custoAluno = lista('merenda_cardapios').map((m) => Number(m.custo_por_aluno)).filter((n) => Number.isFinite(n) && n >= 0);
  const publica = dados.educacao_tipo === 'publica';
  // Somente agregado: nunca nome, nota, foto ou documento de aluno/responsavel.
  return {
    tipo_escola: publica ? 'publica' : 'particular',
    escopo: 'Creche, educação infantil e ensino fundamental até o 9º ano',
    alunos_matriculados: lista('matriculas').filter((m) => !['Cancelada','Transferida','Trancada'].includes(String(m.status || 'Ativa'))).length,
    alunos_cadastrados: lista('alunos').length,
    turmas: lista('turmas').length,
    frequencia_media_pct: freq.length ? Math.round((presentes / freq.length) * 1000) / 10 : null,
    mensalidades_abertas: publica ? null : mens.filter((m) => String(m.status || 'Aberta') === 'Aberta').length,
    inadimplencia_total: publica ? null : Math.round(vencidas.reduce((t, m) => t + Number(m.valor_final || m.valor || 0), 0) * 100) / 100,
    merenda_custo_por_aluno_medio: custoAluno.length ? Math.round((custoAluno.reduce((a, b) => a + b, 0) / custoAluno.length) * 100) / 100 : null,
    transporte_rotas: lista('transporte_rotas').length,
    biblioteca_emprestados: lista('biblioteca_emprestimos').filter((e) => String(e.status || 'Emprestado') === 'Emprestado').length,
    ocorrencias_total: lista('ocorrencias').length,
  };
}

// Segmentos novos (25-26/12: veterinaria, locadora, vendedora, departamentos,
// lava car, mecanica, resort, estacionamento, fast food e os demais de
// colecao propria): espelho generico sanitizado — contagem por colecao e
// soma das vendas/pedidos do segmento (90d/mes), SEM nome/documento/contato.
// Nao soma no faturamento do nucleo (venda do segmento pode estar vinculada
// ao PDV e duplicaria); vai em bloco proprio declarado.
function montarSegmentoOperacao(dados, fim, dia) {
  const seg = dados && dados.segmento_operacao;
  if (!seg || typeof seg !== 'object' || !seg.segmento) return null;
  const colecoes = (seg.colecoes && typeof seg.colecoes === 'object') ? seg.colecoes : {};
  const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
  const contagens = {};
  for (const [nome, lista] of Object.entries(colecoes)) {
    if (Array.isArray(lista)) contagens[nome] = lista.length;
  }
  const nomes = Object.keys(colecoes);
  const pedidos = nomes.filter(c => c.startsWith('pedidos_'));
  const usar = pedidos.length ? pedidos : nomes.filter(c => c.startsWith('vendas_') || c === 'abastecimentos_posto');
  const inicio90 = somarDiasISO(fim, -89);
  const inicioMes = String(fim).slice(0, 8) + '01';
  let qtd90 = 0, total90 = 0, qtdMes = 0, totalMes = 0;
  for (const c of usar) for (const r of (colecoes[c] || [])) {
    if (!r || typeof r !== 'object') continue;
    if (/cancel/i.test(String(r.etapa || r.status || ''))) continue;
    const total = num(r.valor_total ?? r.total);
    const d = dia(r.data || r.entregue_em || r.recebido_em || r.criado_em || r.created_at);
    if (!(total > 0) || !d || d < inicio90 || d > fim) continue;
    qtd90++; total90 = arred2(total90 + total);
    if (d >= inicioMes) { qtdMes++; totalMes = arred2(totalMes + total); }
  }
  return { segmento: seg.segmento, colecoes: contagens,
    vendas_segmento: { qtd_90d: qtd90, total_90d: total90, qtd_mes_atual: qtdMes, total_mes_atual: totalMes,
      nota: 'bloco separado do faturamento do nucleo para nao duplicar venda vinculada ao PDV' } };
}

function montarDiagnostico({ empresa, estado, dados, hojeISO, agoraISO, dataSP }) {
  // Data pura (AAAA-MM-DD, ex.: vencimento da conta) já é o dia de
  // parede: passar pelo dataSP a deslocaria para o dia anterior
  // (meia-noite UTC = noite anterior em SP). Só instante com hora
  // converte para o calendário de São Paulo.
  const dia = (v) => {
    if (!v) return '';
    const s = String(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    return typeof dataSP === 'function' ? dataSP(v) : s.slice(0, 10);
  };
  const norm = (v) => String(v || '').trim().toUpperCase();
  const vendas = (dados && dados.vendas) || [];
  const contas = (dados && dados.contas) || [];
  const estoque = (dados && dados.estoque) || [];
  const produtos = (dados && dados.produtos) || [];
  const clientes = (dados && dados.clientes) || [];

  const fim = String(hojeISO).slice(0, 10);
  const inicio = somarDiasISO(fim, -89); // janela de 90 dias, hoje incluso
  const inicioMesAtual = fim.slice(0, 8) + '01';
  const fimMesAnterior = somarDiasISO(inicioMesAtual, -1);
  const inicioMesAnterior = fimMesAnterior.slice(0, 8) + '01';

  const vendaValida = (v) => {
    const status = norm(v && v.status);
    return !!v && !status.includes('CANCEL') && !status.includes('ESTORN');
  };
  const valorVenda = (v) => Number(v.total ?? v.valor_total ?? v.valor ?? 0) || 0;
  const vendasValidas = vendas.filter(vendaValida)
    .map(v => ({ dia: dia(v.data || v.criado_em || v.created_at), valor: valorVenda(v) }))
    .filter(v => v.dia);
  const somaVendas = (de, ate) => arred2(vendasValidas
    .filter(v => v.dia >= de && v.dia <= ate)
    .reduce((s, v) => s + v.valor, 0));
  const vendas90 = vendasValidas.filter(v => v.dia >= inicio && v.dia <= fim);
  const total90 = arred2(vendas90.reduce((s, v) => s + v.valor, 0));

  const despesas90 = arred2(contas.filter(c => {
    if (!c || !TIPOS_PAGAR.includes(norm(c.tipo))) return false;
    if (!STATUS_CONTA_BAIXADA.includes(norm(c.status))) return false;
    const d = dia(c.data_pagamento || c.pago_em || c.vencimento);
    return d >= inicio && d <= fim;
  }).reduce((s, c) => s + (Number(c.valor_pago ?? c.valor ?? 0) || 0), 0));
  const resultado90 = arred2(total90 - despesas90);

  const contasAbertas = contas.filter(c => c
    && STATUS_CONTA_ABERTA.includes(norm(c.status)));
  const valorAberto = (c) => Number(c.valor_aberto ?? c.valor ?? 0) || 0;
  const somaAbertas = (tipos) => arred2(contasAbertas
    .filter(c => tipos.includes(norm(c.tipo)))
    .reduce((s, c) => s + valorAberto(c), 0));
  // Vencidas: abertas (receber + pagar) com vencimento antes de hoje.
  // Conta sem tipo conhecido não é classificada (não inventa lado).
  const vencidas = contasAbertas.filter(c => {
    if (!TIPOS_RECEBER.includes(norm(c.tipo)) && !TIPOS_PAGAR.includes(norm(c.tipo))) return false;
    const v = dia(c.vencimento);
    return v && v < fim;
  });

  // Estoque consolidado por produto (todas as unidades da empresa):
  // itens = produtos com saldo positivo; valor = saldo × custo
  // (valor_unitario da linha, senão custo do produto, senão 0);
  // abaixo do mínimo = saldo total menor que o estoque_minimo (>0).
  const produtoPorId = new Map(produtos.filter(p => p).map(p => [String(p.id), p]));
  const porProduto = new Map();
  for (const linha of estoque) {
    if (!linha || linha.produto_id === undefined || linha.produto_id === null) continue;
    const chave = String(linha.produto_id);
    const qty = Number(linha.qty ?? linha.quantidade ?? 0) || 0;
    const produto = produtoPorId.get(chave);
    const unitario = Number(linha.valor_unitario ?? (produto && (produto.custo ?? produto.preco_custo)) ?? 0) || 0;
    const minimoLinha = Number(linha.estoque_minimo ?? 0) || 0;
    const atual = porProduto.get(chave) || { qty: 0, valor: 0, minimo: 0 };
    atual.qty += qty;
    atual.valor += qty * unitario;
    if (minimoLinha > atual.minimo) atual.minimo = minimoLinha;
    porProduto.set(chave, atual);
  }
  let itensEstoque = 0;
  let valorEstoque = 0;
  let abaixoMinimo = 0;
  for (const [chave, agg] of porProduto) {
    if (agg.qty > 0) itensEstoque += 1;
    valorEstoque += agg.valor;
    const produto = produtoPorId.get(chave);
    const minimoProduto = Number(produto && produto.estoque_minimo) || 0;
    const minimo = minimoProduto > 0 ? minimoProduto : agg.minimo;
    if (minimo > 0 && agg.qty < minimo) abaixoMinimo += 1;
  }

  const clientesAtivos = clientes.filter(c => c && c.ativo !== false
    && norm(c.status) !== 'INATIVO').length;

  const logisticaEspelho = montarLogistica(dados && dados.logistica, fim, dia);
  const fatClienteMes = logisticaEspelho
    ? Number(logisticaEspelho.faturamento_cliente.mes_atual_total) || 0 : 0;
  const fatCliente90 = logisticaEspelho
    ? Number(logisticaEspelho.faturamento_cliente.total_90d) || 0 : 0;
  // Faturamento do cliente da logistica gera conta a receber, nao
  // venda: entra no faturamento do diagnostico sem duplicar venda.
  const faturamentoMesAtual = arred2(somaVendas(inicioMesAtual, fim) + fatClienteMes);
  const total90ComLogistica = arred2(total90 + fatCliente90);
  const baseTributosInformada = dados && Number(dados.base_tributos);
  const tributos = montarTributos({
    empresa,
    dados,
    competencia: (dados && dados.competencia_fiscal) || fim.slice(0, 7),
    base: Number.isFinite(baseTributosInformada) && baseTributosInformada > 0
      ? baseTributosInformada : faturamentoMesAtual,
    baseFonte: Number.isFinite(baseTributosInformada) && baseTributosInformada > 0
      ? 'informada_pelo_servidor' : 'faturamento_mes_atual'
  });

  return {
    empresa: { id: Number(empresa.id), nome: empresa.nome || ('Empresa ' + empresa.id) },
    autorizado_em: estado && estado.autorizado ? estado.autorizado_em : null,
    gerado_em: agoraISO,
    periodo: { inicio, fim },
    faturamento: {
      mes_atual: faturamentoMesAtual,
      mes_anterior: somaVendas(inicioMesAnterior, fimMesAnterior),
      total_90d: total90ComLogistica
    },
    resultado: {
      receitas_90d: total90,
      despesas_90d: despesas90,
      resultado_90d: resultado90,
      margem_pct: total90 > 0 ? arred2(resultado90 / total90 * 100) : null
    },
    contas: {
      a_receber_aberto: somaAbertas(TIPOS_RECEBER),
      a_pagar_aberto: somaAbertas(TIPOS_PAGAR),
      vencidas_qtd: vencidas.length,
      vencidas_valor: arred2(vencidas.reduce((s, c) => s + valorAberto(c), 0))
    },
    estoque: {
      itens: itensEstoque,
      valor_estoque: arred2(valorEstoque),
      abaixo_minimo_qtd: abaixoMinimo
    },
    vendas: {
      qtd_90d: vendas90.length,
      ticket_medio: vendas90.length ? arred2(total90 / vendas90.length) : null
    },
    clientes: { ativos_qtd: clientesAtivos },
    tributos,
    logistica: logisticaEspelho,
    educacao: montarEducacao(dados),
    segmento_operacao: montarSegmentoOperacao(dados, fim, dia),
    delivery: montarDelivery(dados && dados.delivery, fim, dia),
    tesouraria: montarTesouraria(dados && dados.tesouraria, fim, dia),
    pessoas: montarPessoas(dados && dados.recrutamento, fim, dia, dados && dados.agp, dados && dados.lideranca),
    acessos: montarAcessos(dados && dados.acessos, fim, dia),
    suporte_master: montarSuporteMaster(dados && dados.suporte_master),
    eventos: montarEventos(dados && dados.eventos, fim, dia)
  };
}

// ---------------------------------------------------------------------------
// Movimentações do dia (espelho operacional autorizado para o EDRAS)
// Monta a linha do tempo REAL de um dia (fuso America/Sao_Paulo) a
// partir das coleções já escopadas na empresa pelo servidor. Só entra
// registro que existe, com a hora real dele; nada é inventado e
// registro sem hora válida fica fora. Sem senhas e sem documento/
// contato de cliente: a descrição é operacional (código, tipo,
// produto, mesa) e a pessoa é o funcionário responsável quando o
// registro o traz (nome resolvido pelo servidor em `nomes`, mapa
// matrícula/id -> nome), senão "—".
const FONTES_MOVIMENTACOES = [
  'vendas', 'mov_caixa', 'log_caixa', 'mov_estoque', 'contas', 'ponto',
  'comandas', 'ordens_servico', 'pedidos_site', 'crm_atividades',
  'auditoria_exclusoes', 'checklists_exec', 'devolucoes', 'remessas'
];
const MOVIMENTACOES_MAX = 1000;

function textoMov(v, max) {
  const s = String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim();
  return s.length > (max || 160) ? s.slice(0, (max || 160) - 1) + '…' : s;
}
function numeroMov(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? arred2(n) : null;
}
// Pessoa do registro: campos de nome primeiro; matrícula/id resolvidos
// no mapa de funcionários da empresa; sem nada, "—" (ausente continua
// ausente, nome nunca inventado). vendedor_matricula/operador entram
// na lista (correção Leandro, 2026-12-29): venda do PDV guarda o
// vendedor/operador nesses campos e o espelho saía "—" mesmo com o
// funcionário no registro. Vale para todas as coleções/segmentos,
// porque pessoaMov é o único caminho de pessoa das movimentações.
function pessoaMov(r, nomes, campos) {
  const lista = campos || [
    'usuario_nome', 'criado_por_nome', 'vendedor_nome', 'operador_nome',
    'responsavel_nome', 'funcionario_nome', 'nome_excluiu',
    'responsavel_envio_nome', 'responsavel_recebimento_nome',
    'autenticado_por_nome', 'responsavel', 'usuario',
    'criado_por', 'vendedor', 'operador',
    'vendedor_matricula', 'operador_matricula', 'matricula',
    'quem_excluiu', 'iniciado_por', 'finalizado_por', 'solicitante_id', 'responsavel_id',
    'funcionario_id', 'vendedor_id'
  ];
  for (const campo of lista) {
    const v = r ? r[campo] : null;
    // Tipo errado (objeto/lista/booleano) não vira pessoa: pula para o
    // próximo campo em vez de espelhar "[object Object]"/"true".
    if (typeof v !== 'string' && typeof v !== 'number') continue;
    if (String(v).trim() === '' || String(v).trim() === '-') continue;
    const chave = String(v).trim();
    if (nomes && nomes[chave]) return textoMov(nomes[chave], 80);
    // Valor que parece nome (tem letra e não é código curto) vai como
    // está; matrícula/id sem nome resolvido aparece como veio.
    return textoMov(chave, 80);
  }
  return '—';
}

function montarMovimentacoes({ empresa, data, dados, nomes, dataSP, horaSP }) {
  const d = dados || {};
  const dia = String(data || '');
  // ETL (etl.js) neste fluxo, sem mudar entrada/saida:
  // - extrair: os lacos abaixo coletam candidatos das 14 colecoes
  //   (descricao/pessoa/modulo/valor crus, na mesma ordem de antes);
  // - transformar: transformarLote valida instante e dia (SP) e
  //   formata o item; candidato sem hora valida ou fora do dia e
  //   descartado (null), como antes;
  // - carregar: ordenar por instante, cortar em MOVIMENTACOES_MAX e
  //   montar a resposta, como antes.
  // Erro de transformacao NAO e isolado em silencio aqui: o primeiro
  // erro e relancado, igual ao comportamento anterior (a rota nao
  // recebe lote parcial fingido de sucesso). Versao sincrona
  // (transformarLote) porque a rota e sincrona; executarETL async
  // mudaria a assinatura de quem chama.
  const candidatos = [];
  const empurrar = (quando, pessoa, modulo, acao, descricao, valor) => {
    candidatos.push({ quando, pessoa, modulo, acao, descricao, valor });
  };
  const lista = chave => (Array.isArray(d[chave]) ? d[chave] : []);

  for (const v of lista('vendas')) {
    const status = String(v.status || '').toUpperCase();
    const acao = status.includes('CANCEL') ? 'Venda cancelada'
      : status.includes('ESTORN') ? 'Venda estornada' : 'Venda registrada';
    const qtdItens = Array.isArray(v.itens) ? v.itens.length : 0;
    empurrar(v.data || v.created_at || v.criado_em, pessoaMov(v, nomes), 'Vendas / PDV', acao,
      'Venda #' + (v.id ?? '—') + (v.forma_pagamento ? ' · ' + v.forma_pagamento : '')
      + (v.origem ? ' · origem ' + v.origem : '') + (qtdItens ? ' · ' + qtdItens + ' item(ns)' : ''),
      v.total);
  }
  for (const m of lista('mov_caixa')) {
    empurrar(m.created_at || m.criado_em || m.data, pessoaMov(m, nomes), 'Caixa',
      'Movimento de caixa (' + String(m.tipo || m.natureza || 'movimento').toLowerCase() + ')',
      m.descricao || m.tipo || 'Movimento de caixa', m.valor);
  }
  for (const l of lista('log_caixa')) {
    const evento = String(l.evento || '').toUpperCase();
    empurrar(l.created_at || l.criado_em, pessoaMov(l, nomes), 'Caixa',
      evento.includes('ABERTURA') ? 'Abertura de caixa'
        : evento.includes('FECHAMENTO') ? 'Fechamento de caixa' : 'Evento de caixa',
      (l.evento || 'Evento') + (l.caixa_id ? ' · caixa #' + l.caixa_id : ''), null);
  }
  for (const m of lista('mov_estoque')) {
    const qtd = Number(m.qty ?? m.quantidade);
    const unitario = numeroMov(m.valor_unitario);
    empurrar(m.created_at || m.criado_em || m.data, pessoaMov(m, nomes), 'Estoque',
      'Movimento de estoque (' + String(m.tipo || 'movimento').toLowerCase() + ')',
      (m.produto_nome || 'Produto') + (Number.isFinite(qtd) ? ' · qtd ' + qtd : '')
      + (m.motivo ? ' · ' + m.motivo : ''),
      unitario !== null && Number.isFinite(qtd) ? unitario * qtd : null);
  }
  for (const c of lista('contas')) {
    const tipo = String(c.tipo || '').toUpperCase() === 'RECEBER' ? 'receber' : 'pagar';
    const baixa = c.data_pagamento || c.pago_em || c.baixado_em;
    const descricao = (c.descricao || 'Conta') + (c.categoria ? ' · ' + c.categoria : '');
    if (baixa && dataSP(baixa) === dia) {
      empurrar(baixa, pessoaMov(c, nomes), 'Financeiro',
        tipo === 'receber' ? 'Conta recebida' : 'Conta paga', descricao, c.valor);
    } else if (c.criado_em || c.created_at) {
      empurrar(c.criado_em || c.created_at, pessoaMov(c, nomes), 'Financeiro',
        'Conta a ' + tipo + ' lançada', descricao, c.valor);
    }
  }
  const marcacoes = [
    ['entrada', 'Entrada'], ['saida_almoco', 'Saída para intervalo'],
    ['retorno_almoco', 'Retorno do intervalo'], ['saida', 'Saída']
  ];
  for (const p of lista('ponto')) {
    if (String(p.data_registro || '').slice(0, 10) !== dia) continue;
    for (const [campo, rotulo] of marcacoes) {
      const hora = String(p[campo] || '').trim();
      const m = hora.match(/^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?/);
      if (!m) continue;
      // Hora de parede de São Paulo do próprio registro (sem DST no
      // Brasil desde 2019: -03:00 o ano todo).
      empurrar(dia + 'T' + m[1] + ':' + m[2] + ':' + (m[3] || '00') + '-03:00',
        pessoaMov(p, nomes), 'Ponto / RH', 'Registro de ponto — ' + rotulo.toLowerCase(),
        rotulo + ' de ' + pessoaMov(p, nomes), null);
    }
  }
  for (const c of lista('comandas')) {
    empurrar(c.entrada_at || c.criado_em || c.created_at, pessoaMov(c, nomes), 'Comandas',
      'Comanda aberta',
      'Comanda ' + (c.numero || ('#' + (c.id ?? '—'))) + (c.mesa ? ' · mesa ' + c.mesa : '')
      + (c.status ? ' · ' + String(c.status).toLowerCase() : ''),
      Number(c.total) > 0 ? c.total : null);
  }
  for (const o of lista('ordens_servico')) {
    empurrar(o.created_at || o.criado_em, pessoaMov(o, nomes), 'Ordens de serviço',
      'Ordem de serviço criada',
      (o.codigo || ('OS #' + (o.id ?? '—'))) + (o.tipo ? ' · ' + o.tipo : '')
      + (o.quantidade ? ' · qtd ' + o.quantidade : '')
      + (o.status ? ' · ' + String(o.status).toLowerCase() : ''),
      o.valor);
  }
  for (const p of lista('pedidos_site')) {
    empurrar(p.data || p.criado_em || p.created_at, '—', 'Loja do site',
      'Pedido da loja registrado',
      'Pedido ' + (p.numero || p.codigo || ('#' + (p.id ?? '—')))
      + (p.tipo_entrega ? ' · ' + p.tipo_entrega : '')
      + (p.status ? ' · ' + String(p.status).toLowerCase() : ''),
      p.total);
  }
  for (const a of lista('crm_atividades')) {
    empurrar(a.criado_em || a.created_at, pessoaMov(a, nomes), 'CRM',
      'Atividade de CRM registrada',
      (a.tipo ? String(a.tipo) + ' · ' : '') + (a.assunto || a.descricao || 'Atividade')
      + (a.status ? ' · ' + String(a.status).toLowerCase() : ''), null);
  }
  for (const e of lista('auditoria_exclusoes')) {
    // Só rota + alvo: o `detalhe` guarda o corpo da requisição e não
    // sai pela ponte.
    empurrar(e.criado_em || e.created_at, pessoaMov(e, nomes), 'Auditoria',
      'Exclusão registrada',
      (e.rota || 'Exclusão') + (e.alvo ? ' · alvo ' + e.alvo : '')
      + (e.nome_autorizou ? ' · autorizado por ' + e.nome_autorizou : ''), null);
  }
  for (const c of lista('checklists_exec')) {
    const nome = c.nome || 'Checklist';
    empurrar(c.iniciado_em || c.data_execucao || c.criado_em || c.created_at,
      pessoaMov(c, nomes), 'Checklists', 'Checklist iniciado',
      nome + (c.protocolo ? ' · ' + c.protocolo : ''), null);
    if (c.finalizado_em) {
      empurrar(c.finalizado_em, pessoaMov(c, nomes, ['finalizado_por']),
        'Checklists', 'Checklist finalizado',
        nome + (c.protocolo ? ' · ' + c.protocolo : '')
        + (c.status ? ' · ' + String(c.status).toLowerCase() : ''), null);
    }
  }
  for (const dv of lista('devolucoes')) {
    empurrar(dv.criado_em || dv.created_at, pessoaMov(dv, nomes), 'Devoluções',
      'Devolução registrada',
      'Devolução ' + (dv.protocolo || ('#' + (dv.id ?? '—')))
      + (dv.status ? ' · ' + String(dv.status).toLowerCase() : ''), dv.valor);
  }
  for (const r of lista('remessas')) {
    const valor = Number(r.valor_malote ?? r.valor) > 0 ? (r.valor_malote ?? r.valor) : null;
    empurrar(r.data_envio || r.criado_em || r.created_at, pessoaMov(r, nomes), 'Remessas',
      'Remessa enviada',
      'Remessa ' + (r.codigo || ('#' + (r.id ?? '—'))) + (r.tipo ? ' · ' + r.tipo : ''), valor);
    if (r.data_recebimento) {
      empurrar(r.data_recebimento,
        pessoaMov(r, nomes, ['responsavel_recebimento_nome', 'responsavel_recebimento_id']),
        'Remessas', 'Remessa recebida',
        'Remessa ' + (r.codigo || ('#' + (r.id ?? '—'))) + (r.tipo ? ' · ' + r.tipo : ''), valor);
    }
  }

  const lote = transformarLote(candidatos, (c) => {
    if (!c.quando) return null;
    const instante = new Date(c.quando);
    if (Number.isNaN(instante.getTime())) return null;
    if (dataSP(instante.toISOString()) !== dia) return null;
    return {
      quando: instante.toISOString(),
      hora: horaSP(instante.toISOString()),
      pessoa: c.pessoa || '—',
      modulo: c.modulo,
      acao: textoMov(c.acao, 80),
      descricao: textoMov(c.descricao, 200),
      valor: numeroMov(c.valor)
    };
  });
  if (lote.erros.length > 0) throw lote.erros[0].erro;
  const itens = lote.registros;
  itens.sort((a, b) => a.quando.localeCompare(b.quando));
  const movimentacoes = itens.slice(0, MOVIMENTACOES_MAX);
  return {
    sucesso: true,
    empresa: { id: empresa && empresa.id, nome: empresa && empresa.nome },
    data: dia,
    fuso: 'America/Sao_Paulo',
    total: movimentacoes.length,
    movimentacoes,
    fontes: FONTES_MOVIMENTACOES.slice()
  };
}

module.exports = {
  montarEducacao,
  segredoConfere,
  estadoPadrao,
  normalizarEstado,
  aplicarAutorizacao,
  estadoEcossistema,
  registrarLeitura,
  montarDiagnostico,
  montarSegmentoOperacao,
  montarLogistica,
  montarTesouraria,
  montarDelivery,
  montarTributos,
  montarMovimentacoes,
  montarAcessos,
  montarEventos,
  somarDiasISO
};
