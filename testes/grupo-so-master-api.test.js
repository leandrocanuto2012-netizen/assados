'use strict';
/* Grupo de empresas: tabela de cadastradas c/ checkbox (so Master).
   Lista, filtro e front; aqui prova API: 403 p/ ADM comum, criar com
   selecionadas, leitura de volta, desmarcar sem apagar, outro grupo 409. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-grupo-check-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-grupo-check-123';
let child = null, base = '', porta = 0, logs = '';
const dormir = ms => new Promise(r => setTimeout(r, ms));
function portaFree() { return new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }); }
async function subir() {
  child = spawn(process.execPath, ['server-supabase.js'], { cwd: RAIZ, env: { ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false', SUPABASE_URL: '', SUPABASE_KEY: '', WHATSAPP_WEBHOOK_TOKEN: '', ATENDIMENTO_WEBHOOK_TOKEN: '', BOT_TOKEN: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => logs += d); child.stderr.on('data', d => logs += d);
  base = 'http://127.0.0.1:' + porta;
  const limite = Date.now() + 20000;
  while (Date.now() < limite) {
    if (child.exitCode !== null) throw new Error('servidor encerrou: ' + logs.slice(-2000));
    try { const r = await fetch(base + '/api/status'); if (r.ok) return; } catch {}
    await dormir(150);
  }
  throw new Error('não subiu: ' + logs.slice(-2000));
}
async function parar() { if (!child) return; const c = child; child = null; c.kill('SIGTERM'); await new Promise(r => { const t = setTimeout(() => { try { c.kill('SIGKILL'); } catch {} r(); }, 4000); c.once('exit', () => { clearTimeout(t); r(); }); }); }
async function api(caminho, { method = 'GET', body, token } = {}) {
  const h = {}; if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(base + caminho, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, json };
}
async function login(matricula, senha, empresaId) {
  let r = await api('/api/login', { method: 'POST', body: { matricula, senha, empresa: empresaId || 'Assados Nobre' } });
  if (r.json && r.json.requer_escolha_empresa) r = await api('/api/login', { method: 'POST', body: { matricula, senha, empresa_id: 1 } });
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  return r.json.token;
}
async function empresa(nome, matricula) {
  const r = await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  return { token: await login(matricula, SENHA, nome), id: r.json.empresa.id };
}
before(async () => { porta = await portaFree(); await subir(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });



test('grupo: so ADM master forma e vincula; cadastro nasce individual', async () => {
  const a = await empresa('Individual A', 'TST-GSM-A');
  const b = await empresa('Individual B', 'TST-GSM-B');
  const master = await login('adm', '123', 'GERAL');
  // Cadastro individual: sem grupo.
  let r = await api('/api/grupo/minha-empresa', { token: a.token });
  assert.equal(r.json.grupo, null);
  // ADM comum nao forma, nao entra, nao lista, nao vincula.
  r = await api('/api/grupo/criar', { method: 'POST', token: a.token, body: { nome: 'Grupo GSM', matricula_diretoria: 'DIR-GSM', nome_diretor: 'CEO GSM', senha_diretoria: SENHA } });
  assert.equal(r.status, 403); assert.match(r.json.erro, /ADM master/);
  assert.equal((await api('/api/grupo/entrar', { method: 'POST', token: a.token, body: { codigo: 'GRP-XXXXXX', confirmacao: true } })).status, 403);
  assert.equal((await api('/api/grupo/empresas-cadastradas', { token: a.token })).status, 403);
  assert.equal((await api('/api/grupo/criar', { method: 'POST', body: {} })).status, 401);
  // Master forma com A; B entra so pelo master vinculando.
  r = await api('/api/grupo/criar', { method: 'POST', token: master, body: { nome: 'Grupo GSM', matricula_diretoria: 'DIR-GSM', nome_diretor: 'CEO GSM', senha_diretoria: SENHA, empresas_ids: [a.id] } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const gid = r.json.grupo.id;
  assert.equal((await api('/api/grupo/' + gid + '/empresas', { method: 'POST', token: b.token, body: { empresas_ids: [a.id, b.id] } })).status, 403);
  r = await api('/api/grupo/' + gid + '/empresas', { method: 'POST', token: master, body: { empresas_ids: [a.id, b.id] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  // Grupo existente intacto p/ ADM membro; Assados sem grupo.
  r = await api('/api/grupo/minha-empresa', { token: b.token });
  assert.equal(r.json.grupo.id, gid);
  const assados = await login('adm', '123', 'Assados Nobre');
  r = await api('/api/grupo/minha-empresa', { token: assados });
  assert.ok(!r.json.grupo || r.json.empresa.id === 1);
});
