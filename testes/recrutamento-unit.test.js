'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const r = require('../recrutamento');

test('vaga: valida, salario oculto nao sai no publico, prazo fecha', () => {
  assert.ok(r.validarVaga({ cargo: '' }).erro);
  assert.ok(r.validarVaga({ cargo: 'Vendedor', tipo: 'X' }).erro);
  const v = r.validarVaga({ cargo: 'Vendedor', salario: 2500, mostrar_salario: false, prazo: '2027-01-31' }).vaga;
  assert.equal(r.vagaPublica({ id: '1', ...v, publicada: true }).salario, null);
  assert.equal(r.vagaAberta({ publicada: true, prazo: '2020-01-01' }, '2026-12-13'), false);
  assert.equal(r.vagaAberta({ publicada: true, prazo: null }, '2026-12-13'), true);
  assert.equal(r.vagaAberta({ publicada: false }, '2026-12-13'), false);
});
test('candidatura: LGPD obrigatorio, contato validado, documentos limitados', () => {
  assert.ok(r.validarCandidatura({ nome: 'Ana Teste', email: 'ana@exemplo.com' }).erro);
  assert.ok(r.validarCandidatura({ nome: 'Ana Teste', email: 'ruim', consentimento_lgpd: true }).erro);
  const ok = r.validarCandidatura({ nome: 'Ana Teste', email: 'ana@exemplo.com', telefone: '(41) 99999-8888', consentimento_lgpd: true,
    documentos: [{ nome: 'certificado.pdf', dados_base64: Buffer.from('%PDF-1.4 certificado').toString('base64') }] });
  assert.equal(ok.candidato.documentos.length, 1);
  assert.ok(r.validarCandidatura({ nome: 'Ana Teste', email: 'ana@exemplo.com', consentimento_lgpd: true,
    documentos: [{ nome: 'virus.exe', dados_base64: 'AAAA' }] }).erro);
});
test('teste: gabarito obrigatorio, candidato nao ve gabarito, correcao por texto', () => {
  assert.ok(r.validarTeste({ titulo: 'T', perguntas: [{ tipo: 'multipla', enunciado: 'Q?', alternativas: ['a', 'b'], gabarito: 5 }] }).erro);
  const teste = r.validarTeste({ titulo: 'Logica', tempo_minutos: 20, perguntas: [
    { tipo: 'multipla', enunciado: '2+2?', alternativas: ['3', '4'], gabarito: 1 },
    { tipo: 'dissertativa', enunciado: 'Conte sua experiencia' }
  ] }).teste;
  const paraCandidato = r.perguntasParaCandidato(teste, () => 0.99);
  assert.ok(paraCandidato.every(p => p.gabarito === undefined));
  const respostas = {};
  respostas[teste.perguntas[0].id] = '4';
  respostas[teste.perguntas[1].id] = 'Trabalhei 3 anos.';
  const correcao = r.corrigir(teste, respostas);
  assert.equal(correcao.nota, 100);
  assert.equal(correcao.acertos, 1);
  respostas[teste.perguntas[0].id] = '3';
  assert.equal(r.corrigir(teste, respostas).nota, 0);
});
test('duplicidade/vazios/tipos: objeto nao vira texto, documento disfarcado recusa, vaga/teste identicos detectados', () => {
  assert.ok(r.validarVaga({ cargo: { x: 1 } }).erro);
  assert.ok(r.validarVaga({ cargo: '   ' }).erro);
  assert.ok(r.validarVaga({ cargo: 'Vendedor', salario: true }).erro);
  assert.ok(r.validarVaga({ cargo: 'Vendedor', prazo: '2027-02-31' }).erro);
  assert.ok(r.validarCandidatura({ nome: ['Ana'], email: 'ana@exemplo.com', consentimento_lgpd: true }).erro);
  assert.ok(r.validarCandidatura({ nome: 'Ana Teste', email: 'ana@exemplo.com', telefone: '11111111111', consentimento_lgpd: true }).erro);
  assert.ok(r.validarCandidatura({ nome: 'Ana Teste', email: 'ana@exemplo.com', consentimento_lgpd: true,
    documentos: [{ nome: 'cert.pdf', dados_base64: Buffer.from('MZ executavel').toString('base64') }] }).erro);
  assert.ok(r.validarCandidatura({ nome: 'Ana Teste', email: 'ana@exemplo.com', consentimento_lgpd: true,
    documentos: [{ nome: 'cert.pdf', dados_base64: '' }] }).erro);
  const vaga = r.validarVaga({ cargo: 'Vendedor', area: 'Comercial', descricao: 'Vender.' }).vaga;
  assert.ok(r.vagaDuplicada([{ id: 'v1', ...vaga }], { ...vaga, cargo: ' vendedor ' }, null));
  assert.equal(r.vagaDuplicada([{ id: 'v1', ...vaga }], { ...vaga, descricao: 'Outro turno.' }, null), null);
  const teste = r.validarTeste({ titulo: 'Logica', perguntas: [{ enunciado: '2+2?', alternativas: ['3', '4'], gabarito: 1 }] }).teste;
  assert.ok(r.testeDuplicado([{ id: 't1', ...teste }], teste, null));
  assert.ok(r.validarTeste({ titulo: 'T', perguntas: [{ enunciado: 'Q?', alternativas: ['a', 'a'], gabarito: 0 }] }).erro);
});
test('estado padrao: etapas ate contratado, sem dados', () => {
  const e = r.estadoPadrao();
  assert.deepEqual(e.vagas, []);
  assert.ok(e.etapas.some(x => x.id === 'contratado'));
  assert.equal(r.normalizarEstado(null).etapas.length, e.etapas.length);
});
test('perfilContratacao: cargo conhecido ganha role/nivel, nunca admin', () => {
  assert.deepEqual(r.perfilContratacao('Atendente'), { role: 'atendente', nivel_permissao: 3 });
  assert.deepEqual(r.perfilContratacao('Atendente de Loja'), { role: 'atendente', nivel_permissao: 3 });
  assert.deepEqual(r.perfilContratacao('Vendedor Teste'), { role: 'vendedor', nivel_permissao: 3 });
  assert.deepEqual(r.perfilContratacao('Supervisor de Caixa'), { role: 'supervisor', nivel_permissao: 4 });
  assert.deepEqual(r.perfilContratacao('Gerente de Filial'), { role: 'gerente', nivel_permissao: 5 });
  assert.deepEqual(r.perfilContratacao('Administrador'), { role: 'funcionario', nivel_permissao: 1 });
  assert.deepEqual(r.perfilContratacao('Cargo Livre Qualquer'), { role: 'funcionario', nivel_permissao: 1 });
  // Cargo cadastrado na empresa manda; cadastrado admin nao entra.
  assert.deepEqual(r.perfilContratacao('Atendente', { role: 'caixa', nivel_permissao: 3 }), { role: 'caixa', nivel_permissao: 3 });
  assert.deepEqual(r.perfilContratacao('Atendente', { role: 'admin', nivel_permissao: 6 }), { role: 'atendente', nivel_permissao: 3 });
});
