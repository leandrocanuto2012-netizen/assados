'use strict';
/**
 * Conector IA de ponta a ponta, só com empresas fictícias locais:
 * ADM cria 2 conectores nomeados (chave mostrada uma vez, lista sem
 * hash), leitura com escopo 200, sem escopo 403, sem chave/errada
 * 401, isolamento entre empresas, funcionário comum não gerencia,
 * revogar UMA (a outra segue), revogar TODOS (nenhuma funciona),
 * auditoria completa e persistência após restart.
 * Executar: node --test testes/conector-ia-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-conector-ia-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credencial sintética local, não é valor real.
const SENHA = 'teste-conector-123';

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
  logs = '';
  const env = {
    ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false',
    SUPABASE_URL: '', SUPABASE_KEY: ''
  };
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

async function api(caminho, { method = 'GET', body, token, chave, bearer } = {}) {
  const h = {};
  if (token) h.Authorization = 'Bearer ' + token;
  if (chave !== undefined) h['X-Api-Key'] = chave;
  if (bearer !== undefined) h.Authorization = 'Bearer ' + bearer;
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

async function criarEmpresa(nome, matricula) {
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA, plano: 'completo' }
  });
  assert.equal(cadastro.status, 201, 'cadastro ' + nome + ': ' + JSON.stringify(cadastro.json));
  const sessao = await login(matricula, nome);
  // Fora de 07:00-19:00 funcionário só entra com código de liberação
  // (regra certa); desliga o horário nesta empresa de teste, como
  // agente/comprovantes/recrutamento fazem, sem mudar a regra.
  const horario = await api('/api/ti/horario-acesso', { method: 'POST', token: sessao.token, body: { ativo: false, inicio: '07:00', fim: '19:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  assert.equal(horario.json.sucesso, true, JSON.stringify(horario.json));
  return { empresaId: cadastro.json.empresa.id, token: sessao.token };
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('conector IA: criar 2, escopos, isolamento, revogar uma, revogar todos, auditoria, restart', async () => {
  await subir();
  const a = await criarEmpresa('Empresa Conector A', 'TST-CON-ADM-A');
  const b = await criarEmpresa('Empresa Conector B', 'TST-CON-ADM-B');

  // OpenAPI público (contrato, sem dados); dados sem chave = 401.
  let r = await api('/api/conector/v1/openapi.json');
  assert.equal(r.status, 200);
  assert.ok(r.json.paths['/api/conector/v1/resumo']);
  assert.equal((await api('/api/conector/v1/resumo')).status, 401, 'sem chave');
  assert.equal((await api('/api/conector/v1/resumo', { chave: 'lca_000000000000_' + 'x'.repeat(43) })).status, 401, 'chave desconhecida');
  assert.equal((await api('/api/conector/v1/resumo', { chave: 'lixo' })).status, 401, 'formato inválido');

  // Gestão exige sessão de ADM da própria empresa.
  assert.equal((await api('/api/conector-ia')).status, 401, 'lista sem sessão');
  const unidadesA = await api('/api/unidades', { token: a.token });
  const unidadeA = (unidadesA.json.unidades || unidadesA.json || [])[0];
  const criarComum = await api('/api/funcionarios/salvar', {
    method: 'POST', token: a.token,
    body: { matricula: 'TST-CON-COMUM-A', nome: 'Comum A', cargo: 'Atendente', role: 'atendente', nivel_permissao: 3, unidade_id: unidadeA.id, unidade_tipo: 'matriz', senha: SENHA, status: 'ATIVO' }
  });
  assert.equal(criarComum.json.sucesso, true, JSON.stringify(criarComum.json));
  const comum = await login('TST-CON-COMUM-A', 'Empresa Conector A');
  assert.equal((await api('/api/conector-ia', { token: comum.token })).status, 403, 'comum não lista');
  assert.equal((await api('/api/conector-ia/chaves', { method: 'POST', token: comum.token, body: { nome: 'X', escopos: ['vendas'] } })).status, 403, 'comum não cria');

  // Validação: sem nome / sem escopo / escopo inválido = 400.
  assert.equal((await api('/api/conector-ia/chaves', { method: 'POST', token: a.token, body: { escopos: ['vendas'] } })).status, 400);
  assert.equal((await api('/api/conector-ia/chaves', { method: 'POST', token: a.token, body: { nome: 'X', escopos: [] } })).status, 400);
  assert.equal((await api('/api/conector-ia/chaves', { method: 'POST', token: a.token, body: { nome: 'X', escopos: ['admin'] } })).status, 400);

  // Cria 2 conectores nomeados na empresa A.
  const c1 = await api('/api/conector-ia/chaves', { method: 'POST', token: a.token, body: { nome: 'IA de vendas', escopos: ['vendas'] } });
  assert.equal(c1.status, 201, JSON.stringify(c1.json));
  assert.match(c1.json.chave, /^lca_[0-9a-f]{12}_/);
  assert.ok(!('hash' in c1.json.registro));
  const c2 = await api('/api/conector-ia/chaves', { method: 'POST', token: a.token, body: { nome: 'Relatório completo', escopos: ['resumo_financeiro', 'estoque', 'contas'] } });
  assert.equal(c2.status, 201, JSON.stringify(c2.json));
  assert.notEqual(c1.json.chave, c2.json.chave);

  // Lista: 2 conectores com nome/escopos/estado, sem hash nem chave.
  r = await api('/api/conector-ia', { token: a.token });
  assert.equal(r.status, 200);
  assert.equal(r.json.conector.chaves.length, 2);
  assert.ok(r.json.conector.chaves.every(k => k.nome && k.escopos.length && k.criada_em && k.revogada === false && !('hash' in k)));
  assert.ok(!JSON.stringify(r.json).includes(c1.json.chave) && !JSON.stringify(r.json).includes(c2.json.chave),
    'chave em texto puro não volta na lista');
  assert.equal(r.json.conector.webhooks_disponivel, true);
  assert.ok(r.json.conector.eventos_webhook.some(e => e.id === 'venda_realizada'));

  // Isolamento: B não vê os conectores de A e não revoga o de A.
  r = await api('/api/conector-ia', { token: b.token });
  assert.equal(r.json.conector.chaves.length, 0, 'B sem conectores');
  assert.equal((await api(`/api/conector-ia/chaves/${c1.json.registro.id}/revogar`, { method: 'POST', token: b.token, body: {} })).status, 404,
    'ADM de B não revoga conector de A');

  // Leitura com escopo: quem-sou identifica a empresa A; vendas 200
  // pela chave 1 (X-Api-Key e Bearer); resumo 403 na chave 1 e 200
  // na chave 2; estoque/contas 200 na chave 2.
  r = await api('/api/conector/v1/quem-sou', { chave: c1.json.chave });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.empresa.id, a.empresaId);
  assert.deepEqual(r.json.conector.escopos, ['vendas']);
  // Agente desligado (padrão) bloqueia a leitura mesmo com escopo;
  // ADM liga o interruptor na Carteira e a chave volta a ler.
  const desligado = await api('/api/conector/v1/vendas', { chave: c1.json.chave });
  assert.equal(desligado.status, 403, JSON.stringify(desligado.json));
  assert.equal(desligado.json.agente_desligado, true);
  const ligou = await api('/api/carteira/agente', { method: 'POST', token: a.token, body: { ligado: true } });
  assert.equal(ligou.json.agente.ligado, true, JSON.stringify(ligou.json));
  assert.equal((await api('/api/conector/v1/vendas', { chave: c1.json.chave })).status, 200);
  assert.equal((await api('/api/conector/v1/vendas', { bearer: c1.json.chave })).status, 200, 'Bearer também vale');
  assert.equal((await api('/api/conector/v1/resumo', { chave: c1.json.chave })).status, 403, 'sem escopo resumo');
  r = await api('/api/conector/v1/resumo', { chave: c2.json.chave });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.empresa.id, a.empresaId);
  assert.ok(r.json.faturamento && r.json.resultado && !r.json.estoque, 'fatia do escopo');
  assert.equal((await api('/api/conector/v1/estoque', { chave: c2.json.chave })).status, 200);
  assert.equal((await api('/api/conector/v1/contas', { chave: c2.json.chave })).status, 200);
  // Chave certa com segredo trocado = 401.
  assert.equal((await api('/api/conector/v1/vendas', { chave: c1.json.chave.slice(0, -1) + 'x' })).status, 401);

  // Revogar UMA: ela cai na hora (401), a outra segue funcionando.
  r = await api(`/api/conector-ia/chaves/${c1.json.registro.id}/revogar`, { method: 'POST', token: a.token, body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.registro.revogada, true);
  assert.equal((await api('/api/conector/v1/vendas', { chave: c1.json.chave })).status, 401, 'revogada = 401 imediato');
  assert.equal((await api('/api/conector/v1/resumo', { chave: c2.json.chave })).status, 200, 'outra segue');
  // Revogar de novo é idempotente.
  r = await api(`/api/conector-ia/chaves/${c1.json.registro.id}/revogar`, { method: 'POST', token: a.token, body: {} });
  assert.equal(r.json.ja_revogada, true);

  // Revogar TODOS: nenhuma funciona.
  r = await api('/api/conector-ia/chaves/revogar-todas', { method: 'POST', token: a.token, body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.revogadas, 1, 'só a segunda estava ativa');
  assert.equal((await api('/api/conector/v1/resumo', { chave: c2.json.chave })).status, 401, 'todas revogadas');
  assert.equal((await api('/api/conector/v1/quem-sou', { chave: c2.json.chave })).status, 401);

  // Auditoria: criação, leituras ok/negadas, revogações com quem.
  r = await api('/api/conector-ia', { token: a.token });
  const auditoria = r.json.conector.auditoria;
  const resultados = auditoria.map(x => x.resultado);
  for (const esperado of ['criou_chave', 'ok', 'negado_escopo', 'negado_revogada', 'revogou_chave', 'revogou_todas']) {
    assert.ok(resultados.includes(esperado), 'auditoria tem ' + esperado + ': ' + resultados.join(','));
  }
  assert.ok(auditoria.filter(x => x.tipo === 'gestao').every(x => x.por && x.por.matricula === 'TST-CON-ADM-A'),
    'gestão auditada com quem fez');
  assert.ok(!JSON.stringify(auditoria).includes(c1.json.chave), 'auditoria sem a chave');
  assert.ok(r.json.conector.chaves.every(k => k.revogada), 'lista mostra revogadas');
  assert.ok(r.json.conector.chaves.some(k => k.ultimo_uso_em), 'último uso registrado');

  // Tela no dashboard: menu + revogar todos presentes.
  const dash = fs.readFileSync(path.join(RAIZ, 'public', 'dashboard.html'), 'utf8');
  assert.ok(dash.includes('Integrações / Conector IA'), 'menu da tela');
  assert.ok(dash.includes('Revogar TODOS os conectores'), 'botão revogar todos');

  // Persistência: cria uma nova, reinicia, ela continua valendo e a
  // lista/auditoria sobrevivem.
  const c3 = await api('/api/conector-ia/chaves', { method: 'POST', token: a.token, body: { nome: 'Pós-restart', escopos: ['vendas'] } });
  assert.equal(c3.status, 201);

  // ===== Acesso por funcionário liberado pelo ADM =====
  // Sem liberação: acesso=false e gestão 403 (já conferido acima).
  r = await api('/api/conector-ia/acesso', { token: comum.token });
  assert.deepEqual({ acesso: r.json.acesso, eh_adm: r.json.eh_adm }, { acesso: false, eh_adm: false });
  r = await api('/api/conector-ia', { token: a.token });
  const funcComum = r.json.conector.funcionarios.find(f => f.matricula === 'TST-CON-COMUM-A');
  assert.ok(funcComum && !funcComum.eh_adm, 'funcionário listado para o ADM liberar');
  // Funcionário não libera a si mesmo; ADM libera com teto vendas.
  assert.equal((await api('/api/conector-ia/liberacoes', {
    method: 'POST', token: comum.token,
    body: { funcionario_id: funcComum.id, pode_gerar: true, escopos: ['contas'] }
  })).status, 403, 'funcionário não se libera');
  r = await api('/api/conector-ia/liberacoes', {
    method: 'POST', token: a.token,
    body: { funcionario_id: funcComum.id, pode_gerar: true, pode_usar: true, pode_revogar: true, escopos: ['vendas'] }
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.liberacao.pode_revogar_todos, false);
  // Liberado: acesso=true, lista só o dele (vazia), gera dentro do
  // teto, escopo acima do teto = 403, lê com a chave dele.
  r = await api('/api/conector-ia/acesso', { token: comum.token });
  assert.equal(r.json.acesso, true);
  r = await api('/api/conector-ia', { token: comum.token });
  assert.equal(r.status, 200);
  assert.equal(r.json.conector.chaves.length, 0, 'não vê conectores do ADM');
  assert.deepEqual(r.json.conector.escopos_disponiveis.map(e => e.id), ['vendas'], 'escopos = teto');
  const cFunc = await api('/api/conector-ia/chaves', { method: 'POST', token: comum.token, body: { nome: 'IA do funcionário', escopos: ['vendas'] } });
  assert.equal(cFunc.status, 201, JSON.stringify(cFunc.json));
  assert.equal(cFunc.json.registro.dono.matricula, 'TST-CON-COMUM-A', 'chave vinculada ao funcionário');
  assert.equal((await api('/api/conector-ia/chaves', { method: 'POST', token: comum.token, body: { nome: 'Acima do teto', escopos: ['contas'] } })).status, 403, 'acima do teto negado');
  assert.equal((await api('/api/conector/v1/vendas', { chave: cFunc.json.chave })).status, 200, 'lê dentro do teto');
  assert.equal((await api('/api/conector/v1/contas', { chave: cFunc.json.chave })).status, 403);
  // Não revoga conector do ADM nem revoga todos sem a permissão.
  assert.equal((await api(`/api/conector-ia/chaves/${c3.json.registro.id}/revogar`, { method: 'POST', token: comum.token, body: {} })).status, 403, 'não revoga do ADM');
  assert.equal((await api('/api/conector-ia/chaves/revogar-todas', { method: 'POST', token: comum.token, body: {} })).status, 403, 'sem pode_revogar_todos');
  // ADM revoga a liberação: corta na hora (mesma sessão) e a chave
  // do funcionário cai; a do ADM segue.
  r = await api(`/api/conector-ia/liberacoes/${funcComum.id}/revogar`, { method: 'POST', token: a.token, body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.chaves_revogadas, 1);
  assert.equal((await api('/api/conector-ia', { token: comum.token })).status, 403, 'cortado na hora, sessão aberta');
  assert.equal((await api('/api/conector/v1/vendas', { chave: cFunc.json.chave })).status, 401, 'chave do funcionário revogada junto');
  assert.equal((await api('/api/conector/v1/vendas', { chave: c3.json.chave })).status, 200, 'chave do ADM segue');
  r = await api('/api/conector-ia', { token: a.token });
  const resultadosFunc = r.json.conector.auditoria.map(x => x.resultado);
  assert.ok(resultadosFunc.includes('liberou_funcionario') && resultadosFunc.includes('revogou_funcionario'),
    'auditoria de liberação/revogação do funcionário');
  await parar();
  await subir();
  assert.equal((await api('/api/conector/v1/vendas', { chave: c3.json.chave })).status, 200, 'chave sobrevive a restart');
  const sessaoA = await login('TST-CON-ADM-A', 'Empresa Conector A');
  r = await api('/api/conector-ia', { token: sessaoA.token });
  assert.equal(r.json.conector.chaves.length, 4);
  assert.ok(r.json.conector.auditoria.length >= auditoria.length);
  const comumDepois = await login('TST-CON-COMUM-A', 'Empresa Conector A');
  assert.equal((await api('/api/conector-ia', { token: comumDepois.token })).status, 403, 'revogação do funcionário sobrevive a restart');
});
