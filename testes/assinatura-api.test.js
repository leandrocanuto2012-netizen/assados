'use strict';
/**
 * Cobrança recorrente (item 6) de ponta a ponta, só com empresas
 * fictícias locais: trial ligado ao plano, tela Assinatura (Pix
 * manual), confirmação pela plataforma (allowlist de ambiente),
 * limites suaves do Essencial, modos aviso/suave/total (402, ADM
 * restrito pagando e voltando), empresa 1 isenta e janela
 * pré-sql/33 (ASSINATURA_SQL33_DESLIGADO=1).
 * Executar: node --test testes/assinatura-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assinatura = require('../assinatura');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-assinatura-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const SENHA = 'teste-assinatura-123';

let child = null;
let base = '';
let porta = 0;
let logs = '';

const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function hojeSP() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}
function diaRelativo(deslocamento) {
  return assinatura.somarDias(hojeSP(), deslocamento);
}

function portaFree() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}

async function subir(modo, extras) {
  logs = '';
  child = spawn(process.execPath, ['server-supabase.js'], {
    cwd: RAIZ,
    env: {
      ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false',
      SUPABASE_URL: '', SUPABASE_KEY: '',
      ASSINATURA_MODO: modo,
      ASSINATURA_PIX_CHAVE: 'pix-teste@exemplo.com',
      ASSINATURA_PIX_NOME: 'LcAdvisory Teste',
      PLATAFORMA_ADMIN_MATRICULAS: 'TST-PLAT-ADM',
      ...(extras || {})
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
  const resposta = await fetch(base + caminho, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}

async function login(matricula, empresa, senha) {
  const r = await api('/api/login', { method: 'POST', body: { nome_empresa: empresa, matricula, senha: senha || SENHA } });
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  assert.ok(r.json.token, 'token de ' + matricula);
  return r.json;
}

async function criarEmpresa(nome, matricula, plano) {
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA, plano }
  });
  assert.equal(cadastro.status, 201, 'cadastro ' + nome + ': ' + JSON.stringify(cadastro.json));
  const sessao = await login(matricula, nome);
  // Fora de 07:00-19:00 o funcionario comum so entra com codigo de
  // liberacao (regra certa); desliga o horario nesta empresa de teste
  // para a suite nao depender da hora em que roda.
  const horario = await api('/api/ti/horario-acesso', { method: 'POST', token: sessao.token, body: { ativo: false, inicio: '07:00', fim: '19:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  assert.equal(horario.json.sucesso, true, 'horario ' + nome + ': ' + JSON.stringify(horario.json));
  return { empresaId: cadastro.json.empresa.id, token: sessao.token, cadastro: cadastro.json, sessao };
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('assinatura: trial, Pix manual, plataforma, limites e modos aviso/suave/total', async () => {
  // ===== Modo AVISO + janela pré-sql/33: nada bloqueia =====
  await subir('aviso', { ASSINATURA_SQL33_DESLIGADO: '1' });
  // Status publico e minimo (sem detalhe de banco/assinatura);
  // o detalhe so sai para ADM/plataforma logado.
  const statusPublico = await api('/api/status');
  assert.equal(statusPublico.json.ok, true);
  assert.equal(statusPublico.json.assinatura, undefined, 'status publico nao vaza detalhe');

  const plat = await criarEmpresa('Plataforma Teste', 'TST-PLAT-ADM', 'completo');
  const status = await api('/api/status', { token: plat.token });
  assert.equal(status.json.assinatura.modo, 'aviso');
  assert.equal(status.json.assinatura.sql33_ok, false);
  assert.equal(status.json.assinatura.pix_configurada, true);
  const a = await criarEmpresa('Empresa Assinatura A', 'TST-ASS-ADM-A', 'essencial');
  const b = await criarEmpresa('Empresa Assinatura B', 'TST-ASS-ADM-B', 'completo');

  // Trial ligado ao plano escolhido já no cadastro/login.
  assert.equal(a.cadastro.assinatura.situacao, 'trial');
  assert.equal(a.cadastro.assinatura.plano, 'essencial');
  assert.equal(a.sessao.assinatura.situacao, 'trial');
  assert.equal(a.sessao.plataforma_admin, false);
  assert.equal(plat.sessao.plataforma_admin, true);

  // Funcionário comum da empresa A.
  const unidadesA = await api('/api/unidades', { token: a.token });
  const unidadeA = (unidadesA.json.unidades || unidadesA.json || [])[0];
  assert.ok(unidadeA && unidadeA.id, 'unidade matriz de A: ' + JSON.stringify(unidadesA.json));
  const criarComum = await api('/api/funcionarios/salvar', {
    method: 'POST', token: a.token,
    body: { matricula: 'TST-ASS-COMUM-A', nome: 'Comum A', cargo: 'Atendente', role: 'atendente', nivel_permissao: 3, unidade_id: unidadeA.id, unidade_tipo: 'matriz', senha: SENHA, status: 'ATIVO' }
  });
  assert.equal(criarComum.json.sucesso, true, 'criar comum: ' + JSON.stringify(criarComum.json));
  const comum = await login('TST-ASS-COMUM-A', 'Empresa Assinatura A');

  // Tela Assinatura do ADM: planos/preços, Pix e situação.
  const tela = await api('/api/assinatura', { token: a.token });
  assert.equal(tela.status, 200);
  assert.equal(tela.json.pix.configurada, true);
  assert.equal(tela.json.pix.chave, 'pix-teste@exemplo.com');
  // Sem precos na API (decisao do dono): so os planos, sem valor anunciado.
  assert.deepEqual(tela.json.planos.map(p => p.id), ['essencial', 'completo']);
  assert.ok(tela.json.planos.every(p => p.preco === undefined), 'preco nao anunciado na API');
  assert.equal(tela.json.sql33_ok, false);
  // Comum não abre a tela do ADM, mas vê o resumo (banner).
  assert.equal((await api('/api/assinatura', { token: comum.token })).status, 403);
  const resumoComum = await api('/api/assinatura/resumo', { token: comum.token });
  assert.equal(resumoComum.json.assinatura.situacao, 'trial');
  // ADM de empresa não é plataforma.
  assert.equal((await api('/api/plataforma/empresas', { token: a.token })).status, 403);

  // Limites suaves: Essencial recusa filial/grupo/segmento avançado.
  const filialA = await api('/api/unidades/salvar', { method: 'POST', token: a.token, body: { nome: 'Filial A', tipo: 'filial' } });
  assert.equal(filialA.status, 403, JSON.stringify(filialA.json));
  assert.equal(filialA.json.plano_limite, true);
  const grupoA = await api('/api/grupo/criar', { method: 'POST', token: a.token, body: { nome: 'Grupo A', matricula_diretoria: 'DIR-TST-ASS-A', nome_diretor: 'Diretor A', senha_diretoria: 'diretoria123' } });
  assert.equal(grupoA.status, 403);
  assert.match(grupoA.json.erro, /ADM master/, 'formar grupo so master (regra 21/12)');
  const segmentoA = await api('/api/admin/configuracoes', { method: 'POST', token: a.token, body: { empresa_segmento: 'farmacia' } });
  assert.equal(segmentoA.status, 403, JSON.stringify(segmentoA.json));
  assert.equal(segmentoA.json.plano_limite, true);
  const segmentoComumA = await api('/api/admin/configuracoes', { method: 'POST', token: a.token, body: { empresa_segmento: 'padaria' } });
  assert.equal(segmentoComumA.status, 200, JSON.stringify(segmentoComumA.json));
  // Completo cria filial normalmente.
  const filialB = await api('/api/unidades/salvar', { method: 'POST', token: b.token, body: { nome: 'Filial B', tipo: 'filial' } });
  assert.equal(filialB.json.sucesso, true, 'filial B: ' + JSON.stringify(filialB.json));

  // Pix manual: registra, não duplica referência, plataforma confirma.
  const pix = await api('/api/assinatura/pagamento-pix', {
    method: 'POST', token: a.token,
    body: { valor: 79.9, data_pagamento: hojeSP(), referencia: 'PIX-TESTE-1' }
  });
  assert.equal(pix.status, 201, JSON.stringify(pix.json));
  assert.equal(pix.json.pagamento.status, 'aguardando_confirmacao');
  const pixDup = await api('/api/assinatura/pagamento-pix', {
    method: 'POST', token: a.token,
    body: { valor: 79.9, data_pagamento: hojeSP(), referencia: 'PIX-TESTE-1' }
  });
  assert.equal(pixDup.status, 409);

  const lista = await api('/api/plataforma/empresas', { token: plat.token });
  assert.equal(lista.status, 200);
  const empresaALista = lista.json.empresas.find(e => e.empresa_id === a.empresaId);
  assert.equal(empresaALista.pagamentos_pendentes, 1);
  const empresa1Lista = lista.json.empresas.find(e => e.empresa_id === 1);
  assert.equal(empresa1Lista.situacao, 'isenta');

  const confirmar = await api(`/api/plataforma/empresas/${a.empresaId}/confirmar-pagamento`, {
    method: 'POST', token: plat.token, body: { pagamento_id: pix.json.pagamento.id }
  });
  assert.equal(confirmar.json.sucesso, true, JSON.stringify(confirmar.json));
  const vencimentoEsperado = assinatura.proximoVencimento(null, hojeSP());
  assert.equal(confirmar.json.pagamento.vencimento_depois, vencimentoEsperado);
  assert.equal(confirmar.json.assinatura.situacao, 'ativa');
  // Confirmar de novo não estende outra vez.
  const confirmar2 = await api(`/api/plataforma/empresas/${a.empresaId}/confirmar-pagamento`, {
    method: 'POST', token: plat.token, body: { pagamento_id: pix.json.pagamento.id }
  });
  assert.equal(confirmar2.json.ja_confirmado, true);
  assert.equal(confirmar2.json.assinatura.vencimento, vencimentoEsperado);

  // Plataforma: estender trial com motivo, isentar e desisentar.
  // Sem data/prazo do piloto anunciado na API: o cadastro nao devolve
  // trial_ate e a extensao confirma sem expor a nova data.
  assert.equal(b.cadastro.empresa.trial_ate, undefined, 'prazo do piloto nao anunciado');
  const estender = await api(`/api/plataforma/empresas/${b.empresaId}/estender-trial`, {
    method: 'POST', token: plat.token, body: { dias: 15, motivo: 'implantação assistida' }
  });
  assert.equal(estender.json.sucesso, true, JSON.stringify(estender.json));
  assert.equal(estender.json.assinatura.situacao, 'trial');
  assert.equal(estender.json.assinatura.vencimento, null, 'sem data do piloto na resposta');
  assert.equal((await api(`/api/plataforma/empresas/${b.empresaId}/estender-trial`, {
    method: 'POST', token: plat.token, body: { dias: 15 }
  })).status, 400, 'sem motivo recusa');
  const isentar = await api(`/api/plataforma/empresas/${b.empresaId}/isencao`, {
    method: 'POST', token: plat.token, body: { isenta: true, motivo: 'parceria teste' }
  });
  assert.equal(isentar.json.assinatura.situacao, 'isenta');
  const desisentar = await api(`/api/plataforma/empresas/${b.empresaId}/isencao`, {
    method: 'POST', token: plat.token, body: { isenta: false }
  });
  assert.equal(desisentar.json.assinatura.situacao, 'trial');

  // Vence a empresa A (ajuste auditado) — em AVISO nada bloqueia.
  const vencer = await api(`/api/plataforma/empresas/${a.empresaId}/vencimento`, {
    method: 'POST', token: plat.token, body: { vencimento: diaRelativo(-30), motivo: 'teste de bloqueio' }
  });
  assert.equal(vencer.json.assinatura.situacao, 'bloqueada');
  const escritaAviso = await api('/api/produtos/salvar', {
    method: 'POST', token: a.token, body: { nome: 'Produto Aviso', preco_venda: 10 }
  });
  assert.equal(escritaAviso.status, 200, 'aviso não bloqueia escrita: ' + JSON.stringify(escritaAviso.json));
  await parar();

  // ===== Modo SUAVE: leitura segue, escrita nova 402, ADM paga e volta =====
  await subir('suave');
  const tokenA2 = (await login('TST-ASS-ADM-A', 'Empresa Assinatura A')).token;
  const tokenComum2 = (await login('TST-ASS-COMUM-A', 'Empresa Assinatura A')).token;
  const tokenPlat2 = (await login('TST-PLAT-ADM', 'Plataforma Teste')).token;
  assert.equal((await api('/api/produtos', { token: tokenComum2 })).status, 200, 'suave mantém leitura');
  const escritaSuave = await api('/api/produtos/salvar', {
    method: 'POST', token: tokenA2, body: { nome: 'Produto Suave', preco_venda: 10 }
  });
  assert.equal(escritaSuave.status, 402);
  assert.equal(escritaSuave.json.assinatura_bloqueada, true);
  // ADM registra Pix mesmo bloqueado; plataforma confirma; volta a escrever.
  const pix2 = await api('/api/assinatura/pagamento-pix', {
    method: 'POST', token: tokenA2,
    body: { valor: 79.9, data_pagamento: hojeSP(), referencia: 'PIX-TESTE-2' }
  });
  assert.equal(pix2.status, 201, JSON.stringify(pix2.json));
  const confirmarSuave = await api(`/api/plataforma/empresas/${a.empresaId}/confirmar-pagamento`, {
    method: 'POST', token: tokenPlat2, body: { pagamento_id: pix2.json.pagamento.id }
  });
  assert.equal(confirmarSuave.json.assinatura.situacao, 'ativa');
  const escritaDepois = await api('/api/produtos/salvar', {
    method: 'POST', token: tokenA2, body: { nome: 'Produto Depois Suave', preco_venda: 10 }
  });
  assert.equal(escritaDepois.status, 200, 'pagou, voltou: ' + JSON.stringify(escritaDepois.json));
  // Prepara o bloqueio para o modo total.
  await api(`/api/plataforma/empresas/${a.empresaId}/vencimento`, {
    method: 'POST', token: tokenPlat2, body: { vencimento: diaRelativo(-30), motivo: 'teste modo total' }
  });
  await parar();

  // ===== Modo TOTAL: comum 402, ADM restrito (pagar/exportar), empresa 1 isenta =====
  await subir('total');
  const sessaoA3 = await login('TST-ASS-ADM-A', 'Empresa Assinatura A');
  assert.equal(sessaoA3.assinatura.situacao, 'bloqueada', 'login informa, não barra');
  const tokenComum3 = (await login('TST-ASS-COMUM-A', 'Empresa Assinatura A')).token;
  const tokenPlat3 = (await login('TST-PLAT-ADM', 'Plataforma Teste')).token;
  const leituraComum = await api('/api/produtos', { token: tokenComum3 });
  assert.equal(leituraComum.status, 402);
  assert.equal(leituraComum.json.assinatura_bloqueada, true);
  assert.equal((await api('/api/assinatura/resumo', { token: tokenComum3 })).status, 200, 'resumo liberado');
  assert.equal((await api('/api/produtos', { token: sessaoA3.token })).status, 402, 'ADM restrito fora da tela Assinatura');
  assert.equal((await api('/api/assinatura', { token: sessaoA3.token })).status, 200, 'ADM abre Assinatura');
  const exportar = await api('/api/export/excel/produtos', { token: sessaoA3.token });
  assert.notEqual(exportar.status, 402, 'exportar liberado na sessão restrita');
  // Empresa 1 isenta em qualquer modo.
  const sessaoAdm1 = await login('SV-2026-0001', '1', '123'); // ADM seed da empresa 1 ('adm' virou master)
  assert.equal(sessaoAdm1.assinatura.situacao, 'isenta');
  assert.equal((await api('/api/produtos', { token: sessaoAdm1.token })).status, 200);
  // ADM paga via Pix, plataforma confirma, todos voltam.
  const pix3 = await api('/api/assinatura/pagamento-pix', {
    method: 'POST', token: sessaoA3.token,
    body: { valor: 79.9, data_pagamento: hojeSP(), referencia: 'PIX-TESTE-3' }
  });
  assert.equal(pix3.status, 201, JSON.stringify(pix3.json));
  const confirmarTotal = await api(`/api/plataforma/empresas/${a.empresaId}/confirmar-pagamento`, {
    method: 'POST', token: tokenPlat3, body: { pagamento_id: pix3.json.pagamento.id }
  });
  assert.equal(confirmarTotal.json.assinatura.situacao, 'ativa');
  assert.equal((await api('/api/produtos', { token: tokenComum3 })).status, 200, 'comum voltou após pagamento');
  await parar();
});
