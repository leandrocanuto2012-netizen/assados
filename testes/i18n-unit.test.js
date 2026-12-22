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
  // 15 telas atuais: as 10 stubs mortas (dre, balanco, edras-roi etc.)
  // foram apagadas na limpeza aprovada pelo dono; o que importa é que
  // TODA tela existente tenha notranslate (loop abaixo).
  assert.ok(telas.length >= 15, 'esperava 15+ telas, achei ' + telas.length);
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
    'Plano depois do piloto grátis (pode trocar depois)', // f00f1e5: piloto, não '30 dias'
    'Você está sem conexão', 'Tentar novamente', 'Painel', 'Assinatura',
    'Cadastrada em', 'Participe do piloto grátis' // link 'Voltar' removido a pedido (0d1f795)
  ]) {
    assert.ok(js.includes("['" + chave + "'"), 'falta no dicionário: ' + chave);
  }
});

test('sem preços de plano nas superfícies públicas nem no dicionário', () => {
  // README fora: é doc interna e registra a proposta do piloto aprovada
  // (R$ 149,90/mês de fundador, pedido do Leandro em 1f62bfb); vitrine
  // pública continua sem preço.
  for (const tela of ['public/erp.html', 'public/criar-conta.html',
    'public/termo-adesao.html', 'public/pwa.js', 'public/i18n.js']) {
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

test('login sem link voltar/loja do Assados (removido a pedido do Leandro)', () => {
  const login = ler('public/login.html');
  // 0d1f795: 'Voltar para o site/loja' riscado pelo Leandro — não recriar.
  assert.ok(!login.includes('linkVoltarSite'));
  assert.ok(!login.includes('← Voltar para o site'));
  assert.ok(!login.includes('href="/site.html"'));
  assert.ok(!login.includes('/loja/'));
  assert.ok(login.includes('href="/erp.html"')); // Conheça o LcA-ERP
  assert.ok(login.includes('href="/criar-conta.html"')); // piloto grátis
});

test('horário do cadastro usa o criado_em real em America/Sao_Paulo', () => {
  // Só o dashboard: login não lista empresas desde 09ed141 (número/nome
  // + confirmação), então não exibe cadastro; painel exibe o criado_em.
  for (const tela of ['public/dashboard.html']) {
    const html = ler(tela);
    assert.ok(html.includes("timeZone:'America/Sao_Paulo'"), tela);
    assert.ok(html.includes('dataHoraCadastroEmpresa'), tela);
  }
  const servidor = ler('server-supabase.js');
  assert.match(servidor, /criado_em: empresa\.criado_em \|\| null/);
});
