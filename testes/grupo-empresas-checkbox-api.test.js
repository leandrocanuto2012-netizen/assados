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

test('master seleciona empresas cadastradas p/ grupo; ADM comum nao lista', async () => {
  const padaria = await empresa('Padaria Check', 'TST-GC-PAD');
  const hospital = await empresa('Hospital Check', 'TST-GC-HOSP');
  const master = await login('adm', '123', 'GERAL');

  // ADM comum: 403 na lista e na selecao.
  assert.equal((await api('/api/grupo/empresas-cadastradas', { token: padaria.token })).status, 403);
  assert.equal((await api('/api/grupo/empresas-cadastradas')).status, 401);

  // Master lista todas, com online/ligada/grupo.
  let r = await api('/api/grupo/empresas-cadastradas', { token: master });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const ids = r.json.empresas.map(e => e.empresa_id);
  assert.ok(ids.includes(1) && ids.includes(padaria.id) && ids.includes(hospital.id), JSON.stringify(ids));
  const linhaPadaria = r.json.empresas.find(e => e.empresa_id === padaria.id);
  assert.equal(typeof linhaPadaria.online, 'boolean');
  assert.equal(linhaPadaria.grupo_id, null);

  // Selecao invalida / inexistente: 400, nada criado.
  r = await api('/api/grupo/criar', { method: 'POST', token: master, body: { nome: 'Grupo Check', matricula_diretoria: 'DIR-GC', nome_diretor: 'Diretor Check', senha_diretoria: SENHA, empresas_ids: [999999] } });
  assert.equal(r.status, 400, JSON.stringify(r.json));

  // Criar marcando padaria+hospital: grupo SO com as selecionadas
  // (empresa da sessao do Master nao entra sem ser marcada).
  r = await api('/api/grupo/criar', { method: 'POST', token: master, body: { nome: 'Grupo Check', matricula_diretoria: 'DIR-GC', nome_diretor: 'Diretor Check', senha_diretoria: SENHA, empresas_ids: [padaria.id, hospital.id] } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const grupoId = r.json.grupo.id;
  assert.deepEqual(r.json.empresas_grupo.map(e => e.empresa_id).sort((a,b)=>a-b), [padaria.id, hospital.id].sort((a,b)=>a-b));
  r = await api('/api/grupo/empresas-cadastradas', { token: master });
  assert.equal(r.json.empresas.find(e => e.empresa_id === padaria.id).grupo_id, grupoId);

  // Desmarcar hospital: sai do grupo, continua cadastrada.
  r = await api('/api/grupo/' + grupoId + '/empresas', { method: 'POST', token: master, body: { empresas_ids: [padaria.id] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.empresas_grupo.map(e => e.empresa_id), [padaria.id]);
  r = await api('/api/grupo/empresas-cadastradas', { token: master });
  const hosp = r.json.empresas.find(e => e.empresa_id === hospital.id);
  assert.ok(hosp && hosp.grupo_id === null, 'hospital saiu sem ser apagado');

  // Empresa em outro grupo nao entra por selecao: 409.
  const igreja = await empresa('Igreja Check', 'TST-GC-IGR');
  r = await api('/api/grupo/criar', { method: 'POST', token: igreja.token, body: { nome: 'Grupo Igreja', matricula_diretoria: 'DIR-GC-IGR', nome_diretor: 'Diretor Igreja', senha_diretoria: SENHA } });
  assert.equal(r.status, 403, 'ADM comum nao forma grupo (regra 21/12)');
  r = await api('/api/grupo/criar', { method: 'POST', token: master, body: { nome: 'Grupo Igreja', matricula_diretoria: 'DIR-GC-IGR', nome_diretor: 'Diretor Igreja', senha_diretoria: SENHA, empresas_ids: [igreja.id] } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  r = await api('/api/grupo/' + grupoId + '/empresas', { method: 'POST', token: master, body: { empresas_ids: [padaria.id, igreja.id] } });
  assert.equal(r.status, 409, JSON.stringify(r.json));
});
