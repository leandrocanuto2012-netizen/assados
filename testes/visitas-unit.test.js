'use strict';
/**
 * Contador de visitas públicas — núcleo puro: página contada, bot/health/
 * API/asset excluídos, origem/dispositivo resumidos, teto e agregação.
 * Executar: node --test testes/visitas-unit.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const v = require('../visitas');

const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

function classificar(caminho, extras) {
  return v.classificar({ metodo: 'GET', caminho, userAgent: UA_DESKTOP, host: 'assados.onrender.com', ...(extras || {}) });
}

test('paginas publicas contam, normalizadas', () => {
  assert.equal(classificar('/').pagina, '/');
  assert.equal(classificar('/erp').pagina, '/erp');
  assert.equal(classificar('/erp.html').pagina, '/erp');
  assert.equal(classificar('/').grupo, classificar('/erp.html').grupo); // redirect nao conta 2x
  assert.equal(classificar('/loja').pagina, '/loja');
  assert.equal(classificar('/loja/casa-exemplo-2').pagina, '/loja/casa-exemplo-2');
  assert.equal(classificar('/site.html', { queryLoja: 'Loja Exemplo 3' }).pagina, '/loja/loja-exemplo-3');
  assert.equal(classificar('/login.html').pagina, '/login');
  assert.equal(classificar('/criar-conta.html').pagina, '/criar-conta');
  assert.equal(classificar('/vagas/empresa-exemplo-2').pagina, '/vagas/empresa-exemplo-2');
  assert.equal(classificar('/teste/token-secreto-123').pagina, '/teste-candidato'); // token fora
  assert.equal(classificar('/candidato.html').pagina, '/candidato');
});

test('health, api, assets, painel e nao-GET nao contam', () => {
  for (const p of ['/api/health', '/health', '/api/status', '/api/produtos', '/i18n.js', '/public/dashboard.html', '/dashboard.html', '/dashboard', '/painel', '/favicon.ico', '/pwa/icon-192.png', '/manifest.webmanifest', '/sw.js', '/offline.html', '/visitas.js']) {
    assert.equal(classificar(p), null, p);
  }
  assert.equal(v.classificar({ metodo: 'HEAD', caminho: '/', userAgent: UA_DESKTOP }), null);
  assert.equal(v.classificar({ metodo: 'POST', caminho: '/login.html', userAgent: UA_DESKTOP }), null);
});

test('bots obvios e UA vazio nao contam', () => {
  const bots = [
    'curl/8.5.0', 'Wget/1.21', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 HeadlessChrome/131.0', 'python-requests/2.32', 'UptimeRobot/2.0',
    'facebookexternalhit/1.1', 'WhatsApp/2.23', 'Go-http-client/2.0', ''
  ];
  for (const ua of bots) {
    assert.equal(v.classificar({ metodo: 'GET', caminho: '/', userAgent: ua }), null, ua || '(vazio)');
  }
});

test('origem so dominio; dispositivo resumido; sem UA completo', () => {
  const visita = classificar('/erp.html', {
    userAgent: UA_MOBILE,
    referer: 'https://www.google.com/search?q=segredo-da-busca&email=a@b.com'
  });
  assert.deepEqual(visita, { pagina: '/erp', grupo: 'erp', origem: 'google.com', dispositivo: 'mobile' });
  assert.equal(classificar('/', { referer: 'https://assados.onrender.com/loja' }).origem, 'interno');
  assert.equal(classificar('/').origem, 'direto');
  assert.equal(classificar('/', { referer: 'lixo sem url' }).origem, 'direto');
  assert.equal(v.dispositivoDe(UA_DESKTOP), 'desktop');
  assert.equal(v.dispositivoDe('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15'), 'outro');
});

test('estado: teto, campos extras descartados, lixo vira vazio', () => {
  let estado = v.estadoVazio();
  for (let i = 0; i < 10; i++) {
    estado = v.registrar(estado, { pagina: '/loja', origem: 'direto', dispositivo: 'mobile' }, '2026-12-13T12:00:0' + i + '.000Z', 5);
  }
  assert.equal(estado.registros.length, 5);
  const sujo = { registros: [{ em: '2026-12-13T12:00:00.000Z', pagina: '/', origem: 'direto', dispositivo: 'desktop', ip: '203.0.113.9', user_agent: UA_DESKTOP }] };
  const limpo = v.normalizarEstado(JSON.stringify(sujo));
  assert.deepEqual(Object.keys(limpo.registros[0]).sort(), ['dispositivo', 'em', 'origem', 'pagina']);
  assert.deepEqual(v.normalizarEstado('nao-json'), v.estadoVazio());
  assert.deepEqual(v.normalizarEstado(null), v.estadoVazio());
});

test('agregacao hoje/7d/30d por pagina/origem/dispositivo (fuso SP)', () => {
  // Agora: 2026-12-13 15:00 em Sao Paulo (18:00Z).
  const agora = new Date('2026-12-13T18:00:00.000Z');
  let estado = v.estadoVazio();
  const add = (em, pagina, origem, dispositivo) => { estado = v.registrar(estado, { pagina, origem, dispositivo }, em); };
  add('2026-12-13T17:00:00.000Z', '/', 'google.com', 'mobile');      // hoje
  add('2026-12-13T03:30:00.000Z', '/loja', 'direto', 'desktop');     // hoje (00:30 SP)
  add('2026-12-13T02:30:00.000Z', '/loja', 'direto', 'desktop');     // ontem 23:30 SP
  add('2026-12-08T15:00:00.000Z', '/login', 'interno', 'mobile');    // dentro de 7d
  add('2026-11-20T15:00:00.000Z', '/erp', 'google.com', 'desktop');  // dentro de 30d
  add('2026-10-01T15:00:00.000Z', '/erp', 'google.com', 'desktop');  // fora de 30d
  const r = v.resumir(estado, agora);
  assert.equal(r.hoje, 2);
  assert.equal(r.ultimos_7_dias, 4);
  assert.equal(r.ultimos_30_dias, 5);
  assert.deepEqual(r.por_pagina_30d[0], { valor: '/loja', total: 2 });
  assert.deepEqual(r.por_dispositivo_30d, [{ valor: 'desktop', total: 3 }, { valor: 'mobile', total: 2 }]);
  assert.equal(r.serie_14_dias.length, 14);
  assert.equal(r.serie_14_dias[13].total, 2);
  assert.equal(r.ultimos_acessos.length, 6);
  assert.equal(r.ultimos_acessos[0].pagina, '/'); // mais recente primeiro
  assert.equal(r.total_registros, 6);
});
