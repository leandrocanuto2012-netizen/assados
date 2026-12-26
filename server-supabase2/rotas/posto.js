'use strict';

// Posto de combustivel (Leandro, 2026-12-26): bombas/bicos por
// combustivel, tanques com nivel/medicao, precos so cadastrados
// (vigencia), abastecimentos com total calculado (litros x preco
// cadastrado) baixando o tanque e conferindo encerrante, troca de
// oleo/servicos, loja de conveniencia com estoque, clientes/frotas
// com limite e faturamento mensal (conta a receber), convenios com
// desconto cadastrado, afericao/calibrador com erro calculado,
// perdas/evaporacao declaradas baixando o tanque, turno do
// frentista com fechamento por bomba (encerrante inicial/final x
// litros vendidos), fidelidade, venda vinculada ao PDV/caixa
// existente sem duplicar, comissao do frentista e lead do site so
// com LGPD. Integrado aos genericos (integracao-segmentos): cliente
// vira cliente generico, produto da conveniencia vira produto
// generico, faturamento vira conta a receber, comissao conta a
// pagar vinculada ao funcionario, lead vai ao CRM — dados reais,
// preco so o cadastrado/informado, nada forcado.

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'posto_combustivel';
const COLECOES = [
  'clientes_posto', 'tanques_posto', 'bombas_posto', 'bicos_posto',
  'precos_posto', 'abastecimentos_posto', 'servicos_posto',
  'produtos_conveniencia_posto', 'vendas_posto', 'convenios_posto',
  'afericoes_posto', 'perdas_posto', 'medicoes_posto', 'turnos_posto',
  'faturamentos_posto', 'fidelidade_posto', 'comissoes_posto', 'leads_posto'
];
const ESCRITA = {
  'gerente-posto': null,
  frentista: ['abastecimentos_posto', 'servicos_posto', 'turnos_posto', 'clientes_posto'],
  'caixa-posto': ['vendas_posto', 'faturamentos_posto', 'fidelidade_posto', 'clientes_posto'],
  caixa: ['vendas_posto', 'faturamentos_posto'],
  'atendente-conveniencia': ['vendas_posto', 'servicos_posto', 'clientes_posto', 'fidelidade_posto'],
  'estoquista-posto': ['tanques_posto', 'bombas_posto', 'bicos_posto',
    'produtos_conveniencia_posto', 'perdas_posto', 'medicoes_posto', 'afericoes_posto'],
  estoquista: ['produtos_conveniencia_posto', 'medicoes_posto'],
  financeiro: ['precos_posto', 'faturamentos_posto', 'comissoes_posto',
    'convenios_posto', 'vendas_posto', 'clientes_posto'],
  'cliente-posto': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-posto', 'frentista', 'caixa-posto',
  'caixa', 'atendente-conveniencia', 'estoquista-posto', 'estoquista',
  'financeiro', 'vendedor', 'supervisor', 'atendente'];

function txt(v) { return String(v == null ? '' : v).trim(); }
function norm(v) {
  return txt(v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
}
function num(v) {
  if (v === null || v === undefined || txt(v) === '') return null;
  const n = Number(txt(v).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}
function inteiro(v) {
  const n = num(v);
  return n === null ? null : (Number.isInteger(n) ? n : NaN);
}
function arred(v) { return Math.round(v * 100) / 100; }
function arred3(v) { return Math.round(v * 1000) / 1000; }
function dataValida(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(txt(s))) return false;
  const d = new Date(txt(s) + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === txt(s);
}
function diasEntre(deISO, ateISO) {
  return Math.round((Date.parse(ateISO + 'T00:00:00Z') - Date.parse(deISO + 'T00:00:00Z')) / 86400000);
}
function sim(v) { return ['sim', 's', 'true', '1'].includes(txt(v).toLowerCase()); }
function roleDe(req) {
  const u = (req && req.usuario) || {};
  return txt(u.role || u.cargo).toLowerCase();
}
function ehAdmin(req) {
  const u = (req && req.usuario) || {};
  return u.master === true || ['admin', 'adm', 'administrador', 'administrador geral'].includes(roleDe(req)) ||
    Number(u.nivel_permissao || 0) >= 6;
}
function statusNorm(v, mapa, padrao) { return mapa[norm(v)] || padrao || ''; }
const STATUS_FATURA = { aberta: 'Aberta', aberto: 'Aberta', pendente: 'Aberta',
  paga: 'Paga', pago: 'Paga', recebida: 'Paga', atrasada: 'Atrasada', vencida: 'Atrasada',
  cancelada: 'Cancelada', cancelado: 'Cancelada' };
const STATUS_GERAL = { ativo: 'Ativo', ativa: 'Ativo', inativo: 'Inativo', inativa: 'Inativo',
  bloqueado: 'Bloqueado', bloqueada: 'Bloqueado', manutencao: 'Manutenção',
  cancelado: 'Cancelado', cancelada: 'Cancelado', concluido: 'Concluído', concluida: 'Concluído',
  aberto: 'Aberto', aberta: 'Aberto', fechado: 'Fechado', fechada: 'Fechado' };
const COMBUSTIVEIS = {
  gasolinacomum: 'Gasolina comum', gasolina: 'Gasolina comum',
  gasolinaaditivada: 'Gasolina aditivada', etanol: 'Etanol', alcool: 'Etanol',
  diesels10: 'Diesel S10', diesels500: 'Diesel S500', diesel: 'Diesel',
  gnv: 'GNV', arla32: 'Arla 32', arla: 'Arla 32'
};
function combustivelCanon(v) { return COMBUSTIVEIS[norm(v)] || txt(v); }

function podeColecaoPosto(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'cliente-posto';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Cliente/frota (login pela matricula_acesso) so ve os dados dele;
// precos de combustivel e catalogo da conveniencia sao vitrine do
// posto (sem custo); tanque/bomba/turno/comissao/lead nao vao.
function filtrarDadosPosto(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'cliente-posto') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const clientes = (dados.clientes_posto || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(clientes.map(r => String(r.id)));
  const meu = r => ids.has(String(r.cliente_id || ''));
  for (const c of COLECOES) {
    if (c === 'clientes_posto') saida[c] = clientes.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (c === 'precos_posto') saida[c] = (dados[c] || []).map(r => ({ ...r }));
    else if (c === 'produtos_conveniencia_posto') {
      saida[c] = (dados[c] || []).map(r => { const x = { ...r }; delete x.custo; delete x.estoque_atual; return x; });
    } else if (['abastecimentos_posto', 'servicos_posto', 'vendas_posto',
      'faturamentos_posto', 'fidelidade_posto'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => {
        const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x;
      });
    } else saida[c] = [];
  }
  return saida;
}

function validarRegistroPosto(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const existente = existentes.find(r => String(r.id) === String(registro.id || '')) || null;
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado neste posto. Edite o registro existente em vez de duplicar.' : null;
  };
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const clienteExiste = (obrigatorio) => {
    if (!txt(registro.cliente_id)) return obrigatorio ? 'Informe o ID do cliente/frota (cadastre em Clientes e frotas).' : null;
    const c = porId('clientes_posto', registro.cliente_id);
    if (!c) return 'Cliente/frota não encontrado neste posto. Confira o ID em Clientes e frotas.';
    if (!txt(registro.cliente)) registro.cliente = c.nome || '';
    return null;
  };
  const pdvConfere = () => {
    if (!txt(registro.venda_pdv_id)) return null;
    const doPdv = (ex.vendasExistentes || []).map(String);
    return doPdv.includes(txt(registro.venda_pdv_id)) ? null
      : 'Venda do PDV não encontrada nesta empresa. Confira o nº/id no PDV existente — aqui não se cria caixa duplicado.';
  };
  const comissao = () => {
    const pct = num(registro.comissao_percentual);
    if (pct === null) return null;
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return 'Comissão entre 0 e 100% (só a informada).';
    const base = num(registro.valor_total);
    if (base !== null && Number.isFinite(base)) registro.valor_comissao = String(arred(base * pct / 100));
    return null;
  };
  for (const campo of ['data', 'vencimento', 'inicio', 'fim', 'vigencia_inicio', 'vigencia_fim',
    'validade', 'proxima_afericao', 'proxima_troca_data']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };
  // Baixa/estorno idempotente de tanque: editar nao baixa de novo;
  // cancelar estorna o que baixou; delta acima do nivel recusa.
  const movimentarTanque = (tanque, litrosNovos, litrosAntigos) => {
    const nivel = num(tanque.nivel_atual_litros) || 0;
    const delta = arred3(litrosNovos - litrosAntigos);
    if (delta > nivel) {
      return 'Tanque insuficiente: nível atual de ' + nivel + ' litro(s) no tanque ' +
        (tanque.nome || tanque.codigo || '') + ' para baixar ' + delta + ' litro(s). Confira a medição/nível antes de gravar.';
    }
    tanque.nivel_atual_litros = String(arred3(nivel - delta));
    return null;
  };

  if (colecao === 'clientes_posto') {
    if (!txt(registro.nome)) return 'Informe o nome do cliente/frota.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do cliente precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do cliente') || dup('matricula_acesso', 'Matrícula de acesso do cliente');
    if (e) return e;
    const limite = num(registro.limite_credito);
    if (limite !== null && (!Number.isFinite(limite) || limite < 0)) return 'Limite de crédito/faturamento inválido.';
    const diaFat = inteiro(registro.dia_faturamento);
    if (diaFat !== null && (!Number.isFinite(diaFat) || diaFat < 1 || diaFat > 28)) {
      return 'Dia de faturamento mensal entre 1 e 28.';
    }
    if (!txt(registro.tipo)) registro.tipo = 'Cliente';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Cliente/frota ' + txt(registro.nome) + ' (' + txt(registro.tipo) + ')' +
      (limite ? ', limite de faturamento R$ ' + limite.toFixed(2) : ', sem limite de faturamento cadastrado') +
      (diaFat ? ', faturamento mensal dia ' + diaFat : '') + '.';
    return null;
  }
  if (colecao === 'tanques_posto') {
    if (!txt(registro.nome) && !txt(registro.codigo)) return 'Informe o nome/código do tanque.';
    if (!txt(registro.combustivel)) return 'Informe o combustível do tanque.';
    registro.combustivel = combustivelCanon(registro.combustivel);
    const e = dup('codigo', 'Código do tanque') || dup('nome', 'Tanque');
    if (e) return e;
    const capacidade = num(registro.capacidade_litros);
    if (capacidade === null || !Number.isFinite(capacidade) || capacidade <= 0) {
      return 'Informe a capacidade do tanque em litros (maior que zero).';
    }
    let nivel = num(registro.nivel_atual_litros);
    if (nivel === null) nivel = existente ? (num(existente.nivel_atual_litros) || 0) : 0;
    if (!Number.isFinite(nivel) || nivel < 0 || nivel > capacidade) {
      return 'Nível atual do tanque precisa ficar entre 0 e a capacidade (' + capacidade + ' litros).';
    }
    registro.nivel_atual_litros = String(arred3(nivel));
    const minimo = num(registro.nivel_minimo_litros);
    if (minimo !== null && (!Number.isFinite(minimo) || minimo < 0 || minimo > capacidade)) {
      return 'Nível mínimo do tanque inválido (entre 0 e a capacidade).';
    }
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Tanque ' + txt(registro.nome || registro.codigo) + ' (' + registro.combustivel +
      '): nível ' + nivel + ' de ' + capacidade + ' litro(s)' +
      (minimo !== null ? ', mínimo de alerta ' + minimo + ' litro(s)' : '') + '.';
    return null;
  }
  if (colecao === 'bombas_posto') {
    if (!txt(registro.codigo) && !txt(registro.nome)) return 'Informe o código/nome da bomba.';
    const e = dup('codigo', 'Código da bomba'); if (e) return e;
    if (!txt(registro.tanque_id)) return 'Informe o ID do tanque que alimenta a bomba.';
    const tanque = porId('tanques_posto', registro.tanque_id);
    if (!tanque) return 'Tanque não encontrado neste posto. Confira o ID em Tanques.';
    if (txt(registro.combustivel) && norm(combustivelCanon(registro.combustivel)) !== norm(tanque.combustivel)) {
      return 'Combustível da bomba difere do tanque vinculado (' + tanque.combustivel + '). Confira o vínculo.';
    }
    registro.combustivel = tanque.combustivel;
    registro.tanque = tanque.nome || tanque.codigo || '';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Bomba ' + txt(registro.codigo || registro.nome) + ' de ' + registro.combustivel +
      ' ligada ao tanque ' + txt(registro.tanque) + '.';
    return null;
  }
  if (colecao === 'bicos_posto') {
    if (!txt(registro.bomba_id)) return 'Informe o ID da bomba do bico.';
    const bomba = porId('bombas_posto', registro.bomba_id);
    if (!bomba) return 'Bomba não encontrada neste posto. Confira o ID em Bombas.';
    if (!txt(registro.numero) && !txt(registro.codigo)) return 'Informe o número/código do bico.';
    const numero = txt(registro.numero || registro.codigo);
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      String(r.bomba_id) === txt(registro.bomba_id) && norm(r.numero || r.codigo) === norm(numero));
    if (duplicado) return 'Bico ' + numero + ' já cadastrado nesta bomba. Edite o registro existente em vez de duplicar.';
    registro.bomba = bomba.codigo || bomba.nome || '';
    registro.combustivel = bomba.combustivel || '';
    const encerrante = num(registro.encerrante_atual);
    if (encerrante !== null && (!Number.isFinite(encerrante) || encerrante < 0)) return 'Encerrante atual do bico inválido.';
    if (encerrante === null && existente) registro.encerrante_atual = existente.encerrante_atual || '';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Bico ' + numero + ' da bomba ' + txt(registro.bomba) + ' (' + registro.combustivel + ')' +
      (txt(registro.encerrante_atual) ? ', encerrante atual ' + txt(registro.encerrante_atual) : '') + '.';
    return null;
  }
  if (colecao === 'precos_posto') {
    if (!txt(registro.combustivel)) return 'Informe o combustível do preço.';
    registro.combustivel = combustivelCanon(registro.combustivel);
    const preco = num(registro.preco_litro);
    if (preco === null) return 'Informe o preço por litro cadastrado — nenhum preço é inventado.';
    if (!Number.isFinite(preco) || preco <= 0) return 'Preço por litro inválido (maior que zero).';
    if (!dataValida(registro.vigencia_inicio)) return 'Informe a vigência inicial do preço (AAAA-MM-DD).';
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      norm(r.combustivel) === norm(registro.combustivel) &&
      txt(r.vigencia_inicio) === txt(registro.vigencia_inicio));
    if (duplicado) return 'Já existe preço de ' + registro.combustivel + ' com vigência em ' +
      txt(registro.vigencia_inicio) + '. Edite o registro existente em vez de duplicar.';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.preco_litro = String(arred(preco * 1000) / 1000);
    registro.resultado = 'Preço cadastrado de ' + registro.combustivel + ': R$ ' +
      preco.toFixed(3) + '/litro a partir de ' + txt(registro.vigencia_inicio) + '.';
    return null;
  }
  if (colecao === 'abastecimentos_posto') {
    if (!dataValida(registro.data)) return 'Informe a data do abastecimento (AAAA-MM-DD).';
    if (!txt(registro.bomba_id)) return 'Informe o ID da bomba do abastecimento.';
    const bomba = porId('bombas_posto', registro.bomba_id);
    if (!bomba) return 'Bomba não encontrada neste posto. Confira o ID em Bombas.';
    if (existente && String(existente.bomba_id) !== txt(registro.bomba_id)) {
      return 'Bomba do abastecimento não muda em edição (o tanque já baixou). Cancele e lance outro abastecimento.';
    }
    let bico = null;
    if (txt(registro.bico_id)) {
      bico = porId('bicos_posto', registro.bico_id);
      if (!bico) return 'Bico não encontrado neste posto. Confira o ID em Bicos.';
      if (String(bico.bomba_id) !== txt(registro.bomba_id)) return 'Este bico pertence a outra bomba. Confira bomba e bico.';
      registro.bico = bico.numero || bico.codigo || '';
    }
    registro.bomba = bomba.codigo || bomba.nome || '';
    const tanque = porId('tanques_posto', bomba.tanque_id);
    if (!tanque) return 'Tanque da bomba não encontrado. Confira o vínculo da bomba em Bombas/Tanques.';
    registro.tanque_id = String(tanque.id);
    registro.combustivel = bomba.combustivel || tanque.combustivel || '';
    const litros = num(registro.litros);
    if (litros === null || !Number.isFinite(litros) || litros <= 0) return 'Informe os litros abastecidos (maior que zero).';
    if (!txt(registro.frentista) && !txt(registro.responsavel)) return 'Informe o frentista responsável pelo abastecimento.';
    if (!txt(registro.frentista)) registro.frentista = txt(registro.responsavel);
    registro.responsavel = txt(registro.frentista);
    let e = clienteExiste(false); if (e) return e;
    // Preco so o cadastrado vigente na data — sem preco, recusa.
    const vigentes = (dados.precos_posto || []).filter(p =>
      norm(p.combustivel) === norm(registro.combustivel) &&
      norm(p.status || 'Ativo') !== 'inativo' &&
      dataValida(p.vigencia_inicio) && txt(p.vigencia_inicio) <= txt(registro.data))
      .sort((a, b) => txt(b.vigencia_inicio).localeCompare(txt(a.vigencia_inicio)));
    if (!vigentes.length) {
      return 'Sem preço cadastrado vigente de ' + registro.combustivel + ' em ' + txt(registro.data) +
        '. Cadastre o preço em Preços — nenhum preço é inventado.';
    }
    const preco = num(vigentes[0].preco_litro);
    registro.preco_litro = String(preco);
    registro.preco_vigencia = txt(vigentes[0].vigencia_inicio);
    let descontoPct = num(registro.desconto_percentual) || 0;
    if (txt(registro.convenio_id)) {
      const convenio = porId('convenios_posto', registro.convenio_id);
      if (!convenio) return 'Convênio não encontrado neste posto. Confira o ID em Convênios.';
      if (norm(convenio.status || 'Ativo') === 'inativo') return 'Convênio inativo não aplica desconto. Confira em Convênios.';
      if (dataValida(convenio.vigencia_fim) && txt(convenio.vigencia_fim) < txt(registro.data)) {
        return 'Convênio vencido em ' + convenio.vigencia_fim + ' não aplica desconto.';
      }
      registro.convenio = convenio.nome || '';
      descontoPct = num(convenio.desconto_percentual) || 0;
      registro.desconto_percentual = String(descontoPct);
    }
    if (!Number.isFinite(descontoPct) || descontoPct < 0 || descontoPct > 100) return 'Desconto entre 0 e 100% (só o cadastrado/informado).';
    const bruto = arred(litros * preco);
    const desconto = arred(bruto * descontoPct / 100);
    registro.valor_bruto = String(bruto);
    registro.desconto = String(desconto);
    registro.valor_total = String(arred(bruto - desconto));
    const cancelado = ['cancelado', 'cancelada'].includes(norm(registro.status));
    if (!txt(registro.status)) registro.status = 'Concluído';
    // Faturamento de frota: exige cliente com limite e confere o teto.
    if (sim(registro.faturar_frota) && !cancelado) {
      if (!txt(registro.cliente_id)) return 'Abastecimento faturado exige o cliente/frota. Informe o ID do cliente.';
      const cliente = porId('clientes_posto', registro.cliente_id);
      const limite = num(cliente && cliente.limite_credito) || 0;
      if (!(limite > 0)) return 'Cliente/frota sem limite de faturamento cadastrado. Cadastre o limite em Clientes e frotas antes de faturar.';
      const competencia = txt(registro.data).slice(0, 7);
      const jaFaturado = (dados.faturamentos_posto || []).filter(f =>
        String(f.cliente_id) === txt(registro.cliente_id) &&
        ['Aberta', 'Atrasada'].includes(statusNorm(f.status, STATUS_FATURA)))
        .reduce((s, f) => s + (num(f.valor_total) || 0), 0);
      const noMes = existentes.filter(r => String(r.id) !== String(registro.id || '') &&
        String(r.cliente_id || '') === txt(registro.cliente_id) && sim(r.faturar_frota) &&
        !['cancelado', 'cancelada'].includes(norm(r.status)) &&
        txt(r.data).slice(0, 7) === competencia)
        .reduce((s, r) => s + (num(r.valor_total) || 0), 0);
      if (arred(jaFaturado + noMes + num(registro.valor_total)) > limite) {
        return 'Limite de faturamento do cliente/frota estourado: limite R$ ' + limite.toFixed(2) +
          ', faturas abertas R$ ' + arred(jaFaturado).toFixed(2) + ' + faturado no mês R$ ' +
          arred(noMes).toFixed(2) + ' + este abastecimento R$ ' + num(registro.valor_total).toFixed(2) + '.';
      }
    }
    e = pdvConfere(); if (e) return e;
    e = comissao(); if (e) return e;
    const encIni = num(registro.encerrante_inicial);
    const encFim = num(registro.encerrante_final);
    if ((encIni === null) !== (encFim === null)) return 'Informe encerrante inicial e final juntos, ou nenhum dos dois.';
    if (encIni !== null) {
      if (!Number.isFinite(encIni) || !Number.isFinite(encFim) || encFim < encIni) {
        return 'Encerrante final precisa ser maior ou igual ao inicial.';
      }
      if (Math.abs(arred3(encFim - encIni) - litros) > 0.05) {
        return 'Encerrante divergente: final − inicial = ' + arred3(encFim - encIni) +
          ' litro(s), mas o abastecimento declara ' + litros + ' litro(s). Confira bomba/bico.';
      }
    }
    const litrosAntigos = existente && !['cancelado', 'cancelada'].includes(norm(existente.status))
      ? (num(existente.litros) || 0) : 0;
    e = movimentarTanque(tanque, cancelado ? 0 : litros, litrosAntigos);
    if (e) return e;
    registro.nivel_tanque_apos = tanque.nivel_atual_litros;
    if (bico && encFim !== null && !cancelado) bico.encerrante_atual = String(encFim);
    registro.resultado = 'Abastecimento de ' + litros + ' litro(s) de ' + registro.combustivel +
      ' na bomba ' + txt(registro.bomba) + (txt(registro.bico) ? '/bico ' + txt(registro.bico) : '') +
      ': ' + litros + ' × R$ ' + preco.toFixed(3) + ' (preço cadastrado vigente desde ' +
      registro.preco_vigencia + ') = R$ ' + bruto.toFixed(2) +
      (desconto ? ' − desconto R$ ' + desconto.toFixed(2) : '') +
      ', total R$ ' + num(registro.valor_total).toFixed(2) +
      ', frentista ' + txt(registro.frentista) +
      (sim(registro.faturar_frota) ? ', faturado p/ ' + txt(registro.cliente) : '') +
      (cancelado ? ' (cancelado, tanque estornado)' : ', tanque agora com ' + tanque.nivel_atual_litros + ' litro(s)') +
      (txt(registro.venda_pdv_id) ? ', vinculado ao PDV ' + txt(registro.venda_pdv_id) : '') + '.';
    return null;
  }
  if (colecao === 'servicos_posto') {
    if (!dataValida(registro.data)) return 'Informe a data do serviço (AAAA-MM-DD).';
    if (!txt(registro.servico) && !txt(registro.descricao)) {
      return 'Informe o serviço (ex.: troca de óleo e filtro, calibragem, lavagem).';
    }
    if (!txt(registro.servico)) registro.servico = txt(registro.descricao);
    const valor = num(registro.valor_total ?? registro.valor);
    if (valor === null) return 'Informe o valor do serviço — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor < 0) return 'Valor do serviço inválido.';
    registro.valor_total = String(arred(valor));
    let e = clienteExiste(false); if (e) return e;
    if (sim(registro.faturar_frota) && !txt(registro.cliente_id)) {
      return 'Serviço faturado exige o cliente/frota. Informe o ID do cliente.';
    }
    const km = num(registro.km_atual);
    const proxKm = num(registro.proxima_troca_km);
    if (km !== null && (!Number.isFinite(km) || km < 0)) return 'KM atual inválido.';
    if (proxKm !== null && (!Number.isFinite(proxKm) || proxKm < 0)) return 'KM da próxima troca inválido.';
    if (km !== null && proxKm !== null && proxKm <= km) return 'KM da próxima troca precisa ser maior que o KM atual.';
    e = pdvConfere(); if (e) return e;
    e = comissao(); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Concluído';
    registro.resultado = 'Serviço ' + txt(registro.servico) +
      (txt(registro.placa) ? ' no veículo ' + txt(registro.placa) : '') +
      ': R$ ' + valor.toFixed(2) +
      (proxKm !== null ? ', próxima troca aos ' + proxKm + ' km' : '') +
      (dataValida(registro.proxima_troca_data) ? ', próxima em ' + txt(registro.proxima_troca_data) : '') + '.';
    return null;
  }
  if (colecao === 'produtos_conveniencia_posto') {
    if (!txt(registro.nome)) return 'Informe o nome do produto da conveniência.';
    const e = dup('sku', 'SKU/código do produto') || dup('codigo', 'Código do produto');
    if (e) return e;
    const preco = num(registro.preco_venda ?? registro.preco);
    if (preco === null) return 'Informe o preço de venda cadastrado do produto — nenhum preço é inventado.';
    if (!Number.isFinite(preco) || preco < 0) return 'Preço de venda do produto inválido.';
    registro.preco_venda = String(arred(preco));
    const estoque = num(registro.estoque_atual);
    if (estoque !== null && (!Number.isFinite(estoque) || estoque < 0)) return 'Estoque atual do produto inválido (nunca negativo).';
    if (estoque === null && existente) registro.estoque_atual = existente.estoque_atual || '0';
    if (estoque === null && !existente) registro.estoque_atual = '0';
    const minimo = num(registro.estoque_minimo);
    if (minimo !== null && (!Number.isFinite(minimo) || minimo < 0)) return 'Estoque mínimo do produto inválido.';
    const erroCusto = naoNegativo('custo', 'Custo do produto'); if (erroCusto) return erroCusto;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Produto da conveniência ' + txt(registro.nome) + ': R$ ' + preco.toFixed(2) +
      ', estoque ' + txt(registro.estoque_atual) +
      (dataValida(registro.validade) ? ', validade ' + txt(registro.validade) : '') + '.';
    return null;
  }
  if (colecao === 'vendas_posto') {
    if (!dataValida(registro.data)) return 'Informe a data da venda (AAAA-MM-DD).';
    let e = clienteExiste(false); if (e) return e;
    const cancelado = ['cancelado', 'cancelada'].includes(norm(registro.status));
    if (txt(registro.produto_id)) {
      const produto = porId('produtos_conveniencia_posto', registro.produto_id);
      if (!produto) return 'Produto da conveniência não encontrado. Confira o ID em Conveniência.';
      if (existente && String(existente.produto_id || '') !== txt(registro.produto_id)) {
        return 'Produto da venda não muda em edição (o estoque já baixou). Cancele e lance outra venda.';
      }
      const qtd = num(registro.quantidade);
      if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe a quantidade vendida (maior que zero).';
      const preco = num(produto.preco_venda);
      if (preco === null) return 'Produto sem preço cadastrado na conveniência. Cadastre o preço antes de vender.';
      registro.produto = produto.nome || '';
      registro.preco_unitario = String(preco);
      const qtdAntiga = existente && !['cancelado', 'cancelada'].includes(norm(existente.status))
        ? (num(existente.quantidade) || 0) : 0;
      const delta = arred3((cancelado ? 0 : qtd) - qtdAntiga);
      const estoque = num(produto.estoque_atual) || 0;
      if (delta > estoque) {
        return 'Estoque insuficiente na conveniência: ' + estoque + ' unidade(s) de ' +
          (produto.nome || '') + ' para baixar ' + delta + '. Confira o estoque antes de gravar.';
      }
      produto.estoque_atual = String(arred3(estoque - delta));
      registro.estoque_apos = produto.estoque_atual;
      if (!txt(registro.descricao)) registro.descricao = produto.nome || '';
      const desconto = num(registro.desconto) || 0;
      if (!Number.isFinite(desconto) || desconto < 0 || desconto > qtd * preco) return 'Desconto da venda inválido.';
      registro.valor_total = String(arred(qtd * preco - desconto));
    } else {
      if (!txt(registro.descricao)) return 'Informe o produto da conveniência ou a descrição da venda.';
      const valor = num(registro.valor_total);
      if (valor === null) return 'Informe o valor da venda — nenhum preço é inventado.';
      if (!Number.isFinite(valor) || valor < 0) return 'Valor da venda inválido.';
      registro.valor_total = String(arred(valor));
    }
    if (sim(registro.faturar_frota) && !txt(registro.cliente_id)) {
      return 'Venda faturada exige o cliente/frota. Informe o ID do cliente.';
    }
    e = pdvConfere(); if (e) return e;
    e = comissao(); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Paga';
    registro.resultado = 'Venda de R$ ' + num(registro.valor_total).toFixed(2) +
      (txt(registro.descricao) ? ' (' + txt(registro.descricao) + ')' : '') +
      (txt(registro.venda_pdv_id)
        ? ' vinculada à venda do PDV ' + txt(registro.venda_pdv_id) + ' (caixa é o existente, sem duplicar)'
        : ' sem vínculo com o PDV — finalize no PDV/caixa existente e informe o nº aqui') +
      (cancelado ? ' (cancelada, estoque estornado)' : '') + '.';
    return null;
  }
  if (colecao === 'convenios_posto') {
    if (!txt(registro.nome)) return 'Informe o nome da empresa conveniada.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do convênio precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do convênio') || dup('nome', 'Convênio');
    if (e) return e;
    const desconto = num(registro.desconto_percentual);
    if (desconto !== null && (!Number.isFinite(desconto) || desconto < 0 || desconto > 100)) {
      return 'Desconto do convênio entre 0 e 100% (só o cadastrado).';
    }
    const limite = num(registro.limite_mensal);
    if (limite !== null && (!Number.isFinite(limite) || limite < 0)) return 'Limite mensal do convênio inválido.';
    if (dataValida(registro.vigencia_inicio) && dataValida(registro.vigencia_fim) &&
        txt(registro.vigencia_fim) < txt(registro.vigencia_inicio)) {
      return 'Vigência final do convênio precisa ser depois da inicial.';
    }
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Convênio ' + txt(registro.nome) +
      (desconto !== null ? ': desconto cadastrado de ' + desconto + '%' : ': sem desconto cadastrado') +
      (limite ? ', limite mensal R$ ' + limite.toFixed(2) : '') +
      (dataValida(registro.vigencia_fim) ? ', vigência até ' + txt(registro.vigencia_fim) : '') + '.';
    return null;
  }
  if (colecao === 'afericoes_posto') {
    if (!dataValida(registro.data)) return 'Informe a data da aferição (AAAA-MM-DD).';
    if (!txt(registro.bomba_id) && !txt(registro.bico_id)) return 'Informe o ID da bomba ou do bico aferido.';
    let bomba = null;
    if (txt(registro.bico_id)) {
      const bico = porId('bicos_posto', registro.bico_id);
      if (!bico) return 'Bico não encontrado neste posto. Confira o ID em Bicos.';
      registro.bico = bico.numero || bico.codigo || '';
      if (!txt(registro.bomba_id)) registro.bomba_id = String(bico.bomba_id || '');
    }
    if (txt(registro.bomba_id)) {
      bomba = porId('bombas_posto', registro.bomba_id);
      if (!bomba) return 'Bomba não encontrada neste posto. Confira o ID em Bombas.';
      registro.bomba = bomba.codigo || bomba.nome || '';
      registro.combustivel = bomba.combustivel || '';
    }
    const padrao = num(registro.volume_padrao_litros);
    const indicado = num(registro.volume_indicado_litros);
    if (padrao === null || !Number.isFinite(padrao) || padrao <= 0) {
      return 'Informe o volume padrão do calibrador em litros (ex.: 20).';
    }
    if (indicado === null || !Number.isFinite(indicado) || indicado <= 0) {
      return 'Informe o volume indicado pela bomba no calibrador em litros.';
    }
    const erroLitros = arred3(indicado - padrao);
    const erroPct = arred((indicado - padrao) / padrao * 100 * 100) / 100;
    registro.erro_litros = String(erroLitros);
    registro.erro_percentual = String(erroPct);
    const tolerancia = num(registro.tolerancia_percentual);
    if (tolerancia !== null && (!Number.isFinite(tolerancia) || tolerancia < 0)) return 'Tolerância da aferição inválida.';
    registro.resultado_afericao = tolerancia === null
      ? 'Erro calculado; tolerância não informada — confira o critério aplicável antes de concluir'
      : (Math.abs(erroPct) <= tolerancia ? 'Dentro da tolerância informada' : 'Fora da tolerância informada — ajustar/interditar o bico');
    if (dataValida(registro.proxima_afericao) && txt(registro.proxima_afericao) <= txt(registro.data)) {
      return 'Próxima aferição precisa ser depois da data desta aferição.';
    }
    registro.resultado = 'Aferição da bomba ' + txt(registro.bomba) +
      (txt(registro.bico) ? '/bico ' + txt(registro.bico) : '') + ' em ' + txt(registro.data) +
      ': padrão ' + padrao + ' L, indicado ' + indicado + ' L, erro ' + erroLitros +
      ' L (' + erroPct + '%). ' + registro.resultado_afericao + '.';
    return null;
  }
  if (colecao === 'perdas_posto') {
    if (!dataValida(registro.data)) return 'Informe a data da perda (AAAA-MM-DD).';
    if (!txt(registro.tanque_id)) return 'Informe o ID do tanque da perda.';
    const tanque = porId('tanques_posto', registro.tanque_id);
    if (!tanque) return 'Tanque não encontrado neste posto. Confira o ID em Tanques.';
    if (existente && String(existente.tanque_id) !== txt(registro.tanque_id)) {
      return 'Tanque da perda não muda em edição (o nível já baixou). Cancele e lance outra perda.';
    }
    registro.tanque = tanque.nome || tanque.codigo || '';
    registro.combustivel = tanque.combustivel || '';
    const litros = num(registro.litros_perda ?? registro.litros);
    if (litros === null || !Number.isFinite(litros) || litros <= 0) return 'Informe os litros da perda/evaporação (maior que zero).';
    registro.litros_perda = String(litros);
    if (!txt(registro.motivo)) return 'Informe o motivo declarado da perda (evaporação, vazamento, aferição, derramamento...).';
    const cancelado = ['cancelado', 'cancelada'].includes(norm(registro.status));
    const litrosAntigos = existente && !['cancelado', 'cancelada'].includes(norm(existente.status))
      ? (num(existente.litros_perda ?? existente.litros) || 0) : 0;
    const e = movimentarTanque(tanque, cancelado ? 0 : litros, litrosAntigos);
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Declarada';
    registro.resultado = 'Perda declarada de ' + litros + ' litro(s) de ' + registro.combustivel +
      ' no tanque ' + txt(registro.tanque) + ' (' + txt(registro.motivo) + ')' +
      (cancelado ? ' cancelada, nível estornado' : ', tanque agora com ' + tanque.nivel_atual_litros + ' litro(s)') + '.';
    return null;
  }
  if (colecao === 'medicoes_posto') {
    if (!dataValida(registro.data)) return 'Informe a data da medição do tanque (AAAA-MM-DD).';
    if (!txt(registro.tanque_id)) return 'Informe o ID do tanque medido.';
    const tanque = porId('tanques_posto', registro.tanque_id);
    if (!tanque) return 'Tanque não encontrado neste posto. Confira o ID em Tanques.';
    if (existente && String(existente.tanque_id) !== txt(registro.tanque_id)) {
      return 'Tanque da medição não muda em edição. Lance uma nova medição.';
    }
    registro.tanque = tanque.nome || tanque.codigo || '';
    registro.combustivel = tanque.combustivel || '';
    const medido = num(registro.nivel_medido_litros);
    const capacidade = num(tanque.capacidade_litros) || 0;
    if (medido === null || !Number.isFinite(medido) || medido < 0 || medido > capacidade) {
      return 'Nível medido precisa ficar entre 0 e a capacidade do tanque (' + capacidade + ' litros).';
    }
    if (!existente) {
      const sistema = num(tanque.nivel_atual_litros) || 0;
      registro.nivel_sistema_litros = String(sistema);
      registro.diferenca_litros = String(arred3(medido - sistema));
      tanque.nivel_atual_litros = String(arred3(medido));
    } else {
      const medidoAntigo = num(existente.nivel_medido_litros) || 0;
      const sistema = num(existente.nivel_sistema_litros) || 0;
      registro.nivel_sistema_litros = String(sistema);
      registro.diferenca_litros = String(arred3(medido - sistema));
      const nivelAtual = num(tanque.nivel_atual_litros) || 0;
      const novoNivel = arred3(nivelAtual + (medido - medidoAntigo));
      if (novoNivel < 0 || novoNivel > capacidade) {
        return 'Correção da medição levaria o tanque para fora da capacidade. Lance uma nova medição.';
      }
      tanque.nivel_atual_litros = String(novoNivel);
    }
    registro.resultado = 'Medição do tanque ' + txt(registro.tanque) + ' (' + registro.combustivel +
      ') em ' + txt(registro.data) + ': medido ' + medido + ' litro(s), sistema tinha ' +
      registro.nivel_sistema_litros + ', diferença ' + registro.diferenca_litros +
      ' litro(s) declarada; nível do tanque ajustado para ' + tanque.nivel_atual_litros + '.';
    return null;
  }
  if (colecao === 'turnos_posto') {
    if (!dataValida(registro.data)) return 'Informe a data do turno (AAAA-MM-DD).';
    if (!txt(registro.frentista) && !txt(registro.responsavel)) return 'Informe o frentista do turno.';
    if (!txt(registro.frentista)) registro.frentista = txt(registro.responsavel);
    if (!txt(registro.turno)) return 'Informe o turno (ex.: manhã, tarde, noite).';
    if (!txt(registro.bomba_id)) return 'Informe o ID da bomba do fechamento de turno.';
    const bomba = porId('bombas_posto', registro.bomba_id);
    if (!bomba) return 'Bomba não encontrada neste posto. Confira o ID em Bombas.';
    registro.bomba = bomba.codigo || bomba.nome || '';
    registro.combustivel = bomba.combustivel || '';
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      norm(r.frentista) === norm(registro.frentista) && txt(r.data) === txt(registro.data) &&
      norm(r.turno) === norm(registro.turno) && String(r.bomba_id) === txt(registro.bomba_id));
    if (duplicado) return 'Já existe turno deste frentista nesta data/turno/bomba. Edite o fechamento existente.';
    const inicial = num(registro.encerrante_inicial);
    if (inicial === null || !Number.isFinite(inicial) || inicial < 0) return 'Informe o encerrante inicial da bomba no turno.';
    const final = num(registro.encerrante_final);
    if (final !== null && (!Number.isFinite(final) || final < inicial)) {
      return 'Encerrante final precisa ser maior ou igual ao inicial.';
    }
    const status = statusNorm(registro.status, STATUS_GERAL, final !== null ? 'Fechado' : 'Aberto');
    registro.status = status === 'Fechado' || status === 'Aberto' ? status : (final !== null ? 'Fechado' : 'Aberto');
    if (registro.status === 'Fechado' && final === null) return 'Fechar o turno exige o encerrante final da bomba.';
    const vendidos = (dados.abastecimentos_posto || []).filter(r =>
      norm(r.frentista) === norm(registro.frentista) &&
      String(r.bomba_id) === txt(registro.bomba_id) &&
      txt(r.data) === txt(registro.data) &&
      !['cancelado', 'cancelada'].includes(norm(r.status)));
    const litrosVendidos = arred3(vendidos.reduce((s, r) => s + (num(r.litros) || 0), 0));
    const valorVendido = arred(vendidos.reduce((s, r) => s + (num(r.valor_total) || 0), 0));
    registro.litros_vendidos = String(litrosVendidos);
    registro.valor_vendido = String(valorVendido);
    registro.abastecimentos_qtd = String(vendidos.length);
    if (final !== null) {
      registro.litros_encerrante = String(arred3(final - inicial));
      registro.diferenca_litros = String(arred3((final - inicial) - litrosVendidos));
    }
    registro.resultado = 'Turno de ' + txt(registro.frentista) + ' (' + txt(registro.turno) + ', ' +
      txt(registro.data) + ') na bomba ' + txt(registro.bomba) + ': ' + vendidos.length +
      ' abastecimento(s), ' + litrosVendidos + ' litro(s) vendidos, R$ ' + valorVendido.toFixed(2) +
      (final !== null
        ? '; encerrante ' + inicial + ' → ' + final + ' = ' + registro.litros_encerrante +
          ' litro(s), diferença ' + registro.diferenca_litros + ' litro(s) (' + registro.status + ')'
        : '; turno aberto, aguardando encerrante final') + '.';
    return null;
  }
  if (colecao === 'faturamentos_posto') {
    let e = clienteExiste(true); if (e) return e;
    if (!/^\d{4}-\d{2}$/.test(txt(registro.competencia))) return 'Informe a competência do faturamento em AAAA-MM.';
    if (!dataValida(registro.vencimento)) return 'Informe o vencimento da fatura (AAAA-MM-DD).';
    const status = statusNorm(registro.status, STATUS_FATURA, 'Aberta');
    if (txt(registro.status) && !STATUS_FATURA[norm(registro.status)]) {
      return 'Status da fatura inválido: Aberta, Paga, Atrasada ou Cancelada.';
    }
    registro.status = status;
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      String(r.cliente_id) === txt(registro.cliente_id) &&
      txt(r.competencia) === txt(registro.competencia) &&
      statusNorm(r.status, STATUS_FATURA) !== 'Cancelada');
    if (duplicado && status !== 'Cancelada') {
      return 'Já existe fatura deste cliente/frota na competência ' + txt(registro.competencia) +
        '. Edite a fatura existente em vez de duplicar.';
    }
    const comp = txt(registro.competencia);
    const doCliente = r => String(r.cliente_id || '') === txt(registro.cliente_id) &&
      sim(r.faturar_frota) && !['cancelado', 'cancelada'].includes(norm(r.status)) &&
      txt(r.data).slice(0, 7) === comp;
    const abastecimentos = (dados.abastecimentos_posto || []).filter(doCliente);
    const servicos = (dados.servicos_posto || []).filter(doCliente);
    const vendas = (dados.vendas_posto || []).filter(doCliente);
    const soma = arred([...abastecimentos, ...servicos, ...vendas]
      .reduce((s, r) => s + (num(r.valor_total) || 0), 0));
    const litros = arred3(abastecimentos.reduce((s, r) => s + (num(r.litros) || 0), 0));
    if (!(soma > 0) && status !== 'Cancelada') {
      return 'Nada faturado deste cliente/frota na competência ' + comp +
        ' (nenhum abastecimento/serviço/venda marcado faturar). Nenhum valor é inventado.';
    }
    const desconto = num(registro.desconto) || 0;
    if (!Number.isFinite(desconto) || desconto < 0 || desconto > soma) return 'Desconto da fatura inválido.';
    registro.valor_bruto = String(soma);
    registro.desconto = String(arred(desconto));
    registro.valor_total = String(arred(soma - desconto));
    registro.litros_faturados = String(litros);
    registro.itens_qtd = String(abastecimentos.length + servicos.length + vendas.length);
    const cliente = porId('clientes_posto', registro.cliente_id);
    const limite = num(cliente && cliente.limite_credito) || 0;
    if (limite > 0 && num(registro.valor_total) > limite && status !== 'Cancelada') {
      return 'Fatura de R$ ' + num(registro.valor_total).toFixed(2) +
        ' acima do limite cadastrado do cliente/frota (R$ ' + limite.toFixed(2) + '). Confira o limite antes de faturar.';
    }
    e = pdvConfere(); if (e) return e;
    registro.resultado = 'Fatura mensal de ' + txt(registro.cliente) + ' (' + comp + '): ' +
      registro.itens_qtd + ' item(ns) faturado(s), ' + litros + ' litro(s), R$ ' +
      soma.toFixed(2) + (desconto ? ' − desconto R$ ' + arred(desconto).toFixed(2) : '') +
      ', total R$ ' + num(registro.valor_total).toFixed(2) + ', vence em ' +
      txt(registro.vencimento) + ' (' + status + ').';
    return null;
  }
  if (colecao === 'fidelidade_posto') {
    const e = clienteExiste(true); if (e) return e;
    const pontos = num(registro.pontos);
    if (pontos === null || !Number.isFinite(pontos) || pontos < 0) return 'Informe os pontos de fidelidade (não negativos).';
    const resgatados = num(registro.pontos_resgatados) || 0;
    if (!Number.isFinite(resgatados) || resgatados < 0 || resgatados > pontos) {
      return 'Pontos resgatados acima do saldo de fidelidade. Confira.';
    }
    registro.saldo_pontos = String(arred(pontos - resgatados));
    registro.resultado = 'Fidelidade de ' + (txt(registro.cliente) || 'cliente') + ': saldo de ' +
      registro.saldo_pontos + ' ponto(s)' +
      (dataValida(registro.vencimento) ? ', vence em ' + txt(registro.vencimento) : '') + '.';
    return null;
  }
  if (colecao === 'comissoes_posto') {
    if (!txt(registro.responsavel) && !txt(registro.frentista)) return 'Informe o frentista/responsável da comissão.';
    if (!txt(registro.responsavel)) registro.responsavel = txt(registro.frentista);
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão entre 0 e 100% (só a informada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const comp = txt(registro.periodo);
      const abastecimentos = (dados.abastecimentos_posto || []).filter(r =>
        norm(r.frentista) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp &&
        !['cancelado', 'cancelada'].includes(norm(r.status)));
      const servicos = (dados.servicos_posto || []).filter(r =>
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp &&
        !['cancelado', 'cancelada'].includes(norm(r.status)));
      const vendas = (dados.vendas_posto || []).filter(r =>
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp &&
        !['cancelado', 'cancelada'].includes(norm(r.status)));
      realizado = abastecimentos.reduce((s, r) => s + (num(r.valor_total) || 0), 0) +
        servicos.reduce((s, r) => s + (num(r.valor_total) || 0), 0) +
        vendas.reduce((s, r) => s + (num(r.valor_total) || 0), 0);
      fonte = 'somado dos abastecimentos, serviços e vendas do responsável no período';
      registro.realizado = String(arred(realizado));
      registro.litros_periodo = String(arred3(abastecimentos.reduce((s, r) => s + (num(r.litros) || 0), 0)));
    }
    if (!Number.isFinite(realizado) || realizado < 0) return 'Valor realizado inválido.';
    if (pct !== null) registro.valor_comissao = String(arred(realizado * pct / 100));
    else if (num(registro.valor_comissao) === null) {
      return 'Informe o percentual de comissão ou o valor da comissão — nenhum percentual é inventado.';
    }
    if (!txt(registro.status)) registro.status = 'Aberta';
    registro.resultado = 'Comissão de ' + txt(registro.responsavel) + ' em ' + txt(registro.periodo) +
      ': base R$ ' + arred(realizado).toFixed(2) + ' (' + fonte + '), comissão R$ ' +
      num(registro.valor_comissao).toFixed(2) + '.';
    return null;
  }
  if (colecao === 'leads_posto') {
    if (!txt(registro.nome)) return 'Informe o nome de quem solicitou contato do posto.';
    if (!txt(registro.telefone) && !txt(registro.email)) return 'Informe telefone ou e-mail de contato da solicitação.';
    if (!sim(registro.consentimento_lgpd)) {
      return 'Solicitação do site só é registrada com consentimento LGPD do solicitante.';
    }
    if (!txt(registro.status)) registro.status = 'Novo';
    registro.resultado = 'Solicitação de ' + txt(registro.nome) + ' registrada como lead' +
      (txt(registro.interesse) ? ' (' + txt(registro.interesse) + ')' : '') +
      ' — preço, limite de frota e disponibilidade são confirmados pela equipe, nada é prometido pelo site.';
    return null;
  }
  return 'Módulo inválido.';
}

function avisosPosto(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  for (const t of dados.tanques_posto || []) {
    const nivel = num(t.nivel_atual_litros) || 0;
    const minimo = num(t.nivel_minimo_litros);
    if (minimo !== null && nivel <= minimo) {
      avisos.push({ colecao: 'tanques_posto', id: t.id, campo: 'nivel_atual_litros',
        rotulo: 'Tanque baixo', data: hoje, situacao: nivel <= 0 ? 'vencido' : 'vencendo',
        mensagem: 'Tanque ' + (t.nome || t.codigo || '') + ' (' + (t.combustivel || '') +
          ') com ' + nivel + ' litro(s), no nível mínimo de alerta (' + minimo + ') ou abaixo — programar compra/medição.' });
    }
  }
  for (const a of dados.afericoes_posto || []) {
    if (!dataValida(a.proxima_afericao)) continue;
    const dias = diasEntre(hoje, txt(a.proxima_afericao));
    if (dias <= 30) avisos.push({ colecao: 'afericoes_posto', id: a.id, campo: 'proxima_afericao',
      rotulo: dias < 0 ? 'Aferição vencida' : 'Aferição vencendo', data: a.proxima_afericao,
      situacao: dias < 0 ? 'vencido' : 'vencendo',
      mensagem: 'Aferição da bomba ' + (a.bomba || '') + (a.bico ? '/bico ' + a.bico : '') +
        ' com próxima aferição em ' + a.proxima_afericao + ' (' + dias + ' dia(s)).' });
  }
  for (const f of dados.faturamentos_posto || []) {
    const status = statusNorm(f.status, STATUS_FATURA);
    if (!['Aberta', 'Atrasada'].includes(status) || !dataValida(f.vencimento)) continue;
    const dias = diasEntre(hoje, txt(f.vencimento));
    if (dias < 0) avisos.push({ colecao: 'faturamentos_posto', id: f.id, campo: 'vencimento',
      rotulo: 'Faturamento vencido', data: f.vencimento, situacao: 'vencido',
      mensagem: 'Fatura de ' + (f.cliente || 'cliente') + ' (' + (f.competencia || '') +
        ') vencida em ' + f.vencimento + ' (R$ ' + (num(f.valor_total) || 0).toFixed(2) + ').' });
    else if (dias <= 7) avisos.push({ colecao: 'faturamentos_posto', id: f.id, campo: 'vencimento',
      rotulo: 'Faturamento vencendo', data: f.vencimento, situacao: 'vencendo',
      mensagem: 'Fatura de ' + (f.cliente || 'cliente') + ' vence em ' + f.vencimento +
        ' (' + dias + ' dia(s), R$ ' + (num(f.valor_total) || 0).toFixed(2) + ').' });
  }
  for (const p of dados.produtos_conveniencia_posto || []) {
    const estoque = num(p.estoque_atual) || 0;
    const minimo = num(p.estoque_minimo);
    if (minimo !== null && estoque <= minimo) {
      avisos.push({ colecao: 'produtos_conveniencia_posto', id: p.id, campo: 'estoque_atual',
        rotulo: 'Estoque baixo na conveniência', data: hoje, situacao: 'vencendo',
        mensagem: 'Produto ' + (p.nome || '') + ' com estoque ' + estoque +
          ' (mínimo ' + minimo + ') na conveniência.' });
    }
    if (dataValida(p.validade)) {
      const dias = diasEntre(hoje, txt(p.validade));
      if (dias <= 30) avisos.push({ colecao: 'produtos_conveniencia_posto', id: p.id, campo: 'validade',
        rotulo: dias < 0 ? 'Produto vencido na conveniência' : 'Validade vencendo na conveniência',
        data: p.validade, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Produto ' + (p.nome || '') + ' com validade em ' + p.validade + ' (' + dias + ' dia(s)).' });
    }
  }
  for (const t of dados.turnos_posto || []) {
    if (norm(t.status) === 'fechado' && num(t.diferenca_litros) !== null &&
        Math.abs(num(t.diferenca_litros)) > 0.05) {
      avisos.push({ colecao: 'turnos_posto', id: t.id, campo: 'diferenca_litros',
        rotulo: 'Diferença no fechamento do turno', data: t.data || hoje, situacao: 'vencendo',
        mensagem: 'Turno de ' + (t.frentista || '') + ' na bomba ' + (t.bomba || '') +
          ' fechou com diferença de ' + t.diferenca_litros +
          ' litro(s) entre encerrante e litros vendidos — conferir.' });
    }
  }
  for (const l of dados.leads_posto || []) {
    if (norm(l.status) === 'novo') avisos.push({ colecao: 'leads_posto', id: l.id, campo: 'status',
      rotulo: 'Solicitação do site', data: hoje, situacao: 'hoje',
      mensagem: 'Lead do site aguardando retorno: ' + (l.nome || '') +
        (l.interesse ? ' (' + l.interesse + ')' : '') + '.' });
  }
  return avisos;
}

function resumoPosto(dados, hojeISO) {
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  const mes = hoje.slice(0, 7);
  const abastecimentos = (dados.abastecimentos_posto || [])
    .filter(r => !['cancelado', 'cancelada'].includes(norm(r.status)));
  const hojeAbast = abastecimentos.filter(r => txt(r.data) === hoje);
  const mesAbast = abastecimentos.filter(r => txt(r.data).slice(0, 7) === mes);
  const vendasMes = (dados.vendas_posto || []).filter(v => txt(v.data).slice(0, 7) === mes &&
    !['cancelado', 'cancelada'].includes(norm(v.status)));
  const servicosMes = (dados.servicos_posto || []).filter(v => txt(v.data).slice(0, 7) === mes &&
    !['cancelado', 'cancelada'].includes(norm(v.status)));
  const faturas = dados.faturamentos_posto || [];
  const abertas = faturas.filter(f => ['Aberta', 'Atrasada'].includes(statusNorm(f.status, STATUS_FATURA)));
  const vencidas = abertas.filter(f => dataValida(f.vencimento) && txt(f.vencimento) < hoje);
  return {
    data: hoje,
    abastecimentos_hoje_qtd: hojeAbast.length,
    litros_hoje: arred3(hojeAbast.reduce((t, r) => t + (num(r.litros) || 0), 0)),
    valor_abastecimentos_hoje: arred(hojeAbast.reduce((t, r) => t + (num(r.valor_total) || 0), 0)),
    litros_mes: arred3(mesAbast.reduce((t, r) => t + (num(r.litros) || 0), 0)),
    receita_mes: arred(mesAbast.reduce((t, r) => t + (num(r.valor_total) || 0), 0) +
      vendasMes.reduce((t, r) => t + (num(r.valor_total) || 0), 0) +
      servicosMes.reduce((t, r) => t + (num(r.valor_total) || 0), 0)),
    tanques_nivel_total_litros: arred3((dados.tanques_posto || [])
      .reduce((t, r) => t + (num(r.nivel_atual_litros) || 0), 0)),
    faturamentos_abertos: abertas.length,
    faturamentos_vencidos: vencidas.length,
    valor_vencido: arred(vencidas.reduce((t, r) => t + (num(r.valor_total) || 0), 0)),
    leads_novos: (dados.leads_posto || []).filter(l => norm(l.status) === 'novo').length,
    fonte: 'registros reais do posto; receita do mes = abastecimentos + servicos + vendas da conveniencia do mes (sem duplicar PDV)'
  };
}
function paginarPosto(lista, query) {
  const q = query || {};
  let itens = lista.slice();
  const de = txt(q.de), ate = txt(q.ate);
  if (de || ate) itens = itens.filter(r => {
    const d = txt(r.data || r.vencimento || r.vigencia_inicio || r.criado_em).slice(0, 10);
    return (!de || d >= de) && (!ate || d <= ate);
  });
  const total = itens.length;
  const porPagina = Math.min(200, Math.max(1, parseInt(q.por_pagina || q.limite || '50', 10) || 50));
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const pagina = Math.min(paginas, Math.max(1, parseInt(q.pagina || '1', 10) || 1));
  return { itens: itens.slice((pagina - 1) * porPagina, pagina * porPagina),
    paginacao: { total, pagina, por_pagina: porPagina, paginas } };
}

function registrarPosto(app, contexto) {
  function empresaDoPosto(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Posto de combustível. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
      return null;
    }
    return empresaId;
  }
  function lerDados(empresaId) {
    const dados = contexto.lerSegmentoNovo(SEGMENTO, empresaId);
    for (const c of COLECOES) if (!Array.isArray(dados[c])) dados[c] = [];
    return dados;
  }
  function vendasDoPdv(empresaId) {
    try {
      const db = contexto.obterDB() || {};
      const lista = typeof contexto.daEmpresa === 'function'
        ? contexto.daEmpresa(empresaId, db.vendas || []) : (db.vendas || []);
      const ids = [];
      for (const v of lista) { if (v.id != null) ids.push(String(v.id)); if (v.numero != null) ids.push(String(v.numero)); }
      return ids;
    } catch (e) { return []; }
  }
  function responder(req, res, dados) {
    const saida = filtrarDadosPosto(req, dados);
    res.json({ sucesso: true, segmento: SEGMENTO, dados: saida,
      avisos: avisosPosto(saida), resumo: resumoPosto(saida) });
  }

  app.get('/api/v2/posto', (req, res) => {
    try {
      const empresaId = empresaDoPosto(req, res);
      if (!empresaId) return;
      if (!podeColecaoPosto(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para o Posto de combustível.' });
      }
      const dados = lerDados(empresaId);
      const q = req.query || {};
      if (txt(q.resumo) === '1') {
        const saida = filtrarDadosPosto(req, dados);
        return res.json({ sucesso: true, segmento: SEGMENTO, resumo: resumoPosto(saida),
          avisos: avisosPosto(saida) });
      }
      if (txt(q.colecao) && COLECOES.includes(txt(q.colecao))) {
        const saida = filtrarDadosPosto(req, dados);
        const pagina = paginarPosto(saida[txt(q.colecao)] || [], q);
        return res.json({ sucesso: true, segmento: SEGMENTO, colecao: txt(q.colecao),
          itens: pagina.itens, paginacao: pagina.paginacao, resumo: resumoPosto(saida) });
      }
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar o Posto de combustível agora.' }); }
  });

  app.post('/api/v2/posto/salvar', (req, res) => {
    try {
      const empresaId = empresaDoPosto(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoPosto(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função do Posto.' });
      }
      const entrada = (b.registro && typeof b.registro === 'object' && !Array.isArray(b.registro)) ? b.registro : {};
      const registro = {};
      for (const [k, v] of Object.entries(entrada)) {
        if (k === 'senha_hash' || k === 'senha') continue;
        if (typeof v === 'string') registro[k] = v.trim().slice(0, 1000);
        else if (typeof v === 'number' || typeof v === 'boolean') registro[k] = String(v);
      }
      if (!Object.keys(registro).some(k => k !== 'id' && registro[k] !== '')) {
        return res.status(400).json({ sucesso: false, erro: 'Preencha pelo menos um campo do registro.' });
      }
      if (!registro.id) registro.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const dados = lerDados(empresaId);
      const idx = dados[colecao].findIndex(r => String(r.id) === String(registro.id));
      const base = idx >= 0 ? { ...dados[colecao][idx], ...registro } : registro;
      const erro = validarRegistroPosto(colecao, base, dados, { vendasExistentes: vendasDoPdv(empresaId) });
      if (erro) return res.status(400).json({ sucesso: false, erro });
      base.atualizado_em = contexto.agora();
      base.atualizado_por = (req.usuario && (req.usuario.nome || req.usuario.matricula)) || '';
      if (idx >= 0) dados[colecao][idx] = base;
      else { base.criado_em = contexto.agora(); dados[colecao].push(base); }
      integrarSalvar(contexto, empresaId, SEGMENTO, colecao, base, dados);
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar agora. Nada foi gravado.' }); }
  });

  app.post('/api/v2/posto/excluir', (req, res) => {
    try {
      const empresaId = empresaDoPosto(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoPosto(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função do Posto.' });
      }
      const dados = lerDados(empresaId);
      const erroRef = erroExcluirReferencial(contexto, empresaId, SEGMENTO, colecao, txt(b.id), dados);
      if (erroRef) return res.status(409).json({ sucesso: false, erro: erroRef });
      const antes = dados[colecao].length;
      dados[colecao] = dados[colecao].filter(r => String(r.id) !== txt(b.id));
      if (dados[colecao].length === antes) return res.status(404).json({ sucesso: false, erro: 'Registro não encontrado nesta empresa.' });
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível excluir agora.' }); }
  });

  // Solicitacao pelo site (frota/convenio/servico): lead so com LGPD, vai ao CRM.
  app.post('/api/v2/posto/solicitacao-site', (req, res) => {
    try {
      const empresaId = empresaDoPosto(req, res);
      if (!empresaId) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const registro = {
        id: 'lead-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        nome: txt(b.nome).slice(0, 160),
        telefone: txt(b.telefone).slice(0, 40),
        email: txt(b.email).slice(0, 160),
        interesse: txt(b.interesse).slice(0, 200),
        observacoes: txt(b.observacoes).slice(0, 500),
        consentimento_lgpd: sim(b.consentimento_lgpd) ? 'Sim' : 'Não',
        origem: 'site-posto',
        status: 'Novo'
      };
      const dados = lerDados(empresaId);
      const erro = validarRegistroPosto('leads_posto', registro, dados, {});
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const duplicado = dados.leads_posto.some(l => norm(l.status) === 'novo' &&
        ((registro.telefone && txt(l.telefone) === registro.telefone) ||
          (registro.email && txt(l.email).toLowerCase() === registro.email.toLowerCase())) &&
        norm(l.interesse) === norm(registro.interesse));
      if (!duplicado) {
        registro.criado_em = contexto.agora();
        integrarSalvar(contexto, empresaId, SEGMENTO, 'leads_posto', registro, dados);
        dados.leads_posto.push(registro);
        contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      }
      res.json({ sucesso: true, lead_registrado: true, ja_registrado: duplicado,
        mensagem: 'Solicitação registrada. A equipe confirma preço, limite de frota e disponibilidade pelo contato informado — nada está confirmado ainda.' });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível registrar a solicitação agora.' }); }
  });
}

module.exports = {
  registrarPosto, COLECOES, validarRegistroPosto,
  filtrarDadosPosto, podeColecaoPosto, avisosPosto, resumoPosto
};
