'use strict';
// Petshop (2026-12-26): validacao servidor sem subir o servidor
// inteiro. Tutor/pet, produto estoque/validade/lote, fornecedor/
// compra, tabela banho/tosa porte/pelagem, agenda conflito,
// creche/hotel diaria, adestramento sessoes, taxi, assinatura
// recorrencia, vacina, fidelidade, venda PDV, comissao, lead LGPD
// + filtro do tutor + cargos.
const assert = require('assert');
const {
  COLECOES, validarRegistroPetshop, filtrarDadosPetshop,
  podeColecaoPetshop, avisosPetshop, resumoPetshop
} = require('../server-supabase2/rotas/petshop');

const dados = {};
for (const c of COLECOES) dados[c] = [];
function salvar(colecao, registro, extras) {
  const erro = validarRegistroPetshop(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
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

// Tutor/pet
assert.ok(salvar('tutores_pet', { nome: 'Tutor X', documento: '123' }).includes('11 (CPF)'));
assert.strictEqual(salvar('tutores_pet', { id: 't1', nome: 'Ana Tutora Teste', documento: '11144477735', telefone: '41999990000', email: 'ana.pet@teste.local', matricula_acesso: 'PET-2612', consentimento_lgpd: 'Sim' }), null);
assert.ok(salvar('tutores_pet', { nome: 'Outra', documento: '11144477735' }).includes('já cadastrado'));
assert.ok(salvar('pets_pet', { nome: 'Rex', tutor_id: 'nada', especie: 'cachorro' }).includes('não encontrado'));
assert.strictEqual(salvar('pets_pet', { id: 'p1', nome: 'Rex', tutor_id: 't1', especie: 'cachorro', raca: 'Golden', porte: 'grande', pelagem: 'longa', peso_kg: '28', proxima_vacina: mais(10) }), null);
assert.ok(salvar('pets_pet', { nome: 'Rex', tutor_id: 't1', especie: 'cachorro' }).includes('já cadastrado'));

// Produto/fornecedor/compra (estoque entra, lote/validade)
assert.ok(salvar('produtos_pet', { nome: 'Ração sem preço' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('produtos_pet', { id: 'pr1', nome: 'Ração Premium 15kg', sku: 'RACAO15', categoria: 'ração', preco_venda: '180', custo: '120', estoque_atual: '10', estoque_minimo: '20', lote: 'L1', validade: mais(20) }), null);
assert.ok(salvar('produtos_pet', { nome: 'Outra', sku: 'RACAO15', preco_venda: '10' }).includes('já cadastrado'));
assert.strictEqual(salvar('fornecedores_pet', { id: 'f1', nome: 'Distribuidora Pet Teste', documento: '11222333000181' }), null);
assert.ok(salvar('compras_pet', { data: hoje, fornecedor_id: 'f1', produto_id: 'pr1', quantidade: '5' }).includes('nenhum custo é inventado'));
const compra = { id: 'cp1', data: hoje, fornecedor_id: 'f1', produto_id: 'pr1', quantidade: '5', custo_unitario: '120', lote: 'L2', validade: mais(180), vencimento: mais(30) };
assert.strictEqual(salvar('compras_pet', compra), null);
assert.strictEqual(Number(compra.valor_total), 600); // 5 x 120
assert.strictEqual(Number(dados.produtos_pet[0].estoque_atual), 15);
assert.strictEqual(salvar('compras_pet', { ...compra }), null); // re-salvar nao entra de novo
assert.strictEqual(Number(dados.produtos_pet[0].estoque_atual), 15);

// Tabela banho/tosa + profissionais + agenda (preco cadastrado, conflito)
assert.ok(salvar('servicos_pet', { nome: 'Banho e tosa', porte: 'grande', pelagem: 'longa' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('servicos_pet', { id: 's1', nome: 'Banho e tosa', porte: 'grande', pelagem: 'longa', preco: '120', duracao_min: '90' }), null);
assert.ok(salvar('servicos_pet', { nome: 'Banho e tosa', porte: 'grande', pelagem: 'longa', preco: '130' }).includes('já cadastrado'));
assert.strictEqual(salvar('profissionais_pet', { id: 'pf1', nome: 'Banhista Teste', funcao: 'banhista', comissao_percentual: '10' }), null);
assert.ok(salvar('agenda_pet', { data: hoje, hora: '09:00', pet_id: 'p1', servico: 'Tosa higiênica', profissional: 'Banhista Teste' }).includes('Sem preço cadastrado'));
const ag1 = { id: 'ag1', data: hoje, hora: '09:00', pet_id: 'p1', servico: 'Banho e tosa', profissional: 'Banhista Teste', forma_pagamento: 'Pix' };
assert.strictEqual(salvar('agenda_pet', ag1), null);
assert.strictEqual(Number(ag1.valor_total), 120); // tabela grande/longa
assert.strictEqual(Number(ag1.valor_comissao), 12); // 10% do profissional
assert.ok(salvar('agenda_pet', { data: hoje, hora: '09:30', pet_id: 'p1', servico_id: 's1', profissional: 'Banhista Teste' }).includes('Conflito de agenda'));
assert.strictEqual(salvar('agenda_pet', { id: 'ag2', data: hoje, hora: '11:00', pet_id: 'p1', servico_id: 's1', profissional: 'Banhista Teste' }), null);

// Creche/hotel: diarias x diaria cadastrada, conflito mesmo pet
assert.ok(salvar('creche_hotel_pet', { pet_id: 'p1', tipo: 'Hotel', checkin: hoje, checkout: mais(3) }).includes('nenhum preço é inventado'));
const hotel = { id: 'h1', pet_id: 'p1', tipo: 'Hotel', checkin: hoje, checkout: mais(3), valor_diaria: '80', status: 'Reservado' };
assert.strictEqual(salvar('creche_hotel_pet', hotel), null);
assert.strictEqual(Number(hotel.diarias), 3);
assert.strictEqual(Number(hotel.valor_total), 240);
assert.ok(salvar('creche_hotel_pet', { pet_id: 'p1', tipo: 'Creche', checkin: mais(1), checkout: mais(2), valor_diaria: '60' }).includes('Conflito'));

// Adestramento: pacote/sessoes
const ad = { id: 'ad1', pet_id: 'p1', profissional: 'Adestrador Teste', inicio: hoje, sessoes_total: '8', sessoes_realizadas: '3', valor_total: '800' };
assert.strictEqual(salvar('adestramento_pet', ad), null);
assert.strictEqual(Number(ad.sessoes_restantes), 5);
assert.strictEqual(Number(ad.valor_sessao), 100);
assert.ok(salvar('adestramento_pet', { pet_id: 'p1', sessoes_total: '4', sessoes_realizadas: '5', valor_total: '400' }).includes('acima do total'));

// Taxi pet: km x valor/km cadastrado; sem preco recusa
assert.ok(salvar('taxi_pet', { data: hoje, pet_id: 'p1', origem: 'Casa', destino: 'Petshop' }).includes('nenhum preço é inventado'));
const taxi = { id: 'tx1', data: hoje, hora: '08:00', pet_id: 'p1', origem: 'Casa da tutora', destino: 'Petshop', km: '10', valor_km: '3' };
assert.strictEqual(salvar('taxi_pet', taxi), null);
assert.strictEqual(Number(taxi.valor_total), 30);

// Assinatura racao: valor do produto cadastrado, proxima entrega calculada
const ass = { id: 'as1', tutor_id: 't1', pet_id: 'p1', produto_id: 'pr1', quantidade: '1', periodicidade_dias: '30', inicio: hoje };
assert.strictEqual(salvar('assinaturas_pet', ass), null);
assert.strictEqual(Number(ass.valor_mensal), 180); // preco cadastrado do produto
assert.strictEqual(ass.proxima_entrega, mais(30));
assert.ok(salvar('assinaturas_pet', { tutor_id: 't1', produto_id: 'pr1', inicio: hoje }).includes('já tem assinatura ativa'));

// Vacina/fidelidade
assert.strictEqual(salvar('vacinas_pet', { id: 'v1', pet_id: 'p1', vacina: 'V10', data: hoje, proxima_dose: mais(15) }), null);
assert.ok(salvar('fidelidade_pet', { tutor_id: 't1', pontos: '100', pontos_resgatados: '150' }).includes('acima do saldo'));
assert.strictEqual(salvar('fidelidade_pet', { id: 'fd1', tutor_id: 't1', pontos: '1000', pontos_resgatados: '200', vencimento: mais(90) }), null);

// Venda PDV: estoque baixa, sem duplicar, PDV inexistente, vencido
assert.ok(salvar('vendas_pet', { data: hoje, produto_id: 'pr1', quantidade: '99' }).includes('Estoque insuficiente'));
assert.ok(salvar('vendas_pet', { data: hoje, produto_id: 'pr1', quantidade: '1', venda_pdv_id: '9999' }).includes('PDV'));
const venda = { id: 'vd1', data: hoje, produto_id: 'pr1', quantidade: '2', tutor_id: 't1', responsavel: 'Banhista Teste', forma_pagamento: 'Pix', venda_pdv_id: '9001' };
assert.strictEqual(salvar('vendas_pet', venda), null);
assert.strictEqual(Number(venda.valor_total), 360); // 2 x 180 cadastrado
assert.strictEqual(Number(dados.produtos_pet[0].estoque_atual), 13);
assert.strictEqual(salvar('vendas_pet', { ...venda }), null);
assert.strictEqual(Number(dados.produtos_pet[0].estoque_atual), 13);

// Comissao banhista: agenda 120+120 + venda 360 = 600 x 10% = 60
const com = { id: 'cm1', responsavel: 'Banhista Teste', periodo: mes, comissao_percentual: '10', status: 'Aberta' };
assert.strictEqual(salvar('comissoes_pet', com), null);
assert.strictEqual(Number(com.realizado), 600);
assert.strictEqual(Number(com.valor_comissao), 60);
assert.ok(salvar('comissoes_pet', { responsavel: 'X', periodo: mes }).includes('nenhum percentual é inventado'));

// Lead LGPD
assert.ok(salvar('leads_pet', { nome: 'Interessada', telefone: '41988880000' }).includes('LGPD'));
assert.strictEqual(salvar('leads_pet', { id: 'l1', nome: 'Interessada Teste', telefone: '41988880000', interesse: 'Banho e tosa', consentimento_lgpd: 'Sim', status: 'Novo' }), null);

// Filtro do tutor: so os dados dele, sem documento/custo/comissao/lead
const reqTutor = { usuario: { role: 'tutor-petshop', nome: 'Ana Tutora Teste', matricula: 'PET-2612' } };
const visao = filtrarDadosPetshop(reqTutor, dados);
assert.strictEqual(visao.tutores_pet.length, 1);
assert.strictEqual(visao.tutores_pet[0].documento, undefined);
assert.strictEqual(visao.pets_pet.length, 1);
assert.strictEqual(visao.agenda_pet.length, 2);
assert.strictEqual(visao.assinaturas_pet.length, 1);
assert.strictEqual(visao.comissoes_pet.length, 0);
assert.strictEqual(visao.leads_pet.length, 0);
assert.strictEqual(visao.compras_pet.length, 0);
assert.strictEqual(visao.produtos_pet[0].custo, undefined);
assert.strictEqual(visao.produtos_pet[0].estoque_atual, undefined);

// Cargos
const req = role => ({ usuario: { role } });
assert.strictEqual(podeColecaoPetshop(req('tutor-petshop'), 'agenda_pet', true), false);
assert.strictEqual(podeColecaoPetshop(req('banhista-petshop'), 'agenda_pet', true), true);
assert.strictEqual(podeColecaoPetshop(req('banhista-petshop'), 'comissoes_pet', true), false);
assert.strictEqual(podeColecaoPetshop(req('tosador-petshop'), 'agenda_pet', true), true);
assert.strictEqual(podeColecaoPetshop(req('atendente-petshop'), 'agenda_pet', true), true);
assert.strictEqual(podeColecaoPetshop(req('atendente-petshop'), 'compras_pet', true), false);
assert.strictEqual(podeColecaoPetshop(req('caixa-petshop'), 'vendas_pet', true), true);
assert.strictEqual(podeColecaoPetshop(req('caixa-petshop'), 'produtos_pet', true), false);
assert.strictEqual(podeColecaoPetshop(req('estoquista-petshop'), 'compras_pet', true), true);
assert.strictEqual(podeColecaoPetshop(req('estoquista-petshop'), 'agenda_pet', true), false);
assert.strictEqual(podeColecaoPetshop(req('financeiro'), 'comissoes_pet', true), true);
assert.strictEqual(podeColecaoPetshop(req('gerente-petshop'), 'comissoes_pet', true), true);
assert.strictEqual(podeColecaoPetshop(req('rh'), 'agenda_pet', false), false);

// Avisos/resumo com dados reais
const avisos = avisosPetshop(dados, hoje);
assert.ok(avisos.some(a => a.rotulo === 'Vacina vencendo'));
assert.ok(avisos.some(a => a.rotulo === 'Estoque baixo / ração acabando'));
assert.ok(avisos.some(a => a.rotulo === 'Agenda de hoje'));
assert.ok(avisos.some(a => /Lead do site/.test(a.mensagem)));
const resumo = resumoPetshop(dados, hoje);
assert.strictEqual(resumo.pets_total, 1);
assert.strictEqual(resumo.agenda_hoje_qtd, 2);
assert.strictEqual(resumo.assinaturas_ativas, 1);
assert.strictEqual(resumo.leads_novos, 1);

console.log('petshop.test.js OK');
