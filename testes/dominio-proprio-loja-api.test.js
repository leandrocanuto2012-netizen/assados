'use strict';
/* Dominio proprio da loja: invalido 400, duplicado entre empresas 409,
   vazio = sem dominio, salvar normaliza e rele com status honesto
   aguardando_apontamento, raiz pelo host do cliente serve a loja da
   empresa dona, host desconhecido cai na plataforma, link automatico
   /loja/<id> segue funcionando. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const dominioLoja = require('../dominio-loja');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-dominio-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-dominio-123';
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
async function api(caminho, { method = 'GET', body, token, headers = {} } = {}) {
  const h = { ...headers }; if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(base + caminho, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const texto = await r.text();
  let json = null; try { json = JSON.parse(texto); } catch {}
  return { status: r.status, json, texto, location: r.headers.get('location') };
}
async function login(matricula, senha, empresa) {
  let r = await api('/api/login', { method: 'POST', body: { matricula, senha, empresa } });
  if (r.json && r.json.requer_escolha_empresa) r = await api('/api/login', { method: 'POST', body: { matricula, senha, empresa_id: 1 } });
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  return r.json.token;
}
async function empresa(nome, matricula) {
  const r = await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  return { token: await login(matricula, SENHA, nome), id: r.json.empresa.id, matricula };
}
const salvarSite = (emp, dominio) => api('/api/site/config', { method: 'POST', token: emp.token, body: { matricula: emp.matricula, senha_usuario: SENHA, config: { nomeLoja: 'Loja Teste', dominio_proprio: dominio } } });
before(async () => { porta = await portaFree(); await subir(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('unidade: normalizacao e resolucao por host', () => {
  assert.equal(dominioLoja.normalizarDominioProprio('').dominio, '');
  assert.equal(dominioLoja.normalizarDominioProprio('https://Loja.Empresa.com.br/caminho').dominio, 'loja.empresa.com.br');
  assert.equal(dominioLoja.normalizarDominioProprio('loja empresa').ok, false);
  assert.equal(dominioLoja.normalizarDominioProprio('assados.onrender.com').ok, false);
  assert.equal(dominioLoja.normalizarDominioProprio('192.168.0.1').ok, false);
  assert.equal(dominioLoja.resolverEmpresaPorDominio('loja.empresa.com.br:443', [{ empresa_id: 7, dominio: 'loja.empresa.com.br' }]), 7);
  assert.equal(dominioLoja.resolverEmpresaPorDominio('desconhecido.com.br', [{ empresa_id: 7, dominio: 'loja.empresa.com.br' }]), null);
  assert.equal(dominioLoja.statusDominioProprio('loja.empresa.com.br').dominio_status, 'aguardando_apontamento');
});

test('api: invalido 400, duplicado 409, vazio, salvar e reler, raiz pelo host', async () => {
  const a = await empresa('Padaria Dominio', 'TST-DOM-A');
  const b = await empresa('Hospital Dominio', 'TST-DOM-B');

  let r = await salvarSite(a, 'dominio invalido!!');
  assert.equal(r.status, 400, JSON.stringify(r.json));
  assert.equal(r.json.erro_codigo, 'dominio-invalido');

  r = await salvarSite(a, 'https://Loja.PadariaDominio.com.br/');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.config.dominio_proprio, 'loja.padariadominio.com.br');
  assert.equal(r.json.config.dominio_status, 'aguardando_apontamento');
  assert.match(r.json.config.dominio_status_rotulo, /CNAME/);

  // Relendo: persistiu normalizado, link automatico intacto.
  r = await api('/api/site/config', { token: a.token });
  assert.equal(r.json.config.dominio_proprio, 'loja.padariadominio.com.br');
  assert.ok(r.json.config.loja_url.startsWith('/loja/'), r.json.config.loja_url);

  // Duplicado em outra empresa: 409, nada grava nela.
  r = await salvarSite(b, 'loja.padariadominio.com.br');
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.equal(r.json.erro_codigo, 'dominio-duplicado');
  r = await api('/api/site/config', { token: b.token });
  assert.equal(r.json.config.dominio_proprio, '');
  assert.equal(r.json.config.dominio_status, 'sem_dominio');

  // Vazio e valido: sem dominio, sem erro.
  r = await salvarSite(b, '');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.config.dominio_status, 'sem_dominio');

  // Raiz pelo host do cliente: loja da empresa dona, com injecao.
  r = await api('/', { headers: { 'x-forwarded-host': 'loja.padariadominio.com.br' } });
  assert.equal(r.status, 200);
  assert.match(r.texto, new RegExp('__LOJA_EMPRESA_ID__=' + a.id));
  // API publica pelo host resolve a empresa dona sem ?loja=.
  r = await api('/api/site/config', { headers: { 'x-forwarded-host': 'loja.padariadominio.com.br' } });
  assert.equal(r.json.config.empresa_id, a.id, JSON.stringify(r.json.config.empresa_id));

  // Host desconhecido: plataforma, como hoje.
  r = await api('/', { headers: { 'x-forwarded-host': 'ninguem.example.com.br' } });
  assert.equal(r.status, 302);
  assert.equal(r.location, '/erp.html');

  // Link automatico segue servindo a loja.
  r = await api('/loja/' + a.id);
  assert.equal(r.status, 200);
  assert.match(r.texto, /Loja/);
});
