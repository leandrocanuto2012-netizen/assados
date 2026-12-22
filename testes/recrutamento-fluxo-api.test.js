'use strict';
/**
 * Notificações ao ADM (e-mail e celular/WhatsApp): opt-in por empresa,
 * validação de formato, teste honesto com destino fictício interno,
 * verificar eventos (conta vencida/estoque), novo pedido da loja,
 * fila do bot com confirmação, desligar cortando na hora, isolamento
 * entre empresas e persistência após restart. Sem SMTP e sem WhatsApp
 * configurado, nada é dado como enviado.
 * Executar: node --test testes/notificacoes-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-recrutamento-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const SENHA = 'teste-recrutamento-123';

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
      ATENDIMENTO_WEBHOOK_TOKEN: '', BOT_TOKEN: '',
      SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: ''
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
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cadastro.json.empresa.id), matricula, senha: SENHA } });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  const token = login.json.token || login.json.sessao_token;
  assert.ok(token, 'token de ' + nome);
  return token;
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('fluxo recrutamento: vaga -> processo -> teste -> visualizar, datas inicio/fim', async () => {
  await subir();
  const token = await criarEmpresa('Empresa Fluxo Rec', 'TST-FLUXO-REC');
  // Sem vaga: etapas/processo/teste da vaga nao liberam.
  assert.equal((await api('/api/recrutamento/etapas', { method: 'POST', token, body: { etapas: [{ rotulo: 'Triagem' }, { rotulo: 'Contratado' }] } })).status, 409);
  assert.equal((await api('/api/recrutamento/vagas/inexistente/processo', { method: 'POST', token, body: { tem_teste: true } })).status, 404);
  // Datas invalidas recusadas.
  const invertida = await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Caixa Fluxo', inscricao_inicio: '2027-01-10', inscricao_fim: '2027-01-05' } });
  assert.equal(invertida.status, 400); assert.match(invertida.json.erro, /antes do início/);
  const hoje = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const vaga = await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Caixa Fluxo', tipo: 'CLT', inscricao_inicio: hoje, inscricao_fim: '2099-12-31' } });
  assert.equal(vaga.json.sucesso, true, JSON.stringify(vaga.json));
  const vagaId = vaga.json.vaga.id;
  assert.equal(vaga.json.vaga.inscricao_inicio, hoje);
  // Teste antes do processo: 409.
  const testeCedo = await api('/api/recrutamento/testes', { method: 'POST', token, body: { vaga_id: vagaId, titulo: 'Teste Fluxo', perguntas: [{ tipo: 'multipla', enunciado: '2+2?', alternativas: ['3', '4'], gabarito: 1 }] } });
  assert.equal(testeCedo.status, 409); assert.match(testeCedo.json.erro, /processo/);
  assert.equal((await api('/api/recrutamento/vagas/' + vagaId + '/teste', { method: 'POST', token, body: { teste_id: 'x' } })).status, 409);
  // Processo com teste selecionado.
  const processo = await api('/api/recrutamento/vagas/' + vagaId + '/processo', { method: 'POST', token, body: { triagem_descricao: 'Currículo com experiência de caixa', criterios_triagem: 'Experiência\nDisponibilidade', tem_teste: true, etapas: [{ rotulo: 'Triagem' }, { rotulo: 'Teste' }, { rotulo: 'Contratado' }] } });
  assert.equal(processo.json.sucesso, true, JSON.stringify(processo.json));
  assert.equal(processo.json.fluxo.processo_configurado, true);
  assert.equal(processo.json.fluxo.pode_visualizar, false);
  // Agora teste configura e libera visualizar.
  const teste = await api('/api/recrutamento/testes', { method: 'POST', token, body: { vaga_id: vagaId, titulo: 'Teste Fluxo', perguntas: [{ tipo: 'multipla', enunciado: '2+2?', alternativas: ['3', '4'], gabarito: 1 }] } });
  assert.equal(teste.json.sucesso, true, JSON.stringify(teste.json));
  const resumo = await api('/api/recrutamento', { token });
  const v = resumo.json.recrutamento.vagas.find(x => x.id === vagaId);
  assert.equal(v.fluxo.teste_configurado, true);
  assert.equal(v.fluxo.pode_visualizar, true);
  assert.equal(v.processo.criterios_triagem.length, 2);
  // Publicada dentro do periodo aparece; inicio futuro nao.
  await api('/api/recrutamento/vagas/' + vagaId, { method: 'POST', token, body: { acao: 'publicar' } });
  const empresaId = resumo.json.recrutamento.empresa_id;
  let publico = await api('/api/publico/vagas/' + empresaId);
  assert.equal(publico.json.vagas.length, 1);
  assert.equal(publico.json.vagas[0].inscricao_fim, '2099-12-31');
  await api('/api/recrutamento/vagas/' + vagaId, { method: 'POST', token, body: { inscricao_inicio: '2099-01-01' } });
  publico = await api('/api/publico/vagas/' + empresaId);
  assert.deepEqual(publico.json.vagas, []);
  // Vaga sem teste: processo libera visualizar direto.
  const vaga2 = await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Estoquista Fluxo', tipo: 'CLT' } });
  const proc2 = await api('/api/recrutamento/vagas/' + vaga2.json.vaga.id + '/processo', { method: 'POST', token, body: { triagem_descricao: 'Triagem simples', tem_teste: false } });
  assert.equal(proc2.json.fluxo.pode_visualizar, true);
  assert.equal((await api('/api/recrutamento/vagas/' + vaga2.json.vaga.id + '/teste', { method: 'POST', token, body: { teste_id: teste.json.teste.id } })).status, 409);
  // Teste de exemplo pronto: sem login 401, tipo errado 400, vaga sem processo 409.
  assert.equal((await api('/api/recrutamento/testes', { method: 'POST', body: { exemplo: true } })).status, 401);
  assert.equal((await api('/api/recrutamento/testes', { method: 'POST', token, body: { exemplo: 'sim' } })).status, 400);
  const vaga3 = await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Atendente Exemplo', tipo: 'CLT' } });
  assert.equal((await api('/api/recrutamento/testes', { method: 'POST', token, body: { exemplo: true, vaga_id: vaga3.json.vaga.id } })).status, 409);
  await api('/api/recrutamento/vagas/' + vaga3.json.vaga.id + '/processo', { method: 'POST', token, body: { triagem_descricao: 'Triagem exemplo', tem_teste: true } });
  const exemplo = await api('/api/recrutamento/testes', { method: 'POST', token, body: { exemplo: true, vaga_id: vaga3.json.vaga.id } });
  assert.equal(exemplo.json.sucesso, true, JSON.stringify(exemplo.json));
  assert.equal(exemplo.json.exemplo, true);
  assert.match(exemplo.json.teste.titulo, /exemplo/i);
  assert.equal(exemplo.json.teste.perguntas.length, 5);
  assert.equal(exemplo.json.teste.perguntas[0].alternativas[exemplo.json.teste.perguntas[0].gabarito], '4');
  assert.equal(exemplo.json.teste.perguntas[4].tipo, 'dissertativa');
  // Clicar de novo nao duplica: devolve o mesmo teste ja existente.
  const exemplo2 = await api('/api/recrutamento/testes', { method: 'POST', token, body: { exemplo: true, vaga_id: vaga3.json.vaga.id } });
  assert.equal(exemplo2.json.sucesso, true, JSON.stringify(exemplo2.json));
  assert.equal(exemplo2.json.ja_existia, true);
  assert.equal(exemplo2.json.teste.id, exemplo.json.teste.id);
  const resumo2 = await api('/api/recrutamento', { token });
  assert.equal(resumo2.json.recrutamento.testes.filter(t => /exemplo/i.test(t.titulo)).length, 1);
  const v3 = resumo2.json.recrutamento.vagas.find(x => x.id === vaga3.json.vaga.id);
  assert.equal(v3.fluxo.teste_configurado, true);
  assert.equal(v3.fluxo.pode_visualizar, true);

  // Conta do candidato: criar conta -> entrar -> candidatar -> acompanhar.
  const vaga4 = await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Balconista Conta', tipo: 'CLT', inscricao_inicio: hoje, inscricao_fim: '2099-12-31' } });
  await api('/api/recrutamento/vagas/' + vaga4.json.vaga.id + '/processo', { method: 'POST', token, body: { triagem_descricao: 'Triagem conta', tem_teste: false } });
  await api('/api/recrutamento/vagas/' + vaga4.json.vaga.id, { method: 'POST', token, body: { acao: 'publicar' } });
  const semConta = await api('/api/publico/vagas/' + empresaId + '/' + vaga4.json.vaga.id + '/candidatar', { method: 'POST', body: { nome: 'Ana Candidata', email: 'ana.cand@exemplo.com', consentimento_lgpd: true } });
  assert.equal(semConta.status, 401); assert.equal(semConta.json.conta_necessaria, true);
  assert.equal((await api('/api/publico/vagas/' + empresaId + '/candidato/conta', { method: 'POST', body: { nome: 'Ana', email: 'ana.cand@exemplo.com', senha: '123', consentimento_lgpd: true } })).status, 400);
  const conta = await api('/api/publico/vagas/' + empresaId + '/candidato/conta', { method: 'POST', body: { nome: 'Ana Candidata', email: 'ana.cand@exemplo.com', telefone: '(41) 99999-0001', senha: 'senha-ana-123', consentimento_lgpd: true } });
  assert.equal(conta.json.sucesso, true, JSON.stringify(conta.json)); assert.ok(conta.json.token_candidato);
  assert.equal((await api('/api/publico/vagas/' + empresaId + '/candidato/conta', { method: 'POST', body: { nome: 'Ana Candidata', email: 'ana.cand@exemplo.com', senha: 'senha-ana-123', consentimento_lgpd: true } })).status, 409);
  assert.equal((await api('/api/publico/vagas/' + empresaId + '/candidato/entrar', { method: 'POST', body: { email: 'ana.cand@exemplo.com', senha: 'errada-123' } })).status, 401);
  const entrada = await api('/api/publico/vagas/' + empresaId + '/candidato/entrar', { method: 'POST', body: { email: 'ana.cand@exemplo.com', senha: 'senha-ana-123' } });
  assert.equal(entrada.json.sucesso, true);
  const tokCand = entrada.json.token_candidato;
  let minhas = await api('/api/publico/vagas/' + empresaId + '/candidato/minhas-candidaturas', { headers: { 'x-candidato-token': tokCand } });
  assert.deepEqual(minhas.json.candidaturas, []);
  const candidatura = await api('/api/publico/vagas/' + empresaId + '/' + vaga4.json.vaga.id + '/candidatar', { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { curriculo_texto: 'Experiência em balcão', consentimento_lgpd: true } });
  assert.equal(candidatura.json.sucesso, true, JSON.stringify(candidatura.json));
  minhas = await api('/api/publico/vagas/' + empresaId + '/candidato/minhas-candidaturas', { headers: { 'x-candidato-token': tokCand } });
  assert.equal(minhas.json.candidaturas.length, 1);
  assert.equal(minhas.json.candidaturas[0].cargo, 'Balconista Conta');
  assert.ok(minhas.json.candidaturas[0].etapa_rotulo);
  // Outra conta nao ve a candidatura dela; sem token 401.
  const conta2 = await api('/api/publico/vagas/' + empresaId + '/candidato/conta', { method: 'POST', body: { nome: 'Beto Candidato', email: 'beto.cand@exemplo.com', senha: 'senha-beto-123', consentimento_lgpd: true } });
  const minhas2 = await api('/api/publico/vagas/' + empresaId + '/candidato/minhas-candidaturas', { headers: { 'x-candidato-token': conta2.json.token_candidato } });
  assert.deepEqual(minhas2.json.candidaturas, []);
  assert.equal((await api('/api/publico/vagas/' + empresaId + '/candidato/minhas-candidaturas')).status, 401);
  // Alterar meus dados: telefone/e-mail/observacao, duplicado e permissao.
  const meusDados = '/api/publico/vagas/' + empresaId + '/candidato/meus-dados';
  assert.equal((await api(meusDados, { method: 'POST', body: { telefone: '(41) 98888-0001' } })).status, 401);
  assert.equal((await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { observacao: {} } })).status, 400);
  assert.equal((await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { email: 'invalido' } })).status, 400);
  assert.equal((await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { telefone: '123' } })).status, 400);
  assert.equal((await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { nome: '  ' } })).status, 400);
  assert.equal((await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { email: 'beto.cand@exemplo.com' } })).status, 409);
  minhas = await api('/api/publico/vagas/' + empresaId + '/candidato/minhas-candidaturas', { headers: { 'x-candidato-token': tokCand } });
  assert.equal(minhas.json.conta.email, 'ana.cand@exemplo.com');
  const areaToken = String(minhas.json.candidaturas[0].area_candidato || '').split('/')[2];
  assert.ok(areaToken);
  const editado = await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { email: 'ana.nova@exemplo.com', telefone: '(41) 98888-0001', observacao: 'Prefiro contato a tarde.' } });
  assert.equal(editado.json.sucesso, true, JSON.stringify(editado.json));
  assert.equal(editado.json.conta.email, 'ana.nova@exemplo.com');
  assert.equal(editado.json.candidaturas_atualizadas, 1);
  assert.equal((await api('/api/publico/vagas/' + empresaId + '/candidato/entrar', { method: 'POST', body: { email: 'ana.cand@exemplo.com', senha: 'senha-ana-123' } })).status, 401);
  assert.equal((await api('/api/publico/vagas/' + empresaId + '/candidato/entrar', { method: 'POST', body: { email: 'ana.nova@exemplo.com', senha: 'senha-ana-123' } })).json.sucesso, true);
  const resumoEdit = await api('/api/recrutamento', { token });
  const anaEdit = resumoEdit.json.recrutamento.candidatos.find(c => c.email === 'ana.nova@exemplo.com');
  assert.ok(anaEdit); assert.equal(anaEdit.telefone, '(41) 98888-0001');
  assert.equal(anaEdit.observacao_candidato, 'Prefiro contato a tarde.');
  // Area do candidato (link) tambem altera; token errado 404.
  assert.equal((await api('/api/publico/candidato/token-errado/meus-dados', { method: 'POST', body: { telefone: '(41) 97777-0001' } })).status, 404);
  const editadoArea = await api('/api/publico/candidato/' + areaToken + '/meus-dados', { method: 'POST', body: { telefone: '(41) 97777-0001', observacao: 'Disponivel sabado.' } });
  assert.equal(editadoArea.json.sucesso, true, JSON.stringify(editadoArea.json));
  const area = await api('/api/publico/candidato/' + areaToken);
  assert.equal(area.json.candidato.telefone, '(41) 97777-0001');
  assert.equal(area.json.candidato.observacao, 'Disponivel sabado.');
  assert.equal(area.json.candidato.email, 'ana.nova@exemplo.com');
  // Tela separada bonitinha + exemplo visivel + aplicar direto do teste criado.
  const dash = fs.readFileSync(path.join(RAIZ, 'public/dashboard.html'), 'utf8');
  for (const trecho of ['4 · Candidatos e acompanhamento', 'Exemplo de como fazer um teste', 'Preencher formulário com este exemplo', 'Testes criados — aplicar', 'Aplicar este teste', 'aplicarTesteDiretoRecrutamento']) assert.ok(dash.includes(trecho), trecho);
  const vagasHtml = fs.readFileSync(path.join(RAIZ, 'public/vagas.html'), 'utf8');
  assert.ok(vagasHtml.includes('Minhas candidaturas — acompanhamento'));
  for (const trecho of ['Alterar meus dados', 'salvarMeusDados', 'candidato/meus-dados']) assert.ok(vagasHtml.includes(trecho), trecho);
  const candidatoHtml = fs.readFileSync(path.join(RAIZ, 'public/candidato.html'), 'utf8');
  for (const trecho of ['Alterar meus dados', 'salvarMeusDados', '/meus-dados']) assert.ok(candidatoHtml.includes(trecho), trecho);
  const resumo3 = await api('/api/recrutamento', { token });
  const ana = resumo3.json.recrutamento.candidatos.find(c => c.email === 'ana.nova@exemplo.com');
  assert.ok(ana);
  assert.equal((await api('/api/recrutamento/aplicacoes', { method: 'POST', token, body: { candidato_id: '', teste_id: exemplo.json.teste.id } })).status, 400);
  const aplicacao = await api('/api/recrutamento/aplicacoes', { method: 'POST', token, body: { candidato_id: ana.id, teste_id: exemplo.json.teste.id, prazo_dias: 7 } });
  assert.equal(aplicacao.json.sucesso, true, JSON.stringify(aplicacao.json));
  assert.match(aplicacao.json.link_teste, /^\/teste\//);
  assert.equal((await api('/api/recrutamento/aplicacoes', { method: 'POST', token, body: { candidato_id: ana.id, teste_id: exemplo.json.teste.id } })).status, 409);
});
