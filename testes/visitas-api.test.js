'use strict';
/**
 * Contador de visitas públicas de ponta a ponta (só dados fictícios
 * locais): página pública conta 1x (redirect deduplicado), bot/health/
 * asset/painel não contam, painel só allowlist da plataforma (ADM da
 * empresa 1 e de outra empresa 403, sem login 401), resumo público só com o
 * total de hoje e persistência após restart sem SQL novo.
 * Executar: node --test testes/visitas-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-visitas-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-visitas-123'; // sintética, só local
const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

let child = null;
let base = '';
let porta = 0;
let logs = '';
const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    env: {
      ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false',
      SUPABASE_URL: '', SUPABASE_KEY: '',
      PLATAFORMA_ADMIN_MATRICULAS: 'TST-PLAT-VISITAS',
      VISITAS_PERSISTIR_MS: '0'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  base = `http://127.0.0.1:${porta}`;
  const limite = Date.now() + 20000;
  while (Date.now() < limite) {
    if (child.exitCode !== null) throw new Error('Servidor encerrou ao iniciar:\n' + logs);
    try { const r = await fetch(base + '/api/status', { headers: { 'User-Agent': 'curl/8.0' } }); if (r.ok) return; } catch { /* subindo */ }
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
async function api(caminho, { method = 'GET', body, token, headers } = {}) {
  const h = { 'User-Agent': UA_DESKTOP, ...(headers || {}) };
  if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, {
    method, headers: h, redirect: 'manual',
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}
async function totalHoje() {
  const r = await api('/api/plataforma/visitas/resumo-publico');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ['sucesso', 'visitas_hoje']); // só o agregado
  return r.json.visitas_hoje;
}
async function login(matricula, senha, empresa) {
  const r = await api('/api/login', { method: 'POST', body: { nome_empresa: empresa, matricula, senha } });
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  return r.json.token;
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('visitas: conta pagina publica, exclui bot/health, painel restrito, persiste', async () => {
  await subir();
  assert.equal(await totalHoje(), 0);

  // / redireciona para /erp.html: a visita conta uma vez só.
  const raiz = await api('/', { headers: { Referer: 'https://www.google.com/search?q=x' } });
  assert.equal(raiz.status, 302);
  const erp = await api('/erp.html');
  assert.equal(erp.status, 200);
  assert.equal(await totalHoje(), 1);

  // Loja no celular conta; bot, health, asset, painel e HEAD não.
  assert.equal((await api('/loja', { headers: { 'User-Agent': UA_MOBILE } })).status, 200);
  await api('/login.html', { headers: { 'User-Agent': 'curl/8.5.0' } });
  await api('/api/health');
  await api('/health');
  await api('/i18n.js');
  await api('/dashboard.html');
  await api('/', { method: 'HEAD' });
  assert.equal(await totalHoje(), 2);

  // Painel: sem login 401.
  assert.equal((await api('/api/plataforma/visitas')).status, 401);

  // ADM da empresa 1 (seed local) NÃO vê: painel é só da allowlist
  // da plataforma (isolamento, regra atual).
  const tokenAdm1 = await login('adm', '123', '1');
  const painelAdm1 = await api('/api/plataforma/visitas', { token: tokenAdm1 });
  assert.equal(painelAdm1.status, 403, JSON.stringify(painelAdm1.json));
  assert.match(painelAdm1.json.erro, /somente o administrador da plataforma/);
  // ADM de outra empresa NÃO vê; plataforma (allowlist) vê.
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: 'Empresa Ficticia Visitas', nome_adm: 'Adm Ficticia', email: 'ficticia-visitas@exemplo.com', matricula: 'TST-VIS-OUTRA', senha: SENHA }
  });
  assert.equal(cadastro.status, 201, JSON.stringify(cadastro.json));
  const tokenOutra = await login('TST-VIS-OUTRA', SENHA, 'Empresa Ficticia Visitas');
  assert.equal((await api('/api/plataforma/visitas', { token: tokenOutra })).status, 403);

  const cadastroPlat = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: 'Empresa Ficticia Plataforma', nome_adm: 'Adm Plataforma', email: 'plat-visitas@exemplo.com', matricula: 'TST-PLAT-VISITAS', senha: SENHA }
  });
  assert.equal(cadastroPlat.status, 201, JSON.stringify(cadastroPlat.json));
  const tokenPlat = await login('TST-PLAT-VISITAS', SENHA, 'Empresa Ficticia Plataforma');
  const painel = await api('/api/plataforma/visitas', { token: tokenPlat });
  assert.equal(painel.status, 200, JSON.stringify(painel.json));
  assert.equal(painel.json.visitas.hoje, 2);
  assert.equal(painel.json.visitas.ultimos_7_dias, 2);
  assert.deepEqual(
    Object.fromEntries(painel.json.visitas.por_pagina_30d.map((i) => [i.valor, i.total])),
    { '/': 1, '/loja': 1 }
  );
  assert.deepEqual(
    Object.fromEntries(painel.json.visitas.por_dispositivo_30d.map((i) => [i.valor, i.total])),
    { desktop: 1, mobile: 1 }
  );
  const bruto = JSON.stringify(painel.json);
  assert.ok(!bruto.includes('127.0.0.1'), 'sem IP no painel');
  assert.ok(!bruto.includes('Mozilla'), 'sem user-agent no painel');


  // Restart: contagem persiste (configuracoes_sistema, sem SQL novo).
  await parar();
  await subir();
  assert.equal(await totalHoje(), 2);
  const tokenAdm1b = await login('adm', '123', '1');
  assert.equal((await api('/api/plataforma/visitas', { token: tokenAdm1b })).status, 403, 'ADM 1 segue fora após restart');
  const tokenPlat2 = await login('TST-PLAT-VISITAS', SENHA, 'Empresa Ficticia Plataforma');
  const painel2 = await api('/api/plataforma/visitas', { token: tokenPlat2 });
  assert.equal(painel2.status, 200, JSON.stringify(painel2.json));
  assert.equal(painel2.json.visitas.hoje, 2);
});
