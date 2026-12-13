'use strict';
/**
 * Notificações ao ADM — núcleo puro: validação de e-mail/celular BR,
 * opt-in/opt-out registrado, decisão de disparo e dedupe anti-spam.
 * Executar: node --test testes/notificacoes-unit.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const n = require('../notificacoes');

test('padrao: tudo desligado, sem opt-in', () => {
  const cfg = n.configPadrao();
  assert.deepEqual(n.canaisAtivos(cfg), []);
  assert.equal(cfg.opt_in.ativo, false);
  for (const id of n.EVENTO_IDS) assert.equal(cfg.eventos[id], false);
  const d = n.decisaoDisparo(cfg, 'conta_vencida');
  assert.deepEqual(d.tentar, []);
  assert.equal(d.motivo, 'evento_desligado');
});

test('email: formato valido e invalido', () => {
  assert.equal(n.emailValido('nome@empresa.com.br'), true);
  assert.equal(n.emailValido('a.b+c@loja.com'), true);
  for (const ruim of ['', 'sem-arroba', 'a@b', 'a b@c.com', '@c.com', 'a@.com', 'a@c..com', 'a@c.c', '.a@c.com']) {
    assert.equal(n.emailValido(ruim), false, ruim);
  }
});

test('celular BR: normaliza com/sem 55 e mascara; recusa fixo e lixo', () => {
  assert.equal(n.celularBR('(41) 99999-8888'), '5541999998888');
  assert.equal(n.celularBR('5541999998888'), '5541999998888');
  assert.equal(n.celularBR('41999998888'), '5541999998888');
  for (const ruim of ['', '4133334444', '419999888', '10999998888', '11111111111', 'abcdefghijk', '554133334444']) {
    assert.equal(n.celularBR(ruim), null, ruim);
  }
});

test('validarSalvar: canal ligado exige destino valido; desconhecido recusa', () => {
  assert.match(n.validarSalvar({ canais: { email: { ativo: true, destino: '' } } }, null).erro, /cadastre o endereço/);
  assert.match(n.validarSalvar({ canais: { email: { ativo: true, destino: 'x' } } }, null).erro, /E-mail inválido/);
  assert.match(n.validarSalvar({ canais: { whatsapp: { ativo: true, destino: '4133334444' } } }, null).erro, /Celular inválido/);
  assert.match(n.validarSalvar({ canais: { sms: { ativo: true } } }, null).erro, /Canal desconhecido/);
  assert.match(n.validarSalvar({ eventos: { aniversario: true } }, null).erro, /Evento desconhecido/);
  assert.match(n.validarSalvar({ eventos: { conta_vencida: 'sim' } }, null).erro, /verdadeiro ou falso/);
  const ok = n.validarSalvar({
    canais: { email: { ativo: true, destino: 'ADM@Empresa.com.br' }, whatsapp: { ativo: true, destino: '(41) 99999-8888' } },
    eventos: { conta_vencida: true }
  }, null);
  assert.equal(ok.erro, undefined);
  assert.equal(ok.config.canais.email.destino, 'adm@empresa.com.br');
  assert.equal(ok.config.canais.whatsapp.destino, '5541999998888');
  assert.equal(ok.config.eventos.conta_vencida, true);
  assert.equal(ok.config.eventos.estoque_minimo, false);
});

test('opt-in registra quem/quando; desligar tudo registra opt-out', () => {
  const ator = { nome: 'Adm Teste', matricula: 'TST-1' };
  let cfg = n.validarSalvar({ canais: { email: { ativo: true, destino: 'adm@empresa.com.br' } } }, null).config;
  cfg = n.aplicarOptIn(cfg, ator, '2026-12-13T12:00:00.000Z');
  assert.equal(cfg.opt_in.ativo, true);
  assert.equal(cfg.opt_in.por.matricula, 'TST-1');
  assert.equal(cfg.opt_in.em, '2026-12-13T12:00:00.000Z');
  assert.deepEqual(cfg.opt_in.canais, ['email']);
  // Salvar de novo sem mudar canais mantém o opt-in original.
  const cfg2 = n.aplicarOptIn(cfg, { nome: 'Outro', matricula: 'TST-2' }, '2026-12-14T12:00:00.000Z');
  assert.equal(cfg2.opt_in.em, '2026-12-13T12:00:00.000Z');
  // Desligar: opt-out com quem/quando.
  let off = n.validarSalvar({ canais: { email: { ativo: false } } }, cfg).config;
  off = n.aplicarOptIn(off, ator, '2026-12-15T12:00:00.000Z');
  assert.equal(off.opt_in.ativo, false);
  assert.equal(off.opt_in.em, '2026-12-15T12:00:00.000Z');
  assert.deepEqual(n.decisaoDisparo(off, 'conta_vencida').tentar, []);
});

test('decisao: so evento escolhido e canal ligado tentam', () => {
  let cfg = n.validarSalvar({
    canais: { email: { ativo: true, destino: 'adm@empresa.com.br' } },
    eventos: { novo_pedido_loja: true }
  }, null).config;
  cfg = n.aplicarOptIn(cfg, null, '2026-12-13T12:00:00.000Z');
  assert.deepEqual(n.decisaoDisparo(cfg, 'novo_pedido_loja').tentar, ['email']);
  assert.deepEqual(n.decisaoDisparo(cfg, 'conta_vencida').tentar, []);
  assert.equal(n.decisaoDisparo(cfg, 'novo_pedido_loja').suprimidos.includes('whatsapp'), true);
});

test('dedupe: enviado/pendente bloqueia; falha recente bloqueia, antiga libera; teste nao conta', () => {
  const agora = Date.parse('2026-12-13T12:00:00.000Z');
  const base = { evento: 'conta_vencida', canal: 'email', dedupe: 'conta_vencida:2026-12-13' };
  assert.equal(n.dedupeBloqueia([{ ...base, status: 'enviado', criado_em: '2026-12-13T08:00:00.000Z' }], base.evento, base.canal, base.dedupe, agora), true);
  assert.equal(n.dedupeBloqueia([{ ...base, status: 'pendente', criado_em: '2026-12-13T08:00:00.000Z' }], base.evento, base.canal, base.dedupe, agora), true);
  assert.equal(n.dedupeBloqueia([{ ...base, status: 'nao_enviado', criado_em: '2026-12-13T11:30:00.000Z' }], base.evento, base.canal, base.dedupe, agora), true);
  assert.equal(n.dedupeBloqueia([{ ...base, status: 'nao_enviado', criado_em: '2026-12-13T10:00:00.000Z' }], base.evento, base.canal, base.dedupe, agora), false);
  assert.equal(n.dedupeBloqueia([{ ...base, status: 'enviado', teste: true, criado_em: '2026-12-13T11:00:00.000Z' }], base.evento, base.canal, base.dedupe, agora), false);
  assert.equal(n.dedupeBloqueia([{ ...base, status: 'suprimido', criado_em: '2026-12-13T11:00:00.000Z' }], base.evento, base.canal, base.dedupe, agora), false);
  assert.equal(n.dedupeBloqueia([], base.evento, base.canal, base.dedupe, agora), false);
});

test('faixa de vencimento 7/3/1', () => {
  assert.equal(n.faixaVencimento(7), 7);
  assert.equal(n.faixaVencimento(4), 7);
  assert.equal(n.faixaVencimento(3), 3);
  assert.equal(n.faixaVencimento(2), 3);
  assert.equal(n.faixaVencimento(1), 1);
  assert.equal(n.faixaVencimento(0), 1);
  assert.equal(n.faixaVencimento(8), null);
  assert.equal(n.faixaVencimento(-1), null);
});
