'use strict';
/* Master Liberar modulos: todos ERPs + grupos, dependencias fieis.
   Estoque sem fornecedores/clientes = 400; conjunto fechado salva e
   rele; grupo aplica em cada membro; ADM comum 403. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-master-modulos-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-grupo-check-123';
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
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, json };
}
async function login(matricula, senha, empresaId) {
  let r = await api('/api/login', { method: 'POST', body: { matricula, senha, empresa: empresaId || 'Assados Nobre' } });
  if (r.json && r.json.requer_escolha_empresa) r = await api('/api/login', { method: 'POST', body: { matricula, senha, empresa_id: 1 } });
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  return r.json.token;
}
async function empresa(nome, matricula) {
  const r = await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  return { token: await login(matricula, SENHA, nome), id: r.json.empresa.id };
}
before(async () => { porta = await portaFree(); await subir(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });


test('master libera modulos por ERP e grupo com dependencias fechadas', async () => {
  const padaria = await empresa('Padaria Mod', 'TST-MM-PAD');
  const hospital = await empresa('Hospital Mod', 'TST-MM-HOSP');
  const master = await login('adm', '123', 'GERAL');

  assert.equal((await api('/api/master/modulos-liberados', { token: padaria.token })).status, 403);
  assert.equal((await api('/api/master/modulos-liberados')).status, 401);

  let r = await api('/api/master/modulos-liberados', { token: master });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const ids = r.json.empresas.map(e => e.empresa_id);
  assert.ok(ids.includes(1) && ids.includes(Number(padaria.id)) && ids.includes(Number(hospital.id)), 'todos ERPs: ' + ids + ' pad=' + padaria.id + ' hosp=' + hospital.id);
  assert.ok(Array.isArray(r.json.grupos), 'grupos na lista');
  assert.deepEqual(r.json.dependencias.estoque, ['fornecedores', 'clientes']);
  assert.ok(r.json.catalogo.includes('fornecedores') && r.json.catalogo.includes('estoque'));

  // Conjunto invalido: estoque sem dependencia -> 400 c/ faltantes, nada grava.
  r = await api('/api/master/modulos-liberados', { method: 'POST', token: master, body: { empresa_id: Number(hospital.id), modulos: ['estoque'], senha_usuario: '123' } });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  assert.deepEqual(r.json.faltantes.sort(), ['clientes', 'fornecedores']);
  r = await api('/api/master/modulos-liberados', { token: master });
  assert.deepEqual(r.json.empresas.find(e => e.empresa_id === Number(hospital.id)).modulos_liberados, []);

  // Modulo desconhecido e destino invalido: 400.
  r = await api('/api/master/modulos-liberados', { method: 'POST', token: master, body: { empresa_id: Number(hospital.id), modulos: ['nao-existe'], senha_usuario: '123' } });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  r = await api('/api/master/modulos-liberados', { method: 'POST', token: master, body: { empresa_id: 999999, modulos: [], senha_usuario: '123' } });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  // Senha errada: 403, nada grava.
  r = await api('/api/master/modulos-liberados', { method: 'POST', token: master, body: { empresa_id: Number(hospital.id), modulos: ['estoque','fornecedores','clientes'], senha_usuario: 'errada' } });
  assert.equal(r.status, 403, JSON.stringify(r.json));

  // Conjunto fechado (cascata estoque->fornecedores/clientes): salva e rele.
  r = await api('/api/master/modulos-liberados', { method: 'POST', token: master, body: { empresa_id: Number(hospital.id), modulos: ['estoque','fornecedores','clientes'], senha_usuario: '123' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.empresas[0].modulos_liberados.sort(), ['clientes','estoque','fornecedores']);
  r = await api('/api/master/modulos-liberados', { token: master });
  assert.deepEqual(r.json.empresas.find(e => e.empresa_id === Number(hospital.id)).modulos_liberados.sort(), ['clientes','estoque','fornecedores']);

  // Grupo: cria com padaria+hospital, libera vendas fechado p/ membros.
  // Regra 21/12: grupo so com as selecionadas — a empresa da sessao do
  // master (Assados nº 1) nao entra sem ser marcada.
  r = await api('/api/grupo/criar', { method: 'POST', token: master, body: { nome: 'Grupo Mod', matricula_diretoria: 'DIR-MM', nome_diretor: 'Diretor Mod', senha_diretoria: SENHA, empresas_ids: [Number(padaria.id), Number(hospital.id)] } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const grupoId = r.json.grupo.id;
  r = await api('/api/master/modulos-liberados', { token: master });
  const grupo = r.json.grupos.find(g => g.grupo_id === grupoId);
  assert.ok(grupo && grupo.total_empresas === 2, JSON.stringify(r.json.grupos));
  assert.deepEqual([...grupo.empresas_ids].sort((a, b) => a - b), [Number(padaria.id), Number(hospital.id)].sort((a, b) => a - b));
  // Divergentes: hospital tem estoque/fornecedores/clientes liberados,
  // padaria nao — a uniao diverge ate liberar p/ o grupo inteiro.
  assert.deepEqual([...grupo.modulos_divergentes].sort(), ['clientes', 'estoque', 'fornecedores']);

  // Grupo invalido: vendas sem contas/clientes/estoque -> 400.
  r = await api('/api/master/modulos-liberados', { method: 'POST', token: master, body: { grupo_id: grupoId, modulos: ['vendas'], senha_usuario: '123' } });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  assert.ok(r.json.faltantes.includes('contas'));

  const fechado = ['vendas','clientes','estoque','contas','fornecedores'];
  r = await api('/api/master/modulos-liberados', { method: 'POST', token: master, body: { grupo_id: grupoId, modulos: fechado, senha_usuario: '123' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.empresas.length, 2, 'so os 2 membros do grupo');
  r = await api('/api/master/modulos-liberados', { token: master });
  for (const id of [Number(padaria.id), Number(hospital.id)]) {
    assert.deepEqual(r.json.empresas.find(e => e.empresa_id === id).modulos_liberados.sort(), [...fechado].sort(), 'empresa ' + id);
  }
  // Assados nº 1 fora do grupo: nada liberado nela pela via do grupo.
  assert.deepEqual(r.json.empresas.find(e => e.empresa_id === 1).modulos_liberados, []);
  const grupoDepois = r.json.grupos.find(g => g.grupo_id === grupoId);
  assert.deepEqual(grupoDepois.modulos_liberados.sort(), [...fechado].sort());
  assert.deepEqual(grupoDepois.modulos_divergentes, [], 'membros iguais, sem divergencia');

  // Revogar tudo: conjunto vazio e valido (vazio honesto), nao 400.
  r = await api('/api/master/modulos-liberados', { method: 'POST', token: master, body: { empresa_id: Number(hospital.id), modulos: [], senha_usuario: '123' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.empresas[0].modulos_liberados, []);
  r = await api('/api/master/modulos-liberados', { token: master });
  assert.deepEqual(r.json.empresas.find(e => e.empresa_id === Number(hospital.id)).modulos_liberados, []);
});
