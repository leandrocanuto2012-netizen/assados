'use strict';
/*
 * Cliente da Merchant API do iFood (LcA-ERP).
 *
 * Fluxo definido por Leandro (23/12/2026), igual ao das integrações
 * fiscais: campo pronto -> cliente preenche Client ID/Secret/Merchant
 * -> botão "Testar comunicação" -> só depois de resposta real do iFood
 * o status vira "conectado". Salvar credencial nunca conecta sozinho.
 *
 * Sandbox e produção usam a mesma base oficial; o que muda é a
 * credencial (app/loja de teste do Portal do Desenvolvedor x app de
 * produção homologado com acesso ao merchant real). A base é fixa no
 * código: nenhum endereço arbitrário entra pela tela (anti-SSRF).
 * O transporte é injetável só para teste local (mock sandbox).
 */
const crypto = require('crypto');

const BASE_OFICIAL = 'https://merchant-api.ifood.com.br';

class ErroIfood extends Error {
  constructor(mensagem, status, codigo) {
    super(mensagem);
    this.status = status || 502;
    this.codigo = codigo || 'ifood_erro';
  }
}

function texto(v) { return String(v == null ? '' : v).trim(); }
function numero(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

// Assinatura do webhook: HMAC-SHA256 hex sobre os bytes crus do corpo,
// usando o client secret do app. Comparação em tempo constante.
function assinaturaWebhookValida(rawBody, assinatura, clientSecret) {
  if (!rawBody || !assinatura || !clientSecret) return false;
  const esperado = crypto.createHmac('sha256', String(clientSecret)).update(rawBody).digest('hex');
  const recebido = String(assinatura).trim().toLowerCase();
  if (recebido.length !== esperado.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(recebido, 'utf8'), Buffer.from(esperado, 'utf8')); }
  catch (e) { return false; }
}

function criarClienteIfood(opcoes) {
  const o = opcoes || {};
  const transporte = o.transporte || null; // só teste local injeta mock
  const base = transporte ? texto(o.base || BASE_OFICIAL) : BASE_OFICIAL;
  const timeoutMs = Math.max(1000, Number(o.timeoutMs) || 15000);
  let tokenCache = null; // {valor, expiraEm, chave}

  async function requisitar(metodo, caminho, cfg) {
    const c = cfg || {};
    const url = base + caminho;
    const headers = Object.assign({}, c.headers || {});
    let body;
    if (c.form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(c.form).toString();
    } else if (c.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(c.json);
    }
    if (transporte) {
      const r = await transporte({ metodo, url, caminho, headers, body });
      return normalizarResposta(r);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { method: metodo, headers, body, signal: ctrl.signal });
      const textoResposta = await r.text();
      let dados = null;
      try { dados = textoResposta ? JSON.parse(textoResposta) : null; } catch (e) { dados = null; }
      return { status: r.status, dados };
    } catch (e) {
      if (e && e.name === 'AbortError') throw new ErroIfood('O iFood não respondeu dentro do tempo limite. Tente de novo.', 504, 'ifood_timeout');
      throw new ErroIfood('Não foi possível falar com o iFood agora (rede). Tente de novo.', 502, 'ifood_rede');
    } finally { clearTimeout(timer); }
  }
  function normalizarResposta(r) {
    if (!r || typeof r !== 'object') throw new ErroIfood('Resposta inválida do iFood.', 502, 'ifood_resposta');
    let dados = r.dados !== undefined ? r.dados : r.body;
    if (typeof dados === 'string') { try { dados = dados ? JSON.parse(dados) : null; } catch (e) { dados = null; } }
    return { status: Number(r.status) || 0, dados };
  }
  function erroDaResposta(r, contexto) {
    const d = r.dados || {};
    const detalhe = texto(d.message || d.error || d.error_description || (d.details && d.details[0] && d.details[0].message));
    if (r.status === 401 || r.status === 403) {
      return new ErroIfood(`iFood recusou a credencial (${contexto}). Confira Client ID/Secret e se o app tem acesso ao merchant.`, 409, 'ifood_credencial');
    }
    if (r.status === 404) return new ErroIfood(`iFood não encontrou o recurso (${contexto}). Confira o Merchant ID.`, 409, 'ifood_nao_encontrado');
    if (r.status === 429) return new ErroIfood('iFood limitou as chamadas agora (429). Aguarde um pouco e tente de novo.', 429, 'ifood_limite');
    if (r.status >= 500) return new ErroIfood(`iFood respondeu erro ${r.status} (${contexto}). Tente de novo em instantes.`, 502, 'ifood_servidor');
    const seg = detalheSeguro(r);
    return new ErroIfood(`iFood recusou (${contexto})${seg ? ': ' + seg : detalhe ? ': ' + detalhe.slice(0, 180) : ''}.`, 409, 'ifood_recusou');
  }

  async function obterToken(credencial, forcar) {
    const clientId = texto(credencial && credencial.client_id);
    const clientSecret = texto(credencial && credencial.client_secret);
    if (!clientId || !clientSecret) throw new ErroIfood('Falta preencher Client ID e Client Secret do iFood.', 409, 'ifood_sem_credencial');
    const chave = crypto.createHash('sha256').update(clientId + '\n' + clientSecret).digest('hex');
    if (!forcar && tokenCache && tokenCache.chave === chave && tokenCache.expiraEm > Date.now() + 60000) return tokenCache.valor;
    const r = await requisitar('POST', '/authentication/v1.0/oauth/token', {
      form: { grantType: 'client_credentials', clientId, clientSecret }
    });
    if (r.status < 200 || r.status >= 300 || !r.dados || !r.dados.accessToken) throw erroDaResposta(r, 'autenticação OAuth');
    const expiraSeg = Math.max(60, Number(r.dados.expiresIn) || 3600);
    tokenCache = { valor: String(r.dados.accessToken), chave, expiraEm: Date.now() + expiraSeg * 1000 };
    return tokenCache.valor;
  }

  async function chamar(credencial, metodo, caminho, cfg) {
    let token = await obterToken(credencial, false);
    let r = await requisitar(metodo, caminho, Object.assign({}, cfg, { headers: Object.assign({}, (cfg || {}).headers, { Authorization: 'Bearer ' + token }) }));
    if (r.status === 401) { // token vencido/revogado: renova uma vez
      token = await obterToken(credencial, true);
      r = await requisitar(metodo, caminho, Object.assign({}, cfg, { headers: Object.assign({}, (cfg || {}).headers, { Authorization: 'Bearer ' + token }) }));
    }
    return r;
  }
  async function chamarOk(credencial, metodo, caminho, cfg, contexto) {
    const r = await chamar(credencial, metodo, caminho, cfg);
    if (r.status < 200 || r.status >= 300) throw erroDaResposta(r, contexto);
    return r.dados;
  }

  function mascararId(v) {
    const t = texto(v);
    if (t.length <= 8) return t ? '••••' + t.slice(-2) : '';
    return t.slice(0, 4) + '…' + t.slice(-4);
  }
  // Detalhe seguro da recusa do iFood: código/mensagem curtos, sem
  // segredo, sem token e sem merchant inteiro (só mascarado).
  function detalheSeguro(r) {
    const d = (r && r.dados) || {};
    const partes = [];
    const brutoCodigo = d.code || d.error || d.errorCode;
    const codigo = texto(brutoCodigo && typeof brutoCodigo === 'object' ? (brutoCodigo.code || brutoCodigo.error) : brutoCodigo);
    const mensagem = texto(d.message || d.error_description ||
      (brutoCodigo && typeof brutoCodigo === 'object' && brutoCodigo.message) ||
      (d.details && d.details[0] && d.details[0].message));
    if (codigo) partes.push('código ' + codigo.slice(0, 40));
    if (mensagem) partes.push(mensagem.slice(0, 140));
    if (Array.isArray(d.unauthorizedMerchants) && d.unauthorizedMerchants.length)
      partes.push('merchant sem autorização no token: ' + d.unauthorizedMerchants.map(mascararId).join(', '));
    return partes.join(' — ');
  }
  async function pollingBruto(credencial) {
    const merchantId = texto(credencial && credencial.merchant_id);
    const headers = merchantId ? { 'x-polling-merchants': merchantId } : {};
    return chamar(credencial, 'GET', '/events/v1.0/events:polling', { headers });
  }

  return {
    base,
    obterToken,
    // Teste de comunicação: autentica (token novo, para permissão
    // recém-liberada entrar) e prova acesso real ao merchant por uma
    // destas respostas do iFood, nesta ordem: merchant na lista do
    // token, status do merchant, ou polling de eventos filtrado pelo
    // merchant (header x-polling-merchants, obrigatório no app
    // centralizado). Loja de teste sandbox pode não vir na lista nem
    // abrir status sem o módulo merchant, mas o polling prova o
    // acesso aos pedidos. Se nada provar, o erro traz o diagnóstico
    // real mascarado (quantos merchants o token enxerga e o HTTP de
    // cada chamada), sem segredo nem token.
    async testarComunicacao(credencial) {
      const merchantId = texto(credencial && credencial.merchant_id);
      if (!merchantId) throw new ErroIfood('Falta preencher o Merchant ID (loja) do iFood.', 409, 'ifood_sem_merchant');
      await obterToken(credencial, true);
      const diag = [];
      let merchants = [];
      const lista = await chamar(credencial, 'GET', '/merchant/v1.0/merchants?page=1&size=100', {});
      if (lista.status >= 200 && lista.status < 300) {
        merchants = Array.isArray(lista.dados) ? lista.dados : (lista.dados && lista.dados.merchants) || [];
        diag.push('lista de merchants: ' + merchants.length + ' vinculado(s) ao token' +
          (merchants.length ? ' (' + merchants.slice(0, 5).map(m => texto(m && m.name) + ' ' + mascararId(m && m.id)).join('; ') + ')' : ''));
      } else {
        diag.push('lista de merchants: HTTP ' + lista.status + (detalheSeguro(lista) ? ' (' + detalheSeguro(lista) + ')' : ''));
      }
      let achado = merchants.find(m => texto(m && m.id) === merchantId);
      let merchantCorrigidoDe = null;
      if (!achado && merchants.length === 1 && texto(merchants[0] && merchants[0].id)) {
        // Token enxerga um unico merchant e o UUID configurado diverge
        // dele (copia do portal x id real da API): adota o id real da
        // lista, que e o unico acesso provado deste app, e relata.
        merchantCorrigidoDe = merchantId;
        achado = merchants[0];
        diag.push('Merchant UUID configurado ' + mascararId(merchantCorrigidoDe) +
          ' diverge do unico vinculado ' + mascararId(achado.id) + '; adotado o id real da lista');
      }
      const merchantEfetivo = achado ? texto(achado.id) : merchantId;
      let statusLoja = null;
      const st = await chamar(credencial, 'GET', '/merchant/v1.0/merchants/' + encodeURIComponent(merchantEfetivo) + '/status', {});
      if (st.status >= 200 && st.status < 300) {
        statusLoja = st.dados && (st.dados.state || st.dados.status) ? texto(st.dados.state || st.dados.status) : 'OK';
      } else {
        diag.push('status do merchant: HTTP ' + st.status + (detalheSeguro(st) ? ' (' + detalheSeguro(st) + ')' : ''));
      }
      if (achado || statusLoja) {
        return { merchant_id: merchantEfetivo, merchant_corrigido_de: merchantCorrigidoDe,
          merchant_nome: achado ? texto(achado.name) : '', status_loja: statusLoja,
          merchants_vinculados: merchants.length, prova: achado ? 'lista_merchants' : 'status_merchant', diagnostico: diag.join(' · ') };
      }
      const poll = await pollingBruto(Object.assign({}, credencial, { merchant_id: merchantEfetivo }));
      if (poll.status === 200 || poll.status === 204) {
        return { merchant_id: merchantEfetivo, merchant_corrigido_de: merchantCorrigidoDe, merchant_nome: '', status_loja: null,
          merchants_vinculados: merchants.length, prova: 'polling_eventos',
          diagnostico: diag.join(' · ') + ' · polling de eventos do merchant: HTTP ' + poll.status };
      }
      diag.push('polling de eventos do merchant: HTTP ' + poll.status + (detalheSeguro(poll) ? ' (' + detalheSeguro(poll) + ')' : ''));
      throw new ErroIfood('Autenticou no iFood, mas o app não provou acesso ao merchant ' + mascararId(merchantId) +
        '. Diagnóstico: ' + diag.join(' · ') +
        '. Confira no Portal do Desenvolvedor, em Meus aplicativos > app > Permissões, se a loja está vinculada/ativa e se os módulos merchant e order estão liberados; permissão nova leva até 10 minutos para propagar. No sandbox, use Client ID/Secret do app de teste e o Merchant UUID da loja de teste.',
        409, 'ifood_merchant_sem_vinculo');
    },
    async pollingEventos(credencial, limite) {
      const r = await pollingBruto(credencial);
      if (r.status === 204) return [];
      if (r.status < 200 || r.status >= 300) throw erroDaResposta(r, 'polling de eventos');
      if (Array.isArray(r.dados)) return r.dados;
      return (r.dados && Array.isArray(r.dados.events)) ? r.dados.events : [];
    },
    async acknowledgment(credencial, eventIds) {
      const ids = (eventIds || []).map(texto).filter(Boolean);
      if (!ids.length) return { confirmados: 0 };
      await chamarOk(credencial, 'POST', '/events/v1.0/events/acknowledgment',
        { json: ids.map(id => ({ id })) }, 'acknowledgment de eventos');
      return { confirmados: ids.length };
    },
    async consultarPedido(credencial, orderId) {
      return chamarOk(credencial, 'GET', '/order/v1.0/orders/' + encodeURIComponent(texto(orderId)), {}, 'consultar pedido');
    },
    async acaoPedido(credencial, orderId, acao, corpo) {
      const rotas = {
        confirmar: '/confirm', preparar: '/startPreparation', pronto: '/readyToPickup',
        despachar: '/dispatch', cancelar: '/requestCancellation',
        concluir_codigo: '/verifyDeliveryCode', validar_codigo_entregador: '/validatePickupCode'
      };
      const sufixo = rotas[acao];
      if (!sufixo) throw new ErroIfood('Ação de pedido iFood desconhecida.', 400, 'ifood_acao');
      const cfg = corpo !== undefined ? { json: corpo } : {};
      const r = await chamar(credencial, 'POST', '/order/v1.0/orders/' + encodeURIComponent(texto(orderId)) + sufixo, cfg);
      if (r.status < 200 || r.status >= 300) throw erroDaResposta(r, 'ação ' + acao + ' no pedido');
      return { aceito: true, status_http: r.status, dados: r.dados };
    },
    async motivosCancelamento(credencial, orderId) {
      const dados = await chamarOk(credencial, 'GET', '/order/v1.0/orders/' + encodeURIComponent(texto(orderId)) + '/cancellationReasons', {}, 'motivos de cancelamento');
      return Array.isArray(dados) ? dados : [];
    }
  };
}

// ---------------------------------------------------------------------------
// Normalização evento/pedido -> pedido interno (site_pedidos, origem ifood)
// ---------------------------------------------------------------------------
const EVENTO_PARA_STATUS_IFOOD = {
  PLC: 'PLACED', PLACED: 'PLACED', CFM: 'CONFIRMED', CONFIRMED: 'CONFIRMED',
  PREPARATION_STARTED: 'PREPARATION_STARTED', RTP: 'READY_TO_PICKUP', READY_TO_PICKUP: 'READY_TO_PICKUP',
  DSP: 'DISPATCHED', DISPATCHED: 'DISPATCHED', CON: 'CONCLUDED', CONCLUDED: 'CONCLUDED',
  CAN: 'CANCELLED', CANCELLED: 'CANCELLED', CAR: 'CANCELLATION_REQUESTED',
  CANCELLATION_REQUESTED: 'CANCELLATION_REQUESTED',
  CARF: 'CANCELLATION_REQUEST_FAILED', CANCELLATION_REQUEST_FAILED: 'CANCELLATION_REQUEST_FAILED'
};
function statusIfoodDoEvento(evento) {
  const bruto = texto(evento && (evento.fullCode || evento.code)).toUpperCase();
  return EVENTO_PARA_STATUS_IFOOD[bruto] || bruto || null;
}
// Status interno compatível com a tela Pedidos/iFood, sem fingir fluxo
// de caixa do site: pedido iFood já nasce pago/gerido pela plataforma.
function statusInternoDoIfood(statusIfood, tipoEntrega) {
  switch (texto(statusIfood).toUpperCase()) {
    case 'PLACED': return 'SOLICITADO';
    case 'CONFIRMED': case 'PREPARATION_STARTED': return 'AGUARDANDO_PDV';
    case 'READY_TO_PICKUP': return 'AGUARDANDO_ENTREGA';
    case 'DISPATCHED': return 'EM_ENTREGA';
    case 'CONCLUDED': return tipoEntrega === 'retirada' ? 'RETIRADO' : 'ENTREGUE';
    case 'CANCELLED': return 'CANCELADO';
    default: return null; // evento desconhecido não mexe no status interno
  }
}
const ORDEM_STATUS_INTERNO = { SOLICITADO: 1, AGUARDANDO_PDV: 2, AGUARDANDO_ENTREGA: 3, EM_ENTREGA: 4, ENTREGUE: 5, RETIRADO: 5, CONCLUIDO: 6, CANCELADO: 99 };

function itensDoPedidoIfood(pedido) {
  const itens = Array.isArray(pedido && pedido.items) ? pedido.items : [];
  return itens.map(i => {
    const qtd = Math.max(1, numero(i.quantity) || 1);
    const preco = numero(i.unitPrice != null ? i.unitPrice : i.price);
    const totalItem = i.totalPrice != null ? numero(i.totalPrice) : preco * qtd;
    const opcoes = (Array.isArray(i.options) ? i.options : []).map(o => texto(o.name)).filter(Boolean);
    return {
      produto_id: null, nome: texto(i.name) || 'Item iFood', sku: texto(i.externalCode || i.id),
      qtd, quantidade: qtd, preco, preco_unitario: preco, total: totalItem,
      observacao: [texto(i.observations), opcoes.join(', ')].filter(Boolean).join(' | ')
    };
  });
}

function normalizarPedidoIfood(pedido, evento) {
  const p = pedido || {};
  const entrega = p.delivery || {};
  const retirada = p.takeout || p.pickup || {};
  const tipoBruto = texto(p.orderType || p.type).toUpperCase();
  const tipoEntrega = (tipoBruto === 'TAKEOUT' || tipoBruto === 'PICKUP' || retirada.mode) ? 'retirada' : 'entrega';
  const cliente = p.customer || {};
  const endereco = entrega.deliveryAddress || p.deliveryAddress || {};
  const pagamentos = p.payments && Array.isArray(p.payments.methods) ? p.payments.methods : [];
  const total = p.total && typeof p.total === 'object'
    ? numero(p.total.orderAmount != null ? p.total.orderAmount : p.total.subTotal)
    : numero(p.total);
  const statusIfood = texto(p.status).toUpperCase() || statusIfoodDoEvento(evento) || 'PLACED';
  return {
    ifood_order_id: texto(p.id || (evento && evento.orderId)),
    ifood_display_id: texto(p.displayId || p.display_id),
    ifood_merchant_id: texto((p.merchant && p.merchant.id) || p.merchantId || (evento && (evento.merchantId || (evento.metadata && evento.metadata.merchantId)))),
    ifood_status: statusIfood,
    status_interno: statusInternoDoIfood(statusIfood, tipoEntrega),
    cliente_nome: texto(cliente.name) || 'Cliente iFood',
    telefone: texto(cliente.phone && (cliente.phone.number || cliente.phone) || cliente.phoneNumber),
    email: texto(cliente.email),
    tipo_entrega: tipoEntrega,
    endereco: [endereco.streetName, endereco.streetNumber, endereco.neighborhood, endereco.city, endereco.state, endereco.postalCode]
      .map(texto).filter(Boolean).join(', '),
    observacao: texto(p.extraInfo || p.observations),
    itens: itensDoPedidoIfood(p),
    total,
    pagamento_ifood: pagamentos.map(m => texto(m.method || m.type || m.name)).filter(Boolean).join(', '),
    // Valores como o iFood informou: taxa/comissao NAO vem nesta
    // consulta e nunca e estimada aqui (confere no repasse).
    valores_ifood: (p.total && typeof p.total === 'object') ? {
      subtotal: numero(p.total.subTotal), entrega: numero(p.total.deliveryFee),
      beneficios: numero(p.total.benefits), taxas_adicionais: numero(p.total.additionalFees),
      total: total, taxa_comissao: null
    } : { subtotal: total, entrega: 0, beneficios: 0, taxas_adicionais: 0, total, taxa_comissao: null },
    criado_em_ifood: texto(p.createdAt || (evento && evento.createdAt)) || null
  };
}


// ---------------------------------------------------------------------------
// Identidade/deduplicacao do pedido iFood (23/12/2026, pedido 1843).
// As colunas ifood_* NAO existem em site_pedidos no banco vivo: o motor
// de persistencia descarta coluna desconhecida ao gravar, entao apos um
// deploy/restart o registro relido perdia ifood_order_id e o evento
// CANCELLED criava um SEGUNDO pedido (venda dobrada). A identidade passa
// a morar tambem em historico (jsonb que persiste), numa entrada
// IFOOD_META atualizada no lugar; os campos ifood_* seguem em memoria e
// voltam a persistir se a sql/40 criar as colunas.
// ---------------------------------------------------------------------------
function metaIfoodDe(pedido) {
  const hist = Array.isArray(pedido && pedido.historico) ? pedido.historico : [];
  return hist.find(h => h && h.passo === 'IFOOD_META') || null;
}
function hidratarPedidoIfood(pedido) {
  if (!pedido || pedido.origem !== 'ifood') return pedido;
  const meta = metaIfoodDe(pedido);
  if (meta) {
    if (!pedido.ifood_order_id && meta.ifood_order_id) pedido.ifood_order_id = meta.ifood_order_id;
    if (!pedido.ifood_display_id && meta.ifood_display_id) pedido.ifood_display_id = meta.ifood_display_id;
    if (!pedido.ifood_merchant_id && meta.ifood_merchant_id) pedido.ifood_merchant_id = meta.ifood_merchant_id;
    if (!pedido.ifood_status && meta.ifood_status) pedido.ifood_status = meta.ifood_status;
    if (!Array.isArray(pedido.ifood_eventos) && Array.isArray(meta.ifood_eventos)) pedido.ifood_eventos = meta.ifood_eventos;
    if (!pedido.pagamento_ifood && meta.pagamento_ifood) pedido.pagamento_ifood = meta.pagamento_ifood;
    if (!pedido.venda_id && meta.venda_id) pedido.venda_id = meta.venda_id;
    if (!pedido.conta_receber_id && meta.conta_receber_id) pedido.conta_receber_id = meta.conta_receber_id;
    if (pedido.estoque_baixado == null && meta.estoque_baixado != null) pedido.estoque_baixado = meta.estoque_baixado;
    if (!pedido.estoque_aviso && meta.estoque_aviso) pedido.estoque_aviso = meta.estoque_aviso;
    if (!pedido.cadeia_ifood && meta.cadeia_ifood) pedido.cadeia_ifood = meta.cadeia_ifood;
    if (!pedido.valores_ifood && meta.valores_ifood) pedido.valores_ifood = meta.valores_ifood;
  }
  if (!pedido.ifood_display_id && pedido.codigo) pedido.ifood_display_id = texto(pedido.codigo);
  // Registro relido sem meta/campos: status iFood deriva do interno
  // (CANCELADO interno so nasce de CANCELLED real do iFood).
  if (!pedido.ifood_status) {
    const derivado = { SOLICITADO: 'PLACED', AGUARDANDO_PDV: 'CONFIRMED', AGUARDANDO_ENTREGA: 'READY_TO_PICKUP',
      EM_ENTREGA: 'DISPATCHED', ENTREGUE: 'CONCLUDED', RETIRADO: 'CONCLUDED', CANCELADO: 'CANCELLED' }[texto(pedido.status).toUpperCase()];
    if (derivado) pedido.ifood_status = derivado;
  }
  return pedido;
}
function gravarMetaIfood(pedido, emIso) {
  pedido.historico = Array.isArray(pedido.historico) ? pedido.historico : [];
  let meta = metaIfoodDe(pedido);
  if (!meta) { meta = { passo: 'IFOOD_META' }; pedido.historico.push(meta); }
  meta.ifood_order_id = texto(pedido.ifood_order_id);
  meta.ifood_display_id = texto(pedido.ifood_display_id);
  meta.ifood_merchant_id = texto(pedido.ifood_merchant_id);
  meta.ifood_status = texto(pedido.ifood_status);
  meta.pagamento_ifood = texto(pedido.pagamento_ifood);
  meta.venda_id = pedido.venda_id || null;
  meta.conta_receber_id = pedido.conta_receber_id || null;
  meta.estoque_baixado = !!pedido.estoque_baixado;
  meta.estoque_aviso = texto(pedido.estoque_aviso);
  meta.cadeia_ifood = texto(pedido.cadeia_ifood);
  meta.valores_ifood = pedido.valores_ifood || null;
  meta.ifood_eventos = (Array.isArray(pedido.ifood_eventos) ? pedido.ifood_eventos : []).slice(-50);
  meta.em = emIso || meta.em || null;
  return meta;
}
function pedidoIfoodConsolidado(pedido) {
  const hist = Array.isArray(pedido && pedido.historico) ? pedido.historico : [];
  return hist.some(h => h && h.passo === 'DUPLICADO_IFOOD_CONSOLIDADO');
}
// Mesmo pedido? Chave forte: ifood_order_id (campo ou meta). Legado sem
// id gravado (pre-correcao, relido do banco): displayId + instante de
// criacao no iFood + total iguais — displayId sozinho repete entre dias.
function mesmoPedidoIfood(pedido, normalizado) {
  if (!pedido || pedido.origem !== 'ifood' || !normalizado) return false;
  hidratarPedidoIfood(pedido);
  const idNovo = texto(normalizado.ifood_order_id);
  if (idNovo && texto(pedido.ifood_order_id) === idNovo) return true;
  if (pedido.ifood_order_id) return false; // id conhecido e diferente: outro pedido
  const display = texto(normalizado.ifood_display_id);
  if (!display || texto(pedido.ifood_display_id || pedido.codigo) !== display) return false;
  const criadoNovo = texto(normalizado.criado_em_ifood);
  const criadoVelho = texto(pedido.data);
  const mesmoInstante = criadoNovo && criadoVelho &&
    Math.abs(Date.parse(criadoNovo) - Date.parse(criadoVelho)) < 1000;
  const mesmoTotal = Math.abs(numero(pedido.total) - numero(normalizado.total)) < 0.005;
  return !!(mesmoInstante && mesmoTotal);
}
function chaveGrupoIfood(pedido) {
  hidratarPedidoIfood(pedido);
  if (pedido.ifood_order_id) return 'id:' + texto(pedido.ifood_order_id);
  const display = texto(pedido.ifood_display_id || pedido.codigo);
  if (display && pedido.data) return 'legado:' + display + '|' + texto(pedido.data).slice(0, 19) + '|' + numero(pedido.total).toFixed(2);
  return null;
}
const STATUS_IFOOD_FINAL = ['CANCELLED', 'CONCLUDED'];
function ordemStatusIfood(status) {
  const mapa = { PLACED: 1, CONFIRMED: 2, PREPARATION_STARTED: 3, READY_TO_PICKUP: 4, DISPATCHED: 5, CONCLUDED: 6, CANCELLED: 99 };
  return mapa[texto(status).toUpperCase()] || 0;
}
// Status novo pode substituir o atual? Nunca regride; final prevalece
// sobre nao-final; entre finais, o primeiro final fica (contradicao nao
// reescreve historia).
function statusIfoodAvanca(atual, novo) {
  const a = texto(atual).toUpperCase(), n = texto(novo).toUpperCase();
  if (!n || n === a) return false;
  if (STATUS_IFOOD_FINAL.includes(a)) return false;
  if (STATUS_IFOOD_FINAL.includes(n)) return true;
  return ordemStatusIfood(n) >= ordemStatusIfood(a);
}
// Consolida duplicados ja gravados de UMA empresa: mantem o registro
// mais antigo como principal (recebe status final/eventos dos outros),
// marca os demais DUPLICADO_IFOOD_CONSOLIDADO no historico (persiste,
// nada e apagado) para sairem de lista/contagem/venda.
function consolidarDuplicadosIfood(lista, empresaId, emIso) {
  // Agrupa por identidade: mesmo id, ou legado sem id casando com o
  // registro que tem id (display+instante+total) — chave simples nao
  // junta os dois lados do duplicado 1843.
  const candidatos = (lista || []).filter(p => p && p.origem === 'ifood' && Number(p.empresa_id || 0) === Number(empresaId));
  const grupos = [];
  for (const p of candidatos) {
    hidratarPedidoIfood(p);
    const norm = { ifood_order_id: p.ifood_order_id || '', ifood_display_id: p.ifood_display_id || p.codigo || '',
      total: p.total, criado_em_ifood: p.data };
    let grupo = grupos.find(g => g.some(q => mesmoPedidoIfood(q, norm) ||
      mesmoPedidoIfood(p, { ifood_order_id: q.ifood_order_id || '', ifood_display_id: q.ifood_display_id || q.codigo || '', total: q.total, criado_em_ifood: q.data })));
    if (!grupo) { grupo = []; grupos.push(grupo); }
    grupo.push(p);
  }
  let consolidados = 0;
  for (const grupo of grupos) {
    if (grupo.length < 2) continue;
    grupo.sort((x, y) => String(x.criado_em || x.created_at || x.data || '').localeCompare(String(y.criado_em || y.created_at || y.data || '')));
    const principal = grupo[0];
    hidratarPedidoIfood(principal);
    for (const dup of grupo.slice(1)) {
      hidratarPedidoIfood(dup);
      if (!principal.ifood_order_id && dup.ifood_order_id) principal.ifood_order_id = dup.ifood_order_id;
      if (!principal.ifood_merchant_id && dup.ifood_merchant_id) principal.ifood_merchant_id = dup.ifood_merchant_id;
      if (statusIfoodAvanca(principal.ifood_status, dup.ifood_status)) {
        principal.ifood_status = dup.ifood_status;
        const interno = statusInternoDoIfood(dup.ifood_status, principal.tipo_entrega);
        if (interno) principal.status = interno;
      }
      const eventos = new Map((principal.ifood_eventos || []).map(e => [String(e.id), e]));
      for (const e of dup.ifood_eventos || []) if (!eventos.has(String(e.id))) eventos.set(String(e.id), e);
      principal.ifood_eventos = [...eventos.values()].slice(-50);
      if (!pedidoIfoodConsolidado(dup)) {
        dup.historico = Array.isArray(dup.historico) ? dup.historico : [];
        dup.historico.push({ passo: 'DUPLICADO_IFOOD_CONSOLIDADO', em: emIso || null, consolidado_em_id: String(principal.id) });
        consolidados++;
      }
    }
    gravarMetaIfood(principal, emIso);
  }
  return consolidados;
}
// Acao x status real: confirmar so PLACED, preparar so CONFIRMED etc.
// Final/errado = recusa honesta com motivo, sem chamar a acao no iFood.
const ACAO_EXIGE_STATUS = {
  confirmar: ['PLACED'], preparar: ['CONFIRMED'], pronto: ['PREPARATION_STARTED'],
  despachar: ['READY_TO_PICKUP'], cancelar: ['PLACED', 'CONFIRMED', 'PREPARATION_STARTED'],
  concluir: ['READY_TO_PICKUP', 'DISPATCHED'], concluir_codigo: ['READY_TO_PICKUP', 'DISPATCHED']
};
function decidirAcaoIfood(statusAtual, acao) {
  const st = texto(statusAtual).toUpperCase() || 'PLACED';
  const exige = ACAO_EXIGE_STATUS[texto(acao).toLowerCase()];
  if (!exige) return { ok: true };
  if (exige.includes(st)) return { ok: true };
  const rotulo = { CANCELLED: 'cancelado', CONCLUDED: 'concluído', PLACED: 'aguardando confirmação', CONFIRMED: 'já confirmado', PREPARATION_STARTED: 'em preparo', READY_TO_PICKUP: 'pronto', DISPATCHED: 'despachado' }[st] || st;
  return { ok: false, status_atual: st,
    erro: 'Pedido iFood está ' + rotulo + ' (' + st + ') no iFood — esta ação não cabe mais. Status atualizado na tela; nada foi enviado.' };
}

module.exports = {
  BASE_OFICIAL, ErroIfood, criarClienteIfood, assinaturaWebhookValida,
  statusIfoodDoEvento, statusInternoDoIfood, ORDEM_STATUS_INTERNO, normalizarPedidoIfood,
  metaIfoodDe, hidratarPedidoIfood, gravarMetaIfood, pedidoIfoodConsolidado,
  mesmoPedidoIfood, consolidarDuplicadosIfood, statusIfoodAvanca, decidirAcaoIfood
};
