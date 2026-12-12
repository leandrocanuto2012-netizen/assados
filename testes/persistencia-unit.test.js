'use strict';
/**
 * Testes unitários do motor de persistência confirmada (persistencia.js)
 * com um Supabase falso em memória que imita o comportamento relevante:
 * upsert por chave de conflito, DELETE, id_config NOT NULL com default
 * de sequence em configuracoes_sistema (null explícito = erro, como no
 * log do Render de 2026-12-12) e falha injetável.
 * Executar: node --test testes/persistencia-unit.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { criarPersistencia } = require('../persistencia');

const CHAVE = { configuracoes_sistema: 'chave,empresa_id', sessoes: 'token' };
const LEGADO = { configuracoes_sistema: 'chave', sessoes: null };

function supabaseFalso(banco, controle) {
  return {
    from(tabela) {
      banco[tabela] = banco[tabela] || new Map();
      const linhas = banco[tabela];
      return {
        upsert(dados, opcoes) {
          const lista = Array.isArray(dados) ? dados : [dados];
          const campos = String(opcoes.onConflict).split(',').map(s => s.trim());
          const chaveDe = (r) => campos.map(c => String(r[c] ?? '')).join('|');
          const executar = () => {
            if (controle.falhar) return { data: null, error: { message: 'falha simulada de rede' } };
            // id_config NOT NULL: null explícito derruba o lote inteiro.
            if (tabela === 'configuracoes_sistema') {
              const chavesLote = new Set();
              lista.forEach(r => Object.keys(r).forEach(k => chavesLote.add(k)));
              for (const r of lista) {
                const idConfig = chavesLote.has('id_config') ? (r.id_config ?? null) : ++controle.seqIdConfig;
                if (idConfig === null) {
                  return { data: null, error: { message: 'null value in column "id_config" of relation "configuracoes_sistema" violates not-null constraint' } };
                }
                r.__idConfigGerado = idConfig;
              }
            }
            const gravadas = [];
            for (const r of lista) {
              const copia = { ...r };
              if (tabela === 'configuracoes_sistema') { copia.id_config = r.__idConfigGerado; delete copia.__idConfigGerado; }
              linhas.set(chaveDe(copia), copia);
              gravadas.push({ ...copia });
              controle.upserts.push({ tabela, registro: { ...copia } });
            }
            return { data: gravadas, error: null };
          };
          const promessa = Promise.resolve().then(executar);
          promessa.select = () => promessa;
          return promessa;
        },
        delete() {
          const filtros = [];
          const q = {
            in(campo, valores) { filtros.push(['in', campo, valores]); return q; },
            eq(campo, valor) { filtros.push(['eq', campo, valor]); return q; },
            then(resolve) {
              if (controle.falhar) return resolve({ error: { message: 'falha simulada de rede' } });
              for (const [k, r] of [...linhas.entries()]) {
                const casa = filtros.every(([tipo, campo, valor]) =>
                  tipo === 'in' ? valor.map(String).includes(String(r[campo])) : String(r[campo]) === String(valor));
                if (casa) { linhas.delete(k); controle.deletes.push({ tabela, registro: { ...r } }); }
              }
              return resolve({ error: null });
            }
          };
          return q;
        }
      };
    }
  };
}

function ambiente(linhasIniciais) {
  const banco = {};
  const controle = { falhar: false, seqIdConfig: 100, upserts: [], deletes: [] };
  const DB = JSON.parse(JSON.stringify(linhasIniciais));
  // Banco falso nasce com o mesmo conteúdo da memória (foto do boot).
  for (const [tabela, linhas] of Object.entries(DB)) {
    banco[tabela] = new Map();
    const campos = String(CHAVE[tabela] || 'id').split(',');
    for (const r of linhas) banco[tabela].set(campos.map(c => String(r[c] ?? '')).join('|'), { ...r });
  }
  const persistencia = criarPersistencia({
    supabase: supabaseFalso(banco, controle),
    tabelas: Object.keys(DB),
    chaveConflito: CHAVE,
    chaveLegado: LEGADO,
    obterLinhas: (t) => DB[t] || [],
    log: { log() {}, warn() {}, error() {} }
  });
  persistencia.registrarFotoInicial();
  return { banco, controle, DB, persistencia };
}

test('sobe só o registro alterado, não a tabela inteira', async () => {
  const { controle, DB, persistencia } = ambiente({
    produtos: [{ id: 1, nome: 'A' }, { id: 2, nome: 'B' }, { id: 3, nome: 'C' }]
  });
  DB.produtos[1].nome = 'B2';
  const geracao = persistencia.marcarSujo();
  const r = await persistencia.aguardarConfirmacao(geracao, 2000);
  assert.equal(r.ok, true);
  assert.equal(controle.upserts.length, 1);
  assert.equal(controle.upserts[0].registro.id, 2);
});

test('exclusão vira DELETE real e não ressuscita após restart', async () => {
  const { banco, controle, DB, persistencia } = ambiente({
    produtos: [{ id: 1, nome: 'A' }, { id: 2, nome: 'B' }]
  });
  DB.produtos = DB.produtos.filter(p => p.id !== 2);
  const r = await persistencia.aguardarConfirmacao(persistencia.marcarSujo(), 2000);
  assert.equal(r.ok, true);
  assert.equal(controle.deletes.length, 1);
  assert.equal(banco.produtos.size, 1);
  // Restart: memória recarregada do banco — o excluído não volta.
  const DB2 = { produtos: [...banco.produtos.values()] };
  assert.deepEqual(DB2.produtos.map(p => p.id), [1]);
});

test('config nova sem id_config persiste e recebe o id gerado (bug do log)', async () => {
  const { banco, DB, persistencia } = ambiente({
    configuracoes_sistema: [{ chave: 'empresa_segmento', valor: 'mercado', empresa_id: 1, id_config: 7 }]
  });
  // Como salvarConfigSistema/idempotência fazem: linha nova sem id_config.
  DB.configuracoes_sistema.push({ chave: 'idempotencia_criacoes', valor: '{"a":1}', empresa_id: 2, atualizado_em: '2026-12-12T00:00:00Z' });
  const r = await persistencia.aguardarConfirmacao(persistencia.marcarSujo(), 2000);
  assert.equal(r.ok, true, JSON.stringify(r.falhas));
  const gravada = banco.configuracoes_sistema.get('idempotencia_criacoes|2');
  assert.ok(gravada, 'chave de idempotência gravada no banco');
  assert.equal(typeof gravada.id_config, 'number');
  assert.equal(DB.configuracoes_sistema[1].id_config, gravada.id_config, 'id gerado volta para a memória');
  // Segunda gravação (valor muda) também passa, sem erro de NOT NULL.
  DB.configuracoes_sistema[1].valor = '{"a":2}';
  const r2 = await persistencia.aguardarConfirmacao(persistencia.marcarSujo(), 2000);
  assert.equal(r2.ok, true);
  assert.equal(banco.configuracoes_sistema.get('idempotencia_criacoes|2').valor, '{"a":2}');
});

test('falha não confirma, fica pendente e a fila retenta até gravar', async () => {
  const { banco, controle, DB, persistencia } = ambiente({ produtos: [{ id: 1, nome: 'A' }] });
  controle.falhar = true;
  DB.produtos.push({ id: 2, nome: 'Novo' });
  const r = await persistencia.aguardarConfirmacao(persistencia.marcarSujo(), 2000);
  assert.equal(r.ok, false, 'sucesso falso proibido: falha precisa aparecer');
  assert.equal(banco.produtos.size, 1, 'nada gravado durante a falha');
  assert.ok(persistencia.estado().ultima_falha, 'falha registrada com contexto');
  controle.falhar = false;
  const r2 = await persistencia.aguardarConfirmacao(persistencia.marcarSujo(), 2000);
  assert.equal(r2.ok, true);
  assert.equal(banco.produtos.size, 2, 'retry gravou o que estava pendente');
});

test('escrita confirmada sobrevive a restart (foto nova do banco)', async () => {
  const { banco, DB, persistencia } = ambiente({ contas: [{ id: 1, valor: 10 }] });
  DB.contas.push({ id: 2, valor: 20 });
  const r = await persistencia.aguardarConfirmacao(persistencia.marcarSujo(), 2000);
  assert.equal(r.ok, true);
  assert.deepEqual([...banco.contas.values()].map(c => c.id).sort(), [1, 2]);
});

test('exclusão em massa acidental é bloqueada com falha visível', async () => {
  const muitos = Array.from({ length: 150 }, (_, i) => ({ id: i + 1, nome: 'P' + i }));
  const { banco, DB, persistencia } = ambiente({ produtos: muitos });
  DB.produtos = [];
  const r = await persistencia.aguardarConfirmacao(persistencia.marcarSujo(), 2000);
  assert.equal(r.ok, false);
  assert.match(r.falhas[0].erro, /exclusão em massa bloqueada/);
  assert.equal(banco.produtos.size, 150, 'banco intacto');
});

test('tabela bloqueada (erro na carga) não é gravada por cima', async () => {
  const banco = { produtos: new Map([['1', { id: 1, nome: 'Real' }]]) };
  const controle = { falhar: false, seqIdConfig: 0, upserts: [], deletes: [] };
  const DB = { produtos: [] }; // carga falhou: memória vazia
  const persistencia = criarPersistencia({
    supabase: supabaseFalso(banco, controle),
    tabelas: ['produtos'],
    obterLinhas: (t) => DB[t] || [],
    tabelasBloqueadas: () => new Set(['produtos']),
    log: { log() {}, warn() {}, error() {} }
  });
  persistencia.registrarFotoInicial();
  const r = await persistencia.aguardarConfirmacao(persistencia.marcarSujo(), 2000);
  assert.equal(r.ok, true);
  assert.equal(banco.produtos.size, 1, 'dado real preservado');
  assert.equal(controle.deletes.length, 0);
});

test('coluna fora do schema não envenena a fila: remove e persiste o resto', async () => {
  // Reproduz 2026-12-12: venda do PDV gravava vendas.cliente (a coluna
  // é cliente_nome) e a fila retentava para sempre com a mesma coluna.
  const banco = {};
  const DB = { vendas: [{ id: 10, cliente: 'Balcão', cliente_nome: 'Balcão', total: 100, campo_novo: 'x' }] };
  const supabase = {
    from(tabela) {
      banco[tabela] = banco[tabela] || new Map();
      return {
        upsert(dados) {
          const lista = Array.isArray(dados) ? dados : [dados];
          const executar = () => {
            for (const col of ['cliente', 'campo_novo']) {
              if (lista.some(r => col in r)) {
                return { data: null, error: { code: 'PGRST204', message: `Could not find the '${col}' column of 'vendas' in the schema cache` } };
              }
            }
            lista.forEach(r => banco[tabela].set(String(r.id), { ...r }));
            return { data: lista, error: null };
          };
          const p = Promise.resolve().then(executar);
          p.select = () => p;
          return p;
        },
        delete() { const q = { in: () => q, eq: () => q, then: (res) => res({ error: null }) }; return q; }
      };
    }
  };
  const persistencia = criarPersistencia({
    supabase, tabelas: ['vendas'], obterLinhas: (t) => DB[t] || [],
    log: { log() {}, warn() {}, error() {} }
  });
  persistencia.registrarFotoInicial();
  DB.vendas[0].total = 120; // força reenvio do registro
  const r = await persistencia.aguardarConfirmacao(persistencia.marcarSujo(), 2000);
  assert.equal(r.ok, true, JSON.stringify(r.falhas));
  const gravada = banco.vendas.get('10');
  assert.equal(gravada.total, 120);
  assert.equal(gravada.cliente_nome, 'Balcão');
  assert.ok(!('cliente' in gravada) && !('campo_novo' in gravada), 'colunas fora do schema ficaram de fora');
});
