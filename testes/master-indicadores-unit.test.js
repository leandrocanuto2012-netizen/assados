const test = require('node:test');
const assert = require('node:assert');
const { indicadoresMaster } = require('../master-indicadores');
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
