'use strict';
/**
 * Verificação em 2 etapas (2FA) ponta a ponta no servidor local:
 * ativar com TOTP (QR/chave manual), senha correta NÃO cria sessão,
 * código errado/reusado recusa com limite de tentativas e bloqueio
 * temporário, código certo entra, recuperação é de uso único, e-mail
 * sem SMTP indisponível com motivo (nunca finge envio), desativar
 * exige senha + código, exigência do ADM com prazo conduz a ativar
 * sem trancar quem não está sob exigência, isolamento entre empresas
 * e persistência após restart. Sem SMTP no ambiente de teste.
 * Executar: node --test testes/dois-fatores-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const doisFatores = require('../dois-fatores');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-dois-fatores-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const SENHA = 'teste-dois-fatores-123';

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
      DOIS_FATORES_CHAVE: 'chave-de-teste-local-dois-fatores'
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

async function api(caminho, { method = 'GET', body, token } = {}) {
  const h = {};
  if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, {
    method, headers: h, body: body === undefined ? undefined : JSON.stringify(body)
  });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}

async function login(matricula, empresa, senha = SENHA) {
  return api('/api/login', { method: 'POST', body: { nome_empresa: empresa, matricula, senha } });
}

async function criarEmpresa(nome, matricula) {
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA }
  });
  assert.equal(cadastro.json.sucesso, true, 'cadastro ' + nome + ': ' + JSON.stringify(cadastro.json));
  const entrada = await login(matricula, nome);
  assert.equal(entrada.status, 200, JSON.stringify(entrada.json));
  assert.ok(entrada.json.token, 'token de ' + nome);
  assert.equal(entrada.json.dois_fatores.ativo, false, 'sem 2FA o login é o de sempre');
  // Fora de 07:00-19:00 funcionário só entra com código de liberação
  // (regra certa); desliga o horário nesta empresa de teste, como
  // agente/comprovantes/recrutamento fazem, sem mudar a regra.
  const horario = await api('/api/ti/horario-acesso', { method: 'POST', token: entrada.json.token, body: { ativo: false, inicio: '07:00', fim: '19:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  assert.equal(horario.json.sucesso, true, JSON.stringify(horario.json));
  return entrada.json.token;
}

// Ativa 2FA para o dono do token e devolve segredo + códigos.
async function ativarDoisFatores(token) {
  const iniciar = await api('/api/dois-fatores/iniciar', { method: 'POST', token, body: { senha: SENHA } });
  assert.equal(iniciar.json.sucesso, true, JSON.stringify(iniciar.json));
  assert.match(iniciar.json.otpauth_uri, /^otpauth:\/\/totp\//);
  const segredo = iniciar.json.segredo_manual.replace(/\s/g, '');
  const codigo = doisFatores.totpCodigo(segredo);
  const confirmar = await api('/api/dois-fatores/confirmar', { method: 'POST', token, body: { codigo } });
  assert.equal(confirmar.json.sucesso, true, JSON.stringify(confirmar.json));
  assert.equal(confirmar.json.ativo, true);
  assert.equal(confirmar.json.codigos_recuperacao.length, 8);
  return { segredo, codigos: confirmar.json.codigos_recuperacao, codigoConfirmacao: codigo };
}

// Código TOTP da próxima janela (o da confirmação não pode reusar).
function codigoSeguinte(segredo) {
  return doisFatores.totpCodigo(segredo, Date.now() + 30000);
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('dois-fatores: ativar, desafio sem sessao, limite, recuperacao, desativar, exigencia e isolamento', async () => {
  await subir();
  const tokenA = await criarEmpresa('Empresa 2FA A', 'TST-2FA-ADM-A');
  const tokenB = await criarEmpresa('Empresa 2FA B', 'TST-2FA-ADM-B');

  // Estado inicial: desligado, e-mail indisponível sem SMTP (motivo claro).
  const inicial = await api('/api/dois-fatores', { token: tokenA });
  assert.equal(inicial.json.sucesso, true, JSON.stringify(inicial.json));
  assert.equal(inicial.json.ativo, false);
  assert.equal(inicial.json.email.disponivel, false);
  assert.match(inicial.json.email.motivo, /SMTP/);
  assert.equal(inicial.json.exigencia.exigido, false);
  assert.equal((await api('/api/dois-fatores')).status, 401, 'sem sessão não lê');

  // Iniciar exige senha; confirmar exige código certo do app.
  assert.equal((await api('/api/dois-fatores/iniciar', {
    method: 'POST', token: tokenA, body: { senha: 'errada' }
  })).status, 401);
  const iniciar = await api('/api/dois-fatores/iniciar', { method: 'POST', token: tokenA, body: { senha: SENHA } });
  assert.equal(iniciar.json.sucesso, true, JSON.stringify(iniciar.json));
  const segredoA = iniciar.json.segredo_manual.replace(/\s/g, '');
  assert.equal((await api('/api/dois-fatores/confirmar', {
    method: 'POST', token: tokenA, body: { codigo: '000000' }
  })).status, 401, 'código errado não ativa');
  assert.equal((await api('/api/dois-fatores', { token: tokenA })).json.ativo, false);
  const codigoConfirmacao = doisFatores.totpCodigo(segredoA);
  const confirmar = await api('/api/dois-fatores/confirmar', {
    method: 'POST', token: tokenA, body: { codigo: codigoConfirmacao }
  });
  assert.equal(confirmar.json.sucesso, true, JSON.stringify(confirmar.json));
  const codigosA = confirmar.json.codigos_recuperacao;
  assert.equal(codigosA.length, 8);
  // Ativar de novo sem desativar: 409.
  assert.equal((await api('/api/dois-fatores/iniciar', {
    method: 'POST', token: tokenA, body: { senha: SENHA }
  })).status, 409);

  // Login com 2FA ativa: senha correta NÃO cria sessão.
  const desafioLogin = await login('TST-2FA-ADM-A', 'Empresa 2FA A');
  assert.equal(desafioLogin.status, 200, JSON.stringify(desafioLogin.json));
  assert.equal(desafioLogin.json.requer_dois_fatores, true);
  assert.equal(desafioLogin.json.token, undefined, 'sem token antes da 2ª etapa');
  assert.equal(desafioLogin.json.usuario, undefined, 'sem usuário antes da 2ª etapa');
  const desafio = desafioLogin.json.desafio;
  assert.ok(desafio);
  assert.equal(desafioLogin.json.metodos.email.disponivel, false);
  assert.match(desafioLogin.json.metodos.email.motivo, /SMTP/);
  // O desafio não é sessão: não abre rota autenticada.
  assert.equal((await api('/api/dois-fatores', { token: desafio })).status, 401);
  assert.equal((await api('/api/session', { token: desafio })).status, 401);
  // E-mail sem SMTP: indisponível com motivo, nada fingido.
  const emailSemSmtp = await api('/api/login/dois-fatores/email', {
    method: 'POST', body: { desafio }
  });
  assert.equal(emailSemSmtp.status, 400);
  assert.match(emailSemSmtp.json.erro, /SMTP/);
  // Código da confirmação reusado: recusado (anti-replay).
  const reusado = await api('/api/login/dois-fatores', {
    method: 'POST', body: { desafio, codigo: codigoConfirmacao }
  });
  assert.equal(reusado.status, 401, JSON.stringify(reusado.json));
  assert.match(reusado.json.erro, /já foi usado/);
  // Código errado: recusa e conta tentativa.
  const errado = await api('/api/login/dois-fatores', {
    method: 'POST', body: { desafio, codigo: '000000' }
  });
  assert.equal(errado.status, 401);
  assert.equal(errado.json.tentativas_restantes, 3);
  // Código certo (próxima janela): sessão nasce só agora.
  const entrada = await api('/api/login/dois-fatores', {
    method: 'POST', body: { desafio, codigo: codigoSeguinte(segredoA) }
  });
  assert.equal(entrada.json.sucesso, true, JSON.stringify(entrada.json));
  assert.ok(entrada.json.token);
  assert.equal(entrada.json.dois_fatores.ativo, true);
  const tokenA2 = entrada.json.token;
  // Desafio concluído não vale de novo.
  assert.equal((await api('/api/login/dois-fatores', {
    method: 'POST', body: { desafio, codigo: codigoSeguinte(segredoA) }
  })).status, 401);

  // Recuperação: uso único.
  const desafioRec = (await login('TST-2FA-ADM-A', 'Empresa 2FA A')).json.desafio;
  const entradaRec = await api('/api/login/dois-fatores', {
    method: 'POST', body: { desafio: desafioRec, codigo: codigosA[0] }
  });
  assert.equal(entradaRec.json.sucesso, true, JSON.stringify(entradaRec.json));
  assert.equal(entradaRec.json.dois_fatores.usou_recuperacao, true);
  assert.equal(entradaRec.json.dois_fatores.recuperacao_restantes, 7);
  const desafioRec2 = (await login('TST-2FA-ADM-A', 'Empresa 2FA A')).json.desafio;
  assert.equal((await api('/api/login/dois-fatores', {
    method: 'POST', body: { desafio: desafioRec2, codigo: codigosA[0] }
  })).status, 401, 'código de recuperação reusado recusa');

  // Limite de tentativas: 5 erros destroem o desafio e bloqueiam 15 min.
  const desafioLimite = (await login('TST-2FA-ADM-A', 'Empresa 2FA A')).json.desafio;
  let ultima = null;
  for (let i = 0; i < 5; i++) {
    ultima = await api('/api/login/dois-fatores', {
      method: 'POST', body: { desafio: desafioLimite, codigo: '111111' }
    });
  }
  assert.equal(ultima.status, 423, JSON.stringify(ultima.json));
  assert.equal(ultima.json.bloqueado, true);
  // Mesmo com senha certa, o login avisa o bloqueio temporário.
  const loginBloqueado = await login('TST-2FA-ADM-A', 'Empresa 2FA A');
  assert.equal(loginBloqueado.status, 423, JSON.stringify(loginBloqueado.json));
  // Auditoria registrou falhas e bloqueio (sem segredo).
  const estadoA = await api('/api/dois-fatores', { token: tokenA2 });
  const acoes = estadoA.json.auditoria.map(a => a.acao);
  for (const esperada of ['ativou', 'falha_codigo', 'bloqueio_temporario', 'recuperacao_usada']) {
    assert.ok(acoes.includes(esperada), 'auditoria tem ' + esperada + ': ' + acoes.join(','));
  }
  assert.ok(!JSON.stringify(estadoA.json).includes(segredoA), 'segredo nunca sai na leitura');
  assert.ok(!JSON.stringify(estadoA.json).includes(codigosA[1]), 'recuperação nunca sai na leitura');

  // Desativar exige senha + código atual.
  assert.equal((await api('/api/dois-fatores/desativar', {
    method: 'POST', token: tokenA2, body: { senha: 'errada', codigo: codigoSeguinte(segredoA) }
  })).status, 401);
  assert.equal((await api('/api/dois-fatores/desativar', {
    method: 'POST', token: tokenA2, body: { senha: SENHA, codigo: '000000' }
  })).status, 401);
  assert.equal((await api('/api/dois-fatores', { token: tokenA2 })).json.ativo, true);
  const desativar = await api('/api/dois-fatores/desativar', {
    method: 'POST', token: tokenA2, body: { senha: SENHA, codigo: codigosA[1] }
  });
  assert.equal(desativar.json.sucesso, true, JSON.stringify(desativar.json));
  assert.equal(desativar.json.ativo, false);
  // Login volta a ser direto (e o bloqueio some com a desativação).
  const loginDireto = await login('TST-2FA-ADM-A', 'Empresa 2FA A');
  assert.equal(loginDireto.json.sucesso, true);
  assert.ok(loginDireto.json.token);
  assert.equal(loginDireto.json.requer_dois_fatores, undefined);

  // Isolamento: B nunca foi afetado pelo 2FA de A.
  const estadoB = await api('/api/dois-fatores', { token: tokenB });
  assert.equal(estadoB.json.ativo, false);
  assert.equal(estadoB.json.auditoria.length, 0);
  const loginB = await login('TST-2FA-ADM-B', 'Empresa 2FA B');
  assert.ok(loginB.json.token, 'login normal de quem não ativou');

  // Exigência do ADM (empresa B): funcionário comum é conduzido a ativar.
  const unidadesB = await api('/api/unidades', { token: tokenB });
  const unidadeB = (unidadesB.json.unidades || unidadesB.json || [])[0];
  const criarComum = await api('/api/funcionarios/salvar', {
    method: 'POST', token: tokenB,
    body: {
      matricula: 'TST-2FA-COMUM-B', nome: 'Comum B', cargo: 'Atendente', role: 'atendente',
      nivel_permissao: 3, unidade_id: unidadeB.id, unidade_tipo: 'matriz', senha: SENHA, status: 'ATIVO'
    }
  });
  assert.equal(criarComum.json.sucesso, true, JSON.stringify(criarComum.json));
  // Comum não define exigência.
  const tokenComumAntes = (await login('TST-2FA-COMUM-B', 'Empresa 2FA B')).json.token;
  assert.ok(tokenComumAntes);
  assert.equal((await api('/api/dois-fatores/exigencia', {
    method: 'POST', token: tokenComumAntes, body: { exigir: true, prazo_dias: 0, senha: SENHA }
  })).status, 403);
  // ADM liga com prazo (aviso) e depois prazo zero (restrição).
  const exigenciaPrazo = await api('/api/dois-fatores/exigencia', {
    method: 'POST', token: tokenB, body: { exigir: true, prazo_dias: 7, senha: SENHA }
  });
  assert.equal(exigenciaPrazo.json.sucesso, true, JSON.stringify(exigenciaPrazo.json));
  assert.equal(exigenciaPrazo.json.exigencia.exigido, true);
  assert.equal(exigenciaPrazo.json.exigencia.prazo_vencido, false);
  const loginAviso = await login('TST-2FA-COMUM-B', 'Empresa 2FA B');
  assert.ok(loginAviso.json.token, 'dentro do prazo entra normal');
  assert.equal(loginAviso.json.dois_fatores.aviso_ativacao, true);
  assert.equal(loginAviso.json.dois_fatores.pendente_ativacao, false);
  const exigenciaZero = await api('/api/dois-fatores/exigencia', {
    method: 'POST', token: tokenB, body: { exigir: true, prazo_dias: 0, senha: SENHA }
  });
  assert.equal(exigenciaZero.json.exigencia.prazo_vencido, true);
  const loginRestrito = await login('TST-2FA-COMUM-B', 'Empresa 2FA B');
  assert.ok(loginRestrito.json.token, 'sessão nasce, mas restrita à ativação');
  assert.equal(loginRestrito.json.dois_fatores.pendente_ativacao, true);
  const tokenComum = loginRestrito.json.token;
  // API operacional barrada com motivo; tela de ativação liberada.
  // Rota autenticada que o comum acessa normalmente (/api/produtos é
  // público da vitrine e não serve para provar o portão).
  const barradoReal = await api('/api/unidades', { token: tokenComum });
  assert.equal(barradoReal.status, 403, JSON.stringify(barradoReal.json));
  assert.equal(barradoReal.json.dois_fatores_pendente, true);
  assert.equal((await api('/api/dois-fatores', { token: tokenComum })).json.pendente_ativacao, true);
  // Ativa e destrava na hora.
  const ativacaoComum = await ativarDoisFatores(tokenComum);
  assert.equal((await api('/api/unidades', { token: tokenComum })).status, 200,
    'depois de ativar, o acesso volta');
  // ADM também está sob a própria exigência: ativa para não ficar restrito.
  const estadoAdmB = await api('/api/dois-fatores', { token: tokenB });
  assert.equal(estadoAdmB.json.pendente_ativacao, true);
  const listaB = estadoAdmB.json.funcionarios;
  const comumNaLista = listaB.find(f => f.matricula === 'TST-2FA-COMUM-B');
  assert.equal(comumNaLista.dois_fatores_ativo, true);
  // Reset pelo ADM: comum volta a entrar só com senha; sessões caem.
  const resetar = await api('/api/dois-fatores/funcionarios/' + comumNaLista.id + '/resetar', {
    method: 'POST', token: tokenB, body: { senha: SENHA }
  });
  assert.equal(resetar.json.sucesso, true, JSON.stringify(resetar.json));
  assert.equal((await api('/api/dois-fatores', { token: tokenComum })).status, 401,
    'sessão do funcionário resetado revogada');
  // Desliga a exigência e o comum entra direto de novo.
  const desligar = await api('/api/dois-fatores/exigencia', {
    method: 'POST', token: tokenB, body: { exigir: false, senha: SENHA }
  });
  assert.equal(desligar.json.sucesso, true, JSON.stringify(desligar.json));
  const loginComumFinal = await login('TST-2FA-COMUM-B', 'Empresa 2FA B');
  assert.ok(loginComumFinal.json.token);
  assert.equal(loginComumFinal.json.dois_fatores.pendente_ativacao, false);
  const acoesB = (await api('/api/dois-fatores', { token: tokenB })).json.auditoria.map(a => a.acao);
  for (const esperada of ['exigencia_ligada', 'exigencia_desligada', 'resetou', 'ativou']) {
    assert.ok(acoesB.includes(esperada), 'auditoria B tem ' + esperada + ': ' + acoesB.join(','));
  }
  assert.ok(ativacaoComum.segredo, 'segredo do comum existiu só no teste');

  // Persistência: ativa em A, restart, login continua pedindo código.
  const tokenAFinal = (await login('TST-2FA-ADM-A', 'Empresa 2FA A')).json.token;
  const ativacaoFinal = await ativarDoisFatores(tokenAFinal);
  await parar();
  await subir();
  const depoisRestart = await login('TST-2FA-ADM-A', 'Empresa 2FA A');
  assert.equal(depoisRestart.json.requer_dois_fatores, true, '2FA sobrevive ao restart');
  const entradaRestart = await api('/api/login/dois-fatores', {
    method: 'POST',
    body: { desafio: depoisRestart.json.desafio, codigo: codigoSeguinte(ativacaoFinal.segredo) }
  });
  assert.equal(entradaRestart.json.sucesso, true, JSON.stringify(entradaRestart.json));
  // Desativa para deixar a conta como estava.
  const desativarFinal = await api('/api/dois-fatores/desativar', {
    method: 'POST', token: entradaRestart.json.token,
    body: { senha: SENHA, codigo: ativacaoFinal.codigos[0] }
  });
  assert.equal(desativarFinal.json.sucesso, true, JSON.stringify(desativarFinal.json));
  assert.ok((await login('TST-2FA-ADM-A', 'Empresa 2FA A')).json.token);
});
