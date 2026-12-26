'use strict';
// Usuarios pre-cadastrados por funcao (2026-12-26): catalogo de todos
// os segmentos, idempotencia, conflito sem sobrescrever, senha
// temporaria com troca obrigatoria e permissao extra/bloqueio.
const assert = require('assert');
const usuariosPadrao = require('../server-supabase2/rotas/usuarios-padrao');
const permissoes = require('../permissoes');

const SEGMENTOS = ['acougue','mercearia','padaria','restaurante','vestuario','autopecas',
  'farmacia','papelaria','eletronicos','moveis','pizzaria','hospital','seguranca_corporativa',
  'igrejas','condominios','imobiliaria','logistica_armazens','educacao','veterinaria',
  'loja_departamentos','lava_car','mecanica','resort','estacionamento','fast_food','motel',
  'academia','locadora_veiculos','vendedora_veiculos','geral'];

// Todo segmento tem funcoes, sem matricula/papel duplicado dentro dele
// e sem papel de cliente/aluno (nao e funcao da equipe).
for (const segmento of SEGMENTOS) {
  const catalogo = usuariosPadrao.catalogoDoSegmento(segmento);
  assert.ok(catalogo.length >= 5, segmento + ' sem funcoes suficientes');
  assert.strictEqual(new Set(catalogo.map(f => f.matricula)).size, catalogo.length, segmento + ' matricula duplicada');
  assert.strictEqual(new Set(catalogo.map(f => f.role)).size, catalogo.length, segmento + ' papel duplicado');
  for (const f of catalogo) {
    assert.ok(!/cliente|aluno|responsavel|tutor|hospede/.test(f.role), segmento + ' papel de cliente no catalogo: ' + f.role);
    assert.ok(f.nivel_permissao >= 1 && f.nivel_permissao <= 5, segmento + ' nivel invalido ' + f.role);
    // Cada funcao abre telas proprias (matriz), nunca so o nivel generico
    // de producao por falta de papel.
    const modulos = permissoes.modulosDoUsuario({ role: f.role, nivel_permissao: f.nivel_permissao, empresa_id: 99 }, []);
    assert.ok(modulos && modulos.size > 3, segmento + '/' + f.role + ' sem telas');
    for (const m of permissoes.MODULOS_SO_ADM) assert.ok(!modulos.has(m), f.role + ' ve tela so-ADM ' + m);
  }
}

// Caixa so caixa/ponto; lavador so patio/ordens/consumo; gerente amplo.
const caixa = permissoes.modulosDoUsuario({ role: 'caixa', nivel_permissao: 3, empresa_id: 99 }, []);
assert.ok(caixa.has('pdv-usuario') && caixa.has('ponto-usuario') && !caixa.has('contas') && !caixa.has('estoque'));
const lavador = permissoes.modulosDoUsuario({ role: 'lavador', nivel_permissao: 2, empresa_id: 99 }, []);
assert.ok(lavador.has('lav-patio') && lavador.has('lav-ordens') && !lavador.has('lav-comissoes') && !lavador.has('contas'));
const gerente = permissoes.modulosDoUsuario({ role: 'gerente', nivel_permissao: 5, empresa_id: 99 }, []);
assert.ok(gerente.has('contas') && gerente.has('estoque') && !gerente.has('permissoes'));

// Extra liberado soma; bloqueado subtrai (gerente restringido pelo ADM).
const vendedorExtra = permissoes.modulosDoUsuario(
  { role: 'vendedor', nivel_permissao: 3, empresa_id: 99, modulos_extras: ['estoque'], modulos_bloqueados: [] }, []);
assert.ok(vendedorExtra.has('estoque') && vendedorExtra.has('crm'));
const gerenteRestrito = permissoes.modulosDoUsuario(
  { role: 'gerente', nivel_permissao: 5, empresa_id: 99, modulos_extras: [], modulos_bloqueados: ['contas'] }, []);
assert.ok(!gerenteRestrito.has('contas') && gerenteRestrito.has('estoque'));
// Extra nunca libera tela so-ADM.
const extraSoAdm = permissoes.modulosDoUsuario(
  { role: 'vendedor', nivel_permissao: 3, empresa_id: 99, modulos_extras: ['permissoes', 'bot-config'], modulos_bloqueados: [] }, []);
assert.ok(!extraSoAdm.has('permissoes') && !extraSoAdm.has('bot-config'));

// Garantir: cria faltantes, segunda vez nao duplica, conflito nao toca.
function ctxTeste(DB) {
  let seq = 1000;
  return {
    DB, nextId: () => ++seq, hashSenha: s => 'hash:' + s,
    agora: () => '2026-12-26T12:00:00.000Z', hoje: () => '2026-12-26',
    unidadeMatrizId: 7, emailDe: (nome, matricula) => matricula.toLowerCase() + '@empresa.teste'
  };
}
const DB = { cargos: [], funcionarios: [
  { id: 1, empresa_id: 15, matricula: 'ADM-LAVA-2612', nome: 'ADM Teste', role: 'admin', nivel_permissao: 6, status: 'ATIVO' },
  { id: 2, empresa_id: 15, matricula: 'LAV-2612', nome: 'Cliente Teste', role: 'cliente-lava-car', nivel_permissao: 1, status: 'ATIVO' }
] };
const r1 = usuariosPadrao.garantirUsuariosPadrao(ctxTeste(DB), { empresaId: 15, segmento: 'lava_car', senhaInicial: null });
assert.strictEqual(r1.criados.length, 6, 'lava car cria 6 funcoes');
assert.ok(r1.criados.every(c => c.senha_temporaria && c.senha_temporaria.length >= 8));
const lavadorCriado = DB.funcionarios.find(f => f.matricula === 'LAVADOR');
assert.strictEqual(lavadorCriado.status, 'PRE_CADASTRO');
assert.strictEqual(lavadorCriado.deve_trocar_senha, true);
assert.ok(lavadorCriado.senha_hash.startsWith('hash:Tmp-'));
assert.strictEqual(DB.cargos.filter(c => c.empresa_id === 15).length, 6);
const r2 = usuariosPadrao.garantirUsuariosPadrao(ctxTeste(DB), { empresaId: 15, segmento: 'lava_car', senhaInicial: null });
assert.strictEqual(r2.criados.length, 0, 'segunda vez nao duplica');
assert.strictEqual(r2.existentes.length, 6);

// Funcao que ja tem pessoa real nao ganha pre-cadastro duplicado.
const DB2 = { cargos: [], funcionarios: [
  { id: 1, empresa_id: 21, matricula: 'PROF-ACAD-2612', nome: 'Professora Real', role: 'professor-academia', nivel_permissao: 3, status: 'ATIVO' },
  { id: 2, empresa_id: 21, matricula: 'CAIXA', nome: 'Pessoa de outro papel', role: 'atendente', nivel_permissao: 3, status: 'ATIVO' }
] };
const r3 = usuariosPadrao.garantirUsuariosPadrao(ctxTeste(DB2), { empresaId: 21, segmento: 'academia', senhaInicial: 'Teste1234' });
assert.ok(!r3.criados.some(c => c.role === 'professor-academia'), 'professor existente nao duplica');
assert.strictEqual(r3.conflitos.length, 1, 'matricula CAIXA ocupada vira conflito');
assert.strictEqual(DB2.funcionarios.find(f => f.matricula === 'CAIXA').nome, 'Pessoa de outro papel', 'conflito nao sobrescreve');
assert.ok(r3.criados.every(c => c.senha_temporaria === 'Teste1234'), 'senha inicial definida pelo ADM vale p/ criados');

// Isolamento: outra empresa nao conta como existente.
const DB3 = { cargos: [], funcionarios: [
  { id: 1, empresa_id: 16, matricula: 'LAVADOR', nome: 'De outra empresa', role: 'lavador', nivel_permissao: 2, status: 'ATIVO' }
] };
const r4 = usuariosPadrao.garantirUsuariosPadrao(ctxTeste(DB3), { empresaId: 15, segmento: 'lava_car', senhaInicial: null });
assert.strictEqual(r4.criados.length, 6, 'isolamento por empresa');

console.log('usuarios-padrao.test.js OK — 30 segmentos, idempotente, conflito seguro, extra/bloqueio');
