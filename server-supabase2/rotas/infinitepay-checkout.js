'use strict';

// Checkout InfinitePay real (Leandro, 2026-12-25) — funcao nova no
// server-supabase2, todos os segmentos. Doc oficial
// (infinitepay.io/checkout-documentacao, conferida 2026-12-25):
//  - POST https://api.checkout.infinitepay.io/links
//    { handle, items[{description,price(centavos),quantity}], order_nsu,
//      redirect_url, webhook{url,events}, customer?, options }
//    options.single_payment + options.valid_until EXIGEM a chave no
//    header X-Api-Key, so no servidor. Link unico: um pagamento so e
//    com validade — sem chave nao ha link (recusa honesta).
//  - POST https://api.checkout.infinitepay.io/payment_check
//    { handle, order_nsu, transaction_nsu, slug } ->
//    { success, paid, amount, paid_amount, installments, capture_method }
//    paid:true e a UNICA prova de pagamento. amount e o valor original
//    em centavos; paid_amount pode ser maior (taxa parcelado repassada),
//    por isso a conferencia e amount == valor do checkout.
//  - Webhook NAO tem assinatura: aviso falso nao baixa nada. Evento
//    paid/settled so dispara o payment_check; baixa so com paid:true.
//    Demais eventos (created/canceled/refunded/payment_failed) sao
//    registrados como nao verificados e nao mudam status sozinhos —
//    estorno/cancelamento a API nao faz (App/Conta Web da InfinitePay).
// Credencial: handle + api_key cifrados da Carteira LcA da EMPRESA
// (contexto.credencialInfinitePay decifra no servidor; a chave nunca
// volta em resposta, log ou tela). Sem credencial: 409 honesto, nada
// e criado. Idempotencia: order_nsu deterministico por pedido do site
// e por chave do caixa; repetir devolve o mesmo link/baixa uma vez so.
// Baixa: pedido do site pago antes da entrega fica marcado PAGO
// (InfinitePay) e o faturamento existente (venda+mov_caixa) acontece
// uma unica vez — na entrega/confirmacao do PDV ou na hora, se o
// pedido ja foi entregue/retirado. Caixa avulso: venda CONCLUIDA +
// movimento no caixa (conta bancaria, nao soma numerario) uma vez so.
// Extrato da Carteira recebe a venda InfinitePay uma vez (order_nsu).

const crypto = require('node:crypto');

const API_BASE = 'https://api.checkout.infinitepay.io';
const EVENTOS_WEBHOOK = ['created', 'paid', 'settled', 'canceled', 'refunded', 'payment_failed'];
const CHAVE_ESTADO = 'infinitepay_checkout';
const MAX_CHECKOUTS = 500;
const VALOR_MIN_CENTAVOS = 100; // minimo oficial R$ 1,00
const VALOR_MAX_CENTAVOS = 100000000; // teto de sanidade R$ 1.000.000,00

function txt(v) { return String(v == null ? '' : v).trim(); }
function arred2(v) { return Math.round(Number(v || 0) * 100) / 100; }
function centavosDe(valorReais) {
  const n = Number(valorReais);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}
function roleDe(req) {
  const u = (req && req.usuario) || {};
  return txt(u.role || u.cargo).toLowerCase();
}
function ehAdmin(req) {
  const u = (req && req.usuario) || {};
  return u.master === true || ['admin', 'adm', 'administrador', 'administrador geral'].includes(roleDe(req)) ||
    Number(u.nivel_permissao || 0) >= 6;
}
// Quem gera link no caixa/painel: ADM, gerente, financeiro e caixa/
// operador/vendedor (fluxo do PDV). Cliente/aluno/tutor etc. nao.
const ROLES_CAIXA = ['gerente', 'financeiro', 'caixa', 'operador', 'vendedor', 'atendente', 'supervisor',
  'tesoureiro-igreja', 'caixa-loja-departamentos', 'vendedor-departamentos'];
function podeOperarCaixa(req) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  return ROLES_CAIXA.includes(role) || role.startsWith('gerente');
}
// Configurar/testar/ativar: ADM, gerente ou financeiro (caixa so opera).
function podeConfigurar(req) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  return ['gerente', 'financeiro'].includes(role) || role.startsWith('gerente');
}
function sanitizarOrderNsu(v) {
  return txt(v).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 120);
}
function orderNsuPedidoSite(empresaId, pedidoId) {
  return sanitizarOrderNsu('lca-e' + Number(empresaId) + '-site-' + txt(pedidoId));
}
function orderNsuCaixa(empresaId, chaveIdempotencia) {
  const hash = crypto.createHash('sha256').update(txt(chaveIdempotencia)).digest('hex').slice(0, 24);
  return 'lca-e' + Number(empresaId) + '-caixa-' + hash;
}
function empresaDoOrderNsu(orderNsu) {
  const m = /^lca-e(\d+)-/.exec(txt(orderNsu));
  return m ? Number(m[1]) : null;
}
function origemPublica(req) {
  const host = txt(req && req.headers && req.headers.host);
  if (!/^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host)) return null;
  const protoBruto = txt(req.headers['x-forwarded-proto']).split(',')[0].trim().toLowerCase();
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const proto = protoBruto === 'https' || protoBruto === 'http' ? protoBruto : (local ? 'http' : 'https');
  if (proto !== 'https' && !local) return null;
  return proto + '://' + host;
}
function urlLinkValida(url) {
  try {
    const u = new URL(txt(url));
    return u.protocol === 'https:' && /(^|\.)infinitepay\.io$/i.test(u.hostname);
  } catch (_) { return false; }
}
function meioDoCapture(captureMethod) {
  const c = txt(captureMethod).toLowerCase();
  if (c.includes('pix')) return 'PIX';
  if (c.includes('credit') || c.includes('card') || c.includes('cartao')) return 'CARTAO';
  return 'LINK';
}
function registroPublico(r) {
  if (!r) return null;
  return {
    order_nsu: r.order_nsu, origem: r.origem, status: r.status,
    valor: arred2(r.valor_centavos / 100), descricao: r.descricao || null,
    link_url: r.link_url || null, valid_until: r.valid_until || null,
    pedido_numero: r.pedido_numero || null, cliente_nome: r.cliente_nome || null,
    capture_method: r.capture_method || null, installments: r.installments || null,
    pago_em: r.pago_em || null, baixado_em: r.baixado_em || null,
    venda_id: r.venda_id || null, criado_em: r.criado_em || null
  };
}

function criarServicoInfinitePay(contexto, fetchImpl) {
  const fetchFn = fetchImpl || contexto.fetchInfinitePay ||
    (typeof fetch === 'function' ? fetch : null);
  const travas = new Map(); // order_nsu -> Promise (serializa criar/verificar)
  const limites = new Map(); // chave -> [timestamps]

  function comTrava(chave, fn) {
    const anterior = travas.get(chave) || Promise.resolve();
    const atual = anterior.catch(() => {}).then(fn);
    travas.set(chave, atual);
    atual.finally(() => { if (travas.get(chave) === atual) travas.delete(chave); }).catch(() => {});
    return atual;
  }
  function dentroDoLimite(chave, maximo, janelaMs) {
    const agoraMs = Date.now();
    const lista = (limites.get(chave) || []).filter(t => agoraMs - t < janelaMs);
    if (lista.length >= maximo) { limites.set(chave, lista); return false; }
    lista.push(agoraMs);
    limites.set(chave, lista);
    if (limites.size > 5000) limites.clear();
    return true;
  }
  function ipDe(req) {
    return txt(req && (req.ip || (req.headers && req.headers['x-forwarded-for']))) || 'sem-ip';
  }

  // ---- estado por empresa (configuracoes_sistema) ----
  function lerEstado(empresaId) {
    try {
      const bruto = contexto.lerConfigEmpresa(CHAVE_ESTADO, empresaId);
      const e = bruto ? JSON.parse(bruto) : null;
      return { checkouts: e && Array.isArray(e.checkouts) ? e.checkouts : [] };
    } catch (_) { return { checkouts: [] }; }
  }
  function salvarEstado(empresaId, estado) {
    estado.checkouts = estado.checkouts.slice(-MAX_CHECKOUTS);
    contexto.salvarConfigEmpresa(CHAVE_ESTADO, JSON.stringify(estado), empresaId);
  }
  function acharCheckout(empresaId, orderNsu) {
    const estado = lerEstado(empresaId);
    const lista = estado.checkouts.filter(r => r && r.order_nsu === orderNsu);
    return { estado, registro: lista.length ? lista[lista.length - 1] : null };
  }

  // ---- credencial da empresa (Carteira LcA, decifrada no servidor) ----
  function credencial(empresaId) {
    if (typeof contexto.credencialInfinitePay !== 'function') return { ok: false, faltando: ['handle', 'api_key'] };
    const c = contexto.credencialInfinitePay(empresaId) || {};
    const handle = txt(c.handle).replace(/^\$/, '');
    const apiKey = txt(c.apiKey);
    const faltando = [];
    if (!handle) faltando.push('handle');
    if (!apiKey) faltando.push('api_key');
    return {
      ok: !c.desligada && faltando.length === 0,
      desligada: c.desligada === true,
      handle: handle || null, apiKey: apiKey || null, faltando
    };
  }
  function erroSemCredencial(cred) {
    return {
      status: 409, codigo: 'infinitepay_sem_credencial',
      erro: cred.desligada
        ? 'InfinitePay desligada para esta empresa na Carteira LcA. Ligue/salve a chave para gerar link de pagamento.'
        : 'InfinitePay sem credencial nesta empresa: salve a InfiniteTag (handle) e a chave de API (inchk_…) em Financeiro → Carteira LcA → InfinitePay. Sem isso nenhum link é gerado — nada foi cobrado.'
    };
  }

  async function chamarApi(caminho, corpo, apiKey) {
    if (!fetchFn) return { ok: false, status: 0, dados: null, erro: 'Servidor sem cliente HTTP para falar com a InfinitePay.' };
    let resp;
    try {
      resp = await fetchFn(API_BASE + caminho, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
        body: JSON.stringify(corpo),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined
      });
    } catch (e) {
      return { ok: false, status: 0, dados: null, erro: 'Não consegui falar com a InfinitePay agora. Tente de novo em instantes — nenhum link foi criado.' };
    }
    let dados = null;
    try { dados = await resp.json(); } catch (_) { dados = null; }
    return { ok: resp.ok, status: resp.status, dados };
  }
  function mensagemErroApi(resultado) {
    const d = resultado.dados || {};
    const codigo = txt(d.code || d.error_code || (d.error && d.error.code));
    if (codigo === 'external_checkout_not_enabled' || /checkout.*not.*enabled/i.test(txt(d.message || d.error))) {
      return 'Checkout integrado desligado na conta InfinitePay: ligue "Habilitar checkout integrado" nas Configurações do Checkout (Conta Web/App) e confira se a handle é a InfiniteTag atual da mesma conta da chave.';
    }
    if (resultado.status === 403) {
      return 'A InfinitePay recusou (403): a handle e a chave de API precisam ser da mesma conta. Confira a InfiniteTag e a chave salvas na Carteira LcA.';
    }
    if (resultado.status === 401) return 'A InfinitePay recusou a chave de API (401). Gere uma chave nova nas Configurações do Checkout e salve na Carteira LcA.';
    return 'A InfinitePay não criou o link agora (HTTP ' + (resultado.status || 'sem resposta') + '). Confira handle/chave e tente de novo — nada foi cobrado.';
  }

  // ---- criacao do link (idempotente por order_nsu) ----
  async function criarCheckout(dados) {
    const { empresaId, orderNsu } = dados;
    return comTrava(orderNsu, async () => {
      const cred = credencial(empresaId);
      if (!cred.ok) return { sucesso: false, ...erroSemCredencial(cred) };
      const { estado, registro: existente } = acharCheckout(empresaId, orderNsu);
      const agoraIso = contexto.agora();
      if (existente && existente.link_url && ['aguardando', 'pago', 'baixado', 'pendente_baixa'].includes(existente.status)) {
        const expirado = existente.status === 'aguardando' && existente.valid_until &&
          Date.parse(existente.valid_until) < Date.parse(agoraIso);
        if (!expirado) {
          if (existente.valor_centavos !== dados.valorCentavos) {
            return { sucesso: false, status: 409, codigo: 'infinitepay_valor_divergente',
              erro: 'Já existe link InfinitePay para este pedido com outro valor. Não gerei outro link para não duplicar a cobrança — confira o pedido.' };
          }
          return { sucesso: true, repetido: true, checkout: registroPublico(existente) };
        }
        existente.status = 'expirado';
        existente.eventos = [...(existente.eventos || []), { evento: 'expirado_local', em: agoraIso }].slice(-30);
        salvarEstado(empresaId, estado);
        contexto.saveDB(['configuracoes_sistema']);
      }
      const validadeHoras = Math.min(720, Math.max(0.25, Number(dados.validadeHoras) || 72));
      const validUntil = new Date(Date.parse(agoraIso) + validadeHoras * 3600000).toISOString();
      const corpo = {
        handle: cred.handle,
        items: [{ description: txt(dados.descricao).slice(0, 120) || 'Pedido', price: dados.valorCentavos, quantity: 1 }],
        order_nsu: orderNsu,
        redirect_url: dados.redirectUrl,
        webhook: { url: dados.webhookUrl, events: EVENTOS_WEBHOOK },
        options: { single_payment: true, valid_until: validUntil }
      };
      if (dados.cliente && (dados.cliente.nome || dados.cliente.email || dados.cliente.telefone)) {
        corpo.customer = {};
        if (dados.cliente.nome) corpo.customer.name = txt(dados.cliente.nome).slice(0, 100);
        if (dados.cliente.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(txt(dados.cliente.email))) corpo.customer.email = txt(dados.cliente.email).slice(0, 120);
        const fone = txt(dados.cliente.telefone).replace(/\D/g, '');
        if (fone.length >= 10) corpo.customer.phone_number = fone;
        if (!Object.keys(corpo.customer).length) delete corpo.customer;
      }
      const resultado = await chamarApi('/links', corpo, cred.apiKey);
      const linkUrl = resultado.dados && (resultado.dados.url || resultado.dados.link_url || resultado.dados.checkout_url);
      if (!resultado.ok || !urlLinkValida(linkUrl)) {
        return { sucesso: false, status: 502, codigo: 'infinitepay_recusou',
          erro: resultado.erro || mensagemErroApi(resultado) };
      }
      const registro = {
        order_nsu: orderNsu, empresa_id: empresaId, origem: dados.origem,
        pedido_site_id: dados.pedidoSiteId || null, pedido_numero: dados.pedidoNumero || null,
        unidade_id: dados.unidadeId || null, cliente_nome: dados.clienteNome || null,
        itens: Array.isArray(dados.itens) ? dados.itens.slice(0, 50) : [],
        descricao: corpo.items[0].description, valor_centavos: dados.valorCentavos,
        link_url: txt(linkUrl), slug: txt(resultado.dados.slug || resultado.dados.invoice_slug) || null,
        transaction_nsu: null, status: 'aguardando', valid_until: validUntil,
        criado_em: agoraIso, criado_por: dados.criadoPor || null,
        pago_em: null, baixado_em: null, venda_id: null, eventos: [{ evento: 'link_criado', em: agoraIso }]
      };
      estado.checkouts.push(registro);
      salvarEstado(empresaId, estado);
      contexto.saveDB(['configuracoes_sistema']);
      return { sucesso: true, repetido: false, checkout: registroPublico(registro) };
    });
  }

  // ---- baixa (so depois de payment_check paid:true) ----
  function registrarExtratoCarteira(empresaId, registro) {
    try {
      const bruto = contexto.lerConfigEmpresa('carteira_estado', empresaId);
      const est = bruto ? JSON.parse(bruto) : {};
      const vendas = Array.isArray(est.vendas_infinitepay) ? est.vendas_infinitepay : [];
      if (!vendas.some(v => v && v.referencia === registro.order_nsu)) {
        vendas.push({
          referencia: registro.order_nsu,
          descricao: ('Checkout InfinitePay ' + (registro.pedido_numero ? 'pedido ' + registro.pedido_numero : registro.descricao || '')).slice(0, 140),
          valor: arred2(registro.valor_centavos / 100), origem: 'infinitepay', em: registro.pago_em || contexto.agora()
        });
        est.vendas_infinitepay = vendas.slice(-500);
        contexto.salvarConfigEmpresa('carteira_estado', JSON.stringify(est), empresaId);
      }
    } catch (_) { /* extrato e espelho; a baixa principal nao depende dele */ }
  }

  function baixarPedidoSite(empresaId, registro) {
    const db = contexto.obterDB() || {};
    const pedidos = contexto.daEmpresa(empresaId, db.site_pedidos || db.pedidos_site || []);
    const pedido = pedidos.find(p => String(p.id) === String(registro.pedido_site_id));
    if (!pedido) return { ok: false, pendente: true, erro: 'Pedido do site não encontrado para baixar.' };
    if (String(pedido.status || '') === 'CANCELADO') {
      return { ok: false, pendente: true, erro: 'Pagamento confirmado de pedido CANCELADO: não baixei nada. Estorne pelo App/Conta Web da InfinitePay.' };
    }
    const meio = meioDoCapture(registro.capture_method);
    pedido.infinitepay = {
      order_nsu: registro.order_nsu, status: 'pago', pago_em: registro.pago_em,
      capture_method: registro.capture_method || null, transaction_nsu: registro.transaction_nsu || null
    };
    pedido.pagamento_status = 'PAGO';
    if (!pedido.venda_id) pedido.forma_pagamento = meio;
    // Ja entregue/retirado: fatura agora pelo caminho existente (venda +
    // movimento no caixa, idempotente por venda_id). Antes da entrega:
    // fica pago aguardando o pipeline; a confirmacao do PDV fatura uma
    // unica vez com o meio ja gravado — sem duplicar venda/caixa.
    if (['ENTREGUE', 'RETIRADO'].includes(String(pedido.status || '')) && !pedido.venda_id &&
        typeof contexto.faturarPedidoSite === 'function') {
      const r = contexto.faturarPedidoSite(pedido, null, meio, 'InfinitePay');
      if (!r || !r.sucesso) {
        return { ok: false, pendente: true, pedido,
          erro: (r && r.erro) || 'Pagamento confirmado, mas a baixa no caixa ficou pendente.' };
      }
      registro.venda_id = r.venda_id || pedido.venda_id || null;
    } else if (pedido.venda_id) {
      registro.venda_id = pedido.venda_id;
    }
    if (typeof contexto.registrarPassoPedidoSite === 'function' &&
        !(pedido.historico || []).some(h => h && h.passo === 'PAGAMENTO_INFINITEPAY')) {
      contexto.registrarPassoPedidoSite(pedido, 'PAGAMENTO_INFINITEPAY', 'Pago via InfinitePay');
    }
    return { ok: true, pedido };
  }

  function baixarCaixa(empresaId, registro) {
    const db = contexto.obterDB() || {};
    db.vendas = db.vendas || [];
    const existente = contexto.daEmpresa(empresaId, db.vendas)
      .find(v => v && txt(v.observacao).includes(registro.order_nsu));
    if (existente) { registro.venda_id = existente.id; return { ok: true, venda: existente, ja_baixado: true }; }
    const unidades = contexto.daEmpresa(empresaId, db.unidades || []);
    const unidade = unidades.find(u => Number(u.id) === Number(registro.unidade_id)) || unidades[0] || null;
    const unidadeId = unidade ? Number(unidade.id) : (Number(registro.unidade_id) || 1);
    const itensEstoque = (registro.itens || []).filter(i => Number(i.produto_id || i.product_id) > 0 && Number(i.quantidade || i.qty) > 0);
    if (itensEstoque.length && !unidade) {
      return { ok: false, pendente: true, erro: 'Pagamento confirmado, mas a empresa está sem unidade para baixar o estoque. Venda ainda não lançada.' };
    }
    if (itensEstoque.length && !registro.estoque_baixado && typeof contexto.baixarEstoqueItens === 'function') {
      const baixa = contexto.baixarEstoqueItens(itensEstoque, unidadeId, 'venda InfinitePay ' + registro.order_nsu);
      if (!baixa || !baixa.ok) {
        return { ok: false, pendente: true, erro: 'Pagamento confirmado, mas o estoque não baixou (confira o estoque da unidade). Venda ainda não lançada.' };
      }
      registro.estoque_baixado = true;
    }
    const meio = meioDoCapture(registro.capture_method);
    const total = arred2(registro.valor_centavos / 100);
    const venda = {
      id: contexto.nextId('vendas'), unidade_id: unidadeId, empresa_id: empresaId,
      cliente_nome: registro.cliente_nome || 'Balcão',
      itens: (registro.itens || []).map(i => ({
        product_id: i.produto_id || i.product_id || null, nome: i.nome || registro.descricao,
        qty: Number(i.quantidade || i.qty || 1), preco: Number(i.preco_unitario || i.preco || total),
        total: Number(i.total || total)
      })),
      total, forma_pagamento: meio, operador_matricula: registro.criado_por || 'InfinitePay',
      data: contexto.agora(), status: 'CONCLUIDA', origem: 'infinitepay', comanda_id: null,
      observacao: 'Checkout InfinitePay ' + registro.order_nsu
    };
    if (!venda.itens.length) venda.itens = [{ product_id: null, nome: registro.descricao, qty: 1, preco: total, total }];
    db.vendas.push(venda);
    if (typeof contexto.registrarMovCaixa === 'function') {
      const caixas = contexto.daEmpresa(empresaId, db.caixas || []);
      const caixa = caixas.find(c => c && c.status === 'aberto' && Number(c.unidade_id || unidadeId) === unidadeId) || null;
      contexto.registrarMovCaixa({
        empresa_id: empresaId, unidade_id: unidadeId, caixa_id: caixa ? caixa.id : null,
        tipo: 'VENDA', valor: total, descricao: 'Venda InfinitePay ' + registro.order_nsu,
        meio_pagamento: meio, conta_bancaria: true, referencia: registro.order_nsu,
        responsavel: registro.criado_por || 'InfinitePay', origem: 'infinitepay'
      });
    }
    registro.venda_id = venda.id;
    return { ok: true, venda };
  }

  // Confere no payment_check e baixa uma unica vez. Webhook/retorno sao
  // so o aviso (sem assinatura); quem decide e esta conferencia.
  async function verificarEBaixar(empresaId, orderNsu, slug, transactionNsu, fonte) {
    return comTrava(orderNsu, async () => {
      const { estado, registro } = acharCheckout(empresaId, orderNsu);
      if (!registro) return { sucesso: true, conhecido: false, pago: false, ignorado: true };
      if (registro.status === 'baixado') {
        return { sucesso: true, conhecido: true, pago: true, ja_baixado: true, checkout: registroPublico(registro) };
      }
      const slugUso = txt(slug) || txt(registro.slug);
      const transUso = txt(transactionNsu) || txt(registro.transaction_nsu);
      if (slugUso) registro.slug = slugUso;
      if (transUso) registro.transaction_nsu = transUso;
      registro.eventos = [...(registro.eventos || []),
        { evento: 'verificacao', fonte: fonte || 'manual', em: contexto.agora() }].slice(-30);
      if (!slugUso || !transUso) {
        salvarEstado(empresaId, estado); contexto.saveDB(['configuracoes_sistema']);
        return { sucesso: false, status: 409, codigo: 'infinitepay_sem_slug',
          erro: 'Ainda não chegou slug/transaction_nsu deste pagamento (webhook ou retorno do cliente). Sem eles a InfinitePay não confirma — nada foi baixado.',
          checkout: registroPublico(registro) };
      }
      const cred = credencial(empresaId);
      if (!cred.ok) {
        salvarEstado(empresaId, estado); contexto.saveDB(['configuracoes_sistema']);
        return { sucesso: false, ...erroSemCredencial(cred), checkout: registroPublico(registro) };
      }
      const resultado = await chamarApi('/payment_check', {
        handle: cred.handle, order_nsu: orderNsu, transaction_nsu: transUso, slug: slugUso
      }, cred.apiKey);
      const d = resultado.dados || {};
      if (!resultado.ok) {
        salvarEstado(empresaId, estado); contexto.saveDB(['configuracoes_sistema']);
        return { sucesso: false, status: 502, codigo: 'infinitepay_check_falhou',
          erro: resultado.erro || 'A InfinitePay não respondeu à conferência agora. Nada foi baixado; tente verificar de novo.',
          checkout: registroPublico(registro) };
      }
      if (d.success !== true || d.paid !== true) {
        salvarEstado(empresaId, estado); contexto.saveDB(['configuracoes_sistema']);
        return { sucesso: true, conhecido: true, pago: false,
          mensagem: 'A InfinitePay ainda não confirma este pagamento (paid diferente de true). Nada foi baixado.',
          checkout: registroPublico(registro) };
      }
      const amount = Number(d.amount);
      if (Number.isFinite(amount) && amount !== registro.valor_centavos) {
        registro.status = 'pendente_baixa';
        registro.pendencia = 'Valor conferido (' + amount + ' centavos) difere do checkout (' + registro.valor_centavos + ' centavos).';
        salvarEstado(empresaId, estado); contexto.saveDB(['configuracoes_sistema']);
        return { sucesso: false, status: 409, codigo: 'infinitepay_valor_divergente',
          erro: 'Pagamento confirmado com valor diferente do pedido — não baixei automaticamente. Confira na InfinitePay e no pedido.',
          checkout: registroPublico(registro) };
      }
      registro.pago_em = registro.pago_em || contexto.agora();
      registro.capture_method = txt(d.capture_method) || registro.capture_method || null;
      registro.installments = Number(d.installments) || registro.installments || null;
      registro.amount_centavos = Number.isFinite(amount) ? amount : registro.valor_centavos;
      registro.paid_amount_centavos = Number.isFinite(Number(d.paid_amount)) ? Number(d.paid_amount) : null;
      const baixa = registro.origem === 'teste_conexao'
        ? { ok: true, teste: true }
        : registro.origem === 'pedido_site'
          ? baixarPedidoSite(empresaId, registro)
          : baixarCaixa(empresaId, registro);
      if (!baixa.ok) {
        registro.status = 'pendente_baixa';
        registro.pendencia = baixa.erro;
        salvarEstado(empresaId, estado);
        contexto.saveDB(['configuracoes_sistema', 'site_pedidos', 'vendas', 'mov_caixa']);
        return { sucesso: false, status: 409, codigo: 'infinitepay_baixa_pendente', pago: true,
          erro: baixa.erro, checkout: registroPublico(registro) };
      }
      registro.status = 'baixado';
      registro.baixado_em = registro.baixado_em || contexto.agora();
      delete registro.pendencia;
      registrarExtratoCarteira(empresaId, registro);
      salvarEstado(empresaId, estado);
      contexto.saveDB(['configuracoes_sistema', 'site_pedidos', 'vendas', 'mov_caixa', 'caixas',
        'gestao_lancamentos_contabeis', 'estoque', 'mov_estoque', 'fidelidade']);
      return { sucesso: true, conhecido: true, pago: true, baixado: true, checkout: registroPublico(registro) };
    });
  }

  function lerConfig(empresaId) {
    try {
      const bruto = contexto.lerConfigEmpresa('infinitepay_config', empresaId);
      const c = bruto ? JSON.parse(bruto) : null;
      return { site_ativo: !!(c && c.site_ativo), site_ativado_em: (c && c.site_ativado_em) || null,
        site_ativado_por: (c && c.site_ativado_por) || null, ultimo_teste: (c && c.ultimo_teste) || null };
    } catch (_) { return { site_ativo: false, site_ativado_em: null, site_ativado_por: null, ultimo_teste: null }; }
  }
  function salvarConfig(empresaId, config) {
    contexto.salvarConfigEmpresa('infinitepay_config', JSON.stringify(config), empresaId);
    contexto.saveDB(['configuracoes_sistema']);
  }
  return { criarCheckout, verificarEBaixar, credencial, lerEstado, acharCheckout, salvarEstado,
    lerConfig, salvarConfig,
    dentroDoLimite, ipDe, erroSemCredencial };
}

function registrarInfinitePayCheckout(app, contexto) {
  const servico = criarServicoInfinitePay(contexto);

  function responder(res, resultado, statusOk) {
    if (resultado && resultado.sucesso) return res.status(statusOk || 200).json(resultado);
    return res.status((resultado && resultado.status) || 400).json(resultado || { sucesso: false, erro: 'Falha.' });
  }
  function urlsDe(req, empresaId, origem) {
    const origemUrl = origemPublica(req);
    if (!origemUrl) return null;
    const loja = typeof contexto.caminhoLojaEmpresa === 'function'
      ? contexto.caminhoLojaEmpresa(empresaId) : '/loja/' + empresaId;
    return {
      webhookUrl: origemUrl + '/api/v2/infinitepay/webhook',
      redirectUrl: origem === 'pedido_site'
        ? origemUrl + loja + '?pagamento=infinitepay'
        : origemUrl + '/dashboard.html?pagamento=infinitepay'
    };
  }
  function valorValido(centavos) {
    return Number.isInteger(centavos) && centavos >= VALOR_MIN_CENTAVOS && centavos <= VALOR_MAX_CENTAVOS;
  }

  // Estado da integracao na empresa da sessao (sem segredo).
  app.get('/api/v2/infinitepay/status', (req, res) => {
    const empresaId = contexto.empresaIdDe(req);
    const cred = servico.credencial(empresaId);
    const config = servico.lerConfig(empresaId);
    const estado = servico.lerEstado(empresaId);
    const recentes = estado.checkouts.slice(-20).reverse().map(registroPublico);
    res.json({
      sucesso: true, empresa_id: empresaId,
      configurada: cred.ok, desligada: cred.desligada === true,
      handle: cred.handle, faltando: cred.faltando,
      site_ativo: config.site_ativo, site_ativado_em: config.site_ativado_em,
      ultimo_teste: config.ultimo_teste,
      passos: {
        habilitar_checkout: cred.ok ? 'conferir_no_teste' : 'pendente',
        infinitetag: cred.handle ? 'ok' : 'pendente',
        api_key: cred.faltando.includes('api_key') ? 'pendente' : 'ok',
        testar_conexao: config.ultimo_teste && config.ultimo_teste.ok ? 'ok' : 'pendente',
        ativar_site: config.site_ativo ? 'ok' : 'pendente'
      },
      mensagem: cred.ok
        ? 'InfinitePay configurada nesta empresa (handle + chave guardados na Carteira LcA). Link único com validade; baixa só com payment_check paid:true.'
        : servico.erroSemCredencial(cred).erro,
      checkouts_recentes: recentes
    });
  });

  // Caixa/painel: gera link unico para valor informado ou pedido do site.
  app.post('/api/v2/infinitepay/checkout', async (req, res) => {
    try {
      if (!podeOperarCaixa(req)) {
        return res.status(403).json({ sucesso: false, erro: 'Somente ADM, gerente, financeiro ou caixa geram link InfinitePay.' });
      }
      const empresaId = contexto.empresaIdDe(req);
      const b = req.body || {};
      const urls = urlsDe(req, empresaId, b.pedido_site_id ? 'pedido_site' : 'caixa');
      if (!urls) return res.status(400).json({ sucesso: false, erro: 'Não consegui montar o endereço público de retorno/webhook desta loja.' });
      let dados;
      if (b.pedido_site_id) {
        const db = contexto.obterDB() || {};
        const pedido = contexto.daEmpresa(empresaId, db.site_pedidos || db.pedidos_site || [])
          .find(p => String(p.id) === String(b.pedido_site_id));
        if (!pedido) return res.status(404).json({ sucesso: false, erro: 'Pedido do site não encontrado nesta empresa.' });
        if (['CONCLUIDO', 'CANCELADO'].includes(String(pedido.status || '')) || pedido.venda_id) {
          return res.status(409).json({ sucesso: false, erro: 'Pedido já concluído/cancelado — nenhum link novo foi gerado.' });
        }
        dados = {
          empresaId, origem: 'pedido_site', pedidoSiteId: pedido.id,
          pedidoNumero: pedido.numero || pedido.codigo || null,
          orderNsu: orderNsuPedidoSite(empresaId, pedido.id),
          valorCentavos: centavosDe(pedido.total),
          descricao: 'Pedido ' + (pedido.numero || pedido.codigo || pedido.id),
          cliente: { nome: pedido.cliente_nome, email: pedido.email, telefone: pedido.telefone },
          clienteNome: pedido.cliente_nome || null, unidadeId: pedido.unidade_id || null,
          itens: pedido.itens || [], validadeHoras: b.validade_horas || 72,
          criadoPor: (req.usuario && (req.usuario.matricula || req.usuario.nome)) || null, ...urls
        };
      } else {
        const chave = txt(b.chave_idempotencia);
        if (chave.length < 8) {
          return res.status(400).json({ sucesso: false, erro: 'Informe chave_idempotencia (mín. 8 caracteres) para não duplicar o link do caixa ao repetir.' });
        }
        dados = {
          empresaId, origem: 'caixa', orderNsu: orderNsuCaixa(empresaId, chave),
          valorCentavos: centavosDe(b.valor),
          descricao: txt(b.descricao).slice(0, 120) || 'Venda no caixa',
          cliente: { nome: b.cliente_nome, email: b.cliente_email, telefone: b.cliente_telefone },
          clienteNome: txt(b.cliente_nome) || null,
          unidadeId: Number(b.unidade_id) || Number(req.usuario && req.usuario.unidade_id) || null,
          itens: Array.isArray(b.itens) ? b.itens : [], validadeHoras: b.validade_horas || 24,
          criadoPor: (req.usuario && (req.usuario.matricula || req.usuario.nome)) || null, ...urls
        };
      }
      if (!valorValido(dados.valorCentavos)) {
        return res.status(400).json({ sucesso: false, erro: 'Valor inválido para a InfinitePay: mínimo R$ 1,00.' });
      }
      return responder(res, await servico.criarCheckout(dados));
    } catch (e) {
      return res.status(500).json({ sucesso: false, erro: contexto.erroCliente(e, 'Não foi possível gerar o link InfinitePay.') });
    }
  });

  // Site publico: cliente do pedido (numero + telefone, como consultar)
  // pede o link do proprio pedido. Sem credencial da empresa: recusa
  // honesta e o pedido segue pelo fluxo normal (pagar na entrega etc.).
  app.post('/api/v2/infinitepay/checkout-site', async (req, res) => {
    try {
      const empresaId = contexto.empresaIdDe(req);
      const b = req.body || {};
      const numero = txt(b.numero).toUpperCase();
      const telefoneDigitos = txt(b.telefone).replace(/\D/g, '');
      if (!numero || telefoneDigitos.length < 10) {
        return res.status(400).json({ sucesso: false, erro: 'Informe o número do pedido e o telefone.' });
      }
      if (!servico.dentroDoLimite('checkout-site:' + servico.ipDe(req) + ':' + numero, 10, 60000)) {
        return res.status(429).json({ sucesso: false, erro: 'Muitas tentativas. Aguarde um minuto.' });
      }
      if (!servico.lerConfig(empresaId).site_ativo) {
        return res.status(409).json({ sucesso: false, codigo: 'infinitepay_site_desativado',
          erro: 'Pagamento online ainda não ativado por esta loja. Combine o pagamento com a loja — seu pedido continua registrado.' });
      }
      const db = contexto.obterDB() || {};
      const pedido = contexto.daEmpresa(empresaId, db.site_pedidos || db.pedidos_site || [])
        .find(p => txt(p.numero || p.codigo).toUpperCase() === numero);
      const naoEncontrado = { sucesso: false, erro: 'Pedido não encontrado — confira o número e o telefone.' };
      if (!pedido || txt(pedido.telefone).replace(/\D/g, '') !== telefoneDigitos) {
        return res.status(404).json(naoEncontrado);
      }
      if (['CONCLUIDO', 'CANCELADO'].includes(String(pedido.status || '')) || pedido.venda_id ||
          (pedido.infinitepay && pedido.infinitepay.status === 'pago')) {
        return res.status(409).json({ sucesso: false, erro: 'Este pedido já está pago/concluído ou cancelado — nenhum link novo foi gerado.' });
      }
      const urls = urlsDe(req, empresaId, 'pedido_site');
      if (!urls) return res.status(400).json({ sucesso: false, erro: 'Não consegui montar o endereço público de retorno desta loja.' });
      const valorCentavos = centavosDe(pedido.total);
      if (!valorValido(valorCentavos)) {
        return res.status(400).json({ sucesso: false, erro: 'Total do pedido abaixo do mínimo da InfinitePay (R$ 1,00).' });
      }
      const resultado = await servico.criarCheckout({
        empresaId, origem: 'pedido_site', pedidoSiteId: pedido.id,
        pedidoNumero: pedido.numero || pedido.codigo || null,
        orderNsu: orderNsuPedidoSite(empresaId, pedido.id), valorCentavos,
        descricao: 'Pedido ' + (pedido.numero || pedido.codigo || pedido.id),
        cliente: { nome: pedido.cliente_nome, email: pedido.email, telefone: pedido.telefone },
        clienteNome: pedido.cliente_nome || null, unidadeId: pedido.unidade_id || null,
        itens: pedido.itens || [], validadeHoras: 72, criadoPor: 'site', ...urls
      });
      return responder(res, resultado);
    } catch (e) {
      return res.status(500).json({ sucesso: false, erro: contexto.erroCliente(e, 'Não foi possível gerar o link de pagamento.') });
    }
  });

  // Webhook oficial (publico, SEM assinatura): so dispara a conferencia.
  // Aviso falso/desconhecido nao baixa nada. Responde 200 p/ nao gerar
  // reenvio infinito; a baixa depende do payment_check paid:true.
// =====================================================
// DESTAQUE SERVERLESS (sob demanda) — Leandro 2026-12-29
// Webhook InfinitePay: so processa quando o
// pagamento avisa (evento -> funcao, sob demanda).
// FaaS formal (AWS Lambda) NAO adotado: roda neste processo.
// =====================================================
  app.post('/api/v2/infinitepay/webhook', async (req, res) => {
    try {
      if (!servico.dentroDoLimite('webhook:' + servico.ipDe(req), 240, 60000)) {
        return res.status(429).json({ sucesso: false, erro: 'Muitas notificações.' });
      }
      const b = req.body || {};
      const orderNsu = sanitizarOrderNsu(b.order_nsu || b.orderNsu || (b.data && b.data.order_nsu));
      const slug = txt(b.invoice_slug || b.slug || (b.data && (b.data.invoice_slug || b.data.slug)));
      const transactionNsu = txt(b.transaction_nsu || b.transactionNsu || (b.data && b.data.transaction_nsu));
      const evento = txt(b.event || b.evento || b.type || b.status || (b.data && b.data.event)).toLowerCase();
      const empresaId = empresaDoOrderNsu(orderNsu);
      if (!orderNsu || !empresaId) {
        return res.json({ sucesso: true, recebido: true, ignorado: true, motivo: 'order_nsu desconhecido — nada foi baixado.' });
      }
      const { estado, registro } = servico.acharCheckout(empresaId, orderNsu);
      if (!registro) {
        return res.json({ sucesso: true, recebido: true, ignorado: true, motivo: 'Checkout desconhecido — nada foi baixado.' });
      }
      registro.eventos = [...(registro.eventos || []),
        { evento: 'webhook:' + (evento || 'sem_evento'), verificado: false, em: contexto.agora() }].slice(-30);
      if (slug && !registro.slug) registro.slug = slug;
      if (transactionNsu && !registro.transaction_nsu) registro.transaction_nsu = transactionNsu;
      servico.salvarEstado(empresaId, estado);
      contexto.saveDB(['configuracoes_sistema']);
      if (evento && !['paid', 'settled'].includes(evento)) {
        return res.json({ sucesso: true, recebido: true, evento,
          mensagem: 'Evento registrado sem baixa: só paid/settled conferidos no payment_check baixam.' });
      }
      const resultado = await servico.verificarEBaixar(empresaId, orderNsu, slug, transactionNsu, 'webhook');
      return res.json({ sucesso: true, recebido: true, pago: resultado.pago === true,
        baixado: resultado.baixado === true || resultado.ja_baixado === true,
        mensagem: resultado.pago ? 'Pagamento conferido no payment_check.' : 'Aviso recebido; payment_check ainda não confirma — nada foi baixado.' });
    } catch (e) {
      contexto.erroCliente(e, 'webhook infinitepay');
      return res.json({ sucesso: true, recebido: true, ignorado: true, motivo: 'Falha ao processar — nada foi baixado.' });
    }
  });

  // Retorno do cliente (redirect_url traz slug/transaction_nsu):
  // dispara a mesma conferencia; resposta minima, sem dado do pedido.
  app.post('/api/v2/infinitepay/retorno', async (req, res) => {
    try {
      const b = req.body || {};
      const orderNsu = sanitizarOrderNsu(b.order_nsu);
      const empresaId = empresaDoOrderNsu(orderNsu);
      if (!orderNsu || !empresaId) return res.status(400).json({ sucesso: false, erro: 'Retorno sem order_nsu válido.' });
      if (!servico.dentroDoLimite('retorno:' + servico.ipDe(req) + ':' + orderNsu, 20, 60000)) {
        return res.status(429).json({ sucesso: false, erro: 'Muitas tentativas. Aguarde um minuto.' });
      }
      const resultado = await servico.verificarEBaixar(empresaId, orderNsu, txt(b.slug), txt(b.transaction_nsu), 'retorno');
      return res.json({ sucesso: true, pago: resultado.pago === true,
        baixado: resultado.baixado === true || resultado.ja_baixado === true,
        mensagem: resultado.pago
          ? 'Pagamento confirmado pela InfinitePay. Obrigado!'
          : 'Pagamento ainda não confirmado pela InfinitePay. Se você já pagou, aguarde alguns instantes e consulte o pedido.' });
    } catch (e) {
      return res.status(500).json({ sucesso: false, erro: contexto.erroCliente(e, 'Não foi possível conferir o pagamento.') });
    }
  });

  // Conferencia manual pelo caixa/ADM (webhook atrasado etc.).
  app.post('/api/v2/infinitepay/verificar-pagamento', async (req, res) => {
    try {
      if (!podeOperarCaixa(req)) {
        return res.status(403).json({ sucesso: false, erro: 'Somente ADM, gerente, financeiro ou caixa conferem pagamento InfinitePay.' });
      }
      const empresaId = contexto.empresaIdDe(req);
      const b = req.body || {};
      const orderNsu = sanitizarOrderNsu(b.order_nsu);
      if (!orderNsu || empresaDoOrderNsu(orderNsu) !== Number(empresaId)) {
        return res.status(400).json({ sucesso: false, erro: 'Informe o order_nsu do checkout desta empresa.' });
      }
      return responder(res, await servico.verificarEBaixar(
        empresaId, orderNsu, txt(b.slug), txt(b.transaction_nsu), 'manual'));
    } catch (e) {
      return res.status(500).json({ sucesso: false, erro: contexto.erroCliente(e, 'Não foi possível conferir o pagamento.') });
    }
  });

  // Tela guiada passo 4: testar conexao REAL. A InfinitePay nao tem
  // sandbox — o teste cria um link real de R$ 1,00, unico e com
  // validade curta (15 min), sem precisar pagar. Se criar, handle +
  // chave + checkout integrado estao valendo na mesma conta.
  app.post('/api/v2/infinitepay/testar-conexao', async (req, res) => {
    try {
      if (!podeConfigurar(req)) {
        return res.status(403).json({ sucesso: false, erro: 'Somente ADM, gerente ou financeiro testam a conexão InfinitePay.' });
      }
      const empresaId = contexto.empresaIdDe(req);
      const urls = urlsDe(req, empresaId, 'caixa');
      if (!urls) return res.status(400).json({ sucesso: false, erro: 'Não consegui montar o endereço público de retorno/webhook desta loja.' });
      const resultado = await servico.criarCheckout({
        empresaId, origem: 'teste_conexao',
        orderNsu: 'lca-e' + Number(empresaId) + '-teste-conexao',
        valorCentavos: 100, descricao: 'Teste de conexão InfinitePay LcA-ERP',
        cliente: null, clienteNome: null, unidadeId: null, itens: [],
        validadeHoras: 0.25,
        criadoPor: (req.usuario && (req.usuario.matricula || req.usuario.nome)) || null, ...urls
      });
      const config = servico.lerConfig(empresaId);
      config.ultimo_teste = {
        ok: resultado.sucesso === true, em: contexto.agora(),
        por: (req.usuario && (req.usuario.matricula || req.usuario.nome)) || null,
        motivo: resultado.sucesso
          ? 'Link real de teste criado na InfinitePay (R$ 1,00, único, 15 min). Não precisa pagar.'
          : txt(resultado.erro).slice(0, 300)
      };
      servico.salvarConfig(empresaId, config);
      if (!resultado.sucesso) return responder(res, resultado);
      return res.json({ sucesso: true, teste: config.ultimo_teste, checkout: resultado.checkout,
        mensagem: 'Conexão real OK: a InfinitePay criou o link de teste. Não precisa pagar — ele expira em 15 minutos.' });
    } catch (e) {
      return res.status(500).json({ sucesso: false, erro: contexto.erroCliente(e, 'Não foi possível testar a conexão InfinitePay.') });
    }
  });

  // Tela guiada passo 5: ativar/desativar o checkout no pedido do site.
  // Ativar exige credencial completa; desativar sempre pode.
  app.post('/api/v2/infinitepay/ativar-site', (req, res) => {
    if (!podeConfigurar(req)) {
      return res.status(403).json({ sucesso: false, erro: 'Somente ADM, gerente ou financeiro ativam o checkout do site.' });
    }
    const empresaId = contexto.empresaIdDe(req);
    const ativo = (req.body || {}).ativo === true;
    if (ativo && !servico.credencial(empresaId).ok) {
      return responder(res, { sucesso: false, ...servico.erroSemCredencial(servico.credencial(empresaId)) });
    }
    const config = servico.lerConfig(empresaId);
    config.site_ativo = ativo;
    config.site_ativado_em = ativo ? contexto.agora() : null;
    config.site_ativado_por = ativo
      ? ((req.usuario && (req.usuario.matricula || req.usuario.nome)) || null) : null;
    servico.salvarConfig(empresaId, config);
    return res.json({ sucesso: true, site_ativo: ativo,
      mensagem: ativo
        ? 'Checkout InfinitePay ATIVO no pedido do site: o cliente já pode pagar online (Pix/cartão) ao fechar o pedido.'
        : 'Checkout do site desativado: o cliente volta a combinar o pagamento com a loja. Links já gerados continuam valendo até expirar.' });
  });
}

module.exports = {
  registrarInfinitePayCheckout, criarServicoInfinitePay,
  orderNsuPedidoSite, orderNsuCaixa, empresaDoOrderNsu, registroPublico, EVENTOS_WEBHOOK
};
