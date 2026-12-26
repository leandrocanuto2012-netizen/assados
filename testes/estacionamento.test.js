'use strict';
// Estacionamento (2026-12-26): validacao servidor sem subir o servidor inteiro.
const assert = require('assert');
const {
  COLECOES, validarRegistroEstacionamento, filtrarDadosEstacionamento,
  podeColecaoEstacionamento, avisosEstacionamento
} = require('../server-supabase2/rotas/estacionamento');

const dados = {};
for (const c of COLECOES) dados[c] = [];
const salvar = (colecao, registro, extras) => {
  registro.id = registro.id || ('id' + Math.random().toString(36).slice(2, 8));
  const erro = validarRegistroEstacionamento(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
  if (!erro) dados[colecao].push(registro);
  return erro;
};

// Vaga duplicada codigo/nome, tipos
assert.strictEqual(salvar('vagas_est', { id: 'v1', codigo: 'A-01', setor: 'Térreo', tipo_veiculo: 'Carro', cobertura: 'Coberta', acessibilidade: 'Geral' }), null);
assert.ok(salvar('vagas_est', { codigo: 'a-01' }).includes('já cadastrado'));
assert.strictEqual(salvar('vagas_est', { id: 'v2', codigo: 'PCD-02', tipo_veiculo: 'Carro', acessibilidade: 'PCD' }), null);
assert.strictEqual(salvar('vagas_est', { id: 'v3', codigo: 'M-12', tipo_veiculo: 'Moto' }), null);

// Tarifa so cadastrada; fracao exige minutos
assert.ok(salvar('tarifas_est', { nome: 'Hora carro', tipo: 'Hora' }).includes('nenhum preço é inventado'));
assert.ok(salvar('tarifas_est', { nome: 'Fração carro', tipo: 'Fração', valor: '5' }).includes('minutos da fração'));
assert.strictEqual(salvar('tarifas_est', { id: 't1', nome: 'Hora carro', tipo: 'Hora', tipo_veiculo: 'Carro', valor: '12', tolerancia_minutos: '15', teto_diaria: '60' }), null);
assert.strictEqual(salvar('tarifas_est', { id: 't2', nome: 'Fração moto', tipo: 'Fração', tipo_veiculo: 'Moto', valor: '4', fracao_minutos: '30' }), null);

// Cliente/veiculo duplicados
assert.strictEqual(salvar('clientes_est', { id: 'c1', nome: 'Cliente Teste', documento: '11144477735', tipo: 'Mensalista', matricula_acesso: 'EST-2612' }), null);
assert.ok(salvar('clientes_est', { nome: 'Outro', documento: '11144477735' }).includes('já cadastrado'));
assert.ok(salvar('clientes_est', { nome: 'Outro', matricula_acesso: 'est-2612' }).includes('já cadastrado'));
assert.strictEqual(salvar('veiculos_est', { id: 've1', placa: 'ABC1D23', cliente_id: 'c1', tipo: 'Carro', modelo: 'Teste' }), null);
assert.ok(salvar('veiculos_est', { placa: 'abc1d23' }).includes('já cadastrado'));
assert.ok(salvar('veiculos_est', { placa: 'XYZ9Z99', cliente_id: 'nada' }).includes('não encontrado'));

// Convenio cadastrado
assert.ok(salvar('convenios_est', { nome: 'Shopping Teste' }).includes('benefício cadastrado'));
assert.strictEqual(salvar('convenios_est', { id: 'cv1', nome: 'Shopping Teste', tipo: 'Shopping', desconto_percentual: '50' }), null);

// Ticket dentro: conflito placa e vaga
assert.strictEqual(salvar('tickets_est', { id: 'tk1', placa: 'ABC1D23', veiculo_id: 've1', vaga_id: 'v1', entrada: '2026-12-26T08:00', tarifa_id: 't1', status: 'Dentro' }), null);
assert.ok(salvar('tickets_est', { placa: 'ABC1D23', entrada: '2026-12-26T09:00', status: 'Dentro' }).includes('Conflito de pátio'));
assert.ok(salvar('tickets_est', { placa: 'DEF2E34', vaga_id: 'v1', entrada: '2026-12-26T09:00', status: 'Dentro' }).includes('Conflito de vaga'));
// Saida: 08:00-11:30 = 210 min - 15 tolerancia = 195 -> 4 horas x 12 = 48 - 50% convenio = 24
const tk1 = dados.tickets_est[0];
assert.strictEqual(validarRegistroEstacionamento('tickets_est',
  { ...tk1, saida: '2026-12-26T11:30', convenio_id: 'cv1', status: 'Saiu', responsavel: 'Operador Teste', comissao_percentual: '10' },
  dados, { vendasExistentes: ['9001'] }), null);
const fechado = { ...tk1, saida: '2026-12-26T11:30', convenio_id: 'cv1', status: 'Saiu', responsavel: 'Operador Teste', comissao_percentual: '10' };
assert.strictEqual(validarRegistroEstacionamento('tickets_est', fechado, dados, { vendasExistentes: ['9001'] }), null);
assert.strictEqual(fechado.tempo_minutos, '210');
assert.strictEqual(fechado.unidades_cobradas, '4');
assert.strictEqual(fechado.valor_bruto, '48');
assert.strictEqual(fechado.valor_total, '24');
assert.strictEqual(fechado.valor_comissao, '2.4');
dados.tickets_est[0] = fechado;
// Sem tarifa e sem total: recusa preco inventado; saida antes da entrada recusa
assert.ok(salvar('tickets_est', { placa: 'DEF2E34', entrada: '2026-12-26T08:00', saida: '2026-12-26T10:00', status: 'Saiu' }).includes('nenhum preço é inventado'));
assert.ok(salvar('tickets_est', { placa: 'DEF2E34', entrada: '2026-12-26T10:00', saida: '2026-12-26T09:00', tarifa_id: 't1', status: 'Saiu' }).includes('depois da entrada'));
// Fracao moto: 70 min -> 3 fracoes x 4 = 12
const tkMoto = { id: 'tk2', placa: 'MOT1A23', entrada: '2026-12-26T08:00', saida: '2026-12-26T09:10', tarifa_id: 't2', status: 'Saiu' };
assert.strictEqual(salvar('tickets_est', tkMoto), null);
assert.strictEqual(tkMoto.valor_total, '12');
// Tolerancia: 10 min dentro da tolerancia de 15 -> 0
const tkTol = { id: 'tk3', placa: 'TOL1A23', entrada: '2026-12-26T08:00', saida: '2026-12-26T08:10', tarifa_id: 't1', status: 'Saiu' };
assert.strictEqual(salvar('tickets_est', tkTol), null);
assert.strictEqual(tkTol.valor_total, '0');

// Reserva conflito mesma vaga/horario
assert.strictEqual(salvar('reservas_est', { id: 'r1', cliente_id: 'c1', vaga_id: 'v2', inicio_reserva: '2026-12-26T14:00', fim_reserva: '2026-12-26T18:00', status: 'Confirmada' }), null);
assert.ok(salvar('reservas_est', { nome: 'Outro', vaga_id: 'v2', inicio_reserva: '2026-12-26T17:00', fim_reserva: '2026-12-26T19:00' }).includes('Conflito de reserva'));
assert.strictEqual(salvar('reservas_est', { id: 'r2', nome: 'Outro', vaga_id: 'v2', inicio_reserva: '2026-12-26T18:00', fim_reserva: '2026-12-26T20:00' }), null);

// Avaria/checklist e objeto esquecido
assert.strictEqual(salvar('avarias_est', { id: 'a1', placa: 'ABC1D23', ticket_id: 'tk1', descricao: 'risco na porta', checklist: 'lataria ok, vidros ok', combustivel: '1/2', km: '45000', responsavel: 'Manobrista Teste' }), null);
assert.ok(salvar('avarias_est', { placa: 'ABC1D23' }).includes('checklist'));
assert.strictEqual(salvar('objetos_est', { id: 'o1', descricao: 'guarda-chuva preto', placa: 'ABC1D23', data: '2026-11-20', local_guardado: 'armário 2', status: 'Guardado' }), null);
assert.ok(salvar('objetos_est', { descricao: 'documento', status: 'Devolvido' }).includes('quem recebeu'));

// Mensalidade + fidelidade; mensalidade ativa cobre ticket
assert.ok(salvar('mensalidades_est', { cliente_id: 'c1', plano: 'Mensalista carro', vencimento: '2027-01-10' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('mensalidades_est', { id: 'm1', cliente_id: 'c1', veiculo_id: 've1', plano: 'Mensalista carro coberto', valor: '350', inicio: '2026-12-11', vencimento: '2027-01-10', status: 'Ativa', pontos_fidelidade: '1000', pontos_resgatados: '200' }), null);
assert.strictEqual(dados.mensalidades_est[0].saldo_pontos, '800');
const tkMensal = { id: 'tk4', placa: 'ABC1D23', cliente_id: 'c1', entrada: '2026-12-26T12:00', saida: '2026-12-26T20:00', tarifa_id: 't1', status: 'Saiu' };
assert.strictEqual(salvar('tickets_est', tkMensal), null);
assert.strictEqual(tkMensal.valor_total, '0');
assert.ok(tkMensal.valor_fonte.includes('mensalidade ativa'));

// Venda vinculada ticket/PDV; PDV inexistente recusa
assert.strictEqual(salvar('vendas_est', { id: 'vd1', data: '2026-12-26', ticket_id: 'tk1', forma_pagamento: 'Pix', responsavel: 'Operador Teste', comissao_percentual: '10', status: 'Paga' }), null);
assert.strictEqual(dados.vendas_est[0].valor_total, '24');
assert.ok(salvar('vendas_est', { descricao: 'X', valor_total: '10', venda_pdv_id: '999999' }).includes('PDV não encontrada'));
assert.strictEqual(salvar('vendas_est', { id: 'vd2', data: '2026-12-26', descricao: 'Diária avulsa', valor_total: '60', venda_pdv_id: '9001', responsavel: 'Operador Teste' }), null);

// Comissao soma vendas + tickets fechados do responsavel no periodo,
// sem duplicar: ticket tk1 (24) ja esta na venda vd1, entao base =
// vendas 24 + 60 = 84; 10% = 8.4 (integracao 26/12)
assert.strictEqual(salvar('comissoes_est', { id: 'cm1', responsavel: 'Operador Teste', periodo: '2026-12', comissao_percentual: '10' }), null);
assert.strictEqual(dados.comissoes_est[0].realizado, '84');
assert.strictEqual(dados.comissoes_est[0].valor_comissao, '8.4');
assert.ok(salvar('comissoes_est', { responsavel: 'X', periodo: '2026-12' }).includes('nenhum percentual é inventado'));

// Lead so com LGPD
assert.ok(salvar('leads_est', { nome: 'Lead', telefone: '41999990000', interesse: 'Mensalidade' }).includes('LGPD'));
assert.strictEqual(salvar('leads_est', { id: 'l1', nome: 'Lead Site', telefone: '41999990000', interesse: 'Mensalidade', consentimento_lgpd: 'Sim' }), null);

// Avisos: lotacao, esquecido, mensalidade vencendo, reserva hoje, objeto antigo, lead
dados.tickets_est.push({ id: 'tkVelho', placa: 'OLD1A23', entrada: '2026-12-23T08:00', status: 'Dentro' });
dados.tickets_est.push({ id: 'tkDentro2', placa: 'DEF2E34', entrada: '2026-12-26T07:00', status: 'Dentro' });
dados.tickets_est.push({ id: 'tkDentro3', placa: 'GHI3F45', entrada: '2026-12-26T07:30', status: 'Dentro' });
const rotulos = avisosEstacionamento(dados, '2026-12-26').map(a => a.rotulo);
for (const esperado of ['Pátio lotado', 'Veículo esquecido', 'Reserva hoje', 'Objeto guardado há 30+ dias', 'Solicitação do site']) {
  assert.ok(rotulos.includes(esperado), 'aviso faltando: ' + esperado + ' em ' + rotulos.join(','));
}
const rotulosVenc = avisosEstacionamento(
  { ...dados, mensalidades_est: [{ id: 'mx', plano: 'Mensal', cliente: 'C', vencimento: '2026-12-30', status: 'Ativa' }] },
  '2026-12-26').map(a => a.rotulo);
assert.ok(rotulosVenc.includes('Mensalidade vencendo'));

// Cliente so ve os dados dele, sem documento/comissao/lead; nao escreve
const reqCliente = { usuario: { role: 'cliente-estacionamento', matricula: 'EST-2612' } };
const visao = filtrarDadosEstacionamento(reqCliente, dados);
assert.strictEqual(visao.clientes_est.length, 1);
assert.strictEqual(visao.clientes_est[0].documento, undefined);
assert.ok(visao.veiculos_est.length >= 1);
assert.ok(visao.tickets_est.every(t => t.placa === 'ABC1D23'));
assert.strictEqual(visao.comissoes_est.length, 0);
assert.strictEqual(visao.leads_est.length, 0);
assert.strictEqual(podeColecaoEstacionamento(reqCliente, 'tickets_est', true), false);
assert.strictEqual(podeColecaoEstacionamento({ usuario: { role: 'manobrista' } }, 'tarifas_est', true), false);
assert.strictEqual(podeColecaoEstacionamento({ usuario: { role: 'manobrista' } }, 'tickets_est', true), true);
assert.strictEqual(podeColecaoEstacionamento({ usuario: { role: 'admin', nivel_permissao: 6 } }, 'comissoes_est', true), true);

console.log('estacionamento: todos os casos passaram');
