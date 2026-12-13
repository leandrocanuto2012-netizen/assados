'use strict';
/**
 * Cobrança recorrente (item 6): núcleo puro assinatura.js — planos e
 * preços decididos (79,90 / 149,90), estados e transições
 * (trial/ativa/vencida/bloqueada/sem_plano/isenta), carência, próximo
 * ciclo, decisão por modo (aviso/suave/total) e limites suaves.
 * Executar: node --test testes/assinatura-unit.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const a = require('../assinatura');

const HOJE = '2026-12-12';

test('planos: preços decididos e divisão essencial/completo', () => {
  assert.equal(a.PLANOS.essencial.preco, 79.9);
  assert.equal(a.PLANOS.completo.preco, 149.9);
  assert.equal(a.precoFormatado('essencial'), 'R$ 79,90');
  assert.equal(a.precoFormatado('completo'), 'R$ 149,90');
  assert.equal(a.PLANOS.essencial.limites.filiais, false);
  assert.equal(a.PLANOS.essencial.limites.grupo, false);
  assert.equal(a.PLANOS.essencial.limites.segmentos_avancados, false);
  assert.equal(a.PLANOS.completo.limites.filiais, true);
  assert.equal(a.PLANOS.completo.limites.grupo, true);
  assert.equal(a.PLANOS.completo.limites.segmentos_avancados, true);
  assert.equal(a.normalizarPlano('trial'), null);
  assert.equal(a.normalizarPlano('full'), 'completo');
  assert.equal(a.normalizarPlano(''), null);
  assert.equal(a.normalizarModo('total'), 'total');
  assert.equal(a.normalizarModo('qualquer'), 'aviso');
  assert.equal(a.normalizarModo(undefined), 'aviso');
});

test('empresa 1 isenta antes de qualquer regra, mesmo vencida há anos', () => {
  const e = a.estadoAssinatura({ empresa_id: 1, plano: 'essencial', trial_ate: '2020-01-01', vencimento: '2020-02-01', hoje: HOJE });
  assert.equal(e.situacao, 'isenta');
  assert.equal(e.bloqueada, false);
  const isenta = a.estadoAssinatura({ empresa_id: 9, isenta: true, vencimento: '2020-02-01', hoje: HOJE });
  assert.equal(isenta.situacao, 'isenta');
});

test('trial: dentro, no dia final, vencida na carência e bloqueada depois', () => {
  assert.equal(a.estadoAssinatura({ empresa_id: 2, plano: null, trial_ate: '2027-01-11', hoje: HOJE }).situacao, 'trial');
  const ultimoDia = a.estadoAssinatura({ empresa_id: 2, trial_ate: HOJE, hoje: HOJE });
  assert.equal(ultimoDia.situacao, 'trial');
  assert.equal(ultimoDia.dias_restantes, 0);
  const carencia = a.estadoAssinatura({ empresa_id: 2, trial_ate: '2026-12-10', hoje: HOJE });
  assert.equal(carencia.situacao, 'vencida');
  assert.equal(carencia.bloqueada, false);
  assert.equal(carencia.carencia_ate, '2026-12-17');
  const fimCarencia = a.estadoAssinatura({ empresa_id: 2, trial_ate: '2026-12-05', hoje: HOJE });
  assert.equal(fimCarencia.situacao, 'vencida'); // 05 + 7 = 12, ainda vale
  const bloqueada = a.estadoAssinatura({ empresa_id: 2, plano: 'essencial', trial_ate: '2026-12-04', hoje: HOJE });
  assert.equal(bloqueada.situacao, 'bloqueada');
  assert.equal(bloqueada.bloqueada, true);
});

test('ativa/vencida/bloqueada pelo vencimento pago; plano sem data não bloqueia', () => {
  assert.equal(a.estadoAssinatura({ empresa_id: 2, plano: 'completo', vencimento: '2027-01-12', hoje: HOJE }).situacao, 'ativa');
  assert.equal(a.estadoAssinatura({ empresa_id: 2, plano: 'completo', vencimento: '2026-12-08', hoje: HOJE }).situacao, 'vencida');
  assert.equal(a.estadoAssinatura({ empresa_id: 2, plano: 'completo', vencimento: '2026-11-01', hoje: HOJE }).situacao, 'bloqueada');
  // Vencimento manda sobre trial antigo.
  assert.equal(a.estadoAssinatura({ empresa_id: 2, plano: 'essencial', trial_ate: '2026-01-01', vencimento: '2027-01-12', hoje: HOJE }).situacao, 'ativa');
  assert.equal(a.estadoAssinatura({ empresa_id: 2, plano: 'essencial', hoje: HOJE }).situacao, 'ativa');
  assert.equal(a.estadoAssinatura({ empresa_id: 2, plano: null, hoje: HOJE }).situacao, 'sem_plano');
  assert.equal(a.estadoAssinatura({ empresa_id: 2, plano: 'trial', hoje: HOJE }).situacao, 'sem_plano');
});

test('próximo ciclo: adiantado não perde dias, atrasado recomeça de hoje, mês curto clampa', () => {
  assert.equal(a.proximoVencimento('2027-01-12', HOJE), '2027-02-12');
  assert.equal(a.proximoVencimento('2026-11-01', HOJE), '2027-01-12');
  assert.equal(a.proximoVencimento(null, HOJE), '2027-01-12');
  assert.equal(a.proximoVencimento('2027-01-31', '2027-01-20'), '2027-02-28');
  assert.equal(a.somarMeses('2026-12-31', 1), '2027-01-31');
  assert.equal(a.estenderTrialAte('2026-12-20', 15, HOJE), '2027-01-04');
  assert.equal(a.estenderTrialAte('2026-12-01', 15, HOJE), '2026-12-27');
});

test('decisão por modo: aviso nunca bloqueia; suave barra escrita; total barra comum e restringe ADM', () => {
  const bloqueada = a.estadoAssinatura({ empresa_id: 2, plano: 'essencial', vencimento: '2026-11-01', hoje: HOJE });
  for (const metodo of ['GET', 'POST', 'DELETE']) {
    assert.equal(a.decisaoAcesso({ estado: bloqueada, modo: 'aviso', eh_admin: false, metodo, caminho: '/api/produtos/salvar' }).permitido, true);
  }
  // Suave: leitura segue, escrita 402.
  assert.equal(a.decisaoAcesso({ estado: bloqueada, modo: 'suave', eh_admin: false, metodo: 'GET', caminho: '/api/produtos' }).permitido, true);
  const suaveEscrita = a.decisaoAcesso({ estado: bloqueada, modo: 'suave', eh_admin: true, metodo: 'POST', caminho: '/api/produtos/salvar' });
  assert.equal(suaveEscrita.permitido, false);
  assert.equal(suaveEscrita.status, 402);
  // Total: comum 402 até em leitura; ADM restrito fora das rotas liberadas.
  assert.equal(a.decisaoAcesso({ estado: bloqueada, modo: 'total', eh_admin: false, metodo: 'GET', caminho: '/api/produtos' }).status, 402);
  assert.equal(a.decisaoAcesso({ estado: bloqueada, modo: 'total', eh_admin: true, metodo: 'GET', caminho: '/api/produtos' }).status, 402);
  for (const caminho of ['/api/assinatura', '/api/assinatura/pagamento-pix', '/api/plataforma/empresas', '/api/logout', '/api/session', '/api/export/excel/produtos']) {
    assert.equal(a.decisaoAcesso({ estado: bloqueada, modo: 'total', eh_admin: false, metodo: 'POST', caminho }).permitido, true, caminho);
  }
  // Não bloqueada nunca é barrada.
  const ativa = a.estadoAssinatura({ empresa_id: 2, plano: 'essencial', vencimento: '2027-01-12', hoje: HOJE });
  assert.equal(a.decisaoAcesso({ estado: ativa, modo: 'total', eh_admin: false, metodo: 'POST', caminho: '/api/venda/criar' }).permitido, true);
  const vencida = a.estadoAssinatura({ empresa_id: 2, plano: 'essencial', vencimento: '2026-12-08', hoje: HOJE });
  assert.equal(a.decisaoAcesso({ estado: vencida, modo: 'total', eh_admin: false, metodo: 'POST', caminho: '/api/venda/criar' }).permitido, true);
});

test('limites suaves: essencial recusa criação nova, completo libera, sem plano só avisa', () => {
  assert.equal(a.limitePlano('essencial', 'filial', { total_unidades: 1 }).permitido, false);
  assert.match(a.limitePlano('essencial', 'filial', { total_unidades: 1 }).mensagem, /Completo/);
  assert.equal(a.limitePlano('completo', 'filial', { total_unidades: 5 }).permitido, true);
  assert.equal(a.limitePlano('essencial', 'grupo', {}).permitido, false);
  assert.equal(a.limitePlano('completo', 'grupo', {}).permitido, true);
  assert.equal(a.limitePlano('essencial', 'segmento_avancado', { segmento: 'farmacia' }).permitido, false);
  assert.equal(a.limitePlano('essencial', 'segmento_avancado', { segmento: 'padaria' }).permitido, true);
  assert.equal(a.limitePlano('completo', 'segmento_avancado', { segmento: 'autopecas' }).permitido, true);
  const semPlano = a.limitePlano(null, 'filial', { total_unidades: 3 });
  assert.equal(semPlano.permitido, true);
  assert.equal(semPlano.aviso, true);
});

test('validação do comprovante Pix manual', () => {
  const ok = a.validarPagamentoPix({ plano: 'essencial', valor: '79,90', data_pagamento: HOJE, referencia: 'E123456789' }, HOJE);
  assert.equal(ok.pagamento.valor, 79.9);
  assert.equal(ok.pagamento.plano, 'essencial');
  assert.match(a.validarPagamentoPix({ valor: 0, referencia: 'abc' }, HOJE).erro, /valor/);
  assert.match(a.validarPagamentoPix({ valor: 79.9, referencia: '' }, HOJE).erro, /referência/);
  assert.match(a.validarPagamentoPix({ valor: 79.9, referencia: 'abc', data_pagamento: '2027-01-01' }, HOJE).erro, /futuro/);
  assert.match(a.validarPagamentoPix({ valor: 99999, referencia: 'abc' }, HOJE).erro, /limite/);
});

test('resumoPlanoSelo: bloco do plano junto ao selo, sem data inventada', () => {
  const selo = (entrada) => a.resumoPlanoSelo(a.estadoAssinatura({ hoje: HOJE, ...entrada }));
  // Ativa com plano e vencimento: nome, preço, ativo, expira no vencimento.
  assert.deepEqual(
    selo({ empresa_id: 2, plano: 'essencial', vencimento: '2027-01-12' }),
    { nome: 'Essencial', plano_id: 'essencial', preco_formatado: 'R$ 79,90', situacao: 'ativo', expira_em: '2027-01-12', dias_restantes: 31 });
  assert.equal(selo({ empresa_id: 2, plano: 'completo', vencimento: '2027-01-12' }).preco_formatado, 'R$ 149,90');
  // Plano ativo sem vencimento registrado: sem data, nunca inventada.
  const semData = selo({ empresa_id: 2, plano: 'essencial' });
  assert.equal(semData.situacao, 'ativo');
  assert.equal(semData.expira_em, null);
  assert.equal(semData.dias_restantes, null);
  // Trial sem plano escolhido: nome Trial, sem preço, expira no trial.
  assert.deepEqual(
    selo({ empresa_id: 2, plano: null, trial_ate: '2027-01-11' }),
    { nome: 'Trial', plano_id: null, preco_formatado: null, situacao: 'trial', expira_em: '2027-01-11', dias_restantes: 30 });
  // Trial com plano escolhido: nome/preço do plano, situação trial.
  const trialPlano = selo({ empresa_id: 2, plano: 'completo', trial_ate: '2027-01-11' });
  assert.equal(trialPlano.nome, 'Completo');
  assert.equal(trialPlano.situacao, 'trial');
  assert.equal(trialPlano.preco_formatado, 'R$ 149,90');
  // Vencida (carência) e bloqueada: vencido/bloqueado, data real, dias negativos.
  const vencida = selo({ empresa_id: 2, plano: 'essencial', vencimento: '2026-12-08' });
  assert.equal(vencida.situacao, 'vencido');
  assert.equal(vencida.expira_em, '2026-12-08');
  assert.equal(vencida.dias_restantes, -4);
  const bloqueada = selo({ empresa_id: 2, plano: 'essencial', vencimento: '2026-11-01' });
  assert.equal(bloqueada.situacao, 'bloqueado');
  assert.equal(bloqueada.nome, 'Essencial');
  // Trial vencido/bloqueado sem plano: quem expirou foi o trial.
  assert.equal(selo({ empresa_id: 2, trial_ate: '2026-12-10' }).nome, 'Trial');
  assert.equal(selo({ empresa_id: 2, trial_ate: '2026-11-01' }).situacao, 'bloqueado');
  // Isenta (empresa 1, mesmo com plano legado/vencimento velho): sem
  // preço, sem data — nunca vencimento falso para a Assados.
  assert.deepEqual(
    selo({ empresa_id: 1, plano: 'full', vencimento: '2020-02-01', trial_ate: '2020-01-01' }),
    { nome: 'Isenta', plano_id: 'completo', preco_formatado: null, situacao: 'isenta', expira_em: null, dias_restantes: null });
  // Sem plano, sem trial, sem vencimento.
  assert.deepEqual(
    selo({ empresa_id: 2 }),
    { nome: 'Sem plano', plano_id: null, preco_formatado: null, situacao: 'sem_plano', expira_em: null, dias_restantes: null });
  // Estado ausente/desconhecido não inventa plano nem data.
  assert.equal(a.resumoPlanoSelo(null).situacao, 'sem_plano');
  assert.equal(a.resumoPlanoSelo({ situacao: 'cancelada' }).expira_em, null);
});
