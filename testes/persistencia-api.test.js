'use strict';
/**
 * Integração da persistência confirmada em modo arquivo local:
 * escrita confirmada sobrevive a restart, arquivamento não ressuscita,
 * falha de gravação responde 503 (sem sucesso falso) e a fila retenta
 * até gravar, idempotência continua valendo.
 * Executar: node --test testes/persistencia-api.test.js
 */
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-persistencia-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas do seed local, não são credenciais reais.
const MATRICULA = 'SV-2026-0001';
const SENHA = '123';

let child = null;
let base = '';
let porta = 0;
let logs = '';
let token = '';

const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function portaFree() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}

async function subir(dataFile) {
  logs = '';
  child = spawn(process.execPath, ['server-supabase.js'], {
    cwd: RAIZ,
    env: { ...process.env, PORT: String(porta), DATA_FILE: dataFile, BACKUP_ENABLED: 'false', SUPABASE_URL: '', SUPABASE_KEY: '' },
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
  if (atual.exitCode !== null || atual.signalCode) return; // ja saiu
  atual.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => { try { atual.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 4000);
    atual.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}

async function api(caminho, { method = 'GET', body, headers = {} } = {}) {
  const cabecalhos = { ...headers };
  if (token) cabecalhos.Authorization = 'Bearer ' + token;
  if (body !== undefined) cabecalhos['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, { method, headers: cabecalhos, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}

async function entrar() {
  const r = await api('/api/login', { method: 'POST', body: { nome_empresa: '1' /* código da Assados (empresa 1 do seed) */, matricula: MATRICULA, senha: SENHA } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  token = r.json.token;
  assert.ok(token);
}

before(async () => { porta = await portaFree(); });
// Falha num teste nao pode deixar servidor vivo: o proximo subiria na
// mesma porta, responderia pelo servidor velho (200 falso) e o processo
// do teste travava no cleanup.
afterEach(async () => { await parar(); token = ''; });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('escrita confirmada sobrevive a restart e arquivamento não ressuscita', async () => {
  await subir(DATA_FILE);
  await entrar();
  const criado = await api('/api/produtos/salvar', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'teste-persistencia-1' },
    body: { nome: 'Produto Persistência', sku: 'TST-PERSIST-1', preco_venda: 10 }
  });
  assert.equal(criado.status, 200, JSON.stringify(criado.json));
  assert.equal(criado.json.sucesso, true);
  const id = criado.json.id;
  // Repetição com a mesma chave: mesmo registro, sem duplicar.
  const repetido = await api('/api/produtos/salvar', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'teste-persistencia-1' },
    body: { nome: 'Produto Persistência', sku: 'TST-PERSIST-1', preco_venda: 10 }
  });
  assert.equal(repetido.json.id, id);
  const arquivado = await api('/api/registros/arquivar', { method: 'POST', body: { colecao: 'produtos', id } });
  assert.equal(arquivado.json.sucesso, true);
  await parar();

  await subir(DATA_FILE);
  await entrar();
  // Arquivado some da lista padrao (excluir produto, 21/12); com
  // incluir_arquivados=1 ele continua la apos o restart, sem duplicar.
  const listaPadrao = await api('/api/produtos');
  assert.equal((listaPadrao.json.produtos || []).filter(p => String(p.id) === String(id)).length, 0,
    'arquivado fora da lista padrao apos restart');
  const lista = await api('/api/produtos?incluir_arquivados=1');
  const achados = (lista.json.produtos || []).filter(p => String(p.id) === String(id));
  assert.equal(achados.length, 1, 'produto confirmado continua lá após restart, sem duplicar');
  assert.equal(achados[0].status, 'ARQUIVADO', 'arquivamento não ressuscitou como ativo');
  const status = await api('/api/status');
  assert.equal(status.json.persistencia.tipo, 'arquivo_local');
  assert.equal(status.json.persistencia.falha, null);
  await parar();
});

test('falha de gravação responde 503 e a fila retenta até persistir', async () => {
  const dirFaltando = path.join(DIR, 'ainda-nao-existe');
  const arquivo = path.join(dirFaltando, 'data.json');
  await subir(arquivo); // DATA_FILE em diretório inexistente: gravar falha
  await entrar();
  const tentativa = await api('/api/produtos/salvar', {
    method: 'POST',
    body: { nome: 'Produto Sem Gravar', sku: 'TST-PERSIST-2', preco_venda: 5 }
  });
  assert.equal(tentativa.status, 503, 'sem sucesso falso: ' + JSON.stringify(tentativa.json));
  assert.equal(tentativa.json.persistencia_pendente, true);
  // Corrige a causa; a fila retenta sozinha (5s) e grava.
  fs.mkdirSync(dirFaltando, { recursive: true });
  const limite = Date.now() + 15000;
  while (!fs.existsSync(arquivo) && Date.now() < limite) await dormir(300);
  assert.ok(fs.existsSync(arquivo), 'retry gravou o arquivo após a causa ser corrigida');
  const status = await api('/api/status');
  assert.equal(status.json.persistencia.falha, null);
  await parar();

  await subir(arquivo);
  await entrar();
  const lista = await api('/api/produtos');
  assert.ok((lista.json.produtos || []).some(p => p.sku === 'TST-PERSIST-2'),
    'escrita que a fila confirmou sobreviveu ao restart');
  await parar();
});
