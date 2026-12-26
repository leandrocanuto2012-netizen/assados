'use strict';
// Vazamento de modulos (Leandro, 2026-12-26): FINANCEIRO retornava 252
// telas (todos os segmentos) e GERENTE da Veterinaria 326. Regra: tela
// de segmento so entra se for o segmento da empresa do usuario;
// financeiro/gerente genericos acompanham o proprio segmento.
const assert = require('assert');
const permissoes = require('../permissoes');
const usuariosPadrao = require('../server-supabase2/rotas/usuarios-padrao');

const TODOS = new Set(Object.values(permissoes.MODULOS_POR_SEGMENTO).flat());
function telasOutroSegmento(modulos, segmento) {
  const proprios = new Set(permissoes.MODULOS_POR_SEGMENTO[segmento] || []);
  return [...modulos].filter(m => TODOS.has(m) && !proprios.has(m));
}

// Financeiro de cada segmento: so telas financeiras + proprio segmento.
for (const segmento of Object.keys(permissoes.MODULOS_POR_SEGMENTO)) {
  const fin = permissoes.modulosDoUsuario(
    { role: 'financeiro', nivel_permissao: 4, empresa_id: 99, empresa_segmento: segmento }, []);
  assert.deepStrictEqual(telasOutroSegmento(fin, segmento), [], 'financeiro ' + segmento + ' vazou');
  assert.ok(fin.has('contas') && fin.has('tesouraria') && fin.has('financeiro'), 'financeiro ' + segmento + ' perdeu o nucleo');
  assert.ok(fin.size < 60, 'financeiro ' + segmento + ' com ' + fin.size + ' telas');
}
// Financeiro acompanha o financeiro do proprio segmento.
const finLava = permissoes.modulosDoUsuario({ role: 'financeiro', nivel_permissao: 4, empresa_id: 15, empresa_segmento: 'lava_car' }, []);
assert.ok(finLava.has('lav-vendas') && finLava.has('lav-comissoes') && !finLava.has('edu-mensalidades') && !finLava.has('motel-vendas'));
const finEscola = permissoes.modulosDoUsuario({ role: 'financeiro', nivel_permissao: 4, empresa_id: 8, empresa_segmento: 'educacao' }, []);
assert.ok(finEscola.has('edu-mensalidades') && !finEscola.has('lav-vendas'));

// Gerente generico idem; gerente da veterinaria tem papel proprio.
const gerVetGenerico = permissoes.modulosDoUsuario({ role: 'gerente', nivel_permissao: 5, empresa_id: 10, empresa_segmento: 'veterinaria' }, []);
assert.deepStrictEqual(telasOutroSegmento(gerVetGenerico, 'veterinaria'), [], 'gerente generico vet vazou');
assert.ok(gerVetGenerico.has('vet-pets') && gerVetGenerico.size < 120, 'gerente vet ' + gerVetGenerico.size);
const gerVet = permissoes.modulosDoUsuario({ role: 'gerente-veterinaria', nivel_permissao: 5, empresa_id: 10, empresa_segmento: 'veterinaria' }, []);
assert.deepStrictEqual(telasOutroSegmento(gerVet, 'veterinaria'), []);
assert.ok(gerVet.has('vet-prontuario') && gerVet.has('contas') && gerVet.size < 60, 'gerente-veterinaria ' + gerVet.size);

// Sem segmento conhecido, generico nao recebe tela de segmento.
for (const role of ['financeiro', 'gerente', 'supervisor']) {
  const m = permissoes.modulosDoUsuario({ role, nivel_permissao: 5, empresa_id: 99 }, []);
  assert.deepStrictEqual([...m].filter(x => TODOS.has(x)), [], role + ' sem segmento vazou');
}
// Papel especifico sem segmento informado mantem as telas dele.
const lavador = permissoes.modulosDoUsuario({ role: 'lavador', nivel_permissao: 2, empresa_id: 15 }, []);
assert.ok(lavador.has('lav-patio') && !lavador.has('contas'));
// Extra liberado pelo ADM nao traz tela de outro segmento.
const finExtra = permissoes.modulosDoUsuario(
  { role: 'financeiro', nivel_permissao: 4, empresa_id: 15, empresa_segmento: 'lava_car', modulos_extras: ['edu-mensalidades', 'estoque'] }, []);
assert.ok(!finExtra.has('edu-mensalidades') && finExtra.has('estoque'));

// Catalogo veterinaria usa papel proprio; legado pre-cadastro migra.
const catalogoVet = usuariosPadrao.catalogoDoSegmento('veterinaria');
assert.strictEqual(catalogoVet[0].role, 'gerente-veterinaria');
function ctxTeste(DB) {
  let seq = 2000;
  return { DB, nextId: () => ++seq, hashSenha: s => 'hash:' + s,
    agora: () => '2026-12-26T12:00:00.000Z', hoje: () => '2026-12-26',
    unidadeMatrizId: 7, emailDe: (nome, matricula) => matricula.toLowerCase() + '@empresa.teste' };
}
const DB = { cargos: [], funcionarios: [
  { id: 1, empresa_id: 10, matricula: 'GERENTE', nome: 'Gerente (pré-cadastrado)', cargo: 'Gerente', role: 'gerente', nivel_permissao: 5, status: 'PRE_CADASTRO' }
] };
const r = usuariosPadrao.garantirUsuariosPadrao(ctxTeste(DB), { empresaId: 10, segmento: 'veterinaria', senhaInicial: null });
assert.strictEqual(r.conflitos.length, 0, 'legado gerente vet nao vira conflito');
assert.strictEqual(DB.funcionarios[0].role, 'gerente-veterinaria', 'pre-cadastro legado migra papel');
assert.ok(!r.criados.some(c => c.role === 'gerente-veterinaria'), 'nao duplica gerente vet');
// Pessoa real (ATIVO) com papel generico nao e alterada.
const DB2 = { cargos: [], funcionarios: [
  { id: 1, empresa_id: 10, matricula: 'GERENTE', nome: 'Gerente Real', cargo: 'Gerente', role: 'gerente', nivel_permissao: 5, status: 'ATIVO' }
] };
usuariosPadrao.garantirUsuariosPadrao(ctxTeste(DB2), { empresaId: 10, segmento: 'veterinaria', senhaInicial: null });
assert.strictEqual(DB2.funcionarios[0].role, 'gerente', 'usuario real nao e tocado');

console.log('vazamento-modulos-segmento.test.js OK — financeiro/gerente so proprio segmento');
