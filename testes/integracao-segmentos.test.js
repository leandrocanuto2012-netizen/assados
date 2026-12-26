'use strict';
// Integracao segmento <-> genericos + dependencias (Leandro, 2026-12-26):
// cliente/produto/fornecedor genericos sao a fonte compartilhada,
// financeiro emite conta idempotente, lead vai ao CRM, exclusao com
// referencia recusa, modulo dependente libera junto (fecha recursivo).
const assert = require('assert');
const { integrarSalvar, erroExcluirReferencial } =
  require('../server-supabase2/rotas/integracao-segmentos');
const dep = require('../modulos-dependencias');

const db = { clientes: [], produtos: [], fornecedores: [], contas: [],
  crm_contatos: [], funcionarios: [{ id: 7, empresa_id: 15, nome: 'Lavador Teste', matricula: 'LAV1' }] };
const ctx = {
  obterDB: () => db,
  daEmpresa: (e, l) => (l || []).filter(r => Number(r.empresa_id) === Number(e)),
  saveDB: () => {}, agora: () => '2026-12-26T12:00:00Z',
  nextId: c => (db[c] || []).reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1
};

// Cliente do segmento cria/vincula o generico, sem duplicar por documento
const dados = { clientes_lava: [], assinaturas_lava: [] };
const cli = { id: 'c1', nome: 'Cliente Lava', documento: '11144477735', telefone: '41999990000', resultado: 'ok' };
integrarSalvar(ctx, 15, 'lava_car', 'clientes_lava', cli, dados);
dados.clientes_lava.push(cli);
assert.strictEqual(db.clientes.length, 1);
assert.strictEqual(cli.cliente_generico_id, '1');
const cliDup = { id: 'c2', nome: 'Outro', documento: '111.444.777-35', resultado: 'ok' };
integrarSalvar(ctx, 15, 'lava_car', 'clientes_lava', cliDup, dados);
assert.strictEqual(db.clientes.length, 1, 'documento repetido nao duplica generico');
assert.strictEqual(cliDup.cliente_generico_id, '1');
// Sem documento/contato nao inventa generico
const cliSem = { id: 'c3', nome: 'Sem Contato', resultado: 'ok' };
integrarSalvar(ctx, 15, 'lava_car', 'clientes_lava', cliSem, dados);
assert.strictEqual(db.clientes.length, 1);
assert.ok(cliSem.integracao_cliente.includes('não vinculado'));
// Isolamento: mesmo documento em outra empresa cria o dela
const cliOutra = { id: 'c9', nome: 'Cliente Lava', documento: '11144477735', resultado: 'ok' };
integrarSalvar(ctx, 16, 'lava_car', 'clientes_lava', cliOutra, dados);
assert.strictEqual(db.clientes.length, 2);
assert.notStrictEqual(cliOutra.cliente_generico_id, cli.cliente_generico_id);
// Motel discreto fora do generico
const mot = { id: 'm1', apelido: 'Lua', resultado: 'ok' };
integrarSalvar(ctx, 20, 'motel', 'clientes_motel', mot, {});
assert.strictEqual(db.clientes.length, 2);
assert.ok(mot.integracao_cliente.includes('discrição'));

// Assinatura -> conta a receber idempotente; comissao -> conta a pagar
// vinculada ao funcionario generico
const ass = { id: 'a1', cliente_id: 'c1', plano: 'Mensal', valor_mensal: '99.90', vencimento: '2027-01-10', status: 'Ativa', resultado: 'ok' };
integrarSalvar(ctx, 15, 'lava_car', 'assinaturas_lava', ass, dados);
integrarSalvar(ctx, 15, 'lava_car', 'assinaturas_lava', ass, dados);
assert.strictEqual(db.contas.length, 1, 're-salvar nao duplica conta');
assert.strictEqual(db.contas[0].tipo, 'RECEBER');
assert.strictEqual(db.contas[0].valor, 99.9);
assert.strictEqual(db.contas[0].pessoa, 'Cliente Lava');
const com = { id: 'k1', lavador: 'Lavador Teste', periodo: '2026-12', valor_comissao: '16', resultado: 'ok' };
integrarSalvar(ctx, 15, 'lava_car', 'comissoes_lava', com, dados);
assert.strictEqual(com.funcionario_id, '7');
assert.strictEqual(db.contas[1].tipo, 'PAGAR');
assert.strictEqual(db.contas[1].vencimento, '2026-12-28');

// Produto/fornecedor genericos vinculados
const peca = { id: 'p1', nome: 'Pastilha de freio', codigo: 'PF-1', preco_venda: '180', custo: '90', resultado: 'ok' };
integrarSalvar(ctx, 16, 'mecanica', 'pecas_mec', peca, {});
assert.strictEqual(db.produtos.length, 1);
assert.strictEqual(peca.produto_generico_id, '1');
const forn = { id: 'f1', nome: 'Auto Pecas Sul', documento: '11222333000181', resultado: 'ok' };
integrarSalvar(ctx, 16, 'mecanica', 'fornecedores_mec', forn, {});
assert.strictEqual(db.fornecedores.length, 1);
assert.strictEqual(forn.fornecedor_generico_id, '1');

// Lead do site -> CRM generico idempotente; motel fora do CRM
const lead = { id: 'l1', nome: 'Lead FF', telefone: '41988887777', consentimento_lgpd: 'Sim', resultado: 'ok' };
integrarSalvar(ctx, 19, 'fast_food', 'leads_ff', lead, {});
integrarSalvar(ctx, 19, 'fast_food', 'leads_ff', lead, {});
assert.strictEqual(db.crm_contatos.length, 1);
assert.strictEqual(lead.crm_contato_id, '1');

// Exclusao referencial: em uso recusa; conta recebida recusa
dados.assinaturas_lava.push(ass);
assert.ok(erroExcluirReferencial(ctx, 15, 'lava_car', 'clientes_lava', 'c1', dados).includes('em uso'));
db.contas[0].status = 'RECEBIDO';
assert.ok(erroExcluirReferencial(ctx, 15, 'lava_car', 'assinaturas_lava', 'a1', dados).includes('já recebido'));
assert.strictEqual(erroExcluirReferencial(ctx, 15, 'lava_car', 'clientes_lava', 'c2', dados), null);

// Dependencias: ativar puxa recursivo; sem dependencia nao libera;
// desativar dependencia arrasta dependentes
const fechado = dep.fecharDependencias(['lav-comissoes']);
for (const m of ['lav-vendas', 'lav-clientes', 'caixa', 'pdv', 'contas']) {
  assert.ok(fechado.includes(m), 'lav-comissoes puxa ' + m);
}
assert.ok(dep.dependenciasFaltantes(['ff-vendas'], []).includes('ff-pedidos'));
assert.strictEqual(dep.conjuntoValido(dep.fecharDependencias(['motel-reservas']), []), true);
assert.ok(dep.dependentesDe('lav-clientes').includes('lav-comissoes'));
assert.ok(dep.dependenciasFaltantes(['ldep-crediario'], ['contas']).includes('ldep-clientes'));

console.log('integracao-segmentos: todos os casos passaram');
