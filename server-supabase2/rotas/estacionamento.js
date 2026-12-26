'use strict';

// Estacionamento (Leandro, 2026-12-26, apos Resort): vagas/setores
// (carro/moto, coberta/descoberta, PCD/idoso), tarifas hora/fracao/
// diaria/pernoite/mensalista so cadastradas, clientes/mensalistas,
// veiculos por placa, entrada/saida com ticket e calculo por tempo,
// patio/ocupacao, reservas, convenios/validacao (shopping/empresa),
// avarias/checklist de entrada, objetos esquecidos, mensalidade/
// fidelidade, venda vinculada ao caixa/PDV existente (sem duplicar),
// comissao e avisos de lotacao/mensalidade/veiculo esquecido. Site:
// area do cliente so com os dados dele e solicitacao/reserva como lead
// so com consentimento LGPD — vaga e preco nunca sao inventados nem
// confirmados pelo site. Funcao nova: nasce no server-supabase2.
// Dados reais, nada forcado.

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'estacionamento';
const COLECOES = [
  'vagas_est', 'tarifas_est', 'clientes_est', 'veiculos_est', 'tickets_est',
  'reservas_est', 'convenios_est', 'avarias_est', 'objetos_est',
  'mensalidades_est', 'vendas_est', 'comissoes_est', 'leads_est'
];

const ESCRITA = {
  'gerente-estacionamento': null,
  'operador-estacionamento': ['vagas_est', 'tarifas_est', 'clientes_est', 'veiculos_est',
    'tickets_est', 'reservas_est', 'convenios_est', 'avarias_est', 'objetos_est',
    'mensalidades_est', 'vendas_est', 'leads_est'],
  atendente: ['clientes_est', 'veiculos_est', 'tickets_est', 'reservas_est', 'leads_est'],
  manobrista: ['tickets_est', 'avarias_est', 'objetos_est', 'veiculos_est'],
  'caixa-estacionamento': ['clientes_est', 'tickets_est', 'mensalidades_est', 'vendas_est'],
  caixa: ['vendas_est', 'tickets_est'],
  financeiro: ['tarifas_est', 'convenios_est', 'mensalidades_est', 'vendas_est', 'comissoes_est'],
  'cliente-estacionamento': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-estacionamento', 'operador-estacionamento', 'atendente',
  'manobrista', 'caixa-estacionamento', 'caixa', 'financeiro', 'vendedor', 'supervisor'];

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
// Aceita AAAA-MM-DDTHH:MM(:SS) ou AAAA-MM-DD HH:MM ou so a data.
function dataHoraMs(s) {
  const v = txt(s).replace(' ', 'T');
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(v)) return NaN;
  const ms = Date.parse(v.length === 10 ? v + 'T00:00:00Z' : v + (v.length === 16 ? ':00Z' : 'Z'));
  return Number.isFinite(ms) ? ms : NaN;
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
function statusTicketNorm(v) {
  const mapa = { dentro: 'Dentro', estacionado: 'Dentro', aberto: 'Dentro', saiu: 'Saiu',
    finalizado: 'Saiu', fechado: 'Saiu', cancelado: 'Cancelado', cancelada: 'Cancelado' };
  return mapa[norm(v)] || '';
}
function statusReservaNorm(v) {
  const mapa = { reservada: 'Reservada', reservado: 'Reservada', confirmada: 'Confirmada',
    confirmado: 'Confirmada', utilizada: 'Utilizada', cancelada: 'Cancelada',
    cancelado: 'Cancelada', noshow: 'No-show' };
  return mapa[norm(v)] || '';
}

function podeColecaoEstacionamento(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'cliente-estacionamento';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Cliente (login pela matricula_acesso) so ve os dados dele; vagas,
// tarifas e convenios sao catalogo com preco cadastrado; comissoes e
// leads do site nao vao para a area do cliente.
function filtrarDadosEstacionamento(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'cliente-estacionamento') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const clientes = (dados.clientes_est || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(clientes.map(r => String(r.id)));
  const veiculos = (dados.veiculos_est || []).filter(r => ids.has(String(r.cliente_id || '')));
  const placas = new Set(veiculos.map(r => norm(r.placa)));
  const meu = r => ids.has(String(r.cliente_id || '')) ||
    (mat && txt(r.cliente_matricula).toLowerCase() === mat) ||
    (txt(r.placa) && placas.has(norm(r.placa)));
  for (const c of COLECOES) {
    if (c === 'clientes_est') saida[c] = clientes.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (c === 'veiculos_est') saida[c] = veiculos.map(r => ({ ...r }));
    else if (['vagas_est', 'tarifas_est', 'convenios_est'].includes(c)) {
      saida[c] = (dados[c] || []).map(r => { const x = { ...r }; delete x.custo; return x; });
    } else if (['tickets_est', 'reservas_est', 'avarias_est', 'objetos_est',
      'mensalidades_est', 'vendas_est'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => {
        const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x;
      });
    } else saida[c] = [];
  }
  return saida;
}

// extras: { vendasExistentes: [ids/numeros das vendas do PDV] }
function validarRegistroEstacionamento(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado neste estacionamento. Edite o registro existente em vez de duplicar.' : null;
  };
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const clienteExiste = (obrigatorio) => {
    if (!txt(registro.cliente_id)) return obrigatorio ? 'Informe o ID do cliente (cadastre em Clientes/mensalistas).' : null;
    const c = porId('clientes_est', registro.cliente_id);
    if (!c) return 'Cliente não encontrado neste estacionamento. Confira o ID em Clientes/mensalistas.';
    if (!txt(registro.cliente)) registro.cliente = c.nome || '';
    return null;
  };
  const veiculoExiste = (obrigatorio) => {
    if (!txt(registro.veiculo_id)) return obrigatorio ? 'Informe o ID do veículo (cadastre em Veículos).' : null;
    const v = porId('veiculos_est', registro.veiculo_id);
    if (!v) return 'Veículo não encontrado neste estacionamento. Confira o ID em Veículos.';
    if (!txt(registro.placa)) registro.placa = v.placa || '';
    if (!txt(registro.cliente_id) && txt(v.cliente_id)) registro.cliente_id = String(v.cliente_id);
    return null;
  };
  const vagaExiste = (obrigatorio) => {
    if (!txt(registro.vaga_id)) return obrigatorio ? 'Informe o ID da vaga (cadastre em Vagas/setores).' : null;
    const v = porId('vagas_est', registro.vaga_id);
    if (!v) return 'Vaga não encontrada neste estacionamento. Confira o ID em Vagas/setores.';
    if (!txt(registro.vaga)) registro.vaga = v.codigo || v.nome || '';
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
  for (const campo of ['data', 'vencimento', 'inicio', 'fim', 'nascimento', 'validade_inicio', 'validade_fim']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };

  if (colecao === 'vagas_est') {
    if (!txt(registro.codigo) && !txt(registro.nome)) return 'Informe o código/nome da vaga (ex.: A-01, Moto 12, PCD-02).';
    const e = dup('codigo', 'Código da vaga') || dup('nome', 'Vaga'); if (e) return e;
    if (!txt(registro.tipo_veiculo)) registro.tipo_veiculo = 'Carro';
    if (!txt(registro.cobertura)) registro.cobertura = 'Descoberta';
    if (!txt(registro.acessibilidade)) registro.acessibilidade = 'Geral';
    if (!txt(registro.status)) registro.status = 'Livre';
    registro.resultado = 'Vaga ' + (txt(registro.codigo) || txt(registro.nome)) +
      (txt(registro.setor) ? ' (setor ' + txt(registro.setor) + ')' : '') + ' para ' +
      txt(registro.tipo_veiculo) + ', ' + txt(registro.cobertura).toLowerCase() +
      (norm(registro.acessibilidade) !== 'geral' ? ', ' + txt(registro.acessibilidade) : '') +
      ' — ' + txt(registro.status) + '.';
    return null;
  }
  if (colecao === 'tarifas_est') {
    if (!txt(registro.nome) && !txt(registro.tipo)) {
      return 'Informe o nome/tipo da tarifa (Hora, Fração, Diária, Pernoite ou Mensalista).';
    }
    const e = dup('nome', 'Tarifa'); if (e) return e;
    const valor = num(registro.valor);
    if (valor === null) return 'Informe o valor cadastrado da tarifa — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor < 0) return 'Valor da tarifa inválido (não pode ser negativo).';
    const fracao = inteiro(registro.fracao_minutos);
    if (fracao !== null && (!Number.isFinite(fracao) || fracao <= 0)) return 'Fração (minutos) precisa ser maior que zero.';
    if (norm(registro.tipo) === 'fracao' && fracao === null) {
      return 'Tarifa por fração precisa dos minutos da fração (ex.: 15 ou 30).';
    }
    const tolerancia = inteiro(registro.tolerancia_minutos);
    if (tolerancia !== null && (!Number.isFinite(tolerancia) || tolerancia < 0)) return 'Tolerância (minutos) inválida.';
    const teto = num(registro.teto_diaria);
    if (teto !== null && (!Number.isFinite(teto) || teto < 0)) return 'Teto da diária inválido.';
    registro.resultado = 'Tarifa ' + (txt(registro.nome) || txt(registro.tipo)) + ' de R$ ' +
      valor.toFixed(2) + (txt(registro.tipo) ? ' (' + txt(registro.tipo) + ')' : '') +
      (fracao !== null ? ' a cada ' + fracao + ' min' : '') +
      (tolerancia ? ', tolerância de ' + tolerancia + ' min' : '') +
      (teto ? ', teto diário de R$ ' + teto.toFixed(2) : '') + ' cadastrada.';
    return null;
  }
  if (colecao === 'clientes_est') {
    if (!txt(registro.nome)) return 'Informe o nome do cliente/mensalista.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do cliente precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do cliente') || dup('matricula_acesso', 'Matrícula de acesso do cliente');
    if (e) return e;
    if (!txt(registro.tipo)) registro.tipo = 'Avulso';
    registro.resultado = 'Cliente ' + txt(registro.nome) + ' (' + txt(registro.tipo) + ') cadastrado no estacionamento.';
    return null;
  }
  if (colecao === 'veiculos_est') {
    const e = clienteExiste(false); if (e) return e;
    if (!txt(registro.placa)) return 'Informe a placa do veículo.';
    const d = dup('placa', 'Placa'); if (d) return d;
    if (!txt(registro.tipo)) registro.tipo = 'Carro';
    registro.resultado = 'Veículo ' + txt(registro.placa).toUpperCase() +
      (txt(registro.modelo) ? ' (' + txt(registro.modelo) + ')' : '') + ', ' + txt(registro.tipo) +
      (txt(registro.cliente) ? ', de ' + txt(registro.cliente) : '') + ' cadastrado.';
    return null;
  }
  if (colecao === 'tickets_est') {
    let e = veiculoExiste(false); if (e) return e;
    e = clienteExiste(false); if (e) return e;
    e = vagaExiste(false); if (e) return e;
    if (!txt(registro.placa)) return 'Informe a placa do veículo do ticket (entrada/saída).';
    registro.placa = txt(registro.placa).toUpperCase();
    const entradaMs = dataHoraMs(registro.entrada);
    if (!Number.isFinite(entradaMs)) return 'Informe a entrada do veículo (AAAA-MM-DDTHH:MM).';
    const status = statusTicketNorm(registro.status || (txt(registro.saida) ? 'Saiu' : 'Dentro'));
    if (!status) return 'Status do ticket inválido: Dentro, Saiu ou Cancelado.';
    registro.status = status;
    // Conflito: mesma placa ou mesma vaga ja dentro do patio.
    if (status === 'Dentro') {
      const mesmaPlaca = existentes.find(r => String(r.id) !== String(registro.id || '') &&
        statusTicketNorm(r.status) === 'Dentro' && norm(r.placa) === norm(registro.placa));
      if (mesmaPlaca) {
        return 'Conflito de pátio: a placa ' + registro.placa + ' já está dentro (ticket desde ' +
          txt(mesmaPlaca.entrada) + '). Registre a saída antes de uma nova entrada.';
      }
      if (txt(registro.vaga_id)) {
        const mesmaVaga = existentes.find(r => String(r.id) !== String(registro.id || '') &&
          statusTicketNorm(r.status) === 'Dentro' && String(r.vaga_id || '') === txt(registro.vaga_id));
        if (mesmaVaga) {
          return 'Conflito de vaga: a vaga ' + (txt(registro.vaga) || '') + ' já está ocupada pela placa ' +
            txt(mesmaVaga.placa) + '. Escolha outra vaga.';
        }
      }
    }
    let tarifa = null;
    if (txt(registro.tarifa_id)) {
      tarifa = porId('tarifas_est', registro.tarifa_id);
      if (!tarifa) return 'Tarifa não encontrada neste estacionamento. Confira o ID em Tarifas.';
      if (!txt(registro.tarifa)) registro.tarifa = tarifa.nome || tarifa.tipo || '';
    }
    let convenio = null;
    if (txt(registro.convenio_id)) {
      convenio = porId('convenios_est', registro.convenio_id);
      if (!convenio) return 'Convênio não encontrado neste estacionamento. Confira o ID em Convênios/validação.';
      if (!txt(registro.convenio)) registro.convenio = convenio.nome || '';
    }
    if (status === 'Saiu' || txt(registro.saida)) {
      const saidaMs = dataHoraMs(registro.saida);
      if (!Number.isFinite(saidaMs)) return 'Informe a saída do veículo (AAAA-MM-DDTHH:MM) para fechar o ticket.';
      if (saidaMs < entradaMs) return 'Saída precisa ser depois da entrada.';
      registro.status = 'Saiu';
      const minutos = Math.round((saidaMs - entradaMs) / 60000);
      registro.tempo_minutos = String(minutos);
      // Mensalidade ativa do cliente cobre a estadia: valor zero declarado.
      const diaSaida = txt(registro.saida).slice(0, 10);
      const mensalidade = txt(registro.cliente_id)
        ? (dados.mensalidades_est || []).find(m => String(m.cliente_id || '') === txt(registro.cliente_id) &&
            ['ativa', 'ativo', 'paga', 'pago'].includes(norm(m.status)) &&
            (!dataValida(m.inicio) || txt(m.inicio) <= diaSaida) &&
            dataValida(m.vencimento) && txt(m.vencimento) >= diaSaida)
        : null;
      const totalInformado = num(registro.valor_total);
      if (totalInformado !== null && (!Number.isFinite(totalInformado) || totalInformado < 0)) {
        return 'Valor total do ticket inválido.';
      }
      if (mensalidade && totalInformado === null) {
        registro.valor_bruto = '0';
        registro.valor_total = '0';
        registro.valor_fonte = 'incluído na mensalidade ativa (vence ' + txt(mensalidade.vencimento) + ')';
      } else if (tarifa && num(tarifa.valor) !== null) {
        const tolerancia = inteiro(tarifa.tolerancia_minutos) || 0;
        const cobravel = Math.max(0, minutos - tolerancia);
        const tipo = norm(tarifa.tipo || tarifa.nome);
        let unidades = 0;
        let unidade = 'hora(s)';
        if (cobravel > 0) {
          if (tipo.includes('fracao')) {
            const fracao = inteiro(tarifa.fracao_minutos) || 30;
            unidades = Math.ceil(cobravel / fracao); unidade = 'fração(ões) de ' + fracao + ' min';
          } else if (tipo.includes('diaria') || tipo.includes('pernoite')) {
            unidades = Math.ceil(cobravel / 1440); unidade = 'diária(s)/pernoite(s)';
          } else if (tipo.includes('mensal')) {
            unidades = 1; unidade = 'mensalidade';
          } else {
            unidades = Math.ceil(cobravel / 60); unidade = 'hora(s)';
          }
        }
        let bruto = arred(unidades * num(tarifa.valor));
        const teto = num(tarifa.teto_diaria);
        if (teto !== null && teto > 0 && cobravel > 0) {
          const dias = Math.max(1, Math.ceil(cobravel / 1440));
          bruto = Math.min(bruto, arred(teto * dias));
        }
        registro.unidades_cobradas = String(unidades);
        registro.unidade_cobranca = unidade;
        registro.valor_bruto = String(bruto);
        let pctConvenio = num(registro.desconto_percentual);
        if (pctConvenio === null && convenio) pctConvenio = num(convenio.desconto_percentual);
        if (pctConvenio !== null && (!Number.isFinite(pctConvenio) || pctConvenio < 0 || pctConvenio > 100)) {
          return 'Desconto do convênio entre 0 e 100% (só o cadastrado/informado).';
        }
        let descontoValor = num(registro.desconto);
        if (descontoValor !== null && (!Number.isFinite(descontoValor) || descontoValor < 0)) return 'Desconto do ticket inválido.';
        if (descontoValor === null) descontoValor = 0;
        const total = arred(bruto * (1 - (pctConvenio || 0) / 100) - descontoValor);
        if (total < 0) return 'Desconto maior que o valor do tempo estacionado: o total não pode ficar negativo.';
        if (pctConvenio) registro.desconto_percentual = String(pctConvenio);
        registro.desconto = String(arred(descontoValor));
        registro.valor_total = String(total);
        registro.valor_fonte = minutos + ' min' + (tolerancia ? ' − tolerância de ' + tolerancia + ' min' : '') +
          ' = ' + unidades + ' ' + unidade + ' × tarifa cadastrada' +
          (pctConvenio ? ' − ' + pctConvenio + '% do convênio ' + (txt(registro.convenio) || '') : '') +
          (descontoValor > 0 ? ' − desconto informado' : '');
      } else if (totalInformado !== null) {
        registro.valor_total = String(arred(totalInformado));
        registro.valor_fonte = 'total informado (' + minutos + ' min estacionado)';
      } else {
        return 'Feche o ticket com uma tarifa cadastrada ou informe o valor total — nenhum preço é inventado.';
      }
      e = comissao(); if (e) return e;
      e = pdvConfere(); if (e) return e;
      registro.resultado = 'Ticket ' + registro.placa + ': entrada ' + txt(registro.entrada) +
        ', saída ' + txt(registro.saida) + ' (' + minutos + ' min), total R$ ' +
        num(registro.valor_total).toFixed(2) + ' (' + registro.valor_fonte + ')' +
        (txt(registro.vaga) ? ', vaga ' + txt(registro.vaga) : '') + '.';
      return null;
    }
    registro.resultado = 'Entrada registrada: placa ' + registro.placa + ' em ' + txt(registro.entrada) +
      (txt(registro.vaga) ? ', vaga ' + txt(registro.vaga) : '') +
      (txt(registro.tarifa) ? ', tarifa ' + txt(registro.tarifa) : '') + ' — veículo no pátio.';
    return null;
  }
  if (colecao === 'reservas_est') {
    let e = clienteExiste(false); if (e) return e;
    e = veiculoExiste(false); if (e) return e;
    e = vagaExiste(false); if (e) return e;
    if (!txt(registro.cliente_id) && !txt(registro.nome) && !txt(registro.placa)) {
      return 'Informe o cliente, o nome ou a placa da reserva de vaga.';
    }
    const inicioMs = dataHoraMs(registro.inicio_reserva || registro.data);
    const fimMs = dataHoraMs(registro.fim_reserva || registro.fim);
    if (!Number.isFinite(inicioMs)) return 'Informe o início da reserva (AAAA-MM-DDTHH:MM).';
    if (txt(registro.fim_reserva || registro.fim) && !Number.isFinite(fimMs)) return 'Fim da reserva inválido (AAAA-MM-DDTHH:MM).';
    if (Number.isFinite(fimMs) && fimMs <= inicioMs) return 'Fim da reserva precisa ser depois do início.';
    const status = statusReservaNorm(registro.status || 'Reservada');
    if (!status) return 'Status da reserva inválido: Reservada, Confirmada, Utilizada, Cancelada ou No-show.';
    registro.status = status;
    if (['Reservada', 'Confirmada'].includes(status) && txt(registro.vaga_id) && Number.isFinite(fimMs)) {
      const conflito = existentes.find(r => String(r.id) !== String(registro.id || '') &&
        String(r.vaga_id || '') === txt(registro.vaga_id) &&
        ['Reservada', 'Confirmada'].includes(statusReservaNorm(r.status)) &&
        Number.isFinite(dataHoraMs(r.inicio_reserva || r.data)) &&
        Number.isFinite(dataHoraMs(r.fim_reserva || r.fim)) &&
        inicioMs < dataHoraMs(r.fim_reserva || r.fim) &&
        dataHoraMs(r.inicio_reserva || r.data) < fimMs);
      if (conflito) {
        return 'Conflito de reserva: a vaga ' + (txt(registro.vaga) || '') + ' já está reservada de ' +
          txt(conflito.inicio_reserva || conflito.data) + ' a ' + txt(conflito.fim_reserva || conflito.fim) +
          '. Escolha outra vaga ou horário.';
      }
    }
    const erroValor = naoNegativo('valor_total', 'Valor da reserva'); if (erroValor) return erroValor;
    registro.resultado = 'Reserva de vaga' + (txt(registro.vaga) ? ' ' + txt(registro.vaga) : '') +
      ' para ' + (txt(registro.cliente) || txt(registro.nome) || txt(registro.placa) || '-') +
      ' de ' + txt(registro.inicio_reserva || registro.data) +
      (txt(registro.fim_reserva || registro.fim) ? ' a ' + txt(registro.fim_reserva || registro.fim) : '') +
      ' (' + status + ').';
    return null;
  }
  if (colecao === 'convenios_est') {
    if (!txt(registro.nome)) return 'Informe o nome do convênio (ex.: Shopping Central, Empresa Parceira).';
    const e = dup('nome', 'Convênio'); if (e) return e;
    const pct = num(registro.desconto_percentual);
    const horas = num(registro.validacao_horas);
    if (pct === null && horas === null && num(registro.valor_validacao) === null) {
      return 'Informe o benefício cadastrado do convênio: desconto %, horas validadas ou valor de validação.';
    }
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Desconto do convênio entre 0 e 100%.';
    if (horas !== null && (!Number.isFinite(horas) || horas < 0)) return 'Horas validadas do convênio inválidas.';
    const erroValor = naoNegativo('valor_validacao', 'Valor de validação'); if (erroValor) return erroValor;
    if (!txt(registro.tipo)) registro.tipo = 'Outro';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Convênio ' + txt(registro.nome) + ' (' + txt(registro.tipo) + ')' +
      (pct !== null ? ': ' + pct + '% de desconto' : '') +
      (horas !== null ? ', valida ' + horas + ' hora(s)' : '') +
      (num(registro.valor_validacao) !== null ? ', validação de R$ ' + num(registro.valor_validacao).toFixed(2) : '') +
      ' cadastrado.';
    return null;
  }
  if (colecao === 'avarias_est') {
    const e = veiculoExiste(false); if (e) return e;
    if (!txt(registro.placa) && !txt(registro.ticket_id)) return 'Informe a placa ou o ticket da avaria/checklist de entrada.';
    if (!txt(registro.descricao) && !txt(registro.checklist)) {
      return 'Descreva a avaria ou o checklist de entrada (lataria, vidros, pneus, interior, combustível, km).';
    }
    if (!txt(registro.status)) registro.status = 'Registrada';
    registro.resultado = 'Avaria/checklist de entrada' + (txt(registro.placa) ? ' da placa ' + txt(registro.placa).toUpperCase() : '') +
      ': ' + (txt(registro.descricao) || txt(registro.checklist)) +
      (txt(registro.responsavel) ? ' (registrado por ' + txt(registro.responsavel) + ')' : '') + '.';
    return null;
  }
  if (colecao === 'objetos_est') {
    const e = veiculoExiste(false); if (e) return e;
    if (!txt(registro.descricao)) return 'Descreva o objeto esquecido (ex.: guarda-chuva preto, documento).';
    if (!txt(registro.status)) registro.status = 'Guardado';
    if (norm(registro.status) === 'devolvido' && !txt(registro.entregue_para)) {
      return 'Objeto devolvido precisa de quem recebeu (entregue para).';
    }
    registro.resultado = 'Objeto esquecido ' + txt(registro.status).toLowerCase() + ': ' + txt(registro.descricao) +
      (txt(registro.placa) ? ' (placa ' + txt(registro.placa).toUpperCase() + ')' : '') +
      (txt(registro.local_guardado) ? ', guardado em ' + txt(registro.local_guardado) : '') +
      (txt(registro.entregue_para) ? ', entregue para ' + txt(registro.entregue_para) : '') + '.';
    return null;
  }
  if (colecao === 'mensalidades_est') {
    let e = clienteExiste(true); if (e) return e;
    e = veiculoExiste(false); if (e) return e;
    if (!txt(registro.plano)) return 'Informe o plano da mensalidade (ex.: Mensalista carro coberto).';
    const valor = num(registro.valor);
    if (valor === null) return 'Informe o valor cadastrado da mensalidade — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor < 0) return 'Valor da mensalidade inválido.';
    if (!dataValida(registro.vencimento)) return 'Informe o vencimento da mensalidade (AAAA-MM-DD).';
    if (dataValida(registro.inicio) && txt(registro.vencimento) < txt(registro.inicio)) {
      return 'Vencimento da mensalidade precisa ser depois do início.';
    }
    if (!txt(registro.status)) registro.status = 'Ativa';
    const pontos = num(registro.pontos_fidelidade);
    const resgatados = num(registro.pontos_resgatados);
    if (pontos !== null && (!Number.isFinite(pontos) || pontos < 0)) return 'Pontos de fidelidade inválidos.';
    if (resgatados !== null && (!Number.isFinite(resgatados) || resgatados < 0)) return 'Pontos resgatados inválidos.';
    if (pontos !== null && resgatados !== null && resgatados > pontos) {
      return 'Pontos resgatados (' + resgatados + ') acima do saldo (' + pontos + '). Confira a fidelidade.';
    }
    if (pontos !== null) registro.saldo_pontos = String(arred(pontos - (resgatados || 0)));
    registro.resultado = 'Mensalidade ' + txt(registro.plano) + ' de ' + (txt(registro.cliente) || '-') +
      ' por R$ ' + valor.toFixed(2) + ' (valor cadastrado), vence em ' + txt(registro.vencimento) +
      ' (' + txt(registro.status) + ')' +
      (registro.saldo_pontos ? '; fidelidade com saldo de ' + registro.saldo_pontos + ' ponto(s)' : '') + '.';
    return null;
  }
  if (colecao === 'vendas_est') {
    let e = clienteExiste(false); if (e) return e;
    let ticket = null;
    if (txt(registro.ticket_id)) {
      ticket = porId('tickets_est', registro.ticket_id);
      if (!ticket) return 'Ticket não encontrado neste estacionamento. Confira o ID em Entrada/saída.';
      if (!txt(registro.placa)) registro.placa = ticket.placa || '';
      if (!txt(registro.cliente_id) && txt(ticket.cliente_id)) registro.cliente_id = String(ticket.cliente_id);
      if (num(registro.valor_total) === null && num(ticket.valor_total) !== null) {
        registro.valor_total = String(arred(num(ticket.valor_total)));
        registro.valor_fonte = 'total do ticket ' + (ticket.placa || '');
      }
    }
    if (!txt(registro.ticket_id) && !txt(registro.descricao)) return 'Informe o ticket ou a descrição da venda.';
    const valor = num(registro.valor_total);
    if (valor === null) return 'Informe o valor da venda ou vincule o ticket fechado com total — nenhum preço é inventado.';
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
  if (colecao === 'comissoes_est') {
    if (!txt(registro.responsavel)) return 'Informe o responsável da comissão (operador/caixa/manobrista).';
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão entre 0 e 100% (só a informada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const vendas = (dados.vendas_est || []).filter(r =>
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === txt(registro.periodo) &&
        !['cancelada', 'cancelado'].includes(norm(r.status)));
      const ticketsComVenda = new Set(vendas.map(r => txt(r.ticket_id)).filter(Boolean));
      const tickets = (dados.tickets_est || []).filter(r =>
        !ticketsComVenda.has(txt(r.id)) &&
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.saida).slice(0, 7) === txt(registro.periodo) &&
        statusTicketNorm(r.status) === 'Saiu');
      realizado = [...vendas, ...tickets].reduce((s, r) => s + (num(r.valor_total) || 0), 0);
      fonte = 'somado das vendas/tickets fechados do responsável no período';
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
  if (colecao === 'leads_est') {
    if (!txt(registro.nome)) return 'Informe o nome de quem solicitou a vaga/mensalidade.';
    if (!txt(registro.telefone) && !txt(registro.email)) return 'Informe telefone ou e-mail de contato da solicitação.';
    if (!sim(registro.consentimento_lgpd)) {
      return 'Solicitação do site só é registrada com consentimento LGPD do solicitante.';
    }
    if (txt(registro.data_desejada) && !dataValida(registro.data_desejada)) {
      return 'Data desejada da solicitação inválida (AAAA-MM-DD).';
    }
    if (!txt(registro.status)) registro.status = 'Novo';
    registro.resultado = 'Solicitação de ' + txt(registro.nome) + ' registrada como lead' +
      (txt(registro.interesse) ? ' (' + txt(registro.interesse) + ')' : '') +
      ' — vaga e preço são confirmados pela equipe, nada é prometido pelo site.';
    return null;
  }
  return 'Módulo inválido.';
}

function avisosEstacionamento(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  const vagas = dados.vagas_est || [];
  const dentro = (dados.tickets_est || []).filter(t => statusTicketNorm(t.status) === 'Dentro');
  if (vagas.length && dentro.length >= vagas.length) {
    avisos.push({ colecao: 'tickets_est', id: '', campo: 'status', rotulo: 'Pátio lotado',
      data: hoje, situacao: 'hoje',
      mensagem: 'Pátio lotado: ' + dentro.length + ' veículo(s) dentro para ' + vagas.length +
        ' vaga(s) cadastrada(s). Confira a ocupação antes de novas entradas.' });
  } else if (vagas.length >= 5 && dentro.length / vagas.length >= 0.9) {
    avisos.push({ colecao: 'tickets_est', id: '', campo: 'status', rotulo: 'Pátio quase lotado',
      data: hoje, situacao: 'vencendo',
      mensagem: 'Pátio quase lotado: ' + dentro.length + ' de ' + vagas.length + ' vaga(s) ocupada(s).' });
  }
  for (const t of dentro) {
    const entradaDia = txt(t.entrada).slice(0, 10);
    if (dataValida(entradaDia) && diasEntre(entradaDia, hoje) >= 2) {
      avisos.push({ colecao: 'tickets_est', id: t.id, campo: 'entrada', rotulo: 'Veículo esquecido',
        data: entradaDia, situacao: 'vencido',
        mensagem: 'Veículo esquecido no pátio: placa ' + (t.placa || '-') + ' dentro desde ' +
          txt(t.entrada) + ' (' + diasEntre(entradaDia, hoje) + ' dia(s)). Confira o cliente/ticket.' });
    }
  }
  for (const m of dados.mensalidades_est || []) {
    if (['cancelada', 'cancelado', 'encerrada'].includes(norm(m.status))) continue;
    if (!dataValida(m.vencimento)) continue;
    const dias = diasEntre(hoje, txt(m.vencimento));
    if (dias < 0) avisos.push({ colecao: 'mensalidades_est', id: m.id, campo: 'vencimento',
      rotulo: 'Mensalidade vencida', data: m.vencimento, situacao: 'vencido',
      mensagem: 'Mensalidade vencida: ' + (m.plano || '') + ' de ' + (m.cliente || m.cliente_id || '') +
        ' venceu em ' + m.vencimento + '.' });
    else if (dias <= 7) avisos.push({ colecao: 'mensalidades_est', id: m.id, campo: 'vencimento',
      rotulo: 'Mensalidade vencendo', data: m.vencimento, situacao: 'vencendo',
      mensagem: 'Mensalidade vencendo: ' + (m.plano || '') + ' de ' + (m.cliente || m.cliente_id || '') +
        ' vence em ' + m.vencimento + ' (' + dias + ' dia(s)).' });
  }
  for (const r of dados.reservas_est || []) {
    if (!['Reservada', 'Confirmada'].includes(statusReservaNorm(r.status))) continue;
    const dia = txt(r.inicio_reserva || r.data).slice(0, 10);
    if (dataValida(dia) && diasEntre(hoje, dia) === 0) {
      avisos.push({ colecao: 'reservas_est', id: r.id, campo: 'inicio_reserva', rotulo: 'Reserva hoje',
        data: dia, situacao: 'hoje',
        mensagem: 'Reserva de vaga hoje: ' + (r.vaga || '-') + ' para ' +
          (r.cliente || r.nome || r.placa || '-') + ' às ' + txt(r.inicio_reserva || r.data).slice(11, 16) + '.' });
    }
  }
  for (const o of dados.objetos_est || []) {
    if (norm(o.status) !== 'guardado') continue;
    const dia = txt(o.data).slice(0, 10);
    if (dataValida(dia) && diasEntre(dia, hoje) >= 30) {
      avisos.push({ colecao: 'objetos_est', id: o.id, campo: 'data', rotulo: 'Objeto guardado há 30+ dias',
        data: dia, situacao: 'vencendo',
        mensagem: 'Objeto esquecido guardado desde ' + dia + ': ' + (o.descricao || '') +
          '. Confira a política de descarte/devolução.' });
    }
  }
  for (const l of dados.leads_est || []) {
    if (norm(l.status) === 'novo') {
      avisos.push({ colecao: 'leads_est', id: l.id, campo: 'status', rotulo: 'Solicitação do site',
        data: txt(l.data_desejada), situacao: 'hoje',
        mensagem: 'Solicitação do site aguardando retorno: ' + (l.nome || '') +
          (l.interesse ? ' (' + l.interesse + ')' : '') +
          ' (confirmar vaga/preço com a equipe).' });
    }
  }
  return avisos;
}

function registrarEstacionamento(app, contexto) {
  function empresaDoEstacionamento(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Estacionamento. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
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
    const saida = filtrarDadosEstacionamento(req, dados);
    res.json({ sucesso: true, segmento: SEGMENTO, dados: saida, avisos: avisosEstacionamento(saida) });
  }

  app.get('/api/v2/estacionamento', (req, res) => {
    try {
      const empresaId = empresaDoEstacionamento(req, res);
      if (!empresaId) return;
      if (!podeColecaoEstacionamento(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para o Estacionamento.' });
      }
      responder(req, res, lerDados(empresaId));
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar o Estacionamento agora.' }); }
  });

  app.post('/api/v2/estacionamento/salvar', (req, res) => {
    try {
      const empresaId = empresaDoEstacionamento(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoEstacionamento(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função do Estacionamento.' });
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
      const erro = validarRegistroEstacionamento(colecao, registro, dados, { vendasExistentes: vendasDoPdv(empresaId) });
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

  app.post('/api/v2/estacionamento/excluir', (req, res) => {
    try {
      const empresaId = empresaDoEstacionamento(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoEstacionamento(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função do Estacionamento.' });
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

  // Solicitacao de vaga/mensalidade pelo site: lead so com LGPD.
  // Nao confirma vaga nem preco — a equipe retorna.
  app.post('/api/v2/estacionamento/reserva-site', (req, res) => {
    try {
      const empresaId = empresaDoEstacionamento(req, res);
      if (!empresaId) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const registro = {
        id: 'lead-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        nome: txt(b.nome).slice(0, 160),
        telefone: txt(b.telefone).slice(0, 40),
        email: txt(b.email).slice(0, 160),
        placa: txt(b.placa).slice(0, 20),
        tipo_veiculo: txt(b.tipo_veiculo).slice(0, 60),
        interesse: txt(b.interesse).slice(0, 160),
        data_desejada: txt(b.data_desejada).slice(0, 10),
        observacoes: txt(b.observacoes).slice(0, 500),
        consentimento_lgpd: sim(b.consentimento_lgpd) ? 'Sim' : 'Não',
        origem: 'site-estacionamento',
        status: 'Novo'
      };
      const dados = lerDados(empresaId);
      const erro = validarRegistroEstacionamento('leads_est', registro, dados, {});
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const duplicado = dados.leads_est.some(l => norm(l.status) === 'novo' &&
        ((registro.telefone && txt(l.telefone) === registro.telefone) ||
          (registro.email && txt(l.email).toLowerCase() === registro.email.toLowerCase())) &&
        txt(l.data_desejada) === registro.data_desejada && norm(l.interesse) === norm(registro.interesse));
      if (!duplicado) {
        registro.criado_em = contexto.agora();
        integrarSalvar(contexto, empresaId, SEGMENTO, 'leads_est', registro, dados);
        dados.leads_est.push(registro);
        contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      }
      res.json({ sucesso: true, lead_registrado: true, ja_registrado: duplicado,
        mensagem: 'Solicitação registrada. A equipe confirma vaga e preço pelo contato informado — nada está reservado ainda.' });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível registrar a solicitação agora.' }); }
  });
}

module.exports = {
  registrarEstacionamento, COLECOES, validarRegistroEstacionamento,
  filtrarDadosEstacionamento, podeColecaoEstacionamento, avisosEstacionamento
};
