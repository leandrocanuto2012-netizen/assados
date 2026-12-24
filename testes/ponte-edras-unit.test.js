'use strict';
/**
 * Ponte EDRAS 360° — regras puras (ponte-edras.js): segredo em tempo
 * constante, opt-in idempotente com histórico, auditoria limitada e
 * diagnóstico calculado de fixture com números conferidos à mão.
 * Executar: node --test testes/ponte-edras-unit.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ponte = require('../ponte-edras');

test('segredo: confere só o valor exato; vazio nunca confere', () => {
  assert.equal(ponte.segredoConfere('abc-123', 'abc-123'), true);
  assert.equal(ponte.segredoConfere('abc-124', 'abc-123'), false);
  assert.equal(ponte.segredoConfere('abc-1234', 'abc-123'), false);
  assert.equal(ponte.segredoConfere('', 'abc-123'), false);
  assert.equal(ponte.segredoConfere(null, 'abc-123'), false);
  assert.equal(ponte.segredoConfere('abc-123', ''), false);
  assert.equal(ponte.segredoConfere('abc-123', '   '), false);
  // Cola no Render com espaço/quebra nas pontas confere igual dos dois
  // lados (EDRAS lê a env com strip; ERP cortava só na checagem de vazio).
  assert.equal(ponte.segredoConfere('abc-123', ' abc-123\n'), true);
  assert.equal(ponte.segredoConfere(' abc-123 ', 'abc-123'), true);
  assert.equal(ponte.segredoConfere('abc 123', 'abc-123'), false);
});

test('opt-in: autorizar/revogar registra quem/quando; repetir não duplica', () => {
  const por = { matricula: 'ADM-1', nome: 'Adm Um' };
  let r = ponte.aplicarAutorizacao(null, { autorizar: true, por, em: '2026-12-12T10:00:00.000Z' });
  assert.equal(r.mudou, true);
  assert.equal(r.estado.autorizado, true);
  assert.equal(r.estado.autorizado_em, '2026-12-12T10:00:00.000Z');
  assert.deepEqual(r.estado.autorizado_por, por);
  assert.equal(r.estado.historico.length, 1);

  r = ponte.aplicarAutorizacao(r.estado, { autorizar: true, por, em: '2026-12-12T11:00:00.000Z' });
  assert.equal(r.mudou, false);
  assert.equal(r.estado.autorizado_em, '2026-12-12T10:00:00.000Z');
  assert.equal(r.estado.historico.length, 1);

  r = ponte.aplicarAutorizacao(r.estado, { autorizar: false, por, em: '2026-12-12T12:00:00.000Z' });
  assert.equal(r.mudou, true);
  assert.equal(r.estado.autorizado, false);
  assert.equal(r.estado.autorizado_em, null);
  assert.equal(r.estado.historico.length, 2);
  assert.equal(r.estado.historico[1].acao, 'revogou');

  // Estado lixo/ausente normaliza para não autorizado (nada vaza).
  assert.equal(ponte.normalizarEstado('x').autorizado, false);
  assert.equal(ponte.normalizarEstado({ autorizado: 'sim' }).autorizado, false);
});

test('ecossistema: verde só com opt-in e assinatura não vencida/bloqueada', () => {
  // Sem opt-in: vermelho LcA ERP, qualquer que seja a assinatura.
  for (const situacaoAssinatura of ['isenta', 'trial', 'ativa', 'sem_plano', 'vencida', 'bloqueada', null, undefined]) {
    assert.deepEqual(
      ponte.estadoEcossistema({ autorizado: false, situacaoAssinatura }),
      { ligado: false, autorizado: false, motivo: 'sem_autorizacao' },
      String(situacaoAssinatura));
  }
  // Autorizado + assinatura em dia (ou isenta/trial/sem plano): verde.
  for (const situacaoAssinatura of ['isenta', 'trial', 'ativa', 'sem_plano', null, undefined, '']) {
    assert.deepEqual(
      ponte.estadoEcossistema({ autorizado: true, situacaoAssinatura }),
      { ligado: true, autorizado: true, motivo: 'autorizado' },
      String(situacaoAssinatura));
  }
  // Autorizado mas vencida/bloqueada: vermelho, motivo da assinatura.
  assert.deepEqual(
    ponte.estadoEcossistema({ autorizado: true, situacaoAssinatura: 'vencida' }),
    { ligado: false, autorizado: true, motivo: 'assinatura_vencida' });
  assert.deepEqual(
    ponte.estadoEcossistema({ autorizado: true, situacaoAssinatura: 'bloqueada' }),
    { ligado: false, autorizado: true, motivo: 'assinatura_bloqueada' });
  // Autorizado mas ponte sem segredo no servidor: vermelho (o EDRAS
  // receberia 503 — verde seria falso). Configurada: verde.
  assert.deepEqual(
    ponte.estadoEcossistema({ autorizado: true, situacaoAssinatura: 'trial', ponteConfigurada: false }),
    { ligado: false, autorizado: true, motivo: 'ponte_nao_configurada' });
  assert.deepEqual(
    ponte.estadoEcossistema({ autorizado: true, situacaoAssinatura: 'trial', ponteConfigurada: true }),
    { ligado: true, autorizado: true, motivo: 'autorizado' });
  // Entrada vazia/estranha nunca liga.
  assert.equal(ponte.estadoEcossistema().ligado, false);
  assert.equal(ponte.estadoEcossistema({ autorizado: 'sim' }).ligado, false);
});

test('diagnóstico: fixture com números conferidos à mão', () => {
  // hoje = 2026-12-12; janela 90d = 2026-09-14..2026-12-12.
  const d = ponte.montarDiagnostico({
    empresa: { id: 2, nome: 'Empresa Fictícia' },
    estado: { autorizado: true, autorizado_em: '2026-12-01T09:00:00.000Z' },
    hojeISO: '2026-12-12',
    agoraISO: '2026-12-12T15:00:00.000Z',
    dados: {
      vendas: [
        { data: '2026-12-10', total: 1000, status: 'CONCLUIDA' }, // mês atual + 90d
        { data: '2026-12-01', total: 500, status: 'CONCLUIDA' }, // mês atual + 90d
        { data: '2026-11-20', total: 300, status: 'CONCLUIDA' }, // mês anterior + 90d
        { data: '2026-09-14', total: 200, status: 'CONCLUIDA' }, // borda da janela 90d
        { data: '2026-09-13', total: 999, status: 'CONCLUIDA' }, // fora da janela
        { data: '2026-12-11', total: 777, status: 'CANCELADA' } // cancelada não conta
      ],
      contas: [
        { tipo: 'RECEBER', status: 'ABERTO', valor: 400, vencimento: '2026-12-20' },
        { tipo: 'RECEBER', status: 'ABERTO', valor_aberto: 150, valor: 200, vencimento: '2026-12-01' }, // vencida
        { tipo: 'PAGAR', status: 'PENDENTE', valor: 600, vencimento: '2026-12-05' }, // vencida
        { tipo: 'PAGAR', status: 'ABERTO', valor: 250, vencimento: '2027-01-10' },
        { tipo: 'PAGAR', status: 'PAGO', valor: 800, valor_pago: 800, data_pagamento: '2026-11-15', vencimento: '2026-11-15' }, // despesa 90d
        { tipo: 'PAGAR', status: 'PAGO', valor: 5000, data_pagamento: '2026-08-01', vencimento: '2026-08-01' }, // fora da janela
        { tipo: 'RECEBER', status: 'PAGO', valor: 123, data_pagamento: '2026-12-02', vencimento: '2026-12-02' }
      ],
      produtos: [
        { id: 10, custo: 2, estoque_minimo: 5 },
        { id: 11, custo: 10, estoque_minimo: 3 },
        { id: 12, custo: 1, estoque_minimo: 0 }
      ],
      estoque: [
        { produto_id: 10, unidade_id: 1, qty: 4, valor_unitario: 2 },
        { produto_id: 10, unidade_id: 2, qty: 4, valor_unitario: 2 }, // total 8 >= mínimo 5
        { produto_id: 11, unidade_id: 1, qty: 2, valor_unitario: 10 }, // 2 < mínimo 3
        { produto_id: 12, unidade_id: 1, qty: 0, valor_unitario: 1 } // sem saldo, sem mínimo
      ],
      clientes: [
        { id: 1, ativo: true }, { id: 2 }, { id: 3, ativo: false }, { id: 4, status: 'INATIVO' }
      ]
    }
  });
  assert.deepEqual(d.empresa, { id: 2, nome: 'Empresa Fictícia' });
  assert.equal(d.autorizado_em, '2026-12-01T09:00:00.000Z');
  assert.deepEqual(d.periodo, { inicio: '2026-09-14', fim: '2026-12-12' });
  assert.deepEqual(d.faturamento, { mes_atual: 1500, mes_anterior: 300, total_90d: 2000 });
  assert.deepEqual(d.resultado, { receitas_90d: 2000, despesas_90d: 800, resultado_90d: 1200, margem_pct: 60 });
  assert.deepEqual(d.contas, { a_receber_aberto: 550, a_pagar_aberto: 850, vencidas_qtd: 2, vencidas_valor: 750 });
  assert.deepEqual(d.estoque, { itens: 2, valor_estoque: 36, abaixo_minimo_qtd: 1 });
  assert.deepEqual(d.vendas, { qtd_90d: 4, ticket_medio: 500 });
  assert.deepEqual(d.clientes, { ativos_qtd: 2 });
});

test('diagnóstico sem dados: zeros honestos e razões null', () => {
  const d = ponte.montarDiagnostico({
    empresa: { id: 9, nome: 'Vazia' },
    estado: { autorizado: true, autorizado_em: '2026-12-12T00:00:00.000Z' },
    hojeISO: '2026-12-12',
    agoraISO: '2026-12-12T15:00:00.000Z',
    dados: {}
  });
  assert.deepEqual(d.faturamento, { mes_atual: 0, mes_anterior: 0, total_90d: 0 });
  assert.equal(d.resultado.margem_pct, null);
  assert.equal(d.vendas.ticket_medio, null);
  assert.deepEqual(d.contas, { a_receber_aberto: 0, a_pagar_aberto: 0, vencidas_qtd: 0, vencidas_valor: 0 });
  assert.deepEqual(d.estoque, { itens: 0, valor_estoque: 0, abaixo_minimo_qtd: 0 });
  assert.deepEqual(d.clientes, { ativos_qtd: 0 });
});

test('diagnóstico: data pura não desloca de dia; tipo/status com espaços; conta sem tipo não classifica', () => {
  // dataSP simulado igual ao do servidor: instante UTC vira dia SP
  // (data pura '2026-12-01' viraria 2026-11-30 se passasse por ele).
  const dataSP = (v) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date(v));
  const d = ponte.montarDiagnostico({
    empresa: { id: 2, nome: 'Mesa' },
    estado: { autorizado: true, autorizado_em: '2026-12-01T09:00:00.000Z' },
    hojeISO: '2026-12-13',
    agoraISO: '2026-12-13T15:00:00.000Z',
    dataSP,
    dados: {
      vendas: [
        { data: '2026-12-01', total: 70, status: 'CONCLUIDA' }, // dia 1º: mês atual, não anterior
        { data: '2026-12-13T15:00:00.000Z', total: 30, status: 'CONCLUIDA' }
      ],
      contas: [
        // Despesa pelo fallback do vencimento (data pura na borda da janela).
        { tipo: 'PAGAR', status: 'BAIXADA', valor: 300, vencimento: '2026-09-15' },
        // Fallback com vencimento amanhã: fora da janela (não vira "hoje").
        { tipo: 'PAGAR', status: 'PAGO', valor: 111, vencimento: '2026-12-14' },
        { tipo: ' receber ', status: ' aberto ', valor: 60, vencimento: '2026-12-11' }, // vencida
        { tipo: null, status: 'ABERTO', valor: 90, vencimento: '2026-12-12' } // sem tipo: fora das vencidas
      ],
      produtos: [{ id: 1, custo: 10, estoque_minimo: 0 }],
      estoque: [{ produto_id: 1, qty: 1, valor_unitario: 10, estoque_minimo: 2 }], // mínimo da linha vale
      clientes: []
    }
  });
  assert.deepEqual(d.faturamento, { mes_atual: 100, mes_anterior: 0, total_90d: 100 });
  assert.equal(d.resultado.despesas_90d, 300);
  assert.deepEqual(d.contas, { a_receber_aberto: 60, a_pagar_aberto: 0, vencidas_qtd: 1, vencidas_valor: 60 });
  assert.equal(d.estoque.abaixo_minimo_qtd, 1);
});

test('pessoas: vagas abertas/não preenchidas, por etapa, banco e contratações — só contagens', () => {
  const d = ponte.montarDiagnostico({
    empresa: { id: 2, nome: 'Empresa Fictícia' },
    estado: { autorizado: true, autorizado_em: '2026-12-01T09:00:00.000Z' },
    hojeISO: '2026-12-13',
    agoraISO: '2026-12-13T15:00:00.000Z',
    dados: {
      recrutamento: {
        etapas: [{ id: 'triagem', rotulo: 'Triagem' }, { id: 'entrevista', rotulo: 'Entrevista' }],
        vagas: [
          { id: 'vaga-1', cargo: 'Atendente', publicada: true, prazo: '2026-12-20' }, // aberta, sem contratado
          { id: 'vaga-2', cargo: 'Caixa', publicada: true, prazo: null }, // aberta, com contratado
          { id: 'vaga-3', cargo: 'Entregador', publicada: true, prazo: '2026-12-01' }, // publicada, prazo vencido
          { id: 'vaga-4', cargo: 'Gerente', publicada: false, prazo: '2027-01-31' }, // rascunho
          { id: 'vaga-5', cargo: 'Auxiliar', publicada: true, prazo: '2026-12-13' } // vence hoje: aberta
        ],
        candidatos: [
          { id: 'c1', vaga_id: 'vaga-1', etapa: 'triagem', nome: 'Nome Secreto Um', email: 'um@exemplo.com', documento: '111.111.111-11' },
          { id: 'c2', vaga_id: 'vaga-1', etapa: 'triagem', situacao: 'em_processo', nome: 'Nome Secreto Dois', email: 'dois@exemplo.com' },
          { id: 'c3', vaga_id: 'vaga-5', etapa: 'entrevista', situacao: 'em_processo', nome: 'Nome Secreto Três', email: 'tres@exemplo.com' },
          { id: 'c4', vaga_id: 'vaga-2', etapa: 'contratado', situacao: 'contratado', nome: 'Nome Secreto Quatro', email: 'quatro@exemplo.com' },
          { id: 'c5', vaga_id: 'vaga-3', etapa: 'reprovado', situacao: 'banco_talentos', nome: 'Nome Secreto Cinco', email: 'cinco@exemplo.com' },
          { id: 'c6', vaga_id: 'vaga-3', etapa: 'reprovado', situacao: 'liberado', nome: 'Nome Secreto Seis', email: 'seis@exemplo.com' }
        ]
      }
    }
  });
  assert.deepEqual(d.pessoas, {
    vagas_publicadas_qtd: 4,
    vagas_abertas_qtd: 3,
    vagas_nao_preenchidas_qtd: 2,
    candidatos_em_processo_qtd: 3,
    candidatos_por_etapa: { triagem: 2, entrevista: 1 },
    banco_talentos_qtd: 1,
    contratacoes_qtd: 1,
    melhor_empresa_para_trabalhar: { enps: null, respostas_qtd: 0, fonte: null, sem_dados: true },
    agp: { sem_dados: true, media_geral: null, distribuicao: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 }, avaliados: 0, periodo_inicio: null, periodo_fim: null },
    lideranca: { media: null, avaliados: 0, respostas: 0, periodo: null }
  });
  // Nenhum dado pessoal de candidato vaza no resumo inteiro.
  const texto = JSON.stringify(d);
  for (const segredo of ['Nome Secreto', 'exemplo.com', '111.111.111-11', 'Atendente', 'vaga-1']) {
    assert.equal(texto.includes(segredo), false, segredo);
  }
});

test('pessoas: estado vazio real = zeros reais e eNPS sem dados; sem recrutamento = null', () => {
  const base = {
    empresa: { id: 9, nome: 'Vazia' },
    estado: { autorizado: true, autorizado_em: '2026-12-13T00:00:00.000Z' },
    hojeISO: '2026-12-13',
    agoraISO: '2026-12-13T15:00:00.000Z'
  };
  const vazio = ponte.montarDiagnostico({ ...base, dados: { recrutamento: { vagas: [], candidatos: [], etapas: [] } } });
  assert.deepEqual(vazio.pessoas, {
    vagas_publicadas_qtd: 0,
    vagas_abertas_qtd: 0,
    vagas_nao_preenchidas_qtd: 0,
    candidatos_em_processo_qtd: 0,
    candidatos_por_etapa: {},
    banco_talentos_qtd: 0,
    contratacoes_qtd: 0,
    melhor_empresa_para_trabalhar: { enps: null, respostas_qtd: 0, fonte: null, sem_dados: true },
    agp: { sem_dados: true, media_geral: null, distribuicao: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 }, avaliados: 0, periodo_inicio: null, periodo_fim: null },
    lideranca: { media: null, avaliados: 0, respostas: 0, periodo: null }
  });
  // Sem fonte: null (não inventa zero) — ausente, null ou lixo.
  assert.equal(ponte.montarDiagnostico({ ...base, dados: {} }).pessoas, null);
  assert.equal(ponte.montarDiagnostico({ ...base, dados: { recrutamento: null } }).pessoas, null);
  assert.equal(ponte.montarDiagnostico({ ...base, dados: { recrutamento: 'x' } }).pessoas, null);
  assert.equal(ponte.montarDiagnostico({ ...base }).pessoas, null);
});

test('diagnóstico espelha logística e tesouraria agregadas, sem dado pessoal', () => {
  const d = ponte.montarDiagnostico({
    empresa: { id: 987, nome: 'Empresa Generica Logistica' },
    estado: { autorizado: true, autorizado_em: '2026-12-23T00:00:00.000Z' },
    hojeISO: '2026-12-23', agoraISO: '2026-12-23T19:00:00.000Z',
    dados: {
      logistica: {
        armazem_seco: [
          { cliente: 'Cliente X', lote: 'L1', pallet: 'P1', quantidade: 12, status: 'Armazenado' },
          { cliente: 'Cliente X', quantidade: 5, status: 'Expedido' }
        ],
        frio_sensivel: [{ quantidade: 3, status: 'Armazenado' }],
        etiquetas_entrada: [{}], notas_movimentacao: [{}, {}],
        conferencias_saida: [{}], conferencias_estoque: [], inventarios_estoque: [{}],
        cobrancas_movimentacao: [{ status: 'Confirmada', valor_total: 80 }, { status: 'Prevista', valor_total: 999 }],
        faturamentos_cliente: [
          { cliente: 'Cliente X', status: 'Faturada', valor_total: 660, movimentacao_valor: 100, transporte_valor: 250, armazenamento_valor: 300, periodo: '2026-12', data_hora_faturamento: '2026-12-22T20:00:00.000Z' },
          { status: 'Prévia', valor_total: 999, periodo: '2026-12' }
        ]
      },
      tesouraria: {
        registros: [{ data: '2026-12-23', status: 'aberta', saldo_atual: 1234.5 }],
        caixas: [{ status: 'aberto', saldo_atual: 200 }, { status: 'fechado', saldo_atual: 50 }]
      }
    }
  });
  assert.equal(d.logistica.armazem_seco.armazenadas, 1);
  assert.equal(d.logistica.armazem_seco.quantidade_armazenada, 12);
  assert.equal(d.logistica.armazem_seco.expedidas, 1);
  assert.equal(d.logistica.frio_sensivel.quantidade_armazenada, 3);
  assert.deepEqual(d.logistica.cobrancas_confirmadas, { qtd: 1, valor: 80 });
  assert.equal(d.logistica.faturamento_cliente.mes_atual_total, 660);
  assert.equal(d.logistica.faturamento_cliente.mes_atual_movimentacao, 100);
  assert.equal(d.logistica.faturamento_cliente.mes_atual_transporte, 250);
  assert.equal(d.logistica.faturamento_cliente.mes_atual_armazenamento, 300);
  assert.equal(d.tesouraria.hoje_status, 'aberta');
  assert.equal(d.tesouraria.saldo_atual, 1234.5);
  assert.equal(d.tesouraria.caixas_abertos_qtd, 1);
  const texto = JSON.stringify(d);
  assert.ok(!texto.includes('Cliente X') && !texto.includes('L1') && !texto.includes('P1'), 'sem cliente/lote/pallet no espelho');
  // Sem fonte, bloco null — nunca zero inventado.
  const sem = ponte.montarDiagnostico({ empresa: { id: 1 }, estado: { autorizado: true }, hojeISO: '2026-12-23', agoraISO: 'x', dados: {} });
  assert.equal(sem.logistica, null);
  assert.equal(sem.tesouraria, null);
});

test('espelho consistencia: delivery agregado, acessos sem nome, tesouraria ultimo saldo, faturamento logistica no total', () => {
  const d = ponte.montarDiagnostico({
    empresa: { id: 654, nome: 'Empresa Generica Delivery' }, estado: { autorizado: true },
    hojeISO: '2026-12-23', agoraISO: 'x',
    dados: {
      vendas: [], contas: [], estoque: [], produtos: [], clientes: [],
      delivery: { conectado: true, pedidos: [
        { origem: 'ifood', status: 'CONCLUIDO', total: 27, criado_em: '2026-12-23T21:00:00Z', cliente_nome: 'Nao Sai' },
        { origem: 'ifood', status: 'CANCELADO', total: 27, criado_em: '2026-12-23T20:00:00Z' },
        { origem: 'site', status: 'CONCLUIDO', total: 999, criado_em: '2026-12-23T20:00:00Z' }
      ]},
      acessos: { acessos: [{ nome: 'Fulano', matricula: '123', em: '2026-12-23T23:00:00Z', fora_horario: true, resultado: 'entrou' }] },
      tesouraria: { registros: [{ id: 1, data: '2026-12-22', status: 'fechada', saldo_final: 200 }], caixas: [] },
      logistica: { faturamentos_cliente: [
        { status: 'Faturada', valor_total: 660, movimentacao_valor: 100, transporte_valor: 250, armazenamento_valor: 300, data_hora_faturamento: '2026-12-22T20:00:00Z', cliente: 'Nao Sai' },
        { status: 'Faturada', valor_total: 200, movimentacao_valor: 50, transporte_valor: 80, armazenamento_valor: 70, data_hora_faturamento: '2026-12-23T11:00:00Z' }
      ]}
    }
  });
  assert.deepEqual(d.delivery, { conectado: true, pedidos_hoje_qtd: 1, pedidos_30d_qtd: 1, vendas_hoje: 27, vendas_30d: 27, cancelados_30d_qtd: 1, ticket_medio_30d: 27 });
  assert.equal(d.acessos.ultimos[0].nome, undefined);
  assert.equal(d.acessos.ultimos[0].matricula, undefined);
  assert.equal(d.tesouraria.hoje_status, 'sem_registro_hoje');
  assert.equal(d.tesouraria.saldo_atual, 200);
  assert.equal(d.tesouraria.saldo_referencia_data, '2026-12-22');
  assert.equal(d.faturamento.mes_atual, 860);
  assert.equal(d.logistica.faturamento_cliente.mes_atual_movimentacao, 150);
  assert.ok(!JSON.stringify(d).includes('Nao Sai') && !JSON.stringify(d).includes('Fulano'));
});
