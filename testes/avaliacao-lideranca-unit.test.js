'use strict';
/**
 * Avaliação sigilosa de supervisores/líderes — núcleo puro:
 * questionário configurável, notas 1–5, consolidado sem autor
 * (ressalvas sem autor) e bloco pessoas.lideranca da ponte EDRAS
 * (só agregados, sem dado pessoal/autor/ressalva).
 * Executar: node --test testes/avaliacao-lideranca-unit.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const lid = require('../avaliacao-lideranca');
const ponte = require('../ponte-edras');

test('questionário configurável: validação e duplicidade', () => {
  const ok = lid.validarPerguntas(['Comunica bem?', { texto: 'Apoia a equipe?' }]);
  assert.deepEqual(ok.perguntas.map(p => p.texto), ['Comunica bem?', 'Apoia a equipe?']);
  assert.ok(ok.perguntas.every(p => p.id));
  assert.match(lid.validarPerguntas([]).erro, /pelo menos uma pergunta/);
  assert.match(lid.validarPerguntas(['Oi?']).erro, /Pergunta 1/);
  assert.match(lid.validarPerguntas(['Comunica bem?', 'comunica bem?']).erro, /repetida/);
  assert.match(lid.validarPeriodo('2026-12-31', '2026-12-01').erro, /início é depois/);
  assert.deepEqual(lid.estadoPadrao().perguntas.length, 6);
  assert.equal(lid.ehCargoLideranca('Supervisor de loja'), true);
  assert.equal(lid.ehCargoLideranca('Líder de turno'), true);
  assert.equal(lid.ehCargoLideranca('Operador de caixa'), false);
});

test('resposta: nota inteira 1–5 em todas as perguntas, ressalva livre', () => {
  const perguntas = [{ id: 'a', texto: 'Pergunta A?' }, { id: 'b', texto: 'Pergunta B?' }];
  const ok = lid.validarResposta(perguntas, { a: 5, b: '3' }, '  Precisa ouvir mais.  ');
  assert.deepEqual(ok.notas, { a: 5, b: 3 });
  assert.equal(ok.ressalva, 'Precisa ouvir mais.');
  assert.match(lid.validarResposta(perguntas, { a: 5 }).erro, /Pergunta B/);
  assert.match(lid.validarResposta(perguntas, { a: 0, b: 3 }).erro, /Pergunta A/);
  assert.match(lid.validarResposta(perguntas, { a: 6, b: 3 }).erro, /Pergunta A/);
  assert.match(lid.validarResposta(perguntas, { a: 4.5, b: 3 }).erro, /Pergunta A/);
  assert.match(lid.validarResposta(perguntas, { a: 5, b: 3, estranha: 1 }).erro, /não está no questionário/);
  assert.equal(lid.notaValida('quatro'), null);
});

test('consolidado: nota final, médias por pergunta e ressalvas sem autor', () => {
  const solicitacao = { perguntas: [{ id: 'a', texto: 'Pergunta A?' }, { id: 'b', texto: 'Pergunta B?' }] };
  const respostas = [
    { autor: { id: '1', nome: 'Autor Secreto Um' }, notas: { a: 5, b: 3 }, ressalva: 'Muito justo nas escalas.' },
    { autor: { id: '2', nome: 'Autor Secreto Dois' }, notas: { a: 3, b: 3 }, ressalva: '' },
    { autor: { id: '3', nome: 'Autor Secreto Três' }, notas: { a: 4, b: 5 }, ressalva: 'Ouvir mais a equipe.' }
  ];
  const c = lid.consolidar(solicitacao, respostas);
  assert.equal(c.nota_final, 3.83); // (5+3+3+3+4+5)/6
  assert.equal(c.respostas_qtd, 3);
  assert.deepEqual(c.por_pergunta.map(p => [p.pergunta_id, p.media]), [['a', 4], ['b', 3.67]]);
  assert.deepEqual(c.ressalvas, ['Muito justo nas escalas.', 'Ouvir mais a equipe.']);
  assert.equal(JSON.stringify(c).includes('Autor Secreto'), false);
  // Sem respostas: nota null, nunca inventada.
  const vazio = lid.consolidar(solicitacao, []);
  assert.equal(vazio.nota_final, null);
  assert.equal(vazio.respostas_qtd, 0);
  assert.deepEqual(vazio.ressalvas, []);
});

test('bloco lideranca: período mais recente, só agregados, sem autor', () => {
  const estado = {
    solicitacoes: [
      { id: 's1', periodo_inicio: '2026-11-01', periodo_fim: '2026-11-30', perguntas: [{ id: 'a', texto: 'Pergunta A?' }],
        avaliados: [{ id: '9', nome: 'Supervisor Secreto' }] },
      { id: 's2', periodo_inicio: '2026-12-01', periodo_fim: '2026-12-31',
        perguntas: [{ id: 'a', texto: 'Pergunta A?' }, { id: 'b', texto: 'Pergunta B?' }],
        avaliados: [{ id: '9', nome: 'Supervisor Secreto' }, { id: '10', nome: 'Líder Secreta' }] }
    ],
    respostas: [
      { solicitacao_id: 's1', avaliado_id: '9', autor: { nome: 'Autor Secreto' }, notas: { a: 1 }, ressalva: 'Ressalva secreta antiga' },
      { solicitacao_id: 's2', avaliado_id: '9', autor: { nome: 'Autor Secreto' }, notas: { a: 5, b: 3 }, ressalva: 'Ressalva secreta' },
      { solicitacao_id: 's2', avaliado_id: '10', autor: { nome: 'Outro Autor' }, notas: { a: 4, b: 4 }, ressalva: '' }
    ]
  };
  const bloco = lid.agregadoLideranca(estado);
  assert.deepEqual(bloco, {
    media: 4, // (5+3+4+4)/4, só do período mais recente
    avaliados: 2,
    respostas: 2,
    periodo: { inicio: '2026-12-01', fim: '2026-12-31' }
  });
  const texto = JSON.stringify(bloco);
  for (const segredo of ['Secreto', 'Secreta', 'Autor', 'Ressalva']) {
    assert.equal(texto.includes(segredo), false, segredo);
  }
  const vazio = { media: null, avaliados: 0, respostas: 0, periodo: null };
  assert.deepEqual(lid.agregadoLideranca(null), vazio);
  assert.deepEqual(lid.agregadoLideranca({ solicitacoes: [], respostas: [] }), vazio);
  assert.deepEqual(lid.agregadoLideranca('lixo'), vazio);
  // Solicitação sem resposta: media null, período e indicados reais.
  assert.deepEqual(lid.agregadoLideranca({
    solicitacoes: [{ id: 's9', periodo_inicio: '2026-12-01', periodo_fim: '2026-12-31',
      perguntas: [{ id: 'a', texto: 'Pergunta A?' }], avaliados: [{ id: '9' }] }],
    respostas: []
  }), { media: null, avaliados: 1, respostas: 0, periodo: { inicio: '2026-12-01', fim: '2026-12-31' } });
});

test('ponte: pessoas.lideranca entra no diagnóstico sem vazar dado pessoal', () => {
  const d = ponte.montarDiagnostico({
    empresa: { id: 2, nome: 'Empresa Fictícia' },
    estado: { autorizado: true, autorizado_em: '2026-12-01T09:00:00.000Z' },
    hojeISO: '2026-12-13',
    agoraISO: '2026-12-13T15:00:00.000Z',
    dados: {
      recrutamento: { vagas: [], candidatos: [], etapas: [] },
      lideranca: {
        solicitacoes: [{ id: 's1', periodo_inicio: '2026-12-01', periodo_fim: '2026-12-13',
          perguntas: [{ id: 'a', texto: 'Pergunta A?' }],
          avaliados: [{ id: '9', nome: 'Supervisor Secreto', matricula: 'SEC-9' }] }],
        respostas: [{ solicitacao_id: 's1', avaliado_id: '9',
          autor: { id: '3', nome: 'Autor Secreto', matricula: 'SEC-3' },
          notas: { a: 4 }, ressalva: 'Ressalva secreta' }]
      }
    }
  });
  assert.deepEqual(d.pessoas.lideranca, {
    media: 4, avaliados: 1, respostas: 1,
    periodo: { inicio: '2026-12-01', fim: '2026-12-13' }
  });
  const texto = JSON.stringify(d);
  for (const segredo of ['Supervisor Secreto', 'Autor Secreto', 'SEC-9', 'SEC-3', 'Ressalva secreta']) {
    assert.equal(texto.includes(segredo), false, segredo);
  }
  // Sem fonte nenhuma: pessoas continua null.
  assert.equal(ponte.montarDiagnostico({
    empresa: { id: 2, nome: 'X' }, estado: { autorizado: true },
    hojeISO: '2026-12-13', agoraISO: '2026-12-13T15:00:00.000Z', dados: {}
  }).pessoas, null);
});
