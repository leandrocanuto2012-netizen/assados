'use strict';
// Mecanica (2026-12-26): validacao servidor sem subir o servidor inteiro.
const assert = require('assert');
const {
  COLECOES, validarRegistroMec, aplicarEfeitosEstoqueMec,
  filtrarDadosMec, podeColecaoMec, avisosMec
} = require('../server-supabase2/rotas/mecanica');

const dados = {};
for (const c of COLECOES) dados[c] = [];
const salvar = (colecao, registro, extras) => {
  registro.id = registro.id || ('id' + Math.random().toString(36).slice(2, 8));
  const erro = validarRegistroMec(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
  if (!erro) {
    const erroEstoque = aplicarEfeitosEstoqueMec(colecao, registro, dados);
    if (erroEstoque) return erroEstoque;
    dados[colecao].push(registro);
  }
  return erro;
};

// Cliente + duplicado documento/matricula
assert.strictEqual(salvar('clientes_mec', { id: 'c1', nome: 'Cliente Teste', documento: '11144477735', matricula_acesso: 'MEC-2612' }), null);
assert.ok(salvar('clientes_mec', { nome: 'Outro', documento: '11144477735' }).includes('já cadastrado'));
assert.ok(salvar('clientes_mec', { nome: 'Outro', matricula_acesso: 'mec-2612' }).includes('já cadastrado'));
assert.ok(validarRegistroMec('clientes_mec', { nome: 'X', documento: '123' }, dados).includes('11 (CPF)'));

// Veiculo: placa/chassi validos e duplicados, km negativo, cliente inexistente
assert.strictEqual(salvar('veiculos_mec', { id: 'v1', cliente_id: 'c1', placa: 'abc1d23', chassi: '9BWZZZ377VT004251', marca: 'VW', modelo: 'Gol', ano: '2020', km_atual: '95000' }), null);
assert.strictEqual(dados.veiculos_mec[0].placa, 'ABC1D23');
assert.ok(salvar('veiculos_mec', { cliente_id: 'c1', placa: 'ABC-1D23', modelo: 'Outro' }).includes('já cadastrada'));
assert.ok(salvar('veiculos_mec', { cliente_id: 'c1', placa: 'XYZ9876', chassi: '9BWZZZ377VT004251', modelo: 'Uno' }).includes('Chassi já cadastrado'));
assert.ok(salvar('veiculos_mec', { cliente_id: 'c1', placa: 'XYZ9876', chassi: 'CURTO', modelo: 'Uno' }).includes('17 caracteres'));
assert.ok(salvar('veiculos_mec', { cliente_id: 'nada', placa: 'XYZ9876', modelo: 'Uno' }).includes('não encontrado'));
assert.ok(salvar('veiculos_mec', { cliente_id: 'c1', placa: 'AB12', modelo: 'Uno' }).includes('Placa inválida'));
assert.ok(salvar('veiculos_mec', { cliente_id: 'c1', placa: 'XYZ9876', modelo: 'Uno', km_atual: '-5' }).includes('negativo'));

// Servico mao de obra com preco cadastrado e sem preco
assert.strictEqual(salvar('servicos_mec', { id: 's1', nome: 'Troca de embreagem', preco: '600', tempo_horas: '4' }), null);
assert.strictEqual(salvar('servicos_mec', { id: 's2', nome: 'Diagnóstico elétrico' }), null);
assert.ok(salvar('servicos_mec', { nome: 'Troca de embreagem' }).includes('já cadastrado'));
assert.ok(salvar('servicos_mec', { nome: 'X', preco: '-1' }).includes('negativo'));

// Agenda: conflito elevador, veiculo e mecanico; horario invalido
assert.strictEqual(salvar('agenda_mec', { id: 'a1', data: '2026-12-27', hora_inicio: '09:00', hora_fim: '11:00', elevador: 'Elevador 1', cliente_id: 'c1', veiculo_id: 'v1', servico_id: 's1', mecanico: 'Mecânico Teste', status: 'Agendado' }), null);
assert.ok(salvar('agenda_mec', { data: '2026-12-27', hora_inicio: '10:00', hora_fim: '12:00', elevador: 'Elevador 1', cliente_id: 'c1', veiculo_id: 'v1' }).includes('Conflito de horário'));
assert.ok(salvar('agenda_mec', { data: '2026-12-27', hora_inicio: '10:00', hora_fim: '12:00', elevador: 'Elevador 2', cliente_id: 'c1', veiculo_id: 'v1' }).includes('Conflito de horário'));
assert.strictEqual(salvar('agenda_mec', { data: '2026-12-27', hora_inicio: '11:00', hora_fim: '12:00', elevador: 'Elevador 1', cliente_id: 'c1', veiculo_id: 'v1' }), null);
assert.ok(salvar('agenda_mec', { data: '2026-12-27', hora_inicio: '12:00', hora_fim: '11:00', elevador: 'Elevador 1', cliente_id: 'c1', veiculo_id: 'v1' }).includes('depois da inicial'));

// OS: checklist/combustivel obrigatorios, orcamento calculado, aprovacao
assert.ok(salvar('ordens_mec', { cliente_id: 'c1', veiculo_id: 'v1', diagnostico: 'embreagem patinando' }).includes('checklist de entrada'));
assert.ok(salvar('ordens_mec', { cliente_id: 'c1', veiculo_id: 'v1', diagnostico: 'x', checklist_entrada: 'sem avarias' }).includes('combustível'));
assert.ok(salvar('ordens_mec', { cliente_id: 'c1', veiculo_id: 'nada', diagnostico: 'x', checklist_entrada: 'x', combustivel: '1/2' }).includes('não encontrado'));
// execucao sem aprovacao registrada recusa
assert.ok(salvar('ordens_mec', { cliente_id: 'c1', veiculo_id: 'v1', diagnostico: 'x', checklist_entrada: 'sem avarias', combustivel: '1/2', etapa: 'execucao', valor_pecas: '100', valor_mao_obra: '200' }).includes('aprovação do cliente registrada'));
// aprovado sem canal/data recusa
assert.ok(salvar('ordens_mec', { cliente_id: 'c1', veiculo_id: 'v1', diagnostico: 'x', checklist_entrada: 'sem avarias', combustivel: '1/2', etapa: 'aprovada', aprovacao_cliente: 'Aprovado', valor_pecas: '100' }).includes('aprovou o orçamento'));
// orcamento: pecas 800 + mao de obra preco cadastrado 600 - desconto 100 = 1300
assert.strictEqual(salvar('ordens_mec', { id: 'o1', data: '2026-12-26', cliente_id: 'c1', veiculo_id: 'v1', km_entrada: '95000', diagnostico: 'embreagem patinando', servico_id: 's1', pecas_orcamento: 'kit embreagem', valor_pecas: '800', desconto: '100', checklist_entrada: 'risco porta esquerda', combustivel: '1/2', etapa: 'execucao', elevador: 'Elevador 1', mecanico: 'Mecânico Teste', aprovacao_cliente: 'Aprovado', aprovacao_registro: 'WhatsApp', aprovacao_data: '2026-12-26', comissao_percentual: '10' }), null);
assert.strictEqual(dados.ordens_mec[0].valor_mao_obra, '600');
assert.strictEqual(dados.ordens_mec[0].valor_total, '1300');
assert.strictEqual(dados.ordens_mec[0].valor_comissao, '130');
// desconto maior que o total recusa; PDV inexistente recusa
assert.ok(salvar('ordens_mec', { cliente_id: 'c1', veiculo_id: 'v1', diagnostico: 'x', checklist_entrada: 'x', combustivel: '1/2', valor_pecas: '100', desconto: '500' }).includes('negativo'));
assert.ok(salvar('ordens_mec', { cliente_id: 'c1', veiculo_id: 'v1', diagnostico: 'x', checklist_entrada: 'x', combustivel: '1/2', valor_pecas: '100', venda_pdv_id: '777' }).includes('PDV não encontrada'));

// Pecas + aplicacao baixa estoque, nunca negativo, idempotente
assert.strictEqual(salvar('pecas_mec', { id: 'p1', nome: 'Kit embreagem', codigo: 'KE-001', aplicacao: 'VW Gol 1.0 2018-2022', unidade: 'kit', quantidade: '5', estoque_minimo: '1', custo: '500', preco_venda: '800' }), null);
assert.ok(salvar('pecas_mec', { nome: 'Outra', codigo: 'ke-001', quantidade: '1' }).includes('já cadastrado'));
assert.strictEqual(salvar('consumos_mec', { id: 'k1', data: '2026-12-26', peca_id: 'p1', quantidade: '1', ordem_id: 'o1', mecanico: 'Mecânico Teste' }), null);
assert.strictEqual(dados.pecas_mec[0].quantidade, '4');
assert.strictEqual(dados.consumos_mec[0].valor_total, '800');
assert.ok(salvar('consumos_mec', { peca_id: 'p1', quantidade: '99' }).includes('nunca fica negativo'));
assert.strictEqual(dados.pecas_mec[0].quantidade, '4');
const deNovo = { ...dados.consumos_mec[0] };
assert.strictEqual(aplicarEfeitosEstoqueMec('consumos_mec', deNovo, dados), null);
assert.strictEqual(dados.pecas_mec[0].quantidade, '4');

// Fornecedor + compra com entrada no estoque
assert.strictEqual(salvar('fornecedores_mec', { id: 'f1', nome: 'Auto Peças Teste', documento: '11222333000181' }), null);
assert.ok(salvar('fornecedores_mec', { nome: 'Outro', documento: '11222333000181' }).includes('já cadastrado'));
assert.strictEqual(salvar('compras_mec', { id: 'cp1', data: '2026-12-26', fornecedor_id: 'f1', peca_id: 'p1', quantidade: '2', custo_unitario: '500', entrar_estoque: 'Sim', status: 'Recebida' }), null);
assert.strictEqual(dados.compras_mec[0].valor_total, '1000');
assert.strictEqual(dados.pecas_mec[0].quantidade, '6');
assert.ok(salvar('compras_mec', { fornecedor_id: 'nada', peca: 'X', quantidade: '1', custo_unitario: '10' }).includes('não encontrado'));
assert.ok(salvar('compras_mec', { fornecedor: 'X', peca: 'Y', quantidade: '1' }).includes('nenhum custo é inventado'));

// Garantia: vencimento calculado da data informada; divergencia recusa
assert.strictEqual(salvar('garantias_mec', { id: 'g1', cliente_id: 'c1', veiculo_id: 'v1', ordem_id: 'o1', tipo: 'Serviço e peça', descricao: 'embreagem (kit + mão de obra)', data_inicio: '2026-12-26', garantia_dias: '90', garantia_km: '10000' }), null);
assert.strictEqual(dados.garantias_mec[0].vencimento, '2027-03-26');
assert.ok(salvar('garantias_mec', { descricao: 'x', data_inicio: '2026-12-26', garantia_dias: '90', vencimento: '2027-01-01' }).includes('não bate'));
assert.ok(salvar('garantias_mec', { descricao: 'x', data_inicio: '2026-12-26' }).includes('nenhum prazo é inventado'));

// Revisao preventiva: km/data, km proxima maior que atual
assert.strictEqual(salvar('revisoes_mec', { id: 'r1', cliente_id: 'c1', veiculo_id: 'v1', tipo: 'Troca de óleo', km_atual: '95000', km_proxima: '100000', data_proxima: '2027-01-05' }), null);
assert.ok(salvar('revisoes_mec', { cliente_id: 'c1', veiculo_id: 'v1', tipo: 'X', km_atual: '95000', km_proxima: '90000' }).includes('maior que o km atual'));
assert.ok(salvar('revisoes_mec', { cliente_id: 'c1', veiculo_id: 'v1', tipo: 'X' }).includes('nenhum prazo é inventado'));

// Plano de manutencao: valor obrigatorio, usadas <= incluidas
assert.ok(salvar('assinaturas_mec', { cliente_id: 'c1', plano: 'Mensal', vencimento: '2027-01-26' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('assinaturas_mec', { id: 'as1', cliente_id: 'c1', veiculo_id: 'v1', plano: 'Manutenção mensal', valor_mensal: '149.90', vencimento: '2027-01-02', revisoes_incluidas: '4', revisoes_usadas: '1', status: 'Ativa' }), null);
assert.ok(salvar('assinaturas_mec', { cliente_id: 'c1', plano: 'X', valor_mensal: '10', vencimento: '2027-01-02', revisoes_incluidas: '2', revisoes_usadas: '3' }).includes('acima das incluídas'));

// Venda vinculada PDV existente / inexistente; valor da ordem
assert.strictEqual(salvar('vendas_mec', { id: 'vd1', data: '2026-12-26', cliente_id: 'c1', veiculo_id: 'v1', ordem_id: 'o1', venda_pdv_id: '9001', mecanico: 'Mecânico Teste', comissao_percentual: '10' }), null);
assert.strictEqual(dados.vendas_mec[0].valor_total, '1300');
assert.ok(salvar('vendas_mec', { cliente_id: 'c1', servico: 'X', valor_total: '100', venda_pdv_id: '123' }).includes('PDV não encontrada'));

// Comissao: soma do periodo (ordem 1300 + venda 1300), percentual obrigatorio ou valor
assert.strictEqual(salvar('comissoes_mec', { mecanico: 'Mecânico Teste', periodo: '2026-12', comissao_percentual: '10' }), null);
const com = dados.comissoes_mec[0];
assert.strictEqual(com.realizado, '2600');
assert.strictEqual(com.valor_comissao, '260');
assert.ok(salvar('comissoes_mec', { mecanico: 'Mecânico Teste', periodo: '2026-12' }).includes('nenhum percentual é inventado'));

// Avisos: pronto, aguardando aprovacao, garantia/revisao/plano vencendo, estoque baixo
dados.ordens_mec[0].etapa = 'pronto';
dados.pecas_mec[0].quantidade = '1';
const avisos = avisosMec(dados, '2026-12-26');
assert.ok(avisos.some(a => a.rotulo === 'Veículo pronto'));
assert.ok(avisos.some(a => a.rotulo === 'Revisão vencendo'));
assert.ok(avisos.some(a => a.rotulo === 'Plano de manutenção vencendo'));
assert.ok(avisos.some(a => a.rotulo === 'Estoque baixo'));
dados.ordens_mec[0].etapa = 'aguardando_aprovacao';
assert.ok(avisosMec(dados, '2026-12-26').some(a => a.rotulo === 'Orçamento aguardando aprovação'));
dados.veiculos_mec[0].km_atual = '100500';
dados.revisoes_mec[0].data_proxima = '2027-06-01';
assert.ok(avisosMec(dados, '2026-12-26').some(a => a.rotulo === 'Revisão vencida (km)'));

// Permissoes por cargo e filtro do cliente (so os dados dele, sem escrever)
const reqCliente = { usuario: { role: 'cliente-mecanica', matricula: 'MEC-2612' } };
assert.strictEqual(podeColecaoMec(reqCliente, 'ordens_mec', false), true);
assert.strictEqual(podeColecaoMec(reqCliente, 'ordens_mec', true), false);
assert.strictEqual(podeColecaoMec({ usuario: { role: 'mecanico' } }, 'ordens_mec', true), true);
assert.strictEqual(podeColecaoMec({ usuario: { role: 'mecanico' } }, 'vendas_mec', true), false);
assert.strictEqual(podeColecaoMec({ usuario: { role: 'auxiliar-mecanica' } }, 'consumos_mec', true), true);
assert.strictEqual(podeColecaoMec({ usuario: { role: 'caixa-mecanica' } }, 'vendas_mec', true), true);
assert.strictEqual(podeColecaoMec({ usuario: { role: 'atendente-mecanica' } }, 'agenda_mec', true), true);
const filtrado = filtrarDadosMec(reqCliente, dados);
assert.strictEqual(filtrado.clientes_mec.length, 1);
assert.strictEqual(filtrado.clientes_mec[0].documento, undefined);
assert.strictEqual(filtrado.veiculos_mec.length, 1);
assert.strictEqual(filtrado.ordens_mec.length, 1);
assert.strictEqual(filtrado.ordens_mec[0].valor_comissao, undefined);
assert.strictEqual(filtrado.garantias_mec.length, 1);
assert.strictEqual(filtrado.revisoes_mec.length, 1);
assert.strictEqual(filtrado.pecas_mec.length, 0);
assert.strictEqual(filtrado.fornecedores_mec.length, 0);
assert.strictEqual(filtrado.compras_mec.length, 0);
assert.strictEqual(filtrado.comissoes_mec.length, 0);
const outro = filtrarDadosMec({ usuario: { role: 'cliente-mecanica', matricula: 'OUTRO' } }, dados);
assert.strictEqual(outro.veiculos_mec.length, 0);
assert.strictEqual(outro.ordens_mec.length, 0);

console.log('mecanica: todos os casos passaram');
