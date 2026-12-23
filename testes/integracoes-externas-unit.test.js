'use strict';
/* Integracoes externas teste->cliente (Leandro 23/12/2026): clientes
   reais com transporte mock, estado honesto e matriz por segmento
   (iFood so alimentacao, Uber todos, PDV tambem logistica). */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ext = require('../integracoes-externas');
let checks = 0;
const ok = (c, m) => { assert.ok(c, m); checks++; };

(async () => {
  // Estado honesto: sem preencher/testar, nunca efetiva.
  ok(ext.estadoIntegracao({}).efetiva === false, 'vazio nao efetiva');
  ok(ext.estadoIntegracao({ preenchido: true }).estado === 'aguardando_teste', 'preenchido aguarda teste');
  ok(ext.estadoIntegracao({ preenchido: true, teste: { ok: false } }).efetiva === false, 'teste falho nao efetiva');
  ok(ext.estadoIntegracao({ preenchido: true, teste: { ok: true, ambiente: 'teste' } }).efetiva === true, 'teste ok efetiva');

  // Matriz segmento.
  for (const seg of ['acougue', 'mercearia', 'padaria', 'restaurante', 'pizzaria']) ok(ext.integracaoCabeNoSegmento('ifood', seg), 'ifood em ' + seg);
  for (const seg of ['vestuario', 'logistica_armazens', 'farmacia', 'geral']) ok(!ext.integracaoCabeNoSegmento('ifood', seg), 'sem ifood em ' + seg);
  for (const seg of ['vestuario', 'logistica_armazens', 'padaria', 'igrejas']) ok(ext.integracaoCabeNoSegmento('uber', seg), 'uber em ' + seg);

  const chamadas = [];
  const transporte = async ({ metodo, url, headers, corpo }) => {
    chamadas.push({ metodo, url, headers, corpo });
    if (url.includes('auth.uber.com')) return { status: 200, ok: true, dados: { access_token: 'tok-uber' } };
    if (url.includes('/delivery_quotes')) return { status: 200, ok: true, dados: { id: 'quote-1', fee: 1290 } };
    if (url.includes('merchant-api.ifood.com.br/authentication')) return { status: 200, ok: true, dados: { accessToken: 'tok-ifood' } };
    if (url.includes('/merchants/')) return { status: 200, ok: true, dados: { id: 'loja-1' } };
    if (url.includes('events:polling')) return { status: 200, ok: true, dados: [{ id: 'ev1', code: 'PLC', orderId: 'ped1' }] };
    if (url.includes('graph.facebook.com')) return { status: 200, ok: true, dados: { id: '123' } };
    if (url.includes('maps.googleapis.com')) return { status: 200, ok: true, dados: { status: 'OK', results: [{}] } };
    if (url.includes('asaas.com')) return { status: 200, ok: true, dados: { id: 'conta-1' } };
    if (url.includes('cora.com.br')) return { status: 200, ok: true, dados: { access_token: 'tok-cora' } };
    if (url.includes('correios.com.br')) return { status: 200, ok: true, dados: { token: 'tok-correios' } };
    if (url.includes('99food')) return { status: 200, ok: true, dados: { data: { auth_token: 'tok-99' } } };
    return { status: 404, ok: false, dados: {} };
  };

  const uber = ext.criarClienteUber({ customer_id: 'cust-1', client_id: 'cid', client_secret: 'segredo', ambiente: 'teste' }, transporte);
  const testeUber = await uber.testar();
  ok(testeUber.ok && testeUber.ambiente === 'teste', 'uber teste ok sandbox');
  ok(chamadas[0].corpo.includes('scope=eats.deliveries'), 'uber escopo eats.deliveries');
  const cotacao = await uber.cotar({ pickup_address: 'A', dropoff_address: 'B' });
  ok(cotacao.dados.id === 'quote-1', 'uber cotacao mock');
  ok((await ext.criarClienteUber({}, transporte).testar()).pendente === true, 'uber sem credencial pendente');

  const ifood = ext.criarClienteIfood({ client_id: 'cid', client_secret: 's', merchant_id: 'loja-1', ambiente: 'teste' }, transporte);
  ok((await ifood.testar()).ok, 'ifood teste ok sandbox');
  ok((await ifood.eventos()).dados[0].code === 'PLC', 'ifood polling mock');

  ok((await ext.criarCliente99Food({ app_id: 'a', app_secret: 's', loja_id: 'l' }, transporte).testar()).ok, '99 teste ok');
  ok((await ext.criarClienteWhatsappMeta({ phone_number_id: '123', access_token: 't' }, transporte).testar('5541999990000')).ok, 'whatsapp meta teste ok');
  ok((await ext.criarClienteGoogleMaps({ api_key: 'k' }, transporte).testar()).ok, 'maps teste ok');
  ok(ext.baseAsaas('chave_hmlg_x', 'teste') === 'https://api-sandbox.asaas.com/v3', 'asaas sandbox oficial');
  ok((await ext.testarAsaas('chave_hmlg_x', 'teste', transporte)).ok, 'asaas teste ok');
  ok(chamadas.some(c => c.url.includes('api-sandbox.asaas.com') && c.headers['User-Agent'] === 'LcA-ERP'), 'asaas user-agent');
  ok((await ext.testarCora({ clientId: 'cid', certificadoPem: 'CERT', chavePrivadaPem: 'KEY', ambiente: 'teste' }, transporte)).ok, 'cora stage mock ok');
  ok((await ext.testarCora({ clientId: 'cid' }, transporte)).pendente === true, 'cora sem cert pendente');
  ok((await ext.criarClienteCorreios({ usuario: 'u', codigo_acesso: 'c', ambiente: 'teste' }, transporte).testar()).ok, 'correios homologacao mock ok');

  // Matriz menu front/servidor (texto): uber universal, ifood alimentacao, pdv logistica.
  const dash = fs.readFileSync(path.join(__dirname, '..', 'public', 'dashboard.html'), 'utf8');
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server-supabase.js'), 'utf8');
  for (const [nome, texto] of [['dashboard', dash], ['server', srv]]) {
    ok(/MODULOS_UNIVERSAIS(_SRV)? = \[[^\]]*'uber'\]/.test(texto), nome + ' uber universal');
    ok(/SEGMENTOS_ALIMENTACAO(_SRV)?\.includes\(seg\) \? \['ifood'\]/.test(texto), nome + ' ifood so alimentacao');
    ok(texto.includes("seg === 'logistica_armazens' ? ['pdv', 'caixa', 'vendas']"), nome + ' pdv logistica');
    ok(!/vestuario:\[[^\]]*'ifood'/.test(texto), nome + ' vestuario sem ifood');
    ok(!/logistica_armazens:\[[^\]]*'ifood'/.test(texto), nome + ' logistica sem ifood');
  }
  ok(dash.includes('data-view="uber"'), 'menu uber existe');
  ok(!dash.includes('Pedidos / iFood'), 'label pedidos nao vaza ifood');
  ok(!dash.includes('iFood conectado! Pedidos chegam automáticos'), 'sem sucesso falso ifood');
  ok(srv.includes('/api/ifood/webhook') && srv.includes('timerIfood'), 'ifood webhook+polling outra sessao preservados');
  ok(srv.includes('client_secret_cifrado') || srv.includes("c + '_cifrado'"), 'segredo cifrado');
  const perm = fs.readFileSync(path.join(__dirname, '..', 'permissoes.js'), 'utf8');
  ok(perm.includes("'uber': { ler:"), 'rota uber permissao');
  ok(/gerente:.*'uber'/.test(perm) && /financeiro:.*'uber'/.test(perm), 'gerente/financeiro uber');

  console.log('integracoes-externas-unit: ' + checks + ' checks OK');
})().catch(e => { console.error(e); process.exit(1); });
