'use strict';
/**
 * Testes de integração do backend de atendimento (servidor real + HTTP).
 * Executar: node --test testes/atendimento-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DATA_FILE = path.join(os.tmpdir(), `assados-atendimento-api-${process.pid}.json`);
const TOKEN_WEBHOOK = 'teste-webhook-token';
// Credenciais sintéticas do seed local (data.json de teste), não são credenciais reais.
const MATRICULA_MATRIZ = 'SV-2026-0001';
const MATRICULA_FILIAL = 'SV-2026-0002';
const SENHA_TESTE = '123';
// Tokens de sessão passam a ser aleatórios: são obtidos no login, não fabricados.
let TOKEN_MATRIZ = '';
let TOKEN_FILIAL = '';

let child = null;
let base = '';
let porta = 0;
let logs = '';

const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function portaFree() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

async function subir({ limpar = false } = {}) {
  if (limpar) fs.rmSync(DATA_FILE, { force: true });
  logs = '';
  child = spawn(process.execPath, ['server-supabase.js'], {
    cwd: RAIZ,
    env: {
      ...process.env,
      PORT: String(porta),
      DATA_FILE,
      WHATSAPP_WEBHOOK_TOKEN: TOKEN_WEBHOOK,
      WHATSAPP_INSTANCIA_UNIDADE: JSON.stringify({ 'inst-filial': 2, 'inst-matriz': 1 }),
      BACKUP_ENABLED: 'false',
      SUPABASE_URL: '',
      SUPABASE_KEY: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  base = `http://127.0.0.1:${porta}`;

  const limite = Date.now() + 20000;
  while (Date.now() < limite) {
    if (child.exitCode !== null) throw new Error('Servidor encerrou ao iniciar:\n' + logs);
    try {
      const resposta = await fetch(base + '/api/status');
      if (resposta.ok) return;
    } catch { /* ainda subindo */ }
    await dormir(150);
  }
  throw new Error('Servidor não subiu em 20s:\n' + logs);
}

async function parar() {
  if (!child) return;
  const atual = child;
  child = null;
  atual.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { atual.kill('SIGKILL'); } catch { /* ignore */ }
      resolve();
    }, 4000);
    atual.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}

async function api(caminho, { method = 'GET', token, body, headers = {} } = {}) {
  const cabecalhos = { ...headers };
  if (token) cabecalhos.Authorization = 'Bearer ' + token;
  if (body !== undefined) cabecalhos['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, {
    method,
    headers: cabecalhos,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem corpo JSON */ }
  return { status: resposta.status, json };
}

async function entrar(matricula, senha = SENHA_TESTE) {
  const resposta = await api('/api/login', { method: 'POST', body: { nome_empresa: '1' /* código da Assados (empresa 1 do seed) */, matricula, senha } });
  if (resposta.status !== 200 || !resposta.json || !resposta.json.token) {
    throw new Error('Falha ao autenticar ' + matricula + ': ' + JSON.stringify(resposta));
  }
  return resposta.json.token;
}

async function autenticar() {
  TOKEN_MATRIZ = await entrar(MATRICULA_MATRIZ);
  // Fora de 07:00-19:00 funcionário só entra com código de liberação
  // (regra certa); desliga o horário nesta empresa de teste, como
  // agente/comprovantes/recrutamento fazem, sem mudar a regra.
  const horario = await api('/api/ti/horario-acesso', { method: 'POST', token: TOKEN_MATRIZ, body: { ativo: false, inicio: '07:00', fim: '19:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  assert.equal(horario.json.sucesso, true, JSON.stringify(horario.json));
  TOKEN_FILIAL = await entrar(MATRICULA_FILIAL);
}

function payloadEvolution({ id, jid = '5541999998888@s.whatsapp.net', texto = '', instance = 'inst-filial', fromMe = false, pushName = 'Cliente' }) {
  return {
    event: 'messages.upsert',
    instance,
    data: {
      key: { remoteJid: jid, fromMe, id },
      pushName,
      message: { conversation: texto }
    }
  };
}

function webhook(payload, { token = TOKEN_WEBHOOK } = {}) {
  return api('/api/bot/webhook', {
    method: 'POST',
    body: payload,
    headers: token ? { 'x-webhook-token': token } : {}
  });
}

const estado = {};

before(async () => {
  porta = await portaFree();
  await subir({ limpar: true });
  await autenticar();
});

after(async () => {
  await parar();
  fs.rmSync(DATA_FILE, { force: true });
});

// =====================================================
// Saúde e segurança do webhook
// =====================================================
test('servidor sobe em modo local e expõe /api/status', async () => {
  const resposta = await api('/api/status');
  assert.equal(resposta.status, 200);
  assert.equal(resposta.json.ok, true);
  assert.equal(typeof resposta.json.versao, 'string');
  assert.equal(resposta.json.banco, undefined, 'status público não expõe banco/instância');
});

test('webhook rejeita token inválido e ausência de token', async () => {
  const semToken = await webhook(payloadEvolution({ id: 'TOKEN-0', texto: 'oi' }), { token: null });
  assert.equal(semToken.status, 401);

  const invalido = await webhook(payloadEvolution({ id: 'TOKEN-1', texto: 'oi' }), { token: 'errado' });
  assert.equal(invalido.status, 401);
  assert.equal(invalido.json.sucesso, false);
});

test('webhook ignora fromMe, grupos e status@broadcast', async () => {
  const fromMe = await webhook(payloadEvolution({ id: 'FM-1', texto: 'oi', fromMe: true }));
  assert.equal(fromMe.status, 200);
  assert.equal(fromMe.json.recebido, false);
  assert.equal(fromMe.json.motivo, 'from_me');

  const grupo = await webhook(payloadEvolution({ id: 'GP-1', texto: 'oi', jid: '120363000000000000@g.us' }));
  assert.equal(grupo.json.recebido, false);
  assert.equal(grupo.json.motivo, 'grupo_ou_status');

  const status = await webhook(payloadEvolution({ id: 'ST-1', texto: 'oi', jid: 'status@broadcast' }));
  assert.equal(status.json.motivo, 'grupo_ou_status');
});

// =====================================================
// Pedido + idempotência
// =====================================================
test('registra pedido do WhatsApp com filial, cliente, status e protocolo', async () => {
  const resposta = await webhook(payloadEvolution({
    id: 'API-PED-1',
    texto: 'Quero pedir 2 frangos assados para entrega',
    pushName: 'João'
  }));
  assert.equal(resposta.status, 200);
  assert.equal(resposta.json.sucesso, true);
  assert.equal(resposta.json.recebido, true);
  assert.equal(resposta.json.duplicada, false);
  assert.equal(resposta.json.enviado, false);
  assert.equal(resposta.json.categoria, 'pedido');
  assert.equal(resposta.json.unidade_id, 2);
  assert.match(resposta.json.protocolo, /^ATD-\d{4}-\d{5}$/);
  assert.ok(resposta.json.registro_id);
  estado.pedidoId = resposta.json.registro_id;
  estado.pedidoProtocolo = resposta.json.protocolo;

  const detalhe = await api(`/api/atendimento/registros/${estado.pedidoId}`, { token: TOKEN_FILIAL });
  assert.equal(detalhe.status, 200);
  assert.equal(detalhe.json.registro.categoria, 'pedido');
  assert.equal(detalhe.json.registro.status, 'SOLICITADO');
  assert.equal(detalhe.json.registro.unidade_id, 2);
  assert.equal(detalhe.json.registro.unidade_nome, 'Filial - Centro');
  assert.equal(detalhe.json.registro.cliente_nome, 'João');
  assert.equal(detalhe.json.registro.telefone, '+5541999998888');
  assert.equal(detalhe.json.registro.origem, 'whatsapp');
  assert.ok(detalhe.json.registro.criado_em);
  assert.ok(detalhe.json.registro.atualizado_em);
  assert.equal(detalhe.json.historico.length, 1);
  assert.equal(detalhe.json.historico[0].status_novo, 'SOLICITADO');
  assert.equal(detalhe.json.mensagens.length, 1);
  assert.equal(detalhe.json.mensagens[0].conteudo, 'Quero pedir 2 frangos assados para entrega');
  assert.ok(detalhe.json.pedido);
  assert.equal(detalhe.json.pedido.unidade_id, 2);
  assert.equal(detalhe.json.pedido.origem, 'whatsapp');
  assert.equal(detalhe.json.pedido.status, 'SOLICITADO');
});

test('reentrega do provedor (mesmo message id) não duplica registros', async () => {
  const antes = await api('/api/atendimento/registros?limit=200', { token: TOKEN_MATRIZ });
  const resposta = await webhook(payloadEvolution({
    id: 'API-PED-1',
    texto: 'Quero pedir 2 frangos assados para entrega',
    pushName: 'João'
  }));
  assert.equal(resposta.status, 200);
  assert.equal(resposta.json.duplicada, true);
  assert.equal(resposta.json.recebido, false);
  assert.equal(resposta.json.registro_id, estado.pedidoId);
  assert.equal(resposta.json.protocolo, estado.pedidoProtocolo);

  const depois = await api('/api/atendimento/registros?limit=200', { token: TOKEN_MATRIZ });
  assert.equal(depois.json.total, antes.json.total);
});

// =====================================================
// As cinco categorias
// =====================================================
test('registra encomenda, elogio, sugestão e reclamação', async () => {
  const casos = [
    ['API-ENC-1', '5541911112222@s.whatsapp.net', 'Quero encomendar 50 pães para amanhã', 'encomenda', 'SOLICITADA'],
    ['API-ELG-1', '5541922223333@s.whatsapp.net', 'Parabéns, o frango estava maravilhoso!', 'elogio', 'REGISTRADO'],
    ['API-SUG-1', '5541933334444@s.whatsapp.net', 'Sugiro incluir pão integral no cardápio', 'sugestao', 'REGISTRADA'],
    ['API-REC-1', '5541944445555@s.whatsapp.net', 'O pedido atrasou e chegou frio, péssimo', 'reclamacao', 'ABERTA']
  ];
  for (const [id, jid, texto, categoria, status] of casos) {
    const resposta = await webhook(payloadEvolution({ id, jid, texto, pushName: 'Cliente ' + categoria }));
    assert.equal(resposta.status, 200, `Falhou webhook ${id}: ${JSON.stringify(resposta.json)}`);
    assert.equal(resposta.json.categoria, categoria);
    assert.equal(resposta.json.enviado, false);
    assert.ok(resposta.json.registro_id);

    const detalhe = await api(`/api/atendimento/registros/${resposta.json.registro_id}`, { token: TOKEN_FILIAL });
    assert.equal(detalhe.json.registro.status, status);
    assert.equal(detalhe.json.registro.unidade_id, 2);
    if (categoria === 'encomenda') {
      assert.match(String(detalhe.json.registro.data_encomenda), /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(detalhe.json.pedido.tipo_entrega, 'encomenda');
    }
    if (categoria === 'elogio' || categoria === 'sugestao' || categoria === 'reclamacao') {
      assert.equal(detalhe.json.pedido, null, 'Manifestação não deve criar pedido');
    }
  }
});

test('formato legado do ERP continua aceito e cai na matriz por padrão', async () => {
  const resposta = await api('/api/bot/webhook', {
    method: 'POST',
    body: { message: 'O pedido atrasou, péssimo', from: '5541966667777' },
    headers: { 'x-webhook-token': TOKEN_WEBHOOK }
  });
  assert.equal(resposta.status, 200);
  assert.equal(resposta.json.recebido, true);
  assert.equal(resposta.json.categoria, 'reclamacao');
  assert.equal(resposta.json.unidade_id, 1, 'Sem instância mapeada, o padrão é a matriz');
});

// =====================================================
// Isolamento filial x matriz
// =====================================================
test('filial lista somente a própria unidade e matriz lista todas', async () => {
  const matrizCriada = await webhook(payloadEvolution({
    id: 'API-MAT-1',
    jid: '5511333334444@s.whatsapp.net',
    texto: 'Sugiro incluir pão integral',
    instance: 'inst-matriz'
  }));
  assert.equal(matrizCriada.json.unidade_id, 1);
  estado.matrizRegistroId = matrizCriada.json.registro_id;

  const filial = await api('/api/atendimento/registros?limit=200', { token: TOKEN_FILIAL });
  assert.equal(filial.status, 200);
  assert.ok(filial.json.total >= 5);
  assert.ok(filial.json.registros.every((r) => r.unidade_id === 2), 'Filial vazou registro de outra unidade');
  assert.deepEqual(filial.json.unidades_visiveis.map((u) => u.id), [2]);

  const matriz = await api('/api/atendimento/registros?limit=200', { token: TOKEN_MATRIZ });
  assert.equal(matriz.status, 200);
  assert.ok(matriz.json.total > filial.json.total);
  assert.ok(matriz.json.registros.some((r) => r.unidade_id === 1));
  assert.ok(matriz.json.registros.some((r) => r.unidade_id === 2));
  assert.deepEqual(matriz.json.unidades_visiveis.map((u) => u.id).sort(), [1, 2]);
});

test('filtro por categoria e status funciona no escopo da filial', async () => {
  const pedidos = await api('/api/atendimento/registros?categoria=pedido&limit=200', { token: TOKEN_FILIAL });
  assert.equal(pedidos.status, 200);
  assert.ok(pedidos.json.total >= 1);
  assert.ok(pedidos.json.registros.every((r) => r.categoria === 'pedido'));
  assert.ok(pedidos.json.registros.every((r) => r.unidade_id === 2));

  const reclamacoes = await api('/api/atendimento/registros?categoria=reclamacao&status=ABERTA&limit=200', { token: TOKEN_FILIAL });
  assert.equal(reclamacoes.status, 200);
  assert.ok(reclamacoes.json.registros.every((r) => r.categoria === 'reclamacao' && r.status === 'ABERTA'));
});

test('filial não acessa outra unidade (lista, detalhe e status)', async () => {
  const lista = await api('/api/atendimento/registros?unidade_id=1', { token: TOKEN_FILIAL });
  assert.equal(lista.status, 403);

  const detalhe = await api(`/api/atendimento/registros/${estado.matrizRegistroId}`, { token: TOKEN_FILIAL });
  assert.equal(detalhe.status, 403);

  const status = await api(`/api/atendimento/registros/${estado.matrizRegistroId}/status`, {
    method: 'POST',
    token: TOKEN_FILIAL,
    body: { status: 'RESOLVIDA' }
  });
  assert.equal(status.status, 403);

  const matrizDetalhe = await api(`/api/atendimento/registros/${estado.matrizRegistroId}`, { token: TOKEN_MATRIZ });
  assert.equal(matrizDetalhe.status, 200);
  assert.equal(matrizDetalhe.json.registro.unidade_id, 1);
});

// =====================================================
// Status, histórico e sincronização com o pedido
// =====================================================
test('atualiza status com histórico e sincroniza site_pedidos', async () => {
  const invalido = await api(`/api/atendimento/registros/${estado.pedidoId}/status`, {
    method: 'POST',
    token: TOKEN_FILIAL,
    body: { status: 'RESOLVIDA' }
  });
  assert.equal(invalido.status, 400);
  assert.equal(invalido.json.codigo, 'status_invalido');

  const confirmado = await api(`/api/atendimento/registros/${estado.pedidoId}/status`, {
    method: 'POST',
    token: TOKEN_FILIAL,
    body: { status: 'CONFIRMADO', observacao: 'Pedido confirmado por telefone' }
  });
  assert.equal(confirmado.status, 200);
  assert.equal(confirmado.json.registro.status, 'CONFIRMADO');
  assert.equal(confirmado.json.historico.status_anterior, 'SOLICITADO');
  assert.equal(confirmado.json.historico.status_novo, 'CONFIRMADO');
  assert.equal(confirmado.json.pedido.status, 'CONFIRMADO');

  const detalhe = await api(`/api/atendimento/registros/${estado.pedidoId}`, { token: TOKEN_FILIAL });
  assert.equal(detalhe.json.registro.status, 'CONFIRMADO');
  assert.equal(detalhe.json.historico.length, 2);
  assert.equal(detalhe.json.pedido.status, 'CONFIRMADO');

  // ENTREGUE fatura a venda: exige tesouraria e caixa abertos na unidade do pedido.
  const tesAberta = await api('/api/tesouraria/abrir', { method: 'POST', token: TOKEN_MATRIZ, body: { unidade_id: 2 } });
  assert.equal(tesAberta.status, 200);
  const caixaAberto = await api('/api/caixa/abrir', { method: 'POST', token: TOKEN_MATRIZ, body: { unidade_id: 2, fundo_inicial: 0 } });
  assert.equal(caixaAberto.status, 200);

  // Fluxo atual: CONFIRMADO não entrega direto (409, nada muda);
  // sai para entrega e só então ENTREGUE fatura.
  const direto = await api(`/api/atendimento/registros/${estado.pedidoId}/status`, {
    method: 'POST',
    token: TOKEN_MATRIZ,
    body: { status: 'ENTREGUE' }
  });
  assert.equal(direto.status, 409, JSON.stringify(direto.json));
  const emEntrega = await api(`/api/atendimento/registros/${estado.pedidoId}/status`, {
    method: 'POST',
    token: TOKEN_MATRIZ,
    body: { status: 'EM_ENTREGA' }
  });
  assert.equal(emEntrega.status, 200, JSON.stringify(emEntrega.json));
  assert.equal(emEntrega.json.pedido.status, 'EM_ENTREGA');
  const entregue = await api(`/api/atendimento/registros/${estado.pedidoId}/status`, {
    method: 'POST',
    token: TOKEN_MATRIZ,
    body: { status: 'ENTREGUE' }
  });
  assert.equal(entregue.status, 200, JSON.stringify(entregue.json));
  assert.equal(entregue.json.pedido.status, 'ENTREGUE');

  // POST /historico saiu como rota morta; o histórico vem no detalhe.
  const historico = await api(`/api/atendimento/registros/${estado.pedidoId}/historico`, {
    method: 'POST',
    token: TOKEN_FILIAL,
    body: { observacao: 'Cliente confirmou o recebimento' }
  });
  assert.equal(historico.status, 404, JSON.stringify(historico.json));
  const detalheFinal = await api(`/api/atendimento/registros/${estado.pedidoId}`, { token: TOKEN_FILIAL });
  assert.equal(detalheFinal.json.registro.status, 'ENTREGUE');
  assert.equal(detalheFinal.json.historico[detalheFinal.json.historico.length - 1].status_novo, 'ENTREGUE');
});

// =====================================================
// Criação manual pelo painel
// =====================================================
test('painel cria registro manual na própria filial e é bloqueado em outra', async () => {
  const criado = await api('/api/atendimento/registros', {
    method: 'POST',
    token: TOKEN_FILIAL,
    body: {
      categoria: 'sugestao',
      descricao: 'Criar combo de almoço',
      cliente_nome: 'Cliente Painel',
      telefone: '41977776666'
    }
  });
  assert.equal(criado.status, 201);
  assert.equal(criado.json.registro.unidade_id, 2);
  assert.equal(criado.json.registro.origem, 'painel');
  assert.equal(criado.json.registro.status, 'REGISTRADA');
  assert.equal(criado.json.historico.status_novo, 'REGISTRADA');

  const outra = await api('/api/atendimento/registros', {
    method: 'POST',
    token: TOKEN_FILIAL,
    body: { unidade_id: 1, categoria: 'elogio', descricao: 'Tentativa indevida' }
  });
  assert.equal(outra.status, 403);

  const matrizCria = await api('/api/atendimento/registros', {
    method: 'POST',
    token: TOKEN_MATRIZ,
    body: { unidade_id: 2, categoria: 'elogio', descricao: 'Elogio registrado pela matriz' }
  });
  assert.equal(matrizCria.status, 201);
  assert.equal(matrizCria.json.registro.unidade_id, 2);
});

// =====================================================
// Estatísticas, unidades e instâncias
// =====================================================
test('estatísticas respeitam o escopo', async () => {
  // GET /estatisticas e /unidades saíram como rotas mortas (404); o
  // escopo se prova na lista viva /registros + unidades_visiveis.
  assert.equal((await api('/api/atendimento/estatisticas', { token: TOKEN_FILIAL })).status, 404);
  assert.equal((await api('/api/atendimento/unidades', { token: TOKEN_FILIAL })).status, 404);

  const filial = await api('/api/atendimento/registros?limit=200', { token: TOKEN_FILIAL });
  assert.equal(filial.status, 200, JSON.stringify(filial.json));
  assert.deepEqual(filial.json.unidades_visiveis.map((u) => u.id), [2]);
  assert.ok(filial.json.registros.every((r) => r.unidade_id === 2), 'filial só vê a própria unidade');
  assert.ok(filial.json.total >= 6);
  for (const categoria of ['pedido', 'encomenda', 'elogio', 'sugestao', 'reclamacao']) {
    assert.ok(filial.json.registros.some((r) => r.categoria === categoria), 'categoria ' + categoria + ' na filial');
  }

  const matriz = await api('/api/atendimento/registros?limit=200', { token: TOKEN_MATRIZ });
  assert.equal(matriz.status, 200, JSON.stringify(matriz.json));
  assert.ok(matriz.json.total > filial.json.total);
  assert.deepEqual(matriz.json.unidades_visiveis.map((u) => u.id).sort(), [1, 2]);
});

test('lista de unidades visíveis difere entre filial e matriz', async () => {
  const filial = await api('/api/atendimento/registros?limit=200', { token: TOKEN_FILIAL });
  assert.deepEqual(filial.json.unidades_visiveis.map((u) => u.id), [2]);
  assert.equal(filial.json.unidades_visiveis[0].nome, 'Filial - Centro');

  const matriz = await api('/api/atendimento/registros?limit=200', { token: TOKEN_MATRIZ });
  assert.deepEqual(matriz.json.unidades_visiveis.map((u) => u.id).sort(), [1, 2]);
});

test('somente a matriz administra instâncias do WhatsApp', async () => {
  const filialLista = await api('/api/atendimento/instancias', { token: TOKEN_FILIAL });
  assert.equal(filialLista.status, 403);

  const matrizCria = await api('/api/atendimento/instancias', {
    method: 'POST',
    token: TOKEN_MATRIZ,
    body: { instancia: 'inst-filial', unidade_id: 2 }
  });
  assert.equal(matrizCria.status, 201);
  assert.equal(matrizCria.json.instancia.unidade_id, 2);

  const matrizLista = await api('/api/atendimento/instancias', { token: TOKEN_MATRIZ });
  assert.equal(matrizLista.status, 200);
  assert.ok(matrizLista.json.instancias.some((i) => i.instancia === 'inst-filial' && i.unidade_id === 2));
});

// =====================================================
// Chat do painel / status do bot
// =====================================================
test('chat do painel registra no ERP e nunca informa envio', async () => {
  const resposta = await api('/api/bot/chat', {
    method: 'POST',
    token: TOKEN_FILIAL,
    body: { numero: '5541955556666', mensagem: 'Sugiro incluir pão integral' }
  });
  assert.equal(resposta.status, 200);
  assert.equal(resposta.json.enviado, false);
  assert.match(String(resposta.json.motivo), /registrado no ERP/i);
  assert.ok(resposta.json.registro_id);

  const detalhe = await api(`/api/atendimento/registros/${resposta.json.registro_id}`, { token: TOKEN_FILIAL });
  assert.equal(detalhe.status, 200);
  assert.equal(detalhe.json.registro.unidade_id, 2);
  assert.equal(detalhe.json.registro.origem, 'painel');
  assert.equal(detalhe.json.registro.categoria, 'sugestao');
});

test('status do bot declara envio desativado', async () => {
  const resposta = await api('/api/bot/status');
  assert.equal(resposta.status, 200);
  assert.equal(resposta.json.envio_whatsapp, false);
  assert.equal(resposta.json.modo, 'registro_somente');
  assert.equal(resposta.json.atendimento.webhook_token_configurado, true);
});

// =====================================================
// Persistência após reinício (deve ser o último teste)
// =====================================================
test('registros de atendimento sobrevivem ao reinício do servidor', async () => {
  const antes = await api('/api/atendimento/registros?limit=200', { token: TOKEN_MATRIZ });
  assert.equal(antes.status, 200);
  const total = antes.json.total;
  const protocolo = antes.json.registros[0].protocolo;
  assert.ok(total >= 6);

  await parar();
  await subir({ limpar: false });
  // As sessões vivem na memória do servidor: após reiniciar é preciso entrar de novo.
  await autenticar();

  const depois = await api('/api/atendimento/registros?limit=200', { token: TOKEN_MATRIZ });
  assert.equal(depois.status, 200);
  assert.equal(depois.json.total, total);
  assert.ok(depois.json.registros.some((r) => r.protocolo === protocolo));

  const filial = await api('/api/atendimento/registros?limit=200', { token: TOKEN_FILIAL });
  assert.equal(filial.status, 200);
  assert.ok(filial.json.registros.every((r) => r.unidade_id === 2));
});
