'use strict';
// Sorveteria (2026-12-26): validacao servidor sem subir o servidor
// inteiro. Sabores/baldes estoque validade temperatura, cardapio
// preco cadastrado, adicionais, insumos/receita/producao baixa,
// pedidos etapas/delivery taxa/cupom, encomenda festa, clube,
// fidelidade, venda PDV, comissao, temperatura faixa, lead LGPD
// + filtro do cliente + cargos.
const assert = require('assert');
const {
  COLECOES, validarRegistroSorveteria, filtrarDadosSorveteria,
  podeColecaoSorveteria, avisosSorveteria, resumoSorveteria
} = require('../server-supabase2/rotas/sorveteria');

const dados = {};
for (const c of COLECOES) dados[c] = [];
function salvar(colecao, registro, extras) {
  const erro = validarRegistroSorveteria(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
  if (!erro) {
    const idx = dados[colecao].findIndex(r => String(r.id) === String(registro.id));
    if (idx >= 0) dados[colecao][idx] = { ...dados[colecao][idx], ...registro };
    else dados[colecao].push(registro);
  }
  return erro;
}
const hoje = new Date().toISOString().slice(0, 10);
const mes = hoje.slice(0, 7);
const mais = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

// Cliente/sabor/cardapio/adicional
assert.ok(salvar('clientes_sorv', { nome: 'Cliente X', documento: '123' }).includes('11 (CPF)'));
assert.strictEqual(salvar('clientes_sorv', { id: 'c1', nome: 'Ana Cliente Teste', documento: '11144477735', telefone: '41999990000', email: 'ana.sorv@teste.local', matricula_acesso: 'SORV-2612', consentimento_lgpd: 'Sim' }), null);
assert.ok(salvar('clientes_sorv', { nome: 'Outra', documento: '11144477735' }).includes('já cadastrado'));
assert.strictEqual(salvar('sabores_sorv', { id: 'sb1', nome: 'Chocolate', tipo: 'Sorvete', local: 'Vitrine', estoque_atual: '100', estoque_minimo: '120', baldes_qtd: '2', bolas_por_balde: '50', lote: 'L1', validade: mais(20), temperatura_atual: '-10', temp_min: '-18', temp_max: '-12' }), null);
assert.strictEqual(dados.sabores_sorv[0].temperatura_fora_faixa, 'Sim');
assert.ok(salvar('sabores_sorv', { nome: 'Chocolate', tipo: 'Sorvete', local: 'Vitrine' }).includes('já cadastrado'));
assert.ok(salvar('cardapio_sorv', { nome: 'Copo sem preço', tipo: 'copo' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('cardapio_sorv', { id: 'i1', nome: 'Copo 2 bolas', tipo: 'copo', tamanho: '300ml', preco: '18', bolas_qtd: '2' }), null);
assert.strictEqual(salvar('cardapio_sorv', { id: 'i2', nome: 'Açaí 500ml', tipo: 'açaí', tamanho: '500ml', preco: '25', bolas_qtd: '0' }), null);
assert.strictEqual(salvar('cardapio_sorv', { id: 'i3', nome: 'Milkshake', tipo: 'milkshake', tamanho: '400ml', preco: '20', bolas_qtd: '1' }), null);
assert.strictEqual(salvar('cardapio_sorv', { id: 'i4', nome: 'Picolé', tipo: 'picolé', preco: '8', bolas_qtd: '0' }), null);
assert.strictEqual(salvar('cardapio_sorv', { id: 'i5', nome: 'Torta fatia', tipo: 'torta', tamanho: 'fatia', preco: '15', bolas_qtd: '0' }), null);
assert.ok(salvar('cardapio_sorv', { nome: 'Copo 2 bolas', tipo: 'copo', tamanho: '300ml', preco: '19' }).includes('já cadastrado'));
assert.strictEqual(salvar('adicionais_sorv', { id: 'ad1', nome: 'Calda de chocolate', tipo: 'Cobertura', preco: '5', estoque_atual: '10', estoque_minimo: '2', validade: mais(60) }), null);

// Insumos/fornecedor/compra/receita/producao (baixa e entrada)
assert.strictEqual(salvar('insumos_sorv', { id: 'in1', nome: 'Leite', sku: 'LEITE', unidade: 'litro', estoque_atual: '50', estoque_minimo: '10', validade: mais(30) }), null);
assert.strictEqual(salvar('insumos_sorv', { id: 'in2', nome: 'Açúcar', sku: 'ACUCAR', unidade: 'kg', estoque_atual: '20', estoque_minimo: '5' }), null);
assert.strictEqual(salvar('fornecedores_sorv', { id: 'f1', nome: 'Distribuidora Sorvete Teste', documento: '11222333000181' }), null);
assert.ok(salvar('compras_sorv', { data: hoje, fornecedor_id: 'f1', insumo_id: 'in1', quantidade: '10' }).includes('nenhum custo é inventado'));
const compra = { id: 'cp1', data: hoje, fornecedor_id: 'f1', insumo_id: 'in1', quantidade: '10', custo_unitario: '6', lote: 'L2', validade: mais(60), vencimento: mais(30) };
assert.strictEqual(salvar('compras_sorv', compra), null);
assert.strictEqual(Number(compra.valor_total), 60); // 10 x 6
assert.strictEqual(compra.status, 'Concluída'); // conta a pagar nasce aberta
assert.strictEqual(Number(dados.insumos_sorv[0].estoque_atual), 60);
assert.strictEqual(salvar('compras_sorv', { ...compra }), null); // re-salvar nao entra de novo
assert.strictEqual(Number(dados.insumos_sorv[0].estoque_atual), 60);
assert.strictEqual(salvar('receitas_sorv', { id: 'r1', nome: 'Base de chocolate', sabor_id: 'sb1', rendimento_bolas: '40', insumo_id: 'in1', quantidade_insumo: '10', insumo2_id: 'in2', quantidade_insumo2: '2' }), null);
assert.ok(salvar('producao_sorv', { data: hoje, receita_id: 'r1', lotes: '99' }).includes('Insumo insuficiente'));
const prod = { id: 'pr1', data: hoje, receita_id: 'r1', lotes: '2', responsavel: 'Sorveteiro Teste', lote: 'P1', validade: mais(45) };
assert.strictEqual(salvar('producao_sorv', prod), null);
assert.strictEqual(Number(prod.quantidade_produzida), 80); // 40 x 2 lotes
assert.strictEqual(Number(dados.insumos_sorv[0].estoque_atual), 40); // 60 - 20 leite
assert.strictEqual(Number(dados.insumos_sorv[1].estoque_atual), 16); // 20 - 4 acucar
assert.strictEqual(Number(dados.sabores_sorv[0].estoque_atual), 180); // 100 + 80
assert.strictEqual(salvar('producao_sorv', { ...prod }), null); // re-salvar nao baixa de novo
assert.strictEqual(Number(dados.sabores_sorv[0].estoque_atual), 180);

// Entregador/taxa/cupom
assert.strictEqual(salvar('entregadores_sorv', { id: 'e1', nome: 'Entregador Teste', telefone: '41977770000', veiculo: 'moto', comissao_percentual: '10' }), null);
assert.ok(salvar('taxas_delivery_sorv', { bairro: 'Centro' }).includes('nenhuma taxa é inventada'));
assert.strictEqual(salvar('taxas_delivery_sorv', { id: 'tx1', bairro: 'Centro', taxa: '7', pedido_minimo: '30', tempo_estimado_min: '40' }), null);
assert.ok(salvar('taxas_delivery_sorv', { bairro: 'Centro', taxa: '8' }).includes('já cadastrada'));
assert.strictEqual(salvar('cupons_sorv', { id: 'cu1', codigo: 'bemvindo10', tipo: 'percentual', desconto: '10', validade: mais(30), pedido_minimo: '30', limite_usos: '5' }), null);
assert.strictEqual(salvar('cupons_sorv', { id: 'cu2', codigo: 'VENCIDO', tipo: 'valor', desconto: '5', validade: mais(-1) }), null);

// Pedido delivery: 2 copos 36 + 2 caldas 10 = 46 - cupom 4,60 + taxa 7 = 48,40
assert.ok(salvar('pedidos_sorv', { data: hoje, canal: 'Delivery', cliente_id: 'c1', item_id: 'i1', sabor_id: 'sb1', quantidade: '2', endereco: 'Rua Teste, 1' }).includes('taxa cadastrada'));
assert.ok(salvar('pedidos_sorv', { data: hoje, canal: 'Balcão', cliente_id: 'c1', item_id: 'i1', sabor_id: 'sb1', quantidade: '1', cupom_codigo: 'VENCIDO' }).includes('vencido'));
assert.ok(salvar('pedidos_sorv', { data: hoje, canal: 'Balcão', cliente_id: 'c1', item_id: 'i1', sabor_id: 'sb1', quantidade: '999' }).includes('Estoque insuficiente'));
const pedido = { id: 'pd1', data: hoje, canal: 'Delivery', cliente_id: 'c1', item_id: 'i1', sabor_id: 'sb1', quantidade: '2', adicional_id: 'ad1', adicional_qtd: '2', cupom_codigo: 'BEMVINDO10', taxa_id: 'tx1', entregador_id: 'e1', endereco: 'Rua Teste, 1', responsavel: 'Atendente Teste', forma_pagamento: 'Pix', status: 'Recebido' };
assert.strictEqual(salvar('pedidos_sorv', pedido), null);
assert.strictEqual(Number(pedido.subtotal), 46);
assert.strictEqual(Number(pedido.desconto_cupom), 4.6);
assert.strictEqual(Number(pedido.valor_total), 48.4);
assert.strictEqual(Number(dados.sabores_sorv[0].estoque_atual), 176); // 180 - 4 bolas
assert.strictEqual(Number(dados.adicionais_sorv[0].estoque_atual), 8);
assert.strictEqual(Number(dados.cupons_sorv[0].usados), 1);
for (const etapa of ['Preparo', 'Pronto', 'Saiu para entrega', 'Entregue']) {
  assert.strictEqual(salvar('pedidos_sorv', { ...pedido, status: etapa }), null, etapa);
}
assert.strictEqual(Number(dados.sabores_sorv[0].estoque_atual), 176); // etapas nao baixam de novo
assert.strictEqual(Number(dados.cupons_sorv[0].usados), 1);
assert.ok(salvar('pedidos_sorv', { ...pedido, status: 'Preparo' }).includes('não regride'));

// Encomenda festa/clube/fidelidade
const enc = { id: 'en1', cliente_id: 'c1', tipo: 'Festa', data_pedido: hoje, data_entrega: mais(2), hora: '15:00', quantidade: '1', descricao: 'Torta de sorvete festa', valor_total: '300', sinal: '100' };
assert.strictEqual(salvar('encomendas_sorv', enc), null);
assert.strictEqual(Number(enc.saldo_aberto), 200);
assert.ok(salvar('encomendas_sorv', { cliente_id: 'c1', data_entrega: mais(3), valor_total: '100', sinal: '150' }).includes('acima do valor total'));
assert.ok(salvar('assinaturas_sorv', { cliente_id: 'c1', plano: 'Clube Ouro', inicio: hoje }).includes('nenhum preço é inventado'));
const clube = { id: 'as1', cliente_id: 'c1', plano: 'Clube Ouro', valor_mensal: '50', periodicidade_dias: '30', inicio: hoje, beneficios: '2 bolas por semana' };
assert.strictEqual(salvar('assinaturas_sorv', clube), null);
assert.strictEqual(clube.proxima_entrega, mais(30));
assert.ok(salvar('assinaturas_sorv', { cliente_id: 'c1', plano: 'Clube Ouro', valor_mensal: '50', inicio: hoje }).includes('já tem este plano'));
assert.ok(salvar('fidelidade_sorv', { cliente_id: 'c1', pontos: '100', pontos_resgatados: '150' }).includes('acima do saldo'));
assert.strictEqual(salvar('fidelidade_sorv', { id: 'fd1', cliente_id: 'c1', pontos: '1000', pontos_resgatados: '200', vencimento: mais(90) }), null);

// Venda PDV/comissao: pedido entregue 48,40 + venda 20 = 68,40 x 10% = 6,84
assert.ok(salvar('vendas_sorv', { data: hoje, item_id: 'i3', sabor_id: 'sb1', quantidade: '1', venda_pdv_id: '9999' }).includes('PDV'));
const venda = { id: 'vd1', data: hoje, item_id: 'i3', sabor_id: 'sb1', quantidade: '1', cliente_id: 'c1', responsavel: 'Atendente Teste', forma_pagamento: 'Pix', venda_pdv_id: '9001' };
assert.strictEqual(salvar('vendas_sorv', venda), null);
assert.strictEqual(Number(venda.valor_total), 20);
assert.strictEqual(Number(dados.sabores_sorv[0].estoque_atual), 175);
assert.strictEqual(salvar('vendas_sorv', { ...venda }), null);
assert.strictEqual(Number(dados.sabores_sorv[0].estoque_atual), 175);
const com = { id: 'cm1', responsavel: 'Atendente Teste', periodo: mes, comissao_percentual: '10', status: 'Aberta' };
assert.strictEqual(salvar('comissoes_sorv', com), null);
assert.strictEqual(Number(com.realizado), 68.4);
assert.strictEqual(Number(com.valor_comissao), 6.84);
assert.ok(salvar('comissoes_sorv', { responsavel: 'X', periodo: mes }).includes('nenhum percentual é inventado'));

// Temperatura faixa informada + lead LGPD
assert.ok(salvar('temperaturas_sorv', { data: hoje, local: 'Freezer 1', temperatura: '-8' }).includes('faixa esperada'));
const temp = { id: 't1', data: hoje, hora: '08:00', local: 'Freezer 1', sabor_id: 'sb1', temperatura: '-8', temp_min: '-18', temp_max: '-12', responsavel: 'Sorveteiro Teste' };
assert.strictEqual(salvar('temperaturas_sorv', temp), null);
assert.strictEqual(temp.fora_da_faixa, 'Sim');
assert.strictEqual(Number(temp.desvio), 4);
assert.ok(salvar('leads_sorv', { nome: 'Interessada', telefone: '41988880000' }).includes('LGPD'));
assert.strictEqual(salvar('leads_sorv', { id: 'l1', nome: 'Interessada Teste', telefone: '41988880000', interesse: 'Encomenda de festa', consentimento_lgpd: 'Sim', status: 'Novo' }), null);

// Filtro do cliente: so os dados dele, sem documento/estoque/comissao/lead
const reqCliente = { usuario: { role: 'cliente-sorveteria', nome: 'Ana Cliente Teste', matricula: 'SORV-2612' } };
const visao = filtrarDadosSorveteria(reqCliente, dados);
assert.strictEqual(visao.clientes_sorv.length, 1);
assert.strictEqual(visao.clientes_sorv[0].documento, undefined);
assert.strictEqual(visao.pedidos_sorv.length, 1);
assert.strictEqual(visao.encomendas_sorv.length, 1);
assert.strictEqual(visao.assinaturas_sorv.length, 1);
assert.strictEqual(visao.vendas_sorv.length, 1);
assert.strictEqual(visao.comissoes_sorv.length, 0);
assert.strictEqual(visao.leads_sorv.length, 0);
assert.strictEqual(visao.compras_sorv.length, 0);
assert.strictEqual(visao.producao_sorv.length, 0);
assert.strictEqual(visao.temperaturas_sorv.length, 0);
assert.strictEqual(visao.sabores_sorv[0].estoque_atual, undefined);
assert.strictEqual(visao.cardapio_sorv.length, 5);

// Cargos
const req = role => ({ usuario: { role } });
assert.strictEqual(podeColecaoSorveteria(req('cliente-sorveteria'), 'pedidos_sorv', true), false);
assert.strictEqual(podeColecaoSorveteria(req('atendente-sorveteria'), 'pedidos_sorv', true), true);
assert.strictEqual(podeColecaoSorveteria(req('atendente-sorveteria'), 'compras_sorv', true), false);
assert.strictEqual(podeColecaoSorveteria(req('sorveteiro'), 'producao_sorv', true), true);
assert.strictEqual(podeColecaoSorveteria(req('sorveteiro'), 'comissoes_sorv', true), false);
assert.strictEqual(podeColecaoSorveteria(req('producao-sorveteria'), 'insumos_sorv', true), true);
assert.strictEqual(podeColecaoSorveteria(req('producao-sorveteria'), 'vendas_sorv', true), false);
assert.strictEqual(podeColecaoSorveteria(req('caixa-sorveteria'), 'vendas_sorv', true), true);
assert.strictEqual(podeColecaoSorveteria(req('caixa-sorveteria'), 'producao_sorv', true), false);
assert.strictEqual(podeColecaoSorveteria(req('entregador-sorveteria'), 'pedidos_sorv', true), true);
assert.strictEqual(podeColecaoSorveteria(req('entregador-sorveteria'), 'cardapio_sorv', true), false);
assert.strictEqual(podeColecaoSorveteria(req('estoquista-sorveteria'), 'compras_sorv', true), true);
assert.strictEqual(podeColecaoSorveteria(req('estoquista-sorveteria'), 'pedidos_sorv', true), false);
assert.strictEqual(podeColecaoSorveteria(req('financeiro'), 'comissoes_sorv', true), true);
assert.strictEqual(podeColecaoSorveteria(req('financeiro'), 'producao_sorv', true), false);
assert.strictEqual(podeColecaoSorveteria(req('gerente-sorveteria'), 'comissoes_sorv', true), true);
assert.strictEqual(podeColecaoSorveteria(req('rh'), 'pedidos_sorv', false), false);

// Avisos/resumo com dados reais
const avisos = avisosSorveteria(dados, hoje);
assert.ok(avisos.some(a => a.rotulo === 'Temperatura fora da faixa'));
assert.ok(avisos.some(a => a.rotulo === 'Encomenda chegando'));
assert.ok(avisos.some(a => /Lead do site/.test(a.mensagem)));
const resumo = resumoSorveteria(dados, hoje);
assert.strictEqual(resumo.sabores_total, 1);
assert.strictEqual(resumo.pedidos_hoje_qtd, 1);
assert.strictEqual(resumo.delivery_hoje_qtd, 1);
assert.strictEqual(resumo.assinaturas_ativas, 1);
assert.strictEqual(resumo.receita_mes, 68.4);
assert.strictEqual(resumo.leads_novos, 1);

console.log('sorveteria.test.js OK');
