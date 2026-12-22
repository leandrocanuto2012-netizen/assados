'use strict';
/**
 * Administrador Geral de ponta a ponta (só dados fictícios locais),
 * regra atual (2026-12-16): a visão de todas as empresas NÃO abre no
 * painel da empresa — sem login 401 e 403 para comum, ADM de empresa
 * comum, ADM/master da empresa 1 e até allowlist da plataforma, sem
 * a flag admin_geral no login/sessão de ninguém (sem menu). Visitas
 * agregadas só para a allowlist; Empresas/Assinaturas idem. Ponte
 * EDRAS autorizada -> revogada segue refletindo na própria empresa.
 * Executar: node --test testes/admin-geral-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-admin-geral-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-admin-geral-123'; // sintética, só local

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
      PLATAFORMA_ADMIN_MATRICULAS: 'TST-PLAT-GERAL',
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
async function api(caminho, { method = 'GET', body, token } = {}) {
  const h = {};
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
async function login(matricula, senha, empresa) {
  const r = await api('/api/login', { method: 'POST', body: { nome_empresa: empresa, matricula, senha } });
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  return r.json;
}
async function criarEmpresa(nome, matricula, plano) {
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA, plano }
  });
  assert.equal(cadastro.status, 201, 'cadastro ' + nome + ': ' + JSON.stringify(cadastro.json));
  return cadastro.json.empresa.id;
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('admin geral: fechado no painel p/ todos os papeis; visitas/empresas so allowlist; ponte na propria empresa', async () => {
  await subir();

  // Sem login: 401.
  assert.equal((await api('/api/plataforma/admin-geral')).status, 401);

  // ADM/master da empresa 1: sem flag e sem abrir o Administrador
  // Geral no painel da empresa (403, nada de metadados de todas).
  const adm1 = await login('adm', '123', '1');
  assert.equal(adm1.admin_geral, false);
  assert.equal(adm1.usuario.admin_geral, false);
  const inicial = await api('/api/plataforma/admin-geral', { token: adm1.token });
  assert.equal(inicial.status, 403, JSON.stringify(inicial.json));
  assert.match(inicial.json.erro, /não abre no painel da empresa/);
  assert.equal(inicial.json.empresas, undefined, 'sem lista de empresas no painel');

  // Empresas fictícias: ADM comum (empresa 2) e plataforma (allowlist).
  const idFicticia = await criarEmpresa('Empresa Ficticia Geral', 'TST-GERAL-ADM2', 'essencial');
  const idPlataforma = await criarEmpresa('Empresa Plataforma Geral', 'TST-PLAT-GERAL', 'completo');
  const adm2 = await login('TST-GERAL-ADM2', SENHA, 'Empresa Ficticia Geral');
  assert.equal(adm2.admin_geral, false);
  assert.equal(adm2.usuario.admin_geral, false);
  assert.equal((await api('/api/plataforma/admin-geral', { token: adm2.token })).status, 403);
  const sessao2 = await api('/api/session', { token: adm2.token });
  assert.equal(sessao2.json.usuario.admin_geral, false);

  // Usuário comum da empresa fictícia: 403 e sem flag. Fora de
  // 07:00-19:00 ele só entraria com código de liberação (regra
  // certa); desliga o horário nesta empresa de teste, sem mudar a regra.
  const horario = await api('/api/ti/horario-acesso', { method: 'POST', token: adm2.token, body: { ativo: false, inicio: '07:00', fim: '19:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  assert.equal(horario.json.sucesso, true, JSON.stringify(horario.json));
  const unidades = await api('/api/unidades', { token: adm2.token });
  const unidade = (unidades.json.unidades || unidades.json || [])[0];
  const criarComum = await api('/api/funcionarios/salvar', {
    method: 'POST', token: adm2.token,
    body: { matricula: 'TST-GERAL-COMUM', nome: 'Comum Geral', cargo: 'Atendente', role: 'atendente', nivel_permissao: 3, unidade_id: unidade.id, unidade_tipo: 'matriz', senha: SENHA, status: 'ATIVO' }
  });
  assert.equal(criarComum.json.sucesso, true, JSON.stringify(criarComum.json));
  const comum = await login('TST-GERAL-COMUM', SENHA, 'Empresa Ficticia Geral');
  assert.equal(comum.admin_geral, false);
  assert.equal((await api('/api/plataforma/admin-geral', { token: comum.token })).status, 403);

  // Allowlist da plataforma: plataforma_admin sim, admin_geral não —
  // nem ela abre a visão de todas as empresas no painel (403).
  const plat = await login('TST-PLAT-GERAL', SENHA, 'Empresa Plataforma Geral');
  assert.equal(plat.admin_geral, false);
  assert.equal(plat.usuario.admin_geral, false);
  assert.equal(plat.plataforma_admin, true);
  const painel = await api('/api/plataforma/admin-geral', { token: plat.token });
  assert.equal(painel.status, 403, JSON.stringify(painel.json));
  assert.match(painel.json.erro, /não abre no painel da empresa/);
  assert.equal(painel.json.empresas, undefined, 'sem metadados de outras empresas');
  assert.ok(idFicticia > 1 && idPlataforma > idFicticia, 'empresas fictícias criadas');

  // Ponte EDRAS da fictícia: autorizar e revogar refletem na própria
  // empresa (a visão cruzada do admin-geral não abre mais no painel).
  const autorizar = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: adm2.token, body: { autorizar: true } });
  assert.equal(autorizar.status, 200, JSON.stringify(autorizar.json));
  assert.equal(autorizar.json.autorizacao.autorizado, true);
  let estadoPonte = await api('/api/ponte-edras/autorizacao', { token: adm2.token });
  assert.equal(estadoPonte.json.autorizacao.autorizado, true);

  const revogar = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: adm2.token, body: { autorizar: false } });
  assert.equal(revogar.status, 200, JSON.stringify(revogar.json));
  assert.equal(revogar.json.autorizacao.autorizado, false);
  estadoPonte = await api('/api/ponte-edras/autorizacao', { token: adm2.token });
  assert.equal(estadoPonte.json.autorizacao.autorizado, false);

  // Visitas e empresas/assinaturas: só a allowlist da plataforma —
  // ADM da empresa 1 e ADM comum não veem (isolamento).
  assert.equal((await api('/api/plataforma/visitas', { token: adm1.token })).status, 403);
  assert.equal((await api('/api/plataforma/visitas', { token: plat.token })).status, 200);
  assert.equal((await api('/api/plataforma/visitas', { token: adm2.token })).status, 403);
  assert.equal((await api('/api/plataforma/empresas', { token: adm1.token })).status, 403);
  assert.equal((await api('/api/plataforma/empresas', { token: plat.token })).status, 200);
  assert.equal((await api('/api/status')).status, 200);
  assert.equal((await api('/api/health')).status, 200);
});
