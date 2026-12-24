'use strict';
/**
 * Atalho EDRAS no menu (Leandro 23/12/2026): interruptor ao lado do
 * Desconectado/Conectado, so para o ADM da empresa, em todos os
 * segmentos; ligar abre o modal LGPD da ponte existente e so fica
 * verde com autorizacao confirmada pelo servidor; recusar nao grava;
 * desligar revoga na hora. Gerente/operacional barrados no servidor.
 * Executar: node --test testes/edras-atalho-menu-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-edras-atalho-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-atalho-123';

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
  const env = {
    ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false',
    SUPABASE_URL: '', SUPABASE_KEY: '', PONTE_EDRAS_SECRET: 'segredo-atalho-teste-local'
  };
  child = spawn(process.execPath, ['server-supabase.js'], { cwd: RAIZ, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  base = `http://127.0.0.1:${porta}`;
  const limite = Date.now() + 20000;
  while (Date.now() < limite) {
    if (child.exitCode !== null) throw new Error('Servidor encerrou:\n' + logs);
    try { const r = await fetch(base + '/api/status'); if (r.ok) return; } catch { /* subindo */ }
    await dormir(150);
  }
  throw new Error('Servidor nao subiu em 20s:\n' + logs);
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
async function login(matricula, empresa) {
  const r = await api('/api/login', { method: 'POST', body: { nome_empresa: empresa, matricula, senha: SENHA } });
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  return r.json;
}
async function criarEmpresa(nome, matricula, segmento) {
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA, plano: 'completo', segmento }
  });
  assert.equal(cadastro.status, 201, 'cadastro ' + nome + ': ' + JSON.stringify(cadastro.json));
  const sessao = await login(matricula, nome);
  const horario = await api('/api/ti/horario-acesso', { method: 'POST', token: sessao.token, body: { ativo: false, inicio: '07:00', fim: '19:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  assert.equal(horario.json.sucesso, true, JSON.stringify(horario.json));
  return { empresaId: cadastro.json.empresa.id, token: sessao.token };
}
async function criarUsuario(tokenAdm, empresa, matricula, role, nivel) {
  const unidades = await api('/api/unidades', { token: tokenAdm });
  const unidade = (unidades.json.unidades || unidades.json || [])[0];
  const criar = await api('/api/funcionarios/salvar', {
    method: 'POST', token: tokenAdm,
    body: { matricula, nome: matricula, cargo: role, role, nivel_permissao: nivel, unidade_id: unidade.id, unidade_tipo: 'matriz', senha: SENHA, status: 'ATIVO' }
  });
  assert.equal(criar.json.sucesso, true, JSON.stringify(criar.json));
  return login(matricula, empresa);
}

before(async () => { porta = await portaFree(); await subir(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('atalho no menu: interruptor, modal LGPD, estado do servidor, sem duplicar consentimento', () => {
  const html = fs.readFileSync(path.join(RAIZ, 'public', 'dashboard.html'), 'utf8');
  // Atalho no menu, nasce oculto, interruptor ao lado do estado.
  assert.match(html, /id="edrasAtalho" hidden/);
  assert.match(html, /id="edrasAtalhoEstado">Desconectado</);
  assert.match(html, /id="edrasAtalhoSwitch"[^>]*role="switch"[^>]*aria-checked="false"[^>]*onclick="alternarAtalhoEdras\(\)"/);
  // Fora de .menu-item: filtro de segmento/perfil nao esconde em
  // nenhum segmento; quem controla e podeAtalhoEdras (so ADM).
  assert.ok(!/class="menu-item[^"]*"[^>]*id="edrasAtalho"/.test(html), 'atalho nao e menu-item de segmento');
  assert.match(html, /function podeAtalhoEdras\(\)\{[\s\S]*?!currentUser\.master[\s\S]*?ehAdminAtual\(\)/);
  // Estado vem do servidor, sem cache/localStorage.
  assert.match(html, /async function carregarAtalhoEdras\(\)\{[\s\S]*?apiGET\('\/api\/ponte-edras\/autorizacao'\)/);
  assert.ok(!/edrasAtalho[\s\S]{0,400}localStorage/.test(html), 'estado nao vem de localStorage');
  // Ligar abre modal LGPD com finalidade, revogavel e aceite; recusar
  // (Agora nao/Esc/fora) resolve false e alterarPonteEdras nao grava.
  assert.match(html, /function modalConfirmarPonteEdras\(autorizar\)/);
  assert.match(html, /Ligar o EDRAS 360° — autorização LGPD \+ APIE/);
  assert.match(html, /finalidade de <b>diagnóstico<\/b>/);
  assert.match(html, /revogar a qualquer momento/);
  assert.match(html, /Aceitar, responder APIE e ligar/);
  // APIE junto da autorizacao: questionario no mesmo modal, 10
  // perguntas, validade 2 anos, sem completar = incompleto.
  assert.match(html, /APIE — Análise do Perfil do Investidor Empresário/);
  assert.match(html, /data-apie-pergunta/);
  assert.match(html, /vale por <b>2 anos<\/b>/);
  assert.match(html, /incompleto aguardando APIE/);
  assert.equal((html.match(/"id": "(objetivo|horizonte|tolerancia_perda|liquidez|conhecimento|renda_patrimonio|endividamento|dependencia_negocio|apetite_crescimento|sucessao_planejamento)"/g) || []).length, 10, '10 perguntas APIE');
  assert.match(html, /apie_respostas: confirmacao\.apie_respostas/);
  assert.match(html, /const confirmacao = await modalConfirmarPonteEdras\(autorizar\);\s*if\(!confirmacao\) return;/);
  // Mesma rota do cartao em Assinatura, sem consentimento paralelo.
  assert.equal((html.match(/apiPOST\('\/api\/ponte-edras\/autorizacao'/g) || []).length, 1, 'uma so rota de autorizacao');
  // Verde so com autorizado + ponte configurada; erro volta ao servidor.
  assert.match(html, /box\.classList\.toggle\('ligado', autorizado && configurada\)/);
  assert.match(html, /'Conectado' : 'Autorizado — aguardando configuração'/);
  assert.match(html, /carregarAtalhoEdras\(\); \/\* volta ao estado real do servidor \*\//);
  // Matriz 18 segmentos: o atalho nao tem data-view nem passa pelo
  // filtro de segmento (aplicarFiltroSegmentoMenu so mexe em
  // .menu-item/[data-modulo]); a unica trava e podeAtalhoEdras (ADM).
  // Logo aparece para o ADM em todos os segmentos da definicao real
  // do servidor, e para nenhum operacional.
  const srv = fs.readFileSync(path.join(RAIZ, 'server-supabase.js'), 'utf8');
  const iniSeg = srv.indexOf('const SEGMENTOS_EMPRESA');
  const blocoSeg = srv.slice(iniSeg, srv.indexOf('};', iniSeg));
  const segmentos = [...blocoSeg.matchAll(/^\s{2}(\w+):/gm)].map(m => m[1]);
  assert.equal(segmentos.length, 18, '18 segmentos: ' + segmentos.join(','));
  const trechoAtalho = html.slice(html.indexOf('id="edrasAtalho"') - 200, html.indexOf('id="edrasAtalho"') + 200);
  assert.ok(!trechoAtalho.includes('data-view') && !trechoAtalho.includes('data-modulo'), 'atalho sem trava de segmento');
  assert.ok(!/segmento/i.test(html.slice(html.indexOf('function podeAtalhoEdras'), html.indexOf('function aplicarEstadoAtalhoEdras'))), 'podeAtalhoEdras nao olha segmento');
  // Menu e cartao Assinatura mostram o mesmo estado.
  assert.match(html, /aplicarEstadoAtalhoEdras\(a\); \/\* menu e cartao: mesmo estado \*\//);
});

test('ADM liga/desliga pela rota do atalho; gerente e operacional barrados; outro segmento igual', async () => {
  const a = await criarEmpresa('Empresa Atalho Logistica', 'TST-ATALHO-ADM-A', 'logistica_armazens');
  const b = await criarEmpresa('Empresa Atalho Restaurante', 'TST-ATALHO-ADM-B', 'restaurante');

  // Estado inicial do servidor: desconectado nos dois segmentos.
  for (const emp of [a, b]) {
    const r = await api('/api/ponte-edras/autorizacao', { token: emp.token });
    assert.equal(r.status, 200);
    assert.equal(r.json.autorizacao.autorizado, false);
    assert.equal(r.json.autorizacao.ponte_configurada, true);
  }

  // Gerente e operacional: nem leem o estado do atalho nem ligam.
  const gerente = await criarUsuario(a.token, 'Empresa Atalho Logistica', 'TST-ATALHO-GER-A', 'gerente', 5);
  const operador = await criarUsuario(a.token, 'Empresa Atalho Logistica', 'TST-ATALHO-OPE-A', 'operador', 1);
  for (const sessao of [gerente, operador]) {
    assert.equal((await api('/api/ponte-edras/autorizacao', { token: sessao.token })).status, 403);
    assert.equal((await api('/api/ponte-edras/autorizacao', { method: 'POST', token: sessao.token, body: { autorizar: true } })).status, 403);
  }
  // Tentativa barrada nao gravou nada.
  let r = await api('/api/ponte-edras/autorizacao', { token: a.token });
  assert.equal(r.json.autorizacao.autorizado, false);
  assert.deepEqual(r.json.autorizacao.historico, []);

  // ADM liga: verde com auditoria de quem/quando; selo acompanha.
  r = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: a.token, body: { autorizar: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.autorizacao.autorizado, true);
  assert.equal(r.json.autorizacao.autorizado_por.matricula, 'TST-ATALHO-ADM-A');
  assert.ok(r.json.autorizacao.autorizado_em);
  r = await api('/api/ponte-edras/ecossistema', { token: a.token });
  assert.equal(r.json.ecossistema.ligado, true, 'selo verde com autorizacao real');
  // Empresa B (outro segmento) nao foi ligada junto.
  r = await api('/api/ponte-edras/autorizacao', { token: b.token });
  assert.equal(r.json.autorizacao.autorizado, false);

  // ADM desliga: revoga na hora, historico registra os dois.
  r = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: a.token, body: { autorizar: false } });
  assert.equal(r.json.autorizacao.autorizado, false);
  assert.deepEqual(r.json.autorizacao.historico.map(h => h.acao), ['revogou', 'autorizou']);
  r = await api('/api/ponte-edras/ecossistema', { token: a.token });
  assert.equal(r.json.ecossistema.ligado, false);
});
