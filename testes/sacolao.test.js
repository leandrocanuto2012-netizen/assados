'use strict';
// Sacolao/hortifruti (2026-12-26): validacao servidor sem subir o
// servidor inteiro. Produtos kg/unidade/caixa preco cadastrado,
// bancas, fornecedor CEASA/compra caixas x peso, perdas/quebra,
// promocoes dia/feira, cesta semanal, pedidos delivery/retirada
// etapas/taxa bairro, encomenda restaurante, fidelidade, venda PDV
// peso x preco, comissao, lead LGPD + filtro cliente + cargos.
const assert = require('assert');
const {
  COLECOES, validarRegistroSacolao, filtrarDadosSacolao,
  podeColecaoSacolao, avisosSacolao, resumoSacolao
} = require('../server-supabase2/rotas/sacolao');

const dados = {};
for (const c of COLECOES) dados[c] = [];
function salvar(colecao, registro, extras) {
  const erro = validarRegistroSacolao(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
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
const DIAS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const diaHoje = DIAS[new Date(hoje + 'T00:00:00Z').getUTCDay()];
const diaOutro = DIAS[(new Date(hoje + 'T00:00:00Z').getUTCDay() + 1) % 7];

// Cliente/banca/produtos
assert.ok(salvar('clientes_sac', { nome: 'Cliente X', documento: '123' }).includes('11 (CPF)'));
assert.strictEqual(salvar('clientes_sac', { id: 'c1', nome: 'Restaurante Sabor Teste', tipo: 'Restaurante', documento: '11144477735', telefone: '41999990000', email: 'rest.sac@teste.local', matricula_acesso: 'SAC-2612', consentimento_lgpd: 'Sim' }), null);
assert.ok(salvar('clientes_sac', { nome: 'Outro', documento: '11144477735' }).includes('já cadastrado'));
assert.strictEqual(salvar('bancas_sac', { id: 'b1', nome: 'Banca das frutas', tipo: 'Banca', responsavel: 'Repositor Teste' }), null);
assert.ok(salvar('bancas_sac', { nome: 'Banca das frutas' }).includes('já cadastrado'));
assert.ok(salvar('produtos_sac', { nome: 'Banana prata', unidade_venda: 'kg' }).includes('nenhum preço é inventado'));
assert.ok(salvar('produtos_sac', { nome: 'Banana prata', unidade_venda: 'litro', preco: '8' }).includes('Unidade de venda inválida'));
assert.strictEqual(salvar('produtos_sac', { id: 'p1', nome: 'Banana prata', categoria: 'Fruta', unidade_venda: 'kg', preco: '8', custo: '4', estoque_atual: '30', estoque_minimo: '40', banca_id: 'b1', validade: mais(2), lote: 'L1', perda_limite_percentual: '5' }), null);
assert.strictEqual(salvar('produtos_sac', { id: 'p2', nome: 'Alface crespa', categoria: 'Verdura', unidade_venda: 'unidade', preco: '3.5', estoque_atual: '20', estoque_minimo: '5', validade: mais(3), lote: 'L2' }), null);
assert.strictEqual(salvar('produtos_sac', { id: 'p3', nome: 'Tomate', categoria: 'Legume', unidade_venda: 'caixa', preco: '60', estoque_atual: '5', validade: mais(5), lote: 'L3' }), null);
assert.ok(salvar('produtos_sac', { nome: 'Banana prata', unidade_venda: 'kg', preco: '9', banca_id: 'b1' }).includes('já cadastrado'));

// Fornecedor CEASA / compra caixas x peso entra estoque
assert.strictEqual(salvar('fornecedores_sac', { id: 'f1', nome: 'Box CEASA Teste', tipo: 'CEASA', box_ceasa: '12', documento: '11222333000181' }), null);
assert.ok(salvar('compras_sac', { data: hoje, fornecedor_id: 'f1', produto_id: 'p1', caixas_qtd: '2', peso_por_caixa: '10' }).includes('nenhum custo é inventado'));
const compra = { id: 'cp1', data: hoje, fornecedor_id: 'f1', produto_id: 'p1', caixas_qtd: '2', peso_por_caixa: '10', custo_unitario: '4', lote: 'L1', validade: mais(2), vencimento: mais(7) };
assert.strictEqual(salvar('compras_sac', compra), null);
assert.strictEqual(Number(compra.quantidade), 20); // 2 caixas x 10 kg
assert.strictEqual(Number(compra.valor_total), 80); // 20 x 4
assert.strictEqual(compra.status, 'Concluída');
assert.strictEqual(Number(dados.produtos_sac[0].estoque_atual), 50); // 30 + 20
assert.strictEqual(salvar('compras_sac', { ...compra }), null);
assert.strictEqual(Number(dados.produtos_sac[0].estoque_atual), 50);

// Perda/quebra declarada baixa e sinaliza limite informado
assert.ok(salvar('perdas_sac', { data: hoje, produto_id: 'p1', quantidade: '999', motivo: 'quebra' }).includes('maior que o estoque'));
assert.ok(salvar('perdas_sac', { data: hoje, produto_id: 'p1', quantidade: '1' }).includes('motivo'));
const perda = { id: 'pe1', data: hoje, produto_id: 'p1', quantidade: '5', motivo: 'maturação', responsavel: 'Repositor Teste' };
assert.strictEqual(salvar('perdas_sac', perda), null);
assert.strictEqual(Number(perda.valor_perda), 20); // 5 x custo 4
assert.strictEqual(Number(perda.percentual_sobre_estoque), 10); // 5/50
assert.strictEqual(perda.acima_do_limite_informado, 'Sim'); // limite 5%
assert.strictEqual(Number(dados.produtos_sac[0].estoque_atual), 45);

// Promocao dia da feira
assert.ok(salvar('promocoes_sac', { produto_id: 'p1', tipo: 'Dia da feira', preco_promocional: '8' }).includes('não é menor'));
const promo = { id: 'pr1', produto_id: 'p1', tipo: 'Dia da feira', preco_promocional: '6', dia_semana: diaHoje, data_inicio: hoje, data_fim: mais(7) };
assert.strictEqual(salvar('promocoes_sac', promo), null);
assert.strictEqual(Number(promo.desconto_percentual), 25); // 8 -> 6
assert.ok(salvar('promocoes_sac', { produto_id: 'p1', preco_promocional: '5', dia_semana: diaHoje, data_inicio: hoje }).includes('existe promoção'));
const promoOutroDia = { id: 'pr2', produto_id: 'p2', tipo: 'Dia da feira', preco_promocional: '2.5', dia_semana: diaOutro };
assert.strictEqual(salvar('promocoes_sac', promoOutroDia), null);

// Entregador/taxa bairro
assert.strictEqual(salvar('entregadores_sac', { id: 'e1', nome: 'Entregador Teste', matricula: 'ENT-1', veiculo: 'moto', comissao_percentual: '10' }), null);
assert.ok(salvar('taxas_delivery_sac', { bairro: 'Centro' }).includes('nenhuma taxa é inventada'));
assert.strictEqual(salvar('taxas_delivery_sac', { id: 't1', bairro: 'Centro', taxa: '7', pedido_minimo: '10', tempo_estimado_min: '40' }), null);
assert.ok(salvar('taxas_delivery_sac', { bairro: 'Centro', taxa: '8' }).includes('já cadastrada'));

// Pedido delivery peso x preco promocional + taxa, etapas sem regredir
assert.ok(salvar('pedidos_sac', { data: hoje, canal: 'Delivery', cliente_id: 'c1', produto_id: 'p1', quantidade: '2' }).includes('taxa cadastrada do bairro'));
assert.ok(salvar('pedidos_sac', { data: hoje, canal: 'Retirada', produto_id: 'p2', quantidade: '2', promocao_id: 'pr2' }).includes('só na'));
assert.ok(salvar('pedidos_sac', { data: hoje, canal: 'Retirada', produto_id: 'p1', quantidade: '999' }).includes('Estoque insuficiente'));
const pedido = { id: 'pd1', data: hoje, canal: 'Delivery', cliente_id: 'c1', produto_id: 'p1', quantidade: '2.5', promocao_id: 'pr1', taxa_id: 't1', entregador_id: 'e1', endereco: 'Rua Teste, 1', responsavel: 'Atendente Teste', status: 'Recebido' };
assert.strictEqual(salvar('pedidos_sac', pedido), null);
assert.strictEqual(Number(pedido.subtotal), 15); // 2,5 kg x 6 promo
assert.strictEqual(Number(pedido.valor_total), 22); // 15 + taxa 7
assert.strictEqual(Number(dados.produtos_sac[0].estoque_atual), 42.5); // 45 - 2,5
for (const etapa of ['Separando', 'Pronto', 'Saiu para entrega', 'Entregue']) {
  assert.strictEqual(salvar('pedidos_sac', { ...pedido, status: etapa }), null, etapa);
}
assert.strictEqual(Number(dados.produtos_sac[0].estoque_atual), 42.5);
assert.ok(salvar('pedidos_sac', { ...pedido, status: 'Recebido' }).includes('não regride'));

// Cesta semanal / encomenda restaurante / fidelidade
assert.ok(salvar('assinaturas_sac', { cliente_id: 'c1', plano: 'Cesta semanal família' }).includes('nenhum preço é inventado'));
const cesta = { id: 'a1', cliente_id: 'c1', plano: 'Cesta semanal família', valor_mensal: '120', periodicidade_dias: '7', inicio: hoje, itens: 'frutas e verduras da semana' };
assert.strictEqual(salvar('assinaturas_sac', cesta), null);
assert.strictEqual(cesta.proxima_entrega, mais(7));
assert.ok(salvar('assinaturas_sac', { cliente_id: 'c1', plano: 'Cesta semanal família', valor_mensal: '120', inicio: hoje }).includes('já tem esta cesta'));
const encomenda = { id: 'en1', cliente_id: 'c1', tipo: 'Restaurante', data_pedido: hoje, data_entrega: mais(2), hora: '08:00', produto_id: 'p3', quantidade: '3', sinal: '50' };
assert.strictEqual(salvar('encomendas_sac', encomenda), null);
assert.strictEqual(Number(encomenda.valor_total), 180); // 3 caixas x 60
assert.strictEqual(Number(encomenda.saldo_aberto), 130); // 180 - 50
assert.strictEqual(salvar('fidelidade_sac', { id: 'fd1', cliente_id: 'c1', programa: 'Clube do sacolão', pontos: '500', pontos_resgatados: '100', vencimento: mais(10) }), null);
assert.strictEqual(Number(dados.fidelidade_sac[0].saldo_pontos), 400);

// Venda PDV peso x preco + comissao base pedidos entregues + vendas
assert.ok(salvar('vendas_sac', { data: hoje, produto_id: 'p1', quantidade: '1', venda_pdv_id: '9999' }).includes('PDV não encontrada'));
const venda = { id: 'vd1', data: hoje, produto_id: 'p2', quantidade: '4', cliente_id: 'c1', responsavel: 'Atendente Teste', venda_pdv_id: '9001', status: 'Paga' };
assert.strictEqual(salvar('vendas_sac', venda), null);
assert.strictEqual(Number(venda.valor_total), 14); // 4 x 3,50
assert.strictEqual(Number(dados.produtos_sac[1].estoque_atual), 16); // 20 - 4
const comissao = { id: 'cm1', responsavel: 'Atendente Teste', periodo: mes, comissao_percentual: '10' };
assert.strictEqual(salvar('comissoes_sac', comissao), null);
assert.strictEqual(Number(comissao.realizado), 36); // pedido 22 + venda 14
assert.strictEqual(Number(comissao.valor_comissao), 3.6);

// Lead LGPD
assert.ok(salvar('leads_sac', { nome: 'Lead Teste', telefone: '41977770000', interesse: 'Cesta semanal', consentimento_lgpd: 'Não' }).includes('LGPD'));
assert.strictEqual(salvar('leads_sac', { id: 'l1', nome: 'Lead Teste', telefone: '41977770000', interesse: 'Cesta semanal', consentimento_lgpd: 'Sim' }), null);

// Avisos/resumo dados reais
const avisos = avisosSacolao(dados, hoje);
assert.ok(avisos.some(a => a.rotulo.includes('Perda alta')), 'aviso perda alta');
assert.ok(avisos.some(a => a.rotulo.includes('Validade')), 'aviso validade');
assert.ok(avisos.some(a => a.rotulo.includes('Promoção do dia')), 'aviso promocao hoje');
assert.ok(avisos.some(a => a.rotulo.includes('Solicitação do site')), 'aviso lead');
const resumo = resumoSacolao(dados, hoje);
assert.strictEqual(resumo.receita_mes, 36);
assert.strictEqual(resumo.assinaturas_ativas, 1);
assert.strictEqual(resumo.perdas_mes_valor, 20);

// Filtro cliente so dele + cargos
const reqCliente = { usuario: { role: 'cliente-sacolao', matricula: 'SAC-2612' } };
const filtrado = filtrarDadosSacolao(reqCliente, dados);
assert.strictEqual(filtrado.clientes_sac.length, 1);
assert.strictEqual(filtrado.clientes_sac[0].documento, undefined);
assert.strictEqual(filtrado.pedidos_sac.length, 1);
assert.strictEqual(filtrado.encomendas_sac.length, 1);
assert.strictEqual(filtrado.assinaturas_sac.length, 1);
assert.strictEqual(filtrado.produtos_sac[0].estoque_atual, undefined);
assert.strictEqual(filtrado.compras_sac.length, 0);
assert.strictEqual(filtrado.perdas_sac.length, 0);
assert.strictEqual(filtrado.comissoes_sac.length, 0);
assert.strictEqual(filtrado.leads_sac.length, 0);
assert.strictEqual(podeColecaoSacolao(reqCliente, 'pedidos_sac', true), false);
assert.strictEqual(podeColecaoSacolao({ usuario: { role: 'repositor' } }, 'perdas_sac', true), true);
assert.strictEqual(podeColecaoSacolao({ usuario: { role: 'repositor' } }, 'comissoes_sac', true), false);
assert.strictEqual(podeColecaoSacolao({ usuario: { role: 'entregador-sacolao' } }, 'pedidos_sac', true), true);
assert.strictEqual(podeColecaoSacolao({ usuario: { role: 'entregador-sacolao' } }, 'produtos_sac', true), false);
assert.strictEqual(podeColecaoSacolao({ usuario: { role: 'caixa-sacolao' } }, 'vendas_sac', true), true);
assert.strictEqual(podeColecaoSacolao({ usuario: { role: 'caixa-sacolao' } }, 'compras_sac', true), false);
assert.strictEqual(podeColecaoSacolao({ usuario: { role: 'gerente-sacolao' } }, 'comissoes_sac', true), true);

console.log('sacolao.test.js OK');
