'use strict';
/**
 * Versão otimista nos fluxos críticos (item 5): configurações da
 * empresa, caixa e conta — edição com versao_registro velha responde
 * 409 claro em vez de sobrescrever; com a versão atual grava e avança.
 * Executar: node --test testes/versao-criticos-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-versao-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const MATRICULA = 'TST-VERSAO-ADM';
const SENHA = 'teste-versao-123';

let child = null;
let base = '';
let porta = 0;
let logs = '';
let token = '';
let unidadeId = null;

const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dia = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
};

function portaFree() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}

async function subir() {
  logs = '';
  child = spawn(process.execPath, ['server-supabase.js'], {
    cwd: RAIZ,
    env: { ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false', SUPABASE_URL: '', SUPABASE_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  base = `http://127.0.0.1:${porta}`;
  const limite = Date.now() + 20000;
  while (Date.now() < limite) {
    if (child.exitCode !== null) throw new Error('Servidor encerrou ao iniciar:\n' + logs);
    try { const r = await fetch(base + '/api/status'); if (r.ok) return; } catch { /* subindo */ }
    await dormir(150);
  }
  throw new Error('Servidor não subiu em 20s:\n' + logs);
}

async function parar() {
  if (!child) return;
  const atual = child; child = null;
  atual.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => { try { atual.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 4000);
    atual.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}

async function api(caminho, { method = 'GET', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}


before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('versão velha em config/caixa/conta = 409; versão atual grava e avança', async () => {
  await subir();
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: 'Versao Teste', nome_adm: 'Adm Teste', email: 'adm@exemplo.com', matricula: MATRICULA, senha: SENHA }
  });
  assert.equal(cadastro.json.sucesso, true, 'cadastro: ' + JSON.stringify(cadastro.json));
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cadastro.json.empresa.id), matricula: MATRICULA, senha: SENHA } });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  token = login.json.token || (login.json.usuario && login.json.usuario.token) || '';
  assert.ok(token);
  unidadeId = Number((login.json.unidade && login.json.unidade.id) || (login.json.usuario && login.json.usuario.unidade_id));
  assert.ok(unidadeId > 1);

  // Configurações da empresa (segmento/logo/categorias).
  const cfg = await api('/api/admin/configuracoes');
  assert.equal(cfg.json.sucesso, true, JSON.stringify(cfg.json));
  const vCfg = cfg.json.versao_registro;
  assert.ok(Number.isFinite(vCfg));
  const cfgVelha = await api('/api/admin/configuracoes', { method: 'POST', body: { empresa_segmento: 'geral', versao_registro: vCfg + 99 } });
  assert.equal(cfgVelha.status, 409, 'versão velha recusada: ' + JSON.stringify(cfgVelha.json));
  const cfgOk = await api('/api/admin/configuracoes', { method: 'POST', body: { empresa_segmento: 'geral', versao_registro: vCfg } });
  assert.equal(cfgOk.json.sucesso, true, JSON.stringify(cfgOk.json));
  assert.equal(cfgOk.json.versao_registro, vCfg + 1);
  const cfgRepetida = await api('/api/admin/configuracoes', { method: 'POST', body: { empresa_segmento: 'padaria', versao_registro: vCfg } });
  assert.equal(cfgRepetida.status, 409, 'aba com a versão anterior não sobrescreve');

  // Caixa: abrir avança a versão; movimento com versão velha = 409.
  const tes = await api('/api/tesouraria/abrir', { method: 'POST', body: { unidade_id: unidadeId } });
  assert.equal(tes.json.sucesso, true, JSON.stringify(tes.json));
  assert.ok(Number.isFinite(tes.json.versao_registro));
  const cx = await api('/api/caixa/abrir', { method: 'POST', body: { unidade_id: unidadeId, fundo_inicial: 100 } });
  assert.equal(cx.json.sucesso, true, JSON.stringify(cx.json));
  const vCx = cx.json.versao_registro;
  const movVelho = await api('/api/caixa/movimento', { method: 'POST', body: { unidade_id: unidadeId, tipo: 'ENTRADA', valor: 10, versao_registro: vCx + 99 } });
  assert.equal(movVelho.status, 409, JSON.stringify(movVelho.json));
  const movOk = await api('/api/caixa/movimento', { method: 'POST', body: { unidade_id: unidadeId, tipo: 'ENTRADA', valor: 10, versao_registro: vCx } });
  assert.equal(movOk.json.sucesso, true, JSON.stringify(movOk.json));
  assert.equal(movOk.json.saldo_atual, 110);
  assert.equal(movOk.json.versao_registro, vCx + 1);

  // Conta: pagar com versão velha = 409 e a conta continua aberta.
  const conta = await api('/api/contabilidade/conta/criar', { method: 'POST', body: { tipo: 'PAGAR', descricao: 'Conta versao', valor: 50, vencimento: '2026-12-20' } });
  assert.equal(conta.json.sucesso, true, JSON.stringify(conta.json));
  // Pagar pede senha_usuario; com ela, a versão velha é o 409.
  const pagarVelho = await api('/api/contabilidade/conta/pagar', { method: 'POST', body: { conta_id: conta.json.id, unidade_id: unidadeId, versao_registro: 99, senha_usuario: SENHA } });
  assert.equal(pagarVelho.status, 409, JSON.stringify(pagarVelho.json));
  const pagarOk = await api('/api/contabilidade/conta/pagar', { method: 'POST', body: { conta_id: conta.json.id, unidade_id: unidadeId, versao_registro: conta.json.versao_registro, despesa_eventual: true, justificativa: 'teste de versao', senha_usuario: SENHA } });
  assert.equal(pagarOk.json.sucesso, true, JSON.stringify(pagarOk.json));
  assert.equal(pagarOk.json.versao_registro, conta.json.versao_registro + 1);

  const status = await api('/api/status');
  assert.equal(status.json.ok, true);
  assert.ok(status.json.instancia && status.json.instancia.id, 'status expõe a instância');
  assert.equal(status.json.instancia.outra_instancia, null);
});
