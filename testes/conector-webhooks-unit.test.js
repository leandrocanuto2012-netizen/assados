'use strict';
/**
 * Webhooks do conector (regras puras): SSRF (IP privado/reservado/
 * metadata/localhost/http), segredo cifrado, HMAC confere e
 * adulterado/expirado falha, fila com dedupe/retry/teto, revogar
 * cancela pendente, revogar funcionário revoga webhook dele.
 * Executar: node --test testes/conector-webhooks-unit.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const conector = require('../conector-ia');

const POR = { id: '1', matricula: 'ADM-1', nome: 'Adm Teste' };
const EM = '2026-12-13T12:00:00.000Z';
const MATERIAL = 'material-sintetico-de-teste-123456';

test('SSRF: IPs bloqueados e URL só HTTPS pública', () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.0.1', '172.31.255.1', '192.168.1.1',
    '169.254.169.254', '169.254.1.1', '0.0.0.0', '100.64.0.1', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fd00::1', 'fc00::1', 'ff02::1', '::ffff:192.168.0.1', '2001:db8::1']) {
    assert.equal(conector.ipBloqueado(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) {
    assert.equal(conector.ipBloqueado(ip), false, ip);
  }
  assert.ok(conector.validarUrlWebhook('http://hooks.exemplo.com/x').erro, 'http recusado');
  assert.ok(conector.validarUrlWebhook('https://localhost/x').erro);
  assert.ok(conector.validarUrlWebhook('https://127.0.0.1/x').erro);
  assert.ok(conector.validarUrlWebhook('https://169.254.169.254/latest/meta-data').erro, 'metadata');
  assert.ok(conector.validarUrlWebhook('https://10.0.0.1/x').erro);
  assert.ok(conector.validarUrlWebhook('https://metadata.google.internal/x').erro);
  assert.ok(conector.validarUrlWebhook('https://user:pass@hooks.exemplo.com/x').erro);
  assert.ok(conector.validarUrlWebhook('https://hooks.exemplo.com:8443/x').erro, 'porta fora da 443');
  assert.ok(conector.validarUrlWebhook('https://intranet/x').erro, 'sem domínio público');
  assert.equal(conector.validarUrlWebhook('https://hooks.exemplo.com/abc?token=segredo').url,
    'https://hooks.exemplo.com/abc?token=segredo');
  assert.equal(conector.mascararUrlWebhook('https://hooks.exemplo.com/abc?token=segredo'),
    'https://hooks.exemplo.com/…');
});

test('segredo cifrado em repouso e HMAC confere/adulterado falha', () => {
  const cifrado = conector.cifrarSegredoWebhook('whsec_exemplo', MATERIAL);
  assert.ok(cifrado.startsWith('v1.') && !cifrado.includes('whsec_exemplo'));
  assert.equal(conector.decifrarSegredoWebhook(cifrado, MATERIAL), 'whsec_exemplo');
  assert.equal(conector.decifrarSegredoWebhook(cifrado, 'outro-material-123456789'), null);
  assert.equal(conector.cifrarSegredoWebhook('x', 'curto'), null, 'sem material não cifra');

  const corpo = JSON.stringify({ evento: 'teste', dados: {} });
  const header = conector.assinarPayloadWebhook('whsec_exemplo', 1700000000, corpo);
  assert.ok(conector.verificarAssinaturaWebhook('whsec_exemplo', header, corpo, 1700000100));
  assert.ok(!conector.verificarAssinaturaWebhook('whsec_exemplo', header, corpo.replace('teste', 'venda'), 1700000100),
    'corpo adulterado falha');
  assert.ok(!conector.verificarAssinaturaWebhook('whsec_outro', header, corpo, 1700000100));
  assert.ok(!conector.verificarAssinaturaWebhook('whsec_exemplo', header, corpo, 1700001000),
    'timestamp velho falha (anti-replay)');
});

test('criar/enfileirar/dedupe/retry até falhar; revogar cancela pendente', () => {
  const criado = conector.criarWebhook(null, {
    nome: 'Automação', url: 'https://hooks.exemplo.com/x',
    eventos: ['venda_realizada', 'assinatura_vencendo'], por: POR, em: EM
  });
  assert.match(criado.segredoTexto, /^whsec_/);
  assert.ok(!JSON.stringify(criado.estado).includes(criado.segredoTexto), 'segredo não fica no estado');
  assert.ok(!('segredo_cifrado' in conector.webhookPublico(criado.registro)));
  let estado = criado.estado;

  let enq = conector.enfileirarEventoWebhook(estado, {
    evento: 'assinatura_vencendo', dados: { dias_restantes: 3 }, em: EM, dedupe: 'assinatura_vencendo:2026-12-16:3'
  });
  assert.equal(enq.criadas.length, 1);
  estado = enq.estado;
  enq = conector.enfileirarEventoWebhook(estado, {
    evento: 'assinatura_vencendo', dados: { dias_restantes: 3 }, em: EM, dedupe: 'assinatura_vencendo:2026-12-16:3'
  });
  assert.equal(enq.criadas.length, 0, 'dedupe não duplica');
  enq = conector.enfileirarEventoWebhook(estado, { evento: 'conta_vencida', dados: {}, em: EM });
  assert.equal(enq.criadas.length, 0, 'não assinante não recebe');

  const entregaId = estado.entregas[0].id;
  let r = conector.registrarTentativaWebhook(estado, {
    entregaId, em: EM, sucesso: false, statusHttp: 500, erro: 'HTTP 500'
  });
  assert.equal(r.entrega.status, 'pendente');
  assert.equal(r.entrega.tentativas, 1);
  assert.ok(r.entrega.proxima_tentativa_em > EM, 'retry agendado com backoff');
  estado = r.estado;
  for (let i = 0; i < 4; i++) {
    r = conector.registrarTentativaWebhook(estado, {
      entregaId, em: EM, sucesso: false, statusHttp: 500, erro: 'HTTP 500'
    });
    estado = r.estado;
  }
  assert.equal(r.entrega.status, 'falhou', 'teto de tentativas');
  assert.equal(r.entrega.tentativas, 5);
  assert.ok(estado.auditoria.some(a => a.resultado === 'webhook_falhou'));

  // Nova entrega pendente + revogar = cancelada, nunca entrega.
  enq = conector.enfileirarEventoWebhook(estado, { evento: 'venda_realizada', dados: { total: 10 }, em: EM });
  estado = enq.estado;
  const rev = conector.revogarWebhook(estado, { id: criado.registro.id, por: POR, em: EM });
  assert.equal(rev.mudou, true);
  assert.equal(rev.canceladas, 1);
  assert.equal(rev.estado.entregas.at(-1).status, 'cancelada');
  enq = conector.enfileirarEventoWebhook(rev.estado, { evento: 'venda_realizada', dados: {}, em: EM });
  assert.equal(enq.criadas.length, 0, 'revogado não enfileira');
});

test('revogar funcionário revoga webhook dele e cancela a fila', () => {
  const func = { id: 42, matricula: 'F-42', nome: 'Funcionário Teste' };
  let r = conector.liberarFuncionario(null, {
    funcionario: func, permissoes: { pode_webhooks: true }, escopos: [], por: POR, em: EM
  });
  assert.equal(r.liberacao.pode_webhooks, true);
  const criado = conector.criarWebhook(r.estado, {
    nome: 'Do funcionário', url: 'https://hooks.exemplo.com/y', eventos: ['teste'],
    por: { id: '42', matricula: 'F-42', nome: 'Funcionário Teste' },
    dono: { id: '42', matricula: 'F-42', nome: 'Funcionário Teste' }, em: EM
  });
  const enq = conector.enfileirarEventoWebhook(criado.estado, { evento: 'teste', dados: {}, em: EM });
  const rev = conector.revogarFuncionario(enq.estado, { funcionarioId: 42, por: POR, em: EM });
  assert.equal(rev.webhooksRevogados, 1);
  assert.ok(rev.estado.webhooks[0].revogada_em);
  assert.equal(rev.estado.entregas[0].status, 'cancelada');
});
