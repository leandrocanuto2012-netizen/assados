const test = require('node:test');
const assert = require('node:assert');
const { painelOperacaoSeg } = require('../seg-operacao');
const agora = Date.parse('2026-12-17T18:30:00-03:00');
test('painel: online por heartbeat, offline, sem comunicacao, disparos hoje, panico aberto, base enlace', () => {
  const r = painelOperacaoSeg({
    unidades: [
      { id: 1, nome: 'Posto A', base: 'Base Central', vigilante: 'João', escala: '12x36', ultima_comunicacao: '2026-12-17T18:20:00-03:00' },
      { id: 2, nome: 'Posto B', ultima_comunicacao: '2026-12-17T10:00:00-03:00' },
      { id: 3, nome: 'Posto C' }
    ],
    bases: [
      { nome: 'Base Central', ultima_comunicacao: '2026-12-17T18:29:00-03:00' },
      { nome: 'Base Sul', enlace: 'Falho' },
      { nome: 'Base Nova' }
    ],
    equipamentos: [{ unidade: 'Posto C', status: 'Online', ultima_comunicacao: '17/12/2026, 18:25:00' }],
    panicos: [{ status: 'Acionado' }, { status: 'Encerrado' }],
    disparos: [
      { unidade: 'Posto A', tipo: 'Alarme', acionado_em: '2026-12-17T09:00:00-03:00', atendimento: 'Atendido' },
      { unidade: 'Posto B', tipo: 'Pânico', acionado_em: '2026-12-16T23:00:00-03:00' }
    ]
  }, agora);
  assert.deepEqual([r.unidades_total, r.unidades_online, r.unidades_offline, r.unidades_sem_comunicacao], [3, 2, 1, 0]);
  assert.deepEqual([r.bases_total, r.bases_enlace_ok, r.bases_enlace_falho, r.bases_sem_registro], [3, 1, 1, 1]);
  assert.equal(r.disparos_hoje, 1);
  assert.equal(r.panicos_abertos, 1);
  assert.equal(r.unidades_detalhe[0].base, 'Base Central');
});
test('vazio honesto', () => {
  const r = painelOperacaoSeg({}, agora);
  assert.deepEqual([r.unidades_total, r.unidades_online, r.disparos_hoje, r.panicos_abertos, r.bases_total], [0, 0, 0, 0, 0]);
  assert.deepEqual(r.disparos_hoje_lista, []);
});
