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
assert.deepStrictEqual(resultado.modulos, ['status', 'vendedora-simuladores', 'credito-imobiliario-simuladores', 'loja-departamentos', 'infinitepay-checkout', 'lava-car', 'mecanica', 'resort', 'estacionamento', 'fast-food', 'gestao-inteligente', 'motel', 'academia', 'usuarios-padrao', 'posto', 'petshop', 'sorveteria', 'borracharia', 'sacolao', 'barbearia', 'salao']);
assert.strictEqual(app.rotas.length, 67);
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
assert.deepStrictEqual(corpo.modulos, ['status', 'vendedora-simuladores', 'credito-imobiliario-simuladores', 'loja-departamentos', 'infinitepay-checkout', 'lava-car', 'mecanica', 'resort', 'estacionamento', 'fast-food', 'gestao-inteligente', 'motel', 'academia', 'usuarios-padrao', 'posto', 'petshop', 'sorveteria', 'borracharia', 'sacolao', 'barbearia', 'salao']);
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

// Simuladores Credito Imobiliario: tetos normativos e recusa sem parametro
const { simularCreditoImobiliario } = require('../server-supabase2/rotas/credito-imobiliario-simuladores');
let r = simularCreditoImobiliario({ modalidades: ['cgi'], cgi_valor_avaliacao: 1000000, cgi_valor_pretendido: 500000, cgi_taxa_anual_percentual: 12, cgi_prazo_meses: 240 });
assert.strictEqual(r.resultados[0].ltv_percentual, 50);
assert.ok(r.resultados[0].parcela_primeira > 5000);
assert.ok(simularCreditoImobiliario({ modalidades: ['cgi'], cgi_valor_avaliacao: 1000000, cgi_valor_pretendido: 700000, cgi_taxa_anual_percentual: 12, cgi_prazo_meses: 240 }).erro.includes('60%'));
r = simularCreditoImobiliario({ modalidades: ['consorcio'], consorcio_credito: 500000, consorcio_prazo_meses: 200, consorcio_taxa_administracao_percentual: 20, consorcio_lance_embutido: 100000 });
assert.strictEqual(r.resultados[0].parcela, 3000);
assert.strictEqual(r.resultados[0].credito_liquido_apos_lance_embutido, 400000);
r = simularCreditoImobiliario({ modalidades: ['interveniente_quitante'], iq_preco_venda: 800000, iq_valor_avaliacao: 800000, iq_saldo_devedor_liquidacao: 300000, iq_valor_financiamento: 600000, iq_taxa_anual_percentual: 11, iq_prazo_meses: 360 });
assert.strictEqual(r.resultados[0].liquido_vendedor, 500000);
assert.strictEqual(r.resultados[0].entrada_comprador, 200000);
assert.ok(simularCreditoImobiliario({ modalidades: ['interveniente_quitante'], iq_preco_venda: 800000, iq_valor_avaliacao: 800000, iq_saldo_devedor_liquidacao: 300000, iq_valor_financiamento: 700000, iq_taxa_anual_percentual: 11, iq_prazo_meses: 360 }).erro.includes('80%'));
r = simularCreditoImobiliario({ modalidades: ['custeio_rural'], custeio_ano_agricola: '2026/2027', custeio_valor: 100000, custeio_taxa_anual_percentual: 9, custeio_prazo_meses: 12 });
assert.strictEqual(r.resultados[0].pagamento_unico_vencimento, 109000);
const pronafBase = { modalidades: ['pronaf'], pronaf_ano_agricola: '2026/2027', pronaf_valor: 50000, pronaf_categoria: 'alimentos_basicos', pronaf_tipo_prazo: 'agricola_demais', pronaf_taxa_anual_percentual: 2, pronaf_prazo_meses: 11, pronaf_caf_valido: 'Sim', pronaf_area_modulos_fiscais: 2, pronaf_renda_bruta_familiar: 200000, pronaf_percentual_renda_estabelecimento: 80 };
r = simularCreditoImobiliario(pronafBase);
assert.strictEqual(r.resultados[0].teto_taxa_anual_percentual, 2);
assert.ok(simularCreditoImobiliario({ ...pronafBase, pronaf_taxa_anual_percentual: 5 }).erro.includes('teto'));
assert.ok(simularCreditoImobiliario({ ...pronafBase, pronaf_valor: 300000 }).erro.includes('250 mil'));
assert.ok(simularCreditoImobiliario({ ...pronafBase, pronaf_caf_valido: 'Não' }).erro.includes('CAF'));
assert.ok(simularCreditoImobiliario({ modalidades: ['cgi'], cgi_valor_avaliacao: 1000000, cgi_valor_pretendido: 100000, cgi_prazo_meses: 120 }).erro.includes('informe a taxa'));
console.log('credito-imobiliario-simuladores: todos os casos passaram');
