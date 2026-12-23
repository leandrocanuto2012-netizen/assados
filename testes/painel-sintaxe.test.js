'use strict';
/** Painel branco (Leandro 23/12): quebra de linha literal dentro de
 * texto do iFood no dashboard derrubava o script inteiro e a tela
 * ficava branca. Todo script inline das paginas publicas compila. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const RAIZ = path.join(__dirname, '..');

test('scripts inline das paginas publicas compilam sem erro de sintaxe', () => {
  const dir = path.join(RAIZ, 'public');
  let total = 0;
  for (const nome of fs.readdirSync(dir).filter(n => n.endsWith('.html')).sort()) {
    const html = fs.readFileSync(path.join(dir, nome), 'utf8');
    const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
    scripts.forEach((m, i) => {
      if (!m[1].trim()) return;
      total++;
      assert.doesNotThrow(
        () => new vm.Script(m[1], { filename: `${nome}#script${i}` }),
        `${nome} script ${i} com erro de sintaxe derruba a tela`,
      );
    });
  }
  assert.ok(total >= 15, `scripts conferidos: ${total}`);
});
