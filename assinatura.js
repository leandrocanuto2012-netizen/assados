'use strict';
/**
 * LcA-ERP — cobrança recorrente (item 6 do roteiro, 2026-12-12).
 *
 * Núcleo PURO e testável da assinatura: planos, preços, estado
 * (trial / ativa / vencida / bloqueada / sem_plano / isenta), cálculo
 * de vencimento do próximo ciclo, decisão de acesso por modo
 * (aviso / suave / total) e limites suaves de plano. Nenhuma leitura
 * de banco, rede ou relógio escondida aqui: quem chama passa as datas.
 *
 * Preços decididos pelo usuário em 2026-12-12:
 *   Essencial  R$ 79,90/mês por empresa
 *   Completo   R$ 149,90/mês por empresa
 *
 * Divisão dos planos (o que cada um inclui):
 *   Essencial — empresa única (só a matriz): módulos essenciais do
 *     comércio (PDV/caixa, estoque, financeiro/contas, clientes/CRM,
 *     equipe/ponto), loja online própria e segmentos comuns
 *     (alimentação, papelaria, móveis, comércio em geral).
 *   Completo — tudo do Essencial + filiais (matriz e filiais com
 *     permissões por unidade), segmentos avançados (vestuário com
 *     grade, farmácia com lote/FEFO, eletrônicos e autopeças com
 *     garantia/aplicação veicular) e grupo de empresas/diretoria.
 *
 * Limites são SUAVES e só valem para criação nova: empresa que já tem
 * filial/grupo/segmento avançado nunca perde o que já usa; o plano
 * Essencial só recusa CRIAR filial nova, FORMAR/ENTRAR em grupo e
 * PUBLICAR segmento avançado, sempre com mensagem clara. Empresa sem
 * plano definido (legado ou trial sem escolha) não perde nada — o
 * trial testa tudo e o plano escolhido passa a valer nos limites.
 *
 * Estados e transições:
 *   isenta    — empresa 1 (Casa de Assados) sempre, ou isenção manual
 *               da plataforma. Nunca bloqueia, em nenhum modo.
 *   trial     — dentro dos 30 dias grátis do cadastro (ou extensão).
 *   ativa     — plano pago com vencimento no futuro (ou plano sem
 *               vencimento registrado: falta de dado nunca bloqueia).
 *   vencida   — trial/vencimento passou, dentro da carência de
 *               CARENCIA_DIAS dias: só aviso, em qualquer modo.
 *   bloqueada — carência esgotada: o modo decide (aviso = nada
 *               bloqueia; suave = recusa escrita nova, leitura segue;
 *               total = usuário comum 402, ADM em sessão restrita
 *               para pagar/exportar).
 *   sem_plano — empresa existente sem plano, sem trial e sem
 *               vencimento: nunca bloqueia (ninguém perde o que já
 *               usa por falta de definição); só aviso para escolher.
 */

const CARENCIA_DIAS = 7;
const TRIAL_DIAS = 30;
const EMPRESA_ISENTA_ID = 1;

const SEGMENTOS_AVANCADOS = ['vestuario', 'farmacia', 'eletronicos', 'autopecas', 'seguranca_corporativa', 'logistica_armazens'];

const PLANOS = {
  essencial: {
    id: 'essencial',
    nome: 'Essencial',
    preco_centavos: 7990,
    preco: 79.9,
    resumo: 'Para a empresa única: operação completa da matriz, com loja online.',
    inclui: [
      'Empresa única (unidade matriz)',
      'PDV e caixa, comandas e pedidos',
      'Estoque, compras e financeiro/contas',
      'Clientes, CRM e fidelidade',
      'Equipe, cargos e ponto eletrônico',
      'Loja online própria da empresa',
      'Segmentos comuns (alimentação, papelaria, móveis e comércio em geral)'
    ],
    limites: { filiais: false, grupo: false, segmentos_avancados: false, max_unidades: 1 }
  },
  completo: {
    id: 'completo',
    nome: 'Completo',
    preco_centavos: 14990,
    preco: 149.9,
    resumo: 'Para quem cresce: filiais, segmentos avançados e grupo de empresas.',
    inclui: [
      'Tudo do plano Essencial',
      'Filiais (matriz + filiais, permissões por unidade e consolidado)',
      'Segmentos avançados: vestuário (grade), farmácia (lote/FEFO), eletrônicos e autopeças (garantia e aplicação veicular)',
      'Grupo de empresas e diretoria (consolidado, regiões e prestação de contas)'
    ],
    limites: { filiais: true, grupo: true, segmentos_avancados: true, max_unidades: null }
  }
};

const MODOS = ['aviso', 'suave', 'total'];

function normalizarModo(valor) {
  const m = String(valor || '').trim().toLowerCase();
  return MODOS.includes(m) ? m : 'aviso';
}

function normalizarPlano(valor) {
  const p = String(valor || '').trim().toLowerCase();
  if (p === 'essencial' || p === 'completo') return p;
  if (p === 'full') return 'completo'; // legado da empresa 1
  return null; // 'trial', vazio ou desconhecido = plano não escolhido
}

function planoInfo(plano) {
  const id = normalizarPlano(plano);
  return id ? PLANOS[id] : null;
}

function precoFormatado(plano) {
  const info = planoInfo(plano);
  if (!info) return '';
  return 'R$ ' + info.preco.toFixed(2).replace('.', ',');
}

// --- Datas (sempre 'YYYY-MM-DD', meio-dia UTC para não virar o dia) ---
function dataValidaISO(valor) {
  const s = String(valor || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + 'T12:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  return s;
}
function paraData(iso) { return new Date(iso + 'T12:00:00Z'); }
function somarDias(iso, dias) {
  const d = paraData(iso);
  d.setUTCDate(d.getUTCDate() + Number(dias || 0));
  return d.toISOString().slice(0, 10);
}
function somarMeses(iso, meses) {
  const d = paraData(iso);
  const dia = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + Number(meses || 0));
  const ultimoDia = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(dia, ultimoDia));
  return d.toISOString().slice(0, 10);
}
function diasEntre(deIso, ateIso) {
  return Math.round((paraData(ateIso) - paraData(deIso)) / 86400000);
}
function maiorData(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return a >= b ? a : b;
}

/**
 * Vencimento do próximo ciclo ao confirmar um pagamento mensal.
 * Quem paga adiantado não perde dias: estende a partir do vencimento
 * atual se ele ainda está no futuro; quem paga atrasado recomeça de
 * hoje (não acumula dívida de meses parados nesta etapa manual).
 */
function proximoVencimento(vencimentoAtual, hojeIso) {
  const hoje = dataValidaISO(hojeIso);
  const atual = dataValidaISO(vencimentoAtual);
  const base = maiorData(atual, hoje) || hoje;
  return somarMeses(base, 1);
}

/** Novo fim de trial ao estender: a partir do fim atual ou de hoje. */
function estenderTrialAte(trialAtual, dias, hojeIso) {
  const hoje = dataValidaISO(hojeIso);
  const base = maiorData(dataValidaISO(trialAtual), hoje) || hoje;
  return somarDias(base, dias);
}

/**
 * Estado da assinatura de uma empresa numa data.
 * entrada: { empresa_id, plano, trial_ate, vencimento, isenta, hoje }
 * saída: { situacao, plano, trial_ate, vencimento, referencia,
 *          dias_restantes, dias_vencida, carencia_ate, bloqueada }
 * `referencia` é a data que manda no estado (vencimento ou trial).
 * O dia do vencimento ainda vale (dias_restantes = 0 = vence hoje).
 */
function estadoAssinatura(entrada) {
  const e = entrada || {};
  const hoje = dataValidaISO(e.hoje) || new Date().toISOString().slice(0, 10);
  const plano = normalizarPlano(e.plano);
  const trialAte = dataValidaISO(e.trial_ate);
  const vencimento = dataValidaISO(e.vencimento);
  const base = {
    plano, trial_ate: trialAte, vencimento,
    referencia: null, dias_restantes: null, dias_vencida: null,
    carencia_ate: null, bloqueada: false
  };
  // Empresa 1 isenta ANTES de qualquer regra, em qualquer modo.
  if (Number(e.empresa_id) === EMPRESA_ISENTA_ID || e.isenta === true) {
    return { ...base, situacao: 'isenta' };
  }
  // Pagamento confirmado manda: vencimento registrado é a referência.
  if (vencimento) {
    const dias = diasEntre(hoje, vencimento);
    if (dias >= 0) return { ...base, situacao: 'ativa', referencia: vencimento, dias_restantes: dias };
    const carenciaAte = somarDias(vencimento, CARENCIA_DIAS);
    const bloqueada = hoje > carenciaAte;
    return {
      ...base, situacao: bloqueada ? 'bloqueada' : 'vencida', referencia: vencimento,
      dias_restantes: dias, dias_vencida: -dias, carencia_ate: carenciaAte, bloqueada
    };
  }
  // Sem pagamento ainda: o trial é a referência (plano pode já estar
  // escolhido — ele vale nos limites, o pagamento vem depois).
  if (trialAte) {
    const dias = diasEntre(hoje, trialAte);
    if (dias >= 0) return { ...base, situacao: 'trial', referencia: trialAte, dias_restantes: dias };
    const carenciaAte = somarDias(trialAte, CARENCIA_DIAS);
    const bloqueada = hoje > carenciaAte;
    return {
      ...base, situacao: bloqueada ? 'bloqueada' : 'vencida', referencia: trialAte,
      dias_restantes: dias, dias_vencida: -dias, carencia_ate: carenciaAte, bloqueada
    };
  }
  // Plano definido sem nenhuma data: falta de dado nunca bloqueia.
  if (plano) return { ...base, situacao: 'ativa' };
  return { ...base, situacao: 'sem_plano' };
}

const ROTULOS_SITUACAO = {
  isenta: 'Isenta',
  trial: 'Período grátis (trial)',
  ativa: 'Ativa',
  vencida: 'Vencida (em carência)',
  bloqueada: 'Bloqueada por falta de pagamento',
  sem_plano: 'Sem plano definido'
};

function dataBR(iso) {
  const s = dataValidaISO(iso);
  return s ? s.split('-').reverse().join('/') : '';
}

/** Mensagem clara da situação, para banner/tela/402. */
function mensagemSituacao(estado, modo) {
  const info = planoInfo(estado && estado.plano);
  const planoTxt = info ? 'plano ' + info.nome + ' (' + precoFormatado(info.id) + '/mês)' : 'sem plano escolhido';
  switch (estado && estado.situacao) {
    case 'isenta':
      return 'Empresa isenta de cobrança da plataforma.';
    case 'trial':
      return 'Período grátis até ' + dataBR(estado.trial_ate) + ' (' + estado.dias_restantes + ' dia(s) restante(s)), ' + planoTxt + '.';
    case 'ativa':
      return estado.vencimento
        ? 'Assinatura ativa, ' + planoTxt + ', vence em ' + dataBR(estado.vencimento) + ' (' + estado.dias_restantes + ' dia(s)).'
        : 'Assinatura ativa, ' + planoTxt + ', sem vencimento registrado.';
    case 'vencida':
      return 'Assinatura vencida em ' + dataBR(estado.referencia) + ' (' + planoTxt + '). Carência até ' + dataBR(estado.carencia_ate) + ' — regularize o Pix para não bloquear.';
    case 'bloqueada': {
      const base = 'Assinatura bloqueada: venceu em ' + dataBR(estado.referencia) + ' (' + planoTxt + ') e a carência acabou em ' + dataBR(estado.carencia_ate) + '.';
      if (modo === 'total') return base + ' O administrador entra em sessão restrita para pagar (tela Assinatura) ou exportar os dados.';
      if (modo === 'suave') return base + ' Leitura continua liberada; escrita nova está recusada até regularizar na tela Assinatura.';
      return base + ' Modo aviso: nada está bloqueado ainda, mas regularize na tela Assinatura.';
    }
    case 'sem_plano':
      return 'Empresa sem plano definido: nada está bloqueado. Escolha Essencial (' + precoFormatado('essencial') + '/mês) ou Completo (' + precoFormatado('completo') + '/mês) na tela Assinatura.';
    default:
      return 'Situação da assinatura indisponível.';
  }
}

/**
 * Bloco `plano` do selo do ecossistema (topo do painel): resume o
 * estado para exibição junto ao selo LcA Dash AI / LcA ERP.
 * - nome: plano escolhido (Essencial/Completo); sem escolha no trial
 *   (ou trial vencido/bloqueado) é 'Trial'; isenta é 'Isenta' e sem
 *   plano nem trial é 'Sem plano'.
 * - situacao: ativo | trial | vencido | bloqueado | isenta |
 *   sem_plano (ativa→ativo, vencida→vencido, bloqueada→bloqueado;
 *   não existe estado "cancelado" neste núcleo).
 * - expira_em: a data real que manda no estado (referencia:
 *   vencimento pago ou fim do trial); null para isenta, sem plano e
 *   plano ativo sem vencimento registrado — nunca inventa data.
 * - preco_formatado: só com plano escolhido e empresa não isenta
 *   (isenta não paga; mostrar preço dela seria falso).
 * - dias_restantes: o do estado (negativo = dias de atraso), ou
 *   null quando não há data de referência.
 */
function resumoPlanoSelo(estado) {
  const e = estado || {};
  const info = planoInfo(e.plano);
  const expiraEm = dataValidaISO(e.referencia);
  const dias = Number.isFinite(e.dias_restantes) ? e.dias_restantes : null;
  const preco = info ? precoFormatado(info.id) : null;
  switch (e.situacao) {
    case 'isenta':
      return { nome: 'Isenta', plano_id: info ? info.id : null, preco_formatado: null, situacao: 'isenta', expira_em: null, dias_restantes: null };
    case 'trial':
      return { nome: info ? info.nome : 'Trial', plano_id: info ? info.id : null, preco_formatado: preco, situacao: 'trial', expira_em: expiraEm, dias_restantes: dias };
    case 'ativa':
      return { nome: info ? info.nome : 'Sem plano', plano_id: info ? info.id : null, preco_formatado: preco, situacao: 'ativo', expira_em: expiraEm, dias_restantes: dias };
    case 'vencida':
    case 'bloqueada': {
      // Sem plano escolhido, quem venceu foi o trial (referência sem
      // vencimento pago); com vencimento e sem plano, é 'Sem plano'.
      const nome = info ? info.nome : (e.vencimento ? 'Sem plano' : 'Trial');
      return {
        nome, plano_id: info ? info.id : null, preco_formatado: preco,
        situacao: e.situacao === 'bloqueada' ? 'bloqueado' : 'vencido',
        expira_em: expiraEm, dias_restantes: dias
      };
    }
    default: // sem_plano (e qualquer estado desconhecido: nada inventado)
      return { nome: 'Sem plano', plano_id: null, preco_formatado: null, situacao: 'sem_plano', expira_em: null, dias_restantes: null };
  }
}

// Rotas que continuam abertas mesmo com a empresa bloqueada: pagar,
// ver a própria situação, sair, trocar a própria senha e exportar.
// O estado do selo do ecossistema (só leitura, booleanos) também fica
// aberto: é ele que mostra o vermelho "LcA ERP" na sessão restrita.
const ROTAS_LIBERADAS_BLOQUEIO = [
  /^\/api\/assinatura(\/|$)/,
  /^\/api\/plataforma(\/|$)/,
  /^\/api\/ponte-edras\/ecossistema$/,
  // Configurar os avisos de vencimento continua aberto na sessão
  // restrita: é justamente quem está vencido que precisa do aviso.
  /^\/api\/notificacoes(\/|$)/,
  // Revogar conector de IA continua possível na sessão restrita:
  // cortar acesso de ferramenta externa nunca pode esperar o Pix.
  /^\/api\/conector-ia(\/|$)/,
  /^\/api\/logout$/,
  /^\/api\/session$/,
  /^\/api\/senha\/trocar$/,
  /^\/api\/export(\/|$)/,
  /^\/api\/status$/,
  /^\/api\/health$/
];
function rotaLiberadaNoBloqueio(caminho) {
  return ROTAS_LIBERADAS_BLOQUEIO.some(re => re.test(String(caminho || '')));
}

/**
 * Decisão de acesso para uma requisição autenticada.
 * entrada: { estado, modo, eh_admin, metodo, caminho }
 * - aviso: nunca bloqueia (padrão; ninguém é bloqueado sem o usuário
 *   ligar outro modo no ambiente).
 * - suave: empresa bloqueada recusa escrita nova (POST/PUT/PATCH/
 *   DELETE) com 402; leitura (GET) continua.
 * - total: empresa bloqueada: usuário comum recebe 402 em tudo (fora
 *   das rotas liberadas); ADM só acessa as rotas liberadas (pagar na
 *   tela Assinatura / exportar) — sessão restrita.
 */
function decisaoAcesso(entrada) {
  const e = entrada || {};
  const estado = e.estado || {};
  const modo = normalizarModo(e.modo);
  const permitido = { permitido: true, status: 200, codigo: null, mensagem: null };
  if (modo === 'aviso') return permitido;
  if (!estado.bloqueada) return permitido;
  if (rotaLiberadaNoBloqueio(e.caminho)) return permitido;
  const metodo = String(e.metodo || 'GET').toUpperCase();
  if (modo === 'suave' && (metodo === 'GET' || metodo === 'HEAD' || metodo === 'OPTIONS')) return permitido;
  return {
    permitido: false,
    status: 402,
    codigo: 'assinatura_bloqueada',
    mensagem: mensagemSituacao(estado, modo)
      + (e.eh_admin
        ? ' Você está em sessão restrita: abra a tela Assinatura para pagar via Pix ou exporte os dados.'
        : ' Fale com o administrador da empresa para regularizar a assinatura.')
  };
}

/**
 * Limite suave de plano para criação nova.
 * recurso: 'filial' | 'grupo' | 'segmento_avancado'
 * contexto: { total_unidades, segmento }
 * Sem plano definido (trial/legado) nada é recusado — só aviso.
 */
function limitePlano(plano, recurso, contexto) {
  const id = normalizarPlano(plano);
  const ctx = contexto || {};
  if (!id) {
    return {
      permitido: true, aviso: true,
      mensagem: 'Empresa ainda sem plano escolhido: durante o período grátis tudo pode ser testado. Ao escolher o Essencial, filiais, grupo e segmentos avançados passam a ser do Completo.'
    };
  }
  const info = PLANOS[id];
  if (recurso === 'filial' && !info.limites.filiais && Number(ctx.total_unidades || 0) >= info.limites.max_unidades) {
    return {
      permitido: false, aviso: false,
      mensagem: 'O plano Essencial (' + precoFormatado('essencial') + '/mês) é para empresa única (só a matriz). Para criar filial, troque para o Completo (' + precoFormatado('completo') + '/mês) na tela Assinatura. Nada do que já existe é apagado.'
    };
  }
  if (recurso === 'grupo' && !info.limites.grupo) {
    return {
      permitido: false, aviso: false,
      mensagem: 'Grupo de empresas e diretoria fazem parte do plano Completo (' + precoFormatado('completo') + '/mês). Troque de plano na tela Assinatura para formar ou entrar num grupo.'
    };
  }
  if (recurso === 'segmento_avancado' && !info.limites.segmentos_avancados
      && SEGMENTOS_AVANCADOS.includes(String(ctx.segmento || '').trim().toLowerCase())) {
    return {
      permitido: false, aviso: false,
      mensagem: 'Este segmento avançado (grade, lote/FEFO ou garantia/aplicação) faz parte do plano Completo (' + precoFormatado('completo') + '/mês). No Essencial valem os segmentos comuns; troque de plano na tela Assinatura para publicar este segmento.'
    };
  }
  return { permitido: true, aviso: false, mensagem: null };
}

/** Validação do registro de comprovante Pix (manual). */
function validarPagamentoPix(entrada, hojeIso) {
  const e = entrada || {};
  const hoje = dataValidaISO(hojeIso) || new Date().toISOString().slice(0, 10);
  const plano = normalizarPlano(e.plano);
  let valor = e.valor;
  if (typeof valor === 'string') valor = Number(valor.replace(/\./g, '').replace(',', '.'));
  valor = Number(valor);
  if (!Number.isFinite(valor) || valor <= 0) return { erro: 'Informe o valor pago no Pix (ex.: 79,90).' };
  if (valor > 10000) return { erro: 'Valor acima do limite de um pagamento de assinatura (R$ 10.000,00) — confira o comprovante.' };
  const dataPagamento = dataValidaISO(e.data_pagamento) || hoje;
  if (dataPagamento > somarDias(hoje, 1)) return { erro: 'Data do pagamento no futuro — confira a data do comprovante.' };
  const referencia = String(e.referencia || '').trim().slice(0, 160);
  if (referencia.length < 3) return { erro: 'Informe a referência do comprovante Pix (código da transação ou identificador do comprovante).' };
  return {
    pagamento: {
      plano,
      valor: Math.round(valor * 100) / 100,
      data_pagamento: dataPagamento,
      referencia
    }
  };
}

module.exports = {
  CARENCIA_DIAS,
  TRIAL_DIAS,
  EMPRESA_ISENTA_ID,
  SEGMENTOS_AVANCADOS,
  PLANOS,
  MODOS,
  ROTULOS_SITUACAO,
  normalizarModo,
  normalizarPlano,
  planoInfo,
  precoFormatado,
  dataValidaISO,
  somarDias,
  somarMeses,
  diasEntre,
  proximoVencimento,
  estenderTrialAte,
  estadoAssinatura,
  mensagemSituacao,
  resumoPlanoSelo,
  rotaLiberadaNoBloqueio,
  decisaoAcesso,
  limitePlano,
  validarPagamentoPix
};
