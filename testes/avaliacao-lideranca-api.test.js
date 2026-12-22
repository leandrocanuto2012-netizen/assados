'use strict';
/**
 * Avaliação sigilosa de supervisores/líderes — API: solicitar
 * (um/vários/todos supervisores), termômetro da equipe, uma resposta
 * por funcionário/supervisor/período (duplicidade 409), sigilo
 * (avaliado não vê autores nem quem mais foi indicado; autor só ADM,
 * RH liberado só consolidado), envio do consolidado só após
 * confirmação explícita, isolamento e bloco pessoas.lideranca na
 * ponte EDRAS (sem opt-in 403; autorizado, só agregados).
 * Executar: node --test testes/avaliacao-lideranca-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-lid-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const SENHA = 'teste-lid-12345';
const SEGREDO_PONTE = 'segredo-ponte-teste-lid';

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
  const resposta = await fetch(base + caminho, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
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
  assert.ok(token, 'token de ' + nome);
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


test('liderança sigilosa: solicitar, responder, 409, sigilo, confirmar envio, RH, isolamento, ponte', async () => {
  await subir();
  const tokenA = await criarEmpresa('Empresa Lideranca A', 'TST-LID-ADM-A');
  const tokenB = await criarEmpresa('Empresa Lideranca B', 'TST-LID-ADM-B');
  const sup = await criarFuncionario(tokenA, 'Supervisor Um', 'TST-LID-SUP', 'supervisor', 'Empresa Lideranca A');
  const sup2 = await criarFuncionario(tokenA, 'Lider Dois', 'TST-LID-SUP2', 'lider', 'Empresa Lideranca A');
  const f1 = await criarFuncionario(tokenA, 'Func Um Equipe', 'TST-LID-F1', undefined, 'Empresa Lideranca A');
  const f2 = await criarFuncionario(tokenA, 'Func Dois Equipe', 'TST-LID-F2', undefined, 'Empresa Lideranca A');
  const rh = await criarFuncionario(tokenA, 'Rh Liberado', 'TST-LID-RH', undefined, 'Empresa Lideranca A');

  const hoje = new Date();
  const periodo_inicio = hoje.getFullYear() + '-' + String(hoje.getMonth() + 1).padStart(2, '0') + '-01';
  const periodo_fim = hoje.getFullYear() + '-' + String(hoje.getMonth() + 1).padStart(2, '0') + '-' + String(hoje.getDate()).padStart(2, '0');

  // Sem login 401; funcionário sem liberação não gerencia, mas o
  // termômetro e a área própria abrem (vazios).
  assert.equal((await api('/api/avaliacao-lideranca')).status, 401);
  assert.equal((await api('/api/avaliacao-lideranca', { token: f1.token })).status, 403);
  assert.deepEqual((await api('/api/avaliacao-lideranca/termometro', { token: f1.token })).json.termometro, []);
  assert.deepEqual((await api('/api/avaliacao-lideranca/minha', { token: sup.token })).json.consolidados, []);

  // Questionário padrão (6 perguntas) e configuração própria.
  const inicial = await api('/api/avaliacao-lideranca', { token: tokenA });
  assert.equal(inicial.json.sucesso, true, JSON.stringify(inicial.json));
  assert.equal(inicial.json.avaliacao_lideranca.perguntas.length, 6);
  const empresaA = inicial.json.avaliacao_lideranca.empresa_id;
  const perguntas = [
    { id: 'comunicacao', texto: 'Comunica com clareza?' },
    { id: 'justica', texto: 'Trata a equipe com justiça?' }
  ];
  const salvar = await api('/api/avaliacao-lideranca/perguntas', { method: 'POST', token: tokenA, body: { perguntas } });
  assert.equal(salvar.json.sucesso, true, JSON.stringify(salvar.json));
  assert.equal((await api('/api/avaliacao-lideranca/perguntas', {
    method: 'POST', token: tokenA, body: { perguntas: ['Comunica com clareza?', 'comunica com clareza?'] }
  })).status, 400);

  // Solicitar: um/vários indicados; duplicada idêntica aberta 409;
  // funcionário de outra empresa não entra.
  const solicitar = await api('/api/avaliacao-lideranca/solicitacoes', {
    method: 'POST', token: tokenA,
    body: { periodo_inicio, periodo_fim, funcionario_ids: [sup.id, sup2.id] }
  });
  assert.equal(solicitar.json.sucesso, true, JSON.stringify(solicitar.json));
  const solicitacao = solicitar.json.solicitacao;
  assert.equal(solicitacao.avaliados.length, 2);
  assert.equal(solicitacao.status, 'aberta');
  assert.equal((await api('/api/avaliacao-lideranca/solicitacoes', {
    method: 'POST', token: tokenA,
    body: { periodo_inicio, periodo_fim, funcionario_ids: [sup.id, sup2.id] }
  })).status, 409);
  assert.equal((await api('/api/avaliacao-lideranca/solicitacoes', {
    method: 'POST', token: tokenB,
    body: { periodo_inicio, periodo_fim, funcionario_ids: [sup.id] }
  })).status, 400);

  // Termômetro da equipe: vê os indicados, sem contagem/autor.
  const termoF1 = await api('/api/avaliacao-lideranca/termometro', { token: f1.token });
  assert.equal(termoF1.json.termometro.length, 1);
  assert.deepEqual(termoF1.json.termometro[0].avaliados.map(a => a.nome), ['Supervisor Um', 'Lider Dois']);
  assert.equal(termoF1.json.termometro[0].avaliados[0].ja_respondi, false);
  // Sigilo: o avaliado NÃO vê a solicitação no termômetro dele
  // (não sabe quem mais foi indicado) nem gerencia a gestão.
  assert.deepEqual((await api('/api/avaliacao-lideranca/termometro', { token: sup.token })).json.termometro, []);
  assert.equal((await api('/api/avaliacao-lideranca', { token: sup.token })).status, 403);

  // Responder: nota faltando recusa; autoavaliação recusa.
  assert.equal((await api('/api/avaliacao-lideranca/responder', {
    method: 'POST', token: f1.token,
    body: { solicitacao_id: solicitacao.id, avaliado_id: sup.id, notas: { comunicacao: 5 } }
  })).status, 400);
  assert.equal((await api('/api/avaliacao-lideranca/responder', {
    method: 'POST', token: sup.token,
    body: { solicitacao_id: solicitacao.id, avaliado_id: sup.id, notas: { comunicacao: 5, justica: 5 } }
  })).status, 400);

  const resp1 = await api('/api/avaliacao-lideranca/responder', {
    method: 'POST', token: f1.token,
    body: { solicitacao_id: solicitacao.id, avaliado_id: sup.id, notas: { comunicacao: 5, justica: 3 }, ressalva: 'Justo nas escalas, ouvir mais.' }
  });
  assert.equal(resp1.json.sucesso, true, JSON.stringify(resp1.json));
  const resp2 = await api('/api/avaliacao-lideranca/responder', {
    method: 'POST', token: f2.token,
    body: { solicitacao_id: solicitacao.id, avaliado_id: sup.id, notas: { comunicacao: 3, justica: 3 } }
  });
  assert.equal(resp2.json.sucesso, true, JSON.stringify(resp2.json));

  // Duplicidade: mesmo funcionário/supervisor/período = 409.
  const duplicada = await api('/api/avaliacao-lideranca/responder', {
    method: 'POST', token: f1.token,
    body: { solicitacao_id: solicitacao.id, avaliado_id: sup.id, notas: { comunicacao: 1, justica: 1 } }
  });
  assert.equal(duplicada.status, 409);
  assert.match(duplicada.json.erro, /já respondeu/);
  // Outro supervisor no mesmo período: pode.
  assert.equal((await api('/api/avaliacao-lideranca/responder', {
    method: 'POST', token: f1.token,
    body: { solicitacao_id: solicitacao.id, avaliado_id: sup2.id, notas: { comunicacao: 4, justica: 4 } }
  })).json.sucesso, true);
  const termoDepois = await api('/api/avaliacao-lideranca/termometro', { token: f1.token });
  assert.equal(termoDepois.json.termometro[0].avaliados.find(a => a.id === sup.id).ja_respondi, true);

  // Gestão ADM: consolidado (5+3+3+3)/4 = 3.5, ressalva sem autor no
  // consolidado e respostas individuais COM autor só para o ADM.
  const gestaoAdm = await api('/api/avaliacao-lideranca', { token: tokenA });
  const solAdm = gestaoAdm.json.avaliacao_lideranca.solicitacoes[0];
  const consSup = solAdm.avaliados.find(a => a.id === sup.id).consolidado;
  assert.equal(consSup.nota_final, 3.5);
  assert.equal(consSup.respostas_qtd, 2);
  assert.deepEqual(consSup.ressalvas, ['Justo nas escalas, ouvir mais.']);
  assert.equal(JSON.stringify(consSup).includes('Func Um Equipe'), false);
  assert.equal(solAdm.respostas_individuais.length, 3);
  assert.ok(solAdm.respostas_individuais.some(r => r.autor.nome === 'Func Um Equipe'));
  // Auditoria sem autor de resposta.
  const auditoriaResposta = gestaoAdm.json.avaliacao_lideranca.auditoria.filter(a => a.acao === 'resposta_registrada');
  assert.equal(auditoriaResposta.length, 3);
  assert.ok(auditoriaResposta.every(a => !a.ator));

  // Antes da confirmação, nada chega ao avaliado.
  assert.deepEqual((await api('/api/avaliacao-lideranca/minha', { token: sup.token })).json.consolidados, []);
  const semConfirmar = await api('/api/avaliacao-lideranca/solicitacoes/' + solicitacao.id + '/enviar', {
    method: 'POST', token: tokenA, body: { avaliado_id: sup.id }
  });
  assert.equal(semConfirmar.status, 400);
  assert.equal(semConfirmar.json.requer_confirmacao, true);
  assert.deepEqual((await api('/api/avaliacao-lideranca/minha', { token: sup.token })).json.consolidados, []);

  // Confirmado: avaliado recebe o consolidado próprio, sem autores
  // e sem saber dos outros indicados.
  const enviar = await api('/api/avaliacao-lideranca/solicitacoes/' + solicitacao.id + '/enviar', {
    method: 'POST', token: tokenA, body: { avaliado_id: sup.id, confirmado: true }
  });
  assert.equal(enviar.json.sucesso, true, JSON.stringify(enviar.json));
  const minhaSup = await api('/api/avaliacao-lideranca/minha', { token: sup.token });
  assert.equal(minhaSup.json.consolidados.length, 1);
  assert.equal(minhaSup.json.consolidados[0].nota_final, 3.5);
  assert.deepEqual(minhaSup.json.consolidados[0].ressalvas, ['Justo nas escalas, ouvir mais.']);
  assert.equal(minhaSup.json.nao_vistos, 1);
  const textoMinha = JSON.stringify(minhaSup.json);
  for (const segredo of ['Func Um Equipe', 'Func Dois Equipe', 'TST-LID-F1', 'Lider Dois']) {
    assert.equal(textoMinha.includes(segredo), false, segredo);
  }
  // Outro avaliado ainda não recebeu nada; funcionário comum também não.
  assert.deepEqual((await api('/api/avaliacao-lideranca/minha', { token: sup2.token })).json.consolidados, []);
  assert.deepEqual((await api('/api/avaliacao-lideranca/minha', { token: f1.token })).json.consolidados, []);
  const visto = await api('/api/avaliacao-lideranca/minha/' + solicitacao.id + '/visto', { method: 'POST', token: sup.token, body: {} });
  assert.equal(visto.json.sucesso, true);
  assert.equal((await api('/api/avaliacao-lideranca/minha/' + solicitacao.id + '/visto', { method: 'POST', token: f1.token, body: {} })).status, 404);

  // RH liberado: gerencia e vê consolidado, mas NUNCA autor.
  assert.equal((await api('/api/avaliacao-lideranca', { token: rh.token })).status, 403);
  const liberar = await api('/api/recrutamento/liberacoes', { method: 'POST', token: tokenA, body: { funcionario_id: rh.id } });
  assert.equal(liberar.json.sucesso, true, JSON.stringify(liberar.json));
  const gestaoRh = await api('/api/avaliacao-lideranca', { token: rh.token });
  assert.equal(gestaoRh.json.sucesso, true, JSON.stringify(gestaoRh.json));
  const solRh = gestaoRh.json.avaliacao_lideranca.solicitacoes[0];
  assert.equal(solRh.respostas_individuais, undefined);
  assert.equal(JSON.stringify(solRh).includes('Func Um Equipe'), false);
  assert.equal(solRh.avaliados.find(a => a.id === sup.id).consolidado.nota_final, 3.5);

  // RH liberado que é avaliado: não vê a solicitação na gestão, não
  // confirma o próprio envio e não encerra a própria avaliação.
  const liberarSup2 = await api('/api/recrutamento/liberacoes', { method: 'POST', token: tokenA, body: { funcionario_id: sup2.id } });
  assert.equal(liberarSup2.json.sucesso, true, JSON.stringify(liberarSup2.json));
  const gestaoSup2 = await api('/api/avaliacao-lideranca', { token: sup2.token });
  assert.equal(gestaoSup2.json.sucesso, true, JSON.stringify(gestaoSup2.json));
  assert.deepEqual(gestaoSup2.json.avaliacao_lideranca.solicitacoes, []);
  assert.equal((await api('/api/avaliacao-lideranca/solicitacoes/' + solicitacao.id + '/enviar', {
    method: 'POST', token: sup2.token, body: { avaliado_id: sup2.id, confirmado: true }
  })).status, 403);
  assert.equal((await api('/api/avaliacao-lideranca/solicitacoes/' + solicitacao.id + '/encerrar', {
    method: 'POST', token: sup2.token, body: {}
  })).status, 403);
  // Revogar a liberação corta a gestão na hora.
  await api('/api/recrutamento/liberacoes/' + rh.id + '/revogar', { method: 'POST', token: tokenA, body: {} });
  assert.equal((await api('/api/avaliacao-lideranca', { token: rh.token })).status, 403);

  // Todos os supervisores (cargo de liderança) num período novo.
  const todosSup = await api('/api/avaliacao-lideranca/solicitacoes', {
    method: 'POST', token: tokenA,
    body: { periodo_inicio: '2020-01-01', periodo_fim: '2020-01-31', todos_supervisores: true }
  });
  assert.equal(todosSup.json.sucesso, true, JSON.stringify(todosSup.json));
  assert.deepEqual(todosSup.json.solicitacao.avaliados.map(a => a.nome).sort(), ['Lider Dois', 'Supervisor Um']);

  // Encerrar: termômetro some e responder recusa 409.
  const encerrar = await api('/api/avaliacao-lideranca/solicitacoes/' + solicitacao.id + '/encerrar', {
    method: 'POST', token: tokenA, body: {}
  });
  assert.equal(encerrar.json.sucesso, true, JSON.stringify(encerrar.json));
  assert.equal((await api('/api/avaliacao-lideranca/responder', {
    method: 'POST', token: f2.token,
    body: { solicitacao_id: solicitacao.id, avaliado_id: sup2.id, notas: { comunicacao: 2, justica: 2 } }
  })).status, 409);

  // Isolamento: empresa B não vê solicitações de A.
  const gestaoB = await api('/api/avaliacao-lideranca', { token: tokenB });
  assert.deepEqual(gestaoB.json.avaliacao_lideranca.solicitacoes, []);

  // Ponte EDRAS: sem opt-in 403; autorizado, pessoas.lideranca só
  // com agregados do período mais recente (notas 5,3,3,3,4,4 → 3.67).
  const semOptIn = await api('/api/ponte-edras/diagnostico?empresa_id=' + empresaA, {
    headers: { 'X-Ponte-Secret': SEGREDO_PONTE }
  });
  assert.equal(semOptIn.status, 403);
  const autorizar = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: tokenA, body: { autorizar: true } });
  assert.equal(autorizar.json.sucesso, true, JSON.stringify(autorizar.json));
  const diagnostico = await api('/api/ponte-edras/diagnostico?empresa_id=' + empresaA, {
    headers: { 'X-Ponte-Secret': SEGREDO_PONTE }
  });
  assert.equal(diagnostico.status, 200, JSON.stringify(diagnostico.json));
  assert.deepEqual(diagnostico.json.pessoas.lideranca, {
    media: 3.67, avaliados: 2, respostas: 3,
    periodo: { inicio: periodo_inicio, fim: periodo_fim }
  });
  // Sigilo no bloco pessoas (só agregado); acessos traz nome/matrícula
  // do login de propósito (relatório do ADM/consultor da empresa).
  const textoDiagnostico = JSON.stringify(diagnostico.json.pessoas);
  for (const segredo of ['Supervisor Um', 'Func Um Equipe', 'TST-LID-SUP', 'Justo nas escalas']) {
    assert.equal(textoDiagnostico.includes(segredo), false, segredo);
  }

  // Excluir (só ADM, com senha — trava global) remove solicitação e
  // respostas, com auditoria.
  assert.equal((await api('/api/avaliacao-lideranca/solicitacoes/' + solicitacao.id + '/excluir', {
    method: 'POST', token: tokenA, body: {}
  })).status, 400);
  const excluida = await api('/api/avaliacao-lideranca/solicitacoes/' + solicitacao.id + '/excluir', {
    method: 'POST', token: tokenA, body: { senha: SENHA }
  });
  assert.equal(excluida.json.sucesso, true, JSON.stringify(excluida.json));
  const depoisExcluir = await api('/api/avaliacao-lideranca', { token: tokenA });
  assert.equal(depoisExcluir.json.avaliacao_lideranca.solicitacoes.some(s => s.id === solicitacao.id), false);
  assert.ok(depoisExcluir.json.avaliacao_lideranca.auditoria.some(a => a.acao === 'solicitacao_excluida'));
  assert.ok(depoisExcluir.json.avaliacao_lideranca.auditoria.some(a => a.acao === 'consolidado_enviado'));
});
