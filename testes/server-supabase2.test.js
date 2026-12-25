'use strict';
// Teste da camada server-supabase2 sem subir o servidor inteiro:
// app falso captura as rotas registradas e o contexto e injetado.
const assert = require('assert');
const { montar, MODULOS } = require('../server-supabase2');

function appFalso() {
  const rotas = [];
  return {
    rotas,
    get(caminho, handler) { rotas.push({ metodo: 'GET', caminho, handler }); },
    post(caminho, handler) { rotas.push({ metodo: 'POST', caminho, handler }); },
    use() {}
  };
}

const contexto = {
  obterDB: () => ({ empresas: [] }),
  empresaIdDe: (req) => Number(req.usuario && req.usuario.empresa_id) || null,
  daEmpresa: (req, lista) => lista,
  saveDB: () => {},
  agora: () => '2026-12-25T20:10:00.000Z',
  erroCliente: (e, m) => m || 'erro'
};

// Monta e registra a rota de status
const app = appFalso();
const resultado = montar(app, contexto);
assert.deepStrictEqual(resultado.modulos, ['status']);
assert.strictEqual(app.rotas.length, 1);
assert.strictEqual(app.rotas[0].metodo, 'GET');
assert.strictEqual(app.rotas[0].caminho, '/api/v2/status');

// Status devolve a empresa da sessao e nenhum dado de cliente
let corpo = null;
app.rotas[0].handler(
  { usuario: { empresa_id: 13 } },
  { json: (v) => { corpo = v; } }
);
assert.strictEqual(corpo.sucesso, true);
assert.strictEqual(corpo.servidor, 'server-supabase2');
assert.strictEqual(corpo.empresa_id, 13);
assert.deepStrictEqual(corpo.modulos, ['status']);
assert.strictEqual(corpo.hora, '2026-12-25T20:10:00.000Z');

// Sem empresa na sessao: empresa_id null, nunca chuta empresa 1
corpo = null;
app.rotas[0].handler({ usuario: null }, { json: (v) => { corpo = v; } });
assert.strictEqual(corpo.empresa_id, null);

// Contexto incompleto: recusa montar com erro claro
assert.throws(() => montar(appFalso(), { obterDB: () => ({}) }), /contexto incompleto/);
assert.throws(() => montar(null, contexto), /app Express/);

// Registro so tem modulo da camada nova
assert.ok(MODULOS.every((m) => typeof m.registrar === 'function'));

console.log('server-supabase2: todos os casos passaram');
