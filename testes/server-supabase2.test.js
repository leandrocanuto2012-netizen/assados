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
assert.deepStrictEqual(resultado.modulos, ['status', 'vendedora-simuladores']);
assert.strictEqual(app.rotas.length, 3);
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
assert.deepStrictEqual(corpo.modulos, ['status', 'vendedora-simuladores']);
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

// Simuladores Vendedora: calculo com parametro informado, recusa sem taxa
const { simularVeiculo } = require('../server-supabase2/rotas/vendedora-simuladores');
const sim = simularVeiculo({ valor_veiculo: 100000, entrada: 20000, prazo_meses: 48, renda_mensal: 10000,
  cdc_taxa_mensal_percentual: 1.49, leasing_taxa_mensal_percentual: 1.2, leasing_residual_percentual: 20,
  consorcio_taxa_administracao_percentual: 15, consorcio_fundo_reserva_percentual: 2, consorcio_seguro_mensal: 50 });
assert.strictEqual(sim.resultados.length, 3);
const cdc = sim.resultados.find(r => r.modalidade === 'cdc');
assert.strictEqual(cdc.valor_financiado, 80000);
assert.ok(cdc.parcela > 2300 && cdc.parcela < 2400, 'parcela CDC PRICE 1,49% 48x');
const cons = sim.resultados.find(r => r.modalidade === 'consorcio');
assert.strictEqual(cons.total_plano, 119400);
assert.strictEqual(cons.parcela, 2487.5);
const lea = sim.resultados.find(r => r.modalidade === 'leasing');
assert.strictEqual(lea.valor_residual, 20000);
assert.ok(lea.parcela > 0 && lea.total_com_entrada_e_residual > 100000);
assert.ok(simularVeiculo({ valor_veiculo: 100000, prazo_meses: 48, modalidades: ['cdc'] }).erro.includes('informe a taxa'));
assert.ok(simularVeiculo({ valor_veiculo: 100000, prazo_meses: 48, modalidades: ['consorcio'] }).erro.includes('taxa de administração'));
assert.ok(simularVeiculo({ valor_veiculo: -1, prazo_meses: 48 }).erro);
assert.ok(simularVeiculo({ valor_veiculo: 100000, entrada: 100000, prazo_meses: 48 }).erro);
console.log('vendedora-simuladores: todos os casos passaram');
