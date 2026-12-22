'use strict';
/**
 * WhatsApp por empresa (item 3 do roteiro): configuração por empresa com
 * segredo mascarado, webhook roteando pelo destino, destino desconhecido
 * recusado sem cair na empresa 1, isolamento de conversas e legado intacto.
 * Executar: node --test testes/whatsapp-empresa-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-whatsapp-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const SENHA = 'teste-whatsapp-123';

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
    env: { ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false', SUPABASE_URL: '', SUPABASE_KEY: '', WHATSAPP_WEBHOOK_TOKEN: '', ATENDIMENTO_WEBHOOK_TOKEN: '', BOT_TOKEN: '' },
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

async function api(caminho, { method = 'GET', body, token, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}

async function criarEmpresa(nome, matricula) {
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA }
  });
  assert.equal(cadastro.json.sucesso, true, 'cadastro ' + nome + ': ' + JSON.stringify(cadastro.json));
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: nome, matricula, senha: SENHA } });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  const token = login.json.token || login.json.sessao_token;
  assert.ok(token, 'token de ' + nome);
  return token;
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('whatsapp por empresa: config mascarada, roteamento e isolamento', async () => {
  await subir();
  const tokenA = await criarEmpresa('Empresa Whats A', 'TST-WA-ADM-A');
  const tokenB = await criarEmpresa('Empresa Whats B', 'TST-WA-ADM-B');

  // Sem configuração: estado honesto, nada quebra.
  const semCfg = await api('/api/bot/whatsapp', { token: tokenA });
  assert.equal(semCfg.json.whatsapp.configurado, false);
  assert.equal(semCfg.json.whatsapp.estado, 'nao_configurado');
  const statusSem = await api('/api/bot/status', { token: tokenA });
  assert.equal(statusSem.json.configurado, false);
  assert.ok(statusSem.json.falta.length >= 1);

  // Webhook para destino desconhecido: recusado, não cai na empresa 1.
  const desconhecido = await api('/api/bot/webhook', {
    method: 'POST',
    body: { instancia: 'instancia-fantasma', numero_destino: '5541999990000', from: '5541988887777', message: 'oi, quero um pedido' }
  });
  assert.equal(desconhecido.status, 404, JSON.stringify(desconhecido.json));
  assert.equal(desconhecido.json.codigo, 'whatsapp_nao_configurado');

  // Empresa A configura o WhatsApp dela (número/instância fictícios).
  const salvarA = await api('/api/bot/whatsapp', {
    method: 'POST', token: tokenA,
    body: { numero: '41911112222', instancia: 'empresa-a', provedor: 'evolution', token_provedor: 'segredo-provedor-a', webhook_token: 'segredo-webhook-a', ativo: true }
  });
  assert.equal(salvarA.json.sucesso, true, JSON.stringify(salvarA.json));
  assert.ok(salvarA.json.token_servico_gerado, 'token do serviço gerado uma vez');
  const tokenServicoA = salvarA.json.token_servico_gerado;

  // Leitura mascara todos os segredos.
  const leituraA = await api('/api/bot/whatsapp', { token: tokenA });
  const textoLeitura = JSON.stringify(leituraA.json);
  assert.ok(!textoLeitura.includes('segredo-provedor-a'), 'token do provedor não vaza');
  assert.ok(!textoLeitura.includes('segredo-webhook-a'), 'token do webhook não vaza');
  assert.ok(!textoLeitura.includes(tokenServicoA), 'token do serviço não vaza');
  assert.equal(leituraA.json.whatsapp.tem_token_provedor, true);
  assert.equal(leituraA.json.whatsapp.numero, '41911112222');

  // Empresa B não vê a config de A e não pode tomar o número/instância dela.
  const leituraB = await api('/api/bot/whatsapp', { token: tokenB });
  assert.equal(leituraB.json.whatsapp.configurado, false);
  assert.ok(!JSON.stringify(leituraB.json).includes('41911112222'));
  const instanciaB = await api('/api/bot/instancia', { token: tokenB });
  assert.equal(instanciaB.json.instancia.numero, '');
  const rouboNumero = await api('/api/bot/whatsapp', { method: 'POST', token: tokenB, body: { numero: '5541911112222', provedor: 'evolution' } });
  assert.equal(rouboNumero.status, 409, JSON.stringify(rouboNumero.json));
  const rouboInstancia = await api('/api/bot/whatsapp', { method: 'POST', token: tokenB, body: { numero: '41933334444', instancia: 'EMPRESA-A', provedor: 'evolution' } });
  assert.equal(rouboInstancia.status, 409, JSON.stringify(rouboInstancia.json));

  // Nome do bot de A (mensagens por empresa já existiam).
  await api('/api/bot/config', { method: 'POST', token: tokenA, body: { nome_bot: 'BotDaEmpresaA' } });

  // Webhook da instância de A sem token: 401. Com token: nasce em A.
  const semToken = await api('/api/bot/webhook', {
    method: 'POST',
    body: { instance: 'empresa-a', data: { key: { id: 'msg-a-1', remoteJid: '5541988887777@s.whatsapp.net' }, pushName: 'Cliente A', message: { conversation: 'oi' } } }
  });
  assert.equal(semToken.status, 401, JSON.stringify(semToken.json));
  const comToken = await api('/api/bot/webhook', {
    method: 'POST', headers: { 'x-webhook-token': 'segredo-webhook-a' },
    body: { instance: 'empresa-a', data: { key: { id: 'msg-a-1', remoteJid: '5541988887777@s.whatsapp.net' }, pushName: 'Cliente A', message: { conversation: 'oi' } } }
  });
  assert.equal(comToken.status, 200, JSON.stringify(comToken.json));
  assert.ok(comToken.json.empresa_id > 1);
  assert.match(comToken.json.resposta, /BotDaEmpresaA/);
  const empresaA = comToken.json.empresa_id;

  // Conversa aparece em A e não em B.
  const conversasA = await api('/api/atendimento/conversas', { token: tokenA });
  assert.ok(JSON.stringify(conversasA.json).includes('5541988887777'), 'conversa em A: ' + JSON.stringify(conversasA.json).slice(0, 400));
  const conversasB = await api('/api/atendimento/conversas', { token: tokenB });
  assert.ok(!JSON.stringify(conversasB.json).includes('5541988887777'), 'conversa não vaza para B');

  // Roteamento só pelo número de destino (formato legado).
  const porNumero = await api('/api/bot/webhook', {
    method: 'POST', headers: { 'x-webhook-token': 'segredo-webhook-a' },
    body: { numero_destino: '5541911112222', from: '5541977776666', message: 'qual o horario?' }
  });
  assert.equal(porNumero.json.empresa_id, empresaA, JSON.stringify(porNumero.json));

  // Responder: destino desconhecido recusa; token do serviço de A responde como A.
  const respDesconhecido = await api('/api/bot/responder', { method: 'POST', body: { mensagem: 'oi', numero_destino: '5541999990000' } });
  assert.equal(respDesconhecido.status, 404);
  const respA = await api('/api/bot/responder', { method: 'POST', headers: { 'x-bot-token': tokenServicoA }, body: { mensagem: 'oi' } });
  assert.equal(respA.json.empresa_id, empresaA);
  assert.match(respA.json.resposta, /BotDaEmpresaA/);
  const respTokenErrado = await api('/api/bot/responder', { method: 'POST', headers: { 'x-bot-token': 'token-que-nao-existe' }, body: { mensagem: 'oi' } });
  assert.equal(respTokenErrado.status, 401);

  // QR com token de A atualiza só A; token errado é 401.
  const qrErrado = await api('/api/bot/instancia/qr', { method: 'POST', headers: { 'x-bot-token': 'errado' }, body: { qr: 'qr-falso', status: 'AGUARDANDO_LEITURA' } });
  assert.equal(qrErrado.status, 401);
  const qrA = await api('/api/bot/instancia/qr', { method: 'POST', headers: { 'x-bot-token': tokenServicoA }, body: { qr: '', status: 'CONECTADO' } });
  assert.equal(qrA.json.empresa_id, empresaA);
  const statusA = await api('/api/bot/status', { token: tokenA });
  assert.equal(statusA.json.estado, 'conectado');
  const statusB = await api('/api/bot/status', { token: tokenB });
  assert.equal(statusB.json.estado, 'nao_configurado');

  // B configura o dela e o webhook dela nasce em B, sem tocar em A.
  const salvarB = await api('/api/bot/whatsapp', { method: 'POST', token: tokenB, body: { numero: '41933334444', instancia: 'empresa-b', provedor: 'zapi', ativo: true } });
  assert.equal(salvarB.json.sucesso, true, JSON.stringify(salvarB.json));
  const webhookB = await api('/api/bot/webhook', {
    method: 'POST',
    body: { instance: 'empresa-b', phone: '5541966665555', text: { message: 'oi, quero um orcamento' }, messageId: 'msg-b-1' }
  });
  assert.equal(webhookB.status, 200, JSON.stringify(webhookB.json));
  assert.notEqual(webhookB.json.empresa_id, empresaA);
  assert.ok(webhookB.json.empresa_id > 1);
  const conversasB2 = await api('/api/atendimento/conversas', { token: tokenB });
  assert.ok(JSON.stringify(conversasB2.json).includes('5541966665555'));
  const conversasA2 = await api('/api/atendimento/conversas', { token: tokenA });
  assert.ok(!JSON.stringify(conversasA2.json).includes('5541966665555'), 'conversa de B não vaza para A');

  // A inativa: webhook dela é recusado (403), não cai em outra.
  const inativarA = await api('/api/bot/whatsapp', { method: 'POST', token: tokenA, body: { ativo: false } });
  assert.equal(inativarA.json.sucesso, true, JSON.stringify(inativarA.json));
  const webhookInativo = await api('/api/bot/webhook', {
    method: 'POST', headers: { 'x-webhook-token': 'segredo-webhook-a' },
    body: { instance: 'empresa-a', data: { key: { id: 'msg-a-2', remoteJid: '5541988887777@s.whatsapp.net' }, message: { conversation: 'oi de novo' } } }
  });
  assert.equal(webhookInativo.status, 403, JSON.stringify(webhookInativo.json));

  // Limpar a configuração volta a "não configurado" e o destino some.
  const limparA = await api('/api/bot/whatsapp', { method: 'POST', token: tokenA, body: { limpar: true } });
  assert.equal(limparA.json.estado, 'nao_configurado', JSON.stringify(limparA.json));
  const webhookLimpo = await api('/api/bot/webhook', {
    method: 'POST', headers: { 'x-webhook-token': 'segredo-webhook-a' },
    body: { instance: 'empresa-a', data: { key: { id: 'msg-a-3', remoteJid: '5541988887777@s.whatsapp.net' }, message: { conversation: 'oi' } } }
  });
  assert.equal(webhookLimpo.status, 404, JSON.stringify(webhookLimpo.json));

  // Legado sem destino: continua empresa 1 (instância atual da Assados).
  const legado = await api('/api/bot/webhook', {
    method: 'POST',
    body: { from: '5541955554444', message: 'oi' }
  });
  assert.equal(legado.status, 200, JSON.stringify(legado.json));
  assert.equal(legado.json.empresa_id, 1);
});
