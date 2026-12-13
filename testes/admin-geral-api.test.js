'use strict';
/**
 * Administrador Geral de ponta a ponta (só dados fictícios locais):
 * sem login 401; usuário comum e ADM de empresa comum 403 (e sem a
 * flag admin_geral no login/sessão, ou seja, sem menu); ADM total da
 * empresa 1 e allowlist da plataforma 200 com TODAS as empresas
 * (metadados apenas — nenhum dado interno de outra empresa vaza),
 * visitas agregadas e saúde; ponte EDRAS nunca -> autorizada ->
 * revogada refletida; empresa sem sessão registrada = última
 * atividade null ("sem registro", nada inventado).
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
async function login(matricula, senha) {
  const r = await api('/api/login', { method: 'POST', body: { matricula, senha } });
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

test('admin geral: permissoes por papel, metadados de todas, ponte e saude', async () => {
  await subir();

  // Sem login: 401.
  assert.equal((await api('/api/plataforma/admin-geral')).status, 401);

  // Vazio/sem empresas extras: só a empresa 1, sem inventar atividade.
  const adm1 = await login('adm', '123');
  assert.equal(adm1.admin_geral, true);
  assert.equal(adm1.usuario.admin_geral, true);
  const inicial = await api('/api/plataforma/admin-geral', { token: adm1.token });
  assert.equal(inicial.status, 200, JSON.stringify(inicial.json));
  assert.equal(inicial.json.totais.empresas, 1);
  assert.equal(inicial.json.empresas[0].empresa_id, 1);
  assert.equal(inicial.json.empresas[0].loja_url, '/loja');
  assert.equal(inicial.json.empresas[0].ponte_edras.situacao, 'nunca');
  assert.ok(inicial.json.empresas[0].ultima_atividade_em, 'sessão do ADM 1 registrada');
  assert.equal(inicial.json.saude.banco.conectado, true);
  assert.equal(inicial.json.saude.fila_persistencia.tipo, 'arquivo_local');
  assert.equal(typeof inicial.json.visitas.hoje, 'number');

  // Empresas fictícias: ADM comum (empresa 2) e plataforma (allowlist).
  const idFicticia = await criarEmpresa('Empresa Ficticia Geral', 'TST-GERAL-ADM2', 'essencial');
  const idPlataforma = await criarEmpresa('Empresa Plataforma Geral', 'TST-PLAT-GERAL', 'completo');
  const adm2 = await login('TST-GERAL-ADM2', SENHA);
  assert.equal(adm2.admin_geral, false);
  assert.equal(adm2.usuario.admin_geral, false);
  assert.equal((await api('/api/plataforma/admin-geral', { token: adm2.token })).status, 403);
  const sessao2 = await api('/api/session', { token: adm2.token });
  assert.equal(sessao2.json.usuario.admin_geral, false);

  // Usuário comum da empresa fictícia: 403 e sem flag.
  const unidades = await api('/api/unidades', { token: adm2.token });
  const unidade = (unidades.json.unidades || unidades.json || [])[0];
  const criarComum = await api('/api/funcionarios/salvar', {
    method: 'POST', token: adm2.token,
    body: { matricula: 'TST-GERAL-COMUM', nome: 'Comum Geral', cargo: 'Atendente', role: 'atendente', nivel_permissao: 3, unidade_id: unidade.id, unidade_tipo: 'matriz', senha: SENHA, status: 'ATIVO' }
  });
  assert.equal(criarComum.json.sucesso, true, JSON.stringify(criarComum.json));
  const comum = await login('TST-GERAL-COMUM', SENHA);
  assert.equal(comum.admin_geral, false);
  assert.equal((await api('/api/plataforma/admin-geral', { token: comum.token })).status, 403);

  // Allowlist da plataforma (ADM de outra empresa): 200, vê todas.
  const plat = await login('TST-PLAT-GERAL', SENHA);
  assert.equal(plat.admin_geral, true);
  assert.equal(plat.plataforma_admin, true);
  const painel = await api('/api/plataforma/admin-geral', { token: plat.token });
  assert.equal(painel.status, 200, JSON.stringify(painel.json));
  assert.equal(painel.json.totais.empresas, 3);
  const ficticia = painel.json.empresas.find((e) => e.empresa_id === idFicticia);
  assert.ok(ficticia, 'empresa fictícia listada');
  assert.equal(ficticia.codigo, idFicticia);
  assert.equal(ficticia.assinatura.plano, 'essencial');
  assert.equal(ficticia.assinatura.situacao, 'trial');
  assert.ok(ficticia.assinatura.trial_ate, 'trial registrado');
  assert.equal(ficticia.usuarios.ativos, 2); // ADM + comum
  assert.equal(ficticia.unidades.total, 1);
  assert.equal(ficticia.unidades.filiais, 0);
  assert.ok(ficticia.loja_url.startsWith('/loja/') && ficticia.loja_url.endsWith('-' + idFicticia), ficticia.loja_url);
  assert.ok(ficticia.ultima_atividade_em, 'logins da fictícia registrados');
  assert.equal(ficticia.ponte_edras.situacao, 'nunca');
  const platEmpresa = painel.json.empresas.find((e) => e.empresa_id === idPlataforma);
  assert.equal(platEmpresa.assinatura.plano, 'completo');

  // Só metadados: nenhum dado interno/identificado vaza no payload.
  const bruto = JSON.stringify(painel.json);
  for (const proibido of ['senha', 'TST-GERAL-COMUM', 'Comum Geral', 'vendas', 'clientes', 'contas']) {
    assert.ok(!bruto.includes(proibido), 'não vaza: ' + proibido);
  }

  // Ponte EDRAS da fictícia: autorizar e revogar refletem com quem/quando.
  const autorizar = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: adm2.token, body: { autorizar: true } });
  assert.equal(autorizar.status, 200, JSON.stringify(autorizar.json));
  let painel2 = await api('/api/plataforma/admin-geral', { token: adm1.token });
  let ficticia2 = painel2.json.empresas.find((e) => e.empresa_id === idFicticia);
  assert.equal(ficticia2.ponte_edras.situacao, 'autorizada');
  assert.ok(ficticia2.ponte_edras.autorizado_em);
  assert.equal(ficticia2.ponte_edras.autorizado_por.matricula, 'TST-GERAL-ADM2');
  assert.equal(painel2.json.totais.ponte_autorizadas, 1);

  const revogar = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: adm2.token, body: { autorizar: false } });
  assert.equal(revogar.status, 200, JSON.stringify(revogar.json));
  painel2 = await api('/api/plataforma/admin-geral', { token: adm1.token });
  ficticia2 = painel2.json.empresas.find((e) => e.empresa_id === idFicticia);
  assert.equal(ficticia2.ponte_edras.situacao, 'revogada');
  assert.equal(ficticia2.ponte_edras.ultima_mudanca.acao, 'revogou');
  assert.equal(painel2.json.totais.ponte_revogadas, 1);

  // Telas existentes intactas: visitas e empresas/assinaturas seguem
  // com as regras de antes (ADM 1 vê visitas; só allowlist vê empresas).
  assert.equal((await api('/api/plataforma/visitas', { token: adm1.token })).status, 200);
  assert.equal((await api('/api/plataforma/visitas', { token: adm2.token })).status, 403);
  assert.equal((await api('/api/plataforma/empresas', { token: adm1.token })).status, 403);
  assert.equal((await api('/api/plataforma/empresas', { token: plat.token })).status, 200);
  assert.equal((await api('/api/status')).status, 200);
  assert.equal((await api('/api/health')).status, 200);
});
