'use strict';
/* E-mail fixo do funcionario (Leandro 17/12): criado no cadastro
   (nome.sobrenome@dominio da empresa), unico na empresa, aparece no
   cadastro, nunca muda; antigo com e-mail mantem, antigo sem ganha um. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const fe = require('../funcionario-email');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-func-email-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-email-123';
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
  throw new Error('não subiu: ' + logs.slice(-2000));
}
async function parar() { if (!child) return; const c = child; child = null; c.kill('SIGTERM'); await new Promise(r => { const t = setTimeout(() => { try { c.kill('SIGKILL'); } catch {} r(); }, 4000); c.once('exit', () => { clearTimeout(t); r(); }); }); }
async function api(caminho, { method = 'GET', body, token } = {}) {
  const h = {}; if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(base + caminho, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const texto = await r.text(); let json = null; try { json = JSON.parse(texto); } catch {}
  return { status: r.status, json, texto };
}
before(async () => { porta = await portaFree(); await subir(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('unidade: padrao, acento, colisao, dominio proprio, nome vazio', () => {
  assert.equal(fe.gerarEmailFuncionario({ nome: 'Maria Clara Souza', dominio: 'padaria.lcadvisory.com.br', existentes: [] }), 'maria.souza@padaria.lcadvisory.com.br');
  assert.equal(fe.gerarEmailFuncionario({ nome: 'João Ávila', dominio: 'x.com.br', existentes: ['joao.avila@x.com.br'] }), 'joao.avila2@x.com.br');
  assert.equal(fe.gerarEmailFuncionario({ nome: '', matricula: 'SV-2026-0006', dominio: 'x.com.br', existentes: [] }), 'sv.2026.0006@x.com.br');
  assert.equal(fe.dominioEmailEmpresa('minha-loja', 'loja.minhaempresa.com.br'), 'loja.minhaempresa.com.br');
  assert.equal(fe.dominioEmailEmpresa('minha-loja', ''), 'minha-loja.lcadvisory.com.br');
});

test('api: cria com perfil escolhido + e-mail, duplicado ganha sufixo, mudar e recusado, vazio honesto', async () => {
  const cad = await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: 'Padaria Email Fixo', nome_adm: 'Adm Email', email: 'adm-email@exemplo.com', matricula: 'TST-EM-ADM', senha: SENHA } });
  assert.equal(cad.json.sucesso, true, JSON.stringify(cad.json));
  const login = await api('/api/login', { method: 'POST', body: { matricula: 'TST-EM-ADM', senha: SENHA, empresa: 'Padaria Email Fixo' } });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  const token = login.json.token;

  // Criar: perfil gerente/nivel 5 escolhido + e-mail gerado na hora.
  let r = await api('/api/funcionarios/salvar', { method: 'POST', token, body: { nome: 'Maria Clara Souza', matricula: 'TST-EM-F1', senha: SENHA, role: 'gerente', nivel_permissao: 5, salario_base: 3000, email: 'tentativa@qualquer.com' } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  assert.equal(r.json.email, 'maria.souza@padaria-email-fixo.lcadvisory.com.br');
  assert.equal(r.json.role, 'gerente');
  assert.equal(r.json.nivel_permissao, 5);
  const id1 = r.json.id;

  // Linha gravada relida na lista, com perfil e e-mail.
  r = await api('/api/funcionarios', { token });
  const f1 = r.json.funcionarios.find(f => String(f.id) === String(id1));
  assert.ok(f1, 'funcionario na lista');
  assert.equal(f1.email, 'maria.souza@padaria-email-fixo.lcadvisory.com.br');
  assert.equal(f1.role, 'gerente');
  assert.equal(f1.nivel_permissao, 5);

  // Duplicado de nome: sufixo, nunca o mesmo e-mail.
  r = await api('/api/funcionarios/salvar', { method: 'POST', token, body: { nome: 'Maria Souza', matricula: 'TST-EM-F2', senha: SENHA, role: 'caixa', nivel_permissao: 3 } });
  assert.equal(r.json.email, 'maria.souza2@padaria-email-fixo.lcadvisory.com.br');

  // Tentar mudar o e-mail: 400 e nada muda.
  r = await api('/api/funcionarios/salvar', { method: 'POST', token, body: { id: id1, nome: 'Maria Clara Souza', matricula: 'TST-EM-F1', role: 'gerente', nivel_permissao: 5, email: 'outro@email.com' } });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  assert.equal(r.json.erro_codigo, 'email-funcionario-fixo');

  // Apagar o e-mail tambem nao pode.
  r = await api('/api/funcionarios/salvar', { method: 'POST', token, body: { id: id1, nome: 'Maria Clara Souza', matricula: 'TST-EM-F1', role: 'gerente', nivel_permissao: 5, email: '' } });
  assert.equal(r.status, 400, JSON.stringify(r.json));

  // Editar sem mandar e-mail: mantem o fixo e relê.
  r = await api('/api/funcionarios/salvar', { method: 'POST', token, body: { id: id1, nome: 'Maria Clara Souza Lima', matricula: 'TST-EM-F1', role: 'gerente', nivel_permissao: 5, salario_base: 3200 } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  assert.equal(r.json.email, 'maria.souza@padaria-email-fixo.lcadvisory.com.br');

  // Vazio: sem nome na criacao continua recusado, nada grava.
  r = await api('/api/funcionarios/salvar', { method: 'POST', token, body: { nome: '', matricula: 'TST-EM-F3', senha: SENHA, role: 'caixa' } });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  r = await api('/api/funcionarios', { token });
  assert.ok(!r.json.funcionarios.some(f => f.matricula === 'TST-EM-F3'));
});
