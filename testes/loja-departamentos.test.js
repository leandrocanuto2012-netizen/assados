'use strict';
// Loja de Departamentos: validação do servidor, filtro por cargo/cliente,
// avisos e rotas v2 com contexto injetado (sem subir o servidor inteiro).
const assert = require('assert');
const {
  COLECOES, validarRegistroLojaDep, aplicarEfeitosEstoqueLojaDep,
  filtrarDadosLojaDep, podeColecaoLojaDep, avisosLojaDep, calcularCrediario,
  registrarLojaDepartamentos
} = require('../server-supabase2/rotas/loja-departamentos');

function dadosBase() {
  const d = {};
  for (const c of COLECOES) d[c] = [];
  d.departamentos_loja.push({ id: 'dep1', nome: 'Calçados', codigo: 'CAL' });
  d.categorias_loja.push({ id: 'cat1', nome: 'Tênis corrida', departamento_id: 'dep1' });
  d.clientes_loja_dep.push(
    { id: 'cli1', nome: 'Ana', documento: '123.456.789-09', matricula_acesso: 'LDEP-000001', limite_crediario: '1000', limite_cartao_loja: '500' },
    { id: 'cli2', nome: 'Beto', documento: '987.654.321-00', matricula_acesso: 'LDEP-000002' }
  );
  d.produtos_grade.push({ id: 'p1', nome: 'Tênis X', sku: 'TEN-40-PRETO', codigo_barras: '7890001', tamanho: '40', cor: 'Preto', preco_venda: '299.90', custo: '150', estoque_minimo: '2', departamento_id: 'dep1', categoria_id: 'cat1' });
  d.estoque_grade.push({ id: 'e1', sku: 'TEN-40-PRETO', loja: 'Centro', setor: 'Calçados', quantidade: '3', quantidade_reservada: '1' });
  d.fornecedores_loja.push({ id: 'f1', nome: 'Marca Y' });
  d.vendas_loja.push({ id: 'v1', cliente_id: 'cli1', vendedor: 'Vera', sku: 'TEN-40-PRETO', valor_total: '299.90', data: '2026-12-10', status: 'Concluída' });
  return d;
}
const extras = { vendasExistentes: ['9001'] };

// Departamento duplicado (com acento/caixa) e categoria duplicada no depto
let d = dadosBase();
assert.ok(validarRegistroLojaDep('departamentos_loja', { id: 'x', nome: 'calcados' }, d, extras).includes('já cadastrado'));
assert.ok(validarRegistroLojaDep('categorias_loja', { id: 'x', nome: 'Tênis Corrida', departamento_id: 'dep1' }, d, extras).includes('já cadastrada'));
assert.strictEqual(validarRegistroLojaDep('categorias_loja', { id: 'x', nome: 'Tênis corrida', departamento_id: 'outro' }, d, extras), 'Departamento não encontrado nesta loja. Confira o ID em Departamentos/setores.');

// SKU e código de barras duplicados; grade obrigatória; preço não inventado
assert.ok(validarRegistroLojaDep('produtos_grade', { id: 'x', nome: 'Outro', sku: 'ten-40-preto', tamanho: '40' }, d, extras).includes('SKU já cadastrado'));
assert.ok(validarRegistroLojaDep('produtos_grade', { id: 'x', nome: 'Outro', sku: 'NOVO-1', codigo_barras: '7890001', tamanho: '41' }, d, extras).includes('Código de barras já cadastrado'));
assert.ok(validarRegistroLojaDep('produtos_grade', { id: 'x', nome: 'Sem grade', sku: 'NOVO-2' }, d, extras).includes('grade'));
const semPreco = { id: 'x', nome: 'Camiseta', sku: 'CAM-M-AZUL', tamanho: 'M', cor: 'Azul' };
assert.strictEqual(validarRegistroLojaDep('produtos_grade', semPreco, d, extras), null);
assert.ok(semPreco.resultado.includes('sem preço informado'));

// Estoque grade nunca negativo; reservado não passa do estoque; linha duplicada
assert.ok(validarRegistroLojaDep('estoque_grade', { id: 'x', sku: 'TEN-40-PRETO', loja: 'Norte', quantidade: '-1' }, d, extras).includes('nunca fica negativo'));
assert.ok(validarRegistroLojaDep('estoque_grade', { id: 'x', sku: 'TEN-40-PRETO', loja: 'Norte', quantidade: '2', quantidade_reservada: '3' }, d, extras).includes('negativa'));
assert.ok(validarRegistroLojaDep('estoque_grade', { id: 'x', sku: 'TEN-40-PRETO', loja: 'centro', setor: 'Calçados', quantidade: '5' }, d, extras).includes('já tem estoque'));
assert.ok(validarRegistroLojaDep('estoque_grade', { id: 'x', sku: 'NAO-EXISTE', loja: 'Centro', quantidade: '5' }, d, extras).includes('SKU não encontrado'));
const est = { id: 'x', sku: 'TEN-40-PRETO', loja: 'Norte', setor: 'Calçados', quantidade: '4', quantidade_reservada: '1' };
assert.strictEqual(validarRegistroLojaDep('estoque_grade', est, d, extras), null);
assert.strictEqual(est.disponivel, '3');

// Promoção: preço acima do cadastrado recusa; vigência invertida recusa
assert.ok(validarRegistroLojaDep('precos_promocoes', { id: 'x', sku: 'TEN-40-PRETO', preco_promocional: '399' }, d, extras).includes('maior que o preço de venda'));
assert.ok(validarRegistroLojaDep('precos_promocoes', { id: 'x', nome: 'Natal', desconto_percentual: '20', inicio: '2026-12-20', fim: '2026-12-10' }, d, extras).includes('antes do início'));
assert.ok(validarRegistroLojaDep('precos_promocoes', { id: 'x', nome: 'Natal' }, d, extras).includes('nenhum preço é inventado'));

// Venda: vínculo PDV só se a venda existe; comissão calculada
assert.ok(validarRegistroLojaDep('vendas_loja', { id: 'x', venda_pdv_id: '7777', valor_total: '100' }, d, extras).includes('PDV não encontrada'));
const venda = { id: 'x', cliente_id: 'cli1', vendedor: 'Vera', venda_pdv_id: '9001', valor_total: '200', comissao_percentual: '3' };
assert.strictEqual(validarRegistroLojaDep('vendas_loja', venda, d, extras), null);
assert.strictEqual(venda.valor_comissao, '6');

// Provador/reserva não passa do disponível (3 - 1 reservada = 2)
assert.ok(validarRegistroLojaDep('provador_reservas', { id: 'x', tipo: 'Reserva', sku: 'TEN-40-PRETO', quantidade: '3', loja: 'Centro', status: 'Reservada' }, d, extras).includes('estoque disponível'));
assert.strictEqual(validarRegistroLojaDep('provador_reservas', { id: 'x', tipo: 'Provador', sku: 'TEN-40-PRETO', quantidade: '2', loja: 'Centro', numero_provador: '3', status: 'No provador' }, d, extras), null);

// Troca só de venda existente (loja ou PDV)
assert.ok(validarRegistroLojaDep('trocas_devolucoes', { id: 'x', venda_id: 'nao-existe', motivo: 'tamanho' }, d, extras).includes('só de venda existente'));
assert.strictEqual(validarRegistroLojaDep('trocas_devolucoes', { id: 'x', venda_id: 'v1', motivo: 'tamanho', sku: 'TEN-40-PRETO' }, d, extras), null);
assert.strictEqual(validarRegistroLojaDep('trocas_devolucoes', { id: 'x', venda_id: '9001', motivo: 'defeito' }, d, extras), null);

// Cliente: documento duplicado e formato
assert.ok(validarRegistroLojaDep('clientes_loja_dep', { id: 'x', nome: 'Ana 2', documento: '12345678909' }, d, extras).includes('Documento do cliente já cadastrado'));
assert.ok(validarRegistroLojaDep('clientes_loja_dep', { id: 'x', nome: 'Curto', documento: '123' }, d, extras).includes('11 (CPF)'));

// Crediário: limite, saldo aberto, taxa só informada, cartão sem número completo
assert.ok(validarRegistroLojaDep('crediario_loja', { id: 'x', cliente_id: 'cli2', valor_compra: '100', parcelas: '3' }, d, extras).includes('sem limite'));
assert.ok(validarRegistroLojaDep('crediario_loja', { id: 'x', cliente_id: 'cli1', valor_compra: '1200', parcelas: '3' }, d, extras).includes('acima do limite'));
const cred = { id: 'x', cliente_id: 'cli1', valor_compra: '600', parcelas: '3', primeiro_vencimento: '2027-01-10' };
assert.strictEqual(validarRegistroLojaDep('crediario_loja', cred, d, extras), null);
assert.strictEqual(cred.valor_parcela, '200');
assert.ok(cred.resultado.includes('Sem taxa informada'));
assert.ok(cred.parcelas_resumo.includes('3/3'));
d.crediario_loja.push({ id: 'c1', cliente_id: 'cli1', tipo: 'Crediário', total: '800', saldo_aberto: '800', status: 'Aberto' });
assert.ok(validarRegistroLojaDep('crediario_loja', { id: 'y', cliente_id: 'cli1', valor_compra: '300', parcelas: '3' }, d, extras).includes('acima do limite'));
assert.ok(validarRegistroLojaDep('crediario_loja', { id: 'y', cliente_id: 'cli1', tipo: 'Cartão da loja', valor_compra: '100', parcelas: '2', cartao_ultimos_digitos: '1234567890123' }, d, extras).includes('últimos 4 dígitos'));
const calcTaxa = calcularCrediario('1000', '10', '2');
assert.ok(calcTaxa.valor_parcela > 111 && calcTaxa.valor_parcela < 112, 'PRICE 2% 10x');
assert.ok(calcularCrediario('1000', '10', '').aviso.includes('Sem taxa informada'));

// Encomenda: sinal maior que total e código duplicado
assert.ok(validarRegistroLojaDep('encomendas_retirada', { id: 'x', sku: 'TEN-40-PRETO', loja_retirada: 'Centro', valor_total: '100', sinal: '150' }, d, extras).includes('Sinal maior'));
const enc = { id: 'x', cliente_id: 'cli1', sku: 'TEN-40-PRETO', loja_retirada: 'Centro', valor_total: '299.90', sinal: '100', codigo_retirada: 'RET-1' };
assert.strictEqual(validarRegistroLojaDep('encomendas_retirada', enc, d, extras), null);
assert.strictEqual(enc.saldo_retirada, '199.9');

// Compra/inventário/perda/meta
const compra = { id: 'x', fornecedor_id: 'f1', sku: 'TEN-40-PRETO', quantidade: '10', custo_unitario: '150' };
assert.strictEqual(validarRegistroLojaDep('compras_loja', compra, d, extras), null);
assert.strictEqual(compra.valor_total, '1500');
const inv = { id: 'x', sku: 'TEN-40-PRETO', loja: 'Centro', setor: 'Calçados', quantidade_contada: '2' };
assert.strictEqual(validarRegistroLojaDep('inventario_loja', inv, d, extras), null);
assert.strictEqual(inv.quantidade_sistema, '3');
assert.strictEqual(inv.divergencia, '-1');
const perda = { id: 'x', sku: 'TEN-40-PRETO', quantidade: '1', motivo: 'avaria' };
assert.strictEqual(validarRegistroLojaDep('perdas_loja', perda, d, extras), null);
assert.strictEqual(perda.valor_perda, '150');
const meta = { id: 'x', vendedor: 'Vera', periodo: '2026-12', meta_valor: '1000', comissao_percentual: '3' };
assert.strictEqual(validarRegistroLojaDep('metas_comissoes', meta, d, extras), null);
assert.strictEqual(meta.realizado, '299.9');
assert.strictEqual(meta.percentual_atingido, '29.99');

// Efeitos na grade: só com Sim, idempotente, nunca negativo
d = dadosBase();
const vendaBaixa = { sku: 'TEN-40-PRETO', quantidade: '2', loja: 'Centro', setor: 'Calçados', baixar_estoque_grade: 'Sim' };
assert.strictEqual(aplicarEfeitosEstoqueLojaDep('vendas_loja', vendaBaixa, d), null);
assert.strictEqual(d.estoque_grade[0].quantidade, '1');
assert.strictEqual(aplicarEfeitosEstoqueLojaDep('vendas_loja', vendaBaixa, d), null); // editar não baixa de novo
assert.strictEqual(d.estoque_grade[0].quantidade, '1');
const vendaSemBaixa = { sku: 'TEN-40-PRETO', quantidade: '1', loja: 'Centro', baixar_estoque_grade: 'Não' };
assert.strictEqual(aplicarEfeitosEstoqueLojaDep('vendas_loja', vendaSemBaixa, d), null);
assert.strictEqual(d.estoque_grade[0].quantidade, '1');
assert.ok(aplicarEfeitosEstoqueLojaDep('perdas_loja', { sku: 'TEN-40-PRETO', quantidade: '5', loja: 'Centro', baixar_estoque_grade: 'Sim' }, d).includes('nunca fica negativa'));

// Filtro: cliente só vê o dele, sem documento/custo; estranho não vê nada
d = dadosBase();
d.crediario_loja.push({ id: 'c1', cliente_id: 'cli1', valor_parcela: '200', status: 'Aberto' }, { id: 'c2', cliente_id: 'cli2', valor_parcela: '50', status: 'Aberto' });
const reqCliente = { usuario: { role: 'cliente-loja-departamentos', matricula: 'LDEP-000001' } };
const visao = filtrarDadosLojaDep(reqCliente, d);
assert.strictEqual(visao.clientes_loja_dep.length, 1);
assert.strictEqual(visao.clientes_loja_dep[0].documento, undefined);
assert.strictEqual(visao.crediario_loja.length, 1);
assert.strictEqual(visao.vendas_loja.length, 1);
assert.strictEqual(visao.produtos_grade[0].custo, undefined);
assert.strictEqual(visao.fornecedores_loja.length, 0);
assert.strictEqual(visao.estoque_grade[0].disponivel, 2);
const visaoEstranho = filtrarDadosLojaDep({ usuario: { role: 'professor', matricula: 'X' } }, d);
assert.ok(COLECOES.every(c => visaoEstranho[c].length === 0));

// Permissão por cargo
assert.strictEqual(podeColecaoLojaDep({ usuario: { role: 'vendedor-departamentos' } }, 'crediario_loja', true), false);
assert.strictEqual(podeColecaoLojaDep({ usuario: { role: 'crediarista-loja' } }, 'crediario_loja', true), true);
assert.strictEqual(podeColecaoLojaDep({ usuario: { role: 'estoquista-departamentos' } }, 'vendas_loja', true), false);
assert.strictEqual(podeColecaoLojaDep({ usuario: { role: 'cliente-loja-departamentos' } }, 'vendas_loja', true), false);

// Avisos: estoque baixo, promoção vencendo, crediário vencendo/vencido
d = dadosBase();
d.estoque_grade[0].quantidade = '2'; // disponível 1 <= mínimo 2
d.precos_promocoes.push({ id: 'pr1', nome: 'Natal', desconto_percentual: '20', fim: '2026-12-28', status: 'Ativa' });
d.crediario_loja.push(
  { id: 'c1', cliente_id: 'cli1', valor_parcela: '200', proximo_vencimento: '2026-12-27', status: 'Aberto' },
  { id: 'c2', cliente_id: 'cli1', valor_parcela: '100', proximo_vencimento: '2026-12-20', status: 'Aberto' }
);
const avisos = avisosLojaDep(d, '2026-12-25');
assert.ok(avisos.some(a => a.rotulo === 'Estoque baixo'));
assert.ok(avisos.some(a => a.rotulo === 'Promoção vencendo'));
assert.ok(avisos.some(a => a.rotulo === 'Crediário vencendo'));
assert.ok(avisos.some(a => a.rotulo === 'Crediário vencido'));

// Rotas v2 com contexto injetado: segmento, senha, salvar e cliente filtrado
const rotas = [];
const app = { get: (c, h) => rotas.push({ metodo: 'GET', caminho: c, handler: h }), post: (c, h) => rotas.push({ metodo: 'POST', caminho: c, handler: h }) };
let banco = dadosBase();
let segmentoAtual = 'loja_departamentos';
const contexto = {
  empresaIdDe: req => Number(req.usuario.empresa_id),
  segmentoEmpresa: () => segmentoAtual,
  lerSegmentoNovo: () => JSON.parse(JSON.stringify(banco)),
  salvarSegmentoNovo: (seg, dados) => { banco = dados; },
  obterDB: () => ({ vendas: [{ id: 9001, numero: 55, empresa_id: 9 }] }),
  daEmpresa: (empresaId, lista) => lista.filter(v => Number(v.empresa_id) === Number(empresaId)),
  agora: () => '2026-12-25T21:00:00.000Z',
  confirmarSenhaDaSessao: () => true
};
registrarLojaDepartamentos(app, contexto);
assert.deepStrictEqual(rotas.map(r => r.metodo + ' ' + r.caminho), [
  'GET /api/v2/loja-departamentos', 'POST /api/v2/loja-departamentos/salvar', 'POST /api/v2/loja-departamentos/excluir'
]);
function chamar(rota, req) {
  let status = 200; let corpo = null;
  rota.handler(req, { status(c) { status = c; return this; }, json(v) { corpo = v; } });
  return { status, corpo };
}
const reqAdm = { usuario: { role: 'admin', empresa_id: 9, nome: 'ADM' }, body: {} };
let r = chamar(rotas[1], { ...reqAdm, body: { colecao: 'departamentos_loja', registro: { nome: 'Esporte' } } });
assert.strictEqual(r.corpo.sucesso, true);
assert.ok(banco.departamentos_loja.some(x => x.nome === 'Esporte'));
r = chamar(rotas[1], { ...reqAdm, body: { colecao: 'departamentos_loja', registro: { nome: 'esporte' } } });
assert.strictEqual(r.status, 400); // duplicado não grava
r = chamar(rotas[1], { usuario: { role: 'vendedor-departamentos', empresa_id: 9 }, body: { colecao: 'crediario_loja', registro: { cliente_id: 'cli1', valor_compra: '10', parcelas: '1' } } });
assert.strictEqual(r.status, 403);
r = chamar(rotas[0], { usuario: { role: 'cliente-loja-departamentos', matricula: 'LDEP-000001', empresa_id: 9 } });
assert.strictEqual(r.corpo.dados.clientes_loja_dep.length, 1);
segmentoAtual = 'veterinaria';
r = chamar(rotas[0], reqAdm);
assert.strictEqual(r.status, 400); // outro segmento não abre

console.log('loja-departamentos: todos os casos passaram');
