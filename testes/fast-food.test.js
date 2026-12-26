'use strict';
// Fast Food Drive-Thru (2026-12-26): validacao servidor sem subir o servidor inteiro.
const assert = require('assert');
const {
  COLECOES, validarRegistroFastFood, filtrarDadosFastFood,
  podeColecaoFastFood, avisosFastFood
} = require('../server-supabase2/rotas/fast-food');

const dados = {};
for (const c of COLECOES) dados[c] = [];
const salvar = (colecao, registro, extras) => {
  registro.id = registro.id || ('id' + Math.random().toString(36).slice(2, 8));
  const erro = validarRegistroFastFood(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
  if (!erro) dados[colecao].push(registro);
  return erro;
};

// Cardapio: preco so cadastrado, duplicado
assert.ok(salvar('cardapio_ff', { nome: 'X-Burger', tipo: 'Item' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('cardapio_ff', { id: 'i1', nome: 'Combo 1', tipo: 'Combo', categoria: 'Combos', preco: '35', tempo_preparo_min: '10' }), null);
assert.ok(salvar('cardapio_ff', { nome: 'combo 1', preco: '30' }).includes('já cadastrado'));
assert.strictEqual(salvar('cardapio_ff', { id: 'i2', nome: 'Bacon extra', tipo: 'Adicional', preco: '6' }), null);
assert.strictEqual(salvar('cardapio_ff', { id: 'i3', nome: 'X-Burger', tipo: 'Item', categoria: 'Lanches', preco: '25' }), null);

// Cliente duplicado
assert.strictEqual(salvar('clientes_ff', { id: 'c1', nome: 'Cliente Teste', documento: '11144477735', matricula_acesso: 'FF-2612' }), null);
assert.ok(salvar('clientes_ff', { nome: 'Outro', documento: '11144477735' }).includes('já cadastrado'));

// Cupom cadastrado, validade, minimo
assert.ok(salvar('cupons_ff', { codigo: 'COMBO10' }).includes('nenhum desconto é inventado'));
assert.strictEqual(salvar('cupons_ff', { id: 'cp1', codigo: 'COMBO10', desconto_percentual: '10', pedido_minimo: '50', validade_inicio: '2026-12-01', validade_fim: '2026-12-31', uso_maximo: '100', usados: '0' }), null);
assert.ok(salvar('cupons_ff', { codigo: 'combo10', desconto_percentual: '5' }).includes('já cadastrado'));

// Insumos + ficha tecnica
assert.strictEqual(salvar('insumos_ff', { id: 'in1', nome: 'Pão brioche', unidade: 'un', estoque: '50', estoque_minimo: '10' }), null);
assert.strictEqual(salvar('insumos_ff', { id: 'in2', nome: 'Blend 180g', unidade: 'un', estoque: '5', estoque_minimo: '10' }), null);
assert.ok(salvar('insumos_ff', { nome: 'Queijo', estoque: '-1' }).includes('negativo'));
assert.strictEqual(salvar('ficha_ff', { id: 'f1', item_id: 'i1', insumo_id: 'in1', quantidade_por_item: '1' }), null);
assert.strictEqual(salvar('ficha_ff', { id: 'f2', item_id: 'i1', insumo_id: 'in2', quantidade_por_item: '1' }), null);
assert.ok(salvar('ficha_ff', { item_id: 'i1', insumo_id: 'in1', quantidade_por_item: '2' }).includes('já cadastrada'));
assert.ok(salvar('ficha_ff', { item_id: 'nada', insumo_id: 'in1', quantidade_por_item: '1' }).includes('não encontrado'));

// Entregador + zona/taxa cadastrada
assert.strictEqual(salvar('entregadores_ff', { id: 'e1', nome: 'Entregador Teste', veiculo: 'Moto', placa: 'MOT1A23' }), null);
assert.ok(salvar('entregas_ff', { zona: 'Centro' }).includes('nenhuma taxa é inventada'));
assert.strictEqual(salvar('entregas_ff', { id: 'z1', zona: 'Centro', taxa: '8', tempo_estimado_min: '30' }), null);

// Pedido drive-thru: 2 combos (70) + 2 adicionais (12) = 82 - cupom 10% (8.2) = 73.8
const pedido = { id: 'p1', cliente_id: 'c1', canal: 'Drive-thru', item_id: 'i1', quantidade: '2',
  adicional_id: 'i2', quantidade_adicional: '2', cupom_codigo: 'COMBO10', data: '2026-12-26',
  etapa: 'Recebido', posicao_fila: '1', janela_pedido: '2026-12-26T12:00',
  janela_pagamento: '2026-12-26T12:03', janela_retirada: '2026-12-26T12:12',
  recebido_em: '2026-12-26T12:00', previsao: '2026-12-26T12:12',
  responsavel: 'Atendente Teste', comissao_percentual: '5' };
assert.strictEqual(salvar('pedidos_ff', pedido), null);
assert.strictEqual(pedido.subtotal, '82');
assert.strictEqual(pedido.desconto_cupom, '8.2');
assert.strictEqual(pedido.valor_total, '73.8');
assert.ok(pedido.baixa_descricao.includes('Pão brioche'));
// Conflito posicao fila drive-thru
assert.ok(salvar('pedidos_ff', { canal: 'Drive-thru', item_id: 'i3', posicao_fila: '1', etapa: 'Preparo' }).includes('Conflito na fila'));
// Janelas fora de ordem
assert.ok(salvar('pedidos_ff', { canal: 'Drive-thru', item_id: 'i3', janela_pedido: '2026-12-26T12:10', janela_pagamento: '2026-12-26T12:05' }).includes('depois da janela do pedido'));
// Cupom abaixo do minimo / inexistente / vencido
assert.ok(salvar('pedidos_ff', { canal: 'Balcão', item_id: 'i3', cupom_codigo: 'COMBO10', data: '2026-12-26' }).includes('pedido mínimo'));
assert.ok(salvar('pedidos_ff', { canal: 'Balcão', item_id: 'i3', cupom_codigo: 'NADA' }).includes('não encontrado'));
assert.ok(salvar('pedidos_ff', { canal: 'Balcão', item_id: 'i1', quantidade: '2', cupom_codigo: 'COMBO10', data: '2027-01-15' }).includes('venceu'));
// Sem item e sem total: preco nao inventado; item inexistente
assert.ok(salvar('pedidos_ff', { canal: 'Balcão' }).includes('nenhum preço é inventado'));
assert.ok(salvar('pedidos_ff', { canal: 'Balcão', item_id: 'nada' }).includes('não encontrado'));
// Delivery sem taxa recusa; com zona cadastrada soma taxa: 35 + 8 = 43
assert.ok(salvar('pedidos_ff', { canal: 'Delivery', item_id: 'i1' }).includes('nenhuma taxa é inventada'));
const delivery = { id: 'p2', cliente_id: 'c1', canal: 'Delivery', item_id: 'i1', entrega_id: 'z1',
  entregador_id: 'e1', etapa: 'Preparo', recebido_em: '2026-12-26T12:20', previsao: '2026-12-25T13:00',
  responsavel: 'Atendente Teste' };
assert.strictEqual(salvar('pedidos_ff', delivery), null);
assert.strictEqual(delivery.taxa_entrega, '8');
assert.strictEqual(delivery.valor_total, '43');
// Estoque insuficiente pela ficha: blend 5, pedido de 6 combos precisa 6
assert.ok(salvar('pedidos_ff', { canal: 'Balcão', item_id: 'i1', quantidade: '6' }).includes('Estoque insuficiente'));
// Etapas/tempos KDS: pronto 12 min depois do recebido
const kds = { id: 'p3', canal: 'Retirada', item_id: 'i3', etapa: 'Pronto',
  recebido_em: '2026-12-26T13:00', pronto_em: '2026-12-26T13:12', responsavel: 'Atendente Teste' };
assert.strictEqual(salvar('pedidos_ff', kds), null);
assert.strictEqual(kds.tempo_preparo_min, '12');
assert.ok(salvar('pedidos_ff', { canal: 'Balcão', item_id: 'i3', recebido_em: '2026-12-26T13:10', pronto_em: '2026-12-26T13:00' }).includes('depois do recebido'));
// Pedido entregue p/ comissao
assert.strictEqual(salvar('pedidos_ff', { id: 'p4', cliente_id: 'c1', canal: 'Balcão', item_id: 'i1',
  etapa: 'Entregue', data: '2026-12-26', recebido_em: '2026-12-26T11:00',
  entregue_em: '2026-12-26T11:15', responsavel: 'Atendente Teste' }), null);

// Fidelidade
assert.strictEqual(salvar('fidelidade_ff', { id: 'fd1', cliente_id: 'c1', programa: 'FF Club', nivel: 'Gold', pontos: '500', pontos_resgatados: '100', vencimento: '2027-01-10' }), null);
assert.strictEqual(dados.fidelidade_ff[0].saldo_pontos, '400');

// Venda vinculada pedido/PDV
assert.strictEqual(salvar('vendas_ff', { id: 'v1', data: '2026-12-26', pedido_id: 'p1', forma_pagamento: 'Pix', responsavel: 'Atendente Teste', comissao_percentual: '5', status: 'Paga' }), null);
assert.strictEqual(dados.vendas_ff[0].valor_total, '73.8');
assert.ok(salvar('vendas_ff', { descricao: 'X', valor_total: '10', venda_pdv_id: '999999' }).includes('PDV não encontrada'));
assert.strictEqual(salvar('vendas_ff', { id: 'v2', data: '2026-12-26', descricao: 'Combo avulso', valor_total: '35', venda_pdv_id: '9001', responsavel: 'Atendente Teste' }), null);

// Comissao: vendas 73.8 + 35 = 108.8; pedido entregue p4 35 -> base 143.8; 5% = 7.19
assert.strictEqual(salvar('comissoes_ff', { id: 'cm1', responsavel: 'Atendente Teste', periodo: '2026-12', comissao_percentual: '5' }), null);
assert.strictEqual(dados.comissoes_ff[0].realizado, '143.8');
assert.strictEqual(dados.comissoes_ff[0].valor_comissao, '7.19');
assert.ok(salvar('comissoes_ff', { responsavel: 'X', periodo: '2026-12' }).includes('nenhum percentual é inventado'));

// Lead so com LGPD
assert.ok(salvar('leads_ff', { nome: 'Lead', telefone: '41999990000', canal: 'Drive-thru', itens_desejados: 'Combo 1' }).includes('LGPD'));
assert.strictEqual(salvar('leads_ff', { id: 'l1', nome: 'Lead Site', telefone: '41999990000', canal: 'Drive-thru', itens_desejados: '2x Combo 1', consentimento_lgpd: 'Sim' }), null);

// Avisos: atrasado, estoque baixo, cupom vencendo, fidelidade, lead, fila
dados.pedidos_ff.push({ id: 'pFila2', canal: 'Drive-thru', etapa: 'Preparo', posicao_fila: '2', item: 'Combo 1' });
dados.pedidos_ff.push({ id: 'pFila3', canal: 'Drive-thru', etapa: 'Recebido', posicao_fila: '3', item: 'X-Burger' });
const rotulos = avisosFastFood(dados, '2026-12-26').map(a => a.rotulo);
for (const esperado of ['Fila do drive-thru', 'Pedido atrasado', 'Estoque baixo', 'Cupom vencendo', 'Solicitação do site']) {
  assert.ok(rotulos.includes(esperado), 'aviso faltando: ' + esperado + ' em ' + rotulos.join(','));
}

// Cliente so ve os dados dele; nao escreve
const reqCliente = { usuario: { role: 'cliente-fast-food', matricula: 'FF-2612' } };
const visao = filtrarDadosFastFood(reqCliente, dados);
assert.strictEqual(visao.clientes_ff.length, 1);
assert.strictEqual(visao.clientes_ff[0].documento, undefined);
assert.ok(visao.pedidos_ff.length >= 2);
assert.ok(visao.cardapio_ff.length >= 3);
assert.strictEqual(visao.insumos_ff.length, 0);
assert.strictEqual(visao.ficha_ff.length, 0);
assert.strictEqual(visao.comissoes_ff.length, 0);
assert.strictEqual(visao.leads_ff.length, 0);
assert.strictEqual(podeColecaoFastFood(reqCliente, 'pedidos_ff', true), false);
assert.strictEqual(podeColecaoFastFood({ usuario: { role: 'operador-cozinha' } }, 'cupons_ff', true), false);
assert.strictEqual(podeColecaoFastFood({ usuario: { role: 'operador-cozinha' } }, 'pedidos_ff', true), true);
assert.strictEqual(podeColecaoFastFood({ usuario: { role: 'admin', nivel_permissao: 6 } }, 'comissoes_ff', true), true);

console.log('fast-food: todos os casos passaram');
