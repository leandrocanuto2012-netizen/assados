'use strict';
// Resort 5 estrelas (2026-12-26): validacao servidor sem subir o servidor inteiro.
const assert = require('assert');
const {
  COLECOES, validarRegistroResort, filtrarDadosResort,
  podeColecaoResort, avisosResort
} = require('../server-supabase2/rotas/resort');

const dados = {};
for (const c of COLECOES) dados[c] = [];
const salvar = (colecao, registro, extras) => {
  registro.id = registro.id || ('id' + Math.random().toString(36).slice(2, 8));
  const erro = validarRegistroResort(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
  if (!erro) dados[colecao].push(registro);
  return erro;
};

// Unidade duplicada codigo/nome, capacidade
assert.strictEqual(salvar('unidades_resort', { id: 'u1', nome: 'Suíte Vista Mar 101', codigo: 'SVM-101', tipo: 'Suíte', capacidade: '3', vista: 'mar' }), null);
assert.ok(salvar('unidades_resort', { nome: 'Outra', codigo: 'svm-101', capacidade: '2' }).includes('já cadastrado'));
assert.ok(salvar('unidades_resort', { nome: 'Suíte Vista Mar 101', capacidade: '2' }).includes('já cadastrado'));
assert.ok(salvar('unidades_resort', { nome: 'Villa 1', capacidade: '0' }).includes('maior que zero'));
assert.strictEqual(salvar('unidades_resort', { id: 'u2', nome: 'Villa Praia 3', codigo: 'VP-3', tipo: 'Villa', capacidade: '6' }), null);

// Tarifa so cadastrada
assert.ok(salvar('tarifas_resort', { tipo_unidade: 'Suíte', temporada: 'Alta' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('tarifas_resort', { id: 't1', unidade_id: 'u1', temporada: 'Alta temporada', inicio: '2026-12-20', fim: '2027-01-31', ocupacao: '2', diaria: '1200', all_inclusive: 'Sim' }), null);
assert.ok(salvar('tarifas_resort', { unidade_id: 'nada', temporada: 'Alta', diaria: '100' }).includes('não encontrada'));

// Hospede duplicado
assert.strictEqual(salvar('hospedes_resort', { id: 'h1', nome: 'Hóspede Teste', documento: '11144477735', matricula_acesso: 'RESORT-2612' }), null);
assert.ok(salvar('hospedes_resort', { nome: 'Outro', documento: '11144477735' }).includes('já cadastrado'));
assert.ok(salvar('hospedes_resort', { nome: 'Outro', matricula_acesso: 'resort-2612' }).includes('já cadastrado'));

// Reserva: hospede/unidade existentes, periodo, capacidade, total tarifa cadastrada
assert.ok(salvar('reservas_resort', { hospede_id: 'nada', unidade_id: 'u1', checkin: '2026-12-26', checkout: '2026-12-29', diaria: '1000' }).includes('não encontrado'));
assert.ok(salvar('reservas_resort', { hospede_id: 'h1', unidade_id: 'nada', checkin: '2026-12-26', checkout: '2026-12-29', diaria: '1000' }).includes('não encontrada'));
assert.ok(salvar('reservas_resort', { hospede_id: 'h1', unidade_id: 'u1', checkin: '2026-12-29', checkout: '2026-12-26', diaria: '1000' }).includes('depois do check-in'));
assert.ok(salvar('reservas_resort', { hospede_id: 'h1', unidade_id: 'u1', checkin: '2026-12-26', checkout: '2026-12-29', hospedes: '5', diaria: '1000' }).includes('comporta até 3'));
assert.ok(salvar('reservas_resort', { hospede_id: 'h1', unidade_id: 'u1', checkin: '2026-12-26', checkout: '2026-12-29' }).includes('nenhum preço é inventado'));
// 3 diarias x 1200 tarifa - 600 desconto = 3000
assert.strictEqual(salvar('reservas_resort', { id: 'r1', hospede_id: 'h1', unidade_id: 'u1', checkin: '2026-12-26', checkout: '2026-12-29', hospedes: '2', tarifa_id: 't1', desconto: '600', status: 'Check-in', responsavel_venda: 'Recepção Teste', comissao_percentual: '5' }), null);
assert.strictEqual(dados.reservas_resort[0].noites, '3');
assert.strictEqual(dados.reservas_resort[0].diaria, '1200');
assert.strictEqual(dados.reservas_resort[0].valor_total, '3000');
assert.strictEqual(dados.reservas_resort[0].all_inclusive, 'Sim');
// conflito periodo mesma unidade; checkout = checkin do outro nao conflita
assert.ok(salvar('reservas_resort', { hospede_id: 'h1', unidade_id: 'u1', checkin: '2026-12-28', checkout: '2026-12-30', diaria: '1000', status: 'Confirmada' }).includes('Conflito de reserva'));
assert.strictEqual(salvar('reservas_resort', { id: 'r2', hospede_id: 'h1', unidade_id: 'u1', checkin: '2026-12-29', checkout: '2026-12-31', diaria: '1000', status: 'Confirmada' }), null);
// cancelada nao bloqueia
assert.strictEqual(salvar('reservas_resort', { hospede_id: 'h1', unidade_id: 'u2', checkin: '2026-12-26', checkout: '2026-12-29', diaria: '2000', status: 'Cancelada' }), null);
assert.strictEqual(salvar('reservas_resort', { hospede_id: 'h1', unidade_id: 'u2', checkin: '2026-12-26', checkout: '2026-12-29', diaria: '2000', status: 'Reservada' }), null);

// Governanca + manutencao
assert.strictEqual(salvar('governanca_resort', { id: 'g1', data: '2026-12-26', unidade_id: 'u1', tipo: 'Limpeza', responsavel: 'Camareira Teste', status: 'Pendente' }), null);
assert.ok(salvar('governanca_resort', { data: '2026-12-26', unidade_id: 'nada' }).includes('não encontrada'));
assert.strictEqual(salvar('manutencao_resort', { id: 'm1', data: '2026-12-26', unidade_id: 'u2', descricao: 'ar-condicionado não gela', prioridade: 'Alta', previsao: '2026-12-25', status: 'Aberta' }), null);
assert.ok(salvar('manutencao_resort', { local: 'Piscina' }).includes('descrição da manutenção'));

// Consumo so reserva ativa, preco informado ou all-inclusive
assert.strictEqual(salvar('consumos_resort', { id: 'c1', data: '2026-12-26', reserva_id: 'r1', categoria: 'Restaurante', item: 'Jantar degustação', quantidade: '2', preco_unitario: '350' }), null);
assert.strictEqual(dados.consumos_resort[0].valor_total, '700');
assert.strictEqual(dados.consumos_resort[0].hospede_id, 'h1');
assert.strictEqual(salvar('consumos_resort', { data: '2026-12-26', reserva_id: 'r1', categoria: 'Spa', item: 'Massagem', incluido_all_inclusive: 'Sim' }), null);
assert.strictEqual(dados.consumos_resort[1].valor_total, '0');
const reservaCancelada = dados.reservas_resort.find(r => r.status === 'Cancelada');
assert.ok(salvar('consumos_resort', { reserva_id: reservaCancelada.id, item: 'X', preco_unitario: '10' }).includes('reserva ativa'));
assert.ok(salvar('consumos_resort', { reserva_id: 'r1', item: 'Sem preço' }).includes('nenhum preço é inventado'));
assert.ok(salvar('consumos_resort', { reserva_id: 'nada', item: 'X', preco_unitario: '10' }).includes('não encontrada'));

// Eventos, pacotes, fidelidade
assert.strictEqual(salvar('eventos_resort', { id: 'e1', nome: 'Jantar romântico', tipo: 'Jantar', data: '2026-12-26', local: 'Deck', participantes: '2', hospede_id: 'h1', reserva_id: 'r1', valor_total: '800' }), null);
assert.ok(salvar('pacotes_resort', { nome: 'All-inclusive 5 noites' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('pacotes_resort', { id: 'p1', nome: 'All-inclusive 5 noites', tipo: 'All-inclusive', preco: '7500', noites: '5', all_inclusive: 'Sim', inclui: 'refeições e bebidas' }), null);
assert.ok(salvar('pacotes_resort', { nome: 'All-inclusive 5 noites', preco: '1' }).includes('já cadastrado'));
assert.strictEqual(salvar('fidelidade_resort', { id: 'f1', hospede_id: 'h1', programa: 'Resort Club', nivel: 'Gold', pontos: '10000', pontos_resgatados: '2000', vencimento: '2027-01-10' }), null);
assert.strictEqual(dados.fidelidade_resort[0].saldo_pontos, '8000');
assert.ok(salvar('fidelidade_resort', { hospede_id: 'h1', programa: 'X', pontos: '100', pontos_resgatados: '200' }).includes('acima do saldo'));

// Venda vinculada PDV / inexistente; valor da reserva
assert.strictEqual(salvar('vendas_resort', { id: 'v1', data: '2026-12-26', hospede_id: 'h1', reserva_id: 'r1', venda_pdv_id: '9001', responsavel: 'Recepção Teste', comissao_percentual: '5' }), null);
assert.strictEqual(dados.vendas_resort[0].valor_total, '3000');
assert.ok(salvar('vendas_resort', { descricao: 'X', valor_total: '100', venda_pdv_id: '123' }).includes('PDV não encontrada'));

// Comissao: venda 3000 + reserva r1 3000 (checkin dez, confirmada/check-in) = 6000; 5% = 300
assert.strictEqual(salvar('comissoes_resort', { responsavel: 'Recepção Teste', periodo: '2026-12', comissao_percentual: '5' }), null);
assert.strictEqual(dados.comissoes_resort[0].realizado, '6000');
assert.strictEqual(dados.comissoes_resort[0].valor_comissao, '300');
assert.ok(salvar('comissoes_resort', { responsavel: 'Recepção Teste', periodo: '2026-12' }).includes('nenhum percentual é inventado'));

// Lead site so LGPD
assert.ok(salvar('leads_resort', { nome: 'Lead', telefone: '41999990000', checkin: '2027-01-10', checkout: '2027-01-12' }).includes('consentimento LGPD'));
assert.strictEqual(salvar('leads_resort', { id: 'l1', nome: 'Lead Teste', telefone: '41999990000', checkin: '2027-01-10', checkout: '2027-01-12', hospedes: '2', tipo_unidade: 'Suíte', consentimento_lgpd: 'Sim', origem: 'site-reserva' }), null);
assert.ok(salvar('leads_resort', { nome: 'Lead', email: 'a@b.c', checkin: '2027-01-12', checkout: '2027-01-10', consentimento_lgpd: 'Sim' }).includes('depois do check-in'));

// Avisos check-in/out, governanca, manutencao, evento, fidelidade, lead
const avisos = avisosResort(dados, '2026-12-26');
assert.ok(avisos.some(a => a.rotulo === 'Governança hoje'));
assert.ok(avisos.some(a => a.rotulo === 'Manutenção atrasada'));
assert.ok(avisos.some(a => a.rotulo === 'Evento hoje'));
assert.ok(avisos.some(a => a.rotulo === 'Fidelidade vencendo'));
assert.ok(avisos.some(a => a.rotulo === 'Solicitação do site'));
dados.reservas_resort[0].status = 'Confirmada';
assert.ok(avisosResort(dados, '2026-12-26').some(a => a.rotulo === 'Check-in hoje'));
dados.reservas_resort[0].status = 'Check-in';
assert.ok(avisosResort(dados, '2026-12-29').some(a => a.rotulo === 'Check-out hoje'));

// Permissoes e filtro hospede (so dele, sem escrever)
const reqHospede = { usuario: { role: 'hospede-resort', matricula: 'RESORT-2612' } };
assert.strictEqual(podeColecaoResort(reqHospede, 'reservas_resort', false), true);
assert.strictEqual(podeColecaoResort(reqHospede, 'reservas_resort', true), false);
assert.strictEqual(podeColecaoResort({ usuario: { role: 'recepcao-resort' } }, 'reservas_resort', true), true);
assert.strictEqual(podeColecaoResort({ usuario: { role: 'camareira' } }, 'governanca_resort', true), true);
assert.strictEqual(podeColecaoResort({ usuario: { role: 'camareira' } }, 'reservas_resort', true), false);
assert.strictEqual(podeColecaoResort({ usuario: { role: 'governanta' } }, 'governanca_resort', true), true);
assert.strictEqual(podeColecaoResort({ usuario: { role: 'concierge' } }, 'consumos_resort', true), true);
assert.strictEqual(podeColecaoResort({ usuario: { role: 'caixa-resort' } }, 'vendas_resort', true), true);
const filtrado = filtrarDadosResort(reqHospede, dados);
assert.strictEqual(filtrado.hospedes_resort.length, 1);
assert.strictEqual(filtrado.hospedes_resort[0].documento, undefined);
assert.ok(filtrado.reservas_resort.length >= 1);
assert.strictEqual(filtrado.consumos_resort.length, 2);
assert.strictEqual(filtrado.governanca_resort.length, 0);
assert.strictEqual(filtrado.manutencao_resort.length, 0);
assert.strictEqual(filtrado.comissoes_resort.length, 0);
assert.strictEqual(filtrado.leads_resort.length, 0);
const outro = filtrarDadosResort({ usuario: { role: 'hospede-resort', matricula: 'OUTRO' } }, dados);
assert.strictEqual(outro.reservas_resort.length, 0);
assert.strictEqual(outro.consumos_resort.length, 0);

console.log('resort: todos os casos passaram');
// Otimizacao 26/12: resumo ocupacao + paginacao
const { resumoResort, paginarResort } = require('../server-supabase2/rotas/resort');
const resumo = resumoResort({ unidades_resort: [{ id: 1 }, { id: 2 }],
  reservas_resort: [{ id: 1, unidade_id: 1, status: 'Check-in', checkin: '2026-12-26',
    checkout: '2026-12-29', noites: '3', hospedes: '2', valor_total: '3000' }],
  governanca_resort: [{ data: '2026-12-26', status: 'Pendente' }],
  manutencao_resort: [{ status: 'Aberta' }], leads_resort: [{ status: 'Novo' }] }, '2026-12-26');
assert.strictEqual(resumo.ocupacao_pct, 50);
assert.strictEqual(resumo.adr_mes, 1000);
assert.strictEqual(resumo.hospedes_em_casa, 2);
const pagina = paginarResort([1, 2, 3, 4, 5], { pagina: 2, por_pagina: 2 });
assert.deepStrictEqual(pagina.itens, [3, 4]);
assert.strictEqual(pagina.paginacao.total, 5);
console.log('resort otimizacao: resumo e paginacao passaram');
