/**
 * Montar meu painel por usuario (Leandro 23/12/2026): gerente e demais
 * usuarios escolhem os botoes/atalhos do proprio dashboard, em todos
 * os segmentos; cada um o seu, salvo no servidor por empresa+matricula;
 * so item com permissao entra (servidor descarta o resto); restaurar
 * volta ao padrao do cargo; ADM fica sempre com o padrao nosso.
 * Executar: node --test testes/painel-usuario-montar-api.test.js
 */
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
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-painel-usuario-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-painel-123';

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

test('front: botao Montar meu painel, restaurar/cancelar, vazio honesto, ADM padrao, 18 segmentos', () => {
  const html = fs.readFileSync(path.join(RAIZ, 'public', 'dashboard.html'), 'utf8');
  // Botao claro no dashboard do usuario e editor em Configuracoes.
  assert.match(html, /Montar meu painel<\/button>/);
  assert.match(html, /function htmlMontarMeuPainel\(todos,visiveis\)/);
  assert.match(html, /onclick="salvarMontagemPainel\(\)"/);
  assert.match(html, /onclick="restaurarMontagemPainel\(\)"[^>]*>.*Restaurar padrão/);
  assert.match(html, /onclick="cancelarMontagemPainel\(\)">Cancelar/);
  assert.match(html, /async function restaurarMontagemPainel\(\)\{[\s\S]*?atalhos_visiveis: null, atalhos_ordem: null/);
  // Catalogo filtrado por perfil+segmento; tile de modulo permitido
  // sem entrada na lista de nomes nao some (ex.: relatorios).
  assert.match(html, /function listaAtalhosPainel\(\)\{[\s\S]*?moduloPermitidoPeloSegmento\(m\)/);
  assert.match(html, /const nomeTile=dados\?dados\[1\]:nomeAtalhoPainel\(t\);/);
  // Sem escolha salva = padrao do cargo (nunca tela vazia de fabrica);
  // escolha vazia mostra estado vazio com caminho para montar.
  assert.match(html, /const visiveis = new Set\(temEscolha \? prefs\.atalhos_visiveis : todos\.map\(t=>t\.id\)\);/);
  assert.match(html, /Nenhum atalho no seu painel/);
  // ADM/master: prefs pessoais nao escondem tile do dashboard padrao.
  assert.match(html, /if\(!ehAdminAtual\(\) && !\(currentUser && currentUser\.master\) && Array\.isArray\(prefs\?\.atalhos_visiveis\)\)/);
  // Editor so para nao-ADM em Configuracoes; ADM ve a tela dele.
  assert.match(html, /if\(!ehAdminAtual\(\)\)\{\s*const editor = await htmlEditorAtalhosConfiguracoes\(\);/);
  // Matriz 18 segmentos: montar painel nao tem trava de segmento; o
  // catalogo e que e pertinente ao segmento/cargo de cada um.
  const srv = fs.readFileSync(path.join(RAIZ, 'server-supabase.js'), 'utf8');
  const iniSeg = srv.indexOf('const SEGMENTOS_EMPRESA');
  const blocoSeg = srv.slice(iniSeg, srv.indexOf('};', iniSeg));
  const segmentos = [...blocoSeg.matchAll(/^\s{2}(\w+):/gm)].map(m => m[1]);
  assert.equal(segmentos.length, 18, '18 segmentos: ' + segmentos.join(','));
  assert.ok(!/segmento/i.test(html.slice(html.indexOf('function htmlMontarMeuPainel'), html.indexOf('function htmlPlanoFundoUsuario'))), 'editor sem trava de segmento');
});

test('gerente escolhe poucos, operador nao afeta, sem permissao descartado, restaurar, ADM padrao', async () => {
  const a = await criarEmpresa('Empresa Painel Logistica', 'TST-PAINEL-ADM-A', 'logistica_armazens');
  const b = await criarEmpresa('Empresa Painel Restaurante', 'TST-PAINEL-ADM-B', 'restaurante');
  const gerente = await criarUsuario(a.token, 'Empresa Painel Logistica', 'TST-PAINEL-GER-A', 'gerente', 5);
  const operador = await criarUsuario(a.token, 'Empresa Painel Logistica', 'TST-PAINEL-OPE-A', 'operador-logistico', 3);
  const gerenteB = await criarUsuario(b.token, 'Empresa Painel Restaurante', 'TST-PAINEL-GER-B', 'gerente', 5);

  // Usuario novo: sem escolha salva (padrao do cargo na tela).
  let r = await api('/api/usuario/painel-prefs', { token: gerente.token });
  assert.equal(r.status, 200);
  assert.ok(!r.json.prefs || r.json.prefs.atalhos_visiveis === null, 'sem escolha = padrao');

  // Gerente escolhe poucos botoes; id sem permissao (permissoes, so-ADM)
  // e duplicado sao descartados no servidor, nao so escondidos.
  r = await api('/api/usuario/painel-prefs', { method: 'POST', token: gerente.token, body: { atalhos_visiveis: ['estoque-wms', 'tesouraria', 'relatorios', 'permissoes', 'estoque-wms', 'modulo-inventado'], atalhos_ordem: ['tesouraria', 'estoque-wms', 'relatorios'] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.prefs.atalhos_visiveis, ['estoque-wms', 'tesouraria', 'relatorios']);
  assert.deepEqual(r.json.prefs.atalhos_ordem, ['tesouraria', 'estoque-wms', 'relatorios']);

  // Relendo (religar a sessao le do servidor): continua so os escolhidos.
  r = await api('/api/usuario/painel-prefs', { token: gerente.token });
  assert.deepEqual(r.json.prefs.atalhos_visiveis, ['estoque-wms', 'tesouraria', 'relatorios']);

  // Operador monta o dele diferente; nao afeta o gerente nem vaza.
  r = await api('/api/usuario/painel-prefs', { method: 'POST', token: operador.token, body: { atalhos_visiveis: ['estoque-wms', 'logarm-etiquetas', 'tesouraria'], atalhos_ordem: ['logarm-etiquetas', 'estoque-wms'] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.prefs.atalhos_visiveis, ['estoque-wms', 'logarm-etiquetas'], 'operador sem tesouraria: descartado');
  r = await api('/api/usuario/painel-prefs', { token: gerente.token });
  assert.deepEqual(r.json.prefs.atalhos_visiveis, ['estoque-wms', 'tesouraria', 'relatorios'], 'gerente intacto');
  // Outra empresa, mesmo cargo: nada vazou.
  r = await api('/api/usuario/painel-prefs', { token: gerenteB.token });
  assert.ok(!r.json.prefs || r.json.prefs.atalhos_visiveis === null, 'empresa B sem escolha do A');

  // Item sem permissao nao abre: operacional barrado na tesouraria.
  r = await api('/api/tesouraria', { token: operador.token });
  assert.equal(r.status, 403, 'tesouraria do operador: ' + r.status);

  // Tipo errado recusa sem gravar por cima da escolha boa.
  r = await api('/api/usuario/painel-prefs', { method: 'POST', token: gerente.token, body: { atalhos_visiveis: 'estoque-wms' } });
  assert.equal(r.status, 400);
  r = await api('/api/usuario/painel-prefs', { token: gerente.token });
  assert.deepEqual(r.json.prefs.atalhos_visiveis, ['estoque-wms', 'tesouraria', 'relatorios']);

  // ADM: padrao nosso sempre — montar painel pessoal e recusado.
  r = await api('/api/usuario/painel-prefs', { method: 'POST', token: a.token, body: { atalhos_visiveis: ['caixa'], atalhos_ordem: ['caixa'] } });
  assert.equal(r.status, 403, JSON.stringify(r.json));

  // Restaurar padrao: null volta ao padrao do cargo/segmento.
  r = await api('/api/usuario/painel-prefs', { method: 'POST', token: gerente.token, body: { atalhos_visiveis: null, atalhos_ordem: null } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.prefs.atalhos_visiveis, null);
  assert.deepEqual(r.json.prefs.atalhos_ordem, []);
});
