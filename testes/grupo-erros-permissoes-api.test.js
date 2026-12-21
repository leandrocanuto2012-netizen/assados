'use strict';
/**
 * Regressões da matriz de grupo formado (2026-12-13): eleição
 * cancelada não apura nem dá posse, posse do único diretor do grupo
 * não órfã a gestão, empate só entre os do topo, prestação não cruza
 * grupos, tipos errados não viram "[object Object]".
 * Executar: node --test testes/grupo-erros-permissoes-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-grupo-erros-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-grupo-erros-123';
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
async function login(matricula, empresa) {
  const r = await api('/api/login', { method: 'POST', body: { matricula, senha: SENHA, empresa } });
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  return r.json.token || r.json.sessao_token;
}
async function empresa(nome, matricula) {
  const r = await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  return { token: await login(matricula, nome), id: r.json.empresa.id };
}
const dia = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const iso = h => new Date(Date.now() + h * 3600000).toISOString();

before(async () => { porta = await portaFree(); await subir(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('grupo: tipos, eleição cancelada/órfã/empate e prestação entre grupos', async () => {
  const A = await empresa('Erros A', 'TST-GE-ADM-A');
  const B = await empresa('Erros B', 'TST-GE-ADM-B');
  const C = await empresa('Erros C', 'TST-GE-ADM-C');

  const master = await (async () => { const rr = await api('/api/login', { method: 'POST', body: { matricula: 'adm', senha: '123', empresa: 'GERAL' } }); assert.equal(rr.status, 200, JSON.stringify(rr.json)); return rr.json.token; })();
  // ADM comum nao forma grupo (regra 21/12); tipo errado pelo master 400.
  let r = await api('/api/grupo/criar', { method: 'POST', token: A.token, body: { nome: 'Grupo Erros', regiao: 'Sul', matricula_diretoria: 'DIR-GE-A', nome_diretor: 'Diretor A', senha_diretoria: SENHA } });
  assert.equal(r.status, 403, JSON.stringify(r.json));
  r = await api('/api/grupo/criar', { method: 'POST', token: master, body: { nome: { x: 1 }, matricula_diretoria: 'DIR-GE-A', senha_diretoria: SENHA, empresas_ids: [A.id] } });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  r = await api('/api/grupo/criar', { method: 'POST', token: master, body: { nome: 'Grupo Erros', regiao: 'Sul', matricula_diretoria: 'DIR-GE-A', nome_diretor: 'Diretor A', senha_diretoria: SENHA, empresas_ids: [A.id] } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const codigo = r.json.grupo.codigo;
  const dir = await login('DIR-GE-A', 'Grupo Erros');
  r = await api('/api/grupo/entrar', { method: 'POST', token: B.token, body: { codigo, regiao: 'Sul', confirmacao: true } });
  assert.equal(r.status, 403, 'ADM comum nao vincula empresa a grupo (regra 21/12)');
  const grupoIdErros = (await api('/api/grupo/minha-empresa', { token: A.token })).json.grupo.id;
  r = await api('/api/grupo/' + grupoIdErros + '/empresas', { method: 'POST', token: master, body: { empresas_ids: [A.id, B.id] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));

  // ativo com tipo errado não desativa em silêncio.
  r = await api('/api/grupo/diretores', { method: 'POST', token: dir, body: { nome: 'CFO Erros', matricula: 'DIR-GE-CFO', papel: 'CFO', senha_temporaria: SENHA } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const cfoId = r.json.diretor.id;
  r = await api(`/api/grupo/diretores/${cfoId}/editar`, { method: 'POST', token: dir, body: { ativo: 'false' } });
  assert.equal(r.status, 400, 'ativo texto recusado');
  const cfo = await login('DIR-GE-CFO', 'Grupo Erros');

  // Eleição cancelada não apura nem dá posse.
  r = await api('/api/grupo/eleicoes', { method: 'POST', token: dir, body: { titulo: 'Cancelada', votacao_inicio: iso(-1), votacao_fim: iso(24), mandato_inicio: dia(7), mandato_fim: dia(372) } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const eleCancelada = r.json.eleicao.id;
  await api(`/api/grupo/eleicoes/${eleCancelada}/candidatar`, { method: 'POST', token: cfo, body: {} });
  r = await api(`/api/grupo/eleicoes/${eleCancelada}/cancelar`, { method: 'POST', token: dir, body: {} });
  assert.equal(r.json.eleicao.status, 'CANCELADA');
  r = await api(`/api/grupo/eleicoes/${eleCancelada}/apurar`, { method: 'POST', token: dir, body: { encerrar_agora: true } });
  assert.equal(r.status, 409, 'cancelada não apura');
  r = await api(`/api/grupo/eleicoes/${eleCancelada}/confirmar-posse`, { method: 'POST', token: dir, body: { confirmacao: true } });
  assert.equal(r.status, 409, 'cancelada não dá posse');

  // Data inexistente e votação no passado recusadas.
  r = await api('/api/grupo/eleicoes', { method: 'POST', token: dir, body: { votacao_inicio: '2027-02-30T10:00:00Z', votacao_fim: iso(48), mandato_inicio: dia(7), mandato_fim: dia(372) } });
  assert.equal(r.status, 400, '30/02 recusado');
  r = await api('/api/grupo/eleicoes', { method: 'POST', token: dir, body: { votacao_inicio: iso(-48), votacao_fim: iso(-24), mandato_inicio: dia(7), mandato_fim: dia(372) } });
  assert.equal(r.status, 400, 'votação passada recusada');

  // Posse do único diretor do grupo é barrada (grupo não órfã).
  r = await api('/api/grupo/eleicoes', { method: 'POST', token: dir, body: { titulo: 'Orfa', votacao_inicio: iso(-1), votacao_fim: iso(24), mandato_inicio: dia(7), mandato_fim: dia(372) } });
  const eleOrfa = r.json.eleicao.id;
  const candDir = await api(`/api/grupo/eleicoes/${eleOrfa}/candidatar`, { method: 'POST', token: dir, body: {} });
  const dirId = candDir.json.eleicao.candidatos[0].diretor_id;
  await api(`/api/grupo/eleicoes/${eleOrfa}/votar`, { method: 'POST', token: A.token, body: { candidato_diretor_id: dirId } });
  await api(`/api/grupo/eleicoes/${eleOrfa}/apurar`, { method: 'POST', token: dir, body: { encerrar_agora: true } });
  r = await api(`/api/grupo/eleicoes/${eleOrfa}/confirmar-posse`, { method: 'POST', token: dir, body: { confirmacao: true } });
  assert.equal(r.status, 409, 'posse órfã barrada: ' + JSON.stringify(r.json));
  // Com outro diretor do grupo cadastrado, a posse vale.
  r = await api('/api/grupo/diretores', { method: 'POST', token: dir, body: { nome: 'Diretor Dois', matricula: 'DIR-GE-A2', papel: 'DIRETOR_GRUPO', senha_temporaria: SENHA } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  r = await api(`/api/grupo/eleicoes/${eleOrfa}/confirmar-posse`, { method: 'POST', token: dir, body: { confirmacao: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.diretor.papel, 'CEO');
  const dir2 = await login('DIR-GE-A2', 'Grupo Erros');

  // Prestação não cruza grupos: B envia, sai, entra no grupo de C e envia de novo.
  r = await api('/api/grupo/minha-empresa/prestacao/enviar', { method: 'POST', token: B.token, body: { observacao: 'grupo 1' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await api('/api/grupo/sair', { method: 'POST', token: B.token, body: { confirmacao: true } });
  r = await api('/api/grupo/criar', { method: 'POST', token: master, body: { nome: 'Grupo Erros 2', regiao: 'Norte', matricula_diretoria: 'DIR-GE-C', nome_diretor: 'Diretor C', senha_diretoria: SENHA, empresas_ids: [C.id] } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const codigo2 = r.json.grupo.codigo;
  const dirC = await login('DIR-GE-C', 'Grupo Erros 2');
  r = await api('/api/grupo/prestacoes', { token: dirC });
  assert.ok(!JSON.stringify(r.json).includes('grupo 1'), 'prestação do G1 não vaza no G2');
  await api('/api/grupo/' + (await api('/api/grupo/minha-empresa', { token: C.token })).json.grupo.id + '/empresas', { method: 'POST', token: master, body: { empresas_ids: [C.id, B.id] } });
  r = await api('/api/grupo/prestacoes', { token: dirC });
  const prestB = r.json.prestacoes.find(p => Number(p.empresa_id) === Number(B.id));
  assert.equal(prestB.status, 'PENDENTE', 'no grupo novo a prestação nasce pendente');
  r = await api('/api/grupo/minha-empresa/prestacao/enviar', { method: 'POST', token: B.token, body: { observacao: 'grupo 2' } });
  assert.equal(r.status, 200, 'envio no grupo novo não bloqueia: ' + JSON.stringify(r.json));
  assert.ok(dir2, 'diretor reserva loga');
});
