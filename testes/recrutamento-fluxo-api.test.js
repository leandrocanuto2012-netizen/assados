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
  // Foto + genero/cor-raca/PCD opcionais autodeclarados (LGPD): invalidos,
  // sem aceite e foto falsa recusam; valido propaga conta/candidatura/RH.
  const pngFoto = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.from('foto-ana')]).toString('base64');
  assert.equal((await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { genero: 'x', consentimento_dados_opcionais: true } })).status, 400);
  assert.equal((await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { pcd: {}, consentimento_dados_opcionais: true } })).status, 400);
  assert.equal((await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { cor_raca: 'parda' } })).status, 400);
  assert.equal((await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { foto: { nome: 'foto.png', dados_base64: Buffer.from('nao e png').toString('base64') }, consentimento_dados_opcionais: true } })).status, 400);
  const perfilEdit = await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { genero: 'feminino', cor_raca: 'parda', pcd: 'nao', foto: { nome: 'ana.png', dados_base64: pngFoto }, consentimento_dados_opcionais: true } });
  assert.equal(perfilEdit.json.sucesso, true, JSON.stringify(perfilEdit.json));
  assert.equal(perfilEdit.json.conta.genero, 'feminino'); assert.equal(perfilEdit.json.conta.cor_raca, 'parda');
  assert.equal(perfilEdit.json.conta.pcd, 'nao'); assert.ok(perfilEdit.json.conta.foto.data_uri.startsWith('data:image/png;base64,'));
  const areaPerfil = await api('/api/publico/candidato/' + areaToken);
  assert.equal(areaPerfil.json.candidato.genero, 'feminino'); assert.ok(areaPerfil.json.candidato.foto.data_uri);
  const resumoPerfil = await api('/api/recrutamento', { token });
  const anaPerfil = resumoPerfil.json.recrutamento.candidatos.find(c => c.email === 'ana.nova@exemplo.com');
  assert.equal(anaPerfil.genero, 'feminino'); assert.equal(anaPerfil.cor_raca, 'parda'); assert.equal(anaPerfil.pcd, 'nao');
  assert.equal(anaPerfil.foto.nome, 'ana.png'); assert.equal(anaPerfil.foto.dados_base64, undefined);
  assert.equal((await fetch(base + '/api/recrutamento/candidatos/' + anaPerfil.id + '/foto')).status, 401);
  const fotoRh = await fetch(base + '/api/recrutamento/candidatos/' + anaPerfil.id + '/foto', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(fotoRh.status, 200); assert.match(fotoRh.headers.get('content-type') || '', /image\/png/);
  // Editar so telefone mantendo perfil ja consentido nao pede aceite de novo.
  assert.equal((await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { telefone: '(41) 97777-0001' } })).json.sucesso, true);
  // Limpar opcionais e remover foto vale na hora.
  // Foto grande (Leandro 21/12): acima dos ~500 KB antigos aceita
  // (tela comprime foto de celular; servidor guarda ate 2 MB);
  // acima de 2 MB e dimensoes absurdas recusam.
  const pngGrande = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(900000)]).toString('base64');
  const fotoGrande = await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { foto: { nome: 'ana-grande.png', dados_base64: pngGrande }, consentimento_dados_opcionais: true } });
  assert.equal(fotoGrande.json.sucesso, true, JSON.stringify(fotoGrande.json).slice(0, 300));
  const pngEnorme = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(2 * 1024 * 1024 + 1000)]).toString('base64');
  assert.equal((await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { foto: { nome: 'ana-enorme.png', dados_base64: pngEnorme }, consentimento_dados_opcionais: true } })).status, 400);
  const ihdr = Buffer.alloc(33); Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]).copy(ihdr); ihdr.writeUInt32BE(13, 8); ihdr.write('IHDR', 12, 'latin1'); ihdr.writeUInt32BE(20000, 16); ihdr.writeUInt32BE(20000, 20);
  assert.equal((await api(meusDados, { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { foto: { nome: 'bomba.png', dados_base64: ihdr.toString('base64') }, consentimento_dados_opcionais: true } })).status, 400);
  const perfilLimpo = await api('/api/publico/candidato/' + areaToken + '/meus-dados', { method: 'POST', body: { genero: '', cor_raca: '', pcd: '', foto: null } });
  assert.equal(perfilLimpo.json.sucesso, true, JSON.stringify(perfilLimpo.json));
  assert.equal(perfilLimpo.json.candidato.genero, ''); assert.equal(perfilLimpo.json.candidato.foto, null);
  // Tela separada bonitinha + exemplo visivel + aplicar direto do teste criado.
  const dash = fs.readFileSync(path.join(RAIZ, 'public/dashboard.html'), 'utf8');
  for (const trecho of ['4 · Candidatos e acompanhamento', 'Manual: como criar um teste', 'quantos testes quiser', 'nota final soma a múltipla escolha + a dissertativa', 'Preencher formulário com este exemplo', 'Testes criados — aplicar', 'Aplicar este teste', 'aplicarTesteDiretoRecrutamento']) assert.ok(dash.includes(trecho), trecho);
  const vagasHtml = fs.readFileSync(path.join(RAIZ, 'public/vagas.html'), 'utf8');
  assert.ok(vagasHtml.includes('Minhas candidaturas — acompanhamento'));
  for (const trecho of ['Alterar meus dados', 'salvarMeusDados', 'candidato/meus-dados', 'Foto do candidato', 'até 15 MB', 'comprimimos automaticamente', '/foto-candidato.js', 'LcaFotoCandidato.previa', 'Gênero (opcional)', 'Cor/raça (opcional)', 'PCD — pessoa com deficiência (opcional)', 'consentimento_dados_opcionais', 'Remover minha foto']) assert.ok(vagasHtml.includes(trecho), trecho);
  const candidatoHtml = fs.readFileSync(path.join(RAIZ, 'public/candidato.html'), 'utf8');
  for (const trecho of ['Alterar meus dados', 'salvarMeusDados', '/meus-dados', 'Foto do candidato', 'até 15 MB', 'comprimimos automaticamente', '/foto-candidato.js', 'foto-topo', 'cabecalho-candidato', 'Gênero (opcional)', 'Cor/raça (opcional)', 'PCD — pessoa com deficiência (opcional)', 'dRemoverFoto']) assert.ok(candidatoHtml.includes(trecho), trecho);
  for (const trecho of ['Gênero (opcional, autodeclarado)', 'Cor/raça (opcional, autodeclarada)', 'PCD (opcional, autodeclarado)', '/foto']) assert.ok(dash.includes(trecho), trecho);
  // Area candidato bonitinha: caixinhas separadas, salvo, ja candidatado, documentos, voltar/sair.
  for (const trecho of ['Já estou candidatado', 'mostrarSalvo', '✓ ', 'Anexar documento', 'Adicionar documento', 'Trocar documento', 'Excluir documento', '← Voltar ao site', 'function voltar(){ location.href = linkSite; }', 'linkSite = r.link_site', 'Sair da candidatura', '/documentos/apagar', 'substituir_id']) assert.ok(candidatoHtml.includes(trecho), trecho);
  assert.ok(!candidatoHtml.includes('history.back()'), 'voltar do portal nao depende do historico');
  for (const trecho of ['Já estou candidatado', 'salvoMeusDados', '✓ Salvo!', '← Voltar ao site', 'function voltarSite(){ location.href = linkSite; }', 'linkSite = r.link_site']) assert.ok(vagasHtml.includes(trecho), trecho);
  assert.ok(!vagasHtml.includes('history.back()'), 'voltar das vagas nao depende do historico');
  assert.equal(area.json.ja_candidatado, true);
  assert.ok(String(area.json.link_vagas).startsWith('/vagas/'));
  assert.ok(String(area.json.link_site).startsWith('/loja'), 'voltar chama site/loja da empresa: ' + area.json.link_site);
  const publicoSite = await api('/api/publico/vagas/' + empresaId);
  assert.equal(publicoSite.json.link_site, area.json.link_site);
  assert.deepEqual(area.json.documentos, []);
  const docB64 = Buffer.from('curriculo ana').toString('base64');
  const anexado = await api('/api/publico/candidato/' + areaToken + '/documentos', { method: 'POST', body: { documentos: [{ tipo: 'curriculo', nome: 'curriculo.txt', dados_base64: docB64 }] } });
  assert.equal(anexado.json.sucesso, true, JSON.stringify(anexado.json));
  assert.equal(anexado.json.documentos.length, 1);
  const docId = anexado.json.documentos[0].id; assert.ok(docId);
  const trocado = await api('/api/publico/candidato/' + areaToken + '/documentos', { method: 'POST', body: { substituir_id: docId, documentos: [{ tipo: 'curriculo', nome: 'curriculo-novo.txt', dados_base64: docB64 }] } });
  assert.equal(trocado.json.sucesso, true, JSON.stringify(trocado.json));
  assert.equal(trocado.json.documentos.length, 1);
  assert.equal(trocado.json.documentos[0].nome, 'curriculo-novo.txt');
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/documentos', { method: 'POST', body: { substituir_id: 'doc-inexistente', documentos: [{ nome: 'x.txt', dados_base64: docB64 }] } })).status, 404);
  assert.equal((await api('/api/publico/candidato/token-errado/documentos/apagar', { method: 'POST', body: { id: trocado.json.documentos[0].id } })).status, 404);
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/documentos/apagar', { method: 'POST', body: {} })).status, 400);
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/documentos/apagar', { method: 'POST', body: { id: 'doc-inexistente' } })).status, 404);
  const excluido = await api('/api/publico/candidato/' + areaToken + '/documentos/apagar', { method: 'POST', body: { id: trocado.json.documentos[0].id } });
  assert.equal(excluido.json.sucesso, true, JSON.stringify(excluido.json));
  assert.deepEqual(excluido.json.documentos, []);
  const area2 = await api('/api/publico/candidato/' + areaToken);
  assert.deepEqual(area2.json.documentos, []);
  const resumo3 = await api('/api/recrutamento', { token });
  const ana = resumo3.json.recrutamento.candidatos.find(c => c.email === 'ana.nova@exemplo.com');
  assert.ok(ana);
  assert.equal((await api('/api/recrutamento/aplicacoes', { method: 'POST', token, body: { candidato_id: '', teste_id: exemplo.json.teste.id } })).status, 400);
  const aplicacao = await api('/api/recrutamento/aplicacoes', { method: 'POST', token, body: { candidato_id: ana.id, teste_id: exemplo.json.teste.id, prazo_dias: 7 } });
  assert.equal(aplicacao.json.sucesso, true, JSON.stringify(aplicacao.json));
  assert.match(aplicacao.json.link_teste, /^\/teste\//);
  assert.equal((await api('/api/recrutamento/aplicacoes', { method: 'POST', token, body: { candidato_id: ana.id, teste_id: exemplo.json.teste.id } })).status, 409);
  // Nota -> validar -> entrevista (data + funcionario), avisos e agenda.
  for (const trecho of ['Como funciona — siga a ordem', '1 · Criar vaga', '2 · Vagas e processo', '3 · Criar teste', '4 · Candidatos e acompanhamento', '5 · Nota do teste, validar e agendar entrevista', 'Validar nota', 'Agendar entrevista', 'validarNotaRecrutamento', 'agendarEntrevistaRecrutamento']) assert.ok(dash.includes(trecho), trecho);
  assert.ok(candidatoHtml.includes('Entrevista agendada'));
  const aplicacaoId = aplicacao.json.aplicacao.id;
  assert.equal((await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/validar-nota', { method: 'POST', body: {} })).status, 401);
  assert.equal((await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/validar-nota', { method: 'POST', token, body: {} })).status, 409);
  const entrevistador = resumo3.json.recrutamento.funcionarios[0];
  assert.ok(entrevistador && entrevistador.matricula);
  const dataEntrevista = new Date(Date.now() + 3 * 86400000).toISOString();
  assert.equal((await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/agendar-entrevista', { method: 'POST', token, body: { data_entrevista: dataEntrevista, funcionario_id: entrevistador.id } })).status, 409);
  const tokenTeste = aplicacao.json.link_teste.split('/')[2];
  const respostas = {};
  for (const q of exemplo.json.teste.perguntas) respostas[q.id] = q.tipo === 'dissertativa' ? 'Experiência em balcão.' : q.alternativas[q.gabarito];
  const respondido = await api('/api/publico/teste/' + tokenTeste + '/responder', { method: 'POST', body: { respostas } });
  assert.equal(respondido.json.sucesso, true, JSON.stringify(respondido.json));
  assert.equal((await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/agendar-entrevista', { method: 'POST', token, body: { data_entrevista: dataEntrevista, funcionario_id: entrevistador.id } })).status, 409);
  // Dissertativa: sem nota do avaliador nao valida; invalida recusa.
  assert.equal((await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/validar-nota', { method: 'POST', token, body: {} })).status, 400);
  assert.equal((await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/validar-nota', { method: 'POST', token, body: { nota_dissertativa: 150 } })).status, 400);
  assert.equal((await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/validar-nota', { method: 'POST', token, body: { nota_dissertativa: 'abc' } })).status, 400);
  const validada = await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/validar-nota', { method: 'POST', token, body: { nota_dissertativa: 80 } });
  assert.equal(validada.json.sucesso, true, JSON.stringify(validada.json));
  assert.equal(validada.json.aplicacao.nota, 100);
  assert.equal(validada.json.aplicacao.nota_dissertativa, 80);
  assert.equal(validada.json.aplicacao.nota_final, 90);
  assert.ok(validada.json.aplicacao.nota_validada.em);
  assert.equal((await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/validar-nota', { method: 'POST', token, body: {} })).status, 409);
  assert.equal((await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/agendar-entrevista', { method: 'POST', token, body: { funcionario_id: entrevistador.id } })).status, 400);
  assert.equal((await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/agendar-entrevista', { method: 'POST', token, body: { data_entrevista: '2020-01-01T10:00', funcionario_id: entrevistador.id } })).status, 400);
  assert.equal((await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/agendar-entrevista', { method: 'POST', token, body: { data_entrevista: dataEntrevista } })).status, 400);
  assert.equal((await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/agendar-entrevista', { method: 'POST', token, body: { data_entrevista: dataEntrevista, funcionario_id: 'inexistente' } })).status, 404);
  // Checkbox do candidato: status ligado, canal WhatsApp.
  const notif = await api('/api/publico/candidato/' + areaToken + '/notificacoes', { method: 'POST', body: { ativo: true, novas_vagas: false, status_candidatura: true, canal: 'whatsapp' } });
  assert.equal(notif.json.sucesso, true, JSON.stringify(notif.json));
  const agendada = await api('/api/recrutamento/aplicacoes/' + aplicacaoId + '/agendar-entrevista', { method: 'POST', token, body: { data_entrevista: dataEntrevista, funcionario_id: entrevistador.id } });
  assert.equal(agendada.json.sucesso, true, JSON.stringify(agendada.json));
  assert.equal(agendada.json.entrevista.funcionario_id, String(entrevistador.id));
  const agenda = await api('/api/agenda?usuario=' + encodeURIComponent(entrevistador.matricula), { token });
  assert.ok((agenda.json.compromissos || []).some(i => i.origem === 'entrevista_recrutamento' && /Entrevista/.test(i.titulo)), JSON.stringify(agenda.json));
  const recados = await api('/api/post-its?usuario=' + encodeURIComponent(entrevistador.matricula), { token });
  assert.ok((recados.json.notas || []).some(n => n.origem === 'entrevista_recrutamento' && /entrevistar/.test(n.texto)), JSON.stringify(recados.json));
  const areaEntrevista = await api('/api/publico/candidato/' + areaToken);
  assert.equal(areaEntrevista.json.testes[0].entrevista.entrevistador, entrevistador.nome);
  assert.equal(areaEntrevista.json.testes[0].nota_validada, true);
  assert.ok(areaEntrevista.json.avisos.some(a => a.titulo === 'Entrevista agendada' && a.canal === 'whatsapp'), JSON.stringify(areaEntrevista.json.avisos));
  // Modelos de inferencia prontos: pegar e usar, sem duplicar.
  for (const trecho of ['Testes de inferência prontos', 'Usar este modelo', 'usarModeloInferenciaRecrutamento']) assert.ok(dash.includes(trecho), trecho);
  assert.equal((await api('/api/recrutamento/testes', { method: 'POST', token, body: { modelo_inferencia: 123 } })).status, 400);
  assert.equal((await api('/api/recrutamento/testes', { method: 'POST', token, body: { modelo_inferencia: 'nao-existe' } })).status, 404);
  const modelo = await api('/api/recrutamento/testes', { method: 'POST', token, body: { modelo_inferencia: 'inferencia-logica' } });
  assert.equal(modelo.json.sucesso, true, JSON.stringify(modelo.json));
  assert.match(modelo.json.teste.titulo, /inferência/i);
  assert.equal(modelo.json.teste.perguntas.length, 6);
  const modelo2 = await api('/api/recrutamento/testes', { method: 'POST', token, body: { modelo_inferencia: 'inferencia-logica' } });
  assert.equal(modelo2.json.ja_existia, true);
  assert.equal(modelo2.json.teste.id, modelo.json.teste.id);
  const resumoFinal = await api('/api/recrutamento', { token });
  assert.equal(resumoFinal.json.recrutamento.modelos_inferencia.length, 4);
  const aplicacaoFinal = resumoFinal.json.recrutamento.aplicacoes.find(a => a.id === aplicacaoId);
  assert.ok(aplicacaoFinal.nota_validada && aplicacaoFinal.entrevista);
  assert.equal(resumoFinal.json.recrutamento.candidatos.find(c => c.id === ana.id).etapa, 'entrevista');
  // Proposta: mover etapa + enviar termos; candidato aceita com checkboxes.
  for (const trecho of ['Proposta de contratação', 'Mover para Proposta e enviar', 'enviarPropostaRecrutamento']) assert.ok(dash.includes(trecho), trecho);
  for (const trecho of ['Proposta de contratação', 'normas da empresa', 'LGPD', 'Aceitar proposta', 'aceitarProposta']) assert.ok(candidatoHtml.includes(trecho), trecho);
  assert.equal((await api('/api/recrutamento/candidatos/' + ana.id + '/proposta', { method: 'POST', body: { termos: 'x' } })).status, 401);
  assert.equal((await api('/api/recrutamento/candidatos/' + ana.id + '/proposta', { method: 'POST', token, body: { termos: '  ' } })).status, 400);
  assert.equal((await api('/api/recrutamento/candidatos/' + ana.id + '/proposta', { method: 'POST', token, body: { termos: 'Termos', salario: -1 } })).status, 400);
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/proposta/aceitar', { method: 'POST', body: { concorda_normas: true, concorda_lgpd: true } })).status, 409);
  const proposta = await api('/api/recrutamento/candidatos/' + ana.id + '/proposta', { method: 'POST', token, body: { termos: 'Cargo de balconista, jornada 44h, normas da empresa: pontualidade e uniforme.', salario: 2200, data_inicio: '2027-01-05' } });
  assert.equal(proposta.json.sucesso, true, JSON.stringify(proposta.json));
  assert.equal(proposta.json.etapa, 'proposta');
  const areaProposta = await api('/api/publico/candidato/' + areaToken);
  assert.equal(areaProposta.json.proposta.status, 'aguardando_aceite');
  assert.match(areaProposta.json.proposta.termos, /normas da empresa/);
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/proposta/aceitar', { method: 'POST', body: { concorda_lgpd: true } })).status, 400);
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/proposta/aceitar', { method: 'POST', body: { concorda_normas: true } })).status, 400);
  assert.equal((await api('/api/publico/candidato/token-errado/proposta/aceitar', { method: 'POST', body: { concorda_normas: true, concorda_lgpd: true } })).status, 404);
  const aceite = await api('/api/publico/candidato/' + areaToken + '/proposta/aceitar', { method: 'POST', body: { concorda_normas: true, concorda_lgpd: true } });
  assert.equal(aceite.json.sucesso, true, JSON.stringify(aceite.json));
  assert.equal(aceite.json.proposta.status, 'aceita');
  assert.equal(aceite.json.proposta.aceite.concorda_normas, true);
  assert.equal(aceite.json.proposta.aceite.concorda_lgpd, true);
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/proposta/aceitar', { method: 'POST', body: { concorda_normas: true, concorda_lgpd: true } })).status, 409);
  const resumoProposta = await api('/api/recrutamento', { token });
  const anaProposta = resumoProposta.json.recrutamento.candidatos.find(c => c.id === ana.id);
  assert.equal(anaProposta.etapa, 'proposta');
  assert.equal(anaProposta.proposta.status, 'aceita');
  // Contratado: checklist faltantes -> completa -> exame/laudo -> finalizar.
  for (const trecho of ['Checklist', 'Enviar checklist ao candidato', 'Agendar ASO e enviar ao candidato', 'Local do ASO', 'Responsável — chamado para criar e-mail', 'Sugestão de e-mail', 'Enviar solicitação', 'Dar ok e finalizar contratado']) assert.ok(dash.includes(trecho), trecho);
  for (const trecho of ['Checklist de documentação', 'Completei os documentos', 'ASO admissional — agendamento', 'Confirmar presença no ASO', 'Anexar laudo e dar ok', 'sua integração']) assert.ok(candidatoHtml.includes(trecho), trecho);
  assert.equal((await api('/api/recrutamento/candidatos/' + ana.id + '/finalizar-contratado', { method: 'POST', token, body: { data_integracao: '2027-01-05', horario: '08:00' } })).status, 409);
  assert.equal((await api('/api/recrutamento/candidatos/' + ana.id + '/documentacao', { method: 'POST', token, body: { itens: [] } })).status, 400);
  assert.equal((await api('/api/recrutamento/candidatos/' + ana.id + '/documentacao', { method: 'POST', token, body: { itens: [{ nome: 'RG', status: 'talvez' }] } })).status, 400);
  const checklist = await api('/api/recrutamento/candidatos/' + ana.id + '/documentacao', { method: 'POST', token, body: { itens: [{ nome: 'RG', status: 'enviada' }, { nome: 'CPF', status: 'faltando' }, { nome: 'Comprovante de residência', status: 'faltando' }] } });
  assert.equal(checklist.json.sucesso, true, JSON.stringify(checklist.json));
  let areaDoc = await api('/api/publico/candidato/' + areaToken);
  assert.equal(areaDoc.json.documentacao.itens.filter(i => i.status === 'faltando').length, 2);
  const completou = await api('/api/publico/candidato/' + areaToken + '/documentacao/completar', { method: 'POST', body: {} });
  assert.equal(completou.json.sucesso, true, JSON.stringify(completou.json));
  assert.ok(completou.json.documentacao.completa_em);
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/documentacao/completar', { method: 'POST', body: {} })).status, 409);
  assert.equal((await api('/api/recrutamento/candidatos/' + ana.id + '/finalizar-contratado', { method: 'POST', token, body: { data_integracao: '2027-01-05', horario: '08:00' } })).status, 409);
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/exame-medico/laudo', { method: 'POST', body: { documento: { nome: 'laudo.txt', dados_base64: docB64 } } })).status, 409);
  assert.equal((await api('/api/recrutamento/candidatos/' + ana.id + '/exame-medico', { method: 'POST', token, body: {} })).status, 400);
  assert.equal((await api('/api/recrutamento/candidatos/' + ana.id + '/exame-medico', { method: 'POST', token, body: { data_exame: new Date(Date.now() + 2 * 86400000).toISOString() } })).status, 400); // sem local nao agenda ASO
  const exame = await api('/api/recrutamento/candidatos/' + ana.id + '/exame-medico', { method: 'POST', token, body: { data_exame: new Date(Date.now() + 2 * 86400000).toISOString(), local: 'Clinica Saude Total, Rua das Flores, 123' } });
  assert.equal(exame.json.sucesso, true, JSON.stringify(exame.json));
  assert.equal(exame.json.exame_medico.tipo, 'ASO admissional');
  assert.equal(exame.json.exame_medico.local, 'Clinica Saude Total, Rua das Flores, 123');
  areaDoc = await api('/api/publico/candidato/' + areaToken);
  assert.ok(areaDoc.json.exame_medico.data);
  assert.equal(areaDoc.json.exame_medico.local, 'Clinica Saude Total, Rua das Flores, 123');
  assert.equal((await api('/api/publico/candidato/token-errado/exame-medico/confirmar', { method: 'POST', body: { confirma: true } })).status, 404);
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/exame-medico/confirmar', { method: 'POST', body: {} })).status, 400);
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/exame-medico/laudo', { method: 'POST', body: { documento: { nome: 'laudo.txt', dados_base64: docB64 } } })).status, 409); // laudo so depois de confirmar presenca
  const confirmouAso = await api('/api/publico/candidato/' + areaToken + '/exame-medico/confirmar', { method: 'POST', body: { confirma: true } });
  assert.equal(confirmouAso.json.sucesso, true, JSON.stringify(confirmouAso.json));
  assert.ok(confirmouAso.json.exame_medico.confirmado_em);
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/exame-medico/laudo', { method: 'POST', body: {} })).status, 400);
  const laudo = await api('/api/publico/candidato/' + areaToken + '/exame-medico/laudo', { method: 'POST', body: { documento: { nome: 'laudo.txt', dados_base64: docB64 } } });
  assert.equal(laudo.json.sucesso, true, JSON.stringify(laudo.json));
  assert.ok(laudo.json.exame_medico.laudo_ok_em);
  assert.equal((await api('/api/recrutamento/candidatos/' + ana.id + '/finalizar-contratado', { method: 'POST', token, body: { horario: '08:00' } })).status, 400);
  const finalizado = await api('/api/recrutamento/candidatos/' + ana.id + '/finalizar-contratado', { method: 'POST', token, body: { data_integracao: '2027-01-05', horario: '08:00' } });
  assert.equal(finalizado.json.sucesso, true, JSON.stringify(finalizado.json));
  assert.equal(finalizado.json.integracao.data, '2027-01-05');
  assert.equal(finalizado.json.integracao.horario, '08:00');
  assert.ok(finalizado.json.integracao.matricula);
  assert.ok(finalizado.json.contratacao.senha_temporaria);
  const areaFinal = await api('/api/publico/candidato/' + areaToken);
  assert.equal(areaFinal.json.integracao.matricula, finalizado.json.integracao.matricula);
  const resumoContratado = await api('/api/recrutamento', { token });
  const contratadoAna = resumoContratado.json.recrutamento.contratados.find(c => c.funcionario_matricula === finalizado.json.integracao.matricula);
  assert.ok(contratadoAna);
  assert.match(contratadoAna.email_sugerido, /@.+\..+/);
  const responsavelEmail = resumoContratado.json.recrutamento.funcionarios[0];
  assert.ok(responsavelEmail && responsavelEmail.id);
  assert.equal((await api('/api/recrutamento/candidatos/' + ana.id + '/chamado-email', { method: 'POST', token, body: { email_sugerido: contratadoAna.email_sugerido } })).status, 400);
  assert.equal((await api('/api/recrutamento/candidatos/' + ana.id + '/chamado-email', { method: 'POST', token, body: { responsavel_id: responsavelEmail.id, email_sugerido: 'sem-arroba' } })).status, 400);
  const chamadoEmail = await api('/api/recrutamento/candidatos/' + ana.id + '/chamado-email', { method: 'POST', token, body: { responsavel_id: responsavelEmail.id, email_sugerido: contratadoAna.email_sugerido, observacao: 'Liberar acesso ao sistema.' } });
  assert.equal(chamadoEmail.json.sucesso, true, JSON.stringify(chamadoEmail.json));
  assert.match(chamadoEmail.json.protocolo, /^CHM-/);
  assert.equal(chamadoEmail.json.chamado_email.email_sugerido, contratadoAna.email_sugerido);
  assert.equal((await api('/api/recrutamento/candidatos/' + ana.id + '/chamado-email', { method: 'POST', token, body: { responsavel_id: responsavelEmail.id, email_sugerido: contratadoAna.email_sugerido } })).status, 409);
  const chamados = await api('/api/chamados/lista', { token });
  assert.ok((chamados.json.chamados || []).some(c => c.protocolo === chamadoEmail.json.protocolo && c.tipo === 'criar_email_funcionario' && c.email_sugerido === contratadoAna.email_sugerido));

  // Triagem: perfil + limite suspende (nao preenchida), triagem libera
  // e reativa; estados pendente/ativa/suspensa/preenchida/cancelada/reaberta.
  for (const trecho of ['Perfil dos candidatos que procuramos', 'Limite de candidatos', 'suspensa', 'Reabrir vaga', 'Cancelar vaga', 'Marcar preenchida', 'bloqueado por 3 meses', 'acaoVagaRecrutamento', 'editarVagaRecrutamento']) assert.ok(dash.includes(trecho), trecho);
  for (const trecho of ['Perfil que procuramos', 'Inscrições suspensas', 'não está recebendo candidaturas']) assert.ok(vagasHtml.includes(trecho), trecho);
  assert.equal((await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Atendente Limite', limite_candidatos: 0 } })).status, 400);
  assert.equal((await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Atendente Limite', limite_candidatos: 'dez' } })).status, 400);
  const vagaLimite = await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Atendente Limite', tipo: 'CLT', perfil_candidatos: 'Queremos candidatos pontuais e com experiência em balcão.', limite_candidatos: 2, inscricao_inicio: hoje, inscricao_fim: '2099-12-31' } });
  assert.equal(vagaLimite.json.sucesso, true, JSON.stringify(vagaLimite.json));
  assert.equal(vagaLimite.json.vaga.situacao, 'pendente');
  assert.equal(vagaLimite.json.vaga.nivel_hierarquico, 3);
  const vagaLimiteId = vagaLimite.json.vaga.id;
  await api('/api/recrutamento/vagas/' + vagaLimiteId + '/processo', { method: 'POST', token, body: { triagem_descricao: 'Triagem do perfil procurado', tem_teste: false } });
  const publicadaLimite = await api('/api/recrutamento/vagas/' + vagaLimiteId, { method: 'POST', token, body: { acao: 'publicar' } });
  assert.equal(publicadaLimite.json.estado_vaga.situacao, 'ativa');
  assert.equal((await api('/api/recrutamento/vagas/' + vagaLimiteId, { method: 'POST', token, body: { acao: 'publicar' } })).status, 409);
  assert.equal((await api('/api/recrutamento/vagas/' + vagaLimiteId, { method: 'POST', body: { acao: 'cancelar' } })).status, 401);
  assert.equal((await api('/api/recrutamento/vagas/' + vagaLimiteId, { method: 'POST', token, body: { acao: 'explodir' } })).status, 400);
  const criarContaCand = async (nome, email) => {
    const c = await api('/api/publico/vagas/' + empresaId + '/candidato/conta', { method: 'POST', body: { nome, email, senha: 'senha-cand-123', consentimento_lgpd: true } });
    assert.equal(c.json.sucesso, true, JSON.stringify(c.json));
    return c.json.token_candidato;
  };
  const tokC1 = await criarContaCand('Caio Um', 'caio1@exemplo.com');
  const tokC2 = await criarContaCand('Caio Dois', 'caio2@exemplo.com');
  const tokC3 = await criarContaCand('Caio Tres', 'caio3@exemplo.com');
  const candidatarLimite = (tok) => api('/api/publico/vagas/' + empresaId + '/' + vagaLimiteId + '/candidatar', { method: 'POST', headers: { 'x-candidato-token': tok }, body: { consentimento_lgpd: true } });
  assert.equal((await candidatarLimite(tokC1)).json.sucesso, true);
  const segunda = await candidatarLimite(tokC2);
  assert.equal(segunda.json.sucesso, true, JSON.stringify(segunda.json));
  // Atingiu o limite de 2: suspensa, nao preenchida, terceiro recusado.
  let resumoLimite = await api('/api/recrutamento', { token });
  let vLimite = resumoLimite.json.recrutamento.vagas.find(v => v.id === vagaLimiteId);
  assert.equal(vLimite.estado_vaga.situacao, 'suspensa');
  assert.equal(vLimite.estado_vaga.ocupantes, 2);
  assert.match(vLimite.estado_vaga.motivo, /não está preenchida/);
  let publicoLimite = await api('/api/publico/vagas/' + empresaId);
  const pubLimite = publicoLimite.json.vagas.find(v => v.id === vagaLimiteId);
  assert.ok(pubLimite); assert.equal(pubLimite.situacao, 'suspensa');
  assert.equal(pubLimite.aceita_candidaturas, false);
  assert.match(pubLimite.perfil_candidatos, /pontuais/);
  const terceira = await candidatarLimite(tokC3);
  assert.equal(terceira.status, 409); assert.match(terceira.json.erro, /suspensas/);
  // Reabrir com limite cheio recusa orientando a triagem.
  const reabrirCheia = await api('/api/recrutamento/vagas/' + vagaLimiteId, { method: 'POST', token, body: { acao: 'reabrir' } });
  assert.equal(reabrirCheia.status, 409); assert.match(reabrirCheia.json.erro, /triagem/);
  // Triagem reprova um: libera posicao e a vaga volta ativa.
  const candCaio1 = resumoLimite.json.recrutamento.candidatos.find(c => c.email === 'caio1@exemplo.com');
  const reprovado = await api('/api/recrutamento/candidatos/' + candCaio1.id, { method: 'POST', token, body: { etapa: 'reprovado' } });
  assert.equal(reprovado.json.sucesso, true, JSON.stringify(reprovado.json));
  assert.match(reprovado.json.mensagem, /voltou a ficar ativa/);
  resumoLimite = await api('/api/recrutamento', { token });
  vLimite = resumoLimite.json.recrutamento.vagas.find(v => v.id === vagaLimiteId);
  assert.equal(vLimite.estado_vaga.situacao, 'ativa');
  assert.equal(vLimite.estado_vaga.ocupantes, 1);
  // Reprovado bloqueado 3 meses: mesma vaga, mesmo nivel e inferior.
  const mesmaVaga = await candidatarLimite(tokC1);
  assert.equal(mesmaVaga.status, 409); assert.match(mesmaVaga.json.erro, /bloqueado por 3 meses/);
  const vagaMesmoNivel = await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Caixa Nivel Tres', tipo: 'CLT', inscricao_inicio: hoje, inscricao_fim: '2099-12-31' } });
  await api('/api/recrutamento/vagas/' + vagaMesmoNivel.json.vaga.id + '/processo', { method: 'POST', token, body: { triagem_descricao: 'Triagem', tem_teste: false } });
  await api('/api/recrutamento/vagas/' + vagaMesmoNivel.json.vaga.id, { method: 'POST', token, body: { acao: 'publicar' } });
  const mesmoNivel = await api('/api/publico/vagas/' + empresaId + '/' + vagaMesmoNivel.json.vaga.id + '/candidatar', { method: 'POST', headers: { 'x-candidato-token': tokC1 }, body: { consentimento_lgpd: true } });
  assert.equal(mesmoNivel.status, 409); assert.match(mesmoNivel.json.erro, /nível igual ou inferior/);
  const vagaInferior = await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Operador Nivel Um', tipo: 'CLT', inscricao_inicio: hoje, inscricao_fim: '2099-12-31' } });
  await api('/api/recrutamento/vagas/' + vagaInferior.json.vaga.id + '/processo', { method: 'POST', token, body: { triagem_descricao: 'Triagem', tem_teste: false } });
  await api('/api/recrutamento/vagas/' + vagaInferior.json.vaga.id, { method: 'POST', token, body: { acao: 'publicar' } });
  assert.equal((await api('/api/publico/vagas/' + empresaId + '/' + vagaInferior.json.vaga.id + '/candidatar', { method: 'POST', headers: { 'x-candidato-token': tokC1 }, body: { consentimento_lgpd: true } })).status, 409);
  // Cargo superior pode se candidatar.
  const vagaSuperior = await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Gerente de Loja Nivel Cinco', tipo: 'CLT', inscricao_inicio: hoje, inscricao_fim: '2099-12-31' } });
  assert.equal(vagaSuperior.json.vaga.nivel_hierarquico, 5);
  await api('/api/recrutamento/vagas/' + vagaSuperior.json.vaga.id + '/processo', { method: 'POST', token, body: { triagem_descricao: 'Triagem', tem_teste: false } });
  await api('/api/recrutamento/vagas/' + vagaSuperior.json.vaga.id, { method: 'POST', token, body: { acao: 'publicar' } });
  const superior = await api('/api/publico/vagas/' + empresaId + '/' + vagaSuperior.json.vaga.id + '/candidatar', { method: 'POST', headers: { 'x-candidato-token': tokC1 }, body: { consentimento_lgpd: true } });
  assert.equal(superior.json.sucesso, true, JSON.stringify(superior.json));
  // Terceiro agora entra na vaga reativada e suspende de novo.
  assert.equal((await candidatarLimite(tokC3)).json.sucesso, true);
  resumoLimite = await api('/api/recrutamento', { token });
  assert.equal(resumoLimite.json.recrutamento.vagas.find(v => v.id === vagaLimiteId).estado_vaga.situacao, 'suspensa');
  // Aumentar o limite na edicao reativa.
  const editada = await api('/api/recrutamento/vagas/' + vagaLimiteId, { method: 'POST', token, body: { limite_candidatos: 10 } });
  assert.equal(editada.json.sucesso, true, JSON.stringify(editada.json));
  assert.equal(editada.json.estado_vaga.situacao, 'ativa');
  // Suspender manual -> reabrir -> cancelar -> reabrir -> preencher -> reabrir.
  assert.equal((await api('/api/recrutamento/vagas/' + vagaLimiteId, { method: 'POST', token, body: { acao: 'suspender' } })).json.estado_vaga.situacao, 'suspensa');
  assert.equal((await api('/api/recrutamento/vagas/' + vagaLimiteId, { method: 'POST', token, body: { acao: 'suspender' } })).status, 409);
  assert.equal((await api('/api/recrutamento/vagas/' + vagaLimiteId, { method: 'POST', token, body: { acao: 'reabrir' } })).json.estado_vaga.situacao, 'reaberta');
  assert.equal((await api('/api/recrutamento/vagas/' + vagaLimiteId, { method: 'POST', token, body: { acao: 'cancelar' } })).json.estado_vaga.situacao, 'cancelada');
  publicoLimite = await api('/api/publico/vagas/' + empresaId);
  assert.ok(!publicoLimite.json.vagas.some(v => v.id === vagaLimiteId));
  assert.equal((await api('/api/recrutamento/vagas/' + vagaLimiteId, { method: 'POST', token, body: { acao: 'reabrir' } })).json.estado_vaga.situacao, 'reaberta');
  assert.equal((await api('/api/recrutamento/vagas/' + vagaLimiteId, { method: 'POST', token, body: { acao: 'preencher' } })).json.estado_vaga.situacao, 'preenchida');
  const reabertaPreenchida = await api('/api/recrutamento/vagas/' + vagaLimiteId, { method: 'POST', token, body: { acao: 'reabrir' } });
  assert.equal(reabertaPreenchida.json.estado_vaga.situacao, 'reaberta');
  assert.equal(reabertaPreenchida.json.vaga.quantidade_vagas, 2);
});

test('limpar candidatos/testes de exemplo (so ADM, confirmacao+senha) e contratado so consulta', async () => {
  const token = await criarEmpresa('Empresa Limpeza Rec', 'TST-LIMPEZA-REC');
  const hoje = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const vaga = await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Balconista Limpeza', tipo: 'CLT', inscricao_inicio: hoje, inscricao_fim: '2099-12-31' } });
  assert.equal(vaga.json.sucesso, true, JSON.stringify(vaga.json));
  const vagaId = vaga.json.vaga.id;
  await api('/api/recrutamento/vagas/' + vagaId + '/processo', { method: 'POST', token, body: { triagem_descricao: 'Triagem', tem_teste: true } });
  const exemplo = await api('/api/recrutamento/testes', { method: 'POST', token, body: { exemplo: true, vaga_id: vagaId } });
  assert.equal(exemplo.json.sucesso, true, JSON.stringify(exemplo.json));
  assert.equal(exemplo.json.teste.exemplo, true);
  const proprio = await api('/api/recrutamento/testes', { method: 'POST', token, body: { titulo: 'Teste proprio da empresa', perguntas: [{ tipo: 'multipla', enunciado: 'Pergunta propria?', alternativas: ['sim', 'nao'], gabarito: 0 }] } });
  assert.equal(proprio.json.sucesso, true, JSON.stringify(proprio.json));
  const modelo = await api('/api/recrutamento/testes', { method: 'POST', token, body: { modelo_inferencia: 'inferencia-logica' } });
  assert.equal(modelo.json.sucesso, true, JSON.stringify(modelo.json));
  await api('/api/recrutamento/vagas/' + vagaId, { method: 'POST', token, body: { acao: 'publicar' } });
  let resumo = await api('/api/recrutamento', { token });
  const empresaId = resumo.json.recrutamento.empresa_id;
  const conta = await api('/api/publico/vagas/' + empresaId + '/candidato/conta', { method: 'POST', body: { nome: 'Duda Candidata', email: 'duda@exemplo.com', telefone: '(41) 96666-0001', senha: 'senha-duda-123', consentimento_lgpd: true } });
  assert.equal(conta.json.sucesso, true, JSON.stringify(conta.json));
  const tokCand = conta.json.token_candidato;
  const candidatura = await api('/api/publico/vagas/' + empresaId + '/' + vagaId + '/candidatar', { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { consentimento_lgpd: true } });
  assert.equal(candidatura.json.sucesso, true, JSON.stringify(candidatura.json));
  resumo = await api('/api/recrutamento', { token });
  const duda = resumo.json.recrutamento.candidatos.find(c => c.email === 'duda@exemplo.com');
  assert.ok(duda);
  assert.deepEqual(resumo.json.recrutamento.limpeza, { candidatos: 1, contas_candidato: 1, aplicacoes: 0, testes_exemplo: 1 });
  const aplicacao = await api('/api/recrutamento/aplicacoes', { method: 'POST', token, body: { candidato_id: duda.id, teste_id: exemplo.json.teste.id } });
  assert.equal(aplicacao.json.sucesso, true, JSON.stringify(aplicacao.json));
  const funcionariosAntes = resumo.json.recrutamento.funcionarios.length;

  // RH liberado (nao ADM) nao limpa; sem login 401.
  await api('/api/ti/horario-acesso', { method: 'POST', token, body: { ativo: false, inicio: '07:00', fim: '19:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  const funcRh = await api('/api/funcionarios/salvar', { method: 'POST', token, body: { nome: 'Rh Limpeza', matricula: 'TST-LIMPEZA-RH', senha: SENHA, role: 'rh', nivel_permissao: 4, salario_base: 3000 } });
  assert.equal(funcRh.json.sucesso, true, JSON.stringify(funcRh.json));
  await api('/api/recrutamento/liberacoes', { method: 'POST', token, body: { funcionario_id: String(funcRh.json.id) } });
  const loginRh = await api('/api/login', { method: 'POST', body: { nome_empresa: String(empresaId), matricula: 'TST-LIMPEZA-RH', senha: SENHA } });
  assert.equal(loginRh.status, 200, JSON.stringify(loginRh.json));
  const tokenRh = loginRh.json.token || loginRh.json.sessao_token;
  assert.equal((await api('/api/recrutamento/limpar-testes', { method: 'POST', body: { confirmacao: 'LIMPAR', senha_usuario: SENHA } })).status, 401);
  const rhTentou = await api('/api/recrutamento/limpar-testes', { method: 'POST', token: tokenRh, body: { confirmacao: 'LIMPAR', senha_usuario: SENHA } });
  assert.equal(rhTentou.status, 403, JSON.stringify(rhTentou.json));
  // ADM sem confirmacao 400, senha errada 403, nada apaga.
  assert.equal((await api('/api/recrutamento/limpar-testes', { method: 'POST', token, body: { senha_usuario: SENHA } })).status, 400);
  assert.equal((await api('/api/recrutamento/limpar-testes', { method: 'POST', token, body: { confirmacao: 'LIMPAR' } })).status, 403);
  assert.equal((await api('/api/recrutamento/limpar-testes', { method: 'POST', token, body: { confirmacao: 'LIMPAR', senha_usuario: 'senha-errada' } })).status, 403);
  resumo = await api('/api/recrutamento', { token });
  assert.equal(resumo.json.recrutamento.candidatos.length, 1);
  assert.equal(resumo.json.recrutamento.testes.length, 3);
  // ADM confirma com a senha: limpa candidatos/contas/aplicacoes/exemplo.
  const limpeza = await api('/api/recrutamento/limpar-testes', { method: 'POST', token, body: { confirmacao: 'LIMPAR', senha_usuario: SENHA } });
  assert.equal(limpeza.json.sucesso, true, JSON.stringify(limpeza.json));
  assert.deepEqual(limpeza.json.limpeza, { candidatos: 1, contas_candidato: 1, aplicacoes: 1, testes_exemplo: 1, vagas_desvinculadas: 1 });
  resumo = await api('/api/recrutamento', { token });
  const R = resumo.json.recrutamento;
  assert.deepEqual(R.candidatos, []);
  assert.deepEqual(R.aplicacoes, []);
  assert.deepEqual(R.contratados, []);
  assert.equal(R.vagas.length, 1);
  assert.equal(R.vagas[0].processo.teste_id, null);
  assert.equal(R.vagas[0].processo.tem_teste, true);
  assert.deepEqual(R.testes.map(t => t.titulo).sort(), ['Inferência — raciocínio lógico', 'Teste proprio da empresa']);
  assert.ok(R.funcionarios.length >= funcionariosAntes + 1);
  assert.deepEqual(R.limpeza, { candidatos: 0, contas_candidato: 0, aplicacoes: 0, testes_exemplo: 0 });
  assert.ok(R.auditoria.some(a => a.acao === 'limpeza_candidatos_testes_exemplo'));
  // Conta de candidato apagada nao entra mais; repetir limpeza e honesto.
  assert.equal((await api('/api/publico/vagas/' + empresaId + '/candidato/entrar', { method: 'POST', body: { email: 'duda@exemplo.com', senha: 'senha-duda-123' } })).status, 401);
  const deNovo = await api('/api/recrutamento/limpar-testes', { method: 'POST', token, body: { confirmacao: 'LIMPAR', senha_usuario: SENHA } });
  assert.equal(deNovo.json.sucesso, true, JSON.stringify(deNovo.json));
  assert.match(deNovo.json.mensagem, /Nada para limpar/);
  const dash = fs.readFileSync(path.join(RAIZ, 'public/dashboard.html'), 'utf8');
  for (const trecho of ['Limpar testes do recrutamento (só ADM)', 'Limpar candidatos e testes de exemplo', 'limparTestesRecrutamento', '/api/recrutamento/limpar-testes']) assert.ok(dash.includes(trecho), trecho);

  // Contratado nao muda nada: dados/notificacoes travam ao virar
  // contratado; documentos/ASO do processo seguem ate finalizar;
  // finalizado, tudo vira so consulta.
  const conta2 = await api('/api/publico/vagas/' + empresaId + '/candidato/conta', { method: 'POST', body: { nome: 'Eva Contratada', email: 'eva@exemplo.com', telefone: '(41) 95555-0001', senha: 'senha-eva-123', consentimento_lgpd: true } });
  assert.equal(conta2.json.sucesso, true, JSON.stringify(conta2.json));
  const tokEva = conta2.json.token_candidato;
  assert.equal((await api('/api/publico/vagas/' + empresaId + '/' + vagaId + '/candidatar', { method: 'POST', headers: { 'x-candidato-token': tokEva }, body: { consentimento_lgpd: true } })).json.sucesso, true);
  const minhasEva = await api('/api/publico/vagas/' + empresaId + '/candidato/minhas-candidaturas', { headers: { 'x-candidato-token': tokEva } });
  const areaToken = String(minhasEva.json.candidaturas[0].area_candidato || '').split('/')[2];
  assert.ok(areaToken);
  resumo = await api('/api/recrutamento', { token });
  const eva = resumo.json.recrutamento.candidatos.find(c => c.email === 'eva@exemplo.com');
  assert.ok(eva);
  const docB64 = Buffer.from('documento eva').toString('base64');
  const anexado = await api('/api/publico/candidato/' + areaToken + '/documentos', { method: 'POST', body: { documentos: [{ tipo: 'curriculo', nome: 'curriculo.txt', dados_base64: docB64 }] } });
  assert.equal(anexado.json.sucesso, true, JSON.stringify(anexado.json));
  const docId = anexado.json.documentos[0].id;
  const proposta = await api('/api/recrutamento/candidatos/' + eva.id + '/proposta', { method: 'POST', token, body: { termos: 'Normas da empresa e proposta.', salario: 2300, data_inicio: '2027-02-01' } });
  assert.equal(proposta.json.sucesso, true, JSON.stringify(proposta.json));
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/proposta/aceitar', { method: 'POST', body: { concorda_normas: true, concorda_lgpd: true } })).json.sucesso, true);
  // RH move para Contratado: dados/notificacoes/banco/apagar doc travam.
  const moveu = await api('/api/recrutamento/candidatos/' + eva.id, { method: 'POST', token, body: { etapa: 'contratado' } });
  assert.equal(moveu.json.sucesso, true, JSON.stringify(moveu.json));
  const travado = async (promessa) => { const r = await promessa; assert.equal(r.status, 409, JSON.stringify(r.json)); assert.match(r.json.erro, /só para consulta/); };
  await travado(api('/api/publico/candidato/' + areaToken + '/meus-dados', { method: 'POST', body: { telefone: '(41) 90000-0000' } }));
  await travado(api('/api/publico/vagas/' + empresaId + '/candidato/meus-dados', { method: 'POST', headers: { 'x-candidato-token': tokEva }, body: { telefone: '(41) 90000-0000' } }));
  await travado(api('/api/publico/candidato/' + areaToken + '/notificacoes', { method: 'POST', body: { ativo: true, status_candidatura: true, canal: 'email' } }));
  await travado(api('/api/publico/candidato/' + areaToken + '/banco-talentos', { method: 'POST', body: { opt_in: true } }));
  await travado(api('/api/publico/candidato/' + areaToken + '/documentos/apagar', { method: 'POST', body: { id: docId } }));
  let area = await api('/api/publico/candidato/' + areaToken);
  assert.equal(area.json.contratado, true);
  assert.equal(area.json.somente_consulta, false);
  assert.equal(area.json.candidato.telefone, '(41) 95555-0001');
  // Passos do processo ainda andam: checklist, ASO, laudo, finalizar.
  await api('/api/recrutamento/candidatos/' + eva.id + '/documentacao', { method: 'POST', token, body: { itens: [{ nome: 'RG', status: 'faltando' }] } });
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/documentacao/completar', { method: 'POST', body: {} })).json.sucesso, true);
  await api('/api/recrutamento/candidatos/' + eva.id + '/exame-medico', { method: 'POST', token, body: { data_exame: new Date(Date.now() + 2 * 86400000).toISOString(), local: 'Clinica Central' } });
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/exame-medico/confirmar', { method: 'POST', body: { confirma: true } })).json.sucesso, true);
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/exame-medico/laudo', { method: 'POST', body: { documento: { nome: 'laudo.txt', dados_base64: docB64 } } })).json.sucesso, true);
  const finalizado = await api('/api/recrutamento/candidatos/' + eva.id + '/finalizar-contratado', { method: 'POST', token, body: { data_integracao: '2027-02-01', horario: '08:00' } });
  assert.equal(finalizado.json.sucesso, true, JSON.stringify(finalizado.json));
  // Finalizado: tudo so consulta, nada muda.
  area = await api('/api/publico/candidato/' + areaToken);
  assert.equal(area.json.contratado_finalizado, true);
  assert.equal(area.json.somente_consulta, true);
  assert.ok(area.json.integracao.matricula);
  await travado(api('/api/publico/candidato/' + areaToken + '/documentos', { method: 'POST', body: { documentos: [{ nome: 'novo.txt', dados_base64: docB64 }] } }));
  await travado(api('/api/publico/candidato/' + areaToken + '/proposta/aceitar', { method: 'POST', body: { concorda_normas: true, concorda_lgpd: true } }));
  await travado(api('/api/publico/candidato/' + areaToken + '/documentacao/completar', { method: 'POST', body: {} }));
  await travado(api('/api/publico/candidato/' + areaToken + '/exame-medico/confirmar', { method: 'POST', body: { confirma: true } }));
  await travado(api('/api/publico/candidato/' + areaToken + '/exame-medico/laudo', { method: 'POST', body: { documento: { nome: 'laudo2.txt', dados_base64: docB64 } } }));
  const minhasFinal = await api('/api/publico/vagas/' + empresaId + '/candidato/minhas-candidaturas', { headers: { 'x-candidato-token': tokEva } });
  assert.equal(minhasFinal.json.somente_consulta, true);
  const candidatoHtml = fs.readFileSync(path.join(RAIZ, 'public/candidato.html'), 'utf8');
  for (const trecho of ['Contratado — área só para consulta', 'Meus dados (só consulta)', 'somenteConsulta']) assert.ok(candidatoHtml.includes(trecho), trecho);
  const vagasHtml = fs.readFileSync(path.join(RAIZ, 'public/vagas.html'), 'utf8');
  assert.ok(vagasHtml.includes('Você foi contratado — só consulta'));
});
