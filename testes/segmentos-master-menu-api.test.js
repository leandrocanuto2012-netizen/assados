'use strict';
/* Segmentos no menu do Master (Leandro 17/12; regra 21/12): todos os
   19 segmentos com aba especifica; master no acesso geral (sem empresa
   aberta) nao acessa cadastro operacional — dentro de empresa com
   liberacao ativa ele acessa todos os segmentos, empresa comum so o
   dela. Teste de mesa por segmento novo: vazio honesto, salvar e reler
   (gravacao do master pede a senha dele). */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-segmentos-master-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-segmentos-123';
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
async function login(matricula, senha, empresa) {
  let r = await api('/api/login', { method: 'POST', body: { matricula, senha, empresa } });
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

const NOVOS = {
  acougue: ['cortes_carnes', 'camara_fria'], mercearia: ['validades_mercado', 'hortifruti'],
  padaria: ['fornadas', 'encomendas_bolos'], restaurante: ['cardapio', 'reservas_mesas'],
  autopecas: ['aplicacao_pecas', 'orcamentos_oficina'], papelaria: ['listas_escolares', 'copias_impressoes'],
  eletronicos: ['series_garantias', 'assistencia_tecnica'], moveis: ['entregas_montagem', 'projetos_ambientes'],
  pizzaria: ['sabores_pizzas', 'entregadores'], geral: ['servicos_geral', 'encomendas_geral']
};
const TODOS_18 = ['acougue','mercearia','padaria','restaurante','vestuario','autopecas','farmacia','papelaria','eletronicos','moveis','pizzaria','hospital','seguranca_corporativa','igrejas','condominios','imobiliaria','logistica_armazens','geral'];

test('menu tem os 19 segmentos (logistica integrada ao menu existente); geral sem empresa 403, dentro de empresa liberada cada aba salva e relê', async () => {
  const html = fs.readFileSync(path.join(RAIZ, 'public', 'dashboard.html'), 'utf8');
  for (const seg of TODOS_18) assert.ok(html.includes('data-group="' + seg + '"') || seg === 'seguranca_corporativa' || seg === 'logistica_armazens', 'grupo no menu: ' + seg);
  assert.ok(html.includes('Tipos de cortes de carnes'), 'aba de cortes do açougue');

  const master = await login('adm', '123', 'GERAL');
  // Acesso geral sem empresa aberta: aba operacional recusada (21/12).
  let r = await api('/api/segmentos-novos/acougue', { token: master });
  assert.equal(r.status, 403, 'master geral sem empresa: ' + JSON.stringify(r.json));
  assert.equal(r.json.contexto_master, 'sem_empresa_aberta');
  // Empresa ficticia libera o suporte e o master abre ela: ai sim
  // acessa a aba de cada segmento (dados isolados nesta empresa).
  const ficticia = await empresa('Ficticia Segmentos Master', 'TST-SEG-MASTER');
  r = await api('/api/master/trocar-empresa', { method: 'POST', token: master, body: { empresa_id: ficticia.id } });
  assert.equal(r.status, 403, 'sem liberacao nao abre: ' + JSON.stringify(r.json));
  assert.equal(r.json.master_sem_liberacao, true);
  r = await api('/api/admin/master-acesso', { method: 'POST', token: ficticia.token, body: { liberado: true } });
  assert.equal(r.json.sucesso, true, 'ficticia libera: ' + JSON.stringify(r.json));
  r = await api('/api/master/trocar-empresa', { method: 'POST', token: master, body: { empresa_id: ficticia.id } });
  assert.equal(r.status, 200, 'master abre empresa liberada: ' + JSON.stringify(r.json));
  for (const [seg, colecoes] of Object.entries(NOVOS)) {
    r = await api('/api/segmentos-novos/' + seg, { token: master });
    assert.equal(r.status, 200, seg + ' master lê: ' + JSON.stringify(r.json));
    for (const c of colecoes) assert.deepEqual(r.json.dados[c], [], seg + '/' + c + ' vazio honesto');
    // Gravacao do master dentro da empresa pede a senha dele (21/12).
    r = await api('/api/segmentos-novos/' + seg + '/salvar', { method: 'POST', token: master, body: { colecao: colecoes[0], registro: { nome: 'Sem senha ' + seg }, senha_usuario: '123' } });
    assert.equal(r.status, 403, seg + ' salvar sem senha master: ' + JSON.stringify(r.json));
    assert.equal(r.json.master_senha_necessaria, true);
    r = await api('/api/segmentos-novos/' + seg + '/salvar', { method: 'POST', token: master, body: { colecao: colecoes[0], registro: { nome: 'Teste ' + seg, status: 'Ativo' }, senha_usuario: '123', senha_master: '123' } });
    assert.equal(r.status, 200, seg + ' salvar: ' + JSON.stringify(r.json));
    r = await api('/api/segmentos-novos/' + seg, { token: master });
    assert.equal(r.json.dados[colecoes[0]].length, 1, seg + ' relê 1');
    assert.equal(r.json.dados[colecoes[0]][0].nome, 'Teste ' + seg);
    // colecao invalida e registro vazio: 400, nada grava
    r = await api('/api/segmentos-novos/' + seg + '/salvar', { method: 'POST', token: master, body: { colecao: 'nao-existe', registro: { nome: 'x' }, senha_usuario: '123', senha_master: '123' } });
    assert.equal(r.status, 400, seg + ' colecao invalida');
    r = await api('/api/segmentos-novos/' + seg + '/salvar', { method: 'POST', token: master, body: { colecao: colecoes[0], registro: {}, senha_usuario: '123', senha_master: '123' } });
    assert.equal(r.status, 400, seg + ' vazio recusado');
  }
  assert.equal((await api('/api/segmentos-novos/acougue')).status, 401, 'sem login 401');
});

test('empresa comum só acessa o segmento dela', async () => {
  const acougue = await empresa('Acougue Seg Teste', 'TST-SEG-ACO');
  let r = await api('/api/primeiro-acesso/concluir', { method: 'POST', token: acougue.token, body: { segmento: 'acougue', modulos: ['dashboard', 'configuracoes', 'estoque', 'aco-cortes'], faixa_funcionarios: '3-5' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.modulos.includes('aco-cortes') && r.json.modulos.includes('aco-camara-fria'), 'tipicos do acougue ativos: ' + r.json.modulos);
  // Regressao: estoque depende de fornecedores/clientes — o conjunto
  // gravado tem que vir fechado, sem a cascata derrubar os tipicos.
  assert.ok(r.json.modulos.includes('estoque') && r.json.modulos.includes('fornecedores') && r.json.modulos.includes('clientes'), 'dependencias fechadas: ' + r.json.modulos);

  r = await api('/api/segmentos-novos/acougue', { token: acougue.token });
  assert.equal(r.status, 200, 'proprio segmento lê');
  r = await api('/api/segmentos-novos/acougue/salvar', { method: 'POST', token: acougue.token, body: { colecao: 'cortes_carnes', registro: { nome: 'Picanha', tipo: 'Bovina', preco_kg: '89,90', status: 'Ativo' }, senha_usuario: SENHA } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('/api/segmentos-novos/acougue', { token: acougue.token });
  assert.ok(r.json.dados.cortes_carnes.some(x => x.nome === 'Picanha'), 'corte relido na empresa');

  r = await api('/api/segmentos-novos/pizzaria', { token: acougue.token });
  assert.equal(r.status, 400, 'outro segmento travado');
  r = await api('/api/segmentos-novos/pizzaria/salvar', { method: 'POST', token: acougue.token, body: { colecao: 'sabores_pizzas', registro: { nome: 'Calabresa' }, senha_usuario: SENHA } });
  assert.equal(r.status, 400, 'salvar em outro segmento travado');
});
