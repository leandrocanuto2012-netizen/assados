'use strict';
/* Integracoes externas prontas p/ teste -> cliente (Leandro 23/12/2026):
   campo pronto, cliente insere ID/credencial, Testar comunicacao e so
   apos resposta real a integracao fica efetiva. Sem credencial/teste,
   estado pendente honesto; nenhum selo verde falso.
   Clientes reais: Uber Direct, iFood, 99Food, WhatsApp Meta Cloud,
   Google Maps, Asaas, Cora (mTLS) e Correios CWS. Transporte injetavel
   p/ mock nos testes; producao usa fetch/https do Node. */
const https = require('node:https');
const crypto = require('node:crypto');

const SEGMENTOS_ALIMENTACAO = ['acougue', 'mercearia', 'padaria', 'restaurante', 'pizzaria', 'sorveteria'];
const MATRIZ_SEGMENTO = {
  ifood: SEGMENTOS_ALIMENTACAO,
  noventa_nove: SEGMENTOS_ALIMENTACAO,
  uber: '*', // transporte/funcionario/entrega: todos os segmentos
  whatsapp_meta: '*', google_maps: '*', correios: '*',
  asaas: '*', cora: '*', infinitepay: '*', sefaz: '*', ciot: '*', transportadoras: '*', email_smtp: '*'
};
function integracaoCabeNoSegmento(integracao, segmento) {
  const regra = MATRIZ_SEGMENTO[String(integracao || '')];
  if (!regra || regra === '*') return true;
  return regra.includes(String(segmento || ''));
}
function estadoIntegracao({ preenchido, teste } = {}) {
  if (!preenchido) return { estado: 'aguardando_preenchimento', efetiva: false, rotulo: 'Aguardando preenchimento pelo cliente' };
  if (!teste) return { estado: 'aguardando_teste', efetiva: false, rotulo: 'Preenchido — testar comunicação' };
  if (teste.ok) return { estado: 'efetiva', efetiva: true, rotulo: teste.ambiente === 'teste' ? 'Comunicação de teste OK' : 'Integração efetiva', testado_em: teste.em || null };
  return { estado: 'teste_falhou', efetiva: false, rotulo: 'Teste de comunicação falhou', testado_em: teste.em || null, motivo: teste.motivo || null };
}
async function chamarHttp(transporte, { metodo = 'GET', url, headers = {}, corpo, timeoutMs = 10000 }) {
  if (transporte) return transporte({ metodo, url, headers, corpo });
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { method: metodo, headers, body: corpo, signal: ctrl.signal });
    const texto = await r.text();
    let dados = null; try { dados = texto ? JSON.parse(texto) : null; } catch (_) { dados = texto; }
    return { status: r.status, ok: r.ok, dados, corpo: texto };
  } finally { clearTimeout(t); }
}
function erroHttp(nome, r) {
  const detalhe = r && r.dados && (r.dados.message || r.dados.error || r.dados.mensagem);
  return { ok: false, http_status: r ? r.status : null, motivo: nome + ' recusou (HTTP ' + (r ? r.status : '?') + ')' + (detalhe ? ': ' + String(detalhe).slice(0, 160) : '. Confira credencial e ambiente.') };
}
const form = (obj) => new URLSearchParams(obj).toString();

/* ---------- Uber Direct (sandbox = credenciais Test mode) ---------- */
function criarClienteUber(cfg = {}, transporte) {
  const pronto = () => !!(cfg.customer_id && cfg.client_id && cfg.client_secret);
  async function token() {
    const r = await chamarHttp(transporte, { metodo: 'POST', url: 'https://auth.uber.com/oauth/v2/token',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      corpo: form({ client_id: cfg.client_id, client_secret: cfg.client_secret, grant_type: 'client_credentials', scope: 'eats.deliveries' }) });
    if (!(r.ok || r.status === 200) || !r.dados || !r.dados.access_token) throw Object.assign(new Error('Uber recusou a credencial'), { resposta: r });
    return r.dados.access_token;
  }
  async function api(metodo, caminho, corpo, extra = {}) {
    const tk = await token();
    return chamarHttp(transporte, { metodo, url: 'https://api.uber.com/v1/customers/' + encodeURIComponent(cfg.customer_id) + caminho,
      headers: { Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json', ...extra },
      corpo: corpo === undefined ? undefined : JSON.stringify(corpo) });
  }
  return {
    pronto,
    async testar() {
      if (!pronto()) return { ok: false, pendente: true, motivo: 'Uber aguardando Customer ID, Client ID e Client Secret do cliente (conta Test mode p/ sandbox).' };
      try { await token(); return { ok: true, ambiente: cfg.ambiente === 'producao' ? 'producao' : 'teste', motivo: 'Uber aceitou a credencial (' + (cfg.ambiente === 'producao' ? 'produção' : 'teste/sandbox') + '). Cotação/entrega liberadas.' }; }
      catch (e) { return erroHttp('Uber', e.resposta); }
    },
    cotar: (dados) => api('POST', '/delivery_quotes', dados),
    criarEntrega: (dados, chaveIdempotencia) => api('POST', '/deliveries', dados, chaveIdempotencia ? { 'Idempotency-Key': String(chaveIdempotencia) } : {}),
    consultarEntrega: (id) => api('GET', '/deliveries/' + encodeURIComponent(id)),
    cancelarEntrega: (id) => api('POST', '/deliveries/' + encodeURIComponent(id) + '/cancel', {}),
    atualizarEntrega: (id, dados) => api('POST', '/deliveries/' + encodeURIComponent(id), dados)
  };
}

/* ---------- iFood (sandbox = loja/app de teste do portal) ---------- */
function criarClienteIfood(cfg = {}, transporte) {
  const base = 'https://merchant-api.ifood.com.br';
  const pronto = () => !!(cfg.client_id && cfg.client_secret && cfg.merchant_id);
  async function token() {
    const r = await chamarHttp(transporte, { metodo: 'POST', url: base + '/authentication/v1.0/oauth/token',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      corpo: form({ grantType: 'client_credentials', clientId: cfg.client_id, clientSecret: cfg.client_secret }) });
    if (!(r.ok || r.status === 200) || !r.dados || !r.dados.accessToken) throw Object.assign(new Error('iFood recusou a credencial'), { resposta: r });
    return r.dados.accessToken;
  }
  async function api(metodo, caminho, corpo) {
    const tk = await token();
    return chamarHttp(transporte, { metodo, url: base + caminho,
      headers: { Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json' },
      corpo: corpo === undefined ? undefined : JSON.stringify(corpo) });
  }
  return {
    pronto,
    async testar() {
      if (!pronto()) return { ok: false, pendente: true, motivo: 'iFood aguardando Client ID, Client Secret e Merchant ID (loja/app de teste p/ sandbox).' };
      try {
        const r = await api('GET', '/merchant/v1.0/merchants/' + encodeURIComponent(cfg.merchant_id));
        if (r.ok || r.status === 200) return { ok: true, ambiente: cfg.ambiente === 'producao' ? 'producao' : 'teste', motivo: 'iFood aceitou a credencial e achou a loja (' + (cfg.ambiente === 'producao' ? 'produção' : 'teste/sandbox') + ').' };
        return erroHttp('iFood', r);
      } catch (e) { return erroHttp('iFood', e.resposta); }
    },
    eventos: () => api('GET', '/order/v1.0/events:polling'),
    confirmarEventos: (ids) => api('POST', '/order/v1.0/events/acknowledgment', (ids || []).map(id => ({ id }))),
    consultarPedido: (id) => api('GET', '/order/v1.0/orders/' + encodeURIComponent(id)),
    confirmarPedido: (id) => api('POST', '/order/v1.0/orders/' + encodeURIComponent(id) + '/confirm', {}),
    iniciarPreparo: (id) => api('POST', '/order/v1.0/orders/' + encodeURIComponent(id) + '/startPreparation', {}),
    despacharPedido: (id) => api('POST', '/order/v1.0/orders/' + encodeURIComponent(id) + '/dispatch', {}),
    solicitarCancelamento: (id, motivo, codigo) => api('POST', '/order/v1.0/orders/' + encodeURIComponent(id) + '/requestCancellation', { reason: motivo || 'Cancelado pela loja', cancellationCode: codigo || '501' })
  };
}

/* ---------- 99Food Open Platform (parceiro aprovado; sandbox no portal) ---------- */
function criarCliente99Food(cfg = {}, transporte) {
  const base = String(cfg.endpoint_base || 'https://openapi.99food.com').replace(/\/$/, '');
  const pronto = () => !!(cfg.app_id && cfg.app_secret && cfg.loja_id);
  async function tokenLoja() {
    const q = new URLSearchParams({ app_id: cfg.app_id, app_secret: cfg.app_secret, app_shop_id: cfg.loja_id });
    const r = await chamarHttp(transporte, { metodo: 'GET', url: base + '/v1/auth/authtoken/get?' + q.toString(), headers: {} });
    const tk = r && r.dados && r.dados.data && (r.dados.data.auth_token || r.dados.data.token);
    if (!(r.ok || r.status === 200) || !tk) throw Object.assign(new Error('99Food recusou a credencial'), { resposta: r });
    return tk;
  }
  return {
    pronto,
    async testar() {
      if (!pronto()) return { ok: false, pendente: true, motivo: '99Food aguardando App ID, App Secret e App Shop ID de parceiro aprovado (sandbox no portal).' };
      try { await tokenLoja(); return { ok: true, ambiente: cfg.ambiente === 'producao' ? 'producao' : 'teste', motivo: '99Food aceitou a credencial da loja.' }; }
      catch (e) { return erroHttp('99Food', e.resposta); }
    },
    tokenLoja,
    assinarWebhook: (corpoBruto) => crypto.createHash('md5').update(String(corpoBruto || '') + String(cfg.app_secret || '')).digest('hex')
  };
}

/* ---------- WhatsApp Meta Cloud (numero de teste do app) ---------- */
function criarClienteWhatsappMeta(cfg = {}, transporte) {
  const versao = String(cfg.versao_graph || 'v21.0');
  const pronto = () => !!(cfg.phone_number_id && cfg.access_token);
  async function enviar(payload) {
    return chamarHttp(transporte, { metodo: 'POST', url: 'https://graph.facebook.com/' + versao + '/' + encodeURIComponent(cfg.phone_number_id) + '/messages',
      headers: { Authorization: 'Bearer ' + cfg.access_token, 'Content-Type': 'application/json' }, corpo: JSON.stringify(payload) });
  }
  return {
    pronto,
    async testar(destinatarioTeste) {
      if (!pronto()) return { ok: false, pendente: true, motivo: 'WhatsApp Meta aguardando Phone Number ID e token (número de teste do app p/ sandbox).' };
      const r = await chamarHttp(transporte, { metodo: 'GET', url: 'https://graph.facebook.com/' + versao + '/' + encodeURIComponent(cfg.phone_number_id),
        headers: { Authorization: 'Bearer ' + cfg.access_token } });
      if (!(r.ok || r.status === 200)) return erroHttp('WhatsApp Meta', r);
      if (!destinatarioTeste) return { ok: true, ambiente: cfg.ambiente === 'producao' ? 'producao' : 'teste', motivo: 'Meta aceitou token e número. Para prova de envio, informe um destinatário da lista de teste.' };
      const envio = await enviar({ messaging_product: 'whatsapp', to: String(destinatarioTeste).replace(/\D/g, ''), type: 'template', template: { name: cfg.template_teste || 'hello_world', language: { code: cfg.template_idioma || 'en_US' } } });
      return (envio.ok || envio.status === 200)
        ? { ok: true, ambiente: cfg.ambiente === 'producao' ? 'producao' : 'teste', motivo: 'Template de teste aceito pela Meta.' }
        : erroHttp('WhatsApp Meta', envio);
    },
    enviarTexto: (para, texto) => enviar({ messaging_product: 'whatsapp', to: String(para).replace(/\D/g, ''), type: 'text', text: { body: String(texto || '').slice(0, 4000) } }),
    enviarTemplate: (para, nome, idioma) => enviar({ messaging_product: 'whatsapp', to: String(para).replace(/\D/g, ''), type: 'template', template: { name: nome, language: { code: idioma || 'pt_BR' } } })
  };
}

/* ---------- Google Maps (chave do cliente; sem sandbox, cota de teste) ---------- */
function criarClienteGoogleMaps(cfg = {}, transporte) {
  const pronto = () => !!cfg.api_key;
  return {
    pronto,
    async testar(endereco) {
      if (!pronto()) return { ok: false, pendente: true, motivo: 'Google Maps aguardando chave de API do cliente.' };
      const q = new URLSearchParams({ address: endereco || 'Curitiba, PR, Brasil', key: cfg.api_key });
      const r = await chamarHttp(transporte, { metodo: 'GET', url: 'https://maps.googleapis.com/maps/api/geocode/json?' + q.toString(), headers: {} });
      if ((r.ok || r.status === 200) && r.dados && r.dados.status === 'OK') return { ok: true, ambiente: 'producao', motivo: 'Google Maps aceitou a chave e geocodificou o endereço de teste.' };
      return { ok: false, http_status: r.status, motivo: 'Google Maps recusou: ' + String((r.dados && (r.dados.status || r.dados.error_message)) || r.status).slice(0, 160) };
    },
    async geocodificar(endereco) {
      const q = new URLSearchParams({ address: String(endereco || ''), key: cfg.api_key });
      return chamarHttp(transporte, { metodo: 'GET', url: 'https://maps.googleapis.com/maps/api/geocode/json?' + q.toString(), headers: {} });
    }
  };
}

/* ---------- Asaas (sandbox oficial) ---------- */
function baseAsaas(chave, ambiente) {
  const teste = ambiente === 'teste' || String(chave || '').includes('hmlg');
  return teste ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
}
async function testarAsaas(chave, ambiente, transporte) {
  if (!chave) return { ok: false, pendente: true, motivo: 'Asaas aguardando chave de API (sandbox p/ teste).' };
  const r = await chamarHttp(transporte, { metodo: 'GET', url: baseAsaas(chave, ambiente) + '/myAccount',
    headers: { access_token: chave, 'User-Agent': 'LcA-ERP' } });
  return (r.ok || r.status === 200)
    ? { ok: true, ambiente: baseAsaas(chave, ambiente).includes('sandbox') ? 'teste' : 'producao', motivo: 'Asaas aceitou a chave (' + (baseAsaas(chave, ambiente).includes('sandbox') ? 'sandbox' : 'produção') + ').' }
    : erroHttp('Asaas', r);
}

/* ---------- Cora Integracao Direta (Stage/producao, mTLS) ---------- */
function testarCora({ clientId, certificadoPem, chavePrivadaPem, ambiente } = {}, transporte) {
  if (!clientId || !certificadoPem || !chavePrivadaPem) {
    return Promise.resolve({ ok: false, pendente: true, motivo: 'Cora aguardando Client ID, certificado e chave privada do ambiente (Stage p/ teste).' });
  }
  const host = ambiente === 'producao' ? 'matls-clients.api.cora.com.br' : 'matls-clients.api.stage.cora.com.br';
  if (transporte) return transporte({ metodo: 'POST', url: 'https://' + host + '/token', headers: {}, corpo: form({ grant_type: 'client_credentials', client_id: clientId }) })
    .then(r => (r.ok || r.status === 200) && r.dados && r.dados.access_token
      ? { ok: true, ambiente: ambiente === 'producao' ? 'producao' : 'teste', motivo: 'Cora aceitou certificado e Client ID.' } : erroHttp('Cora', r));
  return new Promise((resolve) => {
    const corpo = form({ grant_type: 'client_credentials', client_id: clientId });
    const req = https.request({ host, path: '/token', method: 'POST', cert: certificadoPem, key: chavePrivadaPem,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(corpo) }, timeout: 10000 }, (res) => {
      let texto = ''; res.on('data', d => { texto += d; });
      res.on('end', () => {
        let dados = null; try { dados = JSON.parse(texto); } catch (_) {}
        resolve(res.statusCode === 200 && dados && dados.access_token
          ? { ok: true, ambiente: ambiente === 'producao' ? 'producao' : 'teste', motivo: 'Cora aceitou certificado e Client ID (' + (ambiente === 'producao' ? 'produção' : 'Stage') + ').' }
          : erroHttp('Cora', { status: res.statusCode, dados }));
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, motivo: 'Cora não respondeu no teste mTLS — inconclusivo.' }); });
    req.on('error', (e) => resolve({ ok: false, motivo: 'Falha mTLS com a Cora: ' + String(e.message || e).slice(0, 160) }));
    req.end(corpo);
  });
}

/* ---------- Correios CWS (homologacao com credencial do contrato) ---------- */
function criarClienteCorreios(cfg = {}, transporte) {
  const base = cfg.ambiente === 'producao' ? 'https://api.correios.com.br' : 'https://apihom.correios.com.br';
  const pronto = () => !!(cfg.usuario && cfg.codigo_acesso);
  async function token() {
    const basico = Buffer.from(String(cfg.usuario) + ':' + String(cfg.codigo_acesso)).toString('base64');
    const corpo = cfg.cartao_postagem ? JSON.stringify({ numero: cfg.cartao_postagem }) : undefined;
    const r = await chamarHttp(transporte, { metodo: 'POST', url: base + '/token/v1/autentica' + (cfg.cartao_postagem ? '/cartaopostagem' : ''),
      headers: { Authorization: 'Basic ' + basico, 'Content-Type': 'application/json' }, corpo });
    if (!(r.ok || r.status === 200) || !r.dados || !r.dados.token) throw Object.assign(new Error('Correios recusou a credencial'), { resposta: r });
    return r.dados.token;
  }
  return {
    pronto,
    async testar() {
      if (!pronto()) return { ok: false, pendente: true, motivo: 'Correios aguardando usuário e código de acesso do contrato (homologação CWS p/ teste).' };
      try { await token(); return { ok: true, ambiente: cfg.ambiente === 'producao' ? 'producao' : 'teste', motivo: 'Correios aceitou a credencial (' + (cfg.ambiente === 'producao' ? 'produção' : 'homologação') + ').' }; }
      catch (e) { return erroHttp('Correios', e.resposta); }
    },
    token
  };
}

module.exports = { SEGMENTOS_ALIMENTACAO, MATRIZ_SEGMENTO, integracaoCabeNoSegmento, estadoIntegracao,
  criarClienteUber, criarClienteIfood, criarCliente99Food, criarClienteWhatsappMeta,
  criarClienteGoogleMaps, baseAsaas, testarAsaas, testarCora, criarClienteCorreios };
