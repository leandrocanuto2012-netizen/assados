'use strict';
// Checkout InfinitePay sem rede real: fetch falso, contexto injetado.
// Prova: sem credencial recusa honesta, link unico idempotente por
// order_nsu, webhook falso (paid:false) nao baixa, paid:true baixa uma
// unica vez (caixa e pedido do site), valor divergente nao baixa,
// tela guiada (testar conexao real R$1 + ativar site).
const assert = require('assert');
const { criarServicoInfinitePay, registrarInfinitePayCheckout, orderNsuPedidoSite } =
  require('../server-supabase2/rotas/infinitepay-checkout');

function contextoFalso() {
  const config = new Map();
  const db = {
    empresas: [{ id: 7, nome: 'Loja Teste' }],
    unidades: [{ id: 70, empresa_id: 7 }],
    caixas: [{ id: 700, empresa_id: 7, unidade_id: 70, status: 'aberto', saldo_atual: 0 }],
    vendas: [], mov_caixa: [],
    site_pedidos: [{
      id: 'ped-1', empresa_id: 7, unidade_id: 70, numero: '0001', cliente_nome: 'Ana',
      telefone: '41999990000', email: 'ana@exemplo.com', total: 59.9, status: 'SOLICITADO',
      itens: [{ produto_id: 1, nome: 'Item', quantidade: 1, preco_unitario: 59.9, total: 59.9 }],
      historico: []
    }]
  };
  let seq = 1000;
  const ctx = {
    db, config, credencialAtual: { handle: null, apiKey: null },
    obterDB: () => db,
    empresaIdDe: (req) => Number((req && (req.loja_empresa_id || (req.usuario && req.usuario.empresa_id)))) || 7,
    daEmpresa: (empresaId, lista) => (lista || []).filter(r => Number(r.empresa_id) === Number(empresaId)),
    saveDB: () => {},
    agora: () => '2026-12-25T23:00:00.000Z',
    erroCliente: (e, m) => m || 'erro',
    lerConfigEmpresa: (chave, empresaId) => config.get(chave + ':' + empresaId) || null,
    salvarConfigEmpresa: (chave, valor, empresaId) => config.set(chave + ':' + empresaId, valor),
    caminhoLojaEmpresa: (id) => '/loja/loja-' + id,
    credencialInfinitePay: () => ctx.credencialAtual,
    nextId: () => ++seq,
    registrarMovCaixa: (o) => { db.mov_caixa.push({ id: ++seq, ...o }); },
    baixarEstoqueItens: () => ({ ok: true }),
    registrarPassoPedidoSite: (pedido, passo, rotulo) => {
      pedido.historico = pedido.historico || [];
      pedido.historico.push({ passo, rotulo });
    },
    faturarPedidoSite: (pedido) => {
      if (pedido.venda_id) return { sucesso: true, venda_id: pedido.venda_id, ja_registrada: true };
      const venda = { id: ++seq, empresa_id: 7, total: pedido.total, status: 'CONCLUIDA', observacao: 'site' };
      db.vendas.push(venda);
      pedido.venda_id = venda.id;
      pedido.status = 'CONCLUIDO';
      return { sucesso: true, venda_id: venda.id };
    }
  };
  return ctx;
}

function fetchFalso(respostas) {
  const chamadas = [];
  const fn = async (url, opcoes) => {
    chamadas.push({ url, opcoes, corpo: JSON.parse(opcoes.body) });
    const r = respostas.length ? respostas.shift() : { ok: true, status: 200, dados: {} };
    return { ok: r.ok, status: r.status, json: async () => r.dados };
  };
  fn.chamadas = chamadas;
  return fn;
}
const linkOk = { ok: true, status: 200, dados: { url: 'https://checkout.infinitepay.io/abc', slug: 'slug-1' } };

(async () => {
  // 1) Sem credencial: recusa honesta, nenhuma chamada a InfinitePay.
  {
    const ctx = contextoFalso();
    const fetchFn = fetchFalso([]);
    const servico = criarServicoInfinitePay(ctx, fetchFn);
    const r = await servico.criarCheckout({
      empresaId: 7, origem: 'caixa', orderNsu: 'lca-e7-caixa-x', valorCentavos: 1000,
      descricao: 'Venda', redirectUrl: 'https://loja.exemplo/dashboard.html',
      webhookUrl: 'https://loja.exemplo/api/v2/infinitepay/webhook'
    });
    assert.strictEqual(r.sucesso, false);
    assert.strictEqual(r.status, 409);
    assert.ok(r.erro.includes('Carteira LcA'));
    assert.strictEqual(fetchFn.chamadas.length, 0);
    console.log('sem credencial: recusa honesta ok');
  }

  // 2) Link unico idempotente + payload oficial + chave so no header.
  {
    const ctx = contextoFalso();
    ctx.credencialAtual = { handle: 'lojateste', apiKey: 'inchk_teste' };
    const fetchFn = fetchFalso([linkOk]);
    const servico = criarServicoInfinitePay(ctx, fetchFn);
    const dados = {
      empresaId: 7, origem: 'pedido_site', pedidoSiteId: 'ped-1', pedidoNumero: '0001',
      orderNsu: orderNsuPedidoSite(7, 'ped-1'), valorCentavos: 5990, descricao: 'Pedido 0001',
      cliente: { nome: 'Ana', email: 'ana@exemplo.com', telefone: '41999990000' },
      redirectUrl: 'https://loja.exemplo/loja/loja-7?pagamento=infinitepay',
      webhookUrl: 'https://loja.exemplo/api/v2/infinitepay/webhook', validadeHoras: 72
    };
    const r1 = await servico.criarCheckout(dados);
    assert.strictEqual(r1.sucesso, true);
    assert.strictEqual(r1.checkout.link_url, 'https://checkout.infinitepay.io/abc');
    const chamada = fetchFn.chamadas[0];
    assert.strictEqual(chamada.url, 'https://api.checkout.infinitepay.io/links');
    assert.strictEqual(chamada.opcoes.headers['X-Api-Key'], 'inchk_teste');
    assert.strictEqual(chamada.corpo.handle, 'lojateste');
    assert.deepStrictEqual(chamada.corpo.items, [{ description: 'Pedido 0001', price: 5990, quantity: 1 }]);
    assert.strictEqual(chamada.corpo.options.single_payment, true);
    assert.ok(chamada.corpo.options.valid_until > '2026-12-25');
    assert.deepStrictEqual(chamada.corpo.webhook.events,
      ['created', 'paid', 'settled', 'canceled', 'refunded', 'payment_failed']);
    assert.ok(!JSON.stringify(r1).includes('inchk_teste'), 'chave nunca volta na resposta');
    const r2 = await servico.criarCheckout(dados);
    assert.strictEqual(r2.repetido, true);
    assert.strictEqual(fetchFn.chamadas.length, 1, 'repetir nao cria outro link');
    const r3 = await servico.criarCheckout({ ...dados, valorCentavos: 1000 });
    assert.strictEqual(r3.sucesso, false);
    assert.strictEqual(r3.codigo, 'infinitepay_valor_divergente');
    console.log('link unico idempotente ok');

    // 3) Webhook falso / paid:false nao baixa; paid:true marca pedido
    // pago sem faturar antes da entrega; repetir nao duplica.
    const fetchCheck = fetchFalso([
      { ok: true, status: 200, dados: { success: true, paid: false } },
      { ok: true, status: 200, dados: { success: true, paid: true, amount: 5990, paid_amount: 5990, installments: 1, capture_method: 'pix' } }
    ]);
    const servico2 = criarServicoInfinitePay(ctx, fetchCheck);
    const falso = await servico2.verificarEBaixar(7, dados.orderNsu, 'slug-falso', 'trans-falso', 'webhook');
    assert.strictEqual(falso.pago, false);
    assert.strictEqual(ctx.db.site_pedidos[0].pagamento_status, undefined);
    assert.strictEqual(ctx.db.vendas.length, 0);
    const pago = await servico2.verificarEBaixar(7, dados.orderNsu, 'slug-1', 'trans-1', 'webhook');
    assert.strictEqual(pago.pago, true);
    assert.strictEqual(pago.baixado, true);
    assert.strictEqual(ctx.db.site_pedidos[0].pagamento_status, 'PAGO');
    assert.strictEqual(ctx.db.site_pedidos[0].forma_pagamento, 'PIX');
    assert.strictEqual(ctx.db.vendas.length, 0, 'antes da entrega nao fatura');
    const deNovo = await servico2.verificarEBaixar(7, dados.orderNsu, 'slug-1', 'trans-1', 'webhook');
    assert.strictEqual(deNovo.ja_baixado, true);
    assert.strictEqual(fetchCheck.chamadas.length, 2);
    const carteira = JSON.parse(ctx.config.get('carteira_estado:7'));
    assert.strictEqual(carteira.vendas_infinitepay.length, 1, 'extrato uma vez');
    console.log('webhook falso nao baixa; paid marca pedido ok');
  }

  // 4) Caixa: paid:true baixa venda+movimento uma vez; valor divergente nao.
  {
    const ctx = contextoFalso();
    ctx.credencialAtual = { handle: 'lojateste', apiKey: 'inchk_teste' };
    const fetchFn = fetchFalso([linkOk, linkOk,
      { ok: true, status: 200, dados: { success: true, paid: true, amount: 9999, paid_amount: 9999, capture_method: 'credit_card' } },
      { ok: true, status: 200, dados: { success: true, paid: true, amount: 2500, paid_amount: 2600, installments: 2, capture_method: 'credit_card' } }]);
    const servico = criarServicoInfinitePay(ctx, fetchFn);
    const base = { empresaId: 7, origem: 'caixa', valorCentavos: 2500, descricao: 'Balcao',
      unidadeId: 70, clienteNome: 'Beto', itens: [],
      redirectUrl: 'https://loja.exemplo/dashboard.html',
      webhookUrl: 'https://loja.exemplo/api/v2/infinitepay/webhook' };
    await servico.criarCheckout({ ...base, orderNsu: 'lca-e7-caixa-a' });
    await servico.criarCheckout({ ...base, orderNsu: 'lca-e7-caixa-b' });
    const divergente = await servico.verificarEBaixar(7, 'lca-e7-caixa-a', 'slug-1', 't1', 'webhook');
    assert.strictEqual(divergente.sucesso, false);
    assert.strictEqual(ctx.db.vendas.length, 0, 'amount divergente nao baixa');
    const pago = await servico.verificarEBaixar(7, 'lca-e7-caixa-b', 'slug-1', 't2', 'retorno');
    assert.strictEqual(pago.baixado, true);
    assert.strictEqual(ctx.db.vendas.length, 1);
    assert.strictEqual(ctx.db.vendas[0].total, 25);
    assert.strictEqual(ctx.db.vendas[0].forma_pagamento, 'CARTAO');
    assert.strictEqual(ctx.db.mov_caixa.length, 1);
    assert.strictEqual(ctx.db.mov_caixa[0].conta_bancaria, true);
    const deNovo = await servico.verificarEBaixar(7, 'lca-e7-caixa-b', 'slug-1', 't2', 'webhook');
    assert.strictEqual(deNovo.ja_baixado, true);
    assert.strictEqual(ctx.db.vendas.length, 1, 'sem duplicar venda');
    assert.strictEqual(ctx.db.mov_caixa.length, 1, 'sem duplicar movimento');
    console.log('caixa baixa uma vez; divergente nao baixa ok');
  }

  // 5) Tela guiada via rotas: ativar sem credencial recusa; com
  // credencial testa (link real R$1) e ativa; site desativado recusa.
  {
    const ctx = contextoFalso();
    const fetchFn = fetchFalso([linkOk]);
    ctx.fetchInfinitePay = fetchFn;
    const rotas = [];
    const app = {
      get: (caminho, handler) => rotas.push({ metodo: 'GET', caminho, handler }),
      post: (caminho, handler) => rotas.push({ metodo: 'POST', caminho, handler })
    };
    registrarInfinitePayCheckout(app, ctx);
    assert.strictEqual(rotas.length, 8);
    const chamar = async (caminho, req) => {
      const rota = rotas.find(r => r.caminho === caminho);
      let status = 200; let corpo = null;
      const res = { status(c) { status = c; return res; }, json(v) { corpo = v; return res; } };
      await rota.handler({ headers: { host: 'loja.exemplo', 'x-forwarded-proto': 'https' }, ...req }, res);
      return { status, corpo };
    };
    const adm = { usuario: { empresa_id: 7, role: 'admin', matricula: 'ADM-1', nivel_permissao: 6 } };
    let r = await chamar('/api/v2/infinitepay/ativar-site', { ...adm, body: { ativo: true } });
    assert.strictEqual(r.status, 409, 'ativar sem credencial recusa');
    r = await chamar('/api/v2/infinitepay/checkout-site',
      { loja_empresa_id: 7, body: { numero: '0001', telefone: '41999990000' } });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.corpo.codigo, 'infinitepay_site_desativado');
    ctx.credencialAtual = { handle: 'lojateste', apiKey: 'inchk_teste' };
    r = await chamar('/api/v2/infinitepay/testar-conexao', { ...adm, body: {} });
    assert.strictEqual(r.corpo.sucesso, true);
    assert.strictEqual(r.corpo.checkout.valor, 1);
    assert.strictEqual(fetchFn.chamadas[0].corpo.items[0].price, 100);
    r = await chamar('/api/v2/infinitepay/ativar-site', { ...adm, body: { ativo: true } });
    assert.strictEqual(r.corpo.site_ativo, true);
    r = await chamar('/api/v2/infinitepay/status', { ...adm });
    assert.strictEqual(r.corpo.passos.testar_conexao, 'ok');
    assert.strictEqual(r.corpo.passos.ativar_site, 'ok');
    assert.ok(!JSON.stringify(r.corpo).includes('inchk_teste'));
    // Webhook falso de checkout desconhecido: recebido, nada baixado.
    r = await chamar('/api/v2/infinitepay/webhook',
      { body: { event: 'paid', order_nsu: 'lca-e7-site-inexistente', invoice_slug: 'x', transaction_nsu: 'y' } });
    assert.strictEqual(r.corpo.ignorado, true);
    assert.strictEqual(ctx.db.vendas.length, 0);
    console.log('tela guiada testar/ativar + webhook desconhecido ok');
  }

  console.log('infinitepay-checkout: todos os casos passaram');
})().catch((e) => { console.error(e); process.exit(1); });
