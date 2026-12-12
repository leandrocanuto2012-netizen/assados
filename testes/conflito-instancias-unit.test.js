'use strict';
/**
 * Trava contra foto velha (item 5): DUAS instâncias do motor de
 * persistência sobre o mesmo banco falso — o cenário proibido hoje
 * (deploy sobreposto/réplica) não pode mais perder dado em silêncio
 * nos registros críticos:
 *  - os dois mudam o MESMO campo: o segundo recebe conflito claro,
 *    o banco mantém o primeiro valor e a memória do segundo adota
 *    a versão do banco (repetir parte do dado atual);
 *  - cada um muda um campo diferente: merge em 3 vias, os dois
 *    valores sobrevivem;
 *  - id novo colidindo com registro criado pela outra instância:
 *    conflito, sem sobrescrever;
 *  - exclusão de registro alterado pela outra: não apaga, restaura;
 *  - retry da própria escrita já confirmada: idempotente, sem conflito;
 *  - mapa JSON mesclável (versões): chaves diferentes mesclam.
 * Executar: node --test testes/conflito-instancias-unit.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { criarPersistencia } = require('../persistencia');

const CHAVE = { configuracoes_sistema: 'chave,empresa_id' };
const LEGADO = { configuracoes_sistema: 'chave' };

// Banco falso compartilhado: upsert por chave de conflito, select('*')
// .in(campo, valores) para a releitura da trava, delete .in/.eq.
function supabaseFalso(banco) {
  return {
    from(tabela) {
      banco[tabela] = banco[tabela] || new Map();
      const linhas = banco[tabela];
      const chaveDe = (r, campos) => campos.map(c => String(r[c] ?? '')).join('|');
      return {
        upsert(dados, opcoes) {
          const lista = Array.isArray(dados) ? dados : [dados];
          const campos = String(opcoes.onConflict).split(',').map(s => s.trim());
          const executar = () => {
            const gravadas = [];
            for (const r of lista) {
              const copia = { ...r };
              if (tabela === 'configuracoes_sistema' && copia.id_config === undefined) copia.id_config = 999;
              linhas.set(chaveDe(copia, campos), copia);
              gravadas.push({ ...copia });
            }
            return { data: gravadas, error: null };
          };
          const p = Promise.resolve().then(executar);
          p.select = () => p;
          return p;
        },
        select() {
          const filtros = [];
          const q = {
            in(campo, valores) { filtros.push(['in', campo, valores]); return q; },
            eq(campo, valor) { filtros.push(['eq', campo, valor]); return q; },
            then(resolve) {
              const data = [...linhas.values()]
                .filter(r => filtros.every(([tipo, campo, valor]) =>
                  tipo === 'in' ? valor.map(String).includes(String(r[campo])) : String(r[campo]) === String(valor)))
                .map(r => ({ ...r }));
              return resolve({ data, error: null });
            }
          };
          return q;
        },
        delete() {
          const filtros = [];
          const q = {
            in(campo, valores) { filtros.push(['in', campo, valores]); return q; },
            eq(campo, valor) { filtros.push(['eq', campo, valor]); return q; },
            then(resolve) {
              for (const [k, r] of [...linhas.entries()]) {
                const casa = filtros.every(([tipo, campo, valor]) =>
                  tipo === 'in' ? valor.map(String).includes(String(r[campo])) : String(r[campo]) === String(valor));
                if (casa) linhas.delete(k);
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

// Uma "instância": memória própria carregada do banco compartilhado.
function instancia(banco, tabelas) {
  const DB = {};
  for (const tabela of tabelas) {
    DB[tabela] = [...(banco[tabela] || new Map()).values()].map(r => ({ ...r }));
  }
  const persistencia = criarPersistencia({
    supabase: supabaseFalso(banco),
    tabelas,
    chaveConflito: CHAVE,
    chaveLegado: LEGADO,
    obterLinhas: (t) => DB[t] || [],
    tabelasProtegidas: tabelas,
    registroForaDaTrava: (tabela, row) => tabela === 'configuracoes_sistema' && String((row && row.chave) || '') === 'instancia_servidor',
    chavesMesclaJSON: ['versoes_registros', 'idempotencia_criacoes'],
    log: { log() {}, warn() {}, error() {} }
  });
  persistencia.registrarFotoInicial();
  return { DB, persistencia };
}

function bancoCom(tabela, linhas) {
  const banco = { [tabela]: new Map() };
  const campos = String(CHAVE[tabela] || 'id').split(',');
  for (const r of linhas) banco[tabela].set(campos.map(c => String(r[c] ?? '')).join('|'), { ...r });
  return banco;
}

test('mesmo campo nas duas instâncias: conflito claro, sem perda silenciosa', async () => {
  const banco = bancoCom('caixas', [{ id: 1, status: 'aberto', saldo_atual: 100, unidade_id: 1 }]);
  const a = instancia(banco, ['caixas']);
  const b = instancia(banco, ['caixas']);
  // Instância A movimenta e confirma.
  a.DB.caixas[0].saldo_atual = 150;
  const ra = await a.persistencia.aguardarConfirmacao(a.persistencia.marcarSujo(), 2000);
  assert.equal(ra.ok, true);
  // Instância B, com a foto velha (100), tenta gravar 80 por cima.
  b.DB.caixas[0].saldo_atual = 80;
  const rb = await b.persistencia.aguardarConfirmacao(b.persistencia.marcarSujo(), 2000);
  assert.equal(rb.ok, false, 'conflito precisa aparecer, nunca sucesso falso');
  assert.equal(rb.falhas[0].operacao, 'conflito');
  assert.equal(banco.caixas.get('1').saldo_atual, 150, 'banco mantém o valor confirmado pela A');
  assert.equal(b.DB.caixas[0].saldo_atual, 150, 'memória da B adotou a versão do banco');
  assert.equal(b.persistencia.estado().conflitos_foto_velha.total, 1);
  // Repetir a operação partindo do dado atual funciona.
  b.DB.caixas[0].saldo_atual = 130;
  const rb2 = await b.persistencia.aguardarConfirmacao(b.persistencia.marcarSujo(), 2000);
  assert.equal(rb2.ok, true);
  assert.equal(banco.caixas.get('1').saldo_atual, 130);
});

test('campos diferentes nas duas instâncias: merge preserva os dois', async () => {
  const banco = bancoCom('contas', [{ id: 1, descricao: 'Aluguel', valor: 1000, status: 'ABERTO' }]);
  const a = instancia(banco, ['contas']);
  const b = instancia(banco, ['contas']);
  a.DB.contas[0].status = 'AGUARDANDO_CAIXA';
  assert.equal((await a.persistencia.aguardarConfirmacao(a.persistencia.marcarSujo(), 2000)).ok, true);
  b.DB.contas[0].descricao = 'Aluguel da loja';
  const rb = await b.persistencia.aguardarConfirmacao(b.persistencia.marcarSujo(), 2000);
  assert.equal(rb.ok, true, JSON.stringify(rb.falhas));
  const gravada = banco.contas.get('1');
  assert.equal(gravada.status, 'AGUARDANDO_CAIXA', 'mudança da A não reverteu');
  assert.equal(gravada.descricao, 'Aluguel da loja', 'mudança da B gravou');
  assert.equal(b.DB.contas[0].status, 'AGUARDANDO_CAIXA', 'memória da B adotou o campo da A');
});

test('id novo colidindo com a outra instância: conflito, sem sobrescrever', async () => {
  const banco = bancoCom('produtos', [{ id: 1, nome: 'Existente' }]);
  const a = instancia(banco, ['produtos']);
  const b = instancia(banco, ['produtos']);
  a.DB.produtos.push({ id: 2, nome: 'Produto da A' });
  assert.equal((await a.persistencia.aguardarConfirmacao(a.persistencia.marcarSujo(), 2000)).ok, true);
  // B calcula o mesmo nextId=2 para outro produto.
  b.DB.produtos.push({ id: 2, nome: 'Produto da B' });
  const rb = await b.persistencia.aguardarConfirmacao(b.persistencia.marcarSujo(), 2000);
  assert.equal(rb.ok, false);
  assert.equal(rb.falhas[0].operacao, 'conflito');
  assert.equal(banco.produtos.get('2').nome, 'Produto da A', 'produto da A intacto');
  assert.equal(b.DB.produtos.find(p => p.id === 2).nome, 'Produto da A');
});

test('exclusão de registro alterado pela outra instância não apaga', async () => {
  const banco = bancoCom('estoque', [{ id: 1, produto_id: 9, qty: 10 }]);
  const a = instancia(banco, ['estoque']);
  const b = instancia(banco, ['estoque']);
  a.DB.estoque[0].qty = 7; // venda baixou o estoque na A
  assert.equal((await a.persistencia.aguardarConfirmacao(a.persistencia.marcarSujo(), 2000)).ok, true);
  b.DB.estoque = []; // B exclui com a foto velha
  const rb = await b.persistencia.aguardarConfirmacao(b.persistencia.marcarSujo(), 2000);
  assert.equal(rb.ok, false);
  assert.equal(banco.estoque.get('1').qty, 7, 'registro continua no banco');
  assert.equal(b.DB.estoque.length, 1, 'registro restaurado na memória da B');
  assert.equal(b.DB.estoque[0].qty, 7);
});

test('registro excluído pela outra e editado aqui não ressuscita', async () => {
  const banco = bancoCom('clientes', [{ id: 1, nome: 'Maria' }]);
  const a = instancia(banco, ['clientes']);
  const b = instancia(banco, ['clientes']);
  a.DB.clientes = [];
  assert.equal((await a.persistencia.aguardarConfirmacao(a.persistencia.marcarSujo(), 2000)).ok, true);
  b.DB.clientes[0].nome = 'Maria Silva';
  const rb = await b.persistencia.aguardarConfirmacao(b.persistencia.marcarSujo(), 2000);
  assert.equal(rb.ok, false);
  assert.equal(banco.clientes.size, 0, 'excluído continua excluído');
  assert.equal(b.DB.clientes.length, 0, 'memória da B adotou a exclusão');
});

test('retry da própria escrita já confirmada é idempotente', async () => {
  const banco = bancoCom('contas', [{ id: 1, valor: 10 }]);
  const a = instancia(banco, ['contas']);
  a.DB.contas.push({ id: 2, valor: 20 });
  assert.equal((await a.persistencia.aguardarConfirmacao(a.persistencia.marcarSujo(), 2000)).ok, true);
  // Simula restart com foto antiga reenviando o mesmo registro idêntico:
  const b = instancia(banco, ['contas']);
  b.DB.contas = b.DB.contas.filter(c => c.id !== 2);
  b.persistencia.registrarFotoInicial();
  b.DB.contas.push({ id: 2, valor: 20 });
  const rb = await b.persistencia.aguardarConfirmacao(b.persistencia.marcarSujo(), 2000);
  assert.equal(rb.ok, true, 'mesmo conteúdo não é conflito');
  assert.equal(banco.contas.size, 2, 'sem duplicar');
});

test('mapa JSON de versões mescla chaves das duas instâncias', async () => {
  const banco = bancoCom('configuracoes_sistema', [
    { chave: 'versoes_registros', valor: '{"produtos:1":2}', empresa_id: 1, id_config: 5 }
  ]);
  const a = instancia(banco, ['configuracoes_sistema']);
  const b = instancia(banco, ['configuracoes_sistema']);
  a.DB.configuracoes_sistema[0].valor = '{"produtos:1":3}';
  assert.equal((await a.persistencia.aguardarConfirmacao(a.persistencia.marcarSujo(), 2000)).ok, true);
  b.DB.configuracoes_sistema[0].valor = '{"produtos:1":2,"clientes:9":2}';
  const rb = await b.persistencia.aguardarConfirmacao(b.persistencia.marcarSujo(), 2000);
  assert.equal(rb.ok, true, JSON.stringify(rb.falhas));
  const mesclado = JSON.parse(banco.configuracoes_sistema.get('versoes_registros|1').valor);
  assert.deepEqual(mesclado, { 'produtos:1': 3, 'clientes:9': 2 }, 'nenhuma versão se perdeu');
});

test('heartbeat da instância fica fora da trava (deploy sobreposto)', async () => {
  const banco = bancoCom('configuracoes_sistema', [
    { chave: 'instancia_servidor', valor: '{"id":"a"}', empresa_id: 1, id_config: 1 }
  ]);
  const a = instancia(banco, ['configuracoes_sistema']);
  const b = instancia(banco, ['configuracoes_sistema']);
  a.DB.configuracoes_sistema[0].valor = '{"id":"a2"}';
  assert.equal((await a.persistencia.aguardarConfirmacao(a.persistencia.marcarSujo(), 2000)).ok, true);
  b.DB.configuracoes_sistema[0].valor = '{"id":"b2"}';
  const rb = await b.persistencia.aguardarConfirmacao(b.persistencia.marcarSujo(), 2000);
  assert.equal(rb.ok, true, 'heartbeat não trava o deploy');
});
