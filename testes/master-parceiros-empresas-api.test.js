'use strict';
/* Master Parceiros: lista TODOS os ERPs c/ status+LGPD; empresa sem
   consentimento de ofertas nao vai a parceiro (400); com cliente
   consentido seleciona, salva e rele; desmarcar sincroniza. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-parceiros-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-parceiros-123';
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
async function login(matricula, senha, empresa) {
  let r = await api('/api/login', { method: 'POST', body: { matricula, senha, empresa: empresa || 'Assados Nobre' } });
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

test('master lista ERPs, trava sem consentimento, salva e rele selecao', async () => {
  const comLgpd = await empresa('Padaria Parceiro', 'TST-PP-PAD');
  const semLgpd = await empresa('Hospital Parceiro', 'TST-PP-HOSP');
  // Cliente que permitiu ofertas na padaria.
  let r = await api('/api/clientes/salvar', { method: 'POST', token: comLgpd.token, body: { nome: 'Cliente Consentiu', aceita_ofertas_lgpd: true } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  const master = await login('adm', '123', 'GERAL');

  // ADM comum nao lista; sem sessao 401.
  assert.equal((await api('/api/master/empresas-pai', { token: comLgpd.token })).status, 403);
  assert.equal((await api('/api/master/empresas-pai')).status, 401);

  // Lista todos com status/LGPD.
  r = await api('/api/master/empresas-pai', { token: master });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const linhaOk = r.json.empresas.find(e => e.empresa_id === comLgpd.id);
  const linhaSem = r.json.empresas.find(e => e.empresa_id === semLgpd.id);
  assert.ok(linhaOk && linhaSem, JSON.stringify(r.json.empresas.map(e => e.empresa_id)));
  assert.equal(linhaOk.pode_enviar_parceiro, true);
  assert.equal(linhaOk.clientes_consentidos, 1);
  assert.equal(linhaSem.pode_enviar_parceiro, false);
  assert.match(linhaSem.lgpd_status, /sem consentimento/);
  assert.equal(typeof linhaOk.online, 'boolean');

  const corpo = { nome: 'Stone Teste', adquirente: 'Stone', tipo_parceiro: 'pay', login: 'pay.stone.teste', senha: SENHA, senha_usuario: '123' };
  // Sem consentimento: 400, nada gravado. Inexistente: 400.
  r = await api('/api/master/empresas-pai/salvar', { method: 'POST', token: master, body: { ...corpo, empresas_ids: [semLgpd.id] } });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  assert.match(r.json.erro, /consentimento/);
  r = await api('/api/master/empresas-pai/salvar', { method: 'POST', token: master, body: { ...corpo, empresas_ids: [999999] } });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  r = await api('/api/master/empresas-pai', { token: master });
  assert.equal(r.json.pais.length, 0);

  // Selecionando a com consentimento: salva e rele.
  r = await api('/api/master/empresas-pai/salvar', { method: 'POST', token: master, body: { ...corpo, empresas_ids: [comLgpd.id] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.pai.empresas_ids, [comLgpd.id]);
  const paiId = r.json.pai.id;
  r = await api('/api/master/empresas-pai', { token: master });
  assert.deepEqual(r.json.pais.find(p => p.id === paiId).empresas_ids, [comLgpd.id]);

  // Desmarcar todas: sincroniza vazio, parceiro continua existindo.
  r = await api('/api/master/empresas-pai/salvar', { method: 'POST', token: master, body: { ...corpo, id: paiId, senha: '', empresas_ids: [] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.pai.empresas_ids, []);
});
