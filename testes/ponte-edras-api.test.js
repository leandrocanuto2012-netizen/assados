'use strict';
/**
 * Ponte EDRAS 360° de ponta a ponta, só com empresas fictícias locais:
 * sem PONTE_EDRAS_SECRET -> 503; com segredo: errado/ausente -> 401,
 * sem opt-in -> 403, ADM autoriza -> 200 com o resumo do contrato,
 * revoga -> 403 na hora; funcionário comum não autoriza; ADM de uma
 * empresa não mexe na outra; auditoria das leituras visível ao ADM;
 * autorização sobrevive a restart (configuracoes_sistema/arquivo).
 * Executar: node --test testes/ponte-edras-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-ponte-edras-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais/segredo sintéticos locais, não são valores reais.
const SENHA = 'teste-ponte-123';
const SEGREDO = 'segredo-ponte-teste-local';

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

async function subir(extras) {
  logs = '';
  const env = {
    ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false',
    SUPABASE_URL: '', SUPABASE_KEY: '',
    ...(extras || {})
  };
  if (!extras || !('PONTE_EDRAS_SECRET' in extras)) delete env.PONTE_EDRAS_SECRET;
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

async function api(caminho, { method = 'GET', body, token, segredo } = {}) {
  const h = {};
  if (token) h.Authorization = 'Bearer ' + token;
  if (segredo !== undefined) h['X-Ponte-Secret'] = segredo;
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

test('ponte EDRAS: 503 sem segredo, 401/403/200 com segredo, revogar e isolamento', async () => {
  // ===== Sem PONTE_EDRAS_SECRET: ponte desligada (503), opt-in já funciona =====
  await subir({});
  const a = await criarEmpresa('Empresa Ponte A', 'TST-PONTE-ADM-A');
  const b = await criarEmpresa('Empresa Ponte B', 'TST-PONTE-ADM-B');

  let r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`, { segredo: 'qualquer' });
  assert.equal(r.status, 503);
  assert.equal(r.json.erro, 'Ponte EDRAS não configurada');
  // Estado mínimo (selo do EDRAS) sem segredo no servidor: 503 também.
  r = await api(`/api/ponte-edras/estado?empresa_id=${a.empresaId}`, { segredo: 'qualquer' });
  assert.equal(r.status, 503);
  // Selo do painel sem opt-in: vermelho (ligado=false).
  r = await api('/api/ponte-edras/ecossistema', { token: a.token });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(
    { mostrar: r.json.ecossistema.mostrar, ligado: r.json.ecossistema.ligado, autorizado: r.json.ecossistema.autorizado, motivo: r.json.ecossistema.motivo },
    { mostrar: true, ligado: false, autorizado: false, motivo: 'sem_autorizacao' });
  // Plano junto ao selo: empresa nova no trial com plano escolhido.
  assert.equal(r.json.ecossistema.plano.nome, 'Completo');
  assert.equal(r.json.ecossistema.plano.situacao, 'trial');
  assert.equal(r.json.ecossistema.plano.preco_formatado, 'R$ 149,90');
  assert.match(r.json.ecossistema.plano.expira_em, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(r.json.ecossistema.plano.dias_restantes >= 28 && r.json.ecossistema.plano.dias_restantes <= 30,
    'dias do trial: ' + r.json.ecossistema.plano.dias_restantes);
  assert.equal((await api('/api/ponte-edras/ecossistema')).status, 401, 'selo sem sessão');

  r = await api('/api/ponte-edras/autorizacao', { token: a.token });
  assert.equal(r.status, 200);
  assert.equal(r.json.autorizacao.autorizado, false);
  assert.equal(r.json.autorizacao.ponte_configurada, false);

  // Dado real da empresa A: 1 cliente ativo (entra no resumo depois).
  const cliente = await api('/api/clientes/salvar', {
    method: 'POST', token: a.token, body: { nome: 'Cliente Ponte Teste' }
  });
  assert.equal(cliente.json.sucesso, true, JSON.stringify(cliente.json));

  // Funcionário comum não autoriza nem lê o cartão.
  const unidadesA = await api('/api/unidades', { token: a.token });
  const unidadeA = (unidadesA.json.unidades || unidadesA.json || [])[0];
  const criarComum = await api('/api/funcionarios/salvar', {
    method: 'POST', token: a.token,
    body: { matricula: 'TST-PONTE-COMUM-A', nome: 'Comum A', cargo: 'Atendente', role: 'atendente', nivel_permissao: 3, unidade_id: unidadeA.id, unidade_tipo: 'matriz', senha: SENHA, status: 'ATIVO' }
  });
  assert.equal(criarComum.json.sucesso, true, JSON.stringify(criarComum.json));
  const comum = await login('TST-PONTE-COMUM-A', 'Empresa Ponte A');
  assert.equal((await api('/api/ponte-edras/autorizacao', { token: comum.token })).status, 403);
  assert.equal((await api('/api/ponte-edras/autorizacao', { method: 'POST', token: comum.token, body: { autorizar: true } })).status, 403);
  // Mas o selo do ecossistema o comum lê (só booleanos, sem histórico).
  r = await api('/api/ponte-edras/ecossistema', { token: comum.token });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ecossistema.ligado, false);
  assert.ok(!('historico' in r.json.ecossistema) && !('autorizado_por' in r.json.ecossistema));
  // Sem sessão também não.
  assert.equal((await api('/api/ponte-edras/autorizacao')).status, 401);
  // Corpo inválido do ADM = 400 claro.
  assert.equal((await api('/api/ponte-edras/autorizacao', { method: 'POST', token: a.token, body: { autorizar: 'sim' } })).status, 400);

  // Erro de comunicação nunca vira verde falso: B autoriza SEM
  // segredo no servidor -> selo continua vermelho
  // (ponte_nao_configurada) e o estado responde 503. O histórico
  // registra autorizou/revogou mesmo assim.
  r = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: b.token, body: { autorizar: true } });
  assert.equal(r.json.autorizacao.autorizado, true);
  r = await api('/api/ponte-edras/ecossistema', { token: b.token });
  assert.deepEqual(
    { ligado: r.json.ecossistema.ligado, autorizado: r.json.ecossistema.autorizado, motivo: r.json.ecossistema.motivo, ponte: r.json.ecossistema.ponte_configurada },
    { ligado: false, autorizado: true, motivo: 'ponte_nao_configurada', ponte: false });
  assert.equal((await api(`/api/ponte-edras/estado?empresa_id=${b.empresaId}`, { segredo: 'qualquer' })).status, 503);
  r = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: b.token, body: { autorizar: false } });
  assert.deepEqual(r.json.autorizacao.historico.map(h => h.acao), ['revogou', 'autorizou'], 'histórico gravado (mais recente primeiro)');

  await parar();

  // ===== Com segredo: 401 sem/errado, 403 sem opt-in, 200 autorizado =====
  await subir({ PONTE_EDRAS_SECRET: SEGREDO });
  const sessaoA = await login('TST-PONTE-ADM-A', 'Empresa Ponte A');
  a.token = sessaoA.token;
  const sessaoB = await login('TST-PONTE-ADM-B', 'Empresa Ponte B');
  b.token = sessaoB.token;

  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`);
  assert.equal(r.status, 401, 'sem header');
  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`, { segredo: 'errado' });
  assert.equal(r.status, 401, 'segredo errado');
  r = await api('/api/ponte-edras/diagnostico', { segredo: SEGREDO });
  assert.equal(r.status, 400, 'sem empresa_id');
  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`, { segredo: SEGREDO });
  assert.equal(r.status, 403, 'sem opt-in');
  assert.equal(r.json.erro, 'Empresa não autorizou o EDRAS 360°');
  // Empresa inexistente: mesmo 403 (não confirma existência).
  r = await api('/api/ponte-edras/diagnostico?empresa_id=999999', { segredo: SEGREDO });
  assert.equal(r.status, 403);

  // Estado mínimo (contrato do EDRAS): 401 sem/errado (não confirma
  // existência), 400 sem empresa_id, 404 inexistente só com segredo
  // válido, sucesso só { autorizado, autorizado_em }.
  assert.equal((await api(`/api/ponte-edras/estado?empresa_id=${a.empresaId}`)).status, 401, 'estado sem header');
  assert.equal((await api(`/api/ponte-edras/estado?empresa_id=${a.empresaId}`, { segredo: 'errado' })).status, 401, 'estado segredo errado');
  assert.equal((await api('/api/ponte-edras/estado?empresa_id=999999', { segredo: 'errado' })).status, 401, 'sem segredo válido nem 404 sai');
  assert.equal((await api('/api/ponte-edras/estado', { segredo: SEGREDO })).status, 400, 'estado sem empresa_id');
  assert.equal((await api('/api/ponte-edras/estado?empresa_id=2.0', { segredo: SEGREDO })).status, 400, 'estado empresa_id não estrito');
  r = await api(`/api/ponte-edras/estado?empresa_id=${a.empresaId}`, { segredo: SEGREDO });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { autorizado: false, autorizado_em: null }, 'sem opt-in: só autorizado + autorizado_em');
  r = await api('/api/ponte-edras/estado?empresa_id=999999', { segredo: SEGREDO });
  assert.equal(r.status, 404, 'inexistente com segredo válido: 404');

  // ADM de A autoriza (empresa vem da sessão; corpo com empresa_id de
  // B é ignorado — B continua sem opt-in).
  r = await api('/api/ponte-edras/autorizacao', {
    method: 'POST', token: a.token, body: { autorizar: true, empresa_id: b.empresaId }
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.autorizacao.autorizado, true);
  assert.equal(r.json.autorizacao.autorizado_por.matricula, 'TST-PONTE-ADM-A');
  assert.ok(r.json.autorizacao.autorizado_em);
  assert.equal(r.json.autorizacao.historico.length, 1);
  assert.equal(r.json.autorizacao.ponte_configurada, true);

  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${b.empresaId}`, { segredo: SEGREDO });
  assert.equal(r.status, 403, 'B não foi autorizada pelo ADM de A');

  // Autorizado + segredo configurado: estado true e selo VERDE para
  // ADM e funcionário comum de A; B continua vermelho.
  const autorizadoEmA = (await api('/api/ponte-edras/autorizacao', { token: a.token })).json.autorizacao.autorizado_em;
  r = await api(`/api/ponte-edras/estado?empresa_id=${a.empresaId}`, { segredo: SEGREDO });
  assert.deepEqual(r.json, { autorizado: true, autorizado_em: autorizadoEmA }, 'estado autorizado com autorizado_em do opt-in');
  r = await api('/api/ponte-edras/ecossistema', { token: a.token });
  assert.deepEqual(
    { ligado: r.json.ecossistema.ligado, motivo: r.json.ecossistema.motivo, ponte: r.json.ecossistema.ponte_configurada },
    { ligado: true, motivo: 'autorizado', ponte: true }, 'selo verde de A');
  const comum2 = await login('TST-PONTE-COMUM-A', 'Empresa Ponte A');
  r = await api('/api/ponte-edras/ecossistema', { token: comum2.token });
  assert.equal(r.json.ecossistema.ligado, true, 'selo verde também para o comum');
  r = await api('/api/ponte-edras/ecossistema', { token: b.token });
  assert.equal(r.json.ecossistema.ligado, false, 'B segue vermelho');
  // Leitura de estado FICA registrada na auditoria (contrato), sem
  // mexer no histórico; tentativa com segredo errado não grava.
  const leiturasAntes = (await api('/api/ponte-edras/autorizacao', { token: a.token })).json.autorizacao.leituras.length;
  await api(`/api/ponte-edras/estado?empresa_id=${a.empresaId}`, { segredo: SEGREDO });
  await api(`/api/ponte-edras/estado?empresa_id=${a.empresaId}`, { segredo: 'errado' });
  const depois = (await api('/api/ponte-edras/autorizacao', { token: a.token })).json.autorizacao;
  assert.equal(depois.leituras.length, leiturasAntes + 1, 'estado grava 1 leitura; segredo errado não grava');
  assert.equal(depois.leituras[0].resultado, 'estado_autorizado', 'leitura de estado rotulada');
  assert.equal(depois.historico.length, 1, 'estado não mexe no histórico');

  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`, { segredo: SEGREDO });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.empresa.id, a.empresaId);
  assert.ok(r.json.autorizado_em);
  assert.ok(r.json.gerado_em);
  assert.ok(r.json.periodo.inicio && r.json.periodo.fim);
  assert.deepEqual(Object.keys(r.json.faturamento).sort(), ['mes_anterior', 'mes_atual', 'total_90d']);
  assert.deepEqual(Object.keys(r.json.resultado).sort(), ['despesas_90d', 'margem_pct', 'receitas_90d', 'resultado_90d']);
  assert.deepEqual(Object.keys(r.json.contas).sort(), ['a_pagar_aberto', 'a_receber_aberto', 'vencidas_qtd', 'vencidas_valor']);
  assert.deepEqual(Object.keys(r.json.estoque).sort(), ['abaixo_minimo_qtd', 'itens', 'valor_estoque']);
  assert.deepEqual(Object.keys(r.json.vendas).sort(), ['qtd_90d', 'ticket_medio']);
  assert.equal(r.json.clientes.ativos_qtd, 1, 'cliente criado na empresa A');
  // Nada de dado pessoal/senha no resumo.
  assert.ok(!JSON.stringify(r.json).includes('Cliente Ponte Teste'));

  // Autorizar de novo é idempotente (não duplica histórico).
  r = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: a.token, body: { autorizar: true } });
  assert.equal(r.json.ja_estava, true);
  assert.equal(r.json.autorizacao.historico.length, 1);

  // Auditoria visível ao ADM: diagnóstico recusado (403) + lido (ok)
  // e leituras de estado (sem/com autorização), mais recente primeiro.
  r = await api('/api/ponte-edras/autorizacao', { token: a.token });
  const resultados = r.json.autorizacao.leituras.map(l => l.resultado);
  assert.ok(resultados.includes('ok') && resultados.includes('sem_autorizacao'), JSON.stringify(resultados));
  assert.ok(resultados.includes('estado_autorizado') && resultados.includes('estado_sem_autorizacao'), JSON.stringify(resultados));

  // ===== Restart: autorização sobrevive =====
  await parar();
  await subir({ PONTE_EDRAS_SECRET: SEGREDO });
  a.token = (await login('TST-PONTE-ADM-A', 'Empresa Ponte A')).token;
  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`, { segredo: SEGREDO });
  assert.equal(r.status, 200, 'autorização sobreviveu ao restart');

  // ===== Revogar: volta a recusar na hora =====
  r = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: a.token, body: { autorizar: false } });
  assert.equal(r.status, 200);
  assert.equal(r.json.autorizacao.autorizado, false);
  assert.equal(r.json.autorizacao.historico.length, 2);
  r = await api(`/api/ponte-edras/diagnostico?empresa_id=${a.empresaId}`, { segredo: SEGREDO });
  assert.equal(r.status, 403, 'revogado recusa na hora');
  // Revogado: estado false e selo volta ao vermelho na hora.
  r = await api(`/api/ponte-edras/estado?empresa_id=${a.empresaId}`, { segredo: SEGREDO });
  assert.deepEqual(r.json, { autorizado: false, autorizado_em: null });
  r = await api('/api/ponte-edras/ecossistema', { token: a.token });
  assert.deepEqual(
    { ligado: r.json.ecossistema.ligado, motivo: r.json.ecossistema.motivo },
    { ligado: false, motivo: 'sem_autorizacao' }, 'selo vermelho após revogar');

  // Empresa 1 sem opt-in: recusada como qualquer outra (nada muda p/ Assados).
  r = await api('/api/ponte-edras/diagnostico?empresa_id=1', { segredo: SEGREDO });
  assert.equal(r.status, 403);
  r = await api('/api/ponte-edras/estado?empresa_id=1', { segredo: SEGREDO });
  assert.deepEqual(r.json, { autorizado: false, autorizado_em: null }, 'Assados sem opt-in: estado false (selo vermelho)');

  // ===== Assinatura bloqueada (modo total): selo vermelho mesmo
  // autorizado, rota do selo liberada na sessão restrita, Assados
  // (empresa 1, isenta, sem opt-in) vermelha como sempre =====
  await parar();
  await subir({
    PONTE_EDRAS_SECRET: SEGREDO,
    ASSINATURA_MODO: 'total',
    PLATAFORMA_ADMIN_MATRICULAS: 'TST-PONTE-ADM-B'
  });
  a.token = (await login('TST-PONTE-ADM-A', 'Empresa Ponte A')).token;
  b.token = (await login('TST-PONTE-ADM-B', 'Empresa Ponte B')).token;
  const comum3 = await login('TST-PONTE-COMUM-A', 'Empresa Ponte A');
  // Assados local (ADM seed da empresa 1; 'adm' virou master): isenta, sem opt-in -> vermelho LcA ERP.
  const adm1 = await api('/api/login', { method: 'POST', body: { nome_empresa: '1', matricula: 'SV-2026-0001', senha: '123' } });
  assert.equal(adm1.status, 200, 'login empresa 1 local');
  r = await api('/api/ponte-edras/ecossistema', { token: adm1.json.token });
  assert.deepEqual(
    { ligado: r.json.ecossistema.ligado, motivo: r.json.ecossistema.motivo, situacao: r.json.ecossistema.assinatura_situacao },
    { ligado: false, motivo: 'sem_autorizacao', situacao: 'isenta' }, 'Assados vermelha, resto igual');
  // Plano da isenta: sem preço e sem vencimento inventado.
  assert.deepEqual(
    { nome: r.json.ecossistema.plano.nome, situacao: r.json.ecossistema.plano.situacao, preco: r.json.ecossistema.plano.preco_formatado, expira: r.json.ecossistema.plano.expira_em },
    { nome: 'Isenta', situacao: 'isenta', preco: null, expira: null }, 'plano isenta sem data');
  // A autoriza (verde) e a plataforma vence a assinatura dela.
  r = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: a.token, body: { autorizar: true } });
  assert.equal(r.json.autorizacao.autorizado, true);
  r = await api('/api/ponte-edras/ecossistema', { token: a.token });
  assert.equal(r.json.ecossistema.ligado, true, 'verde antes de vencer');
  const diaRelativo = (dias) => new Date(Date.now() + dias * 86400000).toISOString().slice(0, 10);
  r = await api(`/api/plataforma/empresas/${a.empresaId}/vencimento`, {
    method: 'POST', token: b.token, body: { vencimento: diaRelativo(-30), motivo: 'teste selo bloqueada' }
  });
  assert.equal(r.json.assinatura.situacao, 'bloqueada', JSON.stringify(r.json));
  // Bloqueio real no modo total (comum 402), mas o selo responde 200
  // vermelho para ADM restrito e comum — nunca verde falso.
  assert.equal((await api('/api/produtos', { token: comum3.token })).status, 402, 'bloqueio total vigente');
  for (const [quem, token] of [['ADM restrito', a.token], ['comum', comum3.token]]) {
    r = await api('/api/ponte-edras/ecossistema', { token });
    assert.equal(r.status, 200, 'selo liberado no bloqueio: ' + quem);
    assert.deepEqual(
      { ligado: r.json.ecossistema.ligado, autorizado: r.json.ecossistema.autorizado, motivo: r.json.ecossistema.motivo },
      { ligado: false, autorizado: true, motivo: 'assinatura_bloqueada' }, 'vermelho por assinatura: ' + quem);
    assert.equal(r.json.ecossistema.plano.situacao, 'bloqueado', 'plano bloqueado: ' + quem);
    assert.equal(r.json.ecossistema.plano.expira_em, diaRelativo(-30), 'data real do vencimento: ' + quem);
  }
  // O opt-in em si não muda com a assinatura: estado segue true
  // (quem combina com a assinatura é o selo de cada lado).
  r = await api(`/api/ponte-edras/estado?empresa_id=${a.empresaId}`, { segredo: SEGREDO });
  assert.equal(r.json.autorizado, true);
  assert.ok(r.json.autorizado_em, 'autorizado_em presente mesmo bloqueada');
  assert.deepEqual(Object.keys(r.json).sort(), ['autorizado', 'autorizado_em'], 'só os dois campos do contrato');
  // Regularizou o vencimento: verde de volta, sem reautorizar.
  r = await api(`/api/plataforma/empresas/${a.empresaId}/vencimento`, {
    method: 'POST', token: b.token, body: { vencimento: diaRelativo(30), motivo: 'teste selo regularizada' }
  });
  assert.equal(r.json.assinatura.situacao, 'ativa');
  r = await api('/api/ponte-edras/ecossistema', { token: a.token });
  assert.equal(r.json.ecossistema.ligado, true, 'verde de volta após regularizar');
  assert.equal(r.json.ecossistema.plano.situacao, 'ativo');
  assert.equal(r.json.ecossistema.plano.nome, 'Completo');
  assert.equal(r.json.ecossistema.plano.expira_em, diaRelativo(30));

  // Verde ligado = espelha sozinho (regra Leandro 23/12/2026):
  // autorizadas lista so quem autorizou; revogou, sai na hora.
  assert.equal((await api('/api/ponte-edras/autorizadas')).status, 401, 'autorizadas sem segredo 401');
  assert.equal((await api('/api/ponte-edras/autorizadas', { segredo: 'errado' })).status, 401, 'autorizadas segredo errado 401');
  r = await api('/api/ponte-edras/autorizadas', { segredo: SEGREDO });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.empresas.some(e => e.empresa_id === a.empresaId), 'A autorizada aparece para espelhar');
  assert.ok(!r.json.empresas.some(e => e.empresa_id === b.empresaId), 'B sem opt-in nao aparece');
  r = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: a.token, body: { autorizar: false } });
  assert.equal(r.json.autorizacao.autorizado, false);
  r = await api('/api/ponte-edras/autorizadas', { segredo: SEGREDO });
  assert.ok(!r.json.empresas.some(e => e.empresa_id === a.empresaId), 'revogou, parou de mostrar');
  r = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: a.token, body: { autorizar: true } });
  assert.equal(r.json.autorizacao.autorizado, true);
  r = await api('/api/ponte-edras/autorizadas', { segredo: SEGREDO });
  assert.ok(r.json.empresas.some(e => e.empresa_id === a.empresaId), 'religou, volta a mostrar');
});
