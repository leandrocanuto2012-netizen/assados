'use strict';
// Motel luxo (2026-12-26): validacao servidor sem subir o servidor inteiro.
// Eventos adultos: somente adultos, consentimento explicito revogavel,
// lista restrita a equipe autorizada, cliente nunca ve participantes.
const assert = require('assert');
const {
  COLECOES, validarRegistroMotel, filtrarDadosMotel,
  podeColecaoMotel, avisosMotel, resumoMotel, paginarMotel
} = require('../server-supabase2/rotas/motel');

const dados = {};
for (const c of COLECOES) dados[c] = [];
function salvar(colecao, registro, extras) {
  const erro = validarRegistroMotel(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
  if (!erro) {
    const idx = dados[colecao].findIndex(r => String(r.id) === String(registro.id));
    if (idx >= 0) dados[colecao][idx] = { ...dados[colecao][idx], ...registro };
    else dados[colecao].push(registro);
  }
  return erro;
}
const hoje = new Date().toISOString().slice(0, 10);
const mes = hoje.slice(0, 7);

// Suites/tarifas
assert.strictEqual(salvar('suites_motel', { id: 's1', nome: 'Suíte Luxo 201', codigo: 'SL-201', tipo: 'Luxo', capacidade: '2', itens: 'hidro' }), null);
assert.ok(salvar('suites_motel', { nome: 'Outra', codigo: 'sl-201', capacidade: '2' }).includes('já cadastrado'));
assert.ok(salvar('suites_motel', { nome: 'Suíte X', capacidade: '0' }).includes('maior que zero'));
assert.strictEqual(salvar('suites_motel', { id: 's2', nome: 'Suíte Presidencial 301', codigo: 'SP-301', capacidade: '4' }), null);
assert.ok(salvar('tarifas_motel', { tipo_suite: 'Luxo', tipo: 'Pernoite' }).includes('nenhum preço é inventado'));
assert.ok(salvar('tarifas_motel', { tipo_suite: 'Luxo', tipo: 'Semana', valor: '500' }).includes('Tipo de tarifa inválido'));
assert.strictEqual(salvar('tarifas_motel', { id: 't1', suite_id: 's1', tipo: 'Pernoite', valor: '600' }), null);
assert.strictEqual(salvar('tarifas_motel', { id: 't2', tipo_suite: 'Luxo', tipo: 'Período', valor: '350', duracao_horas: '3' }), null);

// Clientes discretos 18+
assert.ok(salvar('clientes_motel', { apelido: 'Lua' }).includes('maioridade'));
assert.ok(salvar('clientes_motel', { apelido: 'Lua', idade_declarada: '17' }).includes('abaixo de 18'));
assert.strictEqual(salvar('clientes_motel', { id: 'c1', apelido: 'Lua', maioridade_declarada: 'Sim', matricula_acesso: 'MOTEL-2612', documento: '11144477735' }), null);
assert.ok(salvar('clientes_motel', { apelido: 'Outra', maioridade_declarada: 'Sim', matricula_acesso: 'motel-2612' }).includes('já cadastrado'));
assert.strictEqual(salvar('clientes_motel', { id: 'c2', apelido: 'Sol', idade_declarada: '30' }), null);

// Reservas entrada/saida, conflito, sem preco
assert.ok(salvar('reservas_motel', { cliente_id: 'nada', suite_id: 's1', entrada: hoje + 'T20:00', saida: hoje + 'T23:00', valor_unitario: '600' }).includes('não encontrado'));
assert.ok(salvar('reservas_motel', { cliente_id: 'c1', suite_id: 's1', entrada: hoje + 'T23:00', saida: hoje + 'T20:00', valor_unitario: '600' }).includes('depois da entrada'));
assert.ok(salvar('reservas_motel', { cliente_id: 'c1', suite_id: 's1', entrada: hoje + 'T20:00', saida: hoje + 'T23:00' }).includes('nenhum preço é inventado'));
assert.ok(salvar('reservas_motel', { cliente_id: 'c1', suite_id: 's1', entrada: hoje + 'T20:00', saida: hoje + 'T23:00', pessoas: '5', valor_unitario: '600' }).includes('comporta até 2'));
const reserva = { id: 'r1', cliente_id: 'c1', suite_id: 's1', entrada: hoje + 'T20:00', saida: hoje + 'T23:59', tarifa_id: 't1', desconto: '100', status: 'Em uso', responsavel_venda: 'Recepção Teste', comissao_percentual: '5' };
assert.strictEqual(salvar('reservas_motel', reserva), null);
assert.strictEqual(reserva.valor_total, '500'); // tarifa pernoite 600 - desconto 100
assert.ok(salvar('reservas_motel', { cliente_id: 'c2', suite_id: 's1', entrada: hoje + 'T22:00', saida: hoje + 'T23:30', valor_unitario: '600', status: 'Confirmada' }).includes('Conflito de reserva'));
const cancelada = { id: 'r2', cliente_id: 'c1', suite_id: 's2', entrada: hoje + 'T20:00', saida: hoje + 'T23:00', valor_unitario: '900', status: 'Cancelada' };
assert.strictEqual(salvar('reservas_motel', cancelada), null);

// Consumo frigobar/cozinha
const consumo = { id: 'k1', reserva_id: 'r1', categoria: 'Frigobar', item: 'Vinho', quantidade: '2', preco_unitario: '120' };
assert.strictEqual(salvar('consumos_motel', consumo), null);
assert.strictEqual(consumo.valor_total, '240');
assert.strictEqual(consumo.cliente_id, 'c1');
assert.ok(salvar('consumos_motel', { reserva_id: 'r2', item: 'X', preco_unitario: '10' }).includes('reserva ativa'));
assert.ok(salvar('consumos_motel', { reserva_id: 'r1', item: 'Jantar' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('consumos_motel', { id: 'k2', reserva_id: 'r1', categoria: 'Cozinha', item: 'Sobremesa', cortesia: 'Sim' }), null);

// Governanca/manutencao/fidelidade
assert.strictEqual(salvar('governanca_motel', { id: 'g1', data: hoje, suite_id: 's2', tipo: 'Limpeza', responsavel: 'Camareira Teste', status: 'Pendente' }), null);
assert.strictEqual(salvar('manutencao_motel', { id: 'm1', suite_id: 's2', descricao: 'hidro não esquenta', prioridade: 'Alta', previsao: '2020-01-01', status: 'Aberta' }), null);
const fid = { id: 'f1', cliente_id: 'c1', codigo_discreto: 'LUA-01', programa: 'Clube Discreto', pontos: '5000', pontos_resgatados: '1000', vencimento: hoje };
assert.strictEqual(salvar('fidelidade_motel', fid), null);
assert.strictEqual(fid.saldo_pontos, '4000');

// Eventos adultos: consentimento, menor, duplicado, capacidade, revogar
assert.ok(salvar('eventos_adultos_motel', { evento: 'Noite Privada', tipo: 'Swing', data: hoje, apelido: 'Lua', maioridade_declarada: 'Sim' }).includes('consentimento explícito'));
assert.ok(salvar('eventos_adultos_motel', { evento: 'Noite Privada', data: hoje, apelido: 'Lua', idade_declarada: '17', consentimento_explicito: 'Sim' }).includes('abaixo de 18'));
assert.ok(salvar('eventos_adultos_motel', { evento: 'Noite Privada', data: hoje, apelido: 'Lua', consentimento_explicito: 'Sim' }).includes('maioridade'));
const part = { id: 'e1', evento: 'Noite Privada', tipo: 'Swing', data: hoje, apelido: 'Lua', cliente_id: 'c1', idade_declarada: '29', consentimento_explicito: 'Sim', documento: '11144477735', telefone: '41999990000' };
assert.strictEqual(salvar('eventos_adultos_motel', part), null);
assert.strictEqual(part.documento, undefined); // minimizacao: sem documento/contato na lista
assert.strictEqual(part.telefone, undefined);
assert.ok(salvar('eventos_adultos_motel', { evento: 'Noite Privada', data: hoje, apelido: 'lua', maioridade_declarada: 'Sim', consentimento_explicito: 'Sim' }).includes('já está na lista'));
assert.strictEqual(salvar('eventos_adultos_motel', { id: 'e2', evento: 'Noite Privada', tipo: 'Troca', data: hoje, apelido: 'Sol', maioridade_declarada: 'Sim', consentimento_explicito: 'Sim', capacidade: '2' }), null);
assert.ok(salvar('eventos_adultos_motel', { evento: 'Noite Privada', data: hoje, apelido: 'Estrela', maioridade_declarada: 'Sim', consentimento_explicito: 'Sim', capacidade: '2' }).includes('lotado'));

// Venda PDV/comissao/leads
assert.ok(salvar('vendas_motel', { descricao: 'X', valor_total: '100', venda_pdv_id: '999' }).includes('PDV não encontrada'));
const venda = { id: 'v1', data: hoje, cliente_id: 'c1', reserva_id: 'r1', responsavel: 'Recepção Teste', comissao_percentual: '5', status: 'Paga' };
assert.strictEqual(salvar('vendas_motel', venda), null);
assert.strictEqual(venda.valor_total, '500');
const com = { id: 'cm1', responsavel: 'Recepção Teste', periodo: mes, comissao_percentual: '5' };
assert.strictEqual(salvar('comissoes_motel', com), null);
assert.strictEqual(com.realizado, '1000'); // venda 500 + reserva 500
assert.strictEqual(com.valor_comissao, '50');
assert.ok(salvar('leads_motel', { apelido: 'Lead', telefone: '41999991111', maioridade_declarada: 'Sim' }).includes('consentimento LGPD'));
assert.ok(salvar('leads_motel', { apelido: 'Lead', telefone: '41999991111', consentimento_lgpd: 'Sim' }).includes('maioridade'));
assert.strictEqual(salvar('leads_motel', { id: 'l1', apelido: 'Lead Discreto', telefone: '41999991111', data_desejada: hoje, maioridade_declarada: 'Sim', consentimento_lgpd: 'Sim' }), null);

// Permissoes e filtro: eventos so equipe autorizada; cliente so dele
const reqCliente = { usuario: { role: 'cliente-motel', matricula: 'MOTEL-2612' } };
const visCliente = filtrarDadosMotel(reqCliente, dados);
assert.strictEqual(visCliente.eventos_adultos_motel.length, 0);
assert.strictEqual(visCliente.clientes_motel.length, 1);
assert.strictEqual(visCliente.clientes_motel[0].documento, undefined);
assert.strictEqual(visCliente.reservas_motel.length, 2);
assert.strictEqual(visCliente.governanca_motel.length, 0);
assert.strictEqual(podeColecaoMotel(reqCliente, 'reservas_motel', true), false);
assert.strictEqual(podeColecaoMotel(reqCliente, 'eventos_adultos_motel', false), false);
for (const role of ['governanta', 'camareira', 'caixa-motel', 'financeiro']) {
  const req = { usuario: { role } };
  assert.strictEqual(filtrarDadosMotel(req, dados).eventos_adultos_motel.length, 0, role);
  assert.strictEqual(podeColecaoMotel(req, 'eventos_adultos_motel', true), false, role);
}
for (const role of ['gerente-motel', 'recepcao-motel', 'admin']) {
  const req = { usuario: { role } };
  assert.strictEqual(filtrarDadosMotel(req, dados).eventos_adultos_motel.length, 2, role);
  assert.strictEqual(podeColecaoMotel(req, 'eventos_adultos_motel', true), true, role);
}
assert.strictEqual(podeColecaoMotel({ usuario: { role: 'camareira' } }, 'governanca_motel', true), true);
assert.strictEqual(podeColecaoMotel({ usuario: { role: 'camareira' } }, 'reservas_motel', true), false);

// Avisos/resumo/paginacao (avisos de evento sem participante)
const avisos = avisosMotel(dados, hoje);
const rotulos = avisos.map(a => a.rotulo);
for (const esperado of ['Saída hoje', 'Governança hoje', 'Manutenção atrasada', 'Evento adulto hoje', 'Solicitação do site']) {
  assert.ok(rotulos.includes(esperado), esperado + ' em ' + rotulos.join(','));
}
assert.ok(!JSON.stringify(avisos).includes('Lua'), 'aviso nao expoe participante');
const resumo = resumoMotel(dados, hoje);
assert.strictEqual(resumo.suites_total, 2);
assert.strictEqual(resumo.suites_ocupadas_agora, 1);
assert.strictEqual(resumo.ocupacao_pct, 50);
assert.strictEqual(resumo.receita_reservas_mes, 500);
assert.strictEqual(resumo.participantes_eventos_hoje, 2);
assert.strictEqual(resumoMotel(visCliente, hoje).participantes_eventos_hoje, 0);
const pagina = paginarMotel(dados.eventos_adultos_motel, { por_pagina: '1', pagina: '2' });
assert.strictEqual(pagina.paginacao.total, 2);
assert.strictEqual(pagina.itens.length, 1);

// Revogar apaga identificacao
const revoga = { ...dados.eventos_adultos_motel[0], status: 'Revogado', consentimento_explicito: 'Não' };
assert.strictEqual(salvar('eventos_adultos_motel', revoga), null);
const apagado = dados.eventos_adultos_motel.find(r => r.id === 'e1');
assert.strictEqual(apagado.apelido, '');
assert.strictEqual(apagado.cliente_id, '');
assert.strictEqual(apagado.status, 'Revogado');
assert.strictEqual(resumoMotel(dados, hoje).participantes_eventos_hoje, 1);

console.log('motel: todos os casos passaram');
