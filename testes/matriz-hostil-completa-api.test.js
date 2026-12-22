'use strict';
/**
 * Matriz hostil completa LcA-ERP (18/12/2026, pedido do Leandro):
 * formulários vazios/indevidos, não cadastrado, duplicado, usuário
 * normal, lógica e travamento + varredura de rotas sem login.
 * Critério: mensagem clara, nunca 500, nunca sucesso falso.
 * Executar: node --test testes/matriz-hostil-completa-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-hostil-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-hostil-123';
let child = null, base = '', porta = 0, logs = '';
const contagem = {};
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
function caso(cat, ok, rotulo, detalhe) {
  contagem[cat] = contagem[cat] || { pass: 0, fail: 0, falhas: [] };
  if (ok) contagem[cat].pass++;
  else { contagem[cat].fail++; contagem[cat].falhas.push(rotulo + ' :: ' + detalhe); }
}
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
    env: { ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false', SUPABASE_URL: '', SUPABASE_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', (d) => { logs += d; });
  child.stderr.on('data', (d) => { logs += d; });
  base = 'http://127.0.0.1:' + porta;
  const limite = Date.now() + 20000;
  while (Date.now() < limite) {
    if (child.exitCode !== null) throw new Error('Servidor encerrou:\n' + logs);
    try { const r = await fetch(base + '/api/status'); if (r.ok) return; } catch { /* subindo */ }
    await dormir(150);
  }
  throw new Error('Servidor não subiu:\n' + logs);
}
async function parar() {
  if (!child) return;
  const atual = child; child = null;
  atual.kill('SIGTERM');
  await new Promise((resolve) => {
    const t = setTimeout(() => { try { atual.kill('SIGKILL'); } catch {} resolve(); }, 4000);
    atual.once('exit', () => { clearTimeout(t); resolve(); });
  });
}
async function api(caminho, { method = 'GET', body, token, raw, headers } = {}) {
  const h = { ...(headers || {}) };
  if (token) h.Authorization = 'Bearer ' + token;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(base + caminho, { method, headers: h, body: payload });
  const texto = await r.text();
  let json = null; try { json = JSON.parse(texto); } catch { /* texto */ }
  return { status: r.status, json, texto };
}
const recusado = (cat, rotulo, r, statusOk) => {
  const okStatus = statusOk ? statusOk.includes(r.status) : (r.status >= 400 && r.status < 500);
  const semSucesso = !r.json || r.json.sucesso !== true;
  const temMensagem = !!(r.json && (r.json.erro || r.json.mensagem)) || r.texto.length > 0;
  caso(cat, okStatus && semSucesso && temMensagem, rotulo, 'status=' + r.status + ' corpo=' + r.texto.slice(0, 200));
};

before(async () => { porta = await portaFree(); });
after(async () => {
  await parar(); fs.rmSync(DIR, { recursive: true, force: true });
  console.log('MATRIZ HOSTIL ERP ' + JSON.stringify(contagem, null, 1));
});

test('matriz hostil completa ERP', async () => {
  await subir();
  const GIGANTE = 'A'.repeat(5000);
  const XSS = '<script>alert(1)</script>';
  const SQLI = "' OR 1=1 --";

  // ---------- 1) Formulários hostis ----------
  for (const [rotulo, body] of [
    ['login vazio', {}], ['login espaços', { matricula: '  ', senha: '  ' }],
    ['login tipos', { matricula: { x: 1 }, senha: ['a'] }],
    ['login gigante', { matricula: GIGANTE, senha: GIGANTE }],
    ['login xss', { matricula: XSS, senha: XSS }],
    ['login sqli', { matricula: SQLI, senha: SQLI }],
    ['login numero', { matricula: 123, senha: 456 }],
    ['login null', { matricula: null, senha: null }]
  ]) recusado('1-formularios', rotulo, await api('/api/login', { method: 'POST', body }));
  for (const [rotulo, body] of [
    ['cadastro gigante', { nome_empresa: GIGANTE, nome_adm: 'Adm', email: 'a@exemplo.com', matricula: 'TST-H-1', senha: SENHA }],
    ['cadastro xss nome', { nome_empresa: XSS, nome_adm: XSS, email: 'a@exemplo.com', matricula: 'TST-H-2', senha: SENHA }],
    ['cadastro email gigante', { nome_empresa: 'Empresa H', nome_adm: 'Adm', email: GIGANTE + '@exemplo.com', matricula: 'TST-H-3', senha: SENHA }],
    ['cadastro senha curta', { nome_empresa: 'Empresa H', nome_adm: 'Adm', email: 'a@exemplo.com', matricula: 'TST-H-4', senha: '123' }],
    ['cadastro segmento invalido', { nome_empresa: 'Empresa H', nome_adm: 'Adm', email: 'a@exemplo.com', matricula: 'TST-H-5', senha: SENHA, segmento: 'nao-existe' }]
  ]) {
    const r = await api('/api/cadastro-empresa', { method: 'POST', body });
    // XSS em nome pode ser aceito se escapado na saída; o que não pode é 500.
    caso('1-formularios', r.status < 500, rotulo, 'status=' + r.status + ' ' + r.texto.slice(0, 160));
  }
  const cadastro = await api('/api/cadastro-empresa', { method: 'POST',
    body: { nome_empresa: 'Empresa Hostil', nome_adm: 'Adm Hostil', email: 'hostil@exemplo.com', matricula: 'TST-H-ADM', senha: SENHA } });
  assert.equal(cadastro.json.sucesso, true, cadastro.texto);
  const login = await api('/api/login', { method: 'POST', body: { empresa: 'Empresa Hostil', matricula: 'TST-H-ADM', senha: SENHA } });
  const token = login.json.token || login.json.sessao_token;
  assert.ok(token, login.texto);

  for (const [rotulo, caminho, body] of [
    ['cliente doc invalido', '/api/clientes/salvar', { nome: 'Cli H', documento: '111.111.111-11' }],
    ['cliente nome gigante', '/api/clientes/salvar', { nome: GIGANTE }],
    ['cliente telefone gigante', '/api/clientes/salvar', { nome: 'Cli H', telefone: '9'.repeat(100) }],
    ['produto preco negativo', '/api/produtos/salvar', { nome: 'Prod H', preco_venda: -10 }],
    ['produto preco zero', '/api/produtos/salvar', { nome: 'Prod H', preco_venda: 0 }],
    ['produto preco gigante', '/api/produtos/salvar', { nome: 'Prod H', preco_venda: 1e15 }],
    ['produto estoque negativo', '/api/produtos/salvar', { nome: 'Prod H', preco_venda: 10, estoque: -5 }],
    ['produto nome gigante', '/api/produtos/salvar', { nome: GIGANTE, preco_venda: 10 }],
    ['caixa fundo negativo', '/api/caixa/abrir', { fundo_inicial: -100 }],
    ['caixa fundo tipo errado', '/api/caixa/abrir', { fundo_inicial: 'abc' }],
    ['caixa fundo gigante', '/api/caixa/abrir', { fundo_inicial: 1e15 }],
    ['funcionario salario negativo', '/api/funcionarios/salvar', { nome: 'Func H', matricula: 'TST-H-F1', senha: SENHA, salario_base: -1 }],
    ['funcionario nivel absurdo', '/api/funcionarios/salvar', { nome: 'Func H', matricula: 'TST-H-F2', senha: SENHA, nivel_permissao: 999 }],
    ['funcionario data invalida', '/api/funcionarios/salvar', { nome: 'Func H', matricula: 'TST-H-F3', senha: SENHA, data_admissao: '2027-02-31' }]
  ]) recusado('1-formularios', rotulo, await api(caminho, { method: 'POST', token, body }));

  // ---------- 2) Não cadastrado ----------
  recusado('2-nao-cadastrado', 'login matricula inexistente',
    await api('/api/login', { method: 'POST', body: { matricula: 'NAO-EXISTE-123', senha: SENHA } }), [400, 401, 404]);
  recusado('2-nao-cadastrado', 'vagas empresa inexistente', await api('/api/publico/vagas/999999'), [400, 404]);
  recusado('2-nao-cadastrado', 'loja inexistente', await api('/api/publico/loja/nao-existe-999999'), [400, 401, 404]);
  recusado('2-nao-cadastrado', 'rota api inexistente', await api('/api/nao-existe-xyz', { token }), [404]);
  recusado('2-nao-cadastrado', 'candidato token inexistente', await api('/api/publico/candidato/token-invalido-123'), [400, 401, 404]);
  recusado('2-nao-cadastrado', 'teste link inexistente', await api('/api/publico/teste/link-invalido-123'), [400, 404]);

  // ---------- 3) Duplicado ----------
  const cli = await api('/api/clientes/salvar', { method: 'POST', token, body: { nome: 'Cli Hostil', email: 'cli.h@exemplo.com', telefone: '(41) 97777-6666' } });
  caso('3-duplicado', cli.json && cli.json.sucesso === true, 'cliente base criado', cli.texto.slice(0, 160));
  recusado('3-duplicado', 'cliente email duplicado caixa',
    await api('/api/clientes/salvar', { method: 'POST', token, body: { nome: 'Outro', email: 'CLI.H@exemplo.com' } }), [409]);
  recusado('3-duplicado', 'cliente telefone duplicado formatacao',
    await api('/api/clientes/salvar', { method: 'POST', token, body: { nome: 'Outro', telefone: '+55 41 97777-6666' } }), [409]);
  const prod = await api('/api/produtos/salvar', { method: 'POST', token, body: { nome: 'Prod Hostil', sku: 'SKU-H-1', preco_venda: 10 } });
  caso('3-duplicado', prod.json && prod.json.sucesso === true, 'produto base criado', prod.texto.slice(0, 160));
  recusado('3-duplicado', 'produto sku duplicado',
    await api('/api/produtos/salvar', { method: 'POST', token, body: { nome: 'Outro', sku: 'sku-h-1', preco_venda: 5 } }), [409]);
  const unidades = await api('/api/unidades', { token });
  const unidade = ((unidades.json && (unidades.json.unidades || unidades.json)) || [])[0] || {};
  const funcBody = { matricula: 'TST-H-COMUM', nome: 'Comum Hostil', cargo: 'Atendente', role: 'atendente', nivel_permissao: 3, unidade_id: unidade.id, unidade_tipo: 'matriz', senha: SENHA, status: 'ATIVO' };
  const func = await api('/api/funcionarios/salvar', { method: 'POST', token, body: funcBody });
  caso('3-duplicado', func.json && func.json.sucesso === true, 'funcionario base criado', func.texto.slice(0, 160));
  recusado('3-duplicado', 'funcionario matricula duplicada mesma empresa',
    await api('/api/funcionarios/salvar', { method: 'POST', token, body: { ...funcBody, matricula: 'tst-h-comum', nome: 'Clone' } }), [400, 409]);

  // ---------- 4) Usuário normal / sem permissão ----------
  // Fora de 07:00-19:00 o comum pede código de liberação (regra certa);
  // desliga a restrição como agente/comprovantes/recrutamento fazem,
  // senão a matriz só passa em horário comercial.
  const horario = await api('/api/ti/horario-acesso', { method: 'POST', token,
    body: { ativo: false, inicio: '07:00', fim: '19:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  assert.equal(horario.json && horario.json.sucesso, true, horario.texto);
  const loginComum = await api('/api/login', { method: 'POST', body: { empresa: 'Empresa Hostil', matricula: 'TST-H-COMUM', senha: SENHA } });
  const tokenComum = loginComum.json && (loginComum.json.token || loginComum.json.sessao_token);
  caso('4-permissoes', !!tokenComum, 'comum loga', loginComum.texto.slice(0, 160));
  for (const [rotulo, caminho, method, body] of [
    ['comum admin-geral', '/api/plataforma/admin-geral', 'GET'],
    ['comum master indicadores', '/api/master/indicadores', 'GET'],
    ['comum grupo empresas-cadastradas', '/api/grupo/empresas-cadastradas', 'GET'],
    ['comum criar funcionario admin', '/api/funcionarios/salvar', 'POST', { matricula: 'TST-H-HACK', nome: 'Hack', senha: SENHA, nivel_permissao: 10, role: 'admin' }],
    ['comum assinatura plano', '/api/assinatura/plano', 'POST', { plano: 'completo' }],
    ['comum empresas assinaturas', '/api/plataforma/empresas', 'GET']
  ]) recusado('4-permissoes', rotulo, await api(caminho, { method, token: tokenComum, body }), [400, 401, 403, 404]);
  // ADM de empresa comum não é master/admin geral
  recusado('4-permissoes', 'adm empresa comum admin-geral', await api('/api/plataforma/admin-geral', { token }), [403]);
  recusado('4-permissoes', 'adm empresa comum master indicadores', await api('/api/master/indicadores', { token }), [403]);
  // token forjado / lixo
  recusado('4-permissoes', 'token forjado', await api('/api/session', { token: 'token-forjado-123' }), [401, 403]);
  recusado('4-permissoes', 'token gigante', await api('/api/session', { token: GIGANTE }), [401, 403]);

  // Varredura: toda rota GET /api sem parâmetro, sem login — nunca 500
  const fonte = fs.readFileSync(path.join(RAIZ, 'server-supabase.js'), 'utf8');
  const rotasGet = [...new Set([...fonte.matchAll(/app\.get\('(\/api\/[^':]+)'/g)].map((m) => m[1]))];
  let varridas = 0;
  for (const rota of rotasGet) {
    const r = await api(rota);
    varridas++;
    caso('4-permissoes', r.status < 500 || (r.status === 503 && rota.startsWith('/api/ponte-edras/')), 'GET sem login ' + rota, 'status=' + r.status);
  }
  console.log('rotas GET varridas sem login:', varridas);
  const rotasPost = [...new Set([...fonte.matchAll(/app\.post\('(\/api\/[^':]+)'/g)].map((m) => m[1]))]
    .filter((r) => !/webhook|bot|atendimento|publico|loja|login|cadastro|recuperar|solicitar/.test(r));
  let varridasPost = 0;
  for (const rota of rotasPost) {
    const r = await api(rota, { method: 'POST', body: {} });
    varridasPost++;
    caso('4-permissoes', r.status < 500 && !(r.json && r.json.sucesso === true && r.status === 200 && /excluir|apagar|remover/.test(rota)),
      'POST vazio sem login ' + rota, 'status=' + r.status + ' ' + r.texto.slice(0, 120));
  }
  console.log('rotas POST varridas sem login:', varridasPost);

  // ---------- 5) Lógica ----------
  const assinatura = await api('/api/assinatura/resumo', { token });
  caso('5-logica', assinatura.status < 500, 'assinatura resumo empresa nova', assinatura.texto.slice(0, 160));
  const selo = await api('/api/session', { token });
  caso('5-logica', selo.status < 500 && !(selo.json && selo.json.usuario && selo.json.usuario.admin_geral === true),
    'sessao adm comum sem admin_geral', selo.texto.slice(0, 160));
  recusado('5-logica', 'ponte sem segredo', await api('/api/ponte-edras/resumo?empresa_id=999999'), [401, 403, 404, 503]);
  const grupoVazio = await api('/api/grupo', { token });
  caso('5-logica', grupoVazio.status < 500, 'grupo empresa sem grupo nao quebra', grupoVazio.texto.slice(0, 160));

  // ---------- 6) Travamento ----------
  const malformado = await api('/api/login', { method: 'POST', raw: '{json quebrado', headers: { 'Content-Type': 'application/json' } });
  recusado('6-travamento', 'json malformado', malformado, [400]);
  const enorme = await api('/api/login', { method: 'POST', raw: JSON.stringify({ matricula: 'A'.repeat(16 * 1024 * 1024), senha: 'x' }), headers: { 'Content-Type': 'application/json' } });
  caso('6-travamento', enorme.status === 413 || (enorme.status >= 400 && enorme.status < 500), 'payload 16mb recusado', 'status=' + enorme.status);
  const metodo = await api('/api/login', { method: 'DELETE' });
  caso('6-travamento', metodo.status < 500, 'metodo errado nao quebra', 'status=' + metodo.status);
  const arrayBody = await api('/api/login', { method: 'POST', body: [1, 2, 3] });
  recusado('6-travamento', 'body array', arrayBody);
  const stringBody = await api('/api/login', { method: 'POST', raw: '"texto"', headers: { 'Content-Type': 'application/json' } });
  recusado('6-travamento', 'body string', stringBody);
  // restart: escrita confirmada sobrevive
  await parar(); await subir();
  const login2 = await api('/api/login', { method: 'POST', body: { empresa: 'Empresa Hostil', matricula: 'TST-H-ADM', senha: SENHA } });
  const token2 = login2.json && (login2.json.token || login2.json.sessao_token);
  caso('6-travamento', !!token2, 'login apos restart', login2.texto.slice(0, 160));
  const clientes = await api('/api/clientes', { token: token2 });
  caso('6-travamento', clientes.texto.includes('Cli Hostil'), 'cliente gravado sobrevive restart', clientes.texto.slice(0, 200));

  const totalFail = Object.values(contagem).reduce((s, c) => s + c.fail, 0);
  const totalPass = Object.values(contagem).reduce((s, c) => s + c.pass, 0);
  console.log('TOTAL pass=' + totalPass + ' fail=' + totalFail);
  assert.equal(totalFail, 0, JSON.stringify(contagem, null, 1));
});
