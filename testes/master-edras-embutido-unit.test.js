const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(
  path.join(__dirname, '..', 'public', 'dashboard.html'), 'utf8');

test('scripts inline do dashboard continuam validos', () => {
  let n = 0;
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    new vm.Script(m[1]);
    n++;
  }
  assert.ok(n > 0);
});

test('botao EDRAS nasce oculto e so aparece para o Master', () => {
  assert.match(html, /id="btnMasterEdras" class="[^"]*\bhidden\b/);
  assert.ok(html.includes('onclick="abrirEdrasMaster()"'));
  assert.ok(html.includes(
    "btnEdras.classList.toggle('hidden', !(currentUser && currentUser.master))"));
});

test('painel embutido abre o EDRAS no dashboard, com nova aba e fechar', () => {
  assert.ok(html.includes('function abrirEdrasMaster()'));
  assert.ok(html.includes('if(!(currentUser && currentUser.master)) return;'));
  assert.ok(html.includes('https://sistemaedras.onrender.com/entrar'));
  assert.ok(html.includes('<iframe title="EDRAS 360"'));
  assert.ok(html.includes('Abrir em nova aba'));
  assert.ok(html.includes('Fechar e voltar ao dashboard'));
  assert.ok(html.includes("ev.key === 'Escape'"));
});
