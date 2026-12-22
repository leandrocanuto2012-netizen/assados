'use strict';
/* Master administrador nao conta como ERP (decisao do dono 17/12):
   indicadores/listas so com empresas clientes; Assados Nobre cliente
   continua listada/contada; sessao do Master nao marca a empresa
   visitada como online. Entrar em empresa so com liberacao ativa do
   ADM dela (regra 21/12) — sem liberacao, trocar-empresa 403. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-master-sem-erp-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-master-sem-erp-123';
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
  throw new Error('nao subiu: ' + logs.slice(-2000));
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
  const r = await api('/api/login', { method: 'POST', body: { matricula, senha, empresa } });
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  return r.json.token;
}
before(async () => { porta = await portaFree(); await subir(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('Master nao entra na contagem/listas; Assados cliente e acesso preservados', async () => {
  const cadastro = await api('/api/cadastro-empresa', { method: 'POST', body: {
    nome_empresa: 'Padaria Master Sem ERP', nome_adm: 'Adm Padaria',
    email: 'padaria-master-sem-erp@exemplo.com', matricula: 'TST-MS-PAD', senha: SENHA
  } });
  assert.equal(cadastro.json.sucesso, true, JSON.stringify(cadastro.json));
  const padariaId = cadastro.json.empresa.id;
  const padariaAdm = await login('TST-MS-PAD', SENHA, 'Padaria Master Sem ERP');
  const master = await login('adm', '123', 'GERAL');

  let r = await api('/api/master/empresas', { token: master });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.master_conta_como_erp, false);
  assert.deepEqual(r.json.empresas.map(e => e.empresa_id), [1, padariaId]);
  assert.ok(r.json.empresas.every(e => e.papel === 'cliente' && e.conta_como_erp === true && e.master_administrador === false));

  r = await api('/api/master/indicadores', { token: master });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.master_conta_como_erp, false);
  assert.equal(r.json.indicadores.total_empresas, 2);
  assert.equal(r.json.indicadores.empresas_ligadas, 2);
  assert.equal(r.json.indicadores.empresas_descadastradas, 0);
  // So a sessao comum da padaria conta online; a do Master na
  // empresa 1 nao marca a Assados como online.
  assert.equal(r.json.indicadores.empresas_online, 1);

  r = await api('/api/grupo/empresas-cadastradas', { token: master });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.empresas.map(e => e.empresa_id).sort((a, b) => a - b), [1, padariaId].sort((a, b) => a - b));
  assert.equal(r.json.empresas.find(e => e.empresa_id === 1).online, false);
  assert.equal(r.json.empresas.find(e => e.empresa_id === padariaId).online, true);

  r = await api('/api/master/empresas-pai', { token: master });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.empresas.map(e => e.empresa_id), [1, padariaId]);

  r = await api('/api/master/modulos-liberados', { token: master });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.empresas.map(e => e.empresa_id), [1, padariaId]);

  // Sem liberacao do ADM da empresa, master nao entra (21/12) — nem
  // na Assados cliente, nem na padaria.
  for (const destino of [1, padariaId]) {
    r = await api('/api/master/trocar-empresa', { method: 'POST', token: master, body: { empresa_id: destino } });
    assert.equal(r.status, 403, 'sem liberacao destino ' + destino + ': ' + JSON.stringify(r.json));
    assert.equal(r.json.master_sem_liberacao, true);
  }
  // ADM de cada empresa libera o suporte (LGPD): padaria pelo ADM dela,
  // Assados pelo ADM seed dela (SV-2026-0001; 'adm' e o master).
  r = await api('/api/admin/master-acesso', { method: 'POST', token: padariaAdm, body: { liberado: true } });
  assert.equal(r.json.sucesso, true, 'padaria libera: ' + JSON.stringify(r.json));
  const assadosAdm = await login('SV-2026-0001', '123', '1'); // login pelo numero da empresa
  r = await api('/api/admin/master-acesso', { method: 'POST', token: assadosAdm, body: { liberado: true } });
  assert.equal(r.json.sucesso, true, 'Assados libera: ' + JSON.stringify(r.json));

  // Com liberacao: Master entra na Assados cliente e na padaria.
  r = await api('/api/master/trocar-empresa', { method: 'POST', token: master, body: { empresa_id: 1 } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.empresa.empresa_id, 1);
  r = await api('/api/session', { token: master });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.usuario.master, true);
  assert.deepEqual(r.json.empresas_master.map(e => e.empresa_id), [1, padariaId]);
  r = await api('/api/master/trocar-empresa', { method: 'POST', token: master, body: { empresa_id: padariaId } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});
