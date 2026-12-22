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
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: nome, matricula, senha: SENHA } });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  const token = login.json.token || login.json.sessao_token;
  assert.ok(token, 'token de ' + nome);
  return token;
}

// Fluxo 21/12: criar conta de candidato -> entrar -> candidatar-se.
async function criarContaCandidato(empresaId, nome, email, telefone) {
  const conta = await api('/api/publico/vagas/' + empresaId + '/candidato/conta',
    { method: 'POST', body: { nome, email, telefone, senha: 'senha-cand-123', consentimento_lgpd: true } });
  assert.equal(conta.json.sucesso, true, 'conta candidato ' + email + ': ' + JSON.stringify(conta.json));
  assert.ok(conta.json.token_candidato, 'token candidato ' + email);
  return { 'x-candidato-token': conta.json.token_candidato };
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });


test('recrutamento: vaga publica, 2 etapas honesto, teste, etapas, contratar gera funcionario, isolamento', async () => {
  await subir();
  const tokenA = await criarEmpresa('Empresa Recrut A', 'TST-REC-ADM-A');
  const tokenB = await criarEmpresa('Empresa Recrut B', 'TST-REC-ADM-B');

  // Fora de 07:00-19:00 funcionario comum so entra com codigo de
  // liberacao (regra certa); desliga nesta empresa de teste.
  const horario = await api('/api/ti/horario-acesso', { method: 'POST', token: tokenA, body: { ativo: false, inicio: '07:00', fim: '19:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  assert.equal(horario.json.sucesso, true, JSON.stringify(horario.json));
  const inicial = await api('/api/recrutamento', { token: tokenA });
  assert.equal(inicial.json.sucesso, true, JSON.stringify(inicial.json));
  const empresaA = inicial.json.recrutamento.empresa_id;
  assert.deepEqual(inicial.json.recrutamento.vagas, []);
  assert.equal((await api('/api/recrutamento')).status, 401);

  // Vaga rascunho nao aparece no publico; publicada aparece sem salario oculto.
  const vaga = await api('/api/recrutamento/vagas', { method: 'POST', token: tokenA,
    body: { cargo: 'Vendedor Teste', area: 'Comercial', tipo: 'CLT', salario: 2500, mostrar_salario: false, descricao: 'Vender.', requisitos: 'Experiencia.', quantidade_vagas: 3 } }); // 3 vagas: Ana contratada nao preenche a vaga p/ Beto/Caio
  assert.equal(vaga.json.sucesso, true, JSON.stringify(vaga.json));
  const vagaId = vaga.json.vaga.id;
  let publico = await api('/api/publico/vagas/' + empresaA);
  assert.deepEqual(publico.json.vagas, []);
  const publicar = await api('/api/recrutamento/vagas/' + vagaId, { method: 'POST', token: tokenA, body: { acao: 'publicar' } });
  assert.equal(publicar.json.sucesso, true);
  publico = await api('/api/publico/vagas/' + empresaA);
  assert.equal(publico.json.vagas.length, 1);
  assert.equal(publico.json.vagas[0].salario, null);

  // Sem conta de candidato nao candidata (401); com conta, sem LGPD
  // recusa (400); com LGPD fica aguardando confirmacao, codigo nao
  // fingido (sem SMTP): codigo_enviado=false com motivo.
  const semConta = await api('/api/publico/vagas/' + empresaA + '/' + vagaId + '/candidatar',
    { method: 'POST', body: { nome: 'Ana Candidata', email: 'ana@exemplo.com', consentimento_lgpd: true } });
  assert.equal(semConta.status, 401);
  assert.equal(semConta.json.conta_necessaria, true);
  const cabAna = await criarContaCandidato(empresaA, 'Ana Candidata', 'ana@exemplo.com', '(41) 99999-8888');
  const semLgpd = await api('/api/publico/vagas/' + empresaA + '/' + vagaId + '/candidatar',
    { method: 'POST', headers: cabAna, body: { nome: 'Ana Candidata' } });
  assert.equal(semLgpd.status, 400);
  const candidatura = await api('/api/publico/vagas/' + empresaA + '/' + vagaId + '/candidatar',
    { method: 'POST', headers: cabAna, body: { nome: 'Ana Candidata', telefone: '(41) 99999-8888',
      curriculo_texto: '3 anos de vendas.', consentimento_lgpd: true,
      documentos: [{ tipo: 'certificado', nome: 'certificado.pdf', dados_base64: Buffer.from('%PDF-1.4 certificado').toString('base64') }] } });
  assert.equal(candidatura.json.sucesso, true, JSON.stringify(candidatura.json));
  assert.equal(candidatura.json.aguardando_confirmacao, true);
  assert.equal(candidatura.json.codigo_enviado, false);
  const candidatoId = candidatura.json.candidato_id;

  // Isolamento: empresa B nao ve candidato de A.
  const leituraB = await api('/api/recrutamento', { token: tokenB });
  assert.deepEqual(leituraB.json.recrutamento.candidatos, []);

  // RH valida manualmente (sem canal), candidato ganha area.
  const validar = await api('/api/recrutamento/candidatos/' + candidatoId, { method: 'POST', token: tokenA, body: { acao: 'validar_manual' } });
  assert.equal(validar.json.sucesso, true, JSON.stringify(validar.json));
  const areaToken = validar.json.area_candidato.split('/').pop();
  const area = await api('/api/publico/candidato/' + areaToken);
  assert.equal(area.json.sucesso, true, JSON.stringify(area.json));
  assert.equal(area.json.candidato.validacao, 'confirmado');
  const notif = await api('/api/publico/candidato/' + areaToken + '/notificacoes',
    { method: 'POST', body: { ativo: true, novas_vagas: true, status_candidatura: true, canal: 'email' } });
  assert.equal(notif.json.sucesso, true);

  // Teste configurado, aplicado por link unico, sem gabarito no publico.
  const teste = await api('/api/recrutamento/testes', { method: 'POST', token: tokenA,
    body: { titulo: 'Logica Teste', tempo_minutos: 20, perguntas: [
      { tipo: 'multipla', enunciado: '2+2?', alternativas: ['3', '4'], gabarito: 1 },
      { tipo: 'dissertativa', enunciado: 'Conte sua experiencia' } ] } });
  assert.equal(teste.json.sucesso, true, JSON.stringify(teste.json));
  const aplicar = await api('/api/recrutamento/aplicacoes', { method: 'POST', token: tokenA,
    body: { candidato_id: candidatoId, teste_id: teste.json.teste.id, prazo_dias: 7 } });
  assert.equal(aplicar.json.sucesso, true, JSON.stringify(aplicar.json));
  const tokenTeste = aplicar.json.link_teste.split('/').pop();
  const telaTeste = await api('/api/publico/teste/' + tokenTeste);
  assert.equal(telaTeste.json.sucesso, true);
  assert.ok(telaTeste.json.teste.perguntas.every(p => p.gabarito === undefined));
  const respostas = {};
  for (const p of telaTeste.json.teste.perguntas) respostas[p.id] = p.tipo === 'dissertativa' ? 'Vendi muito.' : '4';
  const responder = await api('/api/publico/teste/' + tokenTeste + '/responder',
    { method: 'POST', body: { respostas, iniciado_em: new Date().toISOString() } });
  assert.equal(responder.json.sucesso, true, JSON.stringify(responder.json));
  const responder2 = await api('/api/publico/teste/' + tokenTeste + '/responder', { method: 'POST', body: { respostas } });
  assert.equal(responder2.status, 409);

  // Nota, etapa e contratacao gerando funcionario sem redigitar.
  const nota = await api('/api/recrutamento/candidatos/' + candidatoId, { method: 'POST', token: tokenA, body: { nota: 'Boa entrevista.' } });
  assert.equal(nota.json.sucesso, true);
  const mover = await api('/api/recrutamento/candidatos/' + candidatoId, { method: 'POST', token: tokenA, body: { etapa: 'entrevista' } });
  assert.equal(mover.json.sucesso, true);
  const contratar = await api('/api/recrutamento/candidatos/' + candidatoId, { method: 'POST', token: tokenA, body: { etapa: 'contratado' } });
  assert.equal(contratar.json.sucesso, true, JSON.stringify(contratar.json));
  assert.ok(contratar.json.contratacao.matricula.startsWith('RH-'));
  assert.ok(contratar.json.contratacao.senha_temporaria.length >= 8);
  const funcionarios = await api('/api/funcionarios', { token: tokenA });
  const novoFunc = (funcionarios.json.funcionarios || []).find(f => f.matricula === contratar.json.contratacao.matricula);
  assert.ok(novoFunc, 'funcionario criado');
  assert.equal(novoFunc.nome, 'Ana Candidata');
  assert.equal(novoFunc.cargo, 'Vendedor Teste');
  // Perfil pelo cargo: vendedor nivel 3 (autentica caixa), nao nivel 1.
  assert.equal(novoFunc.role, 'vendedor');
  assert.equal(novoFunc.nivel_permissao, 3);
  assert.equal(novoFunc.email, 'ana@exemplo.com');
  // Login do novo funcionario com senha temporaria funciona.
  const loginNovo = await api('/api/login', { method: 'POST', body: { nome_empresa: String(empresaA), matricula: contratar.json.contratacao.matricula, senha: contratar.json.contratacao.senha_temporaria } });
  assert.equal(loginNovo.status, 200, JSON.stringify(loginNovo.json));

  // Aplicacao corrigida visivel ao RH com nota 100; auditoria completa.
  const leitura = await api('/api/recrutamento', { token: tokenA });
  assert.equal(leitura.json.recrutamento.aplicacoes[0].nota, 100);
  assert.ok(leitura.json.recrutamento.auditoria.some(a => a.acao === 'candidato_contratado'));
  assert.equal(leitura.json.recrutamento.contratados.length, 1);
  assert.ok(!JSON.stringify(leitura.json).includes('dados_base64'), 'documento nao vaza na lista');

  // Banco de talentos: promissor com opt-in fica vinculado; sem opt-in
  // fica liberado; revogar libera; contratado saiu da lista de candidatos.
  assert.equal(leitura.json.recrutamento.candidatos.length, 0, 'contratado nao e mais candidato');
  assert.equal(leitura.json.recrutamento.contratados.length, 1);
  const cabBeto = await criarContaCandidato(empresaA, 'Beto Promissor', 'beto@exemplo.com');
  const cand2 = await api('/api/publico/vagas/' + empresaA + '/' + vagaId + '/candidatar',
    { method: 'POST', headers: cabBeto, body: { nome: 'Beto Promissor', consentimento_lgpd: true, banco_talentos_opt_in: true } });
  assert.equal(cand2.json.sucesso, true, JSON.stringify(cand2.json));
  const banco = await api('/api/recrutamento/candidatos/' + cand2.json.candidato_id, { method: 'POST', token: tokenA, body: { acao: 'banco_talentos' } });
  assert.equal(banco.json.sucesso, true, JSON.stringify(banco.json));
  const travado = await api('/api/publico/vagas/' + empresaA + '/' + vagaId + '/candidatar',
    { method: 'POST', headers: cabBeto, body: { nome: 'Beto Promissor', consentimento_lgpd: true } });
  assert.equal(travado.status, 409, 'vinculado ao banco nao se inscreve de novo na empresa');
  const leitura2 = await api('/api/recrutamento', { token: tokenA });
  const beto = leitura2.json.recrutamento.candidatos.find(c => c.id === cand2.json.candidato_id);
  assert.equal(beto.situacao, 'banco_talentos');
  await api('/api/recrutamento/candidatos/' + cand2.json.candidato_id, { method: 'POST', token: tokenA, body: { acao: 'validar_manual' } });
  const areaBeto = await api('/api/recrutamento', { token: tokenA });
  assert.ok(areaBeto.json.recrutamento.auditoria.some(a => a.acao === 'candidato_banco_talentos'));
  // Sem opt-in: RH nao consegue mandar ao banco; reprovado = liberado.
  const cabCaio = await criarContaCandidato(empresaA, 'Caio Livre', 'caio@exemplo.com');
  const cand3 = await api('/api/publico/vagas/' + empresaA + '/' + vagaId + '/candidatar',
    { method: 'POST', headers: cabCaio, body: { nome: 'Caio Livre', consentimento_lgpd: true } });
  const bancoSemOptIn = await api('/api/recrutamento/candidatos/' + cand3.json.candidato_id, { method: 'POST', token: tokenA, body: { acao: 'banco_talentos' } });
  assert.equal(bancoSemOptIn.status, 400);
  await api('/api/recrutamento/candidatos/' + cand3.json.candidato_id, { method: 'POST', token: tokenA, body: { etapa: 'reprovado' } });
  const leitura3 = await api('/api/recrutamento', { token: tokenA });
  assert.equal(leitura3.json.recrutamento.candidatos.find(c => c.id === cand3.json.candidato_id).situacao, 'liberado');

  // Despublicar tira do publico na hora.
  await api('/api/recrutamento/vagas/' + vagaId, { method: 'POST', token: tokenA, body: { acao: 'despublicar' } });
  publico = await api('/api/publico/vagas/' + empresaA);
  assert.deepEqual(publico.json.vagas, []);
});
