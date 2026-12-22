'use strict';
/* Varredura de logica do grupo (Leandro 17/12: "foi so mexer no
   grupo que chamou uma porrada de erro de logica"): dono que sai nao
   volta sozinho no salvar do Master, regiao nao fica grudada em quem
   saiu, excluir grupo funciona p/ Master COM liberacao ativa de todas
   as empresas do grupo (regra 21/12; sem liberacao 403, empresas
   intactas), id booleano nao vira empresa 1, grupo vazio honesto,
   ADM comum fora. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-grupo-logica-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-grupo-logica-123';
let child = null, base = '', porta = 0, logs = '';
const dormir = ms => new Promise(r => setTimeout(r, ms));
function portaFree() { return new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }); }
async function subir() {
  logs = '';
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
async function login(matricula, senha, empresa) {
  const r = await api('/api/login', { method: 'POST', body: { matricula, senha, empresa } });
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

test('grupo logica: dono sai e nao volta, regiao limpa, excluir grupo, tipos', async () => {
  const padaria = await empresa('Padaria Logica', 'TST-GL-PAD');
  const hospital = await empresa('Hospital Logica', 'TST-GL-HOSP');
  const master = await login('adm', '123', 'GERAL');

  // Master forma grupo marcando padaria+hospital: grupo SO com as
  // selecionadas (empresa da sessao nao entra sem ser marcada).
  let r = await api('/api/grupo/criar', { method: 'POST', token: master, body: { nome: 'Grupo Logica', matricula_diretoria: 'DIR-GL', nome_diretor: 'Diretor Logica', senha_diretoria: SENHA, empresas_ids: [padaria.id, hospital.id] } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const grupoId = r.json.grupo.id;
  assert.equal(r.json.grupo.dono_empresa_id, padaria.id);
  assert.equal(r.json.grupo.total_empresas, 2);

  // Id booleano nao vira empresa 1: 400 e nada muda.
  r = await api('/api/grupo/' + grupoId + '/empresas', { method: 'POST', token: master, body: { empresas_ids: [true, padaria.id] } });
  assert.equal(r.status, 400, 'booleano recusado: ' + JSON.stringify(r.json));
  r = await api('/api/grupo/empresas-cadastradas', { token: master });
  assert.equal(r.json.empresas.find(e => e.empresa_id === hospital.id).grupo_id, grupoId, 'nada mudou no 400');

  // Regiao nao fica grudada em quem o Master desmarcou.
  r = await api('/api/grupo/minha-empresa/regiao', { method: 'POST', token: hospital.token, body: { regiao: 'Sul' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('/api/grupo/' + grupoId + '/empresas', { method: 'POST', token: master, body: { empresas_ids: [padaria.id] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('/api/grupo/empresas-cadastradas', { token: master });
  const padFora = r.json.empresas.find(e => e.empresa_id === hospital.id);
  assert.equal(padFora.grupo_id, null);
  assert.equal(padFora.regiao, null, 'regiao limpa ao sair pelo Master');
  // Volta sem herdar a regiao antiga.
  r = await api('/api/grupo/' + grupoId + '/empresas', { method: 'POST', token: master, body: { empresas_ids: [padaria.id, hospital.id] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('/api/grupo/empresas-cadastradas', { token: master });
  assert.equal(r.json.empresas.find(e => e.empresa_id === hospital.id).regiao, null);

  // Dona (padaria) sai: nao volta sozinha no proximo salvar do
  // Master e o grupo nao fica orfao de dona.
  r = await api('/api/grupo/sair', { method: 'POST', token: padaria.token, body: { confirmacao: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('/api/grupo/' + grupoId + '/empresas', { method: 'POST', token: master, body: { empresas_ids: [hospital.id] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.empresas_grupo.map(e => e.empresa_id), [hospital.id], 'padaria nao voltou sozinha');
  assert.equal(r.json.grupo.dono_empresa_id, hospital.id, 'dona transferida p/ membro restante');

  // Grupo vazio honesto: desmarcar todas deixa so a dona, total 1.
  r = await api('/api/grupo/' + grupoId + '/empresas', { method: 'POST', token: master, body: { empresas_ids: [] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.total_empresas, 1);
  assert.equal(r.json.empresas_grupo[0].empresa_id, r.json.grupo.dono_empresa_id);

  // ADM comum nao exclui grupo nem lista grupos da plataforma.
  r = await api('/api/plataforma/grupos/' + grupoId + '/excluir', { method: 'POST', token: padaria.token, body: { senha_usuario: SENHA, confirmacao_nome: 'Grupo Logica', confirmacao_texto: 'EXCLUIR' } });
  assert.equal(r.status, 403, JSON.stringify(r.json));

  // Master exclui o grupo (verificacoes): empresas intactas.
  r = await api('/api/plataforma/grupos', { token: master });
  assert.equal(r.status, 200, 'master lista grupos: ' + JSON.stringify(r.json));
  assert.ok(r.json.grupos.some(g => Number(g.id) === grupoId));
  // Sem liberacao ativa da empresa membro (hospital, dona restante),
  // master nao exclui nem com senha/confirmacoes certas (21/12).
  r = await api('/api/plataforma/grupos/' + grupoId + '/excluir', { method: 'POST', token: master, body: { senha_usuario: '123', confirmacao_nome: 'Grupo Logica', confirmacao_texto: 'EXCLUIR' } });
  assert.equal(r.status, 403, 'sem liberacao nao exclui: ' + JSON.stringify(r.json));
  assert.equal(r.json.master_sem_liberacao, true);
  r = await api('/api/plataforma/grupos', { token: master });
  assert.ok(r.json.grupos.some(g => Number(g.id) === grupoId), 'grupo continua apos 403');
  // ADM da empresa membro libera o suporte (LGPD); ai a senha manda.
  r = await api('/api/admin/master-acesso', { method: 'POST', token: hospital.token, body: { liberado: true } });
  assert.equal(r.json.sucesso, true, 'hospital libera master: ' + JSON.stringify(r.json));
  r = await api('/api/plataforma/grupos/' + grupoId + '/excluir', { method: 'POST', token: master, body: { senha_usuario: 'errada', confirmacao_nome: 'Grupo Logica', confirmacao_texto: 'EXCLUIR' } });
  assert.equal(r.status, 403, 'senha errada nao exclui');
  r = await api('/api/plataforma/grupos/' + grupoId + '/excluir', { method: 'POST', token: master, body: { senha_usuario: '123', confirmacao_nome: 'Grupo Logica', confirmacao_texto: 'EXCLUIR' } });
  assert.equal(r.status, 200, 'master exclui grupo: ' + JSON.stringify(r.json));
  r = await api('/api/grupo/empresas-cadastradas', { token: master });
  for (const id of [1, padaria.id, hospital.id]) {
    const e = r.json.empresas.find(x => x.empresa_id === id);
    assert.ok(e, 'empresa ' + id + ' continua cadastrada');
    assert.equal(e.grupo_id, null, 'empresa ' + id + ' desvinculada');
  }
  r = await api('/api/plataforma/grupos', { token: master });
  assert.ok(!r.json.grupos.some(g => Number(g.id) === grupoId), 'grupo sumiu da lista');
});
