'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'public/dashboard.html'), 'utf8');

test('layout padrao: formularios de todos os segmentos alinhados', () => {
  assert.match(html, /Padrao visual de formularios — todos os segmentos e ERPs/);
  assert.match(html, /#content \.form-grid,#content \.seg-corp-form-grid\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(min\(230px,100%\),1fr\)\);gap:16px 18px;align-items:stretch\}/);
  assert.match(html, /#content \.form-group\{display:flex;flex-direction:column;min-width:0;height:100%\}/);
  assert.match(html, /#content \.form-group>input[^{]+\{margin-top:auto\}/);
  assert.match(html, /#content input:not\(\[type=checkbox\]\)[^{]+\{min-height:44px/);
  assert.match(html, /#content \.btn\{min-height:42px/);
  assert.match(html, /#content \.form-actions\{display:flex;justify-content:flex-end;gap:10px/);
  assert.match(html, /@media\(max-width:600px\)\{[\s\S]*?#content \.form-grid,#content \.seg-corp-form-grid,#content \.grid-2,#content \.grid-3,\.modal \.form-grid\{grid-template-columns:1fr\}/);
  assert.match(html, /\.cobranca-form-grid\{display:grid;grid-template-columns:repeat\(3/);
  assert.match(html, /\.wms-pagina\{max-width:1280px/);
  assert.match(html, /const rotCompleto=rotulo/);
  assert.ok(!html.includes('Movimentação — referências (cobrança/NF/etiqueta/conferência'), 'rotulo faturamento abreviado');
  assert.ok(!html.includes('Matrícula de quem autoriza (deixe em branco'), 'rotulo principal abreviado');
});
