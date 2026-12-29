'use strict';
// ETL (extrair -> transformar -> carregar) — Leandro
// 2026-12-29, tecnologias da vaga FranQ. Puro, sem
// servidor/banco, so dado ficticio local.
const assert = require('assert');
const { executarETL, transformarLote } = require('../etl');

(async () => {
  // Fluxo completo: extrai, transforma, carrega
  let carregado = null;
  const r1 = await executarETL({
    extrair: () => [{ nome: '  Ana ', valor: '10' }, { nome: 'Beto', valor: '20' }],
    transformar: (r) => ({ nome: r.nome.trim(), valor: Number(r.valor) }),
    carregar: (registros) => { carregado = registros; }
  });
  assert.deepStrictEqual(carregado, [{ nome: 'Ana', valor: 10 }, { nome: 'Beto', valor: 20 }]);
  assert.deepStrictEqual(r1, { extraidos: 2, transformados: 2, carregados: 2, descartados: 0, erros: [] });

  // Vazio: extrair [] (e null) carrega [] e zera, sem erro
  for (const vazio of [[], null, undefined]) {
    let recebeu = 'nao-chamou';
    const r = await executarETL({
      extrair: () => vazio,
      transformar: (r) => r,
      carregar: (registros) => { recebeu = registros; }
    });
    assert.deepStrictEqual(recebeu, []);
    assert.deepStrictEqual(r, { extraidos: 0, transformados: 0, carregados: 0, descartados: 0, erros: [] });
  }

  // Descarte (null) conta separado; expansao (lista) vira N
  const r2 = await executarETL({
    extrair: () => [1, 2, 3],
    transformar: (n) => (n === 2 ? null : [n, n * 10]),
    carregar: () => {}
  });
  assert.strictEqual(r2.descartados, 1);
  assert.strictEqual(r2.transformados, 4);

  // Erro em UM registro nao derruba o lote
  let lote = null;
  const r3 = await executarETL({
    extrair: () => [{ ok: true }, { ok: false }, { ok: true }],
    transformar: (r) => { if (!r.ok) throw new Error('registro ruim'); return r; },
    carregar: (registros) => { lote = registros; }
  });
  assert.strictEqual(lote.length, 2);
  assert.strictEqual(r3.erros.length, 1);
  assert.strictEqual(r3.erros[0].etapa, 'transformar');
  assert.strictEqual(r3.erros[0].indice, 1);

  // pararNoErro: primeiro erro de transformacao derruba
  await assert.rejects(
    executarETL({
      extrair: () => [1],
      transformar: () => { throw new Error('para tudo'); },
      carregar: () => {},
      pararNoErro: true
    }),
    /para tudo/
  );

  // Erro de extrair e de carregar rejeita (sem sucesso fingido)
  await assert.rejects(
    executarETL({ extrair: () => { throw new Error('sem origem'); }, carregar: () => {} }),
    /sem origem/
  );
  await assert.rejects(
    executarETL({ extrair: () => [1], carregar: () => { throw new Error('sem destino'); } }),
    /sem destino/
  );

  // Assincrono nas tres etapas + carregar devolvendo contagem
  const r4 = await executarETL({
    extrair: async () => [1, 2],
    transformar: [async (n) => n + 1, (n) => n * 2],
    carregar: async (registros) => registros.length
  });
  assert.deepStrictEqual(
    { e: r4.extraidos, t: r4.transformados, c: r4.carregados },
    { e: 2, t: 2, c: 2 }
  );

  // Sem transformar = identidade
  let ident = null;
  await executarETL({ extrair: () => ['a'], carregar: (r) => { ident = r; } });
  assert.deepStrictEqual(ident, ['a']);

  // transformarLote puro: compoe, descarta e isola erro
  const lote2 = transformarLote([1, 2, 3], [(n) => n * 2, (n) => (n === 4 ? null : n)]);
  assert.deepStrictEqual(lote2.registros, [2, 6]);
  assert.strictEqual(lote2.descartados, 1);
  assert.deepStrictEqual(lote2.erros, []);

  // Validacao clara de entrada
  await assert.rejects(executarETL({ carregar: () => {} }), TypeError);
  await assert.rejects(executarETL({ extrair: () => 42, carregar: () => {} }), TypeError);
  assert.throws(() => transformarLote([1], ['nao-funcao']), TypeError);

  console.log('etl-unit.test.js OK');
})().catch((erro) => { console.error(erro); process.exit(1); });
