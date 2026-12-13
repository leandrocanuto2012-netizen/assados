'use strict';
/**
 * Avaliação de Pessoas (AGP) — núcleo puro: critérios/pesos, cálculo
 * ponderado 1–5, dados automáticos do período (evidência, nunca nota
 * inventada) e bloco pessoas.agp da ponte EDRAS (só agregados, sem
 * dado pessoal).
 * Executar: node --test testes/avaliacao-pessoas-unit.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const agp = require('../avaliacao-pessoas');
const ponte = require('../ponte-edras');

test('cálculo ponderado 1–5 com detalhe por critério', () => {
  const criterios = [
    { id: 'produtividade', nome: 'Produtividade', peso: 3, fonte: 'vendas' },
    { id: 'qualidade', nome: 'Qualidade', peso: 1, fonte: 'manual' }
  ];
  const r = agp.calcular(criterios, { produtividade: 5, qualidade: 3 });
  assert.equal(r.nota_geral, 4.5); // (5*3 + 3*1) / 4
  assert.deepEqual(r.detalhe.map(d => [d.nome, d.peso, d.nota]), [['Produtividade', 3, 5], ['Qualidade', 1, 3]]);
  // Nota fora de 1–5, texto ou ausente: erro no critério, sem inventar.
  assert.equal(agp.calcular(criterios, { produtividade: 6, qualidade: 3 }).erro_criterio.id, 'produtividade');
  assert.equal(agp.calcular(criterios, { produtividade: 0, qualidade: 3 }).erro_criterio.id, 'produtividade');
  assert.equal(agp.calcular(criterios, { produtividade: 'quatro', qualidade: 3 }).erro_criterio.id, 'produtividade');
  assert.equal(agp.calcular(criterios, { produtividade: 4 }).erro_criterio.id, 'qualidade');
  assert.equal(agp.calcular(criterios, { produtividade: '4,5', qualidade: 4 }).nota_geral, 4.38);
});

test('critérios configuráveis: validação de nome, peso, fonte e duplicidade', () => {
  const ok = agp.validarCriterios([
    { nome: 'Produtividade', peso: 3, fonte: 'vendas' },
    { nome: 'Pontualidade', peso: '2', fonte: 'ponto' },
    { nome: 'Iniciativa', peso: 1 }
  ]);
  assert.deepEqual(ok.criterios.map(c => [c.id, c.peso, c.fonte]), [
    ['produtividade', 3, 'vendas'], ['pontualidade', 2, 'ponto'], ['iniciativa', 1, 'manual']
  ]);
  assert.match(agp.validarCriterios([]).erro, /pelo menos um critério/);
  assert.match(agp.validarCriterios([{ nome: 'X', peso: 1 }]).erro, /nome/);
  assert.match(agp.validarCriterios([{ nome: 'Qualidade', peso: 0 }]).erro, /peso inválido/);
  assert.match(agp.validarCriterios([{ nome: 'Qualidade', peso: 1, fonte: 'sorte' }]).erro, /fonte inválida/);
  assert.match(agp.validarCriterios([
    { nome: 'Qualidade', peso: 1 }, { nome: 'qualidade', peso: 2 }
  ]).erro, /repetido/);
  assert.match(agp.validarPeriodo('2026-12-31', '2026-12-01').erro, /início é depois/);
  assert.match(agp.validarPeriodo('2026-02-30', '2026-12-01').erro, /datas válidas/);
  assert.deepEqual(agp.validarPeriodo('2026-12-01', '2026-12-31'), { periodo_inicio: '2026-12-01', periodo_fim: '2026-12-31' });
});

test('dados automáticos do período: vendas, produção, ponto e tarefas reais', () => {
  const func = { id: 7, matricula: 'F-7', nome: 'Func Sete' };
  const periodo = { periodo_inicio: '2026-12-01', periodo_fim: '2026-12-31' };
  const dia = (v) => String(v || '').slice(0, 10);
  const m = agp.metricasFuncionario(func, {
    vendas: [
      { operador_matricula: 'f-7', total: 100, data: '2026-12-05T12:00:00Z', status: 'CONCLUIDA' },
      { operador_matricula: 'F-7', total: 50.5, data: '2026-12-20T12:00:00Z', status: 'CONCLUIDA' },
      { operador_matricula: 'F-7', total: 999, data: '2026-12-20T12:00:00Z', status: 'CANCELADA' },
      { operador_matricula: 'OUTRO', total: 777, data: '2026-12-20T12:00:00Z', status: 'CONCLUIDA' },
      { operador_matricula: 'F-7', total: 888, data: '2026-11-20T12:00:00Z', status: 'CONCLUIDA' }
    ],
    producao: [
      { concluido_por: 'F-7', status: 'CONCLUIDA', quantidade: 10, concluido_em: '2026-12-10T12:00:00Z' },
      { concluido_por: 'F-7', status: 'PENDENTE', quantidade: 5, criado_em: '2026-12-10T12:00:00Z' }
    ],
    ponto: [
      { funcionario_id: 7, data_registro: '2026-12-02', entrada: '08:00', saida: '17:00', horas_trabalhadas: 8, situacao: 'completo' },
      { funcionario_id: 7, data_registro: '2026-12-03', entrada: '08:00', horas_trabalhadas: 0, situacao: 'incompleto' },
      { funcionario_id: 8, data_registro: '2026-12-03', entrada: '08:00', saida: '17:00', horas_trabalhadas: 8, situacao: 'completo' }
    ],
    checklists: [{ responsavel_execucao_id: 7, status: 'concluido', data_execucao: '2026-12-04T12:00:00Z' }],
    ordens_servico: [{ responsavel_id: 7, status: 'concluida', created_at: '2026-12-06T12:00:00Z' }],
    crm_atividades: [{ vendedor_id: 7, status: 'pendente', criado_em: '2026-12-06T12:00:00Z' }]
  }, periodo, dia);
  assert.deepEqual(m.vendas, { qtd: 2, total: 150.5 });
  assert.deepEqual(m.producao, { ordens_concluidas: 1, quantidade: 10 });
  assert.deepEqual(m.ponto, { dias_registrados: 2, dias_completos: 1, dias_incompletos: 1, horas_trabalhadas: 8 });
  assert.deepEqual(m.tarefas, { concluidas: 2 });
  // Fonte manual: sem dado automático (só nota do avaliador).
  assert.equal(agp.dadoAutomatico({ fonte: 'manual' }, m), null);
  assert.deepEqual(agp.dadoAutomatico({ fonte: 'vendas' }, m), { qtd: 2, total: 150.5 });
  // Sem nenhum registro: contagens zero reais, nada inventado.
  const vazio = agp.metricasFuncionario(func, {}, periodo, dia);
  assert.deepEqual(vazio.vendas, { qtd: 0, total: 0 });
  assert.deepEqual(vazio.ponto, { dias_registrados: 0, dias_completos: 0, dias_incompletos: 0, horas_trabalhadas: 0 });
});

test('bloco agp: período mais recente, última por funcionário, sem dado pessoal', () => {
  const estado = {
    avaliacoes: [
      { funcionario_id: '1', funcionario_nome: 'Nome Secreto Um', funcionario_matricula: 'SEC-1', periodo_inicio: '2026-11-01', periodo_fim: '2026-11-30', nota_geral: 2, gerado_em: '2026-12-01T10:00:00Z' },
      { funcionario_id: '1', funcionario_nome: 'Nome Secreto Um', funcionario_matricula: 'SEC-1', periodo_inicio: '2026-12-01', periodo_fim: '2026-12-31', nota_geral: 3, gerado_em: '2027-01-02T10:00:00Z' },
      // Reemissão mais recente do mesmo funcionário no mesmo período vence.
      { funcionario_id: '1', funcionario_nome: 'Nome Secreto Um', funcionario_matricula: 'SEC-1', periodo_inicio: '2026-12-01', periodo_fim: '2026-12-31', nota_geral: 4.5, gerado_em: '2027-01-03T10:00:00Z' },
      { funcionario_id: '2', funcionario_nome: 'Nome Secreto Dois', funcionario_matricula: 'SEC-2', periodo_inicio: '2026-12-01', periodo_fim: '2026-12-31', nota_geral: 3.4, gerado_em: '2027-01-02T11:00:00Z' },
      { funcionario_id: '3', funcionario_nome: 'Nome Secreto Três', periodo_inicio: '2026-12-01', periodo_fim: '2026-12-31', nota_geral: 1.2, gerado_em: '2027-01-02T12:00:00Z' }
    ]
  };
  const bloco = agp.agregadoAgp(estado);
  assert.deepEqual(bloco, {
    sem_dados: false,
    media_geral: 3.03, // (4.5 + 3.4 + 1.2) / 3
    distribuicao: { '1': 1, '2': 0, '3': 1, '4': 0, '5': 1 },
    avaliados: 3,
    periodo_inicio: '2026-12-01',
    periodo_fim: '2026-12-31'
  });
  const texto = JSON.stringify(bloco);
  for (const segredo of ['Nome Secreto', 'SEC-1', 'SEC-2']) assert.equal(texto.includes(segredo), false, segredo);
  // Sem avaliação: contrato de sem dados.
  const vazio = { sem_dados: true, media_geral: null, distribuicao: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 }, avaliados: 0, periodo_inicio: null, periodo_fim: null };
  assert.deepEqual(agp.agregadoAgp(null), vazio);
  assert.deepEqual(agp.agregadoAgp({ avaliacoes: [] }), vazio);
  assert.deepEqual(agp.agregadoAgp('lixo'), vazio);
});

test('ponte: pessoas.agp entra no diagnóstico sem vazar dado pessoal', () => {
  const d = ponte.montarDiagnostico({
    empresa: { id: 2, nome: 'Empresa Fictícia' },
    estado: { autorizado: true, autorizado_em: '2026-12-01T09:00:00.000Z' },
    hojeISO: '2026-12-13',
    agoraISO: '2026-12-13T15:00:00.000Z',
    dados: {
      recrutamento: { vagas: [], candidatos: [], etapas: [] },
      agp: { avaliacoes: [
        { funcionario_id: '9', funcionario_nome: 'Nome Secreto Nove', funcionario_matricula: 'SEC-9', periodo_inicio: '2026-12-01', periodo_fim: '2026-12-13', nota_geral: 5, gerado_em: '2026-12-13T10:00:00Z' }
      ] }
    }
  });
  assert.deepEqual(d.pessoas.agp, {
    sem_dados: false, media_geral: 5,
    distribuicao: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 1 },
    avaliados: 1, periodo_inicio: '2026-12-01', periodo_fim: '2026-12-13'
  });
  assert.equal(JSON.stringify(d).includes('Nome Secreto'), false);
  assert.equal(JSON.stringify(d).includes('SEC-9'), false);
});
