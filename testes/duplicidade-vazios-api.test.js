'use strict';
/**
 * Matriz de duplicidade, mensagens de erro e cadastro vazio (2026-12-13):
 * recrutamento (vaga/teste/aplicação/candidatura duplicados, banco de
 * talentos, vazios/espaços, tipos errados, e-mail/telefone inválidos,
 * documento grande/proibido/disfarçado, código errado/expirado/reusado)
 * e cadastros principais (empresa/cliente/produto/fornecedor).
 * Critério: sem duplicar dado, mensagem clara em português, nada de
 * 500 nem sucesso falso.
 * Executar: node --test testes/duplicidade-vazios-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-duplicidade-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credencial sintética local, não é credencial real.
const SENHA = 'teste-duplicidade-123';
const PDF = Buffer.from('%PDF-1.4 certificado de teste').toString('base64');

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
    env: { ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false',
      SUPABASE_URL: '', SUPABASE_KEY: '', WHATSAPP_WEBHOOK_TOKEN: '',
      ATENDIMENTO_WEBHOOK_TOKEN: '', BOT_TOKEN: '', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '' },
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
  assert.ok(resposta.status < 500, caminho + ' retornou ' + resposta.status + ': ' + JSON.stringify(json));
  return { status: resposta.status, json };
}
function recusado(r, status, trecho) {
  assert.equal(r.status, status, JSON.stringify(r.json));
  assert.equal(r.json.sucesso, false, JSON.stringify(r.json));
  assert.ok(String(r.json.erro || '').includes(trecho), 'erro deveria citar "' + trecho + '": ' + JSON.stringify(r.json));
}
// Ajusta o estado local do recrutamento (só no arquivo de teste) para
// conhecer o código de validação e forçar expiração.
function ajustarCandidato(email, mudanca) {
  const dados = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  const linha = (dados.configuracoes_sistema || []).find(r => r.chave === 'recrutamento');
  assert.ok(linha, 'estado de recrutamento gravado');
  const estado = JSON.parse(linha.valor);
  const cand = estado.candidatos.find(c => c.email === email);
  assert.ok(cand, 'candidato ' + email);
  mudanca(cand);
  linha.valor = JSON.stringify(estado);
  fs.writeFileSync(DATA_FILE, JSON.stringify(dados));
}
const hashCodigo = (codigo) => crypto.createHash('sha256').update(codigo).digest('hex');

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('duplicidade/vazios: recrutamento + cadastros principais sem duplicar e sem sucesso falso', async () => {
  await subir();

  // --- Empresa: vazio, espaços, tipos errados, senha só de espaços ---
  recusado(await api('/api/cadastro-empresa', { method: 'POST', body: {} }), 400, 'nome da empresa');
  recusado(await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: '   ', nome_adm: 'Adm', email: 'a@exemplo.com', matricula: 'TST-DUP-1', senha: SENHA } }), 400, 'nome da empresa');
  recusado(await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: { x: 1 }, nome_adm: 'Adm', email: 'a@exemplo.com', matricula: 'TST-DUP-1', senha: SENHA } }), 400, 'inválido');
  recusado(await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: 'Empresa X', nome_adm: 'Adm', email: 'ruim', matricula: 'TST-DUP-1', senha: SENHA } }), 400, 'e-mail válido');
  recusado(await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: 'Empresa X', nome_adm: 'Adm', email: 'a@exemplo.com', matricula: 'TST-DUP-1', senha: '        ' } }), 400, 'senha');
  const cadastro = await api('/api/cadastro-empresa', { method: 'POST',
    body: { nome_empresa: 'Empresa Duplicidade', nome_adm: 'Adm Dup', email: 'dup@exemplo.com', matricula: 'TST-DUP-ADM', senha: SENHA } });
  assert.equal(cadastro.json.sucesso, true, JSON.stringify(cadastro.json));
  // Matrícula igual em OUTRA empresa/grupo é permitida (regra do
  // Leandro, 2026-12-13): unicidade é por empresa, login desambigua
  // pela senha. Senha diferente aqui para o login cair na empresa certa.
  const cadastroOutra = await api('/api/cadastro-empresa', { method: 'POST',
    body: { nome_empresa: 'Outra Empresa', nome_adm: 'Adm Dois', email: 'dois@exemplo.com', matricula: 'tst-dup-adm', senha: SENHA + '-outra' } });
  assert.equal(cadastroOutra.json.sucesso, true, JSON.stringify(cadastroOutra.json));
  const loginOutra = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cadastroOutra.json.empresa.id), matricula: 'tst-dup-adm', senha: SENHA + '-outra' } });
  assert.ok(loginOutra.json.token || loginOutra.json.sessao_token, JSON.stringify(loginOutra.json));
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cadastro.json.empresa.id), matricula: 'TST-DUP-ADM', senha: SENHA } });
  const token = login.json.token || login.json.sessao_token;
  assert.ok(token);
  const inicial = await api('/api/recrutamento', { token });
  const empresaId = inicial.json.recrutamento.empresa_id;

  // --- Vaga: vazia, espaços, tipos errados, duplicada idêntica ---
  recusado(await api('/api/recrutamento/vagas', { method: 'POST', token, body: {} }), 400, 'cargo');
  recusado(await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: '   ' } }), 400, 'cargo');
  recusado(await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: { x: 1 } } }), 400, 'inválido');
  recusado(await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Vendedor', salario: 'abc' } }), 400, 'Salário inválido');
  recusado(await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Vendedor', salario: true } }), 400, 'Salário inválido');
  recusado(await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Vendedor', tipo: 'X' } }), 400, 'Tipo de vaga inválido');
  recusado(await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Vendedor', prazo: '2027-02-31' } }), 400, 'Data de fim das inscrições inválida');
  const vagaBody = { cargo: 'Vendedor Dup', area: 'Comercial', tipo: 'CLT', descricao: 'Vender.', requisitos: 'Experiência.' };
  const vaga = await api('/api/recrutamento/vagas', { method: 'POST', token, body: vagaBody });
  assert.equal(vaga.json.sucesso, true, JSON.stringify(vaga.json));
  const vagaId = vaga.json.vaga.id;
  recusado(await api('/api/recrutamento/vagas', { method: 'POST', token, body: { ...vagaBody, cargo: ' vendedor dup ' } }), 409, 'vaga idêntica');
  // Mesmo cargo, descrição diferente = vaga real distinta, permitida.
  const vaga2 = await api('/api/recrutamento/vagas', { method: 'POST', token, body: { ...vagaBody, descricao: 'Vender no turno da noite.' } });
  assert.equal(vaga2.json.sucesso, true, JSON.stringify(vaga2.json));
  recusado(await api('/api/recrutamento/vagas/' + vagaId, { method: 'POST', token, body: { acao: 'explodir' } }), 400, 'Ação inválida');
  recusado(await api('/api/recrutamento/vagas/' + vagaId, { method: 'POST', token, body: {} }), 400, 'Nada para atualizar');
  recusado(await api('/api/recrutamento/vagas/' + vaga2.json.vaga.id, { method: 'POST', token, body: { descricao: 'Vender.' } }), 409, 'idêntica');
  await api('/api/recrutamento/vagas/' + vagaId, { method: 'POST', token, body: { acao: 'publicar' } });

  // --- Candidatura: conta do candidato primeiro (fluxo 21/12), depois
  // vazia, espaços, tipos, contatos, documentos ---
  const candidatar = '/api/publico/vagas/' + empresaId + '/' + vagaId + '/candidatar';
  const contaCandidato = '/api/publico/vagas/' + empresaId + '/candidato/conta';
  // Sem conta nao candidata (401), mesmo com LGPD aceita.
  recusado(await api(candidatar, { method: 'POST', body: { nome: 'Ana Dup', email: 'ana@exemplo.com', consentimento_lgpd: true } }), 401, 'conta de candidato');
  // Validacoes de identidade/LGPD valem na criacao da conta.
  recusado(await api(contaCandidato, { method: 'POST', body: {} }), 400, 'LGPD');
  recusado(await api(contaCandidato, { method: 'POST', body: { nome: '   ', email: 'ana@exemplo.com', senha: 'senha-ana-123', consentimento_lgpd: true } }), 400, 'nome completo');
  recusado(await api(contaCandidato, { method: 'POST', body: { nome: { x: 1 }, email: 'ana@exemplo.com', senha: 'senha-ana-123', consentimento_lgpd: true } }), 400, 'inválido');
  recusado(await api(contaCandidato, { method: 'POST', body: { nome: 'Ana Dup', email: 'ana@@', senha: 'senha-ana-123', consentimento_lgpd: true } }), 400, 'e-mail válido');
  recusado(await api(contaCandidato, { method: 'POST', body: { nome: 'Ana Dup', email: 'ana@exemplo.com', telefone: '123', senha: 'senha-ana-123', consentimento_lgpd: true } }), 400, 'Telefone inválido');
  const contaAna = await api(contaCandidato, { method: 'POST', body: { nome: 'Ana Dup', email: 'ana@exemplo.com', telefone: '(41) 99999-8888', senha: 'senha-ana-123', consentimento_lgpd: true } });
  assert.equal(contaAna.json.sucesso, true, JSON.stringify(contaAna.json));
  const cabCand = { 'x-candidato-token': contaAna.json.token_candidato };
  // Com conta, sem LGPD da candidatura recusa; tipos/documentos idem.
  recusado(await api(candidatar, { method: 'POST', headers: cabCand, body: {} }), 400, 'LGPD');
  recusado(await api(candidatar, { method: 'POST', headers: cabCand, body: { nome: '   ', consentimento_lgpd: true } }), 400, 'nome completo');
  recusado(await api(candidatar, { method: 'POST', headers: cabCand, body: { nome: { x: 1 }, consentimento_lgpd: true } }), 400, 'inválido');
  recusado(await api(candidatar, { method: 'POST', headers: cabCand, body: { nome: 'Ana Dup', telefone: '123', consentimento_lgpd: true } }), 400, 'Telefone inválido');
  recusado(await api(candidatar, { method: 'POST', headers: cabCand, body: { nome: 'Ana Dup', consentimento_lgpd: true,
    documentos: [{ nome: 'virus.exe', dados_base64: 'AAAA' }] } }), 400, 'tipo não permitido');
  recusado(await api(candidatar, { method: 'POST', headers: cabCand, body: { nome: 'Ana Dup', consentimento_lgpd: true,
    documentos: [{ nome: 'cert.pdf', dados_base64: Buffer.from('MZ executavel disfarcado').toString('base64') }] } }), 400, 'não é um PDF de verdade');
  recusado(await api(candidatar, { method: 'POST', headers: cabCand, body: { nome: 'Ana Dup', consentimento_lgpd: true,
    documentos: [{ nome: 'cert.pdf', dados_base64: '' }] } }), 400, 'vazio');
  recusado(await api(candidatar, { method: 'POST', headers: cabCand, body: { nome: 'Ana Dup', consentimento_lgpd: true,
    documentos: [{ nome: 'cert.pdf', dados_base64: 'A'.repeat(700004) }] } }), 400, 'muito grande');
  const cand = await api(candidatar, { method: 'POST', headers: cabCand, body: { nome: 'Ana Dup',
    telefone: '(41) 99999-8888', consentimento_lgpd: true, banco_talentos_opt_in: true,
    documentos: [{ nome: 'cert.pdf', dados_base64: PDF }] } });
  assert.equal(cand.json.sucesso, true, JSON.stringify(cand.json));
  const candidatoId = cand.json.candidato_id;
  const dupEmail = await api(candidatar, { method: 'POST', headers: cabCand, body: { nome: 'Ana Dup', consentimento_lgpd: true } });
  assert.equal(dupEmail.json.ja_candidatado, true, JSON.stringify(dupEmail.json));
  const contaOutra = await api(contaCandidato, { method: 'POST', body: { nome: 'Outra Pessoa', email: 'outra@exemplo.com', telefone: '41999998888', senha: 'senha-outra-123', consentimento_lgpd: true } });
  assert.equal(contaOutra.json.sucesso, true, JSON.stringify(contaOutra.json));
  const dupTel = await api(candidatar, { method: 'POST', headers: { 'x-candidato-token': contaOutra.json.token_candidato }, body: { nome: 'Outra Pessoa', telefone: '41999998888', consentimento_lgpd: true } });
  assert.equal(dupTel.json.ja_candidatado, true, JSON.stringify(dupTel.json));

  // --- Código de validação: vazio, errado, expirado, reusado ---
  const confirmar = '/api/publico/vagas/' + empresaId + '/candidato/confirmar';
  recusado(await api(confirmar, { method: 'POST', body: { email: 'ana@exemplo.com', codigo: '' } }), 400, '6 dígitos');
  recusado(await api(confirmar, { method: 'POST', body: { email: 'ana@exemplo.com', codigo: '000000' } }), 400, 'Código incorreto');
  await parar();
  ajustarCandidato('ana@exemplo.com', (c) => {
    c.validacao.codigo_hash = hashCodigo('123456');
    c.validacao.expira_em = new Date(Date.now() - 60000).toISOString();
    c.validacao.tentativas = 0;
  });
  await subir();
  recusado(await api(confirmar, { method: 'POST', body: { email: 'ana@exemplo.com', codigo: '123456' } }), 410, 'Código expirado');
  await parar();
  ajustarCandidato('ana@exemplo.com', (c) => { c.validacao.expira_em = new Date(Date.now() + 30 * 60000).toISOString(); });
  await subir();
  const confirmado = await api(confirmar, { method: 'POST', body: { email: 'ana@exemplo.com', codigo: '123456' } });
  assert.equal(confirmado.json.sucesso, true, JSON.stringify(confirmado.json));
  recusado(await api(confirmar, { method: 'POST', body: { email: 'ana@exemplo.com', codigo: '123456' } }), 404, 'já ter sido usado');

  // --- Banco de talentos: reinscrever travado, revogar libera sem duplicar ---
  const banco = await api('/api/recrutamento/candidatos/' + candidatoId, { method: 'POST', token, body: { acao: 'banco_talentos' } });
  assert.equal(banco.json.sucesso, true, JSON.stringify(banco.json));
  recusado(await api(candidatar, { method: 'POST', headers: cabCand, body: { nome: 'Ana Dup', consentimento_lgpd: true } }), 409, 'banco de talentos');
  recusado(await api('/api/recrutamento/candidatos/' + candidatoId, { method: 'POST', token, body: { acao: 'explodir' } }), 400, 'Ação inválida');
  recusado(await api('/api/recrutamento/candidatos/' + candidatoId, { method: 'POST', token, body: {} }), 400, 'Nada para atualizar');
  recusado(await api('/api/recrutamento/candidatos/' + candidatoId, { method: 'POST', token, body: { etapa: 'contratado', nota: '   ' } }), 400, 'nota');
  const areaToken = confirmado.json.area_candidato.split('/').pop();
  recusado(await api('/api/publico/candidato/' + areaToken + '/banco-talentos', { method: 'POST', body: { opt_in: 'sim' } }), 400, 'sim ou não');
  const revogar = await api('/api/publico/candidato/' + areaToken + '/banco-talentos', { method: 'POST', body: { opt_in: false } });
  assert.equal(revogar.json.sucesso, true, JSON.stringify(revogar.json));
  const reinscricao = await api(candidatar, { method: 'POST', headers: cabCand, body: { nome: 'Ana Dup',
    telefone: '(41) 99999-8888', consentimento_lgpd: true } });
  assert.equal(reinscricao.json.sucesso, true, JSON.stringify(reinscricao.json));
  assert.equal(reinscricao.json.candidato_id, candidatoId, 'reinscrição reaproveita o registro, sem duplicar candidato');

  // --- Teste/avaliação: vazio, tipos, duplicado, aplicação duplicada ---
  recusado(await api('/api/recrutamento/testes', { method: 'POST', token, body: {} }), 400, 'título');
  recusado(await api('/api/recrutamento/testes', { method: 'POST', token, body: { titulo: '   ', perguntas: [] } }), 400, 'título');
  recusado(await api('/api/recrutamento/testes', { method: 'POST', token, body: { titulo: { x: 1 }, perguntas: [{ enunciado: 'Q?', alternativas: ['a', 'b'], gabarito: 0 }] } }), 400, 'inválido');
  recusado(await api('/api/recrutamento/testes', { method: 'POST', token, body: { titulo: 'Teste X', perguntas: [{ enunciado: 'Q?', alternativas: ['a', 'a'], gabarito: 0 }] } }), 400, 'alternativas repetidas');
  recusado(await api('/api/recrutamento/testes', { method: 'POST', token, body: { titulo: 'Teste X', perguntas: [{ enunciado: 'Q?', alternativas: ['a', 'b'], gabarito: '0' }] } }), 400, 'gabarito');
  const testeBody = { titulo: 'Lógica Dup', tempo_minutos: 20, perguntas: [
    { tipo: 'multipla', enunciado: '2+2?', alternativas: ['3', '4'], gabarito: 1 },
    { tipo: 'dissertativa', enunciado: 'Conte sua experiência' } ] };
  const teste = await api('/api/recrutamento/testes', { method: 'POST', token, body: testeBody });
  assert.equal(teste.json.sucesso, true, JSON.stringify(teste.json));
  recusado(await api('/api/recrutamento/testes', { method: 'POST', token, body: testeBody }), 409, 'teste idêntico');
  // Editar teste nao tem rota (apagada como morta, sem chamador no front).
  recusado(await api('/api/recrutamento/aplicacoes', { method: 'POST', token, body: {} }), 400, 'candidato');
  recusado(await api('/api/recrutamento/aplicacoes', { method: 'POST', token, body: { candidato_id: candidatoId, teste_id: teste.json.teste.id, prazo_dias: 'abc' } }), 400, 'Prazo');
  const aplicacao = await api('/api/recrutamento/aplicacoes', { method: 'POST', token,
    body: { candidato_id: candidatoId, teste_id: teste.json.teste.id, prazo_dias: 7 } });
  assert.equal(aplicacao.json.sucesso, true, JSON.stringify(aplicacao.json));
  recusado(await api('/api/recrutamento/aplicacoes', { method: 'POST', token,
    body: { candidato_id: candidatoId, teste_id: teste.json.teste.id, prazo_dias: 7 } }), 409, 'já foi aplicado');
  const linkTeste = aplicacao.json.link_teste.split('/').pop();
  recusado(await api('/api/publico/teste/' + linkTeste + '/responder', { method: 'POST', body: { respostas: {} } }), 400, 'Responda todas');
  const tela = await api('/api/publico/teste/' + linkTeste);
  const respostas = {};
  for (const p of tela.json.teste.perguntas) respostas[p.id] = p.tipo === 'dissertativa' ? 'Vendi muito.' : '4';
  const respondido = await api('/api/publico/teste/' + linkTeste + '/responder', { method: 'POST', body: { respostas } });
  assert.equal(respondido.json.sucesso, true, JSON.stringify(respondido.json));
  recusado(await api('/api/publico/teste/' + linkTeste + '/responder', { method: 'POST', body: { respostas } }), 409, 'já foi respondido');

  // --- Cliente/produto/fornecedor: vazios, tipos, contatos, duplicidade ---
  recusado(await api('/api/clientes/salvar', { method: 'POST', token, body: {} }), 400, 'obrigatório');
  recusado(await api('/api/clientes/salvar', { method: 'POST', token, body: { nome: '   ' } }), 400, 'obrigatório');
  recusado(await api('/api/clientes/salvar', { method: 'POST', token, body: { nome: { x: 1 } } }), 400, 'inválido');
  recusado(await api('/api/clientes/salvar', { method: 'POST', token, body: { nome: 'Cli Dup', email: 'ruim' } }), 400, 'E-mail inválido');
  recusado(await api('/api/clientes/salvar', { method: 'POST', token, body: { nome: 'Cli Dup', telefone: 'abc' } }), 400, 'Telefone do cliente inválido');
  const cliente = await api('/api/clientes/salvar', { method: 'POST', token,
    body: { nome: 'Cli Dup', email: 'cli@exemplo.com', telefone: '(41) 98888-7777' } });
  assert.equal(cliente.json.sucesso, true, JSON.stringify(cliente.json));
  recusado(await api('/api/clientes/salvar', { method: 'POST', token, body: { nome: 'Cli Dois', email: 'CLI@exemplo.com' } }), 409, 'este e-mail');
  recusado(await api('/api/clientes/salvar', { method: 'POST', token, body: { nome: 'Cli Três', telefone: '41988887777' } }), 409, 'este telefone');

  recusado(await api('/api/produtos/salvar', { method: 'POST', token, body: {} }), 400, 'obrigatório');
  recusado(await api('/api/produtos/salvar', { method: 'POST', token, body: { nome: '   ', preco_venda: 10 } }), 400, 'obrigatório');
  recusado(await api('/api/produtos/salvar', { method: 'POST', token, body: { nome: 'Prod Dup' } }), 400, 'preço');
  recusado(await api('/api/produtos/salvar', { method: 'POST', token, body: { nome: 'Prod Dup', preco_venda: 'abc' } }), 400, 'inválido');
  recusado(await api('/api/produtos/salvar', { method: 'POST', token, body: { nome: 'Prod Dup', preco_venda: true } }), 400, 'inválido');
  const produto = await api('/api/produtos/salvar', { method: 'POST', token,
    body: { nome: 'Prod Dup', sku: 'SKU-DUP-1', preco_venda: 10 } });
  assert.equal(produto.json.sucesso, true, JSON.stringify(produto.json));
  recusado(await api('/api/produtos/salvar', { method: 'POST', token, body: { nome: 'Prod Dois', sku: 'sku-dup-1', preco_venda: 12 } }), 409, 'SKU');

  recusado(await api('/api/fornecedores/salvar', { method: 'POST', token, body: {} }), 400, 'obrigatório');
  recusado(await api('/api/fornecedores/salvar', { method: 'POST', token, body: { nome: '   ' } }), 400, 'obrigatório');
  recusado(await api('/api/fornecedores/salvar', { method: 'POST', token, body: { nome: 'Forn Dup', email: 'ruim' } }), 400, 'E-mail inválido');
  recusado(await api('/api/fornecedores/salvar', { method: 'POST', token, body: { nome: 'Forn Dup', telefone: '123' } }), 400, 'Telefone do fornecedor inválido');
  const fornecedor = await api('/api/fornecedores/salvar', { method: 'POST', token,
    body: { nome: 'Forn Dup', email: 'forn@exemplo.com', telefone: '(41) 3333-4444' } });
  assert.equal(fornecedor.json.sucesso, true, JSON.stringify(fornecedor.json));
  recusado(await api('/api/fornecedores/salvar', { method: 'POST', token, body: { nome: 'Forn Dois', email: 'forn@exemplo.com' } }), 409, 'este e-mail');
  recusado(await api('/api/fornecedores/salvar', { method: 'POST', token, body: { nome: 'Forn Três', telefone: '4133334444' } }), 409, 'este telefone');

  // Contagens finais: nada duplicou.
  const estado = await api('/api/recrutamento', { token });
  assert.equal(estado.json.recrutamento.vagas.length, 2);
  assert.equal(estado.json.recrutamento.candidatos.length, 1);
  assert.equal(estado.json.recrutamento.testes.length, 1);
  assert.equal(estado.json.recrutamento.aplicacoes.length, 1);
});
