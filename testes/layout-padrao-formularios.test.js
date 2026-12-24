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

test('guia Relatorios: passos alinhados, mesma altura, catalogo uniforme, celular 1 coluna', () => {
  // pagina no padrao WMS/cobrancas, sem campo solto fora da grade
  assert.match(html, /\.rel-pagina\{max-width:1280px;margin:0 auto\}/);
  assert.match(html, /\.rel-pagina \.card\{padding:22px 24px/);
  const guia = html.slice(html.indexOf('function renderRelatorios'), html.indexOf('function atualizarFiltrosRelatorios'));
  assert.match(guia, /class="rel-pagina"/);
  assert.ok(!guia.includes('class="form" style="align-items:end"'), 'sem formulario solto sem grade');
  assert.ok(!guia.includes('class="actions"'), 'sem botoes soltos sem alinhamento');
  // fluxo tipo -> periodo -> formato em passos numerados na mesma orientacao
  assert.match(guia, /rel-passo-titulo"><span>1<\/span> Tipo de relatório/);
  assert.match(guia, /rel-passo-titulo"><span>2<\/span> Período e filtros/);
  assert.match(guia, /rel-passo-titulo"><span>3<\/span> Formato do relatório/);
  // todo campo em form-group dentro da grade, label em cima na mesma orientacao
  for (const id of ['relTipo','relDe','relAte','relStatus','relBusca','relConta','relOrigem','relFormato']) {
    assert.match(guia, new RegExp('class="form-group"[^>]*><label for="' + id + '"'), id + ' em form-group com label');
  }
  assert.match(html, /\.rel-grade\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\);gap:16px 18px;align-items:stretch\}/);
  assert.match(html, /\.rel-grade input,\.rel-grade select\{width:100%;min-height:46px/);
  assert.match(html, /\.rel-periodo-botoes \.btn,\.rel-acoes \.btn\{min-height:46px/, 'botoes na mesma altura dos campos');
  assert.match(html, /\.rel-formato-linha\{display:grid;grid-template-columns:minmax\(0,1fr\) auto;gap:16px 18px;align-items:end\}/, 'formato e Gerar alinhados pela base');
  // De/Ate lado a lado no mesmo nivel, periodo rapido em linha propria
  assert.ok(guia.indexOf('id="relDe"') < guia.indexOf('id="relAte"'));
  assert.match(guia, /rel-periodo-rapido/);
  // catalogo em cartoes uniformes agrupados por area, sincronizado com o select
  assert.match(html, /\.rel-cartoes\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\);gap:12px;align-items:stretch\}/);
  assert.match(html, /\.rel-cartao\{display:flex;flex-direction:column;align-items:flex-start;gap:4px;height:100%;min-height:84px/);
  assert.match(html, /\.rel-cartao\.ativo\{/);
  assert.match(guia, /class="rel-area"/); assert.match(guia, /escolherTipoRelatorio/);
  assert.match(html, /function escolherTipoRelatorio\(id\)/);
  // resultado com respiro e tabela no padrao, sem corte
  assert.match(html, /\.rel-resultado-card \.tablewrap\{overflow-x:auto/);
  assert.match(html, /relResultado[\s\S]*?table class="data-table"/);
  // celular: 1 coluna, botoes inteiros, nada apertado
  assert.match(html, /@media\(max-width:600px\)\{[\s\S]*?\.rel-grade,\.rel-cartoes\{grid-template-columns:1fr\}/);
  assert.match(html, /\.rel-acoes\{flex-direction:column;align-items:stretch\}/);
});
