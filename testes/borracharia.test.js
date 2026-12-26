'use strict';
// Borracharia (2026-12-26): validacao servidor sem subir o servidor
// inteiro. Clientes/veiculos placa, pneus medida/estoque/lote,
// servicos preco cadastrado, agenda box conflito, OS checklist/
// etapas/garantia, descarte, compra, assinatura frota, fidelidade,
// venda PDV, comissao, lead LGPD + filtro do cliente + cargos.
const assert = require('assert');
const {
  COLECOES, validarRegistroBorracharia, filtrarDadosBorracharia,
  podeColecaoBorracharia, avisosBorracharia, resumoBorracharia
} = require('../server-supabase2/rotas/borracharia');

const dados = {};
for (const c of COLECOES) dados[c] = [];
function salvar(colecao, registro, extras) {
  const erro = validarRegistroBorracharia(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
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

// Cliente/veiculo/pneu/servico/box
assert.ok(salvar('clientes_borr', { nome: 'Cliente X', documento: '123' }).includes('11 (CPF)'));
assert.strictEqual(salvar('clientes_borr', { id: 'c1', nome: 'Carlos Cliente Teste', tipo: 'Frota', documento: '11144477735', telefone: '41999990000', email: 'carlos.borr@teste.local', matricula_acesso: 'BORR-2612', consentimento_lgpd: 'Sim' }), null);
assert.ok(salvar('clientes_borr', { nome: 'Outro', documento: '11144477735' }).includes('já cadastrado'));
assert.strictEqual(salvar('veiculos_borr', { id: 'v1', cliente_id: 'c1', placa: 'abc1d23', modelo: 'Gol 1.0', ano: '2020', km: '80000', medida_pneu: '205/55 R16' }), null);
assert.strictEqual(dados.veiculos_borr[0].placa, 'ABC1D23');
assert.ok(salvar('veiculos_borr', { cliente_id: 'c1', placa: 'ABC1D23' }).includes('já cadastrado'));
assert.ok(salvar('pneus_borr', { medida: '205/55 R16', tipo: 'Novo' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('pneus_borr', { id: 'p1', medida: '205/55 R16', tipo: 'Novo', marca: 'Teste', modelo: 'Touring', aro: '16', preco: '450', estoque_atual: '8', estoque_minimo: '10', lote: 'L1', dot: '1026' }), null);
assert.strictEqual(salvar('pneus_borr', { id: 'p2', medida: '175/70 R13', tipo: 'Recapado', preco: '180', estoque_atual: '6', lote: 'L2' }), null);
assert.strictEqual(salvar('pneus_borr', { id: 'p3', medida: '185/65 R15', tipo: 'Usado', preco: '150', estoque_atual: '4', lote: 'L3' }), null);
assert.ok(salvar('pneus_borr', { medida: '205/55 R16', tipo: 'Novo', marca: 'Teste', modelo: 'Touring', lote: 'L1', preco: '460' }).includes('já cadastrado'));
assert.ok(salvar('servicos_borr', { nome: 'Alinhamento sem preço', tipo: 'alinhamento' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('servicos_borr', { id: 's1', nome: 'Alinhamento 3D', tipo: 'alinhamento', aplicacao: 'carro', preco: '150', tempo_min: '40', garantia_dias: '90' }), null);
assert.strictEqual(salvar('servicos_borr', { id: 's2', nome: 'Remendo interno', tipo: 'remendo', preco: '60', garantia_dias: '30' }), null);
assert.strictEqual(salvar('servicos_borr', { id: 's3', nome: 'Balanceamento', tipo: 'balanceamento', preco: '80' }), null);
assert.strictEqual(salvar('servicos_borr', { id: 's4', nome: 'Vulcanização', tipo: 'vulcanização', preco: '120' }), null);
assert.strictEqual(salvar('servicos_borr', { id: 's5', nome: 'Rodízio', tipo: 'rodízio', preco: '70' }), null);
assert.strictEqual(salvar('boxes_borr', { id: 'b1', nome: 'Box 1', tipo: 'Box' }), null);
assert.strictEqual(salvar('boxes_borr', { id: 'b2', nome: 'Elevador 1', tipo: 'Elevador' }), null);

// Fornecedor/compra entra estoque
assert.strictEqual(salvar('fornecedores_borr', { id: 'f1', nome: 'Distribuidora Pneus Teste', documento: '11222333000181' }), null);
assert.ok(salvar('compras_borr', { data: hoje, fornecedor_id: 'f1', pneu_id: 'p1', quantidade: '4' }).includes('nenhum custo é inventado'));
const compra = { id: 'cp1', data: hoje, fornecedor_id: 'f1', pneu_id: 'p1', quantidade: '4', custo_unitario: '300', lote: 'L1', vencimento: mais(30) };
assert.strictEqual(salvar('compras_borr', compra), null);
assert.strictEqual(Number(compra.valor_total), 1200); // 4 x 300
assert.strictEqual(compra.status, 'Concluída');
assert.strictEqual(Number(dados.pneus_borr[0].estoque_atual), 12); // 8 + 4
assert.strictEqual(salvar('compras_borr', { ...compra }), null);
assert.strictEqual(Number(dados.pneus_borr[0].estoque_atual), 12);

// Agenda box conflito
const agenda = { id: 'a1', data: mais(1), hora_inicio: '09:00', hora_fim: '10:00', box_id: 'b1', cliente_id: 'c1', veiculo_id: 'v1', servico_id: 's1', responsavel: 'Alinhador Teste', status: 'Agendado' };
assert.strictEqual(salvar('agenda_borr', agenda), null);
assert.ok(salvar('agenda_borr', { data: mais(1), hora_inicio: '09:30', hora_fim: '10:30', box_id: 'b1', cliente_id: 'c1', veiculo_id: 'v1' }).includes('Conflito de agenda'));
assert.strictEqual(salvar('agenda_borr', { id: 'a2', data: mais(1), hora_inicio: '09:30', hora_fim: '10:30', box_id: 'b2', cliente_id: 'c1', veiculo_id: 'v1', status: 'Agendado' }), null);

// OS: alinhamento 150 + 2 pneus 900 - desconto 50 = 1000, estoque 12 -> 10
assert.ok(salvar('ordens_borr', { data: hoje, cliente_id: 'c1', veiculo_id: 'v1', servico_id: 's1', pneu_id: 'p1', quantidade_pneu: '999' }).includes('Estoque insuficiente'));
const os = { id: 'os1', data: hoje, cliente_id: 'c1', veiculo_id: 'v1', box_id: 'b1', agenda_id: 'a1', servico_id: 's1', quantidade_servico: '1', pneu_id: 'p1', quantidade_pneu: '2', posicao: 'Dianteiro', km_entrada: '80000', checklist_rodas: 'Rodas sem trinca, parafusos ok', checklist_estepe: 'Estepe calibrado', desconto: '50', responsavel: 'Borracheiro Teste', forma_pagamento: 'Pix', status: 'Aberta' };
assert.strictEqual(salvar('ordens_borr', os), null);
assert.strictEqual(Number(os.valor_total), 1000);
assert.strictEqual(Number(dados.pneus_borr[0].estoque_atual), 10);
assert.strictEqual(os.garantia_vencimento, mais(90));
for (const etapa of ['Em execução', 'Pronta', 'Entregue']) {
  assert.strictEqual(salvar('ordens_borr', { ...os, status: etapa, data_entrega: hoje }), null, etapa);
}
assert.strictEqual(Number(dados.pneus_borr[0].estoque_atual), 10); // nao baixa de novo
assert.ok(salvar('ordens_borr', { ...os, status: 'Em execução' }).includes('não regride'));

// Garantia/descarte
assert.ok(salvar('garantias_borr', { cliente_id: 'c1', inicio: hoje }).includes('nenhum prazo é inventado'));
const garantia = { id: 'g1', cliente_id: 'c1', veiculo_id: 'v1', ordem_id: 'os1', pneu_id: 'p1', tipo: 'Pneu', inicio: hoje, dias: '90' };
assert.strictEqual(salvar('garantias_borr', garantia), null);
assert.strictEqual(garantia.vencimento, mais(90));
assert.ok(salvar('descartes_borr', { data: hoje, quantidade: '3', medida: '205/55 R16' }).includes('destino'));
assert.strictEqual(salvar('descartes_borr', { id: 'd1', data: hoje, quantidade: '3', medida: '205/55 R16', motivo: 'Careca', destino: 'Recicladora Teste', comprovante: 'REC-1', responsavel: 'Borracheiro Teste' }), null);

// Assinatura frota/fidelidade
assert.ok(salvar('assinaturas_borr', { cliente_id: 'c1', plano: 'Frota Ouro', inicio: hoje }).includes('nenhum preço é inventado'));
const assinatura = { id: 'as1', cliente_id: 'c1', plano: 'Frota Ouro', valor_mensal: '800', periodicidade_dias: '30', inicio: hoje, beneficios: 'Alinhamento mensal' };
assert.strictEqual(salvar('assinaturas_borr', assinatura), null);
assert.strictEqual(assinatura.proxima_entrega, mais(30));
assert.ok(salvar('assinaturas_borr', { cliente_id: 'c1', plano: 'Frota Ouro', valor_mensal: '800', inicio: hoje }).includes('já tem este plano ativo'));
assert.strictEqual(salvar('fidelidade_borr', { id: 'fd1', cliente_id: 'c1', programa: 'Clube', nivel: 'Ouro', pontos: '1000', pontos_resgatados: '200', vencimento: mais(90) }), null);
assert.strictEqual(Number(dados.fidelidade_borr[0].saldo_pontos), 800);

// Venda PDV/comissao: base OS entregue 1000 + venda 450 = 1450, 10% = 145
assert.ok(salvar('vendas_borr', { data: hoje, pneu_id: 'p1', quantidade: '1', cliente_id: 'c1', venda_pdv_id: '999999999' }).includes('PDV não encontrada'));
const venda = { id: 'vd1', data: hoje, pneu_id: 'p1', quantidade: '1', cliente_id: 'c1', veiculo_id: 'v1', responsavel: 'Borracheiro Teste', forma_pagamento: 'Pix' };
assert.strictEqual(salvar('vendas_borr', venda), null);
assert.strictEqual(Number(venda.valor_total), 450);
assert.strictEqual(Number(dados.pneus_borr[0].estoque_atual), 9);
const comissao = { id: 'cm1', responsavel: 'Borracheiro Teste', periodo: mes, comissao_percentual: '10', status: 'Aberta' };
assert.strictEqual(salvar('comissoes_borr', comissao), null);
assert.strictEqual(Number(comissao.realizado), 1450);
assert.strictEqual(Number(comissao.valor_comissao), 145);

// Lead LGPD
assert.ok(salvar('leads_borr', { nome: 'Sem LGPD', telefone: '41977770002', interesse: 'Pneu' }).includes('LGPD'));
assert.strictEqual(salvar('leads_borr', { id: 'l1', nome: 'Interessado Teste', telefone: '41977770001', interesse: 'Alinhamento', consentimento_lgpd: 'Sim', status: 'Novo' }), null);

// Avisos/resumo/filtro cliente/cargos
const avisos = avisosBorracharia(dados, hoje);
assert.ok(avisos.some(a => a.rotulo.includes('Estoque baixo')));
assert.ok(avisos.some(a => a.rotulo.includes('Solicitação do site')));
const resumo = resumoBorracharia(dados, hoje);
assert.strictEqual(resumo.receita_mes, 1450);
assert.strictEqual(resumo.descartes_mes_qtd, 3);
const filtrado = filtrarDadosBorracharia(
  { usuario: { role: 'cliente-borracharia', matricula: 'BORR-2612' } }, dados);
assert.strictEqual(filtrado.clientes_borr.length, 1);
assert.strictEqual(filtrado.clientes_borr[0].documento, undefined);
assert.strictEqual(filtrado.veiculos_borr.length, 1);
assert.strictEqual(filtrado.ordens_borr.length, 1);
assert.strictEqual(filtrado.garantias_borr.length, 1);
assert.strictEqual(filtrado.assinaturas_borr.length, 1);
assert.strictEqual(filtrado.vendas_borr.length, 1);
assert.strictEqual(filtrado.comissoes_borr.length, 0);
assert.strictEqual(filtrado.compras_borr.length, 0);
assert.strictEqual(filtrado.descartes_borr.length, 0);
assert.strictEqual(filtrado.leads_borr.length, 0);
assert.strictEqual(filtrado.pneus_borr[0].estoque_atual, undefined);
assert.strictEqual(podeColecaoBorracharia({ usuario: { role: 'cliente-borracharia' } }, 'ordens_borr', true), false);
assert.strictEqual(podeColecaoBorracharia({ usuario: { role: 'borracheiro' } }, 'ordens_borr', true), true);
assert.strictEqual(podeColecaoBorracharia({ usuario: { role: 'borracheiro' } }, 'comissoes_borr', true), false);
assert.strictEqual(podeColecaoBorracharia({ usuario: { role: 'alinhador' } }, 'agenda_borr', true), true);
assert.strictEqual(podeColecaoBorracharia({ usuario: { role: 'estoquista-borracharia' } }, 'compras_borr', true), true);
assert.strictEqual(podeColecaoBorracharia({ usuario: { role: 'caixa-borracharia' } }, 'vendas_borr', true), true);

console.log('borracharia.test.js OK');
