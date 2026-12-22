'use strict';
/**
 * Avaliação de Pessoas (AGP) — API: critérios/pesos, prévia com
 * destinatários, confirmação obrigatória no servidor (sem ela nada
 * gera), geração individual e em massa com envio registrado na área
 * do funcionário, funcionário só vê a própria, RH liberado pelo
 * recrutamento, isolamento entre empresas e bloco pessoas.agp na
 * ponte EDRAS (sem opt-in 403; autorizado, só agregados).
 * Executar: node --test testes/avaliacao-pessoas-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-agp-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const SENHA = 'teste-agp-12345';
const SEGREDO_PONTE = 'segredo-ponte-teste-agp';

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

async function criarFuncionario(tokenAdm, nome, matricula, empresa) {
  const r = await api('/api/funcionarios/salvar', {
    method: 'POST', token: tokenAdm,
    body: { nome, matricula, senha: SENHA, role: 'operador', salario_base: 2000 }
  });
  assert.equal(r.json.sucesso, true, 'funcionário ' + nome + ': ' + JSON.stringify(r.json));
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: empresa, matricula, senha: SENHA } });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  return { id: String(r.json.id), token: login.json.token || login.json.sessao_token };
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('AGP: critérios, prévia, confirmação obrigatória, individual/massa, própria, RH, isolamento, ponte', async () => {
  await subir();
  const tokenA = await criarEmpresa('Empresa AGP A', 'TST-AGP-ADM-A');
  const tokenB = await criarEmpresa('Empresa AGP B', 'TST-AGP-ADM-B');
  const f1 = await criarFuncionario(tokenA, 'Func Um AGP', 'TST-AGP-F1', 'Empresa AGP A');
  const f2 = await criarFuncionario(tokenA, 'Func Dois AGP', 'TST-AGP-F2', 'Empresa AGP A');

  const hoje = new Date();
  const periodo_inicio = hoje.getFullYear() + '-' + String(hoje.getMonth() + 1).padStart(2, '0') + '-01';
  const periodo_fim = hoje.getFullYear() + '-' + String(hoje.getMonth() + 1).padStart(2, '0') + '-' + String(hoje.getDate()).padStart(2, '0');

  // Sem login 401; funcionário sem liberação de RH não gerencia,
  // mas vê a própria área (vazia).
  assert.equal((await api('/api/avaliacao-pessoas')).status, 401);
  assert.equal((await api('/api/avaliacao-pessoas', { token: f1.token })).status, 403);
  const minhasVazias = await api('/api/avaliacao-pessoas/minhas', { token: f1.token });
  assert.deepEqual(minhasVazias.json.avaliacoes, []);

  // Critérios padrão e configuração própria com pesos/fontes.
  const inicial = await api('/api/avaliacao-pessoas', { token: tokenA });
  assert.equal(inicial.json.sucesso, true, JSON.stringify(inicial.json));
  assert.equal(inicial.json.avaliacao_pessoas.criterios.length, 5);
  const empresaA = inicial.json.avaliacao_pessoas.empresa_id;
  const criterios = [
    { id: 'produtividade', nome: 'Produtividade', peso: 3, fonte: 'vendas' },
    { id: 'pontualidade', nome: 'Pontualidade', peso: 1, fonte: 'ponto' }
  ];
  const salvar = await api('/api/avaliacao-pessoas/criterios', { method: 'POST', token: tokenA, body: { criterios } });
  assert.equal(salvar.json.sucesso, true, JSON.stringify(salvar.json));
  assert.equal((await api('/api/avaliacao-pessoas/criterios', {
    method: 'POST', token: tokenA, body: { criterios: [{ nome: 'Qualidade', peso: 0 }] }
  })).status, 400);

  // Ponto real do período para o F1 (evidência automática).
  const ponto = await api('/api/rh/ponto/registrar', {
    method: 'POST', token: tokenA,
    body: { funcionario_matricula: 'TST-AGP-F1', data: periodo_fim, entrada: '08:00', saida: '17:00' }
  });
  assert.equal(ponto.json.sucesso, true, JSON.stringify(ponto.json));

  // Prévia individual: destinatário, ponderada (5*3+3*1)/4=4.5 e
  // dados automáticos (ponto 1 dia; vendas zero real).
  const payloadIndividual = {
    periodo_inicio, periodo_fim, funcionario_ids: [f1.id],
    notas: { produtividade: 5, pontualidade: 3 }
  };
  const previa = await api('/api/avaliacao-pessoas/previa', { method: 'POST', token: tokenA, body: payloadIndividual });
  assert.equal(previa.json.sucesso, true, JSON.stringify(previa.json));
  assert.equal(previa.json.previa.destinatarios.length, 1);
  assert.equal(previa.json.previa.destinatarios[0].funcionario.nome, 'Func Um AGP');
  assert.equal(previa.json.previa.destinatarios[0].nota_geral, 4.5);
  const detalhePrevia = previa.json.previa.destinatarios[0].detalhe;
  assert.deepEqual(detalhePrevia.find(d => d.criterio_id === 'vendas' || d.fonte === 'vendas').dados_automaticos, { qtd: 0, total: 0 });
  assert.equal(detalhePrevia.find(d => d.fonte === 'ponto').dados_automaticos.dias_registrados, 1);

  // Sem confirmação explícita o servidor recusa e nada é gerado.
  const semConfirmar = await api('/api/avaliacao-pessoas/gerar', { method: 'POST', token: tokenA, body: payloadIndividual });
  assert.equal(semConfirmar.status, 400);
  assert.equal(semConfirmar.json.requer_confirmacao, true);
  assert.deepEqual(semConfirmar.json.destinatarios.map(d => d.nome), ['Func Um AGP']);
  assert.deepEqual((await api('/api/avaliacao-pessoas', { token: tokenA })).json.avaliacao_pessoas.historico, []);
  assert.deepEqual((await api('/api/avaliacao-pessoas/minhas', { token: f1.token })).json.avaliacoes, []);

  // Nota faltando também recusa com o nome do funcionário/critério.
  const semNota = await api('/api/avaliacao-pessoas/gerar', {
    method: 'POST', token: tokenA,
    body: { periodo_inicio, periodo_fim, funcionario_ids: [f1.id], notas: { produtividade: 5 }, confirmado: true }
  });
  assert.equal(semNota.status, 400);
  assert.match(semNota.json.erro, /Pontualidade/);

  // Confirmado: gera, envia para a área do funcionário e registra
  // honestamente que o externo não foi enviado.
  const gerada = await api('/api/avaliacao-pessoas/gerar', {
    method: 'POST', token: tokenA, body: { ...payloadIndividual, confirmado: true }
  });
  assert.equal(gerada.json.sucesso, true, JSON.stringify(gerada.json));
  assert.equal(gerada.json.avaliacoes.length, 1);
  assert.equal(gerada.json.avaliacoes[0].nota_geral, 4.5);
  assert.equal(gerada.json.avaliacoes[0].envio.canal, 'area_funcionario');
  assert.equal(gerada.json.avaliacoes[0].envio.notificacao_interna, 'registrada');
  assert.equal(gerada.json.avaliacoes[0].envio.notificacao_externa, 'nao_enviada');

  // Funcionário só vê a própria; marcar vista funciona uma vez.
  const minhasF1 = await api('/api/avaliacao-pessoas/minhas', { token: f1.token });
  assert.equal(minhasF1.json.avaliacoes.length, 1);
  assert.equal(minhasF1.json.nao_vistas, 1);
  assert.deepEqual((await api('/api/avaliacao-pessoas/minhas', { token: f2.token })).json.avaliacoes, []);
  const visto = await api('/api/avaliacao-pessoas/minhas/' + minhasF1.json.avaliacoes[0].id + '/visto', { method: 'POST', token: f1.token, body: {} });
  assert.equal(visto.json.sucesso, true);
  assert.ok(visto.json.avaliacao.envio.visto_em);
  assert.equal((await api('/api/avaliacao-pessoas/minhas/' + minhasF1.json.avaliacoes[0].id + '/visto', { method: 'POST', token: f2.token, body: {} })).status, 404);

  // Em massa com nota individual por funcionário.
  const massa = await api('/api/avaliacao-pessoas/gerar', {
    method: 'POST', token: tokenA,
    body: {
      periodo_inicio, periodo_fim, funcionario_ids: [f1.id, f2.id],
      notas: { produtividade: 4, pontualidade: 4 },
      notas_por_funcionario: { [f2.id]: { produtividade: 2, pontualidade: 2 } },
      confirmado: true
    }
  });
  assert.equal(massa.json.sucesso, true, JSON.stringify(massa.json));
  assert.equal(massa.json.avaliacoes.length, 2);
  assert.equal(massa.json.avaliacoes.find(a => a.funcionario_id === f1.id).nota_geral, 4);
  assert.equal(massa.json.avaliacoes.find(a => a.funcionario_id === f2.id).nota_geral, 2);
  assert.equal((await api('/api/avaliacao-pessoas/minhas', { token: f2.token })).json.avaliacoes.length, 1);

  // Seleção todos/unidade na prévia; unidade inexistente recusa.
  const previaTodos = await api('/api/avaliacao-pessoas/previa', {
    method: 'POST', token: tokenA,
    body: { periodo_inicio, periodo_fim, todos: true, notas: { produtividade: 3, pontualidade: 3 } }
  });
  assert.equal(previaTodos.json.sucesso, true, JSON.stringify(previaTodos.json));
  assert.ok(previaTodos.json.previa.destinatarios.length >= 3);
  assert.equal((await api('/api/avaliacao-pessoas/previa', {
    method: 'POST', token: tokenA,
    body: { periodo_inicio, periodo_fim, unidade_id: 999999, notas: { produtividade: 3, pontualidade: 3 } }
  })).status, 400);

  // RH liberado pelo recrutamento gerencia AGP; revogar corta.
  assert.equal((await api('/api/avaliacao-pessoas', { token: f2.token })).status, 403);
  const liberar = await api('/api/recrutamento/liberacoes', { method: 'POST', token: tokenA, body: { funcionario_id: f2.id } });
  assert.equal(liberar.json.sucesso, true, JSON.stringify(liberar.json));
  assert.equal((await api('/api/avaliacao-pessoas', { token: f2.token })).json.sucesso, true);
  const revogar = await api('/api/recrutamento/liberacoes/' + f2.id + '/revogar', { method: 'POST', token: tokenA, body: {} });
  assert.equal(revogar.json.sucesso, true, JSON.stringify(revogar.json));
  assert.equal((await api('/api/avaliacao-pessoas', { token: f2.token })).status, 403);

  // Isolamento: empresa B não vê histórico de A nem avalia funcionário de A.
  const historicoB = await api('/api/avaliacao-pessoas', { token: tokenB });
  assert.deepEqual(historicoB.json.avaliacao_pessoas.historico, []);
  const cruzada = await api('/api/avaliacao-pessoas/gerar', {
    method: 'POST', token: tokenB,
    body: { periodo_inicio, periodo_fim, funcionario_ids: [f1.id], notas: { produtividade: 5, pontualidade: 5 }, confirmado: true }
  });
  assert.equal(cruzada.status, 400);
  assert.match(cruzada.json.erro, /não encontrado nesta empresa/);

  // Ponte EDRAS: sem opt-in 403; autorizado, pessoas.agp só com
  // agregados do período mais recente (F1=4, F2=2 → média 3).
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
  assert.deepEqual(diagnostico.json.pessoas.agp, {
    sem_dados: false, media_geral: 3,
    distribuicao: { '1': 0, '2': 1, '3': 0, '4': 1, '5': 0 },
    avaliados: 2, periodo_inicio, periodo_fim
  });
  // Sigilo no bloco pessoas (só agregado); acessos traz nome/matrícula
  // do login de propósito (relatório do ADM/consultor da empresa).
  const textoDiagnostico = JSON.stringify(diagnostico.json.pessoas);
  for (const segredo of ['Func Um AGP', 'Func Dois AGP', 'TST-AGP-F1', 'TST-AGP-F2']) {
    assert.equal(textoDiagnostico.includes(segredo), false, segredo);
  }

  // Histórico filtrado por funcionário e auditoria registrada.
  const filtrado = await api('/api/avaliacao-pessoas?funcionario_id=' + f1.id, { token: tokenA });
  assert.equal(filtrado.json.avaliacao_pessoas.historico.length, 2);
  assert.ok(filtrado.json.avaliacao_pessoas.auditoria.some(a => a.acao === 'avaliacao_gerada'));

  // Excluir (só ADM, com senha — trava global de exclusão) e auditoria.
  const alvoExcluir = filtrado.json.avaliacao_pessoas.historico[0];
  assert.equal((await api('/api/avaliacao-pessoas/' + alvoExcluir.id + '/excluir', { method: 'POST', token: tokenA, body: {} })).status, 400);
  const excluida = await api('/api/avaliacao-pessoas/' + alvoExcluir.id + '/excluir', { method: 'POST', token: tokenA, body: { senha: SENHA } });
  assert.equal(excluida.json.sucesso, true, JSON.stringify(excluida.json));
  const depoisExcluir = await api('/api/avaliacao-pessoas?funcionario_id=' + f1.id, { token: tokenA });
  assert.equal(depoisExcluir.json.avaliacao_pessoas.historico.length, 1);
  assert.ok(depoisExcluir.json.avaliacao_pessoas.auditoria.some(a => a.acao === 'avaliacao_excluida'));
});
