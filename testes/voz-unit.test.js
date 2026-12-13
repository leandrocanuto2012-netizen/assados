'use strict';
/**
 * Operação por voz (public/voz.js) — parser de comandos, busca de
 * filial/produto/cliente, fallback sem suporte, confirmação de escrita
 * e fluxo do comunicado às filiais (prévia, cancelar não envia,
 * confirmar envia uma vez e só a partir da prévia).
 * Executar: node --test testes/voz-unit.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const voz = require('../public/voz.js');

const TELAS = [
  { view: 'dashboard', rotulo: 'Visão Geral' },
  { view: 'caixa', rotulo: 'Caixa / PDV' },
  { view: 'estoque', rotulo: 'Estoque' },
  { view: 'produtos', rotulo: 'Produtos' },
  { view: 'clientes', rotulo: 'Clientes + Fidelidade' },
  { view: 'contas', rotulo: 'Contas a Pagar/Receber' },
  { view: 'unidades', rotulo: 'Unidades (Matriz/Filial)' },
  { view: 'vendas', rotulo: 'Vendas' },
  { view: 'financeiro', rotulo: 'Financeiro & Fornecedores' },
  { view: 'fluxo-caixa', rotulo: 'Fluxo de Caixa Futuro' }
];

const UNIDADES = [
  { id: 1, nome: 'Matriz Centro', tipo: 'matriz', cidade: 'São José dos Pinhais - PR', ativo: true },
  { id: 2, nome: 'Filial Curitiba', tipo: 'filial', cidade: 'Curitiba - PR', ativo: true },
  { id: 3, nome: 'Filial Curitiba Norte', tipo: 'filial', cidade: 'Curitiba - PR', ativo: true },
  { id: 4, nome: 'Filial Pinhais', tipo: 'filial', cidade: 'Pinhais - PR', ativo: false }
];

test('navegação: abrir tela pelo nome, sinônimo e só o nome', () => {
  assert.deepEqual(voz.analisarComando('abrir estoque', TELAS),
    { tipo: 'abrir', view: 'estoque', rotulo: 'Estoque' });
  assert.equal(voz.analisarComando('ir para contas a pagar', TELAS).view, 'contas');
  assert.equal(voz.analisarComando('produtos', TELAS).view, 'produtos');
  assert.equal(voz.analisarComando('abre o caixa', TELAS).view, 'caixa');
  assert.equal(voz.analisarComando('abrir início', TELAS).view, 'dashboard');
  assert.equal(voz.analisarComando('mostrar filiais', TELAS).view, 'unidades');
  assert.equal(voz.analisarComando('Por favor, abrir vendas', TELAS).view, 'vendas');
});

test('navegação: tela fora do menu do usuário não abre (permissão)', () => {
  const telasFuncionario = TELAS.filter(t => t.view !== 'financeiro');
  assert.equal(voz.analisarComando('abrir financeiro', telasFuncionario).tipo, 'desconhecido');
});

test('comandos básicos: voltar, parar, ajuda, resumo, confirmar/cancelar', () => {
  assert.equal(voz.analisarComando('voltar', TELAS).tipo, 'voltar');
  assert.equal(voz.analisarComando('parar', TELAS).tipo, 'parar');
  assert.equal(voz.analisarComando('ajuda', TELAS).tipo, 'ajuda');
  assert.equal(voz.analisarComando('ler resumo', TELAS).tipo, 'resumo');
  assert.equal(voz.analisarComando('resumo da tela', TELAS).tipo, 'resumo');
  assert.equal(voz.analisarComando('confirmar', TELAS).tipo, 'confirmar');
  assert.equal(voz.analisarComando('cancelar', TELAS).tipo, 'cancelar');
});

test('buscar filial por nome, cidade e código (exemplo do usuário)', () => {
  assert.deepEqual(voz.analisarComando('achar filial Curitiba', TELAS),
    { tipo: 'buscar-filial', termo: 'curitiba' });
  assert.equal(voz.analisarComando('buscar unidade Pinhais', TELAS).tipo, 'buscar-filial');
  // nome exato vence; cidade com duas filiais devolve as duas (perguntar qual)
  assert.deepEqual(voz.encontrarFiliais('Filial Curitiba', UNIDADES).map(u => u.id), [2, 3]);
  assert.deepEqual(voz.encontrarFiliais('curitiba', UNIDADES).map(u => u.id), [2, 3]);
  assert.deepEqual(voz.encontrarFiliais('pinhais', UNIDADES).map(u => u.id), [4, 1]);
  assert.deepEqual(voz.encontrarFiliais('3', UNIDADES).map(u => u.id), [3]);
  assert.deepEqual(voz.encontrarFiliais('matriz', UNIDADES).map(u => u.id), [1]);
  assert.deepEqual(voz.encontrarFiliais('Londrina', UNIDADES), []);
});

test('buscar produto e cliente', () => {
  assert.deepEqual(voz.analisarComando('buscar produto frango assado', TELAS),
    { tipo: 'buscar-produto', termo: 'frango assado' });
  assert.deepEqual(voz.analisarComando('achar cliente Maria', TELAS),
    { tipo: 'buscar-cliente', termo: 'maria' });
  const produtos = [{ id: 1, nome: 'Frango Assado', sku: 'FRG-1' }, { id: 2, nome: 'Costela', sku: 'CST-1' }];
  assert.deepEqual(voz.encontrarItens('frango', produtos, ['nome', 'sku']).map(p => p.id), [1]);
  assert.deepEqual(voz.encontrarItens('xyz', produtos, ['nome', 'sku']), []);
});

test('escolha por ordinal quando há opções pendentes', () => {
  assert.deepEqual(voz.analisarComando('a primeira', TELAS), { tipo: 'escolha', indice: 0 });
  assert.deepEqual(voz.analisarComando('segunda', TELAS), { tipo: 'escolha', indice: 1 });
  assert.deepEqual(voz.analisarComando('número 3', TELAS), { tipo: 'escolha', indice: 2 });
});

test('escrita exige confirmação e nunca é navegação direta', () => {
  for (const fala of ['excluir produto frango', 'salvar cliente', 'fechar caixa', 'lançar conta']) {
    const cmd = voz.analisarComando(fala, TELAS);
    assert.equal(cmd.tipo, 'escrita', fala);
    assert.equal(voz.comandoExigeConfirmacao(cmd), true, fala);
  }
  assert.equal(voz.comandoExigeConfirmacao(voz.analisarComando('abrir estoque', TELAS)), false);
});

test('comunicado às filiais: com e sem destino específico', () => {
  assert.deepEqual(voz.analisarComando('fazer comunicado às filiais', TELAS),
    { tipo: 'comunicado', destinoTermo: null });
  assert.deepEqual(voz.analisarComando('comunicado para a filial Curitiba', TELAS),
    { tipo: 'comunicado', destinoTermo: 'curitiba' });
  assert.deepEqual(voz.analisarComando('avisar as filiais', TELAS),
    { tipo: 'comunicado', destinoTermo: null });
  assert.equal(voz.comandoExigeConfirmacao(voz.analisarComando('fazer comunicado às filiais', TELAS)), true);
});

test('comando não entendido e vazio respondem como desconhecido', () => {
  assert.equal(voz.analisarComando('qual é a previsão do tempo', TELAS).tipo, 'desconhecido');
  assert.equal(voz.analisarComando('', TELAS).tipo, 'desconhecido');
  assert.equal(voz.analisarComando(null, TELAS).tipo, 'desconhecido');
});

test('fallback sem suporte: detecção e idioma', () => {
  assert.deepEqual(voz.suporteVoz({}), { reconhecimento: false, sintese: false });
  assert.deepEqual(voz.suporteVoz({ webkitSpeechRecognition: function () {}, speechSynthesis: {}, SpeechSynthesisUtterance: function () {} }),
    { reconhecimento: true, sintese: true });
  assert.deepEqual(voz.idiomaVoz(null, null), { codigo: 'pt', locale: 'pt-BR' });
  assert.deepEqual(voz.idiomaVoz('en', null), { codigo: 'en', locale: 'en-US' });
  assert.deepEqual(voz.idiomaVoz('en', 'es'), { codigo: 'es', locale: 'es-ES' });
  assert.deepEqual(voz.idiomaVoz('xx', 'yy'), { codigo: 'pt', locale: 'pt-BR' });
});

test('prévia do comunicado valida título, texto e destinatários', () => {
  const ok = voz.montarPreviaComunicado({
    titulo: 'Inventário sábado', mensagem: 'Contagem às 8h.',
    destinatarios: [UNIDADES[1], UNIDADES[3]]
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.destinatarios.map(d => d.unidade_id), [2, 4]);
  assert.equal(voz.montarPreviaComunicado({ titulo: '', mensagem: 'x', destinatarios: [UNIDADES[1]] }).ok, false);
  assert.equal(voz.montarPreviaComunicado({ titulo: 'x', mensagem: '', destinatarios: [UNIDADES[1]] }).ok, false);
  assert.equal(voz.montarPreviaComunicado({ titulo: 'x', mensagem: 'y', destinatarios: [] }).ok, false);
});

test('fluxo do comunicado: cancelar não envia; confirmar envia uma vez', async () => {
  let envios = 0;
  const enviar = async (previa) => { envios++; return { sucesso: true, previa }; };
  const dados = { titulo: 'Aviso', mensagem: 'Texto', destinatarios: [UNIDADES[1]] };

  // Confirmar sem prévia não envia.
  const f1 = voz.criarFluxoComunicado(enviar);
  assert.equal((await f1.confirmar()).sucesso, false);
  assert.equal(envios, 0);

  // Prévia -> cancelar -> confirmar não envia nada.
  const f2 = voz.criarFluxoComunicado(enviar);
  assert.equal(f2.mostrarPrevia(dados).ok, true);
  assert.equal(f2.estado(), 'previa');
  assert.equal(f2.cancelar(), true);
  assert.equal((await f2.confirmar()).sucesso, false);
  assert.equal(envios, 0);

  // Prévia -> confirmar envia exatamente uma vez; repetir não duplica.
  const f3 = voz.criarFluxoComunicado(enviar);
  f3.mostrarPrevia(dados);
  const r = await f3.confirmar();
  assert.equal(r.sucesso, true);
  assert.equal(f3.estado(), 'enviado');
  assert.equal(envios, 1);
  assert.equal((await f3.confirmar()).sucesso, false);
  assert.equal(envios, 1);
  assert.equal(f3.cancelar(), false);
});

test('fluxo do comunicado: falha no envio volta para a prévia', async () => {
  const fluxo = voz.criarFluxoComunicado(async () => ({ sucesso: false, erro: 'sem rede' }));
  fluxo.mostrarPrevia({ titulo: 'Aviso', mensagem: 'Texto', destinatarios: [UNIDADES[1]] });
  const r = await fluxo.confirmar();
  assert.equal(r.sucesso, false);
  assert.equal(fluxo.estado(), 'previa');
});

test('matriz de erros: silêncio, ruído, desconhecido e ambiguidade', () => {
  // Vazio/silêncio e ruído incompreensível nunca viram ação.
  for (const fala of ['', '   ', null, undefined, 'blablabla xyz', 'ããã hmm']) {
    const cmd = voz.analisarComando(fala, TELAS);
    assert.equal(cmd.tipo, 'desconhecido', JSON.stringify(fala));
    assert.equal(voz.comandoExigeConfirmacao(cmd), false);
  }
  // Várias correspondências de tela com o mesmo nome: pergunta qual.
  const telasIguais = [
    { view: 'rel-a', rotulo: 'Relatórios' },
    { view: 'rel-b', rotulo: 'Relatórios' }
  ];
  const ambiguo = voz.analisarComando('abrir relatórios', telasIguais);
  assert.equal(ambiguo.tipo, 'ambiguo');
  assert.equal(ambiguo.opcoes.length, 2);
  // Inexistentes: busca vazia, sem inventar resultado.
  assert.deepEqual(voz.encontrarFiliais('Manaus', UNIDADES), []);
  assert.deepEqual(voz.encontrarItens('nada-aqui', [{ id: 1, nome: 'Frango' }], ['nome']), []);
});

test('matriz de erros: mensagens claras em português (tela e voz)', () => {
  const pt = voz.TEXTOS.pt;
  for (const chave of ['silencio', 'naoEntendi', 'nenhumaFilial', 'nenhumProduto',
    'nenhumCliente', 'semPermissao', 'semSuporte', 'redeFora', 'semMicrofone',
    'erroConsulta', 'cancelado', 'qualDelas', 'escritaAviso']) {
    assert.ok(pt[chave] && pt[chave].length > 10, chave);
  }
  assert.match(pt.semPermissao, /[Mm]icrofone/);
  assert.match(pt.redeFora, /[Rr]ede/);
  assert.match(pt.erroConsulta, /Nada foi alterado/);
  assert.ok(voz.EXEMPLOS.includes('achar filial Curitiba'));
  assert.ok(voz.EXEMPLOS.includes('fazer comunicado às filiais'));
});
