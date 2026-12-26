'use strict';

// Resort 5 estrelas (Leandro, 2026-12-26, apos Mecanica): unidades
// (quartos/suites/villas), tarifas por temporada/ocupacao so
// cadastradas, reservas com conflito de periodo/unidade, hospedes,
// check-in/check-out, governanca/limpeza, manutencao, consumo do
// hospede (restaurante/bar/spa/passeios/concierge), eventos,
// all-inclusive/pacotes, fidelidade, venda vinculada ao caixa/PDV
// existente (sem duplicar), comissao e avisos de check-in/check-out/
// manutencao. Site: area do hospede so com os dados dele e solicitacao
// de reserva como lead so com consentimento LGPD — disponibilidade e
// preco nunca sao inventados nem confirmados pelo site. Funcao nova:
// nasce no server-supabase2. Dados reais, nada forcado.

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'resort';
const crypto = require('crypto');
const COLECOES = [
  'unidades_resort', 'tarifas_resort', 'hospedes_resort', 'reservas_resort',
  'governanca_resort', 'manutencao_resort', 'consumos_resort', 'eventos_resort',
  'pacotes_resort', 'fidelidade_resort', 'vendas_resort', 'comissoes_resort',
  'leads_resort'
];

const ESCRITA = {
  'gerente-resort': null,
  'recepcao-resort': ['unidades_resort', 'tarifas_resort', 'hospedes_resort', 'reservas_resort',
    'consumos_resort', 'eventos_resort', 'pacotes_resort', 'fidelidade_resort', 'vendas_resort', 'leads_resort'],
  atendente: ['hospedes_resort', 'reservas_resort', 'consumos_resort', 'leads_resort'],
  governanta: ['governanca_resort', 'unidades_resort', 'manutencao_resort'],
  camareira: ['governanca_resort'],
  concierge: ['consumos_resort', 'eventos_resort', 'reservas_resort', 'hospedes_resort'],
  'caixa-resort': ['hospedes_resort', 'reservas_resort', 'consumos_resort', 'vendas_resort'],
  caixa: ['vendas_resort', 'consumos_resort'],
  financeiro: ['tarifas_resort', 'pacotes_resort', 'vendas_resort', 'comissoes_resort', 'fidelidade_resort'],
  'hospede-resort': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-resort', 'recepcao-resort', 'atendente', 'governanta',
  'camareira', 'concierge', 'caixa-resort', 'caixa', 'financeiro', 'vendedor', 'supervisor'];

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
function statusReservaNorm(v) {
  const s = norm(v);
  const mapa = { reservada: 'Reservada', reservado: 'Reservada', confirmada: 'Confirmada',
    confirmado: 'Confirmada', checkin: 'Check-in', hospedado: 'Check-in', checkout: 'Check-out',
    cancelada: 'Cancelada', cancelado: 'Cancelada', noshow: 'No-show' };
  return mapa[s] || '';
}
function reservaAtiva(status) {
  return ['Reservada', 'Confirmada', 'Check-in'].includes(statusReservaNorm(status));
}
function reservaConsumoAtiva(status) {
  return ['Confirmada', 'Check-in'].includes(statusReservaNorm(status));
}

function podeColecaoResort(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'hospede-resort';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Hospede (login pela matricula_acesso) so ve os dados dele; unidades,
// tarifas e pacotes sao catalogo com preco cadastrado; governanca,
// manutencao, comissoes e leads do site nao vao para a area do hospede.
function filtrarDadosResort(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'hospede-resort') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const hospedes = (dados.hospedes_resort || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(hospedes.map(r => String(r.id)));
  const meu = r => ids.has(String(r.hospede_id || '')) || (mat && txt(r.hospede_matricula).toLowerCase() === mat);
  for (const c of COLECOES) {
    if (c === 'hospedes_resort') saida[c] = hospedes.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (['unidades_resort', 'tarifas_resort', 'pacotes_resort'].includes(c)) {
      saida[c] = (dados[c] || []).map(r => { const x = { ...r }; delete x.custo; return x; });
    } else if (['reservas_resort', 'consumos_resort', 'eventos_resort', 'fidelidade_resort', 'vendas_resort'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => {
        const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x;
      });
    } else saida[c] = [];
  }
  return saida;
}

// extras: { vendasExistentes: [ids/numeros das vendas do PDV] }
function validarRegistroResort(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado neste resort. Edite o registro existente em vez de duplicar.' : null;
  };
  const existeId = (col, id) => (dados[col] || []).some(r => String(r.id) === txt(id));
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const hospedeExiste = (obrigatorio) => {
    if (!txt(registro.hospede_id)) return obrigatorio ? 'Informe o ID do hóspede (cadastre em Hóspedes).' : null;
    return existeId('hospedes_resort', registro.hospede_id) ? null : 'Hóspede não encontrado neste resort. Confira o ID em Hóspedes.';
  };
  const unidadeExiste = (obrigatorio) => {
    if (!txt(registro.unidade_id)) return obrigatorio ? 'Informe o ID da unidade (quarto/suíte/villa).' : null;
    const u = porId('unidades_resort', registro.unidade_id);
    if (!u) return 'Unidade não encontrada neste resort. Confira o ID em Unidades.';
    if (!txt(registro.unidade)) registro.unidade = u.nome || u.codigo || '';
    return null;
  };
  const reservaExiste = (obrigatorio) => {
    if (!txt(registro.reserva_id)) return obrigatorio ? 'Informe o ID da reserva.' : null;
    const r = porId('reservas_resort', registro.reserva_id);
    if (!r) return 'Reserva não encontrada neste resort. Confira o ID em Reservas.';
    if (txt(registro.hospede_id) && String(r.hospede_id || '') !== txt(registro.hospede_id)) {
      return 'Esta reserva pertence a outro hóspede. Confira antes de gravar.';
    }
    if (!txt(registro.hospede_id) && txt(r.hospede_id)) registro.hospede_id = String(r.hospede_id);
    if (!txt(registro.unidade_id) && txt(r.unidade_id)) registro.unidade_id = String(r.unidade_id);
    if (!txt(registro.unidade) && txt(r.unidade)) registro.unidade = r.unidade;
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
  for (const campo of ['data', 'vencimento', 'inicio', 'fim', 'nascimento', 'checkin', 'checkout',
    'previsao', 'validade_inicio', 'validade_fim']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };

  if (colecao === 'unidades_resort') {
    if (!txt(registro.nome) && !txt(registro.codigo)) return 'Informe o nome/código da unidade (ex.: Suíte 101, Villa Praia 3).';
    const e = dup('codigo', 'Código da unidade') || dup('nome', 'Unidade'); if (e) return e;
    const capacidade = inteiro(registro.capacidade);
    if (capacidade !== null && (!Number.isFinite(capacidade) || capacidade <= 0)) return 'Capacidade da unidade (hóspedes) precisa ser maior que zero.';
    registro.resultado = 'Unidade ' + (txt(registro.nome) || txt(registro.codigo)) +
      (txt(registro.tipo) ? ' (' + txt(registro.tipo) + ')' : '') +
      (capacidade !== null ? ' para até ' + capacidade + ' hóspede(s)' : '') + ' cadastrada.';
    return null;
  }
  if (colecao === 'tarifas_resort') {
    const e = unidadeExiste(false); if (e) return e;
    if (!txt(registro.unidade_id) && !txt(registro.tipo_unidade)) {
      return 'Informe a unidade ou o tipo de unidade da tarifa (ex.: Suíte vista mar).';
    }
    if (!txt(registro.temporada)) return 'Informe a temporada da tarifa (ex.: Alta temporada, Baixa, Réveillon).';
    const diaria = num(registro.diaria);
    if (diaria === null) return 'Informe o valor da diária cadastrada — nenhum preço é inventado.';
    if (!Number.isFinite(diaria) || diaria < 0) return 'Diária inválida (não pode ser negativa).';
    if (dataValida(registro.inicio) && dataValida(registro.fim) && txt(registro.fim) < txt(registro.inicio)) {
      return 'Fim do período da tarifa precisa ser depois do início.';
    }
    const ocupacao = inteiro(registro.ocupacao);
    if (ocupacao !== null && (!Number.isFinite(ocupacao) || ocupacao <= 0)) return 'Ocupação da tarifa (hóspedes incluídos) precisa ser maior que zero.';
    registro.resultado = 'Tarifa ' + txt(registro.temporada) + ' de R$ ' + diaria.toFixed(2) + '/diária' +
      (ocupacao !== null ? ' para até ' + ocupacao + ' hóspede(s)' : '') +
      (sim(registro.all_inclusive) ? ' (all-inclusive)' : '') + ' cadastrada.';
    return null;
  }
  if (colecao === 'hospedes_resort') {
    if (!txt(registro.nome)) return 'Informe o nome do hóspede.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do hóspede precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do hóspede') || dup('matricula_acesso', 'Matrícula de acesso do hóspede');
    if (e) return e;
    registro.resultado = 'Hóspede ' + txt(registro.nome) + ' cadastrado no resort.';
    return null;
  }
  if (colecao === 'reservas_resort') {
    let e = hospedeExiste(true); if (e) return e;
    e = unidadeExiste(true); if (e) return e;
    if (!dataValida(registro.checkin)) return 'Informe a data de check-in (AAAA-MM-DD).';
    if (!dataValida(registro.checkout)) return 'Informe a data de check-out (AAAA-MM-DD).';
    const noites = diasEntre(txt(registro.checkin), txt(registro.checkout));
    if (noites <= 0) return 'Check-out precisa ser depois do check-in (pelo menos 1 diária).';
    registro.noites = String(noites);
    const status = statusReservaNorm(registro.status || 'Reservada');
    if (!status) return 'Status da reserva inválido: Reservada, Confirmada, Check-in, Check-out, Cancelada ou No-show.';
    registro.status = status;
    const unidade = porId('unidades_resort', registro.unidade_id);
    const qtdHospedes = inteiro(registro.hospedes);
    if (qtdHospedes !== null && (!Number.isFinite(qtdHospedes) || qtdHospedes <= 0)) return 'Quantidade de hóspedes inválida.';
    const capacidade = unidade ? inteiro(unidade.capacidade) : null;
    if (qtdHospedes !== null && capacidade !== null && Number.isFinite(capacidade) && qtdHospedes > capacidade) {
      return 'A unidade ' + (txt(registro.unidade) || '') + ' comporta até ' + capacidade +
        ' hóspede(s) e a reserva tem ' + qtdHospedes + '. Escolha outra unidade ou confira a quantidade.';
    }
    if (reservaAtiva(status)) {
      const conflito = existentes.find(r => String(r.id) !== String(registro.id || '') &&
        String(r.unidade_id || '') === txt(registro.unidade_id) && reservaAtiva(r.status) &&
        dataValida(r.checkin) && dataValida(r.checkout) &&
        txt(registro.checkin) < txt(r.checkout) && txt(r.checkin) < txt(registro.checkout));
      if (conflito) {
        return 'Conflito de reserva: a unidade ' + (txt(registro.unidade) || '') + ' já está reservada de ' +
          txt(conflito.checkin) + ' a ' + txt(conflito.checkout) + '. Escolha outra unidade ou período.';
      }
    }
    // Valor: diaria informada, ou a diaria cadastrada na tarifa, ou o
    // pacote cadastrado. Total = noites x diaria - desconto informado.
    let diaria = num(registro.diaria);
    let fonte = 'diária informada';
    if (diaria !== null && (!Number.isFinite(diaria) || diaria < 0)) return 'Diária da reserva inválida.';
    if (txt(registro.tarifa_id)) {
      const tarifa = porId('tarifas_resort', registro.tarifa_id);
      if (!tarifa) return 'Tarifa não encontrada neste resort. Confira o ID em Tarifas.';
      if (diaria === null && num(tarifa.diaria) !== null) {
        diaria = num(tarifa.diaria); fonte = 'tarifa cadastrada (' + (tarifa.temporada || '') + ')';
      }
      if (sim(tarifa.all_inclusive)) registro.all_inclusive = 'Sim';
    }
    if (txt(registro.pacote_id)) {
      const pacote = porId('pacotes_resort', registro.pacote_id);
      if (!pacote) return 'Pacote não encontrado neste resort. Confira o ID em Pacotes/all-inclusive.';
      if (!txt(registro.pacote)) registro.pacote = pacote.nome || '';
    }
    const totalInformado = num(registro.valor_total);
    if (totalInformado !== null && (!Number.isFinite(totalInformado) || totalInformado < 0)) return 'Valor total da reserva inválido.';
    if (diaria === null && totalInformado === null) {
      return 'Informe a diária ou vincule uma tarifa cadastrada — nenhum preço é inventado.';
    }
    let desconto = num(registro.desconto);
    if (desconto !== null && (!Number.isFinite(desconto) || desconto < 0)) return 'Desconto da reserva inválido.';
    if (desconto === null) desconto = 0;
    if (diaria !== null) {
      const total = arred(noites * diaria - desconto);
      if (total < 0) return 'Desconto maior que noites × diária: o total não pode ficar negativo.';
      registro.diaria = String(arred(diaria));
      registro.desconto = String(arred(desconto));
      registro.valor_total = String(total);
      registro.valor_fonte = noites + ' diária(s) × ' + fonte + (desconto > 0 ? ' − desconto informado' : '');
    } else {
      registro.valor_total = String(arred(totalInformado));
      registro.valor_fonte = 'total informado';
    }
    e = comissao(); if (e) return e;
    e = pdvConfere(); if (e) return e;
    registro.resultado = 'Reserva da unidade ' + (txt(registro.unidade) || '-') + ' de ' + txt(registro.checkin) +
      ' a ' + txt(registro.checkout) + ' (' + noites + ' diária(s)), ' + status + ', total R$ ' +
      num(registro.valor_total).toFixed(2) + ' (' + registro.valor_fonte + ')' +
      (sim(registro.all_inclusive) ? '; all-inclusive' : '') + '.';
    return null;
  }
  if (colecao === 'governanca_resort') {
    const e = unidadeExiste(true); if (e) return e;
    if (!dataValida(registro.data)) return 'Informe a data da limpeza/governança (AAAA-MM-DD).';
    if (!txt(registro.tipo)) registro.tipo = 'Limpeza';
    if (!txt(registro.status)) registro.status = 'Pendente';
    registro.resultado = 'Governança: ' + txt(registro.tipo) + ' da unidade ' + (txt(registro.unidade) || '-') +
      ' em ' + txt(registro.data) + ' (' + txt(registro.status) + ')' +
      (txt(registro.responsavel) ? ', responsável ' + txt(registro.responsavel) : '') + '.';
    return null;
  }
  if (colecao === 'manutencao_resort') {
    const e = unidadeExiste(false); if (e) return e;
    if (!txt(registro.unidade_id) && !txt(registro.local)) return 'Informe a unidade ou o local da manutenção.';
    if (!txt(registro.descricao)) return 'Informe a descrição da manutenção (ex.: ar-condicionado não gela).';
    if (!txt(registro.status)) registro.status = 'Aberta';
    if (!txt(registro.prioridade)) registro.prioridade = 'Normal';
    registro.resultado = 'Manutenção ' + txt(registro.status) + ' (' + txt(registro.prioridade) + '): ' +
      txt(registro.descricao) + ' — ' + (txt(registro.unidade) || txt(registro.local)) + '.';
    return null;
  }
  if (colecao === 'consumos_resort') {
    let e = reservaExiste(true); if (e) return e;
    const reserva = porId('reservas_resort', registro.reserva_id);
    if (!reservaConsumoAtiva(reserva.status)) {
      return 'Consumo só em reserva ativa (Confirmada ou Check-in); esta reserva está ' +
        (statusReservaNorm(reserva.status) || reserva.status || 'sem status') + '. Confira a reserva antes de lançar.';
    }
    e = hospedeExiste(true); if (e) return e;
    if (!txt(registro.item)) return 'Informe o item consumido (ex.: Jantar restaurante, Massagem spa, Passeio de barco).';
    if (!txt(registro.categoria)) registro.categoria = 'Outro';
    const qtd = num(registro.quantidade);
    const quantidade = qtd === null ? 1 : qtd;
    if (!Number.isFinite(quantidade) || quantidade <= 0) return 'Quantidade do consumo inválida (maior que zero).';
    registro.quantidade = String(quantidade);
    let precoUnit = num(registro.preco_unitario);
    if (precoUnit !== null && (!Number.isFinite(precoUnit) || precoUnit < 0)) return 'Preço unitário do consumo inválido.';
    if (sim(registro.incluido_all_inclusive)) {
      registro.valor_total = '0';
      registro.resultado = 'Consumo incluído no all-inclusive: ' + quantidade + ' × ' + txt(registro.item) +
        ' (' + txt(registro.categoria) + ') sem cobrança extra.';
      return null;
    }
    if (precoUnit === null) {
      return 'Informe o preço unitário do consumo (cadastrado/informado) ou marque incluído no all-inclusive — nenhum preço é inventado.';
    }
    registro.preco_unitario = String(arred(precoUnit));
    registro.valor_total = String(arred(quantidade * precoUnit));
    registro.resultado = 'Consumo do hóspede: ' + quantidade + ' × ' + txt(registro.item) +
      ' (' + txt(registro.categoria) + ') = R$ ' + Number(registro.valor_total).toFixed(2) +
      ' lançado na conta da reserva.';
    return null;
  }
  if (colecao === 'eventos_resort') {
    let e = hospedeExiste(false); if (e) return e;
    e = reservaExiste(false); if (e) return e;
    if (!txt(registro.nome) && !txt(registro.tipo)) return 'Informe o nome/tipo do evento (ex.: Casamento, Jantar romântico, Show).';
    if (!dataValida(registro.data)) return 'Informe a data do evento (AAAA-MM-DD).';
    const participantes = inteiro(registro.participantes);
    if (participantes !== null && (!Number.isFinite(participantes) || participantes <= 0)) return 'Participantes do evento inválidos.';
    const erroValor = naoNegativo('valor_total', 'Valor do evento'); if (erroValor) return erroValor;
    if (!txt(registro.status)) registro.status = 'Agendado';
    registro.resultado = 'Evento ' + (txt(registro.nome) || txt(registro.tipo)) + ' em ' + txt(registro.data) +
      (txt(registro.local) ? ' (' + txt(registro.local) + ')' : '') +
      (num(registro.valor_total) !== null ? ' por R$ ' + num(registro.valor_total).toFixed(2) + ' (valor informado)' : '') + '.';
    return null;
  }
  if (colecao === 'pacotes_resort') {
    if (!txt(registro.nome)) return 'Informe o nome do pacote (ex.: All-inclusive 5 noites, Lua de mel).';
    const e = dup('nome', 'Pacote'); if (e) return e;
    const preco = num(registro.preco);
    if (preco === null) return 'Informe o preço cadastrado do pacote — nenhum preço é inventado.';
    if (!Number.isFinite(preco) || preco < 0) return 'Preço do pacote inválido.';
    const noites = inteiro(registro.noites);
    if (noites !== null && (!Number.isFinite(noites) || noites <= 0)) return 'Noites do pacote inválidas.';
    if (dataValida(registro.validade_inicio) && dataValida(registro.validade_fim) &&
        txt(registro.validade_fim) < txt(registro.validade_inicio)) {
      return 'Fim da validade do pacote precisa ser depois do início.';
    }
    registro.resultado = 'Pacote ' + txt(registro.nome) + ' por R$ ' + preco.toFixed(2) + ' (preço cadastrado)' +
      (noites !== null ? ', ' + noites + ' noite(s)' : '') +
      (sim(registro.all_inclusive) ? ', all-inclusive' : '') + '.';
    return null;
  }
  if (colecao === 'fidelidade_resort') {
    const e = hospedeExiste(true); if (e) return e;
    if (!txt(registro.programa) && !txt(registro.nivel)) return 'Informe o programa/nível de fidelidade.';
    const pontos = num(registro.pontos);
    const resgatados = num(registro.pontos_resgatados);
    if (pontos !== null && (!Number.isFinite(pontos) || pontos < 0)) return 'Pontos de fidelidade inválidos.';
    if (resgatados !== null && (!Number.isFinite(resgatados) || resgatados < 0)) return 'Pontos resgatados inválidos.';
    if (pontos !== null && resgatados !== null && resgatados > pontos) {
      return 'Pontos resgatados (' + resgatados + ') acima do saldo (' + pontos + '). Confira a fidelidade.';
    }
    if (pontos !== null) registro.saldo_pontos = String(arred(pontos - (resgatados || 0)));
    registro.resultado = 'Fidelidade ' + (txt(registro.programa) || txt(registro.nivel)) +
      (registro.saldo_pontos ? ': saldo de ' + registro.saldo_pontos + ' ponto(s)' : '') +
      (dataValida(registro.vencimento) ? ', vence em ' + txt(registro.vencimento) : '') + '.';
    return null;
  }
  if (colecao === 'vendas_resort') {
    let e = hospedeExiste(false); if (e) return e;
    e = reservaExiste(false); if (e) return e;
    if (!txt(registro.reserva_id) && !txt(registro.descricao)) {
      return 'Informe a reserva ou a descrição da venda.';
    }
    const reserva = txt(registro.reserva_id) ? porId('reservas_resort', registro.reserva_id) : null;
    if (reserva && num(registro.valor_total) === null && num(reserva.valor_total) !== null) {
      registro.valor_total = String(arred(num(reserva.valor_total)));
      registro.valor_fonte = 'total da reserva';
    }
    const valor = num(registro.valor_total);
    if (valor === null) return 'Informe o valor da venda ou vincule a reserva com total — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor < 0) return 'Valor da venda inválido (não pode ser negativo).';
    registro.valor_total = String(arred(valor));
    e = comissao(); if (e) return e;
    e = pdvConfere(); if (e) return e;
    registro.resultado = 'Venda de R$ ' + valor.toFixed(2) +
      (txt(registro.venda_pdv_id)
        ? ' vinculada à venda do PDV ' + txt(registro.venda_pdv_id) + ' (caixa é o existente, sem duplicar)'
        : ' sem vínculo com o PDV — finalize no PDV/caixa existente e informe o nº aqui') +
      (registro.valor_comissao ? '; comissão R$ ' + Number(registro.valor_comissao).toFixed(2) : '') + '.';
    return null;
  }
  if (colecao === 'comissoes_resort') {
    if (!txt(registro.responsavel)) return 'Informe o responsável da comissão (recepção/concierge/vendas).';
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão entre 0 e 100% (só a informada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const vendas = (dados.vendas_resort || []).filter(r =>
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === txt(registro.periodo) &&
        !['cancelada', 'cancelado'].includes(norm(r.status)));
      const reservas = (dados.reservas_resort || []).filter(r =>
        norm(r.responsavel_venda) === norm(registro.responsavel) &&
        txt(r.checkin).slice(0, 7) === txt(registro.periodo) &&
        ['Confirmada', 'Check-in', 'Check-out'].includes(statusReservaNorm(r.status)));
      realizado = [...vendas, ...reservas].reduce((s, r) => s + (num(r.valor_total) || 0), 0);
      fonte = 'somado das vendas/reservas do responsável no período';
      registro.realizado = String(arred(realizado));
    }
    if (!Number.isFinite(realizado) || realizado < 0) return 'Valor realizado inválido.';
    if (pct !== null) registro.valor_comissao = String(arred(realizado * pct / 100));
    else if (num(registro.valor_comissao) === null) {
      return 'Informe o percentual de comissão ou o valor da comissão — nenhum percentual é inventado.';
    }
    registro.resultado = 'Comissão de ' + txt(registro.responsavel) + ' em ' + txt(registro.periodo) +
      ': base R$ ' + realizado.toFixed(2) + ' (' + fonte + '), comissão R$ ' +
      num(registro.valor_comissao).toFixed(2) + '.';
    return null;
  }
  if (colecao === 'leads_resort') {
    if (!txt(registro.nome)) return 'Informe o nome de quem solicitou a reserva.';
    if (!txt(registro.telefone) && !txt(registro.email)) return 'Informe telefone ou e-mail de contato da solicitação.';
    if (!sim(registro.consentimento_lgpd)) {
      return 'Solicitação do site só é registrada com consentimento LGPD do solicitante.';
    }
    if (txt(registro.checkin) && !dataValida(registro.checkin)) return 'Data de check-in da solicitação inválida (AAAA-MM-DD).';
    if (txt(registro.checkout) && !dataValida(registro.checkout)) return 'Data de check-out da solicitação inválida (AAAA-MM-DD).';
    if (dataValida(registro.checkin) && dataValida(registro.checkout) &&
        diasEntre(txt(registro.checkin), txt(registro.checkout)) <= 0) {
      return 'Check-out da solicitação precisa ser depois do check-in.';
    }
    if (!txt(registro.status)) registro.status = 'Novo';
    registro.resultado = 'Solicitação de reserva de ' + txt(registro.nome) + ' registrada como lead' +
      (dataValida(registro.checkin) ? ' para ' + txt(registro.checkin) + ' a ' + txt(registro.checkout) : '') +
      ' — disponibilidade e preço são confirmados pela recepção, nada é prometido pelo site.';
    return null;
  }
  return 'Módulo inválido.';
}

function avisosResort(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  for (const r of dados.reservas_resort || []) {
    const status = statusReservaNorm(r.status);
    if (['Reservada', 'Confirmada'].includes(status) && dataValida(r.checkin)) {
      const dias = diasEntre(hoje, txt(r.checkin));
      if (dias === 0) avisos.push({ colecao: 'reservas_resort', id: r.id, campo: 'checkin', rotulo: 'Check-in hoje',
        data: r.checkin, situacao: 'hoje',
        mensagem: 'Check-in hoje: unidade ' + (r.unidade || '-') + ' (reserva ' + status + '). Prepare a unidade.' });
      else if (dias < 0) avisos.push({ colecao: 'reservas_resort', id: r.id, campo: 'checkin', rotulo: 'Check-in atrasado',
        data: r.checkin, situacao: 'vencido',
        mensagem: 'Check-in atrasado: unidade ' + (r.unidade || '-') + ' era ' + r.checkin +
          ' e a reserva segue ' + status + ' (confirmar chegada ou no-show).' });
      else if (dias === 1) avisos.push({ colecao: 'reservas_resort', id: r.id, campo: 'checkin', rotulo: 'Check-in amanhã',
        data: r.checkin, situacao: 'vencendo',
        mensagem: 'Check-in amanhã: unidade ' + (r.unidade || '-') + ' em ' + r.checkin + '.' });
    }
    if (status === 'Check-in' && dataValida(r.checkout)) {
      const dias = diasEntre(hoje, txt(r.checkout));
      if (dias === 0) avisos.push({ colecao: 'reservas_resort', id: r.id, campo: 'checkout', rotulo: 'Check-out hoje',
        data: r.checkout, situacao: 'hoje',
        mensagem: 'Check-out hoje: unidade ' + (r.unidade || '-') + '. Confira consumos e feche a conta no caixa/PDV existente.' });
      else if (dias < 0) avisos.push({ colecao: 'reservas_resort', id: r.id, campo: 'checkout', rotulo: 'Check-out atrasado',
        data: r.checkout, situacao: 'vencido',
        mensagem: 'Check-out atrasado: unidade ' + (r.unidade || '-') + ' era ' + r.checkout + ' e segue em check-in.' });
    }
  }
  for (const g of dados.governanca_resort || []) {
    if (['concluida', 'concluido', 'inspecionada', 'cancelada', 'cancelado'].includes(norm(g.status))) continue;
    if (!dataValida(g.data)) continue;
    const dias = diasEntre(hoje, txt(g.data));
    if (dias < 0) avisos.push({ colecao: 'governanca_resort', id: g.id, campo: 'data', rotulo: 'Governança atrasada',
      data: g.data, situacao: 'vencido',
      mensagem: 'Governança atrasada: ' + (g.tipo || 'limpeza') + ' da unidade ' + (g.unidade || '-') + ' era ' + g.data + '.' });
    else if (dias === 0) avisos.push({ colecao: 'governanca_resort', id: g.id, campo: 'data', rotulo: 'Governança hoje',
      data: g.data, situacao: 'hoje',
      mensagem: 'Governança hoje: ' + (g.tipo || 'limpeza') + ' da unidade ' + (g.unidade || '-') +
        (g.responsavel ? ' (' + g.responsavel + ')' : '') + '.' });
  }
  for (const m of dados.manutencao_resort || []) {
    if (['concluida', 'concluido', 'cancelada', 'cancelado'].includes(norm(m.status))) continue;
    const alta = norm(m.prioridade) === 'alta' || norm(m.prioridade) === 'urgente';
    const previsaoVencida = dataValida(m.previsao) && diasEntre(hoje, txt(m.previsao)) < 0;
    if (alta || previsaoVencida) {
      avisos.push({ colecao: 'manutencao_resort', id: m.id, campo: 'previsao',
        rotulo: previsaoVencida ? 'Manutenção atrasada' : 'Manutenção prioritária',
        data: txt(m.previsao), situacao: previsaoVencida ? 'vencido' : 'hoje',
        mensagem: 'Manutenção ' + (m.prioridade || 'normal') + ' aberta: ' + (m.descricao || '') +
          ' — ' + (m.unidade || m.local || '-') +
          (previsaoVencida ? ' (previsão vencida em ' + m.previsao + ')' : '') + '.' });
    }
  }
  for (const e of dados.eventos_resort || []) {
    if (['cancelado', 'cancelada', 'concluido', 'concluida'].includes(norm(e.status))) continue;
    if (dataValida(e.data) && diasEntre(hoje, txt(e.data)) === 0) {
      avisos.push({ colecao: 'eventos_resort', id: e.id, campo: 'data', rotulo: 'Evento hoje',
        data: e.data, situacao: 'hoje',
        mensagem: 'Evento hoje: ' + (e.nome || e.tipo || '') + (e.local ? ' (' + e.local + ')' : '') + '.' });
    }
  }
  for (const f of dados.fidelidade_resort || []) {
    if (!dataValida(f.vencimento)) continue;
    const dias = diasEntre(hoje, txt(f.vencimento));
    if (dias < 0) avisos.push({ colecao: 'fidelidade_resort', id: f.id, campo: 'vencimento', rotulo: 'Fidelidade vencida',
      data: f.vencimento, situacao: 'vencido',
      mensagem: 'Pontos de fidelidade do hóspede ' + (f.hospede_id || '') + ' venceram em ' + f.vencimento + '.' });
    else if (dias <= 30) avisos.push({ colecao: 'fidelidade_resort', id: f.id, campo: 'vencimento', rotulo: 'Fidelidade vencendo',
      data: f.vencimento, situacao: 'vencendo',
      mensagem: 'Pontos de fidelidade do hóspede ' + (f.hospede_id || '') + ' vencem em ' + f.vencimento +
        ' (' + dias + ' dia(s)).' });
  }
  for (const l of dados.leads_resort || []) {
    if (norm(l.status) === 'novo') {
      avisos.push({ colecao: 'leads_resort', id: l.id, campo: 'status', rotulo: 'Solicitação do site',
        data: txt(l.checkin), situacao: 'hoje',
        mensagem: 'Solicitação de reserva do site aguardando retorno: ' + (l.nome || '') +
          (l.checkin ? ' para ' + l.checkin + ' a ' + (l.checkout || '') : '') +
          ' (confirmar disponibilidade/preço na recepção).' });
    }
  }
  return avisos;
}

// Resumo do dia/mes (otimizacao 26/12): ocupacao, check-ins/outs,
// receita do mes, ADR e RevPAR so dos registros reais cadastrados.
function resumoResort(dados, hojeISO) {
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  const mes = hoje.slice(0, 7);
  const unidades = (dados.unidades_resort || []).filter(u => !['bloqueada','manutencao'].includes(norm(u.status)));
  const reservas = dados.reservas_resort || [];
  const ocupadas = new Set(reservas.filter(r => reservaAtiva(r.status) &&
    dataValida(r.checkin) && dataValida(r.checkout) && txt(r.checkin) <= hoje && hoje < txt(r.checkout))
    .map(r => String(r.unidade_id || r.unidade || r.id)));
  const emCasa = reservas.filter(r => statusReservaNorm(r.status) === 'Check-in');
  const doMes = reservas.filter(r => txt(r.checkin).slice(0,7) === mes &&
    ['Confirmada','Check-in','Check-out'].includes(statusReservaNorm(r.status)));
  const receitaMes = arred(doMes.reduce((t,r)=>t+(num(r.valor_total)||0),0));
  const noitesMes = doMes.reduce((t,r)=>t+(inteiro(r.noites)||0),0);
  const diasMes = new Date(Date.UTC(+hoje.slice(0,4), +hoje.slice(5,7), 0)).getUTCDate();
  return {
    data: hoje, unidades_total: unidades.length, unidades_ocupadas_hoje: ocupadas.size,
    ocupacao_pct: unidades.length ? arred(ocupadas.size * 100 / unidades.length) : null,
    checkins_hoje: reservas.filter(r=>['Reservada','Confirmada'].includes(statusReservaNorm(r.status)) && txt(r.checkin)===hoje).length,
    checkouts_hoje: emCasa.filter(r=>txt(r.checkout)===hoje).length,
    hospedes_em_casa: emCasa.reduce((t,r)=>t+(inteiro(r.hospedes)||1),0),
    reservas_mes: doMes.length, receita_reservas_mes: receitaMes, noites_vendidas_mes: noitesMes,
    adr_mes: noitesMes ? arred(receitaMes/noitesMes) : null,
    revpar_mes: unidades.length ? arred(receitaMes/(unidades.length*diasMes)) : null,
    governanca_pendente_hoje: (dados.governanca_resort||[]).filter(g=>txt(g.data)===hoje &&
      !['concluida','concluido','inspecionada','cancelada','cancelado'].includes(norm(g.status))).length,
    manutencao_aberta: (dados.manutencao_resort||[]).filter(m=>
      !['concluida','concluido','cancelada','cancelado'].includes(norm(m.status))).length,
    leads_novos: (dados.leads_resort||[]).filter(l=>norm(l.status)==='novo').length,
    fonte: 'registros reais do resort; ADR=receita/noites do mes, RevPAR=receita/(unidades x dias do mes)'
  };
}
function paginarResort(lista, query) {
  const q = query || {};
  let itens = lista.slice();
  const de = txt(q.de), ate = txt(q.ate);
  if (de || ate) itens = itens.filter(r => {
    const d = txt(r.data || r.checkin || r.criado_em).slice(0,10);
    return (!de || d >= de) && (!ate || d <= ate);
  });
  const total = itens.length;
  const porPagina = Math.min(200, Math.max(1, parseInt(q.por_pagina || q.limite || '50', 10) || 50));
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const pagina = Math.min(paginas, Math.max(1, parseInt(q.pagina || '1', 10) || 1));
  return { itens: itens.slice((pagina-1)*porPagina, pagina*porPagina),
    paginacao: { total, pagina, por_pagina: porPagina, paginas } };
}

function registrarResort(app, contexto) {
  function empresaDoResort(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Resort. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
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
    const saida = filtrarDadosResort(req, dados);
    const corpo = { sucesso: true, segmento: SEGMENTO, dados: saida,
      resumo: resumoResort(saida), avisos: avisosResort(saida) };
    const texto = JSON.stringify(corpo);
    const etag = '"' + crypto.createHash('sha1').update(texto).digest('hex') + '"';
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    if (req.method === 'GET' && txt(req.headers && req.headers['if-none-match']) === etag) {
      return res.status(304).end();
    }
    res.type('application/json').send(texto);
  }

  app.get('/api/v2/resort', (req, res) => {
    try {
      const empresaId = empresaDoResort(req, res);
      if (!empresaId) return;
      if (!podeColecaoResort(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para o Resort.' });
      }
      const dados = lerDados(empresaId);
      const q = req.query || {};
      if (txt(q.colecao)) {
        if (!COLECOES.includes(txt(q.colecao))) {
          return res.status(400).json({ sucesso: false, erro: 'Coleção inválida.' });
        }
        const filtrados = filtrarDadosResort(req, dados);
        const pagina = paginarResort(filtrados[txt(q.colecao)] || [], q);
        return res.json({ sucesso: true, segmento: SEGMENTO, colecao: txt(q.colecao),
          dados: pagina.itens, paginacao: pagina.paginacao, resumo: resumoResort(filtrados) });
      }
      if (txt(q.resumo) === '1') {
        const filtrados = filtrarDadosResort(req, dados);
        return res.json({ sucesso: true, segmento: SEGMENTO, resumo: resumoResort(filtrados),
          avisos: avisosResort(filtrados) });
      }
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar o Resort agora.' }); }
  });

  app.post('/api/v2/resort/salvar', (req, res) => {
    try {
      const empresaId = empresaDoResort(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoResort(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função do Resort.' });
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
      const erro = validarRegistroResort(colecao, registro, dados, { vendasExistentes: vendasDoPdv(empresaId) });
      if (erro) return res.status(400).json({ sucesso: false, erro });
      registro.atualizado_em = contexto.agora();
      registro.atualizado_por = (req.usuario && (req.usuario.nome || req.usuario.matricula)) || '';
      if (idx >= 0) dados[colecao][idx] = { ...dados[colecao][idx], ...registro };
      else { registro.criado_em = contexto.agora(); dados[colecao].push(registro); }
      { const alvoIntegracao = dados[colecao].find(r => String(r.id) === String(registro.id));
        if (alvoIntegracao) integrarSalvar(contexto, empresaId, SEGMENTO, colecao, alvoIntegracao, dados); }
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar agora. Nada foi gravado.' }); }
  });

  app.post('/api/v2/resort/excluir', (req, res) => {
    try {
      const empresaId = empresaDoResort(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoResort(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função do Resort.' });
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

  // Solicitacao de reserva pelo site: lead so com consentimento LGPD.
  // Nao confirma disponibilidade nem preco — a recepcao retorna.
  app.post('/api/v2/resort/reserva-site', (req, res) => {
    try {
      const empresaId = empresaDoResort(req, res);
      if (!empresaId) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const registro = {
        id: 'lead-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        nome: txt(b.nome).slice(0, 160),
        telefone: txt(b.telefone).slice(0, 40),
        email: txt(b.email).slice(0, 160),
        checkin: txt(b.checkin).slice(0, 10),
        checkout: txt(b.checkout).slice(0, 10),
        hospedes: txt(b.hospedes).slice(0, 10),
        tipo_unidade: txt(b.tipo_unidade).slice(0, 120),
        observacoes: txt(b.observacoes).slice(0, 500),
        consentimento_lgpd: sim(b.consentimento_lgpd) ? 'Sim' : 'Não',
        origem: 'site-reserva',
        status: 'Novo'
      };
      const dados = lerDados(empresaId);
      const erro = validarRegistroResort('leads_resort', registro, dados, {});
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const duplicado = dados.leads_resort.some(l => norm(l.status) === 'novo' &&
        ((registro.telefone && txt(l.telefone) === registro.telefone) ||
          (registro.email && txt(l.email).toLowerCase() === registro.email.toLowerCase())) &&
        txt(l.checkin) === registro.checkin && txt(l.checkout) === registro.checkout);
      if (!duplicado) {
        registro.criado_em = contexto.agora();
        integrarSalvar(contexto, empresaId, SEGMENTO, 'leads_resort', registro, dados);
        dados.leads_resort.push(registro);
        contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      }
      res.json({ sucesso: true, lead_registrado: true, ja_registrado: duplicado,
        mensagem: 'Solicitação registrada. A recepção confirma disponibilidade e preço pelo contato informado — nada está reservado ainda.' });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível registrar a solicitação agora.' }); }
  });
}

module.exports = {
  registrarResort, COLECOES, validarRegistroResort,
  filtrarDadosResort, podeColecaoResort, avisosResort, resumoResort, paginarResort
};
