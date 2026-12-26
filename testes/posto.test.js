'use strict';
// Posto de combustivel (2026-12-26): validacao servidor sem subir o
// servidor inteiro. Cliente/frota, tanque/bomba/bico, preco
// cadastrado, abastecimento (litros x preco, baixa tanque,
// encerrante, limite frota), servico, conveniencia/estoque, venda
// PDV, convenio, afericao, perda, medicao, turno, faturamento,
// fidelidade, comissao, lead LGPD + filtro do cliente + cargos.
const assert = require('assert');
const {
  COLECOES, validarRegistroPosto, filtrarDadosPosto,
  podeColecaoPosto, avisosPosto, resumoPosto
} = require('../server-supabase2/rotas/posto');

const dados = {};
for (const c of COLECOES) dados[c] = [];
function salvar(colecao, registro, extras) {
  const erro = validarRegistroPosto(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
  if (!erro) {
    const idx = dados[colecao].findIndex(r => String(r.id) === String(registro.id));
    if (idx >= 0) dados[colecao][idx] = { ...dados[colecao][idx], ...registro };
    else dados[colecao].push(registro);
  }
  return erro;
}
const hoje = new Date().toISOString().slice(0, 10);
const mes = hoje.slice(0, 7);
const ontem = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

// Cliente/frota
assert.ok(salvar('clientes_posto', { nome: 'Frota X', documento: '123' }).includes('11 (CPF)'));
assert.strictEqual(salvar('clientes_posto', { id: 'c1', nome: 'Frota Teste Transportes', tipo: 'Frota', documento: '11222333000181', telefone: '41999990000', limite_credito: '5000', dia_faturamento: '10', matricula_acesso: 'POSTO-2612' }), null);
assert.ok(salvar('clientes_posto', { nome: 'Outra', documento: '11222333000181' }).includes('já cadastrado'));
assert.ok(salvar('clientes_posto', { nome: 'Outra', matricula_acesso: 'posto-2612' }).includes('já cadastrado'));
assert.ok(salvar('clientes_posto', { nome: 'Outra', dia_faturamento: '31' }).includes('1 e 28'));

// Tanque/bomba/bico
assert.ok(salvar('tanques_posto', { nome: 'Tanque 1', combustivel: 'Gasolina comum', capacidade_litros: '1000', nivel_atual_litros: '2000' }).includes('capacidade'));
assert.strictEqual(salvar('tanques_posto', { id: 't1', nome: 'Tanque 1', codigo: 'TQ1', combustivel: 'Gasolina comum', capacidade_litros: '10000', nivel_atual_litros: '1000', nivel_minimo_litros: '2000' }), null);
assert.ok(salvar('tanques_posto', { nome: 'Tanque 2', codigo: 'TQ1', combustivel: 'Etanol', capacidade_litros: '5000' }).includes('já cadastrado'));
assert.ok(salvar('bombas_posto', { codigo: 'Bomba 1', tanque_id: 'nada' }).includes('não encontrado'));
assert.ok(salvar('bombas_posto', { codigo: 'Bomba 1', tanque_id: 't1', combustivel: 'Etanol' }).includes('difere do tanque'));
assert.strictEqual(salvar('bombas_posto', { id: 'b1', codigo: 'Bomba 1', tanque_id: 't1' }), null);
assert.strictEqual(dados.bombas_posto[0].combustivel, 'Gasolina comum');
assert.strictEqual(salvar('bicos_posto', { id: 'bi1', bomba_id: 'b1', numero: '1', encerrante_atual: '1000' }), null);
assert.ok(salvar('bicos_posto', { bomba_id: 'b1', numero: '1' }).includes('já cadastrado'));

// Preco: so cadastrado, vigencia nao duplica
assert.ok(salvar('precos_posto', { combustivel: 'Gasolina comum', vigencia_inicio: ontem }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('precos_posto', { id: 'pr1', combustivel: 'Gasolina comum', preco_litro: '6.00', vigencia_inicio: ontem }), null);
assert.ok(salvar('precos_posto', { combustivel: 'gasolina', preco_litro: '6.10', vigencia_inicio: ontem }).includes('Já existe preço'));

// Abastecimento: litros x preco cadastrado, baixa tanque, encerrante
const ab1 = { id: 'ab1', data: hoje, bomba_id: 'b1', bico_id: 'bi1', litros: '50', cliente_id: 'c1', placa: 'ABC1D23', frentista: 'Frentista Teste', forma_pagamento: 'Faturamento', faturar_frota: 'Sim', encerrante_inicial: '1000', encerrante_final: '1050', comissao_percentual: '2' };
assert.strictEqual(salvar('abastecimentos_posto', ab1), null);
assert.strictEqual(Number(ab1.valor_total), 300); // 50 x 6,00
assert.strictEqual(Number(ab1.valor_comissao), 6);
assert.strictEqual(Number(dados.tanques_posto[0].nivel_atual_litros), 950);
assert.strictEqual(String(dados.bicos_posto[0].encerrante_atual), '1050');
// Re-salvar nao baixa de novo
assert.strictEqual(salvar('abastecimentos_posto', { ...ab1 }), null);
assert.strictEqual(Number(dados.tanques_posto[0].nivel_atual_litros), 950);
// Encerrante divergente / tanque insuficiente / PDV inexistente
assert.ok(salvar('abastecimentos_posto', { data: hoje, bomba_id: 'b1', bico_id: 'bi1', litros: '10', frentista: 'Frentista Teste', encerrante_inicial: '1050', encerrante_final: '1070' }).includes('Encerrante divergente'));
assert.ok(salvar('abastecimentos_posto', { data: hoje, bomba_id: 'b1', litros: '99999', frentista: 'Frentista Teste' }).includes('Tanque insuficiente'));
assert.ok(salvar('abastecimentos_posto', { data: hoje, bomba_id: 'b1', litros: '10', frentista: 'Frentista Teste', venda_pdv_id: '9999' }).includes('PDV'));
assert.strictEqual(Number(dados.tanques_posto[0].nivel_atual_litros), 950);
// Sem preco vigente (etanol sem preco cadastrado)
assert.strictEqual(salvar('tanques_posto', { id: 't2', nome: 'Tanque 2', codigo: 'TQ2', combustivel: 'Etanol', capacidade_litros: '5000', nivel_atual_litros: '500' }), null);
assert.strictEqual(salvar('bombas_posto', { id: 'b2', codigo: 'Bomba 2', tanque_id: 't2' }), null);
assert.ok(salvar('abastecimentos_posto', { data: hoje, bomba_id: 'b2', litros: '10', frentista: 'Frentista Teste' }).includes('Sem preço cadastrado'));
// Limite de frota estourado
assert.ok(salvar('abastecimentos_posto', { data: hoje, bomba_id: 'b1', litros: '900', cliente_id: 'c1', frentista: 'Frentista Teste', faturar_frota: 'Sim' }).includes('Limite de faturamento'));

// Convenio: desconto cadastrado
assert.strictEqual(salvar('convenios_posto', { id: 'cv1', nome: 'Empresa Conveniada Teste', documento: '22333444000155', desconto_percentual: '10', vigencia_fim: '2099-12-31' }), null);
const ab2 = { id: 'ab2', data: hoje, bomba_id: 'b1', litros: '10', frentista: 'Frentista Teste', convenio_id: 'cv1', forma_pagamento: 'Pix' };
assert.strictEqual(salvar('abastecimentos_posto', ab2), null);
assert.strictEqual(Number(ab2.valor_bruto), 60);
assert.strictEqual(Number(ab2.valor_total), 54); // -10% convenio
assert.strictEqual(Number(dados.tanques_posto[0].nivel_atual_litros), 940);

// Servico / conveniencia / venda
assert.ok(salvar('servicos_posto', { data: hoje, servico: 'Troca de óleo' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('servicos_posto', { id: 's1', data: hoje, servico: 'Troca de óleo e filtro', cliente_id: 'c1', placa: 'ABC1D23', km_atual: '50000', proxima_troca_km: '60000', valor_total: '250', responsavel: 'Frentista Teste', faturar_frota: 'Sim' }), null);
assert.ok(salvar('servicos_posto', { data: hoje, servico: 'X', valor_total: '10', km_atual: '60000', proxima_troca_km: '50000' }).includes('maior que o KM'));
assert.ok(salvar('produtos_conveniencia_posto', { nome: 'Água mineral' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('produtos_conveniencia_posto', { id: 'pc1', nome: 'Água mineral 500ml', sku: 'AGUA500', preco_venda: '4.50', custo: '2', estoque_atual: '10', estoque_minimo: '20' }), null);
assert.ok(salvar('vendas_posto', { data: hoje, produto_id: 'pc1', quantidade: '99' }).includes('Estoque insuficiente'));
const venda = { id: 'v1', data: hoje, produto_id: 'pc1', quantidade: '2', cliente_id: 'c1', responsavel: 'Frentista Teste', forma_pagamento: 'Pix', venda_pdv_id: '9001' };
assert.strictEqual(salvar('vendas_posto', venda), null);
assert.strictEqual(Number(venda.valor_total), 9); // 2 x 4,50 cadastrado
assert.strictEqual(Number(dados.produtos_conveniencia_posto[0].estoque_atual), 8);
assert.strictEqual(salvar('vendas_posto', { ...venda }), null);
assert.strictEqual(Number(dados.produtos_conveniencia_posto[0].estoque_atual), 8);

// Afericao: erro calculado, tolerancia so informada
const af = { id: 'af1', data: hoje, bomba_id: 'b1', bico_id: 'bi1', volume_padrao_litros: '20', volume_indicado_litros: '20.10', tolerancia_percentual: '1', proxima_afericao: '2099-01-01' };
assert.strictEqual(salvar('afericoes_posto', af), null);
assert.strictEqual(Number(af.erro_litros), 0.1);
assert.strictEqual(Number(af.erro_percentual), 0.5);
assert.ok(af.resultado_afericao.includes('Dentro'));
const af2 = { id: 'af2', data: hoje, bomba_id: 'b1', volume_padrao_litros: '20', volume_indicado_litros: '21' };
assert.strictEqual(salvar('afericoes_posto', af2), null);
assert.ok(af2.resultado_afericao.includes('tolerância não informada'));

// Perda declarada baixa tanque; medicao ajusta com diferenca
assert.ok(salvar('perdas_posto', { data: hoje, tanque_id: 't1', litros_perda: '5' }).includes('motivo'));
assert.strictEqual(salvar('perdas_posto', { id: 'pe1', data: hoje, tanque_id: 't1', litros_perda: '5', motivo: 'Evaporação declarada' }), null);
assert.strictEqual(Number(dados.tanques_posto[0].nivel_atual_litros), 935);
const med = { id: 'md1', data: hoje, tanque_id: 't1', nivel_medido_litros: '930', responsavel: 'Estoquista Teste' };
assert.strictEqual(salvar('medicoes_posto', med), null);
assert.strictEqual(Number(med.diferenca_litros), -5);
assert.strictEqual(Number(dados.tanques_posto[0].nivel_atual_litros), 930);

// Turno: encerrante x litros vendidos do frentista na bomba/data
const turno = { id: 'tu1', data: hoje, frentista: 'Frentista Teste', turno: 'Manhã', bomba_id: 'b1', encerrante_inicial: '1000', encerrante_final: '1060', status: 'Fechado' };
assert.strictEqual(salvar('turnos_posto', turno), null);
assert.strictEqual(Number(turno.litros_vendidos), 60); // 50 + 10
assert.strictEqual(Number(turno.litros_encerrante), 60);
assert.strictEqual(Number(turno.diferenca_litros), 0);
assert.ok(salvar('turnos_posto', { data: hoje, frentista: 'Frentista Teste', turno: 'Manhã', bomba_id: 'b1', encerrante_inicial: '1060' }).includes('Já existe turno'));
assert.ok(salvar('turnos_posto', { data: hoje, frentista: 'Outro', turno: 'Noite', bomba_id: 'b1', encerrante_inicial: '1060', status: 'Fechado' }).includes('encerrante final'));

// Faturamento mensal: soma faturados, duplicado, limite
const fat = { id: 'ft1', cliente_id: 'c1', competencia: mes, vencimento: hoje, status: 'Aberta' };
assert.strictEqual(salvar('faturamentos_posto', fat), null);
assert.strictEqual(Number(fat.valor_total), 550); // abastecimento 300 + servico 250
assert.strictEqual(Number(fat.litros_faturados), 50);
assert.ok(salvar('faturamentos_posto', { cliente_id: 'c1', competencia: mes, vencimento: hoje }).includes('Já existe fatura'));
assert.ok(salvar('faturamentos_posto', { cliente_id: 'c1', competencia: '2020-01', vencimento: hoje }).includes('Nada faturado'));

// Fidelidade / comissao / lead
assert.ok(salvar('fidelidade_posto', { cliente_id: 'c1', pontos: '100', pontos_resgatados: '150' }).includes('acima do saldo'));
assert.strictEqual(salvar('fidelidade_posto', { id: 'f1', cliente_id: 'c1', pontos: '1000', pontos_resgatados: '200' }), null);
const com = { id: 'cm1', responsavel: 'Frentista Teste', periodo: mes, comissao_percentual: '2', status: 'Aberta' };
assert.strictEqual(salvar('comissoes_posto', com), null);
assert.strictEqual(Number(com.realizado), 613); // 300 + 54 + 250 + 9
assert.strictEqual(Number(com.valor_comissao), 12.26);
assert.ok(salvar('comissoes_posto', { responsavel: 'X', periodo: mes }).includes('nenhum percentual é inventado'));
assert.ok(salvar('leads_posto', { nome: 'Interessado', telefone: '41988880000' }).includes('LGPD'));
assert.strictEqual(salvar('leads_posto', { id: 'l1', nome: 'Frota Interessada', telefone: '41988880000', interesse: 'Frota / convênio', consentimento_lgpd: 'Sim', status: 'Novo' }), null);

// Filtro do cliente: so os dados dele, sem documento/comissao/lead/tanque
const reqCliente = { usuario: { role: 'cliente-posto', nome: 'Frota Teste', matricula: 'POSTO-2612' } };
const visao = filtrarDadosPosto(reqCliente, dados);
assert.strictEqual(visao.clientes_posto.length, 1);
assert.strictEqual(visao.clientes_posto[0].documento, undefined);
assert.strictEqual(visao.abastecimentos_posto.length, 1);
assert.strictEqual(visao.faturamentos_posto.length, 1);
assert.strictEqual(visao.comissoes_posto.length, 0);
assert.strictEqual(visao.leads_posto.length, 0);
assert.strictEqual(visao.tanques_posto.length, 0);
assert.ok(visao.precos_posto.length >= 1);
assert.strictEqual(visao.produtos_conveniencia_posto[0].custo, undefined);

// Cargos
const req = role => ({ usuario: { role } });
assert.strictEqual(podeColecaoPosto(req('cliente-posto'), 'abastecimentos_posto', true), false);
assert.strictEqual(podeColecaoPosto(req('frentista'), 'abastecimentos_posto', true), true);
assert.strictEqual(podeColecaoPosto(req('frentista'), 'precos_posto', true), false);
assert.strictEqual(podeColecaoPosto(req('frentista'), 'comissoes_posto', true), false);
assert.strictEqual(podeColecaoPosto(req('caixa-posto'), 'faturamentos_posto', true), true);
assert.strictEqual(podeColecaoPosto(req('caixa-posto'), 'tanques_posto', true), false);
assert.strictEqual(podeColecaoPosto(req('atendente-conveniencia'), 'vendas_posto', true), true);
assert.strictEqual(podeColecaoPosto(req('estoquista-posto'), 'medicoes_posto', true), true);
assert.strictEqual(podeColecaoPosto(req('estoquista-posto'), 'faturamentos_posto', true), false);
assert.strictEqual(podeColecaoPosto(req('financeiro'), 'precos_posto', true), true);
assert.strictEqual(podeColecaoPosto(req('gerente-posto'), 'comissoes_posto', true), true);
assert.strictEqual(podeColecaoPosto(req('rh'), 'abastecimentos_posto', false), false);

// Avisos/resumo com dados reais (tanque baixo: nivel 930 < minimo 2000)
const avisos = avisosPosto(dados, hoje);
assert.ok(avisos.some(a => a.rotulo==='Tanque baixo'));
assert.ok(avisos.some(a => /Lead do site/.test(a.mensagem)));
const resumo = resumoPosto(dados, hoje);
assert.strictEqual(resumo.abastecimentos_hoje_qtd, 2);
assert.strictEqual(resumo.litros_hoje, 60);
assert.strictEqual(resumo.faturamentos_abertos, 1);
assert.strictEqual(resumo.leads_novos, 1);

console.log('posto.test.js OK');
