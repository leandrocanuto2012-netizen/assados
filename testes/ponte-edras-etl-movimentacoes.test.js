'use strict';
// ETL ligado a fluxo real (Leandro, 2026-12-29): montarMovimentacoes
// (espelho ERP -> EDRAS, GET /api/ponte-edras/movimentacoes) usa
// transformarLote de etl.js no miolo. Mesa completa + equivalencia:
// entrada/saida identicas as de antes da ligacao (bateria de 19 casos
// comparada antes/depois na entrega; aqui ficam os casos permanentes).
// Puro, sem servidor/banco, so dado ficticio local.
const assert = require('assert');
const { montarMovimentacoes } = require('../ponte-edras');

// dataSP/horaSP iguais aos do servidor (server-supabase.js).
function partesSP(data) {
  const d = data ? new Date(data) : new Date();
  const alvo = Number.isNaN(d.getTime()) ? new Date() : d;
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(alvo)) if (x.type !== 'literal') p[x.type] = x.value;
  return p;
}
const dataSP = (data) => {
  if (!data) return '';
  const p = partesSP(data);
  return p.year + '-' + p.month + '-' + p.day;
};
const horaSP = (data) => { const p = partesSP(data); return p.hour + ':' + p.minute; };

const DIA = '2026-12-29';
const base = {
  empresa: { id: 1, nome: 'Empresa X' }, data: DIA,
  nomes: { '10': 'Maria', '20': 'Joao' }, dataSP, horaSP
};
const completo = {
  vendas: [
    { id: 5, status: 'CONCLUIDA', data: DIA + 'T15:00:00-03:00', forma_pagamento: 'Pix', origem: 'PDV', itens: [{}, {}], total: 123.456, vendedor_matricula: '10' },
    { id: 6, status: 'CANCELADA', created_at: DIA + 'T09:30:00-03:00', total: '50', usuario_nome: 'Ana' },
    { id: 7, status: 'ESTORNADA', criado_em: '2026-12-28T23:00:00-03:00', total: 10 },
    { id: 8, status: '', data: 'lixo', total: 10 },
    { id: 9, total: 10 }
  ],
  mov_caixa: [{ created_at: DIA + 'T08:00:00-03:00', tipo: 'ENTRADA', descricao: '  abertura   fundo ', valor: 200 }],
  log_caixa: [
    { created_at: DIA + 'T07:55:00-03:00', evento: 'ABERTURA', caixa_id: 3 },
    { created_at: DIA + 'T19:00:00-03:00', evento: 'FECHAMENTO', caixa_id: 3 },
    { criado_em: DIA + 'T12:00:00-03:00', evento: 'SANGRIA' }
  ],
  mov_estoque: [
    { data: DIA + 'T10:00:00-03:00', tipo: 'SAIDA', produto_nome: 'Pao', qty: 3, valor_unitario: 2.5, motivo: 'venda' },
    { data: DIA + 'T10:05:00-03:00', quantidade: 'x', valor_unitario: null }
  ],
  contas: [
    { tipo: 'RECEBER', data_pagamento: DIA, criado_em: '2026-12-20T10:00:00-03:00', descricao: 'Cliente A', categoria: 'Vendas', valor: 900 },
    { tipo: 'PAGAR', criado_em: DIA + 'T11:00:00-03:00', descricao: 'Fornecedor', valor: 300.005 },
    { tipo: 'RECEBER', data_pagamento: '2026-12-28', criado_em: DIA + 'T11:30:00-03:00', descricao: 'Baixa ontem', valor: 1 }
  ],
  ponto: [
    { data_registro: DIA, entrada: '07:58', saida_almoco: '12:00:30', retorno_almoco: '13:00', saida: '18:02', funcionario_nome: 'Maria' },
    { data_registro: '2026-12-28', entrada: '08:00' },
    { data_registro: DIA, entrada: '25:00', saida: 'abc' }
  ],
  comandas: [{ id: 2, numero: 'C2', mesa: 4, status: 'ABERTA', entrada_at: DIA + 'T12:15:00-03:00', total: 80 }],
  ordens_servico: [{ id: 3, codigo: 'OS-3', tipo: 'Reparo', quantidade: 1, status: 'ABERTA', created_at: DIA + 'T13:00:00-03:00', valor: 150 }],
  pedidos_site: [{ id: 4, numero: 'P4', tipo_entrega: 'entrega', status: 'NOVO', data: DIA + 'T14:00:00-03:00', total: 60 }],
  crm_atividades: [{ criado_em: DIA + 'T14:30:00-03:00', tipo: 'Ligacao', assunto: 'Retorno', status: 'FEITA', responsavel_nome: 'Joao' }],
  auditoria_exclusoes: [{ criado_em: DIA + 'T16:00:00-03:00', rota: 'DELETE /x', alvo: 'produto 9', nome_autorizou: 'Maria', detalhe: 'SEGREDO-NAO-SAI', nome_excluiu: 'Joao' }],
  checklists_exec: [{ nome: 'Abertura', protocolo: 'CHK1', iniciado_em: DIA + 'T07:00:00-03:00', finalizado_em: DIA + 'T07:20:00-03:00', status: 'OK', responsavel_nome: 'Maria', finalizado_por: '20' }],
  devolucoes: [{ id: 1, protocolo: 'DEV1', status: 'APROVADA', criado_em: DIA + 'T17:00:00-03:00', valor: 25 }],
  remessas: [{ id: 1, codigo: 'R1', tipo: 'malote', data_envio: DIA + 'T17:30:00-03:00', data_recebimento: DIA + 'T18:30:00-03:00', valor_malote: 1000, responsavel_envio_nome: 'Maria', responsavel_recebimento_nome: 'Joao' }]
};

// Normal: 14 fontes, expansao (ponto 1->4, checklist/remessa 1->2),
// descarte (fora do dia, data invalida, sem data) e ordem por instante.
const r = montarMovimentacoes({ ...base, dados: completo });
assert.strictEqual(r.sucesso, true);
assert.deepStrictEqual(r.empresa, { id: 1, nome: 'Empresa X' });
assert.strictEqual(r.data, DIA);
assert.strictEqual(r.fuso, 'America/Sao_Paulo');
assert.strictEqual(r.total, 24);
assert.strictEqual(r.movimentacoes.length, 24);
assert.strictEqual(r.fontes.length, 14);
assert.deepStrictEqual(r.movimentacoes[0], {
  quando: '2026-12-29T10:00:00.000Z', hora: '07:00', pessoa: 'Maria',
  modulo: 'Checklists', acao: 'Checklist iniciado',
  descricao: 'Abertura · CHK1', valor: null
});
const venda = r.movimentacoes.find((m) => m.descricao.startsWith('Venda #5'));
assert.deepStrictEqual(venda, {
  // pessoa 'Maria': vendedor_matricula '10' resolvido no mapa de
  // nomes (correcao Leandro, 2026-12-29; antes saia '—').
  quando: '2026-12-29T18:00:00.000Z', hora: '15:00', pessoa: 'Maria',
  modulo: 'Vendas / PDV', acao: 'Venda registrada',
  descricao: 'Venda #5 · Pix · origem PDV · 2 item(ns)', valor: 123.46
});
assert.strictEqual(r.movimentacoes.filter((m) => m.modulo === 'Ponto / RH').length, 4);
assert.ok(!JSON.stringify(r).includes('SEGREDO-NAO-SAI'), 'detalhe da auditoria nao sai');
const instantes = r.movimentacoes.map((m) => m.quando);
assert.deepStrictEqual(instantes, [...instantes].sort(), 'ordenado por instante');

// Vendedor/operador reais (correcao Leandro, 2026-12-29): normal
// resolvido no mapa, nome direto, matricula sem nome como veio,
// sem vendedor continua '—' (ausente nao vira nome inventado) e
// tipo errado nao vira pessoa.
const pessoas = montarMovimentacoes({
  ...base,
  dados: {
    vendas: [
      { id: 1, data: DIA + 'T08:00:00-03:00', total: 1, vendedor_matricula: '10' },
      { id: 2, data: DIA + 'T09:00:00-03:00', total: 2, operador: '20' },
      { id: 3, data: DIA + 'T10:00:00-03:00', total: 3, operador: 'Carlos' },
      { id: 4, data: DIA + 'T11:00:00-03:00', total: 4, vendedor_matricula: 99 },
      { id: 5, data: DIA + 'T12:00:00-03:00', total: 5 },
      { id: 6, data: DIA + 'T13:00:00-03:00', total: 6, vendedor_matricula: '', operador: null },
      { id: 7, data: DIA + 'T14:00:00-03:00', total: 7, vendedor_matricula: { matricula: '10' }, operador: ['20'] },
      { id: 8, data: DIA + 'T15:00:00-03:00', total: 8, vendedor_matricula: true, operador_matricula: '20' },
      { id: 9, data: DIA + 'T16:00:00-03:00', total: 9, vendedor_nome: 'Ana', vendedor_matricula: '10' }
    ],
    mov_caixa: [
      { created_at: DIA + 'T08:30:00-03:00', tipo: 'ENTRADA', descricao: 'fundo', valor: 10, operador: '20' }
    ]
  }
});
assert.deepStrictEqual(
  pessoas.movimentacoes.filter((m) => m.modulo === 'Vendas / PDV').map((m) => m.pessoa),
  ['Maria', 'Joao', 'Carlos', '99', '—', '—', '—', 'Joao', 'Ana']);
assert.strictEqual(
  pessoas.movimentacoes.find((m) => m.modulo === 'Caixa').pessoa, 'Joao',
  'operador vale tambem fora de vendas (mesmo caminho, todos os segmentos)');

// Vazio: objeto vazio, null e ausente zeram sem erro inventado.
for (const dados of [{}, null, undefined]) {
  const v = montarMovimentacoes({ ...base, dados });
  assert.strictEqual(v.total, 0);
  assert.deepStrictEqual(v.movimentacoes, []);
  assert.strictEqual(v.sucesso, true);
}

// Tipo errado nas colecoes: nao-lista e ignorada (como antes), sem lancar.
assert.strictEqual(
  montarMovimentacoes({ ...base, dados: { vendas: 'abc', contas: 42, ponto: { a: 1 } } }).total, 0);

// Erro isolado por registro: data invalida/sem data/fora do dia descarta
// so aquele registro; o lote segue.
const isolado = montarMovimentacoes({
  ...base,
  dados: {
    vendas: [
      { id: 1, data: 'lixo', total: 1 },
      { id: 2, total: 2 },
      { id: 3, data: '2026-12-28T10:00:00-03:00', total: 3 },
      { id: 4, data: DIA + 'T10:00:00-03:00', total: 4 }
    ]
  }
});
assert.strictEqual(isolado.total, 1);
assert.strictEqual(isolado.movimentacoes[0].descricao, 'Venda #4');

// Registro null: erro externo identico ao de antes da ligacao (lanca,
// nao finge sucesso nem devolve lote parcial).
assert.throws(
  () => montarMovimentacoes({ ...base, dados: { vendas: [null] } }), TypeError);
assert.throws(
  () => montarMovimentacoes({ ...base, dados: { contas: [null] } }), TypeError);

// Falha de destino/conexao na transformacao (dataSP/horaSP quebrando):
// lanca o erro original, sem lote parcial.
assert.throws(
  () => montarMovimentacoes({ ...base, dados: completo, dataSP: () => { throw new Error('falha dataSP'); } }),
  /falha dataSP/);
assert.throws(
  () => montarMovimentacoes({ ...base, dados: completo, horaSP: () => { throw new Error('falha horaSP'); } }),
  /falha horaSP/);
assert.throws(
  () => montarMovimentacoes({ empresa: base.empresa, data: DIA, nomes: {}, horaSP, dados: completo }),
  TypeError);

// Limite de fuso: 02:59Z ainda e ontem em SP; 03:00Z ja e hoje.
const fuso = montarMovimentacoes({
  ...base,
  dados: {
    vendas: [
      { id: 1, data: '2026-12-29T02:59:59Z', total: 1 },
      { id: 2, data: '2026-12-29T03:00:00Z', total: 2 },
      { id: 3, data: '2026-12-30T02:59:59Z', total: 3 },
      { id: 4, data: '2026-12-30T03:00:00Z', total: 4 }
    ]
  }
});
assert.deepStrictEqual(fuso.movimentacoes.map((m) => m.descricao), ['Venda #2', 'Venda #3']);

// Teto de 1000 com ordem estavel na mesma hora.
const muitos = montarMovimentacoes({
  ...base,
  dados: { vendas: Array.from({ length: 1005 }, (_, i) => ({ id: i, data: DIA + 'T10:00:00-03:00', total: i })) }
});
assert.strictEqual(muitos.total, 1000);
assert.strictEqual(muitos.movimentacoes[0].descricao, 'Venda #0');
assert.strictEqual(muitos.movimentacoes[999].descricao, 'Venda #999');

// Outro dia e empresa null: mesmo comportamento de antes.
assert.strictEqual(montarMovimentacoes({ ...base, data: '2026-12-28', dados: completo }).total, 3);
assert.deepStrictEqual(
  montarMovimentacoes({ ...base, empresa: null, dados: {} }).empresa,
  { id: null, nome: null });

console.log('ponte-edras-etl-movimentacoes.test.js OK');
