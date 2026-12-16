'use strict';
/**
 * Idiomas PT/EN/ES — proteção contra retradução do Chrome (notranslate)
 * em todas as telas e no seletor, lacunas das telas principais no
 * dicionário e superfícies públicas sem preços de plano.
 * Executar: node --test testes/i18n-unit.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');

test('todas as telas têm notranslate (meta + html translate=no)', () => {
  const telas = fs.readdirSync(path.join(raiz, 'public'))
    .filter((f) => f.endsWith('.html')).map((f) => 'public/' + f);
  telas.push('site.html'); // loja
  assert.ok(telas.length >= 22, 'esperava 22+ telas, achei ' + telas.length);
  for (const tela of telas) {
    const html = ler(tela);
    assert.match(html, /<meta name="google" content="notranslate">/, tela + ' sem meta notranslate');
    assert.match(html, /<html[^>]*translate="no"/, tela + ' sem translate=no');
    assert.match(html, /<html[^>]*class="[^"]*notranslate/, tela + ' sem classe notranslate');
  }
});

test('seletor PT/EN/ES protegido e i18n reforça a proteção', () => {
  const js = ler('public/i18n.js');
  assert.match(js, /caixa\.className = 'notranslate'/);
  assert.match(js, /caixa\.setAttribute\('translate', 'no'\)/);
  assert.match(js, /protegerContraRetraducao/);
  assert.match(js, /\['pt', 'PT'\], \['en', 'EN'\], \['es', 'ES'\]/);
});

test('lacunas das telas principais estão no dicionário', () => {
  const js = ler('public/i18n.js');
  for (const chave of [
    'Notas fiscais', 'Autopeças e mecânica', 'Falar no WhatsApp',
    'Código do app, do e-mail ou de recuperação',
    'Plano depois dos 30 dias grátis (pode trocar depois)',
    'Você está sem conexão', 'Tentar novamente', 'Painel', 'Assinatura',
    'Cadastrada em', '← Voltar para o site'
  ]) {
    assert.ok(js.includes("['" + chave + "'"), 'falta no dicionário: ' + chave);
  }
});

test('sem preços de plano nas superfícies públicas nem no dicionário', () => {
  for (const tela of ['public/erp.html', 'public/criar-conta.html',
    'public/termo-adesao.html', 'public/pwa.js', 'public/i18n.js', 'README.md']) {
    const conteudo = ler(tela);
    assert.ok(!conteudo.includes('79,90'), tela + ' ainda exibe preço de plano');
    assert.ok(!conteudo.includes('149,90'), tela + ' ainda exibe preço de plano');
    assert.ok(!conteudo.includes('79.90'), tela + ' ainda exibe preço de plano');
    assert.ok(!conteudo.includes('149.90'), tela + ' ainda exibe preço de plano');
  }
  const erp = ler('public/erp.html');
  assert.ok(erp.includes('Plano a definir com a equipe'));
  assert.ok(erp.includes('Projeto piloto: Assados Nobre'));
  assert.ok(erp.includes('Ecossistema LcAdvisory'));
});

test('voltar do login vai para o site comercial, nunca para a loja do Assados', () => {
  const login = ler('public/login.html');
  assert.ok(login.includes('id="linkVoltarSite" href="/erp.html"'));
  assert.ok(!login.includes('<a class="link-voltar" href="/site.html">'));
  assert.match(login, /empresaId===1/);
  assert.match(login, /'\/loja\/'\+empresaId/);
});

test('horário do cadastro usa o criado_em real em America/Sao_Paulo', () => {
  for (const tela of ['public/login.html', 'public/dashboard.html']) {
    const html = ler(tela);
    assert.ok(html.includes("timeZone:'America/Sao_Paulo'"), tela);
    assert.ok(html.includes('dataHoraCadastroEmpresa'), tela);
  }
  const servidor = ler('server-supabase.js');
  assert.match(servidor, /criado_em: empresa\.criado_em \|\| null/);
});
