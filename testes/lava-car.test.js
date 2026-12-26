'use strict';
// Lava Car (2026-12-26): validacao servidor sem subir o servidor inteiro.
const assert = require('assert');
const {
  COLECOES, validarRegistroLava, aplicarEfeitosEstoqueLava,
  filtrarDadosLava, podeColecaoLava, avisosLava
} = require('../server-supabase2/rotas/lava-car');

const dados = {};
for (const c of COLECOES) dados[c] = [];
const salvar = (colecao, registro, extras) => {
  registro.id = registro.id || ('id' + Math.random().toString(36).slice(2, 8));
  const erro = validarRegistroLava(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
  if (!erro) {
    const erroEstoque = aplicarEfeitosEstoqueLava(colecao, registro, dados);
    if (erroEstoque) return erroEstoque;
    dados[colecao].push(registro);
  }
  return erro;
};

// Cliente + duplicado documento/matricula
assert.strictEqual(salvar('clientes_lava', { id: 'c1', nome: 'Cliente Teste', documento: '11144477735', matricula_acesso: 'LAV-2612' }), null);
assert.ok(salvar('clientes_lava', { nome: 'Outro', documento: '11144477735' }).includes('já cadastrado'));
assert.ok(salvar('clientes_lava', { nome: 'Outro', matricula_acesso: 'lav-2612' }).includes('já cadastrado'));
assert.ok(validarRegistroLava('clientes_lava', { nome: 'X', documento: '123' }, dados).includes('11 (CPF)'));

// Veiculo: placa valida, duplicada, cliente inexistente
assert.strictEqual(salvar('veiculos_lava', { id: 'v1', cliente_id: 'c1', placa: 'abc1d23', marca: 'VW', modelo: 'Gol', cor: 'Prata' }), null);
assert.strictEqual(dados.veiculos_lava[0].placa, 'ABC1D23');
assert.ok(salvar('veiculos_lava', { cliente_id: 'c1', placa: 'ABC-1D23', modelo: 'Outro' }).includes('já cadastrada'));
assert.ok(salvar('veiculos_lava', { cliente_id: 'nada', placa: 'XYZ9876', modelo: 'Uno' }).includes('não encontrado'));
assert.ok(salvar('veiculos_lava', { cliente_id: 'c1', placa: 'AB12', modelo: 'Uno' }).includes('Placa inválida'));

// Servico com preco cadastrado e sem preco
assert.strictEqual(salvar('servicos_lava', { id: 's1', nome: 'Lavagem completa', tipo: 'Serviço', preco: '80', duracao_min: '60' }), null);
assert.strictEqual(salvar('servicos_lava', { id: 's2', nome: 'Polimento', tipo: 'Serviço' }), null);
assert.ok(salvar('servicos_lava', { nome: 'Lavagem completa' }).includes('já cadastrado'));
assert.ok(salvar('servicos_lava', { nome: 'X', preco: '-1' }).includes('negativo'));

// Agenda: conflito box e veiculo, horario invalido
assert.strictEqual(salvar('agenda_lava', { id: 'a1', data: '2026-12-27', hora_inicio: '09:00', hora_fim: '10:00', box: 'Box 1', cliente_id: 'c1', veiculo_id: 'v1', servico_id: 's1', status: 'Agendado' }), null);
assert.ok(salvar('agenda_lava', { data: '2026-12-27', hora_inicio: '09:30', hora_fim: '10:30', box: 'Box 1', cliente_id: 'c1', veiculo_id: 'v1' }).includes('Conflito de horário'));
assert.ok(salvar('agenda_lava', { data: '2026-12-27', hora_inicio: '09:30', hora_fim: '10:30', box: 'Box 2', cliente_id: 'c1', veiculo_id: 'v1' }).includes('Conflito de horário'));
assert.strictEqual(salvar('agenda_lava', { data: '2026-12-27', hora_inicio: '10:00', hora_fim: '11:00', box: 'Box 1', cliente_id: 'c1', veiculo_id: 'v1' }), null);
assert.ok(salvar('agenda_lava', { data: '2026-12-27', hora_inicio: '11:00', hora_fim: '10:00', box: 'Box 1', cliente_id: 'c1', veiculo_id: 'v1' }).includes('depois da inicial'));

// Patio: etapas, box ocupado, veiculo duplicado no patio
assert.strictEqual(salvar('patio_lava', { id: 'p1', data: '2026-12-26', etapa: 'entrada', box: 'Box 1', cliente_id: 'c1', veiculo_id: 'v1', previsao_pronto: '2026-12-26' }), null);
assert.ok(salvar('patio_lava', { data: '2026-12-26', etapa: 'lavando', box: 'Box 2', cliente_id: 'c1', veiculo_id: 'v1' }).includes('já está no pátio'));
assert.ok(validarRegistroLava('patio_lava', { etapa: 'voando', cliente_id: 'c1', veiculo_id: 'v1' }, dados).includes('Etapa do pátio inválida'));

// Ordem: checklist obrigatorio, valor do preco cadastrado, sem preco recusa, comissao
assert.ok(salvar('ordens_lava', { cliente_id: 'c1', veiculo_id: 'v1', servico_id: 's1' }).includes('checklist de avarias'));
assert.strictEqual(salvar('ordens_lava', { id: 'o1', data: '2026-12-26', cliente_id: 'c1', veiculo_id: 'v1', servico_id: 's1', checklist_avarias: 'sem avarias', fotos_descricao: 'foto entrada frente/traseira', etapa: 'lavando', lavador: 'Lavador Teste', comissao_percentual: '10' }), null);
assert.strictEqual(dados.ordens_lava[0].valor_total, '80');
assert.strictEqual(dados.ordens_lava[0].valor_comissao, '8');
assert.ok(salvar('ordens_lava', { cliente_id: 'c1', veiculo_id: 'v1', servico_id: 's2', checklist_avarias: 'sem avarias' }).includes('nenhum preço é inventado'));
assert.ok(salvar('ordens_lava', { cliente_id: 'c1', veiculo_id: 'nada', servico_id: 's1', checklist_avarias: 'x' }).includes('não encontrado'));
assert.ok(salvar('ordens_lava', { cliente_id: 'c1', veiculo_id: 'v1', servico_id: 's1', checklist_avarias: 'x', venda_pdv_id: '777' }).includes('PDV não encontrada'));

// Insumo + consumo baixa estoque, nunca negativo, idempotente
assert.strictEqual(salvar('insumos_lava', { id: 'i1', nome: 'Shampoo automotivo', unidade: 'litro', quantidade: '10', estoque_minimo: '2' }), null);
assert.strictEqual(salvar('consumos_lava', { id: 'k1', insumo_id: 'i1', quantidade: '1.5', ordem_id: 'o1' }), null);
assert.strictEqual(dados.insumos_lava[0].quantidade, '8.5');
assert.ok(salvar('consumos_lava', { insumo_id: 'i1', quantidade: '99' }).includes('nunca fica negativo'));
assert.strictEqual(dados.insumos_lava[0].quantidade, '8.5');
const deNovo = { ...dados.consumos_lava[0] };
assert.strictEqual(aplicarEfeitosEstoqueLava('consumos_lava', deNovo, dados), null);
assert.strictEqual(dados.insumos_lava[0].quantidade, '8.5');

// Assinatura: valor obrigatorio, lavagens usadas <= incluidas
assert.ok(salvar('assinaturas_lava', { cliente_id: 'c1', plano: 'Mensal', vencimento: '2027-01-26' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('assinaturas_lava', { id: 'as1', cliente_id: 'c1', veiculo_id: 'v1', plano: 'Mensal 4 lavagens', valor_mensal: '199.90', vencimento: '2027-01-02', lavagens_incluidas: '4', lavagens_usadas: '1', pontos_fidelidade: '10' }), null);
assert.ok(salvar('assinaturas_lava', { cliente_id: 'c1', plano: 'X', valor_mensal: '10', vencimento: '2027-01-02', lavagens_incluidas: '2', lavagens_usadas: '3' }).includes('acima das incluídas'));

// Venda avulsa vinculada PDV existente / inexistente
assert.strictEqual(salvar('vendas_lava', { id: 'vd1', data: '2026-12-26', cliente_id: 'c1', veiculo_id: 'v1', ordem_id: 'o1', venda_pdv_id: '9001', lavador: 'Lavador Teste', comissao_percentual: '10' }), null);
assert.strictEqual(dados.vendas_lava[0].valor_total, '80');
assert.ok(salvar('vendas_lava', { cliente_id: 'c1', servico_id: 's1', venda_pdv_id: '123' }).includes('PDV não encontrada'));

// Comissao: soma do periodo, percentual obrigatorio ou valor
assert.strictEqual(salvar('comissoes_lava', { lavador: 'Lavador Teste', periodo: '2026-12', comissao_percentual: '10' }), null);
const com = dados.comissoes_lava[0];
assert.strictEqual(com.realizado, '160'); // ordem 80 + venda 80
assert.strictEqual(com.valor_comissao, '16');
assert.ok(salvar('comissoes_lava', { lavador: 'Lavador Teste', periodo: '2026-12' }).includes('nenhum percentual é inventado'));

// Avisos: pronto, atraso, assinatura vencendo, estoque baixo
dados.patio_lava[0].etapa = 'pronto';
dados.insumos_lava[0].quantidade = '1';
const avisos = avisosLava(dados, '2026-12-26');
assert.ok(avisos.some(a => a.rotulo === 'Veículo pronto'));
assert.ok(avisos.some(a => a.rotulo === 'Assinatura vencendo'));
assert.ok(avisos.some(a => a.rotulo === 'Estoque baixo'));
dados.patio_lava[0].etapa = 'lavando';
dados.patio_lava[0].previsao_pronto = '2026-12-25';
assert.ok(avisosLava(dados, '2026-12-26').some(a => a.rotulo === 'Atraso no pátio'));

// Permissoes por cargo e filtro do cliente (so os dados dele)
const reqCliente = { usuario: { role: 'cliente-lava-car', matricula: 'LAV-2612' } };
assert.strictEqual(podeColecaoLava(reqCliente, 'ordens_lava', false), true);
assert.strictEqual(podeColecaoLava(reqCliente, 'ordens_lava', true), false);
assert.strictEqual(podeColecaoLava({ usuario: { role: 'lavador' } }, 'patio_lava', true), true);
assert.strictEqual(podeColecaoLava({ usuario: { role: 'lavador' } }, 'vendas_lava', true), false);
assert.strictEqual(podeColecaoLava({ usuario: { role: 'caixa-lava-car' } }, 'vendas_lava', true), true);
const filtrado = filtrarDadosLava(reqCliente, dados);
assert.strictEqual(filtrado.clientes_lava.length, 1);
assert.strictEqual(filtrado.clientes_lava[0].documento, undefined);
assert.strictEqual(filtrado.veiculos_lava.length, 1);
assert.strictEqual(filtrado.ordens_lava.length, 1);
assert.strictEqual(filtrado.ordens_lava[0].valor_comissao, undefined);
assert.strictEqual(filtrado.insumos_lava.length, 0);
assert.strictEqual(filtrado.comissoes_lava.length, 0);
const outro = filtrarDadosLava({ usuario: { role: 'cliente-lava-car', matricula: 'OUTRO' } }, dados);
assert.strictEqual(outro.veiculos_lava.length, 0);
assert.strictEqual(outro.ordens_lava.length, 0);

console.log('lava-car: todos os casos passaram');
