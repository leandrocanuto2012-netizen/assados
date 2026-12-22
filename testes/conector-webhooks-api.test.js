'use strict';
/**
 * Webhooks do conector de ponta a ponta, só local: receptor HTTP
 * controlado em 127.0.0.1 (liberado só pela env de teste
 * CONECTOR_WEBHOOK_PERMITIR_LOCAL=1), HMAC conferido no receptor,
 * retry após 500, redirect não seguido, SSRF recusado no cadastro
 * (http/localhost/IP privado/metadata), evento real da ponte,
 * revogar cancela fila e funcionário só com pode_webhooks.
 * Executar: node --test testes/conector-webhooks-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const conector = require('../conector-ia');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-webhooks-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-webhook-123';

let child = null;
let base = '';
let porta = 0;
let logs = '';
let receptor = null;
let portaReceptor = 0;
let recebidos = [];
let modoReceptor = 'ok'; // ok | falha2 | redirect
let falhasRestantes = 0;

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
  const env = {
    ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false',
    SUPABASE_URL: '', SUPABASE_KEY: '',
    CONECTOR_WEBHOOK_CHAVE: 'material-sintetico-webhook-teste-123',
    CONECTOR_WEBHOOK_PERMITIR_LOCAL: '1',
    CONECTOR_WEBHOOK_RETRY_MS: '150'
  };
  child = spawn(process.execPath, ['server-supabase.js'], {
    cwd: RAIZ, env, stdio: ['ignore', 'pipe', 'pipe']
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
  const resposta = await fetch(base + caminho, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}

async function esperarEntrega(token, webhookId, status, timeoutMs = 15000) {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    const r = await api('/api/conector-ia', { token });
    const entrega = (r.json.conector.entregas || []).find(e => e.webhook_id === webhookId && e.status === status);
    if (entrega) return { entrega, conector: r.json.conector };
    await dormir(200);
  }
  throw new Error('Entrega ' + status + ' não apareceu para o webhook ' + webhookId);
}

before(async () => {
  porta = await portaFree();
  receptor = http.createServer((req, res) => {
    let corpo = '';
    req.on('data', (t) => { corpo += t; });
    req.on('end', () => {
      recebidos.push({ headers: req.headers, corpo });
      if (modoReceptor === 'redirect') {
        res.writeHead(302, { Location: 'http://127.0.0.1:9/interno' });
        return res.end();
      }
      if (falhasRestantes > 0) { falhasRestantes -= 1; res.writeHead(500); return res.end('falha'); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise((resolve) => receptor.listen(0, '127.0.0.1', resolve));
  portaReceptor = receptor.address().port;
});
after(async () => {
  await parar();
  if (receptor) await new Promise((resolve) => receptor.close(resolve));
  fs.rmSync(DIR, { recursive: true, force: true });
});

test('webhooks: SSRF, HMAC, retry, redirect, evento real, revogar, funcionário', async () => {
  await subir();
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: 'Empresa Webhook', nome_adm: 'Adm Webhook', email: 'tst-wh-adm@exemplo.com', matricula: 'TST-WH-ADM', senha: SENHA, plano: 'completo' }
  });
  assert.equal(cadastro.status, 201, JSON.stringify(cadastro.json));
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cadastro.json.empresa.id), matricula: 'TST-WH-ADM', senha: SENHA } });
  const adm = login.json.token;
  // Fora de 07:00-19:00 funcionário só entra com código de liberação
  // (regra certa); desliga o horário nesta empresa de teste, como
  // agente/comprovantes/recrutamento fazem, sem mudar a regra.
  const horario = await api('/api/ti/horario-acesso', { method: 'POST', token: adm, body: { ativo: false, inicio: '07:00', fim: '19:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  assert.equal(horario.json.sucesso, true, JSON.stringify(horario.json));

  // SSRF recusado já no cadastro (sem disparar para destino interno).
  for (const url of ['http://hooks.exemplo.com/x', 'https://localhost/x',
    'https://127.0.0.1/x', 'https://10.0.0.1/x', 'https://192.168.0.1/x',
    'https://169.254.169.254/latest/meta-data', 'https://metadata.google.internal/x']) {
    const r = await api('/api/conector-ia/webhooks', {
      method: 'POST', token: adm, body: { nome: 'SSRF', url, eventos: ['teste'] }
    });
    assert.equal(r.status, 400, url + ' -> ' + JSON.stringify(r.json));
  }

  // Cadastra no receptor local controlado; segredo uma vez, lista mascarada.
  const criado = await api('/api/conector-ia/webhooks', {
    method: 'POST', token: adm,
    body: { nome: 'Receptor teste', url: `http://127.0.0.1:${portaReceptor}/hook?token=nao-mostrar`, eventos: ['teste', 'ponte_edras_autorizada', 'ponte_edras_revogada'] }
  });
  assert.equal(criado.status, 201, JSON.stringify(criado.json));
  assert.match(criado.json.segredo, /^whsec_/);
  const webhookId = criado.json.registro.id;
  assert.ok(!criado.json.registro.url_mascarada.includes('nao-mostrar'), 'URL mascarada na lista');
  let r = await api('/api/conector-ia', { token: adm });
  assert.ok(!JSON.stringify(r.json).includes(criado.json.segredo), 'segredo não volta na lista');
  assert.equal(r.json.conector.webhooks.length, 1);

  // Teste entrega com HMAC válido conferido no receptor.
  recebidos = [];
  r = await api(`/api/conector-ia/webhooks/${webhookId}/teste`, { method: 'POST', token: adm, body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await esperarEntrega(adm, webhookId, 'entregue');
  assert.equal(recebidos.length, 1);
  const recebido = recebidos[0];
  assert.equal(recebido.headers['x-lca-event'], 'teste');
  assert.ok(conector.verificarAssinaturaWebhook(
    criado.json.segredo, recebido.headers['x-lca-signature'], recebido.corpo,
    Math.floor(Date.now() / 1000)), 'HMAC confere');
  assert.ok(!conector.verificarAssinaturaWebhook(
    criado.json.segredo, recebido.headers['x-lca-signature'], recebido.corpo + 'x',
    Math.floor(Date.now() / 1000)), 'adulterado falha');
  const payload = JSON.parse(recebido.corpo);
  assert.equal(payload.evento, 'teste');
  assert.equal(payload.empresa_id, cadastro.json.empresa.id);

  // Retry: receptor falha 2x com 500, depois aceita -> entregue.
  modoReceptor = 'ok';
  falhasRestantes = 2;
  recebidos = [];
  await api(`/api/conector-ia/webhooks/${webhookId}/teste`, { method: 'POST', token: adm, body: {} });
  const limite = Date.now() + 15000;
  let entregaRetry = null;
  while (Date.now() < limite) {
    const lista = await api('/api/conector-ia', { token: adm });
    entregaRetry = lista.json.conector.entregas.find(e => e.webhook_id === webhookId && e.tentativas >= 3);
    if (entregaRetry && entregaRetry.status === 'entregue') break;
    await dormir(200);
  }
  assert.ok(entregaRetry && entregaRetry.status === 'entregue' && entregaRetry.tentativas === 3,
    'retry entregou na 3ª tentativa: ' + JSON.stringify(entregaRetry));
  assert.equal(recebidos.length, 3);

  // Redirect para destino interno NÃO é seguido: falha registrada.
  modoReceptor = 'redirect';
  recebidos = [];
  await api(`/api/conector-ia/webhooks/${webhookId}/teste`, { method: 'POST', token: adm, body: {} });
  const limite2 = Date.now() + 15000;
  let entregaRedirect = null;
  while (Date.now() < limite2) {
    const lista = await api('/api/conector-ia', { token: adm });
    entregaRedirect = lista.json.conector.entregas.find(e => e.webhook_id === webhookId
      && e.ultimo_status_http === 302);
    if (entregaRedirect) break;
    await dormir(200);
  }
  assert.ok(entregaRedirect, 'redirect registrado como falha, sem seguir');
  assert.match(entregaRedirect.ultimo_erro, /redirect não é seguido/);
  modoReceptor = 'ok';

  // Evento real: autorizar a ponte EDRAS dispara o webhook.
  recebidos = [];
  r = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: adm, body: { autorizar: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const limite3 = Date.now() + 15000;
  while (Date.now() < limite3 && !recebidos.some(x => x.headers['x-lca-event'] === 'ponte_edras_autorizada')) {
    await dormir(200);
  }
  assert.ok(recebidos.some(x => x.headers['x-lca-event'] === 'ponte_edras_autorizada'),
    'evento real da ponte entregue');

  // Funcionário sem pode_webhooks não cadastra; liberado cadastra o dele.
  const unidades = await api('/api/unidades', { token: adm });
  const unidade = (unidades.json.unidades || unidades.json || [])[0];
  const criarFunc = await api('/api/funcionarios/salvar', {
    method: 'POST', token: adm,
    body: { matricula: 'TST-WH-FUNC', nome: 'Func Webhook', cargo: 'Atendente', role: 'atendente', nivel_permissao: 3, unidade_id: unidade.id, unidade_tipo: 'matriz', senha: SENHA, status: 'ATIVO' }
  });
  assert.equal(criarFunc.json.sucesso, true, JSON.stringify(criarFunc.json));
  const loginFunc = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cadastro.json.empresa.id), matricula: 'TST-WH-FUNC', senha: SENHA } });
  const func = loginFunc.json.token;
  assert.equal((await api('/api/conector-ia/webhooks', {
    method: 'POST', token: func,
    body: { nome: 'Sem liberação', url: `http://127.0.0.1:${portaReceptor}/hook`, eventos: ['teste'] }
  })).status, 403, 'sem liberação não gerencia webhook');
  r = await api('/api/conector-ia', { token: adm });
  const fInfo = r.json.conector.funcionarios.find(f => f.matricula === 'TST-WH-FUNC');
  r = await api('/api/conector-ia/liberacoes', {
    method: 'POST', token: adm,
    body: { funcionario_id: fInfo.id, pode_usar: true, pode_webhooks: true, escopos: ['vendas'] }
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const criadoFunc = await api('/api/conector-ia/webhooks', {
    method: 'POST', token: func,
    body: { nome: 'Webhook do funcionário', url: `http://127.0.0.1:${portaReceptor}/hook`, eventos: ['teste'] }
  });
  assert.equal(criadoFunc.status, 201, JSON.stringify(criadoFunc.json));
  assert.equal(criadoFunc.json.registro.dono.matricula, 'TST-WH-FUNC');

  // Revogar a liberação revoga o webhook dele e cancela a fila.
  await api(`/api/conector-ia/webhooks/${criadoFunc.json.registro.id}/teste`, { method: 'POST', token: func, body: {} });
  r = await api(`/api/conector-ia/liberacoes/${fInfo.id}/revogar`, { method: 'POST', token: adm, body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.webhooks_revogados, 1);
  assert.equal((await api('/api/conector-ia/webhooks', {
    method: 'POST', token: func,
    body: { nome: 'Depois', url: `http://127.0.0.1:${portaReceptor}/hook`, eventos: ['teste'] }
  })).status, 403, 'cortado na hora');

  // Revogar o webhook principal: teste recusado e nada mais entrega.
  r = await api(`/api/conector-ia/webhooks/${webhookId}/revogar`, { method: 'POST', token: adm, body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await api(`/api/conector-ia/webhooks/${webhookId}/teste`, { method: 'POST', token: adm, body: {} })).status, 400);
  recebidos = [];
  await api('/api/ponte-edras/autorizacao', { method: 'POST', token: adm, body: { autorizar: false } });
  await dormir(1200);
  assert.equal(recebidos.length, 0, 'revogado não recebe evento');

  // Auditoria completa, sem segredo.
  r = await api('/api/conector-ia', { token: adm });
  const resultados = r.json.conector.auditoria.map(a => a.resultado);
  for (const esperado of ['criou_webhook', 'webhook_entregue', 'revogou_webhook', 'liberou_funcionario', 'revogou_funcionario']) {
    assert.ok(resultados.includes(esperado), 'auditoria tem ' + esperado + ': ' + resultados.join(','));
  }
  assert.ok(!JSON.stringify(r.json).includes(criado.json.segredo));
  assert.ok(r.json.conector.webhooks.every(w => w.revogada), 'todos revogados ao final');
});
