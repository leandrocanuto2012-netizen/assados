'use strict';
/**
 * Avaliações (AGP + Termômetro de Liderança + eNPS/clima) — erros,
 * retorno vazio, permissões, comunicação e espelho na ponte EDRAS:
 * vazio/sem funcionário/sem critério/período inválido-invertido/nota
 * fora de 1–5/tipos errados recusam 400 em português (nunca 500 nem
 * sucesso falso); comum e RH sem liberação 403; sigilo do termômetro
 * (avaliado não vê autor, respostas individuais nem quem mais foi
 * indicado — inclusive responder/enviar/solicitar na própria
 * solicitação); envio ao avaliado só após confirmação explícita, com
 * notificação interna registrada e externo honesto (não enviado sem
 * transporte); ponte pessoas batendo com o estado real, eNPS sem
 * dados (sem pesquisa de clima, nunca inventado) e revogação do
 * opt-in cortando o espelho na hora (403).
 * Executar: node --test testes/avaliacoes-erros-permissoes-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-aval-erros-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const SENHA = 'teste-aval-erros-12345';
const SEGREDO_PONTE = 'segredo-ponte-teste-aval-erros';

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
  child = spawn(process.execPath, ['server-supabase.js'], {
    cwd: RAIZ,
    env: {
      ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false',
      SUPABASE_URL: '', SUPABASE_KEY: '', WHATSAPP_WEBHOOK_TOKEN: '',
      SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '',
      PONTE_EDRAS_SECRET: SEGREDO_PONTE
    },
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
async function parar() {
  if (!child) return;
  const atual = child; child = null;
  atual.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => { try { atual.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 4000);
    atual.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}
async function api(caminho, { method = 'GET', body, token, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, {
    method, headers: h, body: body === undefined ? undefined : JSON.stringify(body)
  });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}
// Erro esperado: status exato, sucesso false e mensagem em português.
function erro(r, status, rotulo) {
  assert.equal(r.status, status, rotulo + ': ' + JSON.stringify(r.json));
  assert.notEqual(r.json && r.json.sucesso, true, rotulo + ' sem sucesso falso');
  assert.ok(r.json && typeof r.json.erro === 'string' && r.json.erro.length > 5, rotulo + ' com mensagem');
}
async function criarEmpresa(nome, matricula) {
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA }
  });
  assert.equal(cadastro.json.sucesso, true, 'cadastro ' + nome + ': ' + JSON.stringify(cadastro.json));
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: nome, matricula, senha: SENHA } });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  const token = login.json.token || login.json.sessao_token;
  // Fora de 07:00-19:00 funcionário só entra com código de liberação
  // (regra certa); desliga o horário nesta empresa de teste, como
  // agente/comprovantes/recrutamento fazem, sem mudar a regra.
  const horario = await api('/api/ti/horario-acesso', { method: 'POST', token: token, body: { ativo: false, inicio: '07:00', fim: '19:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  assert.equal(horario.json.sucesso, true, JSON.stringify(horario.json));
  return token;
}
async function criarFuncionario(tokenAdm, nome, matricula, cargo, empresa) {
  const r = await api('/api/funcionarios/salvar', {
    method: 'POST', token: tokenAdm,
    body: { nome, matricula, senha: SENHA, role: 'operador', cargo: cargo || 'operador', salario_base: 2000 }
  });
  assert.equal(r.json.sucesso, true, 'funcionário ' + nome + ': ' + JSON.stringify(r.json));
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: empresa, matricula, senha: SENHA } });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  return { id: String(r.json.id), token: login.json.token || login.json.sessao_token };
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('avaliações: erros/vazios/permissões AGP+termômetro, comunicação e espelho ponte/eNPS', async () => {
  await subir();
  const admA = await criarEmpresa('Empresa Aval Erros A', 'TST-AVE-ADM-A');
  const admB = await criarEmpresa('Empresa Aval Erros B', 'TST-AVE-ADM-B');
  const sup = await criarFuncionario(admA, 'Supervisor Erros', 'TST-AVE-SUP', 'supervisor', 'Empresa Aval Erros A');
  const sup2 = await criarFuncionario(admA, 'Lider Erros', 'TST-AVE-SUP2', 'lider', 'Empresa Aval Erros A');
  const f1 = await criarFuncionario(admA, 'Func Erros Um', 'TST-AVE-F1', undefined, 'Empresa Aval Erros A');
  const rh = await criarFuncionario(admA, 'Rh Erros', 'TST-AVE-RH', undefined, 'Empresa Aval Erros A');
  const ini = '2026-11-02';
  const fim = '2026-11-27';
  const gestao0 = await api('/api/avaliacao-pessoas', { token: admA });
  const empresaA = gestao0.json.avaliacao_pessoas.empresa_id;
  const criteriosIds = gestao0.json.avaliacao_pessoas.criterios.map(c => c.id);
  const notasOk = {};
  criteriosIds.forEach(id => { notasOk[id] = 4; });
  const baseOk = { periodo_inicio: ini, periodo_fim: fim, funcionario_ids: [f1.id], notas: notasOk };
  const G = '/api/avaliacao-pessoas/gerar';
  const P = '/api/avaliacao-pessoas/previa';
  const C = '/api/avaliacao-pessoas/criterios';
  const L = '/api/avaliacao-lideranca';
  const S = L + '/solicitacoes';
  const R = L + '/responder';

  // Retorno vazio honesto: sem histórico, sem nota, sem score inventado.
  assert.deepEqual(gestao0.json.avaliacao_pessoas.historico, []);
  assert.deepEqual((await api('/api/avaliacao-pessoas/minhas', { token: f1.token })).json.avaliacoes, []);
  assert.deepEqual((await api(L, { token: admA })).json.avaliacao_lideranca.solicitacoes, []);
  assert.deepEqual((await api(L + '/termometro', { token: f1.token })).json.termometro, []);
  assert.deepEqual((await api(L + '/minha', { token: sup.token })).json.consolidados, []);
  erro(await api('/api/avaliacao-pessoas'), 401, 'AGP sem login');
  erro(await api(L), 401, 'liderança sem login');
  erro(await api(R, { method: 'POST', body: {} }), 401, 'responder sem login');

  // AGP: vazio, sem funcionário/critério, período inválido/invertido,
  // nota fora de 1–5 e tipos errados — tudo 400, nada gerado.
  const casosAgp400 = [
    ['gerar vazio', G, {}],
    ['prévia vazia', P, {}],
    ['sem funcionário', G, { periodo_inicio: ini, periodo_fim: fim, notas: notasOk, confirmado: true }],
    ['funcionario_ids string', G, { ...baseOk, funcionario_ids: f1.id, confirmado: true }],
    ['funcionario_ids [objeto]', G, { ...baseOk, funcionario_ids: [{}], confirmado: true }],
    ['funcionario_ids [true]', G, { ...baseOk, funcionario_ids: [true], confirmado: true }],
    ['funcionário inexistente', G, { ...baseOk, funcionario_ids: ['999999'], confirmado: true }],
    ['todos string', G, { periodo_inicio: ini, periodo_fim: fim, todos: 'true', notas: notasOk, confirmado: true }],
    ['sem critério', G, { ...baseOk, criterios: [], confirmado: true }],
    ['critérios null', G, { ...baseOk, criterios: null, confirmado: true }],
    ['período invertido', G, { ...baseOk, periodo_inicio: fim, periodo_fim: ini, confirmado: true }],
    ['período 2026-02-30', G, { ...baseOk, periodo_inicio: '2026-02-30', periodo_fim: '2026-03-01', confirmado: true }],
    ['período tipos errados', G, { ...baseOk, periodo_inicio: 20261102, periodo_fim: {}, confirmado: true }],
    ['notas array', G, { ...baseOk, notas: [4, 4], confirmado: true }],
    ['notas_por_funcionario string', G, { ...baseOk, notas_por_funcionario: 'x', confirmado: true }],
    ['observação objeto', P, { ...baseOk, observacao: { x: 1 } }]
  ];
  for (const nota of [0, 6, -1, 'abc', {}, [4], true, null, '']) {
    const notas = { ...notasOk };
    notas[criteriosIds[0]] = nota;
    casosAgp400.push(['nota ' + JSON.stringify(nota), G, { ...baseOk, notas, confirmado: true }]);
  }
  for (const [rotulo, caminho, body] of casosAgp400) {
    erro(await api(caminho, { method: 'POST', token: admA, body }), 400, 'AGP ' + rotulo);
  }
  for (const [rotulo, criterios] of [
    ['critérios string', 'qualidade'], ['critérios []', []],
    ['item string', ['Qualidade']], ['nome número', [{ nome: 123, peso: 1 }]],
    ['peso true', [{ nome: 'Qualidade', peso: true }]],
    ['peso objeto', [{ nome: 'Qualidade', peso: {} }]],
    ['fonte objeto', [{ nome: 'Qualidade', peso: 1, fonte: {} }]]
  ]) {
    erro(await api(C, { method: 'POST', token: admA, body: { criterios } }), 400, 'AGP ' + rotulo);
  }
  assert.deepEqual(
    (await api('/api/avaliacao-pessoas', { token: admA })).json.avaliacao_pessoas.historico, [],
    'nada gerado após os erros');

  // AGP permissões: comum e RH sem liberação não configuram/emitem/veem gestão.
  for (const [rotulo, token] of [['comum', f1.token], ['RH sem liberação', rh.token]]) {
    erro(await api('/api/avaliacao-pessoas', { token }), 403, 'AGP gestão ' + rotulo);
    erro(await api(C, { method: 'POST', token, body: { criterios: [{ nome: 'Qualidade', peso: 1 }] } }), 403, 'AGP critérios ' + rotulo);
    erro(await api(P, { method: 'POST', token, body: baseOk }), 403, 'AGP prévia ' + rotulo);
    erro(await api(G, { method: 'POST', token, body: { ...baseOk, confirmado: true } }), 403, 'AGP gerar ' + rotulo);
    erro(await api(L, { token }), 403, 'liderança gestão ' + rotulo);
    erro(await api(L + '/perguntas', { method: 'POST', token, body: { perguntas: ['Comunica com clareza?'] } }), 403, 'liderança perguntas ' + rotulo);
    erro(await api(S, { method: 'POST', token, body: { periodo_inicio: ini, periodo_fim: fim, funcionario_ids: [sup.id] } }), 403, 'liderança solicitar ' + rotulo);
  }

  // Comunicação AGP: sem confirmação explícita nada chega; confirmado,
  // chega na área do avaliado com externo honesto (não enviado).
  const semConfirmar = await api(G, { method: 'POST', token: admA, body: baseOk });
  erro(semConfirmar, 400, 'AGP sem confirmação');
  assert.equal(semConfirmar.json.requer_confirmacao, true);
  erro(await api(G, { method: 'POST', token: admA, body: { ...baseOk, confirmado: 'true' } }), 400, 'AGP confirmado string');
  erro(await api(G, { method: 'POST', token: admA, body: { ...baseOk, confirmado: 1 } }), 400, 'AGP confirmado número');
  assert.deepEqual((await api('/api/avaliacao-pessoas/minhas', { token: f1.token })).json.avaliacoes, [],
    'antes da confirmação nada chega ao avaliado (AGP)');
  const gerada = await api(G, { method: 'POST', token: admA, body: { ...baseOk, confirmado: true } });
  assert.equal(gerada.json.sucesso, true, JSON.stringify(gerada.json));
  const aval = gerada.json.avaliacoes[0];
  assert.equal(aval.nota_geral, 4);
  assert.equal(aval.envio.notificacao_interna, 'registrada');
  assert.equal(aval.envio.notificacao_externa, 'nao_enviada');
  assert.match(aval.envio.motivo_externa, /transporte/i);
  const minhasF1 = await api('/api/avaliacao-pessoas/minhas', { token: f1.token });
  assert.equal(minhasF1.json.avaliacoes.length, 1);
  assert.equal(minhasF1.json.nao_vistas, 1);
  assert.deepEqual((await api('/api/avaliacao-pessoas/minhas', { token: sup.token })).json.avaliacoes, [],
    'outro funcionário não vê avaliação alheia');
  erro(await api('/api/avaliacao-pessoas/minhas/' + aval.id + '/visto',
    { method: 'POST', token: sup.token, body: {} }), 404, 'AGP visto alheio');

  // Termômetro: solicitar vazio/sem supervisor/período inválido/tipos.
  const casosLid400 = [
    ['solicitar vazio', S, {}],
    ['sem supervisor', S, { periodo_inicio: ini, periodo_fim: fim }],
    ['funcionario_ids string', S, { periodo_inicio: ini, periodo_fim: fim, funcionario_ids: sup.id }],
    ['funcionario_ids [objeto]', S, { periodo_inicio: ini, periodo_fim: fim, funcionario_ids: [{}] }],
    ['supervisor inexistente', S, { periodo_inicio: ini, periodo_fim: fim, funcionario_ids: ['999999'] }],
    ['todos_supervisores string', S, { periodo_inicio: ini, periodo_fim: fim, todos_supervisores: 'true' }],
    ['período invertido', S, { periodo_inicio: fim, periodo_fim: ini, funcionario_ids: [sup.id] }],
    ['período tipos errados', S, { periodo_inicio: {}, periodo_fim: 20261127, funcionario_ids: [sup.id] }],
    ['perguntas inline inválidas', S, { periodo_inicio: ini, periodo_fim: fim, funcionario_ids: [sup.id], perguntas: [true] }],
    ['título objeto', S, { periodo_inicio: ini, periodo_fim: fim, funcionario_ids: [sup.id], titulo: { x: 1 } }],
    ['perguntas []', L + '/perguntas', { perguntas: [] }],
    ['perguntas string', L + '/perguntas', { perguntas: 'Comunica?' }],
    ['pergunta número', L + '/perguntas', { perguntas: [123] }],
    ['pergunta texto número', L + '/perguntas', { perguntas: [{ texto: 12345 }] }]
  ];
  for (const [rotulo, caminho, body] of casosLid400) {
    erro(await api(caminho, { method: 'POST', token: admA, body }), 400, 'liderança ' + rotulo);
  }
  assert.deepEqual((await api(L, { token: admA })).json.avaliacao_lideranca.solicitacoes, [],
    'nenhuma solicitação criada após os erros');

  const perguntas = [
    { id: 'comunicacao', texto: 'Comunica com clareza?' },
    { id: 'justica', texto: 'Trata com justiça?' }
  ];
  const solicitar = await api(S, {
    method: 'POST', token: admA,
    body: { periodo_inicio: ini, periodo_fim: fim, funcionario_ids: [sup.id, sup2.id], perguntas }
  });
  assert.equal(solicitar.json.sucesso, true, JSON.stringify(solicitar.json));
  const sol = solicitar.json.solicitacao;
  erro(await api(S, {
    method: 'POST', token: admA,
    body: { periodo_inicio: ini, periodo_fim: fim, funcionario_ids: [sup.id, sup2.id], perguntas }
  }), 409, 'solicitação duplicada idêntica');

  // Consolidado vazio honesto e envio sem respostas/sem confirmação.
  const consVazio = (await api(L, { token: admA })).json.avaliacao_lideranca
    .solicitacoes[0].avaliados[0].consolidado;
  assert.equal(consVazio.nota_final, null, 'sem respostas, nota null (nunca inventada)');
  assert.equal(consVazio.respostas_qtd, 0);
  const envioSemConfirmar = await api(S + '/' + sol.id + '/enviar',
    { method: 'POST', token: admA, body: { avaliado_id: sup.id } });
  erro(envioSemConfirmar, 400, 'envio sem confirmação');
  assert.equal(envioSemConfirmar.json.requer_confirmacao, true);
  erro(await api(S + '/' + sol.id + '/enviar',
    { method: 'POST', token: admA, body: { avaliado_id: sup.id, confirmado: true } }),
    400, 'envio confirmado sem respostas');
  erro(await api(S + '/' + sol.id + '/enviar',
    { method: 'POST', token: f1.token, body: { avaliado_id: sup.id, confirmado: true } }),
    403, 'comum confirmar envio');
  erro(await api(S + '/' + sol.id + '/encerrar',
    { method: 'POST', token: sup.token, body: {} }), 403, 'supervisor encerrar');

  // Sigilo no termômetro e responder: erros, autoavaliação, co-avaliado.
  assert.deepEqual((await api(L + '/termometro', { token: sup.token })).json.termometro, [],
    'avaliado não vê a solicitação (não sabe quem mais foi indicado)');
  const respOk = {
    solicitacao_id: sol.id, avaliado_id: sup.id,
    notas: { comunicacao: 5, justica: 3 }, ressalva: 'Ressalva erros.'
  };
  erro(await api(R, { method: 'POST', token: f1.token, body: {} }), 400, 'responder vazio');
  erro(await api(R, { method: 'POST', token: sup.token, body: respOk }), 400, 'autoavaliação');
  erro(await api(R, {
    method: 'POST', token: sup.token,
    body: { solicitacao_id: sol.id, avaliado_id: sup2.id, notas: { comunicacao: 4, justica: 4 } }
  }), 403, 'co-avaliado responder na própria solicitação (sigilo)');
  for (const nota of [0, 6, 4.5, 'abc', {}, [5], true, null]) {
    erro(await api(R, {
      method: 'POST', token: f1.token,
      body: { ...respOk, notas: { comunicacao: nota, justica: 3 } }
    }), 400, 'nota liderança ' + JSON.stringify(nota));
  }
  erro(await api(R, { method: 'POST', token: f1.token, body: { ...respOk, notas: [5, 3] } }), 400, 'notas array');
  erro(await api(R, { method: 'POST', token: f1.token, body: { ...respOk, notas: { comunicacao: 5 } } }), 400, 'nota faltando');
  erro(await api(R, {
    method: 'POST', token: f1.token,
    body: { ...respOk, notas: { comunicacao: 5, justica: 3, extra: 5 } }
  }), 400, 'pergunta estranha');
  erro(await api(R, { method: 'POST', token: f1.token, body: { ...respOk, ressalva: { x: 1 } } }), 400, 'ressalva objeto');
  assert.equal((await api(R, { method: 'POST', token: f1.token, body: respOk })).json.sucesso, true);
  erro(await api(R, { method: 'POST', token: f1.token, body: respOk }), 409, 'responder duplicado');
  assert.equal((await api(R, {
    method: 'POST', token: f1.token,
    body: { solicitacao_id: sol.id, avaliado_id: sup2.id, notas: { comunicacao: 4, justica: 2 } }
  })).json.sucesso, true);
  assert.equal((await api(R, {
    method: 'POST', token: rh.token,
    body: { solicitacao_id: sol.id, avaliado_id: sup.id, notas: { comunicacao: 3, justica: 3 } }
  })).json.sucesso, true);
  // Estado real: sup (5+3+3+3)/4=3,5; sup2 (4+2)/2=3; total 20/6=3,33.

  // RH liberado: consolidado sem autor; RH avaliado não vê/envia/solicita a própria.
  await api('/api/recrutamento/liberacoes', { method: 'POST', token: admA, body: { funcionario_id: rh.id } });
  const gestaoRh = await api(L, { token: rh.token });
  assert.equal(gestaoRh.json.sucesso, true, JSON.stringify(gestaoRh.json));
  const textoRh = JSON.stringify(gestaoRh.json.avaliacao_lideranca.solicitacoes);
  assert.equal(textoRh.includes('respostas_individuais'), false, 'RH sem respostas individuais');
  assert.equal(textoRh.includes('Func Erros Um'), false, 'RH sem autor');
  await api('/api/recrutamento/liberacoes', { method: 'POST', token: admA, body: { funcionario_id: sup2.id } });
  assert.deepEqual((await api(L, { token: sup2.token })).json.avaliacao_lideranca.solicitacoes, [],
    'RH avaliado não vê a solicitação na gestão');
  erro(await api(S + '/' + sol.id + '/enviar',
    { method: 'POST', token: sup2.token, body: { avaliado_id: sup2.id, confirmado: true } }),
    403, 'RH avaliado enviar o próprio consolidado');
  erro(await api(S + '/' + sol.id + '/enviar',
    { method: 'POST', token: sup2.token, body: { avaliado_id: sup.id, confirmado: true } }),
    403, 'RH avaliado enviar consolidado do co-avaliado (sigilo)');
  erro(await api(S, {
    method: 'POST', token: sup2.token,
    body: { periodo_inicio: '2026-09-01', periodo_fim: '2026-09-30', funcionario_ids: [sup2.id, sup.id] }
  }), 403, 'RH solicitar avaliação incluindo a si mesmo (sigilo)');
  await api('/api/recrutamento/liberacoes/' + sup2.id + '/revogar', { method: 'POST', token: admA, body: {} });
  await api('/api/recrutamento/liberacoes/' + rh.id + '/revogar', { method: 'POST', token: admA, body: {} });
  erro(await api(L, { token: rh.token }), 403, 'RH revogado volta a 403');

  // Comunicação liderança: antes nada; confirmado chega sem autor/co-avaliado.
  assert.deepEqual((await api(L + '/minha', { token: sup.token })).json.consolidados, [],
    'antes do envio confirmado nada chega ao avaliado (liderança)');
  erro(await api(S + '/' + sol.id + '/enviar',
    { method: 'POST', token: admA, body: { avaliado_id: sup.id, confirmado: 'true' } }),
    400, 'envio confirmado string');
  assert.deepEqual((await api(L + '/minha', { token: sup.token })).json.consolidados, []);
  const envio = await api(S + '/' + sol.id + '/enviar',
    { method: 'POST', token: admA, body: { avaliado_id: sup.id, confirmado: true } });
  assert.equal(envio.json.sucesso, true, JSON.stringify(envio.json));
  const envioGestao = envio.json.solicitacao.avaliados.find(a => a.id === sup.id).envio;
  assert.equal(envioGestao.notificacao_interna, 'registrada');
  assert.equal(envioGestao.notificacao_externa, 'nao_enviada');
  const minhaSup = await api(L + '/minha', { token: sup.token });
  assert.equal(minhaSup.json.consolidados.length, 1);
  assert.equal(minhaSup.json.consolidados[0].nota_final, 3.5);
  const textoMinha = JSON.stringify(minhaSup.json);
  for (const segredo of ['Func Erros Um', 'Rh Erros', 'Lider Erros', 'TST-AVE-']) {
    assert.equal(textoMinha.includes(segredo), false, 'minha sem ' + segredo);
  }
  assert.deepEqual((await api(L + '/minha', { token: sup2.token })).json.consolidados, [],
    'co-avaliado ainda não recebeu nada');

  // Encerrar fecha a janela: responder depois = 409.
  assert.equal((await api(S + '/' + sol.id + '/encerrar',
    { method: 'POST', token: admA, body: {} })).json.sucesso, true);
  erro(await api(R, {
    method: 'POST', token: rh.token,
    body: { solicitacao_id: sol.id, avaliado_id: sup2.id, notas: { comunicacao: 2, justica: 2 } }
  }), 409, 'responder após encerramento');
  assert.deepEqual((await api(L + '/termometro', { token: f1.token })).json.termometro, []);
  assert.deepEqual((await api(L, { token: admB })).json.avaliacao_lideranca.solicitacoes, [],
    'isolamento: empresa B não vê solicitações de A');

  // Espelho ponte: sem opt-in 403; autorizado, números = estado real;
  // eNPS sem dados; revogar corta na hora (403).
  erro(await api('/api/ponte-edras/diagnostico?empresa_id=' + empresaA,
    { headers: { 'X-Ponte-Secret': SEGREDO_PONTE } }), 403, 'ponte sem opt-in');
  assert.equal((await api('/api/ponte-edras/autorizacao',
    { method: 'POST', token: admA, body: { autorizar: true } })).json.sucesso, true);
  const diag = await api('/api/ponte-edras/diagnostico?empresa_id=' + empresaA,
    { headers: { 'X-Ponte-Secret': SEGREDO_PONTE } });
  assert.equal(diag.status, 200, JSON.stringify(diag.json));
  assert.deepEqual(diag.json.pessoas.agp, {
    sem_dados: false, media_geral: 4,
    distribuicao: { '1': 0, '2': 0, '3': 0, '4': 1, '5': 0 },
    avaliados: 1, periodo_inicio: ini, periodo_fim: fim
  });
  assert.deepEqual(diag.json.pessoas.lideranca, {
    media: 3.33, avaliados: 2, respostas: 3, periodo: { inicio: ini, fim }
  });
  assert.deepEqual(diag.json.pessoas.melhor_empresa_para_trabalhar,
    { enps: null, respostas_qtd: 0, fonte: null, sem_dados: true },
    'eNPS sem pesquisa de clima = sem dados, nunca inventado');
  // Sigilo no bloco pessoas (só agregado); acessos traz nome/matrícula
  // do login de propósito (relatório do ADM/consultor da empresa).
  const textoDiag = JSON.stringify(diag.json.pessoas);
  for (const segredo of ['Supervisor Erros', 'Func Erros Um', 'TST-AVE-', 'Ressalva erros']) {
    assert.equal(textoDiag.includes(segredo), false, 'ponte sem ' + segredo);
  }
  assert.equal((await api('/api/ponte-edras/autorizacao',
    { method: 'POST', token: admA, body: { autorizar: false } })).json.sucesso, true);
  erro(await api('/api/ponte-edras/diagnostico?empresa_id=' + empresaA,
    { headers: { 'X-Ponte-Secret': SEGREDO_PONTE } }), 403, 'ponte após revogar opt-in');

  // Ponte vazia honesta (empresa B sem avaliações).
  const empresaB = (await api('/api/avaliacao-pessoas', { token: admB }))
    .json.avaliacao_pessoas.empresa_id;
  await api('/api/ponte-edras/autorizacao', { method: 'POST', token: admB, body: { autorizar: true } });
  const diagB = await api('/api/ponte-edras/diagnostico?empresa_id=' + empresaB,
    { headers: { 'X-Ponte-Secret': SEGREDO_PONTE } });
  assert.equal(diagB.json.pessoas.agp.sem_dados, true);
  assert.equal(diagB.json.pessoas.agp.media_geral, null);
  assert.deepEqual(diagB.json.pessoas.lideranca,
    { media: null, avaliados: 0, respostas: 0, periodo: null });
  assert.deepEqual(diagB.json.pessoas.melhor_empresa_para_trabalhar,
    { enps: null, respostas_qtd: 0, fonte: null, sem_dados: true });
});
