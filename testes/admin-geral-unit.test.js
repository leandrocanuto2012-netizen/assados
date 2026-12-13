'use strict';
/**
 * Administrador Geral (admin-geral.js) — regras puras: contagens por
 * empresa com isolamento, última atividade só de sessão real (sem
 * registro = null), ponte EDRAS autorizada/revogada/nunca com
 * quem/quando registrados e saúde sem segredo.
 * Executar: node --test testes/admin-geral-unit.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const adminGeral = require('../admin-geral');

test('contagens isolam por empresa e respeitam ativo/inativo', () => {
  const funcionarios = [
    { id: 1, empresa_id: 1, status: 'ATIVO' },
    { id: 2, status: 'ATIVO' }, // legado sem empresa_id = empresa 1
    { id: 3, empresa_id: 2, status: 'ATIVO' },
    { id: 4, empresa_id: 2, status: 'INATIVO' },
    { id: 5, empresa_id: 2, ativo: false },
    { id: 6, empresa_id: 3, status: 'ATIVO' },
    null, 'lixo'
  ];
  assert.deepEqual(adminGeral.contarUsuarios(funcionarios, 1), { total: 2, ativos: 2 });
  assert.deepEqual(adminGeral.contarUsuarios(funcionarios, 2), { total: 3, ativos: 1 });
  assert.deepEqual(adminGeral.contarUsuarios(funcionarios, 99), { total: 0, ativos: 0 });
  assert.deepEqual(adminGeral.contarUsuarios(null, 1), { total: 0, ativos: 0 });

  const unidades = [
    { id: 1, empresa_id: 1, tipo: 'matriz' },
    { id: 2, empresa_id: 2, tipo: 'matriz' },
    { id: 3, empresa_id: 2, tipo: 'filial' },
    { id: 4, empresa_id: 2, e_matriz: false },
    { id: 5, empresa_id: 2, tipo: 'filial', ativo: false }
  ];
  assert.deepEqual(adminGeral.contarUnidades(unidades, 2), { total: 3, filiais: 2, matrizes: 1 });
  assert.deepEqual(adminGeral.contarUnidades([], 2), { total: 0, filiais: 0, matrizes: 0 });
});

test('ultima atividade: sessao real mais recente, diretoria fora, sem registro null', () => {
  const sessoes = [
    { empresa_id: 2, criada_em: '2026-12-10T10:00:00.000Z', ultimo_uso: '2026-12-10T10:00:00.000Z' },
    { empresa_id: 2, criada_em: '2026-12-12T09:00:00.000Z' },
    { empresa_id: 2, tipo_sessao: 'diretoria', criada_em: '2026-12-13T09:00:00.000Z' },
    { empresa_id: 3, criada_em: '2026-12-13T10:00:00.000Z' },
    { empresa_id: 2, criada_em: 'data-invalida' }
  ];
  assert.equal(adminGeral.ultimaAtividadeEmpresa(sessoes, 2), '2026-12-12T09:00:00.000Z');
  assert.equal(adminGeral.ultimaAtividadeEmpresa(sessoes, 99), null);
  assert.equal(adminGeral.ultimaAtividadeEmpresa([], 1), null);
  assert.equal(adminGeral.ultimaAtividadeEmpresa(null, 1), null);
});

test('ponte EDRAS: nunca, autorizada e revogada com quem/quando', () => {
  assert.deepEqual(adminGeral.estadoPonteEdras(null), {
    situacao: 'nunca', situacao_rotulo: 'Nunca autorizou', autorizado: false,
    autorizado_em: null, autorizado_por: null, ultima_mudanca: null, ultima_leitura: null
  });
  const autorizada = adminGeral.estadoPonteEdras({
    autorizado: true,
    autorizado_em: '2026-12-11T14:36:00.000Z',
    autorizado_por: { matricula: 'ADM2', nome: 'Adm Ficticia' },
    historico: [{ acao: 'autorizou', em: '2026-12-11T14:36:00.000Z', por: { matricula: 'ADM2', nome: 'Adm Ficticia' } }],
    leituras: [{ em: '2026-12-11T14:45:00.000Z', resultado: 'ok' }]
  });
  assert.equal(autorizada.situacao, 'autorizada');
  assert.equal(autorizada.autorizado_por.nome, 'Adm Ficticia');
  assert.equal(autorizada.ultima_leitura.resultado, 'ok');

  const revogada = adminGeral.estadoPonteEdras({
    autorizado: false, autorizado_em: null, autorizado_por: null,
    historico: [
      { acao: 'autorizou', em: '2026-12-11T14:36:00.000Z', por: { matricula: 'ADM2' } },
      { acao: 'revogou', em: '2026-12-11T14:45:00.000Z', por: { matricula: 'ADM2', nome: 'Adm Ficticia' } }
    ],
    leituras: []
  });
  assert.equal(revogada.situacao, 'revogada');
  assert.equal(revogada.autorizado_em, null);
  assert.equal(revogada.ultima_mudanca.acao, 'revogou');
  assert.equal(revogada.ultima_mudanca.por.nome, 'Adm Ficticia');
});

test('saude: banco, tabelas e fila resumidos sem segredo', () => {
  const saude = adminGeral.resumoSaude({
    banco: { tipo: 'supabase', conectado: true, tabelas_carregadas: 90, total_tabelas: 91, tabelas_com_erro: ['x'] },
    persistenciaEstado: {
      pendentes: ['contas'], tentativas_seguidas: 2, ultimo_sucesso_em: '2026-12-13T10:00:00.000Z',
      ultima_falha: { em: '2026-12-13T10:01:00.000Z', tentativa: 2, falhas: [{ tabela: 'contas', erro: 'timeout' }] },
      aguardando_migracao_chave_composta: [], conflitos_foto_velha: { total: 1 }
    },
    usandoSupabase: true, instancia: { modo_estrito: false, outra_instancia: null },
    assinaturaModo: 'aviso', sql33Ok: true, pixConfigurada: false, ponteConfigurada: true,
    agora: '2026-12-13T10:02:00.000Z'
  });
  assert.equal(saude.ok, false); // tabela com erro + fila pendente
  assert.equal(saude.banco.tabelas_carregadas, 90);
  assert.equal(saude.fila_persistencia.total_pendentes, 1);
  assert.equal(saude.fila_persistencia.ultima_falha.falhas[0].tabela, 'contas');
  assert.equal(saude.ponte_edras_configurada, true);
  assert.ok(!JSON.stringify(saude).includes('SUPABASE_KEY'));

  const local = adminGeral.resumoSaude({
    banco: { tipo: 'local', conectado: true, tabelas_carregadas: 3, total_tabelas: 3, tabelas_com_erro: [] },
    persistenciaEstado: null, usandoSupabase: false, falhaArquivoLocal: null
  });
  assert.equal(local.ok, true);
  assert.equal(local.fila_persistencia.tipo, 'arquivo_local');
});
