'use strict';
/**
 * Conector IA (regras puras): chave mostrada uma vez e guardada só
 * como hash, escopos validados, revogar um/todos, auditoria sem a
 * chave, fatias por escopo e OpenAPI.
 * Executar: node --test testes/conector-ia-unit.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const conector = require('../conector-ia');

const POR = { matricula: 'ADM-1', nome: 'Adm Teste' };
const EM = '2026-12-13T12:00:00.000Z';

test('criar chave: formato lca_, só hash guardado, pública sem hash', () => {
  const r = conector.criarChave(null, { nome: 'IA Relatórios', escopos: ['vendas'], por: POR, em: EM });
  assert.match(r.chaveTexto, /^lca_[0-9a-f]{12}_[A-Za-z0-9_-]{40,}$/);
  assert.equal(r.registro.hash, conector.hashChave(r.chaveTexto));
  assert.ok(!JSON.stringify(r.estado).includes(r.chaveTexto), 'texto puro não fica no estado');
  const pub = conector.chavePublica(r.registro);
  assert.ok(!('hash' in pub));
  assert.equal(pub.nome, 'IA Relatórios');
  assert.equal(pub.revogada, false);
  assert.deepEqual(conector.analisarChave(r.chaveTexto), { id: r.registro.id });
  assert.equal(conector.analisarChave('lixo'), null);
  assert.equal(conector.analisarChave(''), null);
  assert.ok(conector.hashConfere(r.chaveTexto, r.registro.hash));
  assert.ok(!conector.hashConfere(r.chaveTexto + 'x', r.registro.hash));
  assert.ok(!conector.hashConfere(r.chaveTexto, 'não-hash'));
});

test('validação de nome e escopos', () => {
  assert.ok(conector.validarNome('').erro);
  assert.ok(conector.validarNome('x'.repeat(81)).erro);
  assert.equal(conector.validarNome('  Meu   conector ').nome, 'Meu conector');
  assert.ok(conector.validarEscopos([]).erro);
  assert.ok(conector.validarEscopos(['admin']).erro);
  assert.deepEqual(conector.validarEscopos(['vendas', 'vendas', 'contas']).escopos, ['vendas', 'contas']);
});

test('revogar um não mexe no outro; revogar todos corta os dois; auditoria registra quem', () => {
  let estado = null;
  const a = conector.criarChave(estado, { nome: 'A', escopos: ['vendas'], por: POR, em: EM });
  estado = a.estado;
  const b = conector.criarChave(estado, { nome: 'B', escopos: ['estoque'], por: POR, em: EM });
  estado = b.estado;

  const revA = conector.revogarChave(estado, { id: a.registro.id, por: POR, em: EM });
  assert.equal(revA.mudou, true);
  estado = revA.estado;
  assert.ok(estado.chaves.find(c => c.id === a.registro.id).revogada_em);
  assert.equal(estado.chaves.find(c => c.id === b.registro.id).revogada_em, null, 'B segue ativa');
  // Idempotente e inexistente.
  assert.equal(conector.revogarChave(estado, { id: a.registro.id, por: POR, em: EM }).mudou, false);
  assert.equal(conector.revogarChave(estado, { id: '000000000000', por: POR, em: EM }).existe, false);

  const todas = conector.revogarTodas(estado, { por: POR, em: EM });
  assert.equal(todas.revogadas, 1, 'só B estava ativa');
  estado = todas.estado;
  assert.ok(estado.chaves.every(c => c.revogada_em));
  assert.equal(conector.revogarTodas(estado, { por: POR, em: EM }).revogadas, 0);

  const resultados = estado.auditoria.map(x => x.resultado);
  assert.deepEqual(resultados, ['criou_chave', 'criou_chave', 'revogou_chave', 'revogou_chave', 'revogou_todas']);
  assert.ok(estado.auditoria.every(x => x.por && x.por.matricula === 'ADM-1'));
  assert.ok(!JSON.stringify(estado.auditoria).includes(a.chaveTexto));
});

test('uso registra auditoria e último uso só no sucesso', () => {
  const a = conector.criarChave(null, { nome: 'A', escopos: ['vendas'], por: POR, em: EM });
  let estado = conector.registrarUso(a.estado, { em: EM, chaveId: a.registro.id, endpoint: '/api/conector/v1/contas', escopo: 'contas', resultado: 'negado_escopo' });
  assert.equal(estado.chaves[0].ultimo_uso_em, null);
  estado = conector.registrarUso(estado, { em: EM, chaveId: a.registro.id, endpoint: '/api/conector/v1/vendas', escopo: 'vendas', resultado: 'ok' });
  assert.equal(estado.chaves[0].ultimo_uso_em, EM);
  assert.equal(estado.auditoria.at(-1).chave_nome, 'A');
});

test('limite de chaves ativas e estado corrompido tolerado', () => {
  let estado = null;
  for (let i = 0; i < conector.CHAVES_ATIVAS_MAX; i++) {
    const r = conector.criarChave(estado, { nome: 'C' + i, escopos: ['vendas'], por: POR, em: EM });
    assert.ok(!r.erro, 'chave ' + i);
    estado = r.estado;
  }
  assert.ok(conector.criarChave(estado, { nome: 'extra', escopos: ['vendas'], por: POR, em: EM }).erro);
  assert.deepEqual(conector.normalizarEstado('lixo'), { chaves: [], auditoria: [], liberacoes: [], webhooks: [], entregas: [] });
  assert.deepEqual(conector.normalizarEstado({ chaves: [{ id: 'x' }], auditoria: [{ em: EM, resultado: 'hack' }] }),
    { chaves: [], auditoria: [], liberacoes: [], webhooks: [], entregas: [] });
});

test('fatias por escopo não vazam o resto; detalhes agregados', () => {
  const diag = {
    empresa: { id: 2, nome: 'Fictícia' }, gerado_em: EM, periodo: { inicio: '2026-09-15', fim: '2026-12-13' },
    faturamento: { mes_atual: 10 }, resultado: { margem_pct: 5 }, contas: { vencidas_qtd: 1 },
    estoque: { itens: 3 }, vendas: { qtd_90d: 2 }, clientes: { ativos_qtd: 4 }
  };
  const resumo = conector.fatiarDiagnostico(diag, 'resumo_financeiro');
  assert.ok(resumo.faturamento && resumo.resultado && !resumo.estoque && !resumo.contas);
  const vendas = conector.fatiarDiagnostico(diag, 'vendas');
  assert.ok(vendas.vendas && !vendas.resultado && !vendas.contas);

  const det = conector.detalheEstoque({
    estoque: [{ produto_id: 1, qty: 2, estoque_minimo: 5 }, { produto_id: 2, qty: 9, estoque_minimo: 5 }],
    produtos: [{ id: 1, nome: 'Arroz' }, { id: 2, nome: 'Feijão' }]
  });
  assert.deepEqual(det.abaixo_minimo, [{ produto: 'Arroz', saldo: 2, estoque_minimo: 5 }]);

  const contas = conector.detalheContas({
    contas: [
      { tipo: 'RECEBER', status: 'ABERTO', valor: 100, vencimento: '2026-12-15' },
      { tipo: 'PAGAR', status: 'PENDENTE', valor: 40, vencimento: '2026-12-20' },
      { tipo: 'PAGAR', status: 'PAGO', valor: 999, vencimento: '2026-12-15' }
    ],
    hojeISO: '2026-12-13'
  });
  assert.deepEqual(contas.a_vencer_7d, { a_receber: 100, a_pagar: 40 });
});

test('openapi descreve endpoints e segurança sem dados', () => {
  const api = conector.openApi();
  assert.equal(api.openapi, '3.0.3');
  for (const e of conector.ENDPOINTS) assert.ok(api.paths[e.caminho], e.caminho);
  assert.equal(api.components.securitySchemes.ApiKeyAuth.name, 'X-Api-Key');
});

test('liberação de funcionário: teto, alterar e revogar corta chaves vinculadas', () => {
  const func = { id: 42, matricula: 'F-42', nome: 'Funcionário Teste' };
  let r = conector.liberarFuncionario(null, {
    funcionario: func,
    permissoes: { pode_gerar: true, pode_usar: true, pode_revogar: true },
    escopos: ['vendas'], por: POR, em: EM
  });
  assert.equal(r.nova, true);
  assert.equal(conector.liberacaoDe(r.estado, 42).pode_revogar_todos, false);
  assert.ok(conector.escoposDentroDoTeto(['vendas'], r.liberacao.escopos));
  assert.ok(!conector.escoposDentroDoTeto(['contas'], r.liberacao.escopos), 'acima do teto');

  // Chave gerada pelo funcionário (dono = ele) e chave do ADM sem dono.
  const dele = conector.criarChave(r.estado, {
    nome: 'Do funcionário', escopos: ['vendas'],
    por: { id: '42', matricula: 'F-42', nome: 'Funcionário Teste' },
    dono: { id: '42', matricula: 'F-42', nome: 'Funcionário Teste' }, em: EM
  });
  const doAdm = conector.criarChave(dele.estado, { nome: 'Do ADM', escopos: ['contas'], por: POR, em: EM });
  let estado = doAdm.estado;
  assert.equal(conector.chavePublica(dele.registro).dono.matricula, 'F-42');

  // Alterar liberação mantém liberado_em e audita.
  r = conector.liberarFuncionario(estado, {
    funcionario: func, permissoes: { pode_usar: true }, escopos: ['vendas', 'estoque'], por: POR, em: EM
  });
  assert.equal(r.nova, false);
  assert.equal(r.liberacao.pode_gerar, false);
  estado = r.estado;

  // Revogar o funcionário: some a liberação e a chave dele cai; a do ADM fica.
  const rev = conector.revogarFuncionario(estado, { funcionarioId: 42, por: POR, em: EM });
  assert.equal(rev.existe, true);
  assert.equal(rev.revogadas, 1);
  assert.equal(conector.liberacaoDe(rev.estado, 42), null);
  assert.ok(rev.estado.chaves.find(c => c.id === dele.registro.id).revogada_em);
  assert.equal(rev.estado.chaves.find(c => c.id === doAdm.registro.id).revogada_em, null);
  assert.equal(conector.revogarFuncionario(rev.estado, { funcionarioId: 42, por: POR, em: EM }).existe, false);
  const resultados = rev.estado.auditoria.map(x => x.resultado);
  for (const esperado of ['liberou_funcionario', 'alterou_liberacao', 'revogou_funcionario']) {
    assert.ok(resultados.includes(esperado), esperado);
  }
  assert.ok(rev.estado.auditoria.filter(x => x.alvo).every(x => x.alvo.matricula === 'F-42'));
});
