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
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-notificacoes-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const SENHA = 'teste-notificacoes-123';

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

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('notificacoes: opt-in, validacao, teste honesto, eventos, fila, desligar e isolamento', async () => {
  await subir();
  const tokenA = await criarEmpresa('Empresa Notif A', 'TST-NTF-ADM-A');
  const tokenB = await criarEmpresa('Empresa Notif B', 'TST-NTF-ADM-B');

  // Sem ativar: desligado, sem registros, canais sem transporte.
  const inicial = await api('/api/notificacoes', { token: tokenA });
  assert.equal(inicial.json.sucesso, true, JSON.stringify(inicial.json));
  assert.equal(inicial.json.config.opt_in.ativo, false);
  assert.equal(inicial.json.config.canais.email.ativo, false);
  assert.deepEqual(inicial.json.registros, []);
  assert.equal(inicial.json.canais_estado.email.transporte_configurado, false);
  assert.equal(inicial.json.canais_estado.whatsapp.configurado, false);

  // Sem sessao nao le nem configura.
  const semSessao = await api('/api/notificacoes');
  assert.equal(semSessao.status, 401);

  // Formato invalido e canal ligado sem destino: recusado, nada grava.
  for (const corpo of [
    { canais: { email: { ativo: true, destino: 'nao-e-email' } } },
    { canais: { email: { ativo: true, destino: '' } } },
    { canais: { whatsapp: { ativo: true, destino: '4133334444' } } },
    { canais: { whatsapp: { ativo: true, destino: '123' } } },
    { eventos: { evento_fantasma: true } }
  ]) {
    const r = await api('/api/notificacoes', { method: 'POST', token: tokenA, body: corpo });
    assert.equal(r.status, 400, JSON.stringify(corpo) + ' -> ' + JSON.stringify(r.json));
  }
  const depoisInvalidos = await api('/api/notificacoes', { token: tokenA });
  assert.equal(depoisInvalidos.json.config.opt_in.ativo, false);

  // Ativa os dois canais + eventos, com destinos ficticios validos.
  const ativar = await api('/api/notificacoes', {
    method: 'POST', token: tokenA,
    body: {
      canais: {
        email: { ativo: true, destino: 'adm-a@exemplo.com' },
        whatsapp: { ativo: true, destino: '(41) 99999-8888' }
      },
      eventos: { conta_vencida: true, estoque_minimo: true, novo_pedido_loja: true, assinatura_vencendo: true, assinatura_vencida: true }
    }
  });
  assert.equal(ativar.json.sucesso, true, JSON.stringify(ativar.json));
  assert.equal(ativar.json.config.canais.whatsapp.destino, '5541999998888');
  assert.equal(ativar.json.config.opt_in.ativo, true);
  assert.equal(ativar.json.config.opt_in.por.matricula, 'TST-NTF-ADM-A');
  assert.ok(ativar.json.config.opt_in.em, 'opt-in com quando');
  assert.ok(ativar.json.auditoria.some(a => a.acao === 'configuracao'));

  // Teste honesto: destino ficticio interno, nao enviado com motivo,
  // nunca 'enviado' sem transporte.
  const teste = await api('/api/notificacoes/teste', { method: 'POST', token: tokenA, body: {} });
  assert.equal(teste.json.sucesso, true, JSON.stringify(teste.json));
  assert.equal(teste.json.tentativas.length, 2);
  for (const reg of teste.json.tentativas) {
    assert.equal(reg.teste, true);
    assert.equal(reg.status, 'nao_enviado');
    assert.ok(reg.motivo && reg.motivo.length > 10, 'motivo claro');
  }
  assert.equal(teste.json.tentativas.find(r => r.canal === 'email').destino, 'teste@interno.invalid');
  assert.equal(teste.json.tentativas.find(r => r.canal === 'whatsapp').destino, '5500000000000');

  // Conta vencida + verificar: tentativa registrada nos dois canais,
  // nao enviada (sem SMTP / sem WhatsApp da empresa), com motivo.
  // Ontem em America/Sao_Paulo (o servidor usa hoje() em SP): em UTC,
  // a noite no Brasil o "ontem" vira hoje em SP e a conta nao esta vencida.
  const hojeSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const ontem = new Date(Date.parse(hojeSP + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
  const conta = await api('/api/contabilidade/conta/criar', {
    method: 'POST', token: tokenA,
    body: { tipo: 'PAGAR', descricao: 'Fornecedor teste notificacao', valor: 123.45, vencimento: ontem }
  });
  assert.equal(conta.json.sucesso, true, JSON.stringify(conta.json));
  const verificar = await api('/api/notificacoes/verificar', { method: 'POST', token: tokenA, body: {} });
  assert.equal(verificar.json.sucesso, true, JSON.stringify(verificar.json));
  const contaRegs = verificar.json.tentativas.filter(r => r.evento === 'conta_vencida');
  assert.equal(contaRegs.length, 2, JSON.stringify(verificar.json.tentativas));
  assert.ok(contaRegs.every(r => r.status === 'nao_enviado' && r.motivo));
  // Anti-spam: verificar de novo nao repete a tentativa.
  const verificar2 = await api('/api/notificacoes/verificar', { method: 'POST', token: tokenA, body: {} });
  assert.equal(verificar2.json.tentativas.filter(r => r.evento === 'conta_vencida').length, 0);
  assert.ok(verificar2.json.dedupe >= 2);

  // Novo pedido da loja avisa na hora (registro honesto, sem transporte).
  const produto = await api('/api/produtos/salvar', {
    method: 'POST', token: tokenA,
    body: { nome: 'Produto Notif', sku: 'NTF-1', categoria: 'Teste', preco_venda: 10, estoque_minimo: 5 }
  });
  assert.equal(produto.json.sucesso, true, JSON.stringify(produto.json));
  const produtosA = await api('/api/produtos', { token: tokenA });
  const prodA = (produtosA.json.produtos || []).find(p => String(p.id) === String(produto.json.id));
  assert.ok(prodA && prodA.empresa_id > 1, 'empresa de A');
  const empresaA = prodA.empresa_id;
  const pedido = await api('/api/site/pedido?loja=' + empresaA, {
    method: 'POST',
    body: {
      cliente_nome: 'Cliente Teste', telefone: '41988887777', tipo_entrega: 'retirada',
      itens: [{ produto_id: produto.json.id, quantidade: 1 }]
    }
  });
  assert.equal(pedido.json.sucesso, true, JSON.stringify(pedido.json));
  let pedidoRegs = [];
  for (let i = 0; i < 20 && pedidoRegs.length < 2; i++) {
    const leitura = await api('/api/notificacoes', { token: tokenA });
    pedidoRegs = leitura.json.registros.filter(r => r.evento === 'novo_pedido_loja');
    if (pedidoRegs.length < 2) await dormir(200);
  }
  assert.equal(pedidoRegs.length, 2, 'pedido gerou tentativa nos dois canais');
  assert.ok(pedidoRegs.every(r => r.status === 'nao_enviado'));

  // WhatsApp da empresa configurado: evento vira pendente na fila do
  // bot; so a confirmacao com o token do servico vira 'enviado'.
  const whats = await api('/api/bot/whatsapp', {
    method: 'POST', token: tokenA,
    body: { numero: '41911112222', instancia: 'notif-a', provedor: 'evolution', ativo: true }
  });
  assert.equal(whats.json.sucesso, true, JSON.stringify(whats.json));
  const tokenServico = whats.json.token_servico_gerado;
  assert.ok(tokenServico);
  // Conta nova vencida nao fura o dedupe do resumo do dia; usa pedido novo.
  const pedido2 = await api('/api/site/pedido?loja=' + empresaA, {
    method: 'POST',
    body: {
      cliente_nome: 'Cliente Teste Dois', telefone: '41988887777', tipo_entrega: 'retirada',
      itens: [{ produto_id: produto.json.id, quantidade: 2 }]
    }
  });
  assert.equal(pedido2.json.sucesso, true, JSON.stringify(pedido2.json));
  let pendente = null;
  for (let i = 0; i < 20 && !pendente; i++) {
    const leitura = await api('/api/notificacoes', { token: tokenA });
    pendente = leitura.json.registros.find(r => r.evento === 'novo_pedido_loja' && r.canal === 'whatsapp' && r.status === 'pendente');
    if (!pendente) await dormir(200);
  }
  assert.ok(pendente, 'whatsapp pendente na fila');
  assert.equal(pendente.destino, '5541999998888');

  // Fila sem token / token errado: 401. Com token: so a dela.
  const filaSem = await api('/api/bot/notificacoes/fila');
  assert.equal(filaSem.status, 401);
  const filaErrada = await api('/api/bot/notificacoes/fila', { headers: { 'x-bot-token': 'token-errado' } });
  assert.equal(filaErrada.status, 401);
  const fila = await api('/api/bot/notificacoes/fila', { headers: { 'x-bot-token': tokenServico } });
  assert.equal(fila.json.empresa_id, empresaA);
  assert.ok(fila.json.notificacoes.some(n => n.id === pendente.id));

  // Confirmar como enviado (o servico do bot enviou de verdade).
  const confirmar = await api('/api/bot/notificacoes/confirmar', {
    method: 'POST', headers: { 'x-bot-token': tokenServico },
    body: { id: pendente.id, enviado: true }
  });
  assert.equal(confirmar.json.status, 'enviado');
  const leituraConf = await api('/api/notificacoes', { token: tokenA });
  const confirmado = leituraConf.json.registros.find(r => r.id === pendente.id);
  assert.equal(confirmado.status, 'enviado');
  assert.ok(confirmado.enviado_em);

  // Isolamento: B nao ve config, destinos nem registros de A.
  const leituraB = await api('/api/notificacoes', { token: tokenB });
  assert.equal(leituraB.json.config.opt_in.ativo, false);
  assert.deepEqual(leituraB.json.registros, []);
  assert.ok(!JSON.stringify(leituraB.json).includes('adm-a@exemplo.com'));
  assert.ok(!JSON.stringify(leituraB.json).includes('5541999998888'));

  // Desligar corta na hora: opt-out registrado, teste suprimido e
  // verificar nao gera tentativa nova.
  const desligar = await api('/api/notificacoes', {
    method: 'POST', token: tokenA,
    body: { canais: { email: { ativo: false }, whatsapp: { ativo: false } } }
  });
  assert.equal(desligar.json.sucesso, true, JSON.stringify(desligar.json));
  assert.equal(desligar.json.config.opt_in.ativo, false);
  assert.ok(desligar.json.config.opt_in.em);
  const testeOff = await api('/api/notificacoes/teste', { method: 'POST', token: tokenA, body: {} });
  assert.ok(testeOff.json.tentativas.every(r => r.status === 'suprimido'));
  const verificarOff = await api('/api/notificacoes/verificar', { method: 'POST', token: tokenA, body: {} });
  assert.equal(verificarOff.json.tentativas.length, 0);
  assert.ok(verificarOff.json.suprimidos.length >= 1);

  // Estoque abaixo do minimo + persistencia apos restart: semeia a
  // linha de estoque no arquivo, religa os canais e verifica.
  await parar();
  const dados = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  dados.estoque = dados.estoque || [];
  dados.estoque.push({
    id: 987654, empresa_id: empresaA, produto_id: produto.json.id,
    produto_nome: 'Produto Notif', sku: 'NTF-1', qty: 1, unidade_id: 1
  });
  fs.writeFileSync(DATA_FILE, JSON.stringify(dados));
  await subir();
  const loginA2 = await api('/api/login', { method: 'POST', body: { nome_empresa: 'Empresa Notif A', matricula: 'TST-NTF-ADM-A', senha: SENHA } });
  const tokenA2 = loginA2.json.token || loginA2.json.sessao_token;
  assert.ok(tokenA2);
  const aposRestart = await api('/api/notificacoes', { token: tokenA2 });
  assert.equal(aposRestart.json.config.canais.email.destino, 'adm-a@exemplo.com', 'config persistiu');
  assert.ok(aposRestart.json.registros.length >= 5, 'registros persistiram');
  assert.ok(aposRestart.json.auditoria.length >= 3, 'auditoria persistiu');
  const religar = await api('/api/notificacoes', {
    method: 'POST', token: tokenA2,
    body: { canais: { email: { ativo: true } } }
  });
  assert.equal(religar.json.sucesso, true, JSON.stringify(religar.json));
  const verificarEstoque = await api('/api/notificacoes/verificar', { method: 'POST', token: tokenA2, body: {} });
  const estoqueRegs = verificarEstoque.json.tentativas.filter(r => r.evento === 'estoque_minimo');
  assert.equal(estoqueRegs.length, 1, JSON.stringify(verificarEstoque.json.tentativas));
  assert.equal(estoqueRegs[0].canal, 'email');
  assert.equal(estoqueRegs[0].status, 'nao_enviado');
});
