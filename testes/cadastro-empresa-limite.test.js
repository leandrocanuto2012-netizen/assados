'use strict';
// Limite anti-abuso do cadastro publico de empresa (Leandro, 2026-12-26:
// "resta o bloqueio e faz de novo" — criar os 12 segmentos restantes).
// Teto 20/hora por IP, ajustavel por CADASTRO_EMPRESA_LIMITE_HORA (1..100);
// o bloqueio continua existindo, so nao trava lote legitimo de segmentos.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'server-supabase.js'), 'utf8');
assert.ok(src.includes('function limiteCadastroEmpresaHora()'), 'funcao do limite existe');
assert.ok(src.includes('CADASTRO_EMPRESA_LIMITE_HORA'), 'limite ajustavel por ambiente');
assert.ok(src.includes('recentes.length >= limiteCadastroEmpresaHora()'), 'bloqueio usa o limite');
assert.ok(!src.includes('recentes.length >= 5)'), 'teto antigo de 5 saiu');
assert.ok(src.includes("erro: 'Muitos cadastros a partir deste endereço. Aguarde uma hora e tente novamente.'"), 'mensagem 429 mantida');

// Replica da regra: padrao 20, ambiente fora da faixa cai no padrao.
function limite(env) {
  const n = Number(env);
  return Number.isFinite(n) && n >= 1 && n <= 100 ? Math.floor(n) : 20;
}
assert.strictEqual(limite(undefined), 20);
assert.strictEqual(limite('5'), 5);
assert.strictEqual(limite('0'), 20);
assert.strictEqual(limite('101'), 20);
assert.strictEqual(limite('abc'), 20);
console.log('cadastro-empresa-limite.test.js OK');
