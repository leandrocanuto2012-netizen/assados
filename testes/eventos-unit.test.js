'use strict';
// Eventos (pub/sub) — Leandro 2026-12-29, tecnologias
// da vaga FranQ. Puro, sem servidor/banco, sem dado real.
const assert = require('assert');
const { criarBarramento } = require('../eventos');

(async () => {
  // Assinar + publicar entrega dados e nome do evento
  const bus = criarBarramento();
  const recebidos = [];
  bus.assinar('venda.registrada', (dados, meta) => recebidos.push([dados.id, meta.evento]));
  const r1 = bus.publicar('venda.registrada', { id: 7 });
  assert.deepStrictEqual(recebidos, [[7, 'venda.registrada']]);
  assert.deepStrictEqual(r1, { entregues: 1, falhas: [] });

  // Vazio: publicar sem ouvinte e valido, nao e erro
  assert.deepStrictEqual(bus.publicar('ninguem.escuta', {}), { entregues: 0, falhas: [] });
  assert.strictEqual(bus.totalOuvintes('ninguem.escuta'), 0);

  // Cancelar pela funcao devolvida; idempotente
  let chamadas = 0;
  const cancelar = bus.assinar('estoque.baixo', () => { chamadas += 1; });
  bus.publicar('estoque.baixo', {});
  assert.strictEqual(cancelar(), true);
  assert.strictEqual(cancelar(), false);
  bus.publicar('estoque.baixo', {});
  assert.strictEqual(chamadas, 1);

  // Cancelar por referencia (cancelar(evento, ouvinte))
  const ouvinte = () => { chamadas += 10; };
  bus.assinar('estoque.baixo', ouvinte);
  assert.strictEqual(bus.cancelar('estoque.baixo', ouvinte), true);
  assert.strictEqual(bus.cancelar('estoque.baixo', ouvinte), false);
  bus.publicar('estoque.baixo', {});
  assert.strictEqual(chamadas, 1);

  // Erro de um ouvinte nao derruba os outros nem quem publica
  const errosLog = [];
  const bus2 = criarBarramento({ aoErro: (e) => errosLog.push(e.evento) });
  const ordem = [];
  bus2.assinar('pedido.criado', () => ordem.push('antes'));
  bus2.assinar('pedido.criado', () => { throw new Error('falha proposital'); });
  bus2.assinar('pedido.criado', () => ordem.push('depois'));
  const r2 = bus2.publicar('pedido.criado', { id: 1 });
  assert.deepStrictEqual(ordem, ['antes', 'depois']);
  assert.strictEqual(r2.entregues, 2);
  assert.strictEqual(r2.falhas.length, 1);
  assert.strictEqual(r2.falhas[0].erro.message, 'falha proposital');
  assert.deepStrictEqual(errosLog, ['pedido.criado']);

  // '*' escuta todos (auditoria), sem duplicar no proprio '*'
  const vistos = [];
  bus2.assinar('*', (dados, meta) => vistos.push(meta.evento));
  bus2.publicar('a.um', {});
  bus2.publicar('b.dois', {});
  bus2.publicar('*', {});
  assert.deepStrictEqual(vistos, ['a.um', 'b.dois', '*']);

  // publicarAsync aguarda ouvinte assincrono e isola erro
  const bus3 = criarBarramento();
  const feitos = [];
  bus3.assinar('nota.emitida', async () => { feitos.push('ok'); });
  bus3.assinar('nota.emitida', async () => { throw new Error('async falhou'); });
  bus3.assinar('nota.emitida', async () => { feitos.push('tambem'); });
  const r3 = await bus3.publicarAsync('nota.emitida', {});
  assert.deepStrictEqual(feitos, ['ok', 'tambem']);
  assert.strictEqual(r3.entregues, 2);
  assert.strictEqual(r3.falhas.length, 1);

  // Validacao: evento vazio e ouvinte nao-funcao sao erro claro
  assert.throws(() => bus.assinar('', () => {}), TypeError);
  assert.throws(() => bus.assinar('x', 'nao-funcao'), TypeError);
  assert.throws(() => bus.publicar(null, {}), TypeError);

  // Barramentos isolados nao vazam assinatura
  const outro = criarBarramento();
  assert.strictEqual(outro.totalOuvintes(), 0);
  outro.limpar();
  bus.limpar('venda.registrada');
  assert.strictEqual(bus.totalOuvintes('venda.registrada'), 0);

  console.log('eventos-unit.test.js OK');
})().catch((erro) => { console.error(erro); process.exit(1); });
