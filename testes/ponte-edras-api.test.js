'use strict';
/**
 * Ponte EDRAS 360° de ponta a ponta, só com empresas fictícias locais:
 * sem PONTE_EDRAS_SECRET -> 503; com segredo: errado/ausente -> 401,
 * sem opt-in -> 403, ADM autoriza -> 200 com o resumo do contrato,
 * revoga -> 403 na hora; funcionário comum não autoriza; ADM de uma
 * empresa não mexe na outra; auditoria das leituras visível ao ADM;
 * autorização sobrevive a restart (configuracoes_sistema/arquivo).
 * Executar: node --test testes/ponte-edras-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-ponte-edras-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais/segredo sintéticos locais, não são valores reais.
const SENHA = 'teste-ponte-123';
const SEGREDO = 'segredo-ponte-teste-local';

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

async function subir(extras) {
  logs = '';
  const env = {
    ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false',
    SUPABASE_URL: '', SUPABASE_KEY: '',
    ...(extras || {})
  };
  if (!extras || !('PONTE_EDRAS_SECRET' in extras)) delete env.PONTE_EDRAS_SECRET;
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

async function api(caminho, { method = 'GET', body, token, segredo } = {}) {
  const h = {};
  if (token) h.Authorization = 'Bearer ' + token;
  if (segredo !== undefined) h['X-Ponte-Secret'] = segredo;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}

async function login(matricula) {
  const r = await api('/api/login', { method: 'POST', body: { matricula, senha: SENHA } });
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  return r.json;
}

async function criarEmpresa(nome, matricula) {
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA, plano: 'completo' }
  });
  assert.equal(cadastro.status, 201, 'cadastro ' + nome + ': ' + JSON.stringify(cadastro.json));
  const sessao = await login(matricula);
  return { empresaId: cadastro.json.empresa.id, token: sessao.token };
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('ponte EDRAS: 503 sem segredo, 401/403/200 com segredo, revogar e isolamento', async () => {
  // ===== Sem PONTE_EDRAS_SECRET: ponte desligada (503), opt-in já funciona =====
  await subir({});
  const a = await criarEmpresa('Empresa Ponte A', 'TST-PONTE-ADM-A');
  const b = await criarEmpresa('Empresa Ponte B', 'TST-PONTE-ADM-B');

  let r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`, { segredo: 'qualquer' });
  assert.equal(r.status, 503);
  assert.equal(r.json.erro, 'Ponte EDRAS não configurada');

  r = await api('/api/ponte-edras/autorizacao', { token: a.token });
  assert.equal(r.status, 200);
  assert.equal(r.json.autorizacao.autorizado, false);
  assert.equal(r.json.autorizacao.ponte_configurada, false);

  // Dado real da empresa A: 1 cliente ativo (entra no resumo depois).
  const cliente = await api('/api/clientes/salvar', {
    method: 'POST', token: a.token, body: { nome: 'Cliente Ponte Teste' }
  });
  assert.equal(cliente.json.sucesso, true, JSON.stringify(cliente.json));

  // Funcionário comum não autoriza nem lê o cartão.
  const unidadesA = await api('/api/unidades', { token: a.token });
  const unidadeA = (unidadesA.json.unidades || unidadesA.json || [])[0];
  const criarComum = await api('/api/funcionarios/salvar', {
    method: 'POST', token: a.token,
    body: { matricula: 'TST-PONTE-COMUM-A', nome: 'Comum A', cargo: 'Atendente', role: 'atendente', nivel_permissao: 3, unidade_id: unidadeA.id, unidade_tipo: 'matriz', senha: SENHA, status: 'ATIVO' }
  });
  assert.equal(criarComum.json.sucesso, true, JSON.stringify(criarComum.json));
  const comum = await login('TST-PONTE-COMUM-A');
  assert.equal((await api('/api/ponte-edras/autorizacao', { token: comum.token })).status, 403);
  assert.equal((await api('/api/ponte-edras/autorizacao', { method: 'POST', token: comum.token, body: { autorizar: true } })).status, 403);
  // Sem sessão também não.
  assert.equal((await api('/api/ponte-edras/autorizacao')).status, 401);
  // Corpo inválido do ADM = 400 claro.
  assert.equal((await api('/api/ponte-edras/autorizacao', { method: 'POST', token: a.token, body: { autorizar: 'sim' } })).status, 400);

  await parar();

  // ===== Com segredo: 401 sem/errado, 403 sem opt-in, 200 autorizado =====
  await subir({ PONTE_EDRAS_SECRET: SEGREDO });
  const sessaoA = await login('TST-PONTE-ADM-A');
  a.token = sessaoA.token;
  const sessaoB = await login('TST-PONTE-ADM-B');
  b.token = sessaoB.token;

  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`);
  assert.equal(r.status, 401, 'sem header');
  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`, { segredo: 'errado' });
  assert.equal(r.status, 401, 'segredo errado');
  r = await api('/api/ponte-edras/diagnostico', { segredo: SEGREDO });
  assert.equal(r.status, 400, 'sem empresa_id');
  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`, { segredo: SEGREDO });
  assert.equal(r.status, 403, 'sem opt-in');
  assert.equal(r.json.erro, 'Empresa não autorizou o EDRAS 360°');
  // Empresa inexistente: mesmo 403 (não confirma existência).
  r = await api('/api/ponte-edras/diagnostico?empresa_id=999999', { segredo: SEGREDO });
  assert.equal(r.status, 403);

  // ADM de A autoriza (empresa vem da sessão; corpo com empresa_id de
  // B é ignorado — B continua sem opt-in).
  r = await api('/api/ponte-edras/autorizacao', {
    method: 'POST', token: a.token, body: { autorizar: true, empresa_id: b.empresaId }
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.autorizacao.autorizado, true);
  assert.equal(r.json.autorizacao.autorizado_por.matricula, 'TST-PONTE-ADM-A');
  assert.ok(r.json.autorizacao.autorizado_em);
  assert.equal(r.json.autorizacao.historico.length, 1);
  assert.equal(r.json.autorizacao.ponte_configurada, true);

  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${b.empresaId}`, { segredo: SEGREDO });
  assert.equal(r.status, 403, 'B não foi autorizada pelo ADM de A');

  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`, { segredo: SEGREDO });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.empresa.id, a.empresaId);
  assert.ok(r.json.autorizado_em);
  assert.ok(r.json.gerado_em);
  assert.ok(r.json.periodo.inicio && r.json.periodo.fim);
  assert.deepEqual(Object.keys(r.json.faturamento).sort(), ['mes_anterior', 'mes_atual', 'total_90d']);
  assert.deepEqual(Object.keys(r.json.resultado).sort(), ['despesas_90d', 'margem_pct', 'receitas_90d', 'resultado_90d']);
  assert.deepEqual(Object.keys(r.json.contas).sort(), ['a_pagar_aberto', 'a_receber_aberto', 'vencidas_qtd', 'vencidas_valor']);
  assert.deepEqual(Object.keys(r.json.estoque).sort(), ['abaixo_minimo_qtd', 'itens', 'valor_estoque']);
  assert.deepEqual(Object.keys(r.json.vendas).sort(), ['qtd_90d', 'ticket_medio']);
  assert.equal(r.json.clientes.ativos_qtd, 1, 'cliente criado na empresa A');
  // Nada de dado pessoal/senha no resumo.
  assert.ok(!JSON.stringify(r.json).includes('Cliente Ponte Teste'));

  // Autorizar de novo é idempotente (não duplica histórico).
  r = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: a.token, body: { autorizar: true } });
  assert.equal(r.json.ja_estava, true);
  assert.equal(r.json.autorizacao.historico.length, 1);

  // Auditoria visível ao ADM: recusada (403) + lida (ok), mais recente primeiro.
  r = await api('/api/ponte-edras/autorizacao', { token: a.token });
  const resultados = r.json.autorizacao.leituras.map(l => l.resultado);
  assert.ok(resultados.includes('ok') && resultados.includes('sem_autorizacao'), JSON.stringify(resultados));

  // ===== Restart: autorização sobrevive =====
  await parar();
  await subir({ PONTE_EDRAS_SECRET: SEGREDO });
  a.token = (await login('TST-PONTE-ADM-A')).token;
  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`, { segredo: SEGREDO });
  assert.equal(r.status, 200, 'autorização sobreviveu ao restart');

  // ===== Revogar: volta a recusar na hora =====
  r = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: a.token, body: { autorizar: false } });
  assert.equal(r.status, 200);
  assert.equal(r.json.autorizacao.autorizado, false);
  assert.equal(r.json.autorizacao.historico.length, 2);
  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`, { segredo: SEGREDO });
  assert.equal(r.status, 403, 'revogado recusa na hora');

  // Empresa 1 sem opt-in: recusada como qualquer outra (nada muda p/ Assados).
  r = await api('/api/ponte-edras/diagnostico?empresa_id=1', { segredo: SEGREDO });
  assert.equal(r.status, 403);
});
