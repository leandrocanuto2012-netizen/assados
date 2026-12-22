'use strict';
/**
 * Operação por voz — rotas de apoio, só com empresa fictícia local:
 * unidades visíveis por permissão de filial, comunicado às filiais
 * (sem confirmação não envia, destino fora da permissão é recusado,
 * confirmado envia com auditoria e cai na caixa da filial).
 * Executar: node --test testes/voz-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-voz-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-voz-123';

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
  child = spawn(process.execPath, ['server-supabase.js'], {
    cwd: RAIZ,
    env: { ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false', SUPABASE_URL: '', SUPABASE_KEY: '' },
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

async function api(caminho, { method = 'GET', body, token } = {}) {
  const h = {};
  if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, {
    method, headers: h, body: body === undefined ? undefined : JSON.stringify(body)
  });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}

async function login(matricula, empresa) {
  const r = await api('/api/login', { method: 'POST', body: { nome_empresa: empresa, matricula, senha: SENHA } });
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  return r.json.token;
}

before(async () => { porta = await portaFree(); await subir(); });
after(async () => {
  if (child) { child.kill('SIGTERM'); await dormir(300); try { child.kill('SIGKILL'); } catch { /* já saiu */ } }
  fs.rmSync(DIR, { recursive: true, force: true });
});

test('voz: unidades visíveis e comunicado às filiais com permissão e auditoria', async () => {
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: 'Empresa Voz Teste', nome_adm: 'Adm Voz', email: 'voz@exemplo.com', matricula: 'TST-VOZ-ADM', senha: SENHA, plano: 'completo' }
  });
  assert.equal(cadastro.status, 201, JSON.stringify(cadastro.json));
  const adm = await login('TST-VOZ-ADM', 'Empresa Voz Teste');
  // Fora de 07:00-19:00 funcionário só entra com código de liberação
  // (regra certa); desliga o horário nesta empresa de teste, como
  // agente/comprovantes/recrutamento fazem, sem mudar a regra.
  const horario = await api('/api/ti/horario-acesso', { method: 'POST', token: adm, body: { ativo: false, inicio: '07:00', fim: '19:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  assert.equal(horario.json.sucesso, true, JSON.stringify(horario.json));

  const f1 = await api('/api/unidades/salvar', { method: 'POST', token: adm, body: { nome: 'Filial Curitiba', tipo: 'filial', cidade: 'Curitiba - PR' } });
  assert.equal(f1.json.sucesso, true, JSON.stringify(f1.json));
  const f2 = await api('/api/unidades/salvar', { method: 'POST', token: adm, body: { nome: 'Filial Pinhais', tipo: 'filial', cidade: 'Pinhais - PR' } });
  assert.equal(f2.json.sucesso, true, JSON.stringify(f2.json));

  // ADM vê todas (matriz + 2 filiais), só campos de consulta.
  const visAdm = await api('/api/unidades/visiveis', { token: adm });
  assert.equal(visAdm.status, 200);
  assert.equal(visAdm.json.ve_todas, true);
  assert.equal(visAdm.json.unidades.length, 3);
  assert.ok(visAdm.json.unidades.every(u => u.cnpj === undefined && u.telefone === undefined));
  const filialCuritiba = visAdm.json.unidades.find(u => u.nome === 'Filial Curitiba');
  const filialPinhais = visAdm.json.unidades.find(u => u.nome === 'Filial Pinhais');

  // Gerente da Filial Curitiba só vê a própria unidade.
  const criarGerente = await api('/api/funcionarios/salvar', {
    method: 'POST', token: adm,
    body: { matricula: 'TST-VOZ-GER', nome: 'Gerente Curitiba', cargo: 'Gerente', role: 'gerente', nivel_permissao: 5, unidade_id: filialCuritiba.id, unidade_tipo: 'filial', senha: SENHA, status: 'ATIVO' }
  });
  assert.equal(criarGerente.json.sucesso, true, JSON.stringify(criarGerente.json));
  const gerente = await login('TST-VOZ-GER', 'Empresa Voz Teste');
  const visGer = await api('/api/unidades/visiveis', { token: gerente });
  assert.deepEqual(visGer.json.unidades.map(u => u.id), [filialCuritiba.id]);
  assert.equal(visGer.json.ve_todas, false);

  // Sem sessão: nada.
  assert.equal((await api('/api/unidades/visiveis')).status, 401);
  assert.equal((await api('/api/comunicados-filiais')).status, 401);
  // Caixa viva do gerente: GET /api/comunicados-filiais escopado por
  // unidade; endomarketing/listar segue lista administrativa.
  const listarComunicados = async (token, matricula) => {
    const r = await api('/api/endomarketing/listar', { method: 'POST', token, body: { matricula, senha_usuario: SENHA } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json.comunicados;
  };

  // Sem confirmação explícita: não envia (confirmação negada/ausente).
  const semConfirmar = await api('/api/comunicados-filiais/enviar', {
    method: 'POST', token: adm,
    body: { titulo: 'Inventário', mensagem: 'Contagem sábado às 8h.', unidade_ids: [filialCuritiba.id] }
  });
  assert.equal(semConfirmar.status, 400);
  assert.match(semConfirmar.json.erro, /confirme explicitamente/);
  assert.equal((await listarComunicados(adm, 'TST-VOZ-ADM')).length, 0);

  // Gerente tentando mandar para filial que não pode ver: recusado.
  const foraPermissao = await api('/api/comunicados-filiais/enviar', {
    method: 'POST', token: gerente,
    body: { titulo: 'Oi', mensagem: 'Texto', unidade_ids: [filialPinhais.id], confirmado: true, origem: 'voz' }
  });
  assert.equal(foraPermissao.status, 403);
  assert.equal((await listarComunicados(adm, 'TST-VOZ-ADM')).length, 0);

  // ADM confirma para todas as filiais: envia, registra auditoria e
  // entrega só no painel (sem fingir e-mail/celular).
  const enviado = await api('/api/comunicados-filiais/enviar', {
    method: 'POST', token: adm,
    body: { titulo: 'Inventário sábado', mensagem: 'Contagem às 8h em todas as filiais.', confirmado: true, origem: 'voz' }
  });
  assert.equal(enviado.status, 200, JSON.stringify(enviado.json));
  assert.equal(enviado.json.sucesso, true);
  assert.deepEqual(
    enviado.json.comunicado.destinatarios.map(d => d.unidade_id).sort(),
    [filialCuritiba.id, filialPinhais.id].sort());
  assert.equal(enviado.json.comunicado.enviado_por.matricula, 'TST-VOZ-ADM');
  assert.ok(enviado.json.comunicado.criado_em);
  assert.equal(enviado.json.comunicado.auditoria.acao, 'comunicado_filiais_enviado');
  assert.equal(enviado.json.entrega.canal, 'painel');
  assert.equal(enviado.json.entrega.notificacao_externa, 'nao_enviada');

  // Comunicado só para Pinhais não vaza para o gerente de Curitiba.
  const soPinhais = await api('/api/comunicados-filiais/enviar', {
    method: 'POST', token: adm,
    body: { titulo: 'Só Pinhais', mensagem: 'Não mostrar em Curitiba.', unidade_ids: [filialPinhais.id], confirmado: true }
  });
  assert.equal(soPinhais.json.sucesso, true, JSON.stringify(soPinhais.json));
  const caixaGerente = await api('/api/comunicados-filiais', { token: gerente });
  assert.equal(caixaGerente.status, 200, JSON.stringify(caixaGerente.json));
  assert.deepEqual(caixaGerente.json.comunicados.map(c => c.titulo), ['Inventário sábado']);
  const caixaAdm = await listarComunicados(adm, 'TST-VOZ-ADM');
  assert.equal(caixaAdm.length, 2);
  assert.ok(caixaAdm.some(c => c.titulo === 'Inventário sábado' && c.destinatarios.some(d => d.unidade_id === filialCuritiba.id)));

  // Título/texto vazios com confirmação: recusado, nada grava.
  const vazio = await api('/api/comunicados-filiais/enviar', {
    method: 'POST', token: adm,
    body: { titulo: '', mensagem: '', confirmado: true }
  });
  assert.equal(vazio.status, 400);
  assert.equal((await listarComunicados(adm, 'TST-VOZ-ADM')).length, 2);
});
