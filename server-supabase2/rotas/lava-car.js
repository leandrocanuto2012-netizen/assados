'use strict';

// Lava Car (Leandro, 2026-12-26): clientes, veiculos/placa,
// servicos/pacotes com preco so cadastrado, agenda por box/baia com
// conflito de horario, patio/fila (entrada, lavando, aspiracao,
// secagem, pronto, entregue), ordem de servico com checklist de
// avarias e descricao de fotos, produtos/insumos com estoque e
// consumo (nunca negativo), assinatura mensal/fidelidade, venda
// avulsa vinculada ao PDV/caixa existente (sem caixa duplicado),
// comissao do lavador e avisos de pronto/atraso/assinatura vencendo.
// Funcao nova: nasce no server-supabase2. Dados reais, nada forcado:
// preco, taxa e comissao so os cadastrados/informados.

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'lava_car';
const COLECOES = [
  'clientes_lava', 'veiculos_lava', 'servicos_lava', 'agenda_lava',
  'patio_lava', 'ordens_lava', 'insumos_lava', 'consumos_lava',
  'assinaturas_lava', 'vendas_lava', 'comissoes_lava'
];
const ETAPAS_PATIO = ['entrada', 'lavando', 'aspiracao', 'secagem', 'pronto', 'entregue'];

const ESCRITA = {
  'gerente-lava-car': null,
  'atendente-lava-car': ['clientes_lava', 'veiculos_lava', 'servicos_lava', 'agenda_lava',
    'patio_lava', 'ordens_lava', 'assinaturas_lava', 'vendas_lava'],
  atendente: ['clientes_lava', 'veiculos_lava', 'agenda_lava', 'patio_lava', 'ordens_lava',
    'assinaturas_lava', 'vendas_lava'],
  lavador: ['patio_lava', 'ordens_lava', 'consumos_lava'],
  'caixa-lava-car': ['clientes_lava', 'assinaturas_lava', 'vendas_lava'],
  caixa: ['assinaturas_lava', 'vendas_lava'],
  financeiro: ['assinaturas_lava', 'vendas_lava', 'comissoes_lava', 'insumos_lava'],
  'cliente-lava-car': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-lava-car', 'atendente-lava-car', 'atendente',
  'lavador', 'caixa-lava-car', 'caixa', 'financeiro', 'vendedor', 'supervisor'];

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
function nao(v) { return ['nao', 'não', 'n', 'false', '0'].includes(txt(v).toLowerCase()); }
function roleDe(req) {
  const u = (req && req.usuario) || {};
  return txt(u.role || u.cargo).toLowerCase();
}
function ehAdmin(req) {
  const u = (req && req.usuario) || {};
  return u.master === true || ['admin', 'adm', 'administrador', 'administrador geral'].includes(roleDe(req)) ||
    Number(u.nivel_permissao || 0) >= 6;
}
function horaMin(v) {
  const m = txt(v).match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]); const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}
function placaNorm(v) { return txt(v).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function placaValida(v) {
  const p = placaNorm(v);
  return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(p); // antiga ABC1234 e Mercosul ABC1D23
}
function etapaNorm(v) {
  const e = norm(v);
  const mapa = { entrada: 'entrada', aguardando: 'entrada', fila: 'entrada', lavando: 'lavando',
    lavagem: 'lavando', aspiracao: 'aspiracao', aspirando: 'aspiracao', secagem: 'secagem',
    secando: 'secagem', pronto: 'pronto', pronta: 'pronto', entregue: 'entregue', retirado: 'entregue' };
  return mapa[e] || '';
}

function podeColecaoLava(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'cliente-lava-car';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Cliente do lava car (login pela matricula_acesso) so ve os dados
// dele; catalogo de servicos/pacotes com preco cadastrado; insumos,
// consumos e comissoes nao vao para a area do cliente.
function filtrarDadosLava(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'cliente-lava-car') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const clientes = (dados.clientes_lava || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(clientes.map(r => String(r.id)));
  const meu = r => ids.has(String(r.cliente_id || '')) || (mat && txt(r.cliente_matricula).toLowerCase() === mat);
  for (const c of COLECOES) {
    if (c === 'clientes_lava') saida[c] = clientes.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (c === 'servicos_lava') saida[c] = (dados[c] || []).map(r => { const x = { ...r }; delete x.custo; return x; });
    else if (['veiculos_lava', 'agenda_lava', 'patio_lava', 'ordens_lava', 'assinaturas_lava', 'vendas_lava'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => { const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x; });
    } else saida[c] = [];
  }
  return saida;
}

// extras: { vendasExistentes: [ids/numeros das vendas do PDV] }
function validarRegistroLava(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado neste lava car. Edite o registro existente em vez de duplicar.' : null;
  };
  const existeId = (col, id) => (dados[col] || []).some(r => String(r.id) === txt(id));
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const clienteExiste = (obrigatorio) => {
    if (!txt(registro.cliente_id)) return obrigatorio ? 'Informe o ID do cliente (cadastre em Clientes do lava car).' : null;
    return existeId('clientes_lava', registro.cliente_id) ? null : 'Cliente não encontrado neste lava car. Confira o ID em Clientes.';
  };
  const veiculoExiste = (obrigatorio) => {
    if (!txt(registro.veiculo_id)) return obrigatorio ? 'Informe o ID do veículo (cadastre em Veículos/placa).' : null;
    const v = porId('veiculos_lava', registro.veiculo_id);
    if (!v) return 'Veículo não encontrado neste lava car. Confira o ID em Veículos/placa.';
    if (txt(registro.cliente_id) && String(v.cliente_id || '') !== txt(registro.cliente_id)) {
      return 'Este veículo pertence a outro cliente. Confira cliente e veículo antes de gravar.';
    }
    if (!txt(registro.cliente_id) && txt(v.cliente_id)) registro.cliente_id = String(v.cliente_id);
    if (!txt(registro.placa)) registro.placa = v.placa || '';
    return null;
  };
  const servicoExiste = (obrigatorio) => {
    if (!txt(registro.servico_id)) return obrigatorio ? 'Informe o ID do serviço/pacote (cadastre em Serviços e pacotes).' : null;
    return existeId('servicos_lava', registro.servico_id) ? null : 'Serviço/pacote não encontrado neste lava car.';
  };
  // Valor: o informado, ou o preco cadastrado do servico. Sem os dois,
  // recusa declarando a falta — preco nunca inventado.
  const resolverValor = (campo) => {
    const informado = num(registro[campo]);
    if (informado !== null) {
      if (!Number.isFinite(informado) || informado < 0) return 'Valor inválido (não pode ser negativo).';
      registro[campo] = String(arred(informado));
      return null;
    }
    const serv = txt(registro.servico_id) ? porId('servicos_lava', registro.servico_id) : null;
    const preco = serv ? num(serv.preco) : null;
    if (preco !== null && Number.isFinite(preco) && preco >= 0) {
      registro[campo] = String(arred(preco));
      registro.valor_fonte = 'preço cadastrado do serviço/pacote';
      return null;
    }
    return 'Informe o valor ou cadastre o preço do serviço/pacote — nenhum preço é inventado.';
  };
  const comissao = () => {
    const pct = num(registro.comissao_percentual);
    if (pct === null) return null;
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return 'Comissão do lavador entre 0 e 100% (só a informada).';
    const base = num(registro.valor_total);
    if (base !== null && Number.isFinite(base)) registro.valor_comissao = String(arred(base * pct / 100));
    return null;
  };
  for (const campo of ['data', 'vencimento', 'inicio', 'fim', 'nascimento', 'previsao_pronto', 'validade']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };

  if (colecao === 'clientes_lava') {
    if (!txt(registro.nome)) return 'Informe o nome do cliente.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do cliente precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do cliente') || dup('matricula_acesso', 'Matrícula de acesso do cliente');
    if (e) return e;
    registro.resultado = 'Cliente ' + txt(registro.nome) + ' cadastrado no lava car.';
    return null;
  }
  if (colecao === 'veiculos_lava') {
    const e = clienteExiste(true); if (e) return e;
    if (!txt(registro.placa)) return 'Informe a placa do veículo.';
    if (!placaValida(registro.placa)) return 'Placa inválida: use o formato ABC1234 ou ABC1D23 (Mercosul).';
    registro.placa = placaNorm(registro.placa);
    const repetida = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      placaNorm(r.placa) === registro.placa);
    if (repetida) return 'Placa ' + registro.placa + ' já cadastrada neste lava car. Edite o veículo existente em vez de duplicar.';
    if (!txt(registro.modelo) && !txt(registro.marca)) return 'Informe marca e/ou modelo do veículo.';
    registro.resultado = 'Veículo ' + registro.placa +
      ' (' + [registro.marca, registro.modelo, registro.cor].map(txt).filter(Boolean).join(' ') + ') cadastrado.';
    return null;
  }
  if (colecao === 'servicos_lava') {
    if (!txt(registro.nome)) return 'Informe o nome do serviço/pacote (ex.: Lavagem completa, Pacote mensal).';
    const e = dup('nome', 'Serviço/pacote'); if (e) return e;
    const erroPreco = naoNegativo('preco', 'Preço do serviço/pacote'); if (erroPreco) return erroPreco;
    const dur = inteiro(registro.duracao_min);
    if (dur !== null && (!Number.isFinite(dur) || dur <= 0)) return 'Duração do serviço em minutos precisa ser maior que zero.';
    registro.resultado = (txt(registro.tipo).toLowerCase().includes('pacote') ? 'Pacote ' : 'Serviço ') +
      txt(registro.nome) + (num(registro.preco) !== null
        ? ' por R$ ' + num(registro.preco).toFixed(2) + ' (preço cadastrado)'
        : ' sem preço cadastrado — informe o preço antes de vender (nenhum preço é inventado)') + '.';
    return null;
  }
  if (colecao === 'agenda_lava') {
    let e = clienteExiste(true); if (e) return e;
    e = veiculoExiste(true); if (e) return e;
    e = servicoExiste(false); if (e) return e;
    if (!dataValida(registro.data)) return 'Informe a data do agendamento (AAAA-MM-DD).';
    const ini = horaMin(registro.hora_inicio); const fim = horaMin(registro.hora_fim);
    if (ini === null || fim === null) return 'Informe hora de início e fim do agendamento (HH:MM).';
    if (fim <= ini) return 'A hora final do agendamento precisa ser depois da inicial.';
    if (!txt(registro.box)) return 'Informe o box/baia do agendamento (ex.: Box 1).';
    const ativa = s => !['cancelado', 'cancelada', 'entregue', 'concluido', 'concluida', 'faltou'].includes(norm(s));
    if (ativa(registro.status || 'Agendado')) {
      const conflito = existentes.find(r => String(r.id) !== String(registro.id || '') &&
        txt(r.data) === txt(registro.data) && ativa(r.status) &&
        horaMin(r.hora_inicio) !== null && horaMin(r.hora_fim) !== null &&
        ini < horaMin(r.hora_fim) && horaMin(r.hora_inicio) < fim &&
        (norm(r.box) === norm(registro.box) || String(r.veiculo_id || '') === txt(registro.veiculo_id)));
      if (conflito) {
        return norm(conflito.box) === norm(registro.box)
          ? 'Conflito de horário: o ' + txt(registro.box) + ' já está ocupado em ' + txt(registro.data) +
            ' das ' + txt(conflito.hora_inicio) + ' às ' + txt(conflito.hora_fim) + '. Escolha outro box/horário.'
          : 'Conflito de horário: este veículo já tem agendamento em ' + txt(registro.data) +
            ' das ' + txt(conflito.hora_inicio) + ' às ' + txt(conflito.hora_fim) + '.';
      }
    }
    registro.resultado = 'Agendado ' + txt(registro.data) + ' ' + txt(registro.hora_inicio) + '–' +
      txt(registro.hora_fim) + ' no ' + txt(registro.box) + ' (placa ' + (txt(registro.placa) || '-') + ').';
    return null;
  }
  if (colecao === 'patio_lava') {
    let e = clienteExiste(false); if (e) return e;
    e = veiculoExiste(true); if (e) return e;
    e = clienteExiste(true); if (e) return e;
    if (txt(registro.ordem_id) && !existeId('ordens_lava', registro.ordem_id)) {
      return 'Ordem de serviço não encontrada neste lava car. Confira o ID em Ordens de serviço.';
    }
    const etapa = etapaNorm(registro.etapa || registro.status || 'entrada');
    if (!etapa) return 'Etapa do pátio inválida: entrada, lavando, aspiração, secagem, pronto ou entregue.';
    registro.etapa = etapa;
    if (txt(registro.hora_entrada) && horaMin(registro.hora_entrada) === null) return 'Hora de entrada inválida (HH:MM).';
    if (txt(registro.hora_previsao) && horaMin(registro.hora_previsao) === null) return 'Hora de previsão inválida (HH:MM).';
    if (etapa !== 'entregue' && txt(registro.box)) {
      const ocupado = existentes.find(r => String(r.id) !== String(registro.id || '') &&
        norm(r.box) === norm(registro.box) && etapaNorm(r.etapa || r.status) !== 'entregue' &&
        etapaNorm(r.etapa || r.status) !== '' &&
        (!txt(registro.data) || !txt(r.data) || txt(r.data) === txt(registro.data)));
      if (ocupado) return 'O ' + txt(registro.box) + ' já está ocupado no pátio (placa ' +
        (txt(ocupado.placa) || '-') + ', etapa ' + (ocupado.etapa || ocupado.status || '') + '). Libere o box ou escolha outro.';
    }
    const veiculoNoPatio = existentes.find(r => String(r.id) !== String(registro.id || '') &&
      String(r.veiculo_id || '') === txt(registro.veiculo_id) &&
      etapaNorm(r.etapa || r.status) !== 'entregue' && etapaNorm(r.etapa || r.status) !== '');
    if (etapa !== 'entregue' && veiculoNoPatio) {
      return 'Este veículo já está no pátio (etapa ' + (veiculoNoPatio.etapa || veiculoNoPatio.status || '') +
        '). Atualize o registro existente em vez de duplicar a entrada.';
    }
    registro.resultado = 'Pátio: placa ' + (txt(registro.placa) || '-') + ' na etapa ' + etapa +
      (txt(registro.box) ? ' (' + txt(registro.box) + ')' : '') + '.';
    return null;
  }
  if (colecao === 'ordens_lava') {
    let e = clienteExiste(false); if (e) return e;
    e = veiculoExiste(true); if (e) return e;
    e = clienteExiste(true); if (e) return e;
    e = servicoExiste(false); if (e) return e;
    if (!txt(registro.servico_id) && !txt(registro.servico)) return 'Informe o serviço/pacote da ordem (ID cadastrado ou descrição).';
    if (!txt(registro.checklist_avarias)) return 'Informe o checklist de avarias da entrada (ex.: sem avarias, ou risco porta esquerda, amassado para-choque).';
    const etapa = etapaNorm(registro.etapa || registro.status || 'entrada');
    if (txt(registro.etapa || registro.status) && !etapa &&
        !['aberta', 'cancelada', 'cancelado'].includes(norm(registro.etapa || registro.status))) {
      return 'Etapa da ordem inválida: entrada, lavando, aspiração, secagem, pronto, entregue, aberta ou cancelada.';
    }
    if (etapa) registro.etapa = etapa;
    e = resolverValor('valor_total'); if (e) return e;
    e = comissao(); if (e) return e;
    if (txt(registro.venda_pdv_id)) {
      const doPdv = (ex.vendasExistentes || []).map(String);
      if (!doPdv.includes(txt(registro.venda_pdv_id))) {
        return 'Venda do PDV não encontrada nesta empresa. Confira o nº/id no PDV existente — aqui não se cria caixa duplicado.';
      }
    }
    registro.resultado = 'Ordem de serviço da placa ' + (txt(registro.placa) || '-') + ' por R$ ' +
      num(registro.valor_total).toFixed(2) + ' (' + (registro.valor_fonte || 'valor informado') + ')' +
      (registro.valor_comissao ? '; comissão do lavador R$ ' + Number(registro.valor_comissao).toFixed(2) : '') + '.';
    return null;
  }
  if (colecao === 'insumos_lava') {
    if (!txt(registro.nome)) return 'Informe o nome do produto/insumo (ex.: Shampoo automotivo, Cera, Pretinho).';
    const e = dup('nome', 'Produto/insumo'); if (e) return e;
    for (const [campo, rotulo] of [['quantidade', 'Quantidade em estoque'], ['estoque_minimo', 'Estoque mínimo'], ['custo', 'Custo']]) {
      const erro = naoNegativo(campo, rotulo); if (erro) return erro;
    }
    if (num(registro.quantidade) === null) return 'Informe a quantidade em estoque do insumo (nunca negativa).';
    registro.resultado = 'Insumo ' + txt(registro.nome) + ': ' + num(registro.quantidade) +
      ' ' + (txt(registro.unidade) || 'un') + ' em estoque.';
    return null;
  }
  if (colecao === 'consumos_lava') {
    if (!txt(registro.insumo_id)) return 'Informe o ID do produto/insumo consumido.';
    if (!existeId('insumos_lava', registro.insumo_id)) return 'Produto/insumo não encontrado neste lava car. Cadastre em Produtos e insumos.';
    if (txt(registro.ordem_id) && !existeId('ordens_lava', registro.ordem_id)) {
      return 'Ordem de serviço não encontrada neste lava car. Confira o ID em Ordens de serviço.';
    }
    const qtd = num(registro.quantidade);
    if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe a quantidade consumida (maior que zero).';
    const insumo = porId('insumos_lava', registro.insumo_id);
    if (insumo && !txt(registro.insumo)) registro.insumo = insumo.nome || '';
    registro.resultado = 'Consumo de ' + qtd + ' ' + (txt(registro.unidade) || (insumo && insumo.unidade) || 'un') +
      ' de ' + (txt(registro.insumo) || 'insumo') +
      (nao(registro.baixar_estoque) ? ' (sem baixar o estoque)' : ' com baixa do estoque (nunca negativo)') + '.';
    return null;
  }
  if (colecao === 'assinaturas_lava') {
    let e = clienteExiste(true); if (e) return e;
    e = veiculoExiste(false); if (e) return e;
    if (!txt(registro.plano)) return 'Informe o plano da assinatura/fidelidade (ex.: Mensal ilimitado, 4 lavagens/mês, Fidelidade).';
    const valor = num(registro.valor_mensal);
    if (valor === null) return 'Informe o valor mensal da assinatura — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor < 0) return 'Valor mensal da assinatura inválido (não pode ser negativo).';
    if (!dataValida(registro.vencimento)) return 'Informe o vencimento da assinatura (AAAA-MM-DD).';
    const incluidas = inteiro(registro.lavagens_incluidas);
    const usadas = inteiro(registro.lavagens_usadas);
    if (incluidas !== null && (!Number.isFinite(incluidas) || incluidas < 0)) return 'Lavagens incluídas inválidas.';
    if (usadas !== null && (!Number.isFinite(usadas) || usadas < 0)) return 'Lavagens usadas inválidas.';
    if (incluidas !== null && incluidas > 0 && usadas !== null && usadas > incluidas) {
      return 'Lavagens usadas (' + usadas + ') acima das incluídas no plano (' + incluidas + '). Confira o plano ou registre venda avulsa.';
    }
    const erroPontos = naoNegativo('pontos_fidelidade', 'Pontos de fidelidade'); if (erroPontos) return erroPontos;
    registro.proximo_vencimento = txt(registro.vencimento);
    registro.resultado = 'Assinatura ' + txt(registro.plano) + ' de R$ ' + valor.toFixed(2) + '/mês, vence em ' +
      txt(registro.vencimento) + (incluidas !== null && incluidas > 0
        ? '; ' + (usadas || 0) + '/' + incluidas + ' lavagem(ns) usada(s)' : '') + '.';
    return null;
  }
  if (colecao === 'vendas_lava') {
    let e = clienteExiste(false); if (e) return e;
    e = veiculoExiste(false); if (e) return e;
    e = servicoExiste(false); if (e) return e;
    if (txt(registro.ordem_id) && !existeId('ordens_lava', registro.ordem_id)) {
      return 'Ordem de serviço não encontrada neste lava car. Confira o ID em Ordens de serviço.';
    }
    if (!txt(registro.servico_id) && !txt(registro.servico) && !txt(registro.ordem_id)) {
      return 'Informe o serviço/pacote ou a ordem da venda avulsa.';
    }
    const ordem = txt(registro.ordem_id) ? porId('ordens_lava', registro.ordem_id) : null;
    if (ordem && num(registro.valor_total) === null && num(ordem.valor_total) !== null) {
      registro.valor_total = String(arred(num(ordem.valor_total)));
      registro.valor_fonte = 'valor da ordem de serviço';
    } else {
      e = resolverValor('valor_total'); if (e) return e;
    }
    e = comissao(); if (e) return e;
    if (txt(registro.venda_pdv_id)) {
      const doPdv = (ex.vendasExistentes || []).map(String);
      if (!doPdv.includes(txt(registro.venda_pdv_id))) {
        return 'Venda do PDV não encontrada nesta empresa. Confira o nº/id no PDV existente — aqui não se cria caixa duplicado.';
      }
    }
    registro.resultado = 'Venda avulsa de R$ ' + num(registro.valor_total).toFixed(2) +
      (txt(registro.venda_pdv_id)
        ? ' vinculada à venda do PDV ' + txt(registro.venda_pdv_id) + ' (caixa é o existente, sem duplicar)'
        : ' sem vínculo com o PDV — finalize no PDV/caixa existente e informe o nº aqui') +
      (registro.valor_comissao ? '; comissão do lavador R$ ' + Number(registro.valor_comissao).toFixed(2) : '') + '.';
    return null;
  }
  if (colecao === 'comissoes_lava') {
    if (!txt(registro.lavador)) return 'Informe o lavador da comissão.';
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão do lavador entre 0 e 100% (só a informada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const doPeriodo = r => norm(r.lavador) === norm(registro.lavador) &&
        txt(r.data).slice(0, 7) === txt(registro.periodo) &&
        !['cancelada', 'cancelado'].includes(norm(r.status));
      realizado = [...(dados.vendas_lava || []), ...(dados.ordens_lava || [])]
        .filter(doPeriodo).reduce((s, r) => s + (num(r.valor_total) || 0), 0);
      fonte = 'somado das vendas/ordens do lavador no período';
      registro.realizado = String(arred(realizado));
    }
    if (!Number.isFinite(realizado) || realizado < 0) return 'Valor realizado inválido.';
    if (pct !== null) registro.valor_comissao = String(arred(realizado * pct / 100));
    else if (num(registro.valor_comissao) === null) {
      return 'Informe o percentual de comissão do lavador ou o valor da comissão — nenhum percentual é inventado.';
    }
    registro.resultado = 'Comissão de ' + txt(registro.lavador) + ' em ' + txt(registro.periodo) + ': base R$ ' +
      realizado.toFixed(2) + ' (' + fonte + '), comissão R$ ' + num(registro.valor_comissao).toFixed(2) + '.';
    return null;
  }
  return 'Módulo inválido.';
}

// Consumo baixa o estoque do insumo (padrao Sim; "Nao" registra sem
// baixar). Idempotente: registro ja movimentado nao baixa de novo ao
// editar. Estoque nunca fica negativo.
function aplicarEfeitosEstoqueLava(colecao, registro, dados) {
  if (colecao !== 'consumos_lava') return null;
  if (sim(registro.estoque_movimentado) || nao(registro.baixar_estoque)) return null;
  const insumo = (dados.insumos_lava || []).find(r => String(r.id) === txt(registro.insumo_id));
  if (!insumo) return 'Produto/insumo não encontrado para baixar o estoque.';
  const atual = num(insumo.quantidade) || 0;
  const qtd = num(registro.quantidade) || 0;
  if (atual - qtd < 0) {
    return 'Consumo maior que o estoque do insumo ' + (insumo.nome || '') + ' (' + atual +
      ' ' + (insumo.unidade || 'un') + '): o estoque nunca fica negativo. Reponha o insumo ou confira a quantidade.';
  }
  insumo.quantidade = String(arred(atual - qtd));
  registro.estoque_movimentado = 'Sim';
  registro.estoque_restante = insumo.quantidade;
  return null;
}

function avisosLava(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  for (const p of dados.patio_lava || []) {
    const etapa = etapaNorm(p.etapa || p.status);
    if (etapa === 'pronto') {
      avisos.push({ colecao: 'patio_lava', id: p.id, campo: 'etapa', rotulo: 'Veículo pronto', data: txt(p.data),
        situacao: 'pronto', mensagem: 'Veículo pronto para retirada: placa ' + (p.placa || '-') +
          (p.box ? ' (' + p.box + ')' : '') + '. Avise o cliente.' });
    } else if (etapa && etapa !== 'entregue' && dataValida(p.previsao_pronto)) {
      const dias = diasEntre(hoje, txt(p.previsao_pronto));
      if (dias < 0) avisos.push({ colecao: 'patio_lava', id: p.id, campo: 'previsao_pronto', rotulo: 'Atraso no pátio',
        data: p.previsao_pronto, situacao: 'vencido',
        mensagem: 'Atraso: placa ' + (p.placa || '-') + ' na etapa ' + etapa + ' com previsão de pronto vencida em ' + p.previsao_pronto + '.' });
    }
  }
  for (const a of dados.agenda_lava || []) {
    if (['cancelado', 'cancelada', 'entregue', 'concluido', 'concluida', 'faltou'].includes(norm(a.status))) continue;
    if (!dataValida(a.data)) continue;
    const dias = diasEntre(hoje, txt(a.data));
    if (dias < 0) avisos.push({ colecao: 'agenda_lava', id: a.id, campo: 'data', rotulo: 'Agendamento atrasado',
      data: a.data, situacao: 'vencido',
      mensagem: 'Agendamento atrasado: placa ' + (a.placa || '-') + ' em ' + a.data + ' ' + (a.hora_inicio || '') +
        ' (' + (a.box || '') + ') ainda não concluído.' });
    else if (dias === 0) avisos.push({ colecao: 'agenda_lava', id: a.id, campo: 'data', rotulo: 'Agendamento hoje',
      data: a.data, situacao: 'hoje',
      mensagem: 'Agendamento hoje: placa ' + (a.placa || '-') + ' às ' + (a.hora_inicio || '') + ' (' + (a.box || '') + ').' });
  }
  for (const s of dados.assinaturas_lava || []) {
    if (['cancelada', 'cancelado', 'inativa', 'inativo'].includes(norm(s.status))) continue;
    const venc = txt(s.proximo_vencimento || s.vencimento);
    if (!dataValida(venc)) continue;
    const dias = diasEntre(hoje, venc);
    if (dias < 0) avisos.push({ colecao: 'assinaturas_lava', id: s.id, campo: 'vencimento', rotulo: 'Assinatura vencida',
      data: venc, situacao: 'vencido',
      mensagem: 'Assinatura ' + (s.plano || '') + ' do cliente ' + (s.cliente_id || '') + ' venceu em ' + venc + '.' });
    else if (dias <= 7) avisos.push({ colecao: 'assinaturas_lava', id: s.id, campo: 'vencimento', rotulo: 'Assinatura vencendo',
      data: venc, situacao: 'vencendo',
      mensagem: 'Assinatura ' + (s.plano || '') + ' do cliente ' + (s.cliente_id || '') + ' vence em ' + venc + ' (' + dias + ' dia(s)).' });
    const incluidas = inteiro(s.lavagens_incluidas); const usadas = inteiro(s.lavagens_usadas);
    if (incluidas !== null && incluidas > 0 && usadas !== null && usadas >= incluidas) {
      avisos.push({ colecao: 'assinaturas_lava', id: s.id, campo: 'lavagens_usadas', rotulo: 'Lavagens do plano usadas',
        data: venc, situacao: 'vencendo',
        mensagem: 'Plano ' + (s.plano || '') + ' do cliente ' + (s.cliente_id || '') + ' já usou ' + usadas + '/' + incluidas + ' lavagem(ns).' });
    }
  }
  for (const i of dados.insumos_lava || []) {
    const minimo = num(i.estoque_minimo);
    const qtd = num(i.quantidade) || 0;
    if (minimo !== null && qtd <= minimo) {
      avisos.push({ colecao: 'insumos_lava', id: i.id, campo: 'quantidade', rotulo: 'Estoque baixo', data: '',
        situacao: qtd === 0 ? 'zerado' : 'baixo',
        mensagem: 'Estoque ' + (qtd === 0 ? 'zerado' : 'baixo') + ': ' + (i.nome || 'insumo') + ' com ' + qtd +
          ' ' + (i.unidade || 'un') + ' (mínimo ' + minimo + ').' });
    }
  }
  return avisos;
}

function registrarLavaCar(app, contexto) {
  function empresaDoLava(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Lava Car. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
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
    const saida = filtrarDadosLava(req, dados);
    res.json({ sucesso: true, segmento: SEGMENTO, dados: saida, avisos: avisosLava(saida) });
  }

  app.get('/api/v2/lava-car', (req, res) => {
    try {
      const empresaId = empresaDoLava(req, res);
      if (!empresaId) return;
      if (!podeColecaoLava(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para o Lava Car.' });
      }
      responder(req, res, lerDados(empresaId));
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar o Lava Car agora.' }); }
  });

  app.post('/api/v2/lava-car/salvar', (req, res) => {
    try {
      const empresaId = empresaDoLava(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoLava(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função do Lava Car.' });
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
      const anterior = idx >= 0 ? dados[colecao][idx] : null;
      if (anterior && sim(anterior.estoque_movimentado)) registro.estoque_movimentado = 'Sim';
      const erro = validarRegistroLava(colecao, registro, dados, { vendasExistentes: vendasDoPdv(empresaId) });
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const erroEstoque = aplicarEfeitosEstoqueLava(colecao, registro, dados);
      if (erroEstoque) return res.status(400).json({ sucesso: false, erro: erroEstoque });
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

  app.post('/api/v2/lava-car/excluir', (req, res) => {
    try {
      const empresaId = empresaDoLava(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoLava(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função do Lava Car.' });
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
}

module.exports = {
  registrarLavaCar, COLECOES, ETAPAS_PATIO, validarRegistroLava,
  aplicarEfeitosEstoqueLava, filtrarDadosLava, podeColecaoLava, avisosLava
};
