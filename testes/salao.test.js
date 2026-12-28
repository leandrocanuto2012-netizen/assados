'use strict';
// Salao de beleza (2026-12-28): validacao servidor sem subir o
// servidor inteiro. Agenda profissional/cadeira conflito, servicos
// preco cadastrado, fila, pacote/dia da noiva (sessoes), assinatura/
// clube mensal, fidelidade, produtos/venda PDV, comissao,
// fornecedor/compra, aniversariante, lead LGPD + filtro cliente +
// cargos.
const assert = require('assert');
const {
  COLECOES, validarRegistroSalao, filtrarDadosSalao,
  podeColecaoSalao, avisosSalao, resumoSalao
} = require('../server-supabase2/rotas/salao');

const dados = {};
for (const c of COLECOES) dados[c] = [];
function salvar(colecao, registro, extras) {
  const erro = validarRegistroSalao(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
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
const aniversarioHoje = (Number(hoje.slice(0, 4)) - 30) + hoje.slice(4);

// Clientes (ficha)/profissionais/servicos
assert.ok(salvar('clientes_salao', { nome: 'Cliente X', documento: '123' }).includes('11 (CPF)'));
assert.strictEqual(salvar('clientes_salao', { id: 'c1', nome: 'Cliente Salao Teste', documento: '11144477735', telefone: '41999990000', email: 'cli.salao@teste.local', data_nascimento: aniversarioHoje, alergias: 'amônia', preferencias: 'escova lisa', matricula_acesso: 'SALAO-2612', consentimento_lgpd: 'Sim' }), null);
assert.ok(salvar('clientes_salao', { nome: 'Outro', documento: '11144477735' }).includes('já cadastrado'));
assert.strictEqual(salvar('clientes_salao', { id: 'c2', nome: 'Cliente Dois Teste', documento: '52998224725', telefone: '41999990001', matricula_acesso: 'SALAO2-2612' }), null);
assert.strictEqual(salvar('profissionais_salao', { id: 'pr1', nome: 'Cabeleireira Teste', matricula: 'SALAO-1', funcao: 'Cabeleireiro', especialidade: 'Coloração', comissao_percentual: '40' }), null);
assert.strictEqual(salvar('profissionais_salao', { id: 'pr2', nome: 'Manicure Teste', matricula: 'SALAO-2', funcao: 'Manicure', comissao_percentual: '50' }), null);
assert.ok(salvar('profissionais_salao', { nome: 'Cabeleireira Teste' }).includes('já cadastrado'));
assert.ok(salvar('servicos_salao', { nome: 'Corte' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('servicos_salao', { id: 's1', nome: 'Corte feminino', tipo: 'Corte', preco: '90', duracao_min: '60' }), null);
assert.strictEqual(salvar('servicos_salao', { id: 's2', nome: 'Manicure completa', tipo: 'Manicure', preco: '50', duracao_min: '45' }), null);
assert.ok(salvar('servicos_salao', { nome: 'Corte feminino', preco: '95' }).includes('já cadastrado'));

// Pacote dia da noiva (antes da agenda p/ vincular sessao)
assert.ok(salvar('pacotes_salao', { cliente_id: 'c1', nome: 'Dia da noiva', sessoes_total: '4' }).includes('nenhum preço é inventado'));
const pacote = { id: 'pc1', cliente_id: 'c1', nome: 'Dia da noiva', servicos_incluidos: 'cabelo, maquiagem, manicure, pedicure', sessoes_total: '4', valor_total: '800', inicio: hoje, validade: mais(10), vencimento: mais(5) };
assert.strictEqual(salvar('pacotes_salao', pacote), null);
assert.strictEqual(pacote.sessoes_restantes, '4');
assert.ok(salvar('pacotes_salao', { cliente_id: 'c1', nome: 'Dia da noiva', sessoes_total: '4', valor_total: '800', inicio: hoje }).includes('já tem este pacote'));
assert.ok(salvar('pacotes_salao', { cliente_id: 'c1', nome: 'Combo x', sessoes_total: '2', sessoes_usadas: '3', valor_total: '100', inicio: hoje }).includes('Sessões usadas'));

// Agenda conflito profissional/cadeira/cliente, etapas, sessao pacote
const agenda1 = { id: 'a1', data: hoje, cliente_id: 'c1', profissional_id: 'pr1', servico_id: 's1', cadeira: 'Cadeira 1', pacote_id: 'pc1', hora: '09:00', status: 'Agendado' };
assert.strictEqual(salvar('agenda_salao', agenda1), null);
assert.strictEqual(Number(agenda1.valor_total), 90);
assert.strictEqual(agenda1.hora_fim, '10:00');
assert.ok(salvar('agenda_salao', { data: hoje, cliente_id: 'c2', profissional_id: 'pr1', servico_id: 's1', hora: '09:30' }).includes('Conflito de agenda'));
assert.ok(salvar('agenda_salao', { data: hoje, cliente_id: 'c2', profissional_id: 'pr2', servico_id: 's2', cadeira: 'Cadeira 1', hora: '09:30' }).includes('cadeira/estação'));
assert.ok(salvar('agenda_salao', { data: hoje, cliente_id: 'c1', profissional_id: 'pr2', servico_id: 's2', hora: '09:30' }).includes('já tem agendamento'));
assert.ok(salvar('agenda_salao', { data: hoje, cliente_id: 'c2', profissional_id: 'pr2', servico_id: 's2', pacote_id: 'pc1', hora: '11:00' }).includes('outro cliente'));
assert.strictEqual(salvar('agenda_salao', { id: 'a2', data: hoje, cliente_id: 'c2', profissional_id: 'pr1', servico_id: 's1', cadeira: 'Cadeira 1', hora: '10:00', status: 'Agendado' }), null);
for (const etapa of ['Confirmado', 'Em atendimento', 'Concluído']) {
  assert.strictEqual(salvar('agenda_salao', { ...agenda1, status: etapa }), null, etapa);
}
assert.strictEqual(dados.pacotes_salao[0].sessoes_usadas, '1'); // baixou 1 sessao
assert.strictEqual(dados.pacotes_salao[0].sessoes_restantes, '3');
assert.strictEqual(salvar('agenda_salao', { ...dados.agenda_salao.find(r => r.id === 'a1'), status: 'Concluído' }), null);
assert.strictEqual(dados.pacotes_salao[0].sessoes_usadas, '1'); // nao baixa de novo
assert.ok(salvar('agenda_salao', { ...agenda1, status: 'Agendado' }).includes('não regride'));
assert.strictEqual(salvar('agenda_salao', { ...dados.agenda_salao.find(r => r.id === 'a2'), status: 'Concluído' }), null);

// Fila posicao/tempo, chamar/atender/desistir
const fila1 = { id: 'q1', data: hoje, cliente_id: 'c1', servico_id: 's2', hora_chegada: '11:00' };
assert.strictEqual(salvar('fila_salao', fila1), null);
assert.strictEqual(fila1.posicao, '1');
assert.strictEqual(fila1.tempo_espera_estimado_min, '0');
const fila2 = { id: 'q2', data: hoje, cliente_id: 'c2', servico_id: 's2', hora_chegada: '11:05' };
assert.strictEqual(salvar('fila_salao', fila2), null);
assert.strictEqual(fila2.posicao, '2');
assert.strictEqual(fila2.tempo_espera_estimado_min, '45'); // 1 antes x 45 min cadastrados
assert.strictEqual(salvar('fila_salao', { ...fila1, status: 'Chamado' }), null);
assert.strictEqual(salvar('fila_salao', { ...fila1, status: 'Em atendimento' }), null);
assert.strictEqual(salvar('fila_salao', { ...fila1, status: 'Atendido' }), null);
assert.ok(salvar('fila_salao', { ...fila1, status: 'Aguardando' }).includes('não regride'));
assert.strictEqual(salvar('fila_salao', { id: 'q3', data: hoje, nome: 'Passante Teste', hora_chegada: '11:10', status: 'Aguardando' }), null);

// Assinatura/clube duplicado + fidelidade
assert.ok(salvar('assinaturas_salao', { cliente_id: 'c1', plano: 'Clube mensal' }).includes('nenhum preço é inventado'));
const assinatura = { id: 'as1', cliente_id: 'c1', plano: 'Clube mensal escova+manicure', valor_mensal: '199', periodicidade_dias: '30', inicio: hoje, servicos_incluidos: '4 escovas + 2 manicures' };
assert.strictEqual(salvar('assinaturas_salao', assinatura), null);
assert.strictEqual(assinatura.proxima_cobranca, mais(30));
assert.ok(salvar('assinaturas_salao', { cliente_id: 'c1', plano: 'Clube mensal escova+manicure', valor_mensal: '199', inicio: hoje }).includes('já tem esta assinatura'));
assert.strictEqual(salvar('fidelidade_salao', { id: 'fd1', cliente_id: 'c1', programa: 'Clube do salão', pontos: '500', pontos_resgatados: '100', vencimento: mais(10) }), null);
assert.strictEqual(Number(dados.fidelidade_salao[0].saldo_pontos), 400);

// Produtos/fornecedor/compra/venda PDV
assert.ok(salvar('produtos_salao', { nome: 'Esmalte vermelho' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('produtos_salao', { id: 'p1', nome: 'Esmalte vermelho', categoria: 'Esmalte', preco: '25', custo: '10', estoque_atual: '10', estoque_minimo: '14', lote: 'L1', validade: mais(20) }), null);
assert.strictEqual(salvar('fornecedores_salao', { id: 'f1', nome: 'Distribuidora Beleza Teste', documento: '11222333000181' }), null);
assert.ok(salvar('compras_salao', { data: hoje, fornecedor_id: 'f1', produto_id: 'p1', quantidade: '5' }).includes('nenhum custo é inventado'));
const compra = { id: 'cp1', data: hoje, fornecedor_id: 'f1', produto_id: 'p1', quantidade: '5', custo_unitario: '10', lote: 'L2', validade: mais(90), vencimento: mais(7) };
assert.strictEqual(salvar('compras_salao', compra), null);
assert.strictEqual(Number(compra.valor_total), 50); // 5 x 10
assert.strictEqual(compra.status, 'Concluída');
assert.strictEqual(Number(dados.produtos_salao[0].estoque_atual), 15);
assert.strictEqual(dados.produtos_salao[0].lote, 'L2');
assert.ok(salvar('vendas_salao', { data: hoje, produto_id: 'p1', quantidade: '1', venda_pdv_id: '9999' }).includes('PDV não encontrada'));
assert.ok(salvar('vendas_salao', { data: hoje, produto_id: 'p1', quantidade: '999' }).includes('Estoque insuficiente'));
const venda = { id: 'v1', data: hoje, produto_id: 'p1', quantidade: '2', cliente_id: 'c1', profissional_id: 'pr1', venda_pdv_id: '9001', status: 'Paga' };
assert.strictEqual(salvar('vendas_salao', venda), null);
assert.strictEqual(Number(venda.valor_total), 50); // 2 x 25
assert.strictEqual(Number(dados.produtos_salao[0].estoque_atual), 13);

// Comissao profissional: base agenda concluida (90+90) + venda 50 = 230, 40% = 92
const comissao = { id: 'cm1', responsavel: 'Cabeleireira Teste', periodo: mes };
assert.strictEqual(salvar('comissoes_salao', comissao), null);
assert.strictEqual(Number(comissao.realizado), 230);
assert.strictEqual(Number(comissao.valor_comissao), 92);

// Lead LGPD
assert.ok(salvar('leads_salao', { nome: 'Lead Teste', telefone: '41977770000', interesse: 'Dia da noiva', consentimento_lgpd: 'Não' }).includes('LGPD'));
assert.strictEqual(salvar('leads_salao', { id: 'l1', nome: 'Lead Teste', telefone: '41977770000', interesse: 'Dia da noiva', consentimento_lgpd: 'Sim' }), null);

// Avisos/resumo dados reais (aniversariante hoje, pacote vencendo,
// fila, estoque/validade, fidelidade, lead)
const avisos = avisosSalao(dados, hoje);
assert.ok(avisos.some(a => a.rotulo.includes('Aniversariante de hoje')), 'aviso aniversario');
assert.ok(avisos.some(a => a.rotulo.includes('Pacote vencendo')), 'aviso pacote');
assert.ok(avisos.some(a => a.rotulo.includes('Fila aguardando')), 'aviso fila');
assert.ok(avisos.some(a => a.rotulo.includes('Solicitação do site')), 'aviso lead');
assert.ok(avisos.some(a => a.rotulo.includes('Fidelidade vencendo')), 'aviso fidelidade');
assert.ok(avisos.some(a => a.rotulo.includes('Estoque baixo')), 'aviso estoque');
const resumo = resumoSalao(dados, hoje);
assert.strictEqual(resumo.pacotes_ativos, 1);
assert.strictEqual(resumo.assinaturas_ativas, 1);
assert.strictEqual(resumo.aniversariantes_hoje, 1);
// receita mes: agenda concluida 90+90 + venda 50 = 230
assert.strictEqual(resumo.receita_mes, 230);

// Filtro cliente so dele + cargos
const reqCliente = { usuario: { role: 'cliente-salao', matricula: 'SALAO-2612' } };
const filtrado = filtrarDadosSalao(reqCliente, dados);
assert.strictEqual(filtrado.clientes_salao.length, 1);
assert.strictEqual(filtrado.clientes_salao[0].documento, undefined);
assert.strictEqual(filtrado.clientes_salao[0].alergias, 'amônia');
assert.strictEqual(filtrado.agenda_salao.length, 1);
assert.strictEqual(filtrado.pacotes_salao.length, 1);
assert.strictEqual(filtrado.assinaturas_salao.length, 1);
assert.strictEqual(filtrado.vendas_salao.length, 1);
assert.strictEqual(filtrado.produtos_salao[0].estoque_atual, undefined);
assert.strictEqual(filtrado.profissionais_salao[0].comissao_percentual, undefined);
assert.strictEqual(filtrado.compras_salao.length, 0);
assert.strictEqual(filtrado.comissoes_salao.length, 0);
assert.strictEqual(filtrado.leads_salao.length, 0);
assert.strictEqual(podeColecaoSalao(reqCliente, 'agenda_salao', true), false);
assert.strictEqual(podeColecaoSalao({ usuario: { role: 'cabeleireiro' } }, 'agenda_salao', true), true);
assert.strictEqual(podeColecaoSalao({ usuario: { role: 'cabeleireiro' } }, 'comissoes_salao', true), false);
assert.strictEqual(podeColecaoSalao({ usuario: { role: 'manicure' } }, 'fila_salao', true), true);
assert.strictEqual(podeColecaoSalao({ usuario: { role: 'esteticista' } }, 'pacotes_salao', true), false);
assert.strictEqual(podeColecaoSalao({ usuario: { role: 'atendente-salao' } }, 'pacotes_salao', true), true);
assert.strictEqual(podeColecaoSalao({ usuario: { role: 'atendente-salao' } }, 'compras_salao', true), false);
assert.strictEqual(podeColecaoSalao({ usuario: { role: 'caixa-salao' } }, 'vendas_salao', true), true);
assert.strictEqual(podeColecaoSalao({ usuario: { role: 'estoquista-salao' } }, 'compras_salao', true), true);
assert.strictEqual(podeColecaoSalao({ usuario: { role: 'financeiro' } }, 'comissoes_salao', true), true);
assert.strictEqual(podeColecaoSalao({ usuario: { role: 'rh' } }, 'agenda_salao', true), false);
assert.strictEqual(podeColecaoSalao({ usuario: { role: 'gerente-salao' } }, 'pacotes_salao', true), true);

console.log('salao.test.js OK');
