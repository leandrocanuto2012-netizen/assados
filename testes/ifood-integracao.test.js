'use strict';
/* iFood: cliente mock sandbox (OAuth, merchant, polling, ack, pedido,
   acoes, cancelamento, webhook assinado) + normalizacao sem inventar
   taxa/total. Nenhuma chamada real. Executar:
   node --test testes/ifood-integracao.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const ifood = require('../integracao-ifood');

const CRED = { client_id: 'client-teste', client_secret: 'secret-teste', merchant_id: 'merchant-teste' };
function mockIfood() {
  const chamadas = [];
  let tokenSeq = 0;
  const transporte = async ({ metodo, caminho, headers, body }) => {
    chamadas.push({ metodo, caminho, headers, body });
    if (caminho === '/authentication/v1.0/oauth/token') {
      const form = new URLSearchParams(body);
      assert.equal(form.get('grantType'), 'client_credentials');
      assert.equal(form.get('clientId'), 'client-teste');
      tokenSeq++;
      return { status: 200, dados: { accessToken: 'token-' + tokenSeq, expiresIn: 3600 } };
    }
    assert.match(headers.Authorization || '', /^Bearer token-/);
    if (caminho.startsWith('/merchant/v1.0/merchants?')) return { status: 200, dados: [{ id: 'merchant-teste', name: 'Padaria Teste' }] };
    if (caminho.endsWith('/status')) return { status: 200, dados: { state: 'OK' } };
    if (caminho.startsWith('/events/v1.0/events:polling')) { assert.equal(headers['x-polling-merchants'], 'merchant-teste'); return { status: 200, dados: [{ id: 'evt-1', code: 'PLC', fullCode: 'PLACED', orderId: 'pedido-1', createdAt: '2026-12-23T20:00:00Z' }] }; }
    if (caminho === '/events/v1.0/events/acknowledgment') return { status: 202, dados: null };
    if (caminho === '/order/v1.0/orders/pedido-1') return { status: 200, dados: {
      id: 'pedido-1', displayId: '1234', status: 'PLACED', orderType: 'DELIVERY',
      customer: { name: 'Maria Teste', phone: { number: '41999990000' } },
      delivery: { deliveryAddress: { streetName: 'Rua A', streetNumber: '10', neighborhood: 'Centro', city: 'Curitiba', state: 'PR', postalCode: '80000000' } },
      items: [{ id: 'i1', name: 'Pao frances', quantity: 2, unitPrice: 5, totalPrice: 10 }],
      total: { orderAmount: 18.5 }, payments: { methods: [{ method: 'ONLINE' }] },
      merchant: { id: 'merchant-teste' }, createdAt: '2026-12-23T20:00:00Z'
    } };
    if (caminho.endsWith('/cancellationReasons')) return { status: 200, dados: [{ code: '501', description: 'Sem produto' }] };
    if (/\/orders\/pedido-1\/(confirm|startPreparation|readyToPickup|dispatch|requestCancellation|verifyDeliveryCode)$/.test(caminho)) return { status: 202, dados: null };
    return { status: 404, dados: { message: 'nao achou' } };
  };
  return { transporte, chamadas };
}

test('ifood mock: testar comunicacao autentica e confirma merchant vinculado', async () => {
  const { transporte, chamadas } = mockIfood();
  const cliente = ifood.criarClienteIfood({ transporte });
  const r = await cliente.testarComunicacao(CRED);
  assert.equal(r.merchant_nome, 'Padaria Teste');
  assert.equal(r.status_loja, 'OK');
  assert.ok(chamadas.some(c => c.caminho === '/authentication/v1.0/oauth/token'));
});

test('ifood mock: merchant sem vinculo nao conecta', async () => {
  const transporte = async ({ caminho }) => {
    if (caminho.includes('oauth')) return { status: 200, dados: { accessToken: 't', expiresIn: 60 } };
    if (caminho.startsWith('/merchant/v1.0/merchants?')) return { status: 200, dados: [{ id: 'outro-merchant-1234', name: 'Outra' }, { id: 'segundo-merchant-5678', name: 'Segunda' }] };
    if (caminho.startsWith('/events/v1.0/events:polling')) return { status: 403, dados: { unauthorizedMerchants: ['merchant-teste'] } };
    return { status: 403, dados: { code: '403', message: 'Forbidden' } };
  };
  const cliente = ifood.criarClienteIfood({ transporte });
  await assert.rejects(() => cliente.testarComunicacao(CRED), e => {
    assert.match(e.message, /não provou acesso ao merchant/);
    assert.match(e.message, /lista de merchants: 2 vinculado/);
    assert.match(e.message, /status do merchant: HTTP 403/);
    assert.match(e.message, /polling de eventos do merchant: HTTP 403/);
    assert.ok(!e.message.includes('secret-teste'));
    assert.ok(!e.message.includes('outro-merchant-1234'), 'merchant inteiro nao vaza');
    return true;
  });
});

test('ifood mock: polling, consultar, ack e acoes chamam endpoints certos', async () => {
  const { transporte, chamadas } = mockIfood();
  const cliente = ifood.criarClienteIfood({ transporte });
  const eventos = await cliente.pollingEventos(CRED, 100);
  assert.equal(eventos.length, 1);
  const pedido = await cliente.consultarPedido(CRED, 'pedido-1');
  const norm = ifood.normalizarPedidoIfood(pedido, eventos[0]);
  assert.equal(norm.ifood_order_id, 'pedido-1');
  assert.equal(norm.cliente_nome, 'Maria Teste');
  assert.equal(norm.total, 18.5);
  assert.equal(norm.itens[0].qtd, 2);
  assert.equal(norm.status_interno, 'SOLICITADO');
  await cliente.acknowledgment(CRED, ['evt-1']);
  for (const acao of ['confirmar', 'preparar', 'pronto']) {
    const r = await cliente.acaoPedido(CRED, 'pedido-1', acao);
    assert.equal(r.aceito, true);
  }
  await cliente.acaoPedido(CRED, 'pedido-1', 'despachar', { deliveredBy: 'MERCHANT' });
  const motivos = await cliente.motivosCancelamento(CRED, 'pedido-1');
  assert.equal(motivos[0].code, '501');
  await cliente.acaoPedido(CRED, 'pedido-1', 'cancelar', { reason: '501' });
  await cliente.acaoPedido(CRED, 'pedido-1', 'concluir_codigo', { code: '123456' });
  const caminhos = chamadas.map(c => c.caminho);
  for (const trecho of ['events:polling', 'events/acknowledgment', '/confirm', '/startPreparation', '/readyToPickup', '/dispatch', '/requestCancellation', '/verifyDeliveryCode', '/cancellationReasons'])
    assert.ok(caminhos.some(c => c.includes(trecho)), trecho);
  const ack = chamadas.find(c => c.caminho.includes('acknowledgment'));
  assert.deepEqual(JSON.parse(ack.body), [{ id: 'evt-1' }]);
});

test('ifood: status interno nao inventa e evento desconhecido nao mexe', () => {
  assert.equal(ifood.statusInternoDoIfood('CONFIRMED', 'entrega'), 'AGUARDANDO_PDV');
  assert.equal(ifood.statusInternoDoIfood('READY_TO_PICKUP', 'retirada'), 'AGUARDANDO_ENTREGA');
  assert.equal(ifood.statusInternoDoIfood('CONCLUDED', 'retirada'), 'RETIRADO');
  assert.equal(ifood.statusInternoDoIfood('DISPUTE', 'entrega'), null);
  assert.equal(ifood.statusIfoodDoEvento({ code: 'PLC' }), 'PLACED');
  assert.equal(ifood.statusIfoodDoEvento({ fullCode: 'CONCLUDED' }), 'CONCLUDED');
});

test('ifood webhook: assinatura HMAC valida e invalida', () => {
  const corpo = Buffer.from(JSON.stringify({ id: 'evt-1', orderId: 'pedido-1' }));
  const assinatura = crypto.createHmac('sha256', 'secret-teste').update(corpo).digest('hex');
  assert.equal(ifood.assinaturaWebhookValida(corpo, assinatura, 'secret-teste'), true);
  assert.equal(ifood.assinaturaWebhookValida(corpo, '0'.repeat(64), 'secret-teste'), false);
  assert.equal(ifood.assinaturaWebhookValida(corpo, assinatura, 'outro'), false);
  assert.equal(ifood.assinaturaWebhookValida(null, assinatura, 'secret-teste'), false);
});

test('ifood: credencial errada vira erro claro sem vazar segredo', async () => {
  const transporte = async () => ({ status: 401, dados: { message: 'invalid' } });
  const cliente = ifood.criarClienteIfood({ transporte });
  await assert.rejects(() => cliente.testarComunicacao(CRED), e => {
    assert.equal(e.status, 409);
    assert.ok(!e.message.includes('secret-teste'));
    return true;
  });
});
test('ifood mock sandbox: lista vazia e status 403, polling prova acesso e conecta', async () => {
  const transporte = async ({ caminho, headers }) => {
    if (caminho.includes('oauth')) return { status: 200, dados: { accessToken: 't', expiresIn: 60 } };
    if (caminho.startsWith('/merchant/v1.0/merchants?')) return { status: 200, dados: [] };
    if (caminho.endsWith('/status')) return { status: 403, dados: { message: 'Forbidden' } };
    if (caminho.startsWith('/events/v1.0/events:polling')) {
      assert.equal(headers['x-polling-merchants'], 'merchant-teste');
      return { status: 204, dados: null };
    }
    return { status: 404, dados: {} };
  };
  const cliente = ifood.criarClienteIfood({ transporte });
  const r = await cliente.testarComunicacao(CRED);
  assert.equal(r.prova, 'polling_eventos');
  assert.equal(r.merchants_vinculados, 0);
  assert.match(r.diagnostico, /polling de eventos do merchant: HTTP 204/);
});

test('ifood mock: polling 204 vira lista vazia e 200 com events desembrulha', async () => {
  let seq = 0;
  const transporte = async ({ caminho }) => {
    if (caminho.includes('oauth')) return { status: 200, dados: { accessToken: 't', expiresIn: 60 } };
    seq++;
    return seq === 1 ? { status: 204, dados: null }
      : { status: 200, dados: { events: [{ id: 'evt-9', code: 'PLC', orderId: 'p9' }] } };
  };
  const cliente = ifood.criarClienteIfood({ transporte });
  assert.deepEqual(await cliente.pollingEventos(CRED), []);
  const ev = await cliente.pollingEventos(CRED);
  assert.equal(ev[0].id, 'evt-9');
});
test('ifood mock sandbox: UUID divergente adota unico merchant vinculado', async () => {
  const chamadas = [];
  const transporte = async ({ caminho, headers }) => {
    chamadas.push(caminho);
    if (caminho.includes('oauth')) return { status: 200, dados: { accessToken: 't', expiresIn: 60 } };
    if (caminho.startsWith('/merchant/v1.0/merchants?'))
      return { status: 200, dados: [{ id: '83125a24-e0ee-4b5c-be71-0d5bd126640a', name: 'Teste - lcadvisory' }] };
    if (caminho.endsWith('/status')) return { status: 403, dados: { code: { code: 'FORBIDDEN', message: 'sem modulo merchant' } } };
    return { status: 404, dados: {} };
  };
  const cliente = ifood.criarClienteIfood({ transporte });
  const r = await cliente.testarComunicacao({ ...CRED, merchant_id: '83125a24-e0ee-4b5c-be71-0d5bd12640a0' });
  assert.equal(r.merchant_id, '83125a24-e0ee-4b5c-be71-0d5bd126640a');
  assert.equal(r.merchant_corrigido_de, '83125a24-e0ee-4b5c-be71-0d5bd12640a0');
  assert.equal(r.merchant_nome, 'Teste - lcadvisory');
  assert.equal(r.prova, 'lista_merchants');
  assert.ok(chamadas.some(c => c.includes('0d5bd126640a/status')), 'status usa id real');
  assert.ok(!r.diagnostico.includes('[object Object]'));
});

test('ifood dedup: placed relido sem ifood_order_id casa com cancelled (pedido 1843)', () => {
  // Registro como voltou do banco vivo: sem colunas ifood_*.
  const relido = { id: 'uuid-velho', empresa_id: 5, origem: 'ifood', numero: 'iFood 1843', codigo: '1843',
    status: 'SOLICITADO', total: 27, data: '2026-12-24T00:14:54.318+00:00', criado_em: '2026-12-24T00:15:07.692+00:00', historico: [] };
  const cancelado = ifood.normalizarPedidoIfood(
    { id: 'ab3f029c-6d6c-46af-8145-e9a0899c5087', displayId: '1843', status: 'CANCELLED', total: { orderAmount: 27 },
      merchant: { id: 'merchant-teste' }, createdAt: '2026-12-24T00:14:54.318Z', items: [] },
    { id: 'evt-can', code: 'CAN', fullCode: 'CANCELLED', orderId: 'ab3f029c-6d6c-46af-8145-e9a0899c5087' });
  assert.equal(ifood.mesmoPedidoIfood(relido, cancelado), true, 'legado casa por display+instante+total');
  // Outro pedido, mesmo display outro dia: nao casa.
  const outroDia = { ...cancelado, criado_em_ifood: '2026-12-25T00:14:54.318Z' };
  assert.equal(ifood.mesmoPedidoIfood({ ...relido, historico: [] }, outroDia), false);
  // Id conhecido diferente: nao casa mesmo com display igual.
  const comId = { ...relido, ifood_order_id: 'outro-id', historico: [] };
  assert.equal(ifood.mesmoPedidoIfood(comId, cancelado), false);
});

test('ifood dedup: meta no historico sobrevive a perda das colunas ifood_*', () => {
  const pedido = { id: 'uuid-1', empresa_id: 5, origem: 'ifood', codigo: '1843', status: 'SOLICITADO',
    ifood_order_id: 'order-1843', ifood_display_id: '1843', ifood_merchant_id: 'm1', ifood_status: 'PLACED',
    ifood_eventos: [{ id: 'evt-plc', code: 'PLC', fullCode: 'PLACED' }], historico: [] };
  ifood.gravarMetaIfood(pedido, '2026-12-24T00:15:00Z');
  // Simula ida/volta do banco sem as colunas ifood_*.
  const relido = JSON.parse(JSON.stringify(pedido));
  for (const k of Object.keys(relido)) if (k.startsWith('ifood_')) delete relido[k];
  ifood.hidratarPedidoIfood(relido);
  assert.equal(relido.ifood_order_id, 'order-1843');
  assert.equal(relido.ifood_status, 'PLACED');
  assert.equal(relido.ifood_eventos[0].id, 'evt-plc');
  const norm = { ifood_order_id: 'order-1843', ifood_display_id: '1843', total: 27, criado_em_ifood: relido.data };
  assert.equal(ifood.mesmoPedidoIfood(relido, norm), true);
});

test('ifood dedup: duplicado 1843 consolida no mais antigo, venda conta uma vez', () => {
  const lista = [
    { id: 'uuid-cancelado', empresa_id: 5, origem: 'ifood', numero: 'iFood 1843', codigo: '1843', status: 'CANCELADO',
      ifood_order_id: 'order-1843', ifood_display_id: '1843', ifood_status: 'CANCELLED', total: 27,
      data: '2026-12-24T00:14:54.318Z', criado_em: '2026-12-24T00:23:22.913Z',
      ifood_eventos: [{ id: 'evt-can', code: 'CAN', fullCode: 'CANCELLED' }], historico: [] },
    { id: 'uuid-original', empresa_id: 5, origem: 'ifood', numero: 'iFood 1843', codigo: '1843', status: 'SOLICITADO',
      total: 27, data: '2026-12-24T00:14:54.318+00:00', criado_em: '2026-12-24T00:15:07.692+00:00', historico: [] },
    { id: 'uuid-outra-empresa', empresa_id: 9, origem: 'ifood', codigo: '1843', status: 'SOLICITADO', total: 27,
      data: '2026-12-24T00:14:54.318+00:00', criado_em: '2026-12-24T00:15:07.692+00:00', historico: [] }
  ];
  const n = ifood.consolidarDuplicadosIfood(lista, 5, '2026-12-24T00:30:00Z');
  assert.equal(n, 1);
  const ativos = lista.filter(p => p.empresa_id === 5 && !ifood.pedidoIfoodConsolidado(p));
  assert.equal(ativos.length, 1, 'um registro ativo');
  assert.equal(ativos[0].id, 'uuid-original', 'principal e o mais antigo');
  assert.equal(ativos[0].status, 'CANCELADO');
  assert.equal(ativos[0].ifood_status, 'CANCELLED');
  assert.equal(ativos[0].ifood_order_id, 'order-1843');
  assert.equal(ativos.reduce((s, p) => s + p.total, 0), 27, 'venda nao dobra');
  assert.equal(ifood.consolidarDuplicadosIfood(lista, 5, '2026-12-24T00:31:00Z'), 0, 'reprocesso idempotente');
  assert.equal(ifood.pedidoIfoodConsolidado(lista[2]), false, 'outra empresa intacta');
});

test('ifood status: avanca sem regredir, final prevalece, acao em cancelado recusa honesto', () => {
  assert.equal(ifood.statusIfoodAvanca('PLACED', 'CONFIRMED'), true);
  assert.equal(ifood.statusIfoodAvanca('CONFIRMED', 'PLACED'), false);
  assert.equal(ifood.statusIfoodAvanca('PREPARATION_STARTED', 'CANCELLED'), true);
  assert.equal(ifood.statusIfoodAvanca('CANCELLED', 'CONFIRMED'), false);
  assert.equal(ifood.statusIfoodAvanca('CONCLUDED', 'CANCELLED'), false);
  assert.equal(ifood.decidirAcaoIfood('PLACED', 'confirmar').ok, true);
  const recusa = ifood.decidirAcaoIfood('CANCELLED', 'confirmar');
  assert.equal(recusa.ok, false);
  assert.match(recusa.erro, /cancelado/);
  assert.equal(ifood.decidirAcaoIfood('CONFIRMED', 'confirmar').ok, false, 'ja confirmado nao confirma de novo');
  assert.equal(ifood.decidirAcaoIfood('CONFIRMED', 'preparar').ok, true);
  assert.equal(ifood.decidirAcaoIfood('READY_TO_PICKUP', 'despachar').ok, true);
});

test('ifood dedup: duplicado relido sem ifood_status deriva CANCELLED do interno', () => {
  const lista = [
    { id: 'uuid-original', empresa_id: 5, origem: 'ifood', codigo: '1843', status: 'SOLICITADO', total: 27,
      data: '2026-12-24T00:14:54.318+00:00', criado_em: '2026-12-24T00:15:07.692+00:00', historico: [] },
    { id: 'uuid-cancelado', empresa_id: 5, origem: 'ifood', codigo: '1843', status: 'CANCELADO', total: 27,
      data: '2026-12-24T00:14:54.318+00:00', criado_em: '2026-12-24T00:23:22.913+00:00', historico: [] }
  ];
  ifood.consolidarDuplicadosIfood(lista, 5, '2026-12-24T00:30:00Z');
  const ativo = lista.find(p => !ifood.pedidoIfoodConsolidado(p));
  assert.equal(ativo.id, 'uuid-original');
  assert.equal(ativo.status, 'CANCELADO');
  assert.equal(ativo.ifood_status, 'CANCELLED');
  assert.equal(ifood.decidirAcaoIfood(ativo.ifood_status, 'confirmar').ok, false);
});
