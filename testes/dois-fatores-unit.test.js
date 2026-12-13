'use strict';
/**
 * Verificação em 2 etapas — regras puras (dois-fatores.js):
 * TOTP RFC 6238 (vetor conhecido, janela ±1, fora da janela recusa),
 * base32, cifra AES-256-GCM do segredo, códigos de recuperação
 * (hash, uso único pela remoção), código de e-mail, estado e
 * exigência com prazo.
 * Executar: node --test testes/dois-fatores-unit.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const doisFatores = require('../dois-fatores');

// Vetor RFC 4226/6238: segredo ASCII "12345678901234567890".
const SEGREDO_RFC = doisFatores.base32Codificar(Buffer.from('12345678901234567890', 'ascii'));

test('base32: vetor conhecido e ida/volta', () => {
  assert.equal(SEGREDO_RFC, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(doisFatores.base32Decodificar(SEGREDO_RFC).toString('ascii'), '12345678901234567890');
  assert.equal(doisFatores.base32Decodificar('gezd gnbv-gy3tqojq').toString('ascii').slice(0, 10), '1234567890');
  assert.equal(doisFatores.base32Decodificar('não-é-base32!'), null);
  assert.equal(doisFatores.segredoManualFormatado('ABCDEFGH'), 'ABCD EFGH');
});

test('TOTP: código do vetor RFC e janela de tempo ±1', () => {
  // T=59s -> contador 1 -> HOTP 94287082 (8 dígitos) -> 287082 (6).
  assert.equal(doisFatores.totpCodigo(SEGREDO_RFC, 59000), '287082');
  assert.deepEqual(doisFatores.verificarTotp(SEGREDO_RFC, '287082', 59000), { ok: true, contador: 1 });
  // Janela anterior/seguinte (relógio do celular adiantado/atrasado).
  assert.equal(doisFatores.verificarTotp(SEGREDO_RFC, '287082', 59000 + 30000).ok, true);
  assert.equal(doisFatores.verificarTotp(SEGREDO_RFC, '287082', 59000 - 30000).ok, true);
  // Fora da janela: recusa.
  assert.equal(doisFatores.verificarTotp(SEGREDO_RFC, '287082', 59000 + 90000).ok, false);
  assert.equal(doisFatores.verificarTotp(SEGREDO_RFC, '287082', 59000 - 90000).ok, false);
  // Formato errado e código errado: recusa.
  assert.equal(doisFatores.verificarTotp(SEGREDO_RFC, '28708', 59000).ok, false);
  assert.equal(doisFatores.verificarTotp(SEGREDO_RFC, 'abcdef', 59000).ok, false);
  assert.equal(doisFatores.verificarTotp(SEGREDO_RFC, '000000', 59000).ok, false);
  // Segredo novo: 32 caracteres base32 (160 bits).
  const novo = doisFatores.gerarSegredoTotp();
  assert.equal(novo.base32.length, 32);
  assert.equal(doisFatores.verificarTotp(novo.base32, doisFatores.totpCodigo(novo.base32)).ok, true);
  assert.match(doisFatores.uriOtpauth({ emissor: 'LcA-ERP', conta: 'ADM (Empresa)', segredoBase32: novo.base32 }),
    /^otpauth:\/\/totp\/LcA-ERP%3AADM%20\(Empresa\)\?secret=[A-Z2-7]+&issuer=LcA-ERP&algorithm=SHA1&digits=6&period=30$/);
});

test('cifra do segredo: AES-256-GCM, material errado não abre, sem material recusa', () => {
  const material = 'material-de-teste-com-mais-de-16';
  const cifrado = doisFatores.cifrarSegredo(SEGREDO_RFC, material);
  assert.ok(cifrado.startsWith('v1.'));
  assert.ok(!cifrado.includes(SEGREDO_RFC), 'segredo não aparece no cifrado');
  assert.equal(doisFatores.decifrarSegredo(cifrado, material), SEGREDO_RFC);
  assert.equal(doisFatores.decifrarSegredo(cifrado, 'outro-material-bem-diferente'), null);
  assert.equal(doisFatores.cifrarSegredo(SEGREDO_RFC, 'curto'), null);
  assert.equal(doisFatores.chaveMestra(''), null);
  // Adulterado não abre (tag GCM).
  const partes = cifrado.split('.');
  partes[3] = Buffer.from('adulterado-adulterado').toString('base64url');
  assert.equal(doisFatores.decifrarSegredo(partes.join('.'), material), null);
});

test('recuperação: formato, hash confere uma vez (remoção = uso único)', () => {
  const codigos = doisFatores.gerarCodigosRecuperacao();
  assert.equal(codigos.length, 8);
  for (const codigo of codigos) assert.match(codigo, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(new Set(codigos).size, codigos.length, 'sem repetidos');
  const hashes = codigos.map(c => doisFatores.hashCodigoRecuperacao(c));
  for (const hash of hashes) assert.match(hash, /^[0-9a-f]{64}$/);
  // Aceita com ou sem hífen/caixa; devolve o índice para remover.
  const indice = doisFatores.conferirRecuperacao(hashes, codigos[3].toLowerCase().replace(/-/g, ' '));
  assert.equal(indice, 3);
  hashes.splice(indice, 1);
  assert.equal(doisFatores.conferirRecuperacao(hashes, codigos[3]), -1, 'reuso recusado');
  assert.equal(doisFatores.conferirRecuperacao(hashes, 'AAAA-BBBB-CCCC'), -1);
  assert.equal(doisFatores.conferirRecuperacao(hashes, '123456'), -1, '6 dígitos não é recuperação');
});

test('código de e-mail: 6 dígitos, hash confere, máscara', () => {
  for (let i = 0; i < 50; i++) assert.match(doisFatores.gerarCodigoEmail(), /^\d{6}$/);
  const hash = doisFatores.hashCodigoEmail('123456');
  assert.equal(doisFatores.conferirCodigoEmail(hash, '123456'), true);
  assert.equal(doisFatores.conferirCodigoEmail(hash, '123457'), false);
  assert.equal(doisFatores.conferirCodigoEmail(hash, '12345'), false);
  assert.equal(doisFatores.mascararEmail('leandro@exemplo.com'), 'l***@exemplo.com');
  assert.equal(doisFatores.mascararEmail('invalido'), '');
});

test('estado: normalização defensiva e exigência com prazo', () => {
  assert.deepEqual(doisFatores.normalizarEstado(null), doisFatores.estadoPadrao());
  assert.deepEqual(doisFatores.normalizarEstado('lixo'), doisFatores.estadoPadrao());
  const estado = doisFatores.normalizarEstado({
    usuarios: {
      7: { ativo: true, segredo_cifrado: 'v1.a.b.c', recuperacao_hashes: ['a'.repeat(64), 'lixo'], ultimo_contador: 10 },
      8: { ativo: true, segredo_cifrado: null }, // ativo sem segredo não conta
      9: 'lixo'
    },
    exigencia: { exigir: true, prazo_dias: 999, definido_em: '2026-12-13T12:00:00.000Z', definido_por: { id: 1, matricula: 'ADM' } },
    auditoria: [{ em: 'x', acao: 'ativou', por: { id: 7 } }, { sem_acao: true }]
  });
  assert.equal(estado.usuarios['7'].ativo, true);
  assert.equal(estado.usuarios['7'].recuperacao_hashes.length, 1);
  assert.equal(estado.usuarios['8'].ativo, false);
  assert.equal(estado.usuarios['9'], undefined);
  assert.equal(estado.exigencia.prazo_dias, doisFatores.PRAZO_EXIGENCIA_MAX_DIAS);
  assert.equal(estado.auditoria.length, 1);

  const dentro = doisFatores.situacaoExigencia(
    { exigencia: { exigir: true, prazo_dias: 7, definido_em: '2026-12-13T12:00:00.000Z' } },
    new Date('2026-12-15T12:00:00.000Z').getTime());
  assert.equal(dentro.exigido, true);
  assert.equal(dentro.prazo_vencido, false);
  assert.equal(dentro.prazo_ate, '2026-12-20T12:00:00.000Z');
  const vencida = doisFatores.situacaoExigencia(
    { exigencia: { exigir: true, prazo_dias: 0, definido_em: '2026-12-13T12:00:00.000Z' } },
    new Date('2026-12-13T12:00:01.000Z').getTime());
  assert.equal(vencida.prazo_vencido, true);
  assert.equal(doisFatores.situacaoExigencia(doisFatores.estadoPadrao()).exigido, false);
});

test('auditoria: registra com teto e sem segredo', () => {
  const estado = doisFatores.estadoPadrao();
  for (let i = 0; i < 305; i++) {
    doisFatores.registrarAuditoria(estado, {
      em: '2026-12-13T12:00:00.000Z', acao: 'falha_codigo',
      por: { id: 7, matricula: 'ADM', nome: 'Adm' }, detalhe: 'codigo_invalido'
    });
  }
  assert.equal(estado.auditoria.length, 300);
  assert.equal(estado.auditoria[0].por.id, '7');
});
