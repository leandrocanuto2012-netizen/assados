'use strict';
// Vazamento GERENTE generico (Leandro, 2026-12-28): GERENTE das
// empresas 22 (acougue) e 38 (comercio geral) retornava 82 telas,
// incluindo 'padaria' + 5 pad-estoque-* fora da padaria. Causa: as
// telas legadas pad-* estavam hardcoded na lista do gerente e fora do
// mapa MODULOS_POR_SEGMENTO, entao o filtro de outro segmento (84d5461b)
// nao as enxergava. Regra: tela de segmento so do segmento da empresa,
// para todo papel generico; gerente da padaria (empresa 24) mantem
// pad-*; empresa 1 legada sem segmento (Casa de Assados) mantem.
const assert = require('assert');
const permissoes = require('../permissoes');

const TODOS = new Set(Object.values(permissoes.MODULOS_POR_SEGMENTO).flat());
const PAD = permissoes.MODULOS_POR_SEGMENTO.padaria;
assert.ok(PAD.includes('padaria') && PAD.includes('pad-estoque-geral')
  && PAD.includes('pad-estoque-consumo') && PAD.includes('pad-fornadas'),
  'mapa padaria precisa registrar aba + estoques pad-*');

function modulos(role, empresaId, segmento, extra) {
  return permissoes.modulosDoUsuario(
    { role, nivel_permissao: 5, empresa_id: empresaId, empresa_segmento: segmento, ...(extra || {}) }, []);
}
function outroSegmento(m, segmento) {
  const proprios = new Set(permissoes.MODULOS_POR_SEGMENTO[segmento] || []);
  return [...m].filter(x => TODOS.has(x) && !proprios.has(x));
}

// Empresas do achado: 22 acougue e 38 comercio geral, sem pad-*.
for (const [empresa, segmento] of [[22, 'acougue'], [38, 'geral']]) {
  const ger = modulos('gerente', empresa, segmento);
  assert.deepStrictEqual([...ger].filter(x => x === 'padaria' || x.startsWith('pad-')), [],
    'gerente empresa ' + empresa + ' vazou pad-*');
  assert.deepStrictEqual(outroSegmento(ger, segmento), [], 'gerente ' + segmento + ' vazou outro segmento');
  assert.ok(ger.size < 82, 'gerente ' + segmento + ' segue com ' + ger.size + ' telas (era 82)');
  assert.ok(ger.has('caixa') && ger.has('contas') && ger.has('estoque'), 'gerente ' + segmento + ' perdeu o nucleo');
}
// Gerente acompanha o proprio segmento (acougue ve aco-*, geral ve ger-*).
assert.ok(modulos('gerente', 22, 'acougue').has('aco-cortes'));
assert.ok(modulos('gerente', 38, 'geral').has('ger-servicos'));

// Gerente da padaria (empresa 24) mantem todas as telas pad-*.
const gerPad = modulos('gerente', 24, 'padaria');
for (const tela of PAD) assert.ok(gerPad.has(tela), 'gerente padaria perdeu ' + tela);
assert.deepStrictEqual(outroSegmento(gerPad, 'padaria'), []);

// Empresa 1 legada sem segmento (Casa de Assados): gerente mantem pad-*.
const gerCasa = modulos('gerente', 1, '');
assert.ok(gerCasa.has('padaria') && gerCasa.has('pad-estoque-balcao'), 'gerente empresa 1 perdeu padaria');
// Empresa nova sem segmento: generico nao recebe tela de segmento.
const gerSemSeg = modulos('gerente', 99, '');
assert.deepStrictEqual([...gerSemSeg].filter(x => TODOS.has(x)), [], 'gerente sem segmento vazou');

// Varredura: todo papel generico x todo segmento, zero tela alheia.
for (const role of ['gerente', 'supervisor', 'financeiro', 'rh', 'caixa', 'vendedor', 'atendente', 'operador', 'producao', 'estoquista']) {
  for (const segmento of Object.keys(permissoes.MODULOS_POR_SEGMENTO)) {
    const m = modulos(role, 99, segmento);
    assert.deepStrictEqual(outroSegmento(m, segmento), [], role + ' em ' + segmento + ' vazou');
  }
}
// Supervisor da seguranca mantem seg-*; fora dela, nao.
assert.ok(modulos('supervisor', 34, 'seguranca_corporativa').has('seg-monitoria'));
assert.ok(!modulos('supervisor', 22, 'acougue').has('seg-monitoria'));

// Extra liberado pelo ADM nao traz tela de outro segmento (incl. pad-*).
const gerExtra = modulos('gerente', 22, 'acougue',
  { modulos_extras: ['pad-estoque-geral', 'pad-estoque-consumo', 'barb-agenda', 'salao-agenda', 'estoque'] });
assert.ok(!gerExtra.has('pad-estoque-geral') && !gerExtra.has('pad-estoque-consumo')
  && !gerExtra.has('barb-agenda') && !gerExtra.has('salao-agenda') && gerExtra.has('estoque'),
  'extra ADM trouxe outro segmento');
// Extra do proprio segmento entra.
assert.ok(modulos('gerente', 24, 'padaria', { modulos_extras: ['pad-estoque-consumo'] }).has('pad-estoque-consumo'));

// Funcoes especificas intactas: padeiro/atendente balcao mantem padaria
// operacional sem ganhar estoque geral; gerente-salao/barbearia so o dele.
const padeiro = modulos('padeiro', 24, 'padaria');
assert.ok(padeiro.has('pad-fornadas') && !padeiro.has('pad-estoque-geral'), 'padeiro mudou');
const gerSalao = modulos('gerente-salao', 45, 'salao');
assert.ok(gerSalao.has('salao-agenda') && !gerSalao.has('pad-estoque-geral') && !gerSalao.has('barb-agenda'));
const gerBarb = modulos('gerente-barbearia', 44, 'barbearia');
assert.ok(gerBarb.has('barb-agenda') && !gerBarb.has('pad-estoque-geral') && !gerBarb.has('salao-agenda'));

console.log('vazamento-gerente-generico.test.js OK — gerente generico sem pad-* fora da padaria');
