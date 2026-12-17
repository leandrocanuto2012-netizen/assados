const test = require('node:test');
const assert = require('node:assert');
const { indicadoresMaster, empresasClienteMaster, ehEmpresaPlataformaMaster } = require('../master-indicadores');
const agora = Date.parse('2026-12-17T18:00:00-03:00');
const empresas = [
  { empresa_id: 1, nome: 'Assados', segmento: 'acougue', situacao: 'isenta', status: 'ATIVO' },
  { empresa_id: 2, nome: 'Padaria', segmento: 'padaria', situacao: 'trial', status: 'ATIVO' },
  { empresa_id: 3, nome: 'Hospital', segmento: 'hospital', situacao: 'ativa', status: 'ATIVO' },
  { empresa_id: 4, nome: 'Igreja', segmento: 'igrejas', situacao: 'vencida', status: 'ATIVO' },
  { empresa_id: 5, nome: 'Condominio', segmento: 'condominios', situacao: 'ativa', status: 'INATIVO' }
];
const mov = [
  { empresa_id: 1, meio_pagamento: 'Pix', natureza: 'DEBITO', valor: 2963.50 },
  { empresa_id: 2, meio_pagamento: 'Cartão', natureza: 'CREDITO', valor: 1000 },
  { empresa_id: 3, meio_pagamento: 'Transferência', natureza: 'CREDITO', valor: 500 },
  { empresa_id: 3, meio_pagamento: 'Dinheiro', natureza: 'CREDITO', valor: 999 },
  { empresa_id: 4, meio_pagamento: 'Pix', natureza: 'CREDITO', valor: 7777 },
  { meio_pagamento: 'Pix', natureza: 'CREDITO', valor: 63.50 }
];
const sessoes = [
  { empresa_id: 2, expira_em: '2026-12-17T23:00:00-03:00', ultimo_uso: '2026-12-17T17:50:00-03:00' },
  { empresa_id: 3, expira_em: '2026-12-17T23:00:00-03:00', ultimo_uso: '2026-12-17T16:00:00-03:00' },
  { empresa_id: 1, expira_em: '2026-12-17T17:00:00-03:00', ultimo_uso: '2026-12-17T17:55:00-03:00' }
];
test('master soma todos os segmentos, sem vinculo de caixa com Assados', () => {
  const r = indicadoresMaster({ empresas, movCaixa: mov, sessoes, agoraMs: agora });
  assert.equal(r.total_empresas, 5);
  assert.equal(r.empresas_ligadas, 3);
  assert.equal(r.empresas_descadastradas, 2);
  assert.equal(r.empresas_online, 1);
  // ativas: Assados (-2963.50+63.50 legado) + Padaria 1000 + Hospital 500
  assert.equal(r.saldo_total_ativas, -1400);
  assert.deepEqual(r.segmentos, ['acougue', 'condominios', 'hospital', 'igrejas', 'padaria']);
});
test('vazio honesto', () => {
  const r = indicadoresMaster({});
  assert.deepEqual([r.total_empresas, r.empresas_ligadas, r.empresas_online, r.saldo_total_ativas], [0, 0, 0, 0]);
});
test('Master nao conta como ERP; Assados cliente continua contada', () => {
  const plataforma = { empresa_id: 99, nome: 'Master Plataforma', papel: 'plataforma_master', segmento: 'geral', situacao: 'ativa', status: 'ATIVO' };
  assert.equal(ehEmpresaPlataformaMaster(plataforma), true);
  assert.deepEqual(empresasClienteMaster([...empresas, plataforma]).map(e => e.empresa_id), [1, 2, 3, 4, 5]);
  const r = indicadoresMaster({
    empresas: [...empresas, plataforma],
    movCaixa: [...mov, { empresa_id: 99, meio_pagamento: 'Pix', natureza: 'CREDITO', valor: 100000 }],
    sessoes: [
      // Master na Assados e na plataforma: nao marca nenhuma online.
      { funcionario_id: 'adm', empresa_id: 1, expira_em: '2026-12-17T23:00:00-03:00', ultimo_uso: '2026-12-17T17:59:00-03:00' },
      { matricula: 'geral:adm', empresa_id: 99, expira_em: '2026-12-17T23:00:00-03:00', ultimo_uso: '2026-12-17T17:59:00-03:00' },
      // Usuario comum da padaria marca so a padaria.
      { funcionario_id: 'pad-1', empresa_id: 2, expira_em: '2026-12-17T23:00:00-03:00', ultimo_uso: '2026-12-17T17:58:00-03:00' }
    ],
    agoraMs: agora,
    masterFuncionarioIds: ['adm']
  });
  assert.equal(r.total_empresas, 5);
  assert.equal(r.empresas_ligadas, 3);
  assert.equal(r.empresas_online, 1);
  assert.equal(r.saldo_total_ativas, -1400);
});

test('sem_plano conta ligada e online nunca passa de ligadas', () => {
  const agora = Date.parse('2026-12-17T18:00:00-03:00');
  const r = indicadoresMaster({
    empresas: [
      { empresa_id: 1, segmento: 'acougue', situacao: 'sem_plano', status: 'ativa' },
      { empresa_id: 2, segmento: 'padaria', situacao: 'vencida', status: 'ativa' }
    ],
    movCaixa: [{ empresa_id: 1, meio_pagamento: 'Pix', natureza: 'CREDITO', valor: 500 }],
    sessoes: [
      { funcionario_id: 'a', empresa_id: 1, expira_em: '2026-12-17T23:00:00-03:00', ultimo_uso: '2026-12-17T17:59:00-03:00' },
      { funcionario_id: 'b', empresa_id: 2, expira_em: '2026-12-17T23:00:00-03:00', ultimo_uso: '2026-12-17T17:59:00-03:00' },
      { funcionario_id: 'c', empresa_id: 1, tipo_sessao: 'corretor', expira_em: '2026-12-17T23:00:00-03:00', ultimo_uso: '2026-12-17T17:59:00-03:00' }
    ],
    agoraMs: agora
  });
  assert.equal(r.empresas_ligadas, 1);
  assert.equal(r.empresas_descadastradas, 1);
  assert.equal(r.empresas_online, 1);
  assert.equal(r.saldo_total_ativas, 500);
});
