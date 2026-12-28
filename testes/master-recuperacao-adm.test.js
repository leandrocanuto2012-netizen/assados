'use strict';
// Master recuperar ADM de teste (Leandro 28/12/2026): so master,
// com senha dele, so empresa Teste e nunca a empresa 1.
const assert = require('assert');
const { registrarMasterRecuperacaoAdm, ehEmpresaTeste } = require('../server-supabase2/rotas/master-recuperacao-adm');

const rotas = {};
const app = {
  get: (rota, fn) => { rotas['GET ' + rota] = fn; },
  post: (rota, fn) => { rotas['POST ' + rota] = fn; }
};
const DB = {
  empresas: [
    { id: 1, nome: 'Assados Nobre' },
    { id: 2, nome: 'Teste Fechamento PF 2212' },
    { id: 6, nome: 'Teste Educação Particular 2412' },
    { id: 99, nome: 'Cliente Real Ltda' }
  ],
  funcionarios: [
    { id: 10, empresa_id: 2, matricula: 'ADM-PF', nome: 'ADM PF', role: 'admin', nivel_permissao: 6, status: 'ATIVO', senha_hash: 'velho' },
    { id: 11, empresa_id: 2, matricula: 'CAIXA', nome: 'Caixa', role: 'caixa', status: 'ATIVO', senha_hash: 'x' },
    { id: 12, empresa_id: 99, matricula: 'ADM-REAL', nome: 'ADM Real', role: 'admin', nivel_permissao: 6, status: 'ATIVO', senha_hash: 'real' }
  ],
  unidades: [{ id: 5, empresa_id: 6, e_matriz: true }]
};
let seq = 100;
const contexto = {
  obterDB: () => DB,
  daEmpresa: (id, lista) => (lista || []).filter(r => Number(r.empresa_id || 1) === Number(id)),
  saveDB: () => {},
  agora: () => '2026-12-28T20:30:00.000Z',
  hoje: () => '2026-12-28',
  hashSenha: s => 'hash:' + s,
  nextId: () => ++seq,
  segmentoEmpresa: id => (Number(id) === 6 ? 'educacao' : null),
  lerConfigEmpresa: () => null,
  salvarConfigEmpresa: () => {},
  confirmarSenhaDaSessao: (req, res) => {
    if (req.headers['x-confirm-password'] === 'senha-do-master') return true;
    res.status(403).json({ sucesso: false, erro: 'Senha incorreta — nada foi gravado.' });
    return false;
  }
};
registrarMasterRecuperacaoAdm(app, contexto);

function chamar(rota, { id, master = true, senhaMaster, body = {} } = {}) {
  const req = {
    params: { id: String(id) }, body, headers: senhaMaster ? { 'x-confirm-password': senhaMaster } : {},
    usuario: master ? { master: true, matricula: 'ADM' } : { master: false, matricula: 'CAIXA' }
  };
  let status = 200; let json = null;
  const res = { status(c) { status = c; return this; }, json(j) { json = j; return this; } };
  rotas[rota](req, res);
  return { status, json };
}

assert.strictEqual(ehEmpresaTeste({ id: 2, nome: 'Teste X' }), true);
assert.strictEqual(ehEmpresaTeste({ id: 1, nome: 'Teste X' }), false);
assert.strictEqual(ehEmpresaTeste({ id: 99, nome: 'Cliente Real' }), false);

// Consulta: sem master 403; com master lista sem senha
assert.strictEqual(chamar('GET /api/master/empresas/:id/usuarios', { id: 2, master: false }).status, 403);
let r = chamar('GET /api/master/empresas/:id/usuarios', { id: 2 });
assert.strictEqual(r.status, 200);
assert.strictEqual(r.json.adm_existe, true);
assert.strictEqual(r.json.adm.matricula, 'ADM-PF');
assert.strictEqual(r.json.total_funcionarios, 2);
assert.ok(!JSON.stringify(r.json).includes('senha_hash'));
r = chamar('GET /api/master/empresas/:id/usuarios', { id: 6 });
assert.strictEqual(r.json.adm_existe, false);
assert.strictEqual(r.json.empresa.segmento, 'educacao');

// Recuperar: empresa 1 e real recusadas; sem senha do master nada grava
assert.strictEqual(chamar('POST /api/master/empresas/:id/recuperar-adm', { id: 1, senhaMaster: 'senha-do-master', body: { nova_senha: 'Teste1234' } }).status, 403);
assert.strictEqual(chamar('POST /api/master/empresas/:id/recuperar-adm', { id: 99, senhaMaster: 'senha-do-master', body: { nova_senha: 'Teste1234' } }).status, 403);
assert.strictEqual(DB.funcionarios.find(f => f.id === 12).senha_hash, 'real');
assert.strictEqual(chamar('POST /api/master/empresas/:id/recuperar-adm', { id: 2, body: { nova_senha: 'Teste1234' } }).status, 403);
assert.strictEqual(DB.funcionarios.find(f => f.id === 10).senha_hash, 'velho');
assert.strictEqual(chamar('POST /api/master/empresas/:id/recuperar-adm', { id: 2, master: false, senhaMaster: 'senha-do-master', body: { nova_senha: 'Teste1234' } }).status, 403);
assert.strictEqual(chamar('POST /api/master/empresas/:id/recuperar-adm', { id: 2, senhaMaster: 'senha-do-master', body: { nova_senha: 'curta' } }).status, 400);

// Com ADM: redefine mesma matricula
r = chamar('POST /api/master/empresas/:id/recuperar-adm', { id: 2, senhaMaster: 'senha-do-master', body: { nova_senha: 'Teste1234' } });
assert.strictEqual(r.status, 200);
assert.strictEqual(r.json.acao, 'senha_redefinida');
assert.strictEqual(r.json.adm.matricula, 'ADM-PF');
assert.strictEqual(DB.funcionarios.find(f => f.id === 10).senha_hash, 'hash:Teste1234');
assert.ok(!JSON.stringify(r.json).includes('Teste1234'));

// Sem ADM: cadastra ADM-TESTE-6
r = chamar('POST /api/master/empresas/:id/recuperar-adm', { id: 6, senhaMaster: 'senha-do-master', body: { nova_senha: 'Teste1234' } });
assert.strictEqual(r.status, 200);
assert.strictEqual(r.json.acao, 'adm_cadastrado');
assert.strictEqual(r.json.adm.matricula, 'ADM-TESTE-6');
const novo = DB.funcionarios.find(f => f.matricula === 'ADM-TESTE-6');
assert.strictEqual(novo.role, 'admin');
assert.strictEqual(novo.empresa_id, 6);
assert.strictEqual(novo.unidade_id, 5);

console.log('master-recuperacao-adm.test.js OK');
