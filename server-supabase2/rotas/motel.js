'use strict';

// Motel luxo (Leandro, 2026-12-26, apos Resort otimizado): suites,
// tarifas periodo/pernoite so cadastradas, clientes discretos
// (apelido, maioridade declarada 18+), reservas/entrada-saida com
// conflito de suite/horario, consumo frigobar/cozinha, governanca,
// manutencao, fidelidade discreta, venda vinculada ao caixa/PDV
// existente (sem duplicar), comissao e avisos. Eventos adultos
// (swing/troca e afins) sao OPCAO restrita: colecao propria, somente
// adultos com consentimento explicito registrado e revogavel, so
// equipe autorizada (ADM/gerente/recepcao do motel) ve a lista, o
// site e a area do cliente NUNCA listam participantes nem anunciam
// evento, apelido discreto e nenhum dado sensivel desnecessario
// (sem documento/contato na lista de participantes). Revogar apaga
// a identificacao da lista. Site: area do cliente so com os dados
// dele e solicitacao como lead so com consentimento LGPD e
// maioridade declarada — disponibilidade e preco nunca inventados.
// Funcao nova: nasce no server-supabase2. Dados reais, nada forcado.

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'motel';
const crypto = require('crypto');
const COLECOES = [
  'suites_motel', 'tarifas_motel', 'clientes_motel', 'reservas_motel',
  'governanca_motel', 'manutencao_motel', 'consumos_motel',
  'eventos_adultos_motel', 'fidelidade_motel', 'vendas_motel',
  'comissoes_motel', 'leads_motel'
];

const ESCRITA = {
  'gerente-motel': null,
  'recepcao-motel': ['suites_motel', 'tarifas_motel', 'clientes_motel', 'reservas_motel',
    'consumos_motel', 'eventos_adultos_motel', 'fidelidade_motel', 'vendas_motel', 'leads_motel'],
  atendente: ['clientes_motel', 'reservas_motel', 'consumos_motel', 'leads_motel'],
  governanta: ['governanca_motel', 'suites_motel', 'manutencao_motel'],
  camareira: ['governanca_motel'],
  'caixa-motel': ['clientes_motel', 'reservas_motel', 'consumos_motel', 'vendas_motel'],
  caixa: ['vendas_motel', 'consumos_motel'],
  financeiro: ['tarifas_motel', 'vendas_motel', 'comissoes_motel', 'fidelidade_motel'],
  'cliente-motel': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-motel', 'recepcao-motel', 'atendente', 'governanta',
  'camareira', 'caixa-motel', 'caixa', 'financeiro', 'vendedor', 'supervisor'];
// Eventos adultos: so equipe autorizada. Governanca, camareira,
// caixa, financeiro e cliente nunca veem a lista de participantes.
const EQUIPE_EVENTOS_ADULTOS = ['gerente', 'gerente-motel', 'recepcao-motel'];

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
// Entrada/saida: AAAA-MM-DD ou AAAA-MM-DDTHH:MM (espaco vira T).
function momentoValido(s) {
  const v = txt(s).replace(' ', 'T');
  const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(v);
  if (!m || !dataValida(m[1])) return false;
  if (m[2] !== undefined && (Number(m[2]) > 23 || Number(m[3]) > 59)) return false;
  return true;
}
function momentoNorm(s) { return txt(s).replace(' ', 'T'); }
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
function podeEventosAdultos(req) {
  return ehAdmin(req) || EQUIPE_EVENTOS_ADULTOS.includes(roleDe(req));
}
function statusReservaNorm(v) {
  const s = norm(v);
  const mapa = { reservada: 'Reservada', reservado: 'Reservada', confirmada: 'Confirmada',
    confirmado: 'Confirmada', emuso: 'Em uso', entrada: 'Em uso', hospedado: 'Em uso',
    finalizada: 'Finalizada', finalizado: 'Finalizada', saida: 'Finalizada',
    cancelada: 'Cancelada', cancelado: 'Cancelada', noshow: 'No-show' };
  return mapa[s] || '';
}
function reservaAtiva(status) {
  return ['Reservada', 'Confirmada', 'Em uso'].includes(statusReservaNorm(status));
}
function reservaConsumoAtiva(status) {
  return ['Confirmada', 'Em uso'].includes(statusReservaNorm(status));
}
function participanteAtivo(r) {
  return !['revogado', 'revogada', 'cancelado', 'cancelada'].includes(norm(r && r.status));
}

function podeColecaoMotel(req, colecao, escrita) {
  if (colecao === 'eventos_adultos_motel' && !podeEventosAdultos(req)) return false;
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'cliente-motel';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Cliente (login pela matricula_acesso) so ve os dados dele; suites e
// tarifas sao catalogo com preco cadastrado; governanca, manutencao,
// comissoes, leads e EVENTOS ADULTOS nao vao para a area do cliente
// (nem os dele: sem exposicao). Equipe nao autorizada tambem nao ve
// eventos adultos.
function filtrarDadosMotel(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) {
      saida[c] = (c === 'eventos_adultos_motel' && !podeEventosAdultos(req))
        ? [] : (dados[c] || []).map(r => ({ ...r }));
    }
    return saida;
  }
  if (role !== 'cliente-motel') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const clientes = (dados.clientes_motel || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(clientes.map(r => String(r.id)));
  const meu = r => ids.has(String(r.cliente_id || '')) || (mat && txt(r.cliente_matricula).toLowerCase() === mat);
  for (const c of COLECOES) {
    if (c === 'clientes_motel') saida[c] = clientes.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (['suites_motel', 'tarifas_motel'].includes(c)) {
      saida[c] = (dados[c] || []).map(r => { const x = { ...r }; delete x.custo; return x; });
    } else if (['reservas_motel', 'consumos_motel', 'fidelidade_motel', 'vendas_motel'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => {
        const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x;
      });
    } else saida[c] = []; // eventos_adultos_motel sempre fora da area do cliente
  }
  return saida;
}

// extras: { vendasExistentes: [ids/numeros das vendas do PDV] }
function validarRegistroMotel(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado neste motel. Edite o registro existente em vez de duplicar.' : null;
  };
  const existeId = (col, id) => (dados[col] || []).some(r => String(r.id) === txt(id));
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const clienteExiste = (obrigatorio) => {
    if (!txt(registro.cliente_id)) return obrigatorio ? 'Informe o ID do cliente (cadastre em Clientes discretos).' : null;
    return existeId('clientes_motel', registro.cliente_id) ? null : 'Cliente não encontrado neste motel. Confira o ID em Clientes discretos.';
  };
  const suiteExiste = (obrigatorio) => {
    if (!txt(registro.suite_id)) return obrigatorio ? 'Informe o ID da suíte.' : null;
    const u = porId('suites_motel', registro.suite_id);
    if (!u) return 'Suíte não encontrada neste motel. Confira o ID em Suítes.';
    if (!txt(registro.suite)) registro.suite = u.nome || u.codigo || '';
    return null;
  };
  const reservaExiste = (obrigatorio) => {
    if (!txt(registro.reserva_id)) return obrigatorio ? 'Informe o ID da reserva.' : null;
    const r = porId('reservas_motel', registro.reserva_id);
    if (!r) return 'Reserva não encontrada neste motel. Confira o ID em Reservas.';
    if (txt(registro.cliente_id) && String(r.cliente_id || '') !== txt(registro.cliente_id)) {
      return 'Esta reserva pertence a outro cliente. Confira antes de gravar.';
    }
    if (!txt(registro.cliente_id) && txt(r.cliente_id)) registro.cliente_id = String(r.cliente_id);
    if (!txt(registro.suite_id) && txt(r.suite_id)) registro.suite_id = String(r.suite_id);
    if (!txt(registro.suite) && txt(r.suite)) registro.suite = r.suite;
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
  // Maioridade: declaracao explicita 18+ e/ou idade declarada >= 18.
  const maioridade = () => {
    const idade = inteiro(registro.idade_declarada);
    if (idade !== null && !Number.isFinite(idade)) return 'Idade declarada inválida.';
    if (idade !== null && idade < 18) return 'Somente adultos: idade declarada abaixo de 18 anos não é aceita.';
    if (!sim(registro.maioridade_declarada) && idade === null) {
      return 'Declare a maioridade (18+) — motel e eventos adultos são somente para adultos.';
    }
    registro.maioridade_declarada = 'Sim';
    return null;
  };
  for (const campo of ['data', 'vencimento', 'inicio', 'fim', 'previsao']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };

  if (colecao === 'suites_motel') {
    if (!txt(registro.nome) && !txt(registro.codigo)) return 'Informe o nome/código da suíte (ex.: Suíte Luxo 201).';
    const e = dup('codigo', 'Código da suíte') || dup('nome', 'Suíte'); if (e) return e;
    const capacidade = inteiro(registro.capacidade);
    if (capacidade !== null && (!Number.isFinite(capacidade) || capacidade <= 0)) return 'Capacidade da suíte (pessoas) precisa ser maior que zero.';
    if (!txt(registro.status)) registro.status = 'Disponível';
    registro.resultado = 'Suíte ' + (txt(registro.nome) || txt(registro.codigo)) +
      (txt(registro.tipo) ? ' (' + txt(registro.tipo) + ')' : '') +
      (capacidade !== null ? ' para até ' + capacidade + ' pessoa(s)' : '') + ' cadastrada.';
    return null;
  }
  if (colecao === 'tarifas_motel') {
    const e = suiteExiste(false); if (e) return e;
    if (!txt(registro.suite_id) && !txt(registro.tipo_suite)) {
      return 'Informe a suíte ou o tipo de suíte da tarifa (ex.: Suíte Luxo).';
    }
    const tipo = norm(registro.tipo);
    if (!['periodo', 'pernoite', 'horaextra', 'diaria'].includes(tipo)) {
      return 'Tipo de tarifa inválido: Período, Pernoite, Hora extra ou Diária.';
    }
    registro.tipo = { periodo: 'Período', pernoite: 'Pernoite', horaextra: 'Hora extra', diaria: 'Diária' }[tipo];
    const valor = num(registro.valor);
    if (valor === null) return 'Informe o valor cadastrado da tarifa — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor < 0) return 'Valor da tarifa inválido (não pode ser negativo).';
    const duracao = num(registro.duracao_horas);
    if (duracao !== null && (!Number.isFinite(duracao) || duracao <= 0)) return 'Duração da tarifa (horas) precisa ser maior que zero.';
    if (dataValida(registro.inicio) && dataValida(registro.fim) && txt(registro.fim) < txt(registro.inicio)) {
      return 'Fim da vigência da tarifa precisa ser depois do início.';
    }
    registro.valor = String(arred(valor));
    registro.resultado = 'Tarifa ' + registro.tipo + ' de R$ ' + valor.toFixed(2) +
      (duracao !== null ? ' por ' + duracao + 'h' : '') + ' cadastrada.';
    return null;
  }
  if (colecao === 'clientes_motel') {
    if (!txt(registro.apelido) && !txt(registro.nome)) {
      return 'Informe o apelido discreto do cliente (nome completo não é obrigatório).';
    }
    if (!txt(registro.apelido)) registro.apelido = txt(registro.nome);
    const eMaior = maioridade(); if (eMaior) return eMaior;
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento, se informado, precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do cliente') || dup('matricula_acesso', 'Matrícula de acesso do cliente');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Cliente discreto ' + txt(registro.apelido) + ' cadastrado (maioridade declarada).';
    return null;
  }
  if (colecao === 'reservas_motel') {
    let e = clienteExiste(true); if (e) return e;
    e = suiteExiste(true); if (e) return e;
    if (!momentoValido(registro.entrada)) return 'Informe a entrada (AAAA-MM-DD ou AAAA-MM-DDTHH:MM).';
    if (!momentoValido(registro.saida)) return 'Informe a saída prevista (AAAA-MM-DD ou AAAA-MM-DDTHH:MM).';
    registro.entrada = momentoNorm(registro.entrada);
    registro.saida = momentoNorm(registro.saida);
    if (!(registro.saida > registro.entrada)) return 'Saída precisa ser depois da entrada.';
    const status = statusReservaNorm(registro.status || 'Reservada');
    if (!status) return 'Status da reserva inválido: Reservada, Confirmada, Em uso, Finalizada, Cancelada ou No-show.';
    registro.status = status;
    const suite = porId('suites_motel', registro.suite_id);
    const pessoas = inteiro(registro.pessoas);
    if (pessoas !== null && (!Number.isFinite(pessoas) || pessoas <= 0)) return 'Quantidade de pessoas inválida.';
    const capacidade = suite ? inteiro(suite.capacidade) : null;
    if (pessoas !== null && capacidade !== null && Number.isFinite(capacidade) && pessoas > capacidade) {
      return 'A suíte ' + (txt(registro.suite) || '') + ' comporta até ' + capacidade +
        ' pessoa(s) e a reserva tem ' + pessoas + '. Escolha outra suíte ou confira a quantidade.';
    }
    if (reservaAtiva(status)) {
      const conflito = existentes.find(r => String(r.id) !== String(registro.id || '') &&
        String(r.suite_id || '') === txt(registro.suite_id) && reservaAtiva(r.status) &&
        momentoValido(r.entrada) && momentoValido(r.saida) &&
        registro.entrada < momentoNorm(r.saida) && momentoNorm(r.entrada) < registro.saida);
      if (conflito) {
        return 'Conflito de reserva: a suíte ' + (txt(registro.suite) || '') + ' já está ocupada/reservada de ' +
          momentoNorm(conflito.entrada) + ' a ' + momentoNorm(conflito.saida) + '. Escolha outra suíte ou horário.';
      }
    }
    // Valor: tarifa periodo/pernoite cadastrada x quantidade, ou
    // valor unitario/total informado. Sem preco nao inventa.
    let unitario = num(registro.valor_unitario);
    let fonte = 'valor informado';
    if (unitario !== null && (!Number.isFinite(unitario) || unitario < 0)) return 'Valor unitário da reserva inválido.';
    if (txt(registro.tarifa_id)) {
      const tarifa = porId('tarifas_motel', registro.tarifa_id);
      if (!tarifa) return 'Tarifa não encontrada neste motel. Confira o ID em Tarifas.';
      if (!txt(registro.tipo)) registro.tipo = tarifa.tipo || '';
      if (unitario === null && num(tarifa.valor) !== null) {
        unitario = num(tarifa.valor); fonte = 'tarifa cadastrada (' + (tarifa.tipo || '') + ')';
      }
    }
    const totalInformado = num(registro.valor_total);
    if (totalInformado !== null && (!Number.isFinite(totalInformado) || totalInformado < 0)) return 'Valor total da reserva inválido.';
    if (unitario === null && totalInformado === null) {
      return 'Informe o valor ou vincule uma tarifa período/pernoite cadastrada — nenhum preço é inventado.';
    }
    const qtdBruta = num(registro.quantidade);
    const quantidade = qtdBruta === null ? 1 : qtdBruta;
    if (!Number.isFinite(quantidade) || quantidade <= 0) return 'Quantidade de períodos/pernoites inválida.';
    let desconto = num(registro.desconto);
    if (desconto !== null && (!Number.isFinite(desconto) || desconto < 0)) return 'Desconto da reserva inválido.';
    if (desconto === null) desconto = 0;
    if (unitario !== null) {
      const total = arred(quantidade * unitario - desconto);
      if (total < 0) return 'Desconto maior que quantidade × tarifa: o total não pode ficar negativo.';
      registro.quantidade = String(quantidade);
      registro.valor_unitario = String(arred(unitario));
      registro.desconto = String(arred(desconto));
      registro.valor_total = String(total);
      registro.valor_fonte = quantidade + ' × ' + fonte + (desconto > 0 ? ' − desconto informado' : '');
    } else {
      registro.valor_total = String(arred(totalInformado));
      registro.valor_fonte = 'total informado';
    }
    e = comissao(); if (e) return e;
    e = pdvConfere(); if (e) return e;
    registro.resultado = 'Reserva da suíte ' + (txt(registro.suite) || '-') + ' de ' + registro.entrada +
      ' a ' + registro.saida + (txt(registro.tipo) ? ' (' + txt(registro.tipo) + ')' : '') + ', ' + status +
      ', total R$ ' + num(registro.valor_total).toFixed(2) + ' (' + registro.valor_fonte + ').';
    return null;
  }
  if (colecao === 'governanca_motel') {
    const e = suiteExiste(true); if (e) return e;
    if (!dataValida(registro.data)) return 'Informe a data da limpeza/governança (AAAA-MM-DD).';
    if (!txt(registro.tipo)) registro.tipo = 'Limpeza';
    if (!txt(registro.status)) registro.status = 'Pendente';
    registro.resultado = 'Governança: ' + txt(registro.tipo) + ' da suíte ' + (txt(registro.suite) || '-') +
      ' em ' + txt(registro.data) + ' (' + txt(registro.status) + ')' +
      (txt(registro.responsavel) ? ', responsável ' + txt(registro.responsavel) : '') + '.';
    return null;
  }
  if (colecao === 'manutencao_motel') {
    const e = suiteExiste(false); if (e) return e;
    if (!txt(registro.suite_id) && !txt(registro.local)) return 'Informe a suíte ou o local da manutenção.';
    if (!txt(registro.descricao)) return 'Informe a descrição da manutenção (ex.: hidro não esquenta).';
    if (!txt(registro.status)) registro.status = 'Aberta';
    if (!txt(registro.prioridade)) registro.prioridade = 'Normal';
    registro.resultado = 'Manutenção ' + txt(registro.status) + ' (' + txt(registro.prioridade) + '): ' +
      txt(registro.descricao) + ' — ' + (txt(registro.suite) || txt(registro.local)) + '.';
    return null;
  }
  if (colecao === 'consumos_motel') {
    let e = reservaExiste(true); if (e) return e;
    const reserva = porId('reservas_motel', registro.reserva_id);
    if (!reservaConsumoAtiva(reserva.status)) {
      return 'Consumo só em reserva ativa (Confirmada ou Em uso); esta reserva está ' +
        (statusReservaNorm(reserva.status) || reserva.status || 'sem status') + '. Confira a reserva antes de lançar.';
    }
    e = clienteExiste(true); if (e) return e;
    if (!txt(registro.item)) return 'Informe o item consumido (ex.: Vinho do frigobar, Jantar da cozinha).';
    if (!txt(registro.categoria)) registro.categoria = 'Frigobar';
    const qtd = num(registro.quantidade);
    const quantidade = qtd === null ? 1 : qtd;
    if (!Number.isFinite(quantidade) || quantidade <= 0) return 'Quantidade do consumo inválida (maior que zero).';
    registro.quantidade = String(quantidade);
    let precoUnit = num(registro.preco_unitario);
    if (precoUnit !== null && (!Number.isFinite(precoUnit) || precoUnit < 0)) return 'Preço unitário do consumo inválido.';
    if (sim(registro.cortesia)) {
      registro.valor_total = '0';
      registro.resultado = 'Consumo cortesia: ' + quantidade + ' × ' + txt(registro.item) +
        ' (' + txt(registro.categoria) + ') sem cobrança.';
      return null;
    }
    if (precoUnit === null) {
      return 'Informe o preço unitário do consumo (cadastrado/informado) ou marque cortesia — nenhum preço é inventado.';
    }
    registro.preco_unitario = String(arred(precoUnit));
    registro.valor_total = String(arred(quantidade * precoUnit));
    registro.resultado = 'Consumo: ' + quantidade + ' × ' + txt(registro.item) +
      ' (' + txt(registro.categoria) + ') = R$ ' + Number(registro.valor_total).toFixed(2) +
      ' lançado na conta da reserva.';
    return null;
  }
  if (colecao === 'eventos_adultos_motel') {
    // Participante de evento adulto (swing/troca e afins): somente
    // adulto, consentimento explicito registrado, apelido discreto.
    // Sem documento/contato nesta lista (minimizacao LGPD).
    delete registro.documento; delete registro.cpf; delete registro.telefone;
    delete registro.email; delete registro.nome;
    if (!txt(registro.evento)) return 'Informe o evento adulto (nome interno discreto).';
    if (!txt(registro.tipo)) registro.tipo = 'Evento adulto';
    if (!dataValida(registro.data)) return 'Informe a data do evento (AAAA-MM-DD).';
    const statusBruto = norm(registro.status || 'Confirmado');
    if (['revogado', 'revogada'].includes(statusBruto)) {
      // Revogar apaga a identificacao da lista na hora.
      registro.status = 'Revogado';
      registro.apelido = ''; registro.cliente_id = ''; registro.idade_declarada = '';
      registro.consentimento_explicito = 'Revogado';
      if (!txt(registro.revogado_em)) registro.revogado_em = new Date().toISOString().slice(0, 10);
      registro.resultado = 'Consentimento revogado: participante apagado da lista do evento de ' +
        txt(registro.data) + ' (sem identificação restante).';
      return null;
    }
    if (!['confirmado', 'confirmada', 'inscrito', 'inscrita', 'aguardando'].includes(statusBruto)) {
      return 'Status do participante inválido: Confirmado, Aguardando ou Revogado.';
    }
    registro.status = statusBruto === 'aguardando' ? 'Aguardando' : 'Confirmado';
    if (!txt(registro.apelido)) return 'Informe o apelido discreto do participante (sem nome completo).';
    const eMaior = maioridade(); if (eMaior) return eMaior;
    if (!sim(registro.consentimento_explicito)) {
      return 'Participante de evento adulto só entra com consentimento explícito registrado (revogável a qualquer momento).';
    }
    registro.consentimento_explicito = 'Sim';
    if (!txt(registro.consentimento_em)) registro.consentimento_em = new Date().toISOString().slice(0, 10);
    const e = clienteExiste(false); if (e) return e;
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      participanteAtivo(r) && norm(r.evento) === norm(registro.evento) &&
      txt(r.data) === txt(registro.data) && norm(r.apelido) === norm(registro.apelido));
    if (duplicado) return 'Este apelido já está na lista deste evento nesta data. Edite o registro existente em vez de duplicar.';
    const capacidade = inteiro(registro.capacidade);
    if (capacidade !== null && (!Number.isFinite(capacidade) || capacidade <= 0)) return 'Capacidade do evento inválida.';
    if (capacidade !== null) {
      const dentro = existentes.filter(r => String(r.id) !== String(registro.id || '') &&
        participanteAtivo(r) && norm(r.evento) === norm(registro.evento) &&
        txt(r.data) === txt(registro.data)).length;
      if (dentro >= capacidade) return 'Evento lotado na capacidade informada (' + capacidade + '). Confira antes de incluir.';
    }
    const erroValor = naoNegativo('valor_total', 'Valor do evento'); if (erroValor) return erroValor;
    registro.resultado = 'Participante ' + txt(registro.apelido) + ' confirmado no evento adulto de ' +
      txt(registro.data) + ' com consentimento explícito registrado (lista restrita à equipe autorizada).';
    return null;
  }
  if (colecao === 'fidelidade_motel') {
    const e = clienteExiste(true); if (e) return e;
    if (!txt(registro.programa) && !txt(registro.nivel) && !txt(registro.codigo_discreto)) {
      return 'Informe o programa/nível ou o código discreto de fidelidade.';
    }
    const pontos = num(registro.pontos);
    const resgatados = num(registro.pontos_resgatados);
    if (pontos !== null && (!Number.isFinite(pontos) || pontos < 0)) return 'Pontos de fidelidade inválidos.';
    if (resgatados !== null && (!Number.isFinite(resgatados) || resgatados < 0)) return 'Pontos resgatados inválidos.';
    if (pontos !== null && resgatados !== null && resgatados > pontos) {
      return 'Pontos resgatados (' + resgatados + ') acima do saldo (' + pontos + '). Confira a fidelidade.';
    }
    if (pontos !== null) registro.saldo_pontos = String(arred(pontos - (resgatados || 0)));
    registro.resultado = 'Fidelidade discreta ' + (txt(registro.programa) || txt(registro.nivel) || txt(registro.codigo_discreto)) +
      (registro.saldo_pontos ? ': saldo de ' + registro.saldo_pontos + ' ponto(s)' : '') +
      (dataValida(registro.vencimento) ? ', vence em ' + txt(registro.vencimento) : '') + '.';
    return null;
  }
  if (colecao === 'vendas_motel') {
    let e = clienteExiste(false); if (e) return e;
    e = reservaExiste(false); if (e) return e;
    if (!txt(registro.reserva_id) && !txt(registro.descricao)) {
      return 'Informe a reserva ou a descrição da venda.';
    }
    const reserva = txt(registro.reserva_id) ? porId('reservas_motel', registro.reserva_id) : null;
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
  if (colecao === 'comissoes_motel') {
    if (!txt(registro.responsavel)) return 'Informe o responsável da comissão (recepção/vendas).';
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão entre 0 e 100% (só a informada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const vendas = (dados.vendas_motel || []).filter(r =>
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === txt(registro.periodo) &&
        !['cancelada', 'cancelado'].includes(norm(r.status)));
      const reservas = (dados.reservas_motel || []).filter(r =>
        norm(r.responsavel_venda) === norm(registro.responsavel) &&
        txt(r.entrada).slice(0, 7) === txt(registro.periodo) &&
        ['Confirmada', 'Em uso', 'Finalizada'].includes(statusReservaNorm(r.status)));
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
  if (colecao === 'leads_motel') {
    if (!txt(registro.apelido) && !txt(registro.nome)) return 'Informe o apelido/nome discreto de quem solicitou.';
    if (!txt(registro.apelido)) registro.apelido = txt(registro.nome);
    if (!txt(registro.telefone) && !txt(registro.email)) return 'Informe telefone ou e-mail de contato da solicitação.';
    if (!sim(registro.consentimento_lgpd)) {
      return 'Solicitação do site só é registrada com consentimento LGPD do solicitante.';
    }
    const eMaior = maioridade(); if (eMaior) return eMaior;
    if (txt(registro.data_desejada) && !dataValida(txt(registro.data_desejada).slice(0, 10))) {
      return 'Data desejada da solicitação inválida (AAAA-MM-DD).';
    }
    if (!txt(registro.status)) registro.status = 'Novo';
    registro.resultado = 'Solicitação discreta de ' + txt(registro.apelido) + ' registrada como lead' +
      (txt(registro.data_desejada) ? ' para ' + txt(registro.data_desejada).slice(0, 10) : '') +
      ' — disponibilidade e preço são confirmados pela recepção, nada é prometido pelo site.';
    return null;
  }
  return 'Módulo inválido.';
}

function avisosMotel(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  for (const r of dados.reservas_motel || []) {
    const status = statusReservaNorm(r.status);
    const entradaDia = txt(r.entrada).slice(0, 10);
    const saidaDia = txt(r.saida).slice(0, 10);
    if (['Reservada', 'Confirmada'].includes(status) && dataValida(entradaDia)) {
      const dias = diasEntre(hoje, entradaDia);
      if (dias === 0) avisos.push({ colecao: 'reservas_motel', id: r.id, campo: 'entrada', rotulo: 'Entrada hoje',
        data: entradaDia, situacao: 'hoje',
        mensagem: 'Entrada hoje: suíte ' + (r.suite || '-') + ' às ' + (txt(r.entrada).slice(11, 16) || 'horário a confirmar') + ' (reserva ' + status + '). Prepare a suíte.' });
      else if (dias < 0) avisos.push({ colecao: 'reservas_motel', id: r.id, campo: 'entrada', rotulo: 'Entrada atrasada',
        data: entradaDia, situacao: 'vencido',
        mensagem: 'Entrada atrasada: suíte ' + (r.suite || '-') + ' era ' + entradaDia +
          ' e a reserva segue ' + status + ' (confirmar chegada ou no-show).' });
      else if (dias === 1) avisos.push({ colecao: 'reservas_motel', id: r.id, campo: 'entrada', rotulo: 'Entrada amanhã',
        data: entradaDia, situacao: 'vencendo',
        mensagem: 'Entrada amanhã: suíte ' + (r.suite || '-') + ' em ' + entradaDia + '.' });
    }
    if (status === 'Em uso' && dataValida(saidaDia)) {
      const dias = diasEntre(hoje, saidaDia);
      if (dias === 0) avisos.push({ colecao: 'reservas_motel', id: r.id, campo: 'saida', rotulo: 'Saída hoje',
        data: saidaDia, situacao: 'hoje',
        mensagem: 'Saída hoje: suíte ' + (r.suite || '-') + '. Confira frigobar/cozinha e feche a conta no caixa/PDV existente.' });
      else if (dias < 0) avisos.push({ colecao: 'reservas_motel', id: r.id, campo: 'saida', rotulo: 'Saída atrasada',
        data: saidaDia, situacao: 'vencido',
        mensagem: 'Saída atrasada: suíte ' + (r.suite || '-') + ' era ' + saidaDia + ' e segue em uso.' });
    }
  }
  for (const g of dados.governanca_motel || []) {
    if (['concluida', 'concluido', 'inspecionada', 'cancelada', 'cancelado'].includes(norm(g.status))) continue;
    if (!dataValida(g.data)) continue;
    const dias = diasEntre(hoje, txt(g.data));
    if (dias < 0) avisos.push({ colecao: 'governanca_motel', id: g.id, campo: 'data', rotulo: 'Governança atrasada',
      data: g.data, situacao: 'vencido',
      mensagem: 'Governança atrasada: ' + (g.tipo || 'limpeza') + ' da suíte ' + (g.suite || '-') + ' era ' + g.data + '.' });
    else if (dias === 0) avisos.push({ colecao: 'governanca_motel', id: g.id, campo: 'data', rotulo: 'Governança hoje',
      data: g.data, situacao: 'hoje',
      mensagem: 'Governança hoje: ' + (g.tipo || 'limpeza') + ' da suíte ' + (g.suite || '-') +
        (g.responsavel ? ' (' + g.responsavel + ')' : '') + '.' });
  }
  for (const m of dados.manutencao_motel || []) {
    if (['concluida', 'concluido', 'cancelada', 'cancelado'].includes(norm(m.status))) continue;
    const alta = norm(m.prioridade) === 'alta' || norm(m.prioridade) === 'urgente';
    const previsaoVencida = dataValida(m.previsao) && diasEntre(hoje, txt(m.previsao)) < 0;
    if (alta || previsaoVencida) {
      avisos.push({ colecao: 'manutencao_motel', id: m.id, campo: 'previsao',
        rotulo: previsaoVencida ? 'Manutenção atrasada' : 'Manutenção prioritária',
        data: txt(m.previsao), situacao: previsaoVencida ? 'vencido' : 'hoje',
        mensagem: 'Manutenção ' + (m.prioridade || 'normal') + ' aberta: ' + (m.descricao || '') +
          ' — ' + (m.suite || m.local || '-') +
          (previsaoVencida ? ' (previsão vencida em ' + m.previsao + ')' : '') + '.' });
    }
  }
  // Evento adulto: aviso generico, sem nome do evento nem participante.
  // So aparece para quem ja recebe a colecao filtrada (equipe autorizada).
  const eventosHoje = new Set((dados.eventos_adultos_motel || [])
    .filter(r => participanteAtivo(r) && dataValida(r.data) && diasEntre(hoje, txt(r.data)) === 0)
    .map(r => norm(r.evento) + '|' + txt(r.data)));
  for (const chave of eventosHoje) {
    avisos.push({ colecao: 'eventos_adultos_motel', id: chave, campo: 'data', rotulo: 'Evento adulto hoje',
      data: hoje, situacao: 'hoje',
      mensagem: 'Evento adulto hoje (somente adultos com consentimento): equipe autorizada confere a lista restrita.' });
  }
  for (const f of dados.fidelidade_motel || []) {
    if (!dataValida(f.vencimento)) continue;
    const dias = diasEntre(hoje, txt(f.vencimento));
    if (dias < 0) avisos.push({ colecao: 'fidelidade_motel', id: f.id, campo: 'vencimento', rotulo: 'Fidelidade vencida',
      data: f.vencimento, situacao: 'vencido',
      mensagem: 'Pontos de fidelidade do cliente ' + (f.cliente_id || '') + ' venceram em ' + f.vencimento + '.' });
    else if (dias <= 30) avisos.push({ colecao: 'fidelidade_motel', id: f.id, campo: 'vencimento', rotulo: 'Fidelidade vencendo',
      data: f.vencimento, situacao: 'vencendo',
      mensagem: 'Pontos de fidelidade do cliente ' + (f.cliente_id || '') + ' vencem em ' + f.vencimento +
        ' (' + dias + ' dia(s)).' });
  }
  for (const l of dados.leads_motel || []) {
    if (norm(l.status) === 'novo') {
      avisos.push({ colecao: 'leads_motel', id: l.id, campo: 'status', rotulo: 'Solicitação do site',
        data: txt(l.data_desejada).slice(0, 10), situacao: 'hoje',
        mensagem: 'Solicitação discreta do site aguardando retorno: ' + (l.apelido || l.nome || '') +
          (l.data_desejada ? ' para ' + txt(l.data_desejada).slice(0, 10) : '') +
          ' (confirmar disponibilidade/preço na recepção).' });
    }
  }
  return avisos;
}

// Resumo do dia/mes (padrao Resort): ocupacao, entradas/saidas,
// receita do mes e ticket medio so dos registros reais cadastrados.
function resumoMotel(dados, hojeISO) {
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  const mes = hoje.slice(0, 7);
  const suites = (dados.suites_motel || []).filter(u => !['bloqueada', 'manutencao'].includes(norm(u.status)));
  const reservas = dados.reservas_motel || [];
  const ocupadas = new Set(reservas.filter(r => statusReservaNorm(r.status) === 'Em uso')
    .map(r => String(r.suite_id || r.suite || r.id)));
  const doMes = reservas.filter(r => txt(r.entrada).slice(0, 7) === mes &&
    ['Confirmada', 'Em uso', 'Finalizada'].includes(statusReservaNorm(r.status)));
  const receitaMes = arred(doMes.reduce((t, r) => t + (num(r.valor_total) || 0), 0));
  return {
    data: hoje, suites_total: suites.length, suites_ocupadas_agora: ocupadas.size,
    ocupacao_pct: suites.length ? arred(ocupadas.size * 100 / suites.length) : null,
    entradas_hoje: reservas.filter(r => ['Reservada', 'Confirmada'].includes(statusReservaNorm(r.status)) && txt(r.entrada).slice(0, 10) === hoje).length,
    saidas_hoje: reservas.filter(r => statusReservaNorm(r.status) === 'Em uso' && txt(r.saida).slice(0, 10) === hoje).length,
    reservas_mes: doMes.length, receita_reservas_mes: receitaMes,
    ticket_medio_mes: doMes.length ? arred(receitaMes / doMes.length) : null,
    governanca_pendente_hoje: (dados.governanca_motel || []).filter(g => txt(g.data) === hoje &&
      !['concluida', 'concluido', 'inspecionada', 'cancelada', 'cancelado'].includes(norm(g.status))).length,
    manutencao_aberta: (dados.manutencao_motel || []).filter(m =>
      !['concluida', 'concluido', 'cancelada', 'cancelado'].includes(norm(m.status))).length,
    leads_novos: (dados.leads_motel || []).filter(l => norm(l.status) === 'novo').length,
    // Contagem so chega a quem recebe a colecao (equipe autorizada);
    // cliente/equipe nao autorizada recebem a colecao vazia = 0.
    participantes_eventos_hoje: (dados.eventos_adultos_motel || [])
      .filter(r => participanteAtivo(r) && txt(r.data) === hoje).length,
    fonte: 'registros reais do motel; ocupacao = suites em uso agora / suites disponiveis'
  };
}
function paginarMotel(lista, query) {
  const q = query || {};
  let itens = lista.slice();
  const de = txt(q.de), ate = txt(q.ate);
  if (de || ate) itens = itens.filter(r => {
    const d = txt(r.data || r.entrada || r.criado_em).slice(0, 10);
    return (!de || d >= de) && (!ate || d <= ate);
  });
  const total = itens.length;
  const porPagina = Math.min(200, Math.max(1, parseInt(q.por_pagina || q.limite || '50', 10) || 50));
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const pagina = Math.min(paginas, Math.max(1, parseInt(q.pagina || '1', 10) || 1));
  return { itens: itens.slice((pagina - 1) * porPagina, pagina * porPagina),
    paginacao: { total, pagina, por_pagina: porPagina, paginas } };
}

function registrarMotel(app, contexto) {
  function empresaDoMotel(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Motel luxo. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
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
    const saida = filtrarDadosMotel(req, dados);
    const corpo = { sucesso: true, segmento: SEGMENTO, dados: saida,
      resumo: resumoMotel(saida), avisos: avisosMotel(saida) };
    const texto = JSON.stringify(corpo);
    const etag = '"' + crypto.createHash('sha1').update(texto).digest('hex') + '"';
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    if (req.method === 'GET' && txt(req.headers && req.headers['if-none-match']) === etag) {
      return res.status(304).end();
    }
    res.type('application/json').send(texto);
  }

  app.get('/api/v2/motel', (req, res) => {
    try {
      const empresaId = empresaDoMotel(req, res);
      if (!empresaId) return;
      if (!podeColecaoMotel(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para o Motel.' });
      }
      const dados = lerDados(empresaId);
      const q = req.query || {};
      if (txt(q.colecao)) {
        if (!COLECOES.includes(txt(q.colecao))) {
          return res.status(400).json({ sucesso: false, erro: 'Coleção inválida.' });
        }
        const filtrados = filtrarDadosMotel(req, dados);
        const pagina = paginarMotel(filtrados[txt(q.colecao)] || [], q);
        return res.json({ sucesso: true, segmento: SEGMENTO, colecao: txt(q.colecao),
          dados: pagina.itens, paginacao: pagina.paginacao, resumo: resumoMotel(filtrados) });
      }
      if (txt(q.resumo) === '1') {
        const filtrados = filtrarDadosMotel(req, dados);
        return res.json({ sucesso: true, segmento: SEGMENTO, resumo: resumoMotel(filtrados),
          avisos: avisosMotel(filtrados) });
      }
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar o Motel agora.' }); }
  });

  app.post('/api/v2/motel/salvar', (req, res) => {
    try {
      const empresaId = empresaDoMotel(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoMotel(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função do Motel.' });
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
      // Edicao parcial de participante (ex.: revogar) herda o registro
      // atual antes de validar, para nao exigir recadastrar tudo.
      const base = idx >= 0 ? { ...dados[colecao][idx], ...registro } : registro;
      const erro = validarRegistroMotel(colecao, base, dados, { vendasExistentes: vendasDoPdv(empresaId) });
      if (erro) return res.status(400).json({ sucesso: false, erro });
      base.atualizado_em = contexto.agora();
      base.atualizado_por = (req.usuario && (req.usuario.nome || req.usuario.matricula)) || '';
      if (idx >= 0) dados[colecao][idx] = base;
      else { base.criado_em = contexto.agora(); dados[colecao].push(base); }
      { const alvoIntegracao = dados[colecao].find(r => String(r.id) === String(base.id));
        if (alvoIntegracao) integrarSalvar(contexto, empresaId, SEGMENTO, colecao, alvoIntegracao, dados); }
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar agora. Nada foi gravado.' }); }
  });

  app.post('/api/v2/motel/excluir', (req, res) => {
    try {
      const empresaId = empresaDoMotel(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoMotel(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função do Motel.' });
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

  // Solicitacao discreta pelo site: lead so com consentimento LGPD e
  // maioridade declarada. Nao confirma disponibilidade nem preco, e
  // nunca menciona evento adulto/participante.
  app.post('/api/v2/motel/reserva-site', (req, res) => {
    try {
      const empresaId = empresaDoMotel(req, res);
      if (!empresaId) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const registro = {
        id: 'lead-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        apelido: txt(b.apelido || b.nome).slice(0, 160),
        telefone: txt(b.telefone).slice(0, 40),
        email: txt(b.email).slice(0, 160),
        data_desejada: txt(b.data_desejada).slice(0, 10),
        tipo_suite: txt(b.tipo_suite).slice(0, 120),
        tipo: txt(b.tipo).slice(0, 60),
        observacoes: txt(b.observacoes).slice(0, 500),
        maioridade_declarada: sim(b.maioridade_declarada) ? 'Sim' : 'Não',
        consentimento_lgpd: sim(b.consentimento_lgpd) ? 'Sim' : 'Não',
        origem: 'site-reserva',
        status: 'Novo'
      };
      const dados = lerDados(empresaId);
      const erro = validarRegistroMotel('leads_motel', registro, dados, {});
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const duplicado = dados.leads_motel.some(l => norm(l.status) === 'novo' &&
        ((registro.telefone && txt(l.telefone) === registro.telefone) ||
          (registro.email && txt(l.email).toLowerCase() === registro.email.toLowerCase())) &&
        txt(l.data_desejada) === registro.data_desejada);
      if (!duplicado) {
        registro.criado_em = contexto.agora();
        integrarSalvar(contexto, empresaId, SEGMENTO, 'leads_motel', registro, dados);
        dados.leads_motel.push(registro);
        contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      }
      res.json({ sucesso: true, lead_registrado: true, ja_registrado: duplicado,
        mensagem: 'Solicitação registrada com discrição. A recepção confirma disponibilidade e preço pelo contato informado — nada está reservado ainda.' });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível registrar a solicitação agora.' }); }
  });
}

module.exports = {
  registrarMotel, COLECOES, validarRegistroMotel,
  filtrarDadosMotel, podeColecaoMotel, podeEventosAdultos,
  avisosMotel, resumoMotel, paginarMotel
};
