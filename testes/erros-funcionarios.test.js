'use strict';
/**
 * Erros de funcionários (2026-12-13): Excluir/Arquivar mortos, funcionário
 * novo nascendo sem-acesso e aviso falso "Não salvou no servidor".
 * Causa comum dos dois primeiros: confirm()/prompt() nativos suprimidos
 * (webview/automação) retornavam false/null sem mostrar nada.
 * Executar: node --test testes/erros-funcionarios.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const dash = fs.readFileSync(path.join(RAIZ, 'public', 'dashboard.html'), 'utf8');
const srv = fs.readFileSync(path.join(RAIZ, 'server-supabase.js'), 'utf8');

function trecho(fonte, inicio, fim) {
  const i = fonte.indexOf(inicio);
  assert.ok(i >= 0, 'não achei: ' + inicio);
  const j = fonte.indexOf(fim, i);
  assert.ok(j > i, 'não achei fim de: ' + inicio);
  return fonte.slice(i, j);
}

test('modais de confirmação na página existem e são expostos', () => {
  assert.match(dash, /function confirmarAcaoCrud\(/);
  assert.match(dash, /function pedirDadosExclusaoCrud\(/);
  assert.match(dash, /window\.confirmarAcaoCrud = confirmarAcaoCrud/);
});

test('excluir/arquivar funcionário não dependem de confirm/prompt nativos', () => {
  const excluir = trecho(dash, 'async function excluirFuncionario', '// ===== CARGOS');
  assert.doesNotMatch(excluir, /confirm\(/);
  assert.match(excluir, /await confirmarAcaoCrud\(/);
  const arquivar = trecho(dash, 'async function arquivarCadastro', 'async function carregarEstadoSistema');
  assert.doesNotMatch(arquivar, /confirm\(/);
  assert.match(arquivar, /await confirmarAcaoCrud\(/);
  const apiExcluir = trecho(dash, 'async function apiExcluir', '/* Idempotência');
  assert.doesNotMatch(apiExcluir, /prompt\(/);
  assert.match(apiExcluir, /pedirDadosExclusaoCrud\(\)/);
  // senha_usuario preenchida: apiPOST não pede a senha uma segunda vez
  assert.match(apiExcluir, /senha_usuario:String\(dadosExcl\.senha\)/);
});

test('funcionário novo mantém perfil escolhido (sem rebaixar em silêncio)', () => {
  const salvar = trecho(dash, 'async function salvarFuncionario', '/* v11: excluir funcionário');
  assert.doesNotMatch(salvar, /confirm\(/);
  assert.match(salvar, /await confirmarAcaoCrud\(/);
  assert.match(salvar, /'Criar perfil de acesso','Só o funcionário'/);
  // só rebaixa quando o usuário escolhe "Só o funcionário" no modal
  assert.match(salvar, /if\(!criarPerfil\)\{ dadosFunc\.role='sem-acesso'/);
});

test('persistencia_pendente não desfaz o espelho nem diz "não salvou"', () => {
  const gravar = trecho(dash, 'function gravarCadastroLocal', 'function arquivarLocal');
  const pendentes = gravar.match(/persistencia_pendente/g) || [];
  assert.equal(pendentes.length, 4); // funcionários, clientes, fornecedores, produtos
  assert.match(gravar, /Funcionário gravado — a confirmação no banco está pendente/);
});

test('servidor devolve o corpo original (id) no 503 de persistência', () => {
  const mw = trecho(srv, 'aguardarPersistencia(geracaoPersistencia())', '// ===== STORE');
  const corpos = mw.match(/Object\.assign\(\{\}, \(corpo && typeof corpo === 'object'\) \? corpo : \{\}/g) || [];
  assert.equal(corpos.length, 2);
  assert.match(mw, /persistencia_pendente: true/);
});

test('lógica: confirm suprimido rebaixava; modal preserva a escolha', () => {
  // Antes: confirm() suprimido = false = sem-acesso, mesmo escolhendo admin.
  const antes = (confirmFn) => (confirmFn() ? 'admin' : 'sem-acesso');
  assert.equal(antes(() => false), 'sem-acesso');
  // Depois: a escolha vem do modal; "Criar perfil" mantém o perfil do formulário.
  const depois = (escolhaModal, roleFormulario) => (escolhaModal ? roleFormulario : 'sem-acesso');
  assert.equal(depois(true, 'admin'), 'admin');
  assert.equal(depois(false, 'admin'), 'sem-acesso');
});

test('lógica: resposta pendente com id é gravado, não erro', () => {
  const r = { sucesso: false, persistencia_pendente: true, id: 9037, erro: 'Não foi possível confirmar...' };
  const gravado = !!(r && (r.sucesso || r.persistencia_pendente));
  assert.equal(gravado, true);
  assert.equal(r.id, 9037);
});
