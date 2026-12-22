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
test('triagem da vaga: perfil, limite suspende sem preencher, liberar reativa, estados', () => {
  assert.ok(r.validarVaga({ cargo: 'Atendente', limite_candidatos: 0 }).erro);
  assert.ok(r.validarVaga({ cargo: 'Atendente', limite_candidatos: 'dez' }).erro);
  assert.ok(r.validarVaga({ cargo: 'Atendente', limite_candidatos: 2.5 }).erro);
  assert.ok(r.validarVaga({ cargo: 'Atendente', nivel_hierarquico: 9 }).erro);
  assert.ok(r.validarVaga({ cargo: 'Atendente', perfil_candidatos: { x: 1 } }).erro);
  const v = r.validarVaga({ cargo: 'Atendente', perfil_candidatos: 'Queremos candidatos pontuais.', limite_candidatos: 10 }).vaga;
  assert.equal(v.perfil_candidatos, 'Queremos candidatos pontuais.');
  assert.equal(v.limite_candidatos, 10);
  assert.equal(v.nivel_hierarquico, 3);
  const vaga = { id: 'v1', ...v, publicada: true, situacao: 'ativa' };
  const dez = Array.from({ length: 10 }, (_, i) => ({ id: 'c' + i, vaga_id: 'v1', situacao: 'em_processo', etapa: 'triagem' }));
  let info = r.situacaoVaga(vaga, dez, '2026-12-21');
  assert.equal(info.situacao, 'suspensa');
  assert.equal(info.aceita_candidaturas, false);
  assert.match(info.motivo, /não está preenchida/);
  // Triagem libera um (reprovado): volta a ativa.
  dez[0] = { ...dez[0], situacao: 'liberado', etapa: 'reprovado' };
  info = r.situacaoVaga(vaga, dez, '2026-12-21');
  assert.equal(info.situacao, 'ativa');
  assert.equal(info.restantes, 1);
  // Estados: pendente, cancelada, preenchida, reaberta, suspensa manual.
  assert.equal(r.situacaoVaga({ ...vaga, publicada: false, situacao: 'pendente' }, [], '2026-12-21').situacao, 'pendente');
  assert.equal(r.situacaoVaga({ ...vaga, inscricao_inicio: '2027-01-01' }, [], '2026-12-21').situacao, 'pendente');
  assert.equal(r.situacaoVaga({ ...vaga, situacao: 'cancelada', publicada: false }, [], '2026-12-21').situacao, 'cancelada');
  assert.equal(r.situacaoVaga({ ...vaga, situacao: 'suspensa' }, [], '2026-12-21').situacao, 'suspensa');
  assert.equal(r.situacaoVaga({ ...vaga, situacao: 'reaberta' }, [], '2026-12-21').situacao, 'reaberta');
  assert.equal(r.situacaoVaga(vaga, [{ vaga_id: 'v1', situacao: 'contratado', etapa: 'contratado' }], '2026-12-21').situacao, 'preenchida');
  const pub = r.vagaPublica(vaga, dez, '2026-12-21');
  assert.equal(pub.perfil_candidatos, 'Queremos candidatos pontuais.');
  assert.equal(pub.situacao, 'ativa');
});
test('reprovado: bloqueado 3 meses mesma vaga e nivel igual/inferior, superior libera', () => {
  const cand = [{ email: 'ana@exemplo.com', telefone: '(41) 99999-0001', vaga_id: 'v1', situacao: 'liberado', etapa: 'reprovado', reprovado_em: '2026-12-21T12:00:00.000Z', reprovado_vaga_id: 'v1', reprovado_nivel: 3 }];
  const contato = { email: 'ana@exemplo.com' };
  assert.ok(r.bloqueioReprovado(cand, contato, { id: 'v1', cargo: 'Atendente' }, '2027-01-10T12:00:00.000Z'));
  assert.ok(r.bloqueioReprovado(cand, contato, { id: 'v2', cargo: 'Caixa' }, '2027-01-10T12:00:00.000Z'));
  assert.ok(r.bloqueioReprovado(cand, contato, { id: 'v3', cargo: 'Operador' }, '2027-01-10T12:00:00.000Z'));
  assert.equal(r.bloqueioReprovado(cand, contato, { id: 'v4', cargo: 'Gerente de Loja' }, '2027-01-10T12:00:00.000Z'), null);
  assert.equal(r.bloqueioReprovado(cand, contato, { id: 'v5', cargo: 'Supervisor' }, '2027-01-10T12:00:00.000Z'), null);
  // Depois de 3 meses libera tudo; outra pessoa nao e bloqueada.
  assert.equal(r.bloqueioReprovado(cand, contato, { id: 'v1', cargo: 'Atendente' }, '2027-03-21T12:00:00.000Z'), null);
  assert.equal(r.bloqueioReprovado(cand, { email: 'outra@exemplo.com' }, { id: 'v1', cargo: 'Atendente' }, '2027-01-10T12:00:00.000Z'), null);
});
