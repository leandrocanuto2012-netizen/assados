'use strict';
// Porte da empresa + modulos automaticos segmento x porte
// (Leandro 2026-12-28). Puro, sem servidor/banco.
const assert = require('assert');
const porte = require('../porte-empresa');

// Categorias exatas e valores estaveis
assert.deepStrictEqual(porte.PORTES_EMPRESA.map(p => p.rotulo),
  ['MEI', 'Micro', 'Pequena', 'Grande', 'Acima de 500 funcionários']);
assert.deepStrictEqual(porte.VALORES_PORTE, ['mei', 'micro', 'pequena', 'grande', 'acima_500']);
assert.strictEqual(porte.faixaDoPorte('mei'), '1-2');
assert.strictEqual(porte.faixaDoPorte('micro'), '3-5'); // 3 entra no Micro (declarado)
assert.strictEqual(porte.faixaDoPorte('pequena'), '6-20');
assert.strictEqual(porte.faixaDoPorte('grande'), '21-500');
assert.strictEqual(porte.faixaDoPorte('acima_500'), 'mais-500');
assert.strictEqual(porte.porteValido('gigante'), false);
assert.strictEqual(porte.porteValido(''), false);
// Faixa antiga 6-500 nao inventa porte; faixas novas mapeiam
assert.strictEqual(porte.porteDaFaixa('6-500'), null);
assert.strictEqual(porte.porteDaFaixa('6-20'), 'pequena');
assert.ok(porte.FAIXAS_FUNCIONARIOS.includes('6-500'));

// Camadas crescentes sobre um padrao completo tipo comercio+segmento
const completo = ['dashboard', 'configuracoes', 'clientes', 'crm', 'funcionarios', 'ponto',
  'contas', 'tesouraria', 'financeiro', 'fluxo-caixa', 'agenda', 'meeting', 'pedidos-site',
  'bot-config', 'bot-celular', 'ia-vendas', 'meta-ia', 'caixa', 'pdv', 'vendas', 'estoque',
  'compras', 'fornecedores', 'clientes-crm', 'crm_leads', 'patrimonio', 'transporte',
  'barb-clientes', 'barb-agenda', 'barb-vendas', 'barb-sorteios'];
const camadas = porte.camadasPorPorte(completo, 'barbearia');
const totais = camadas.map(c => c.total_modulos);
assert.ok(totais[0] < totais[1] && totais[1] < totais[2] && totais[2] <= totais[3] && totais[3] === totais[4],
  'camadas crescentes: ' + totais.join(','));
const mei = camadas[0].modulos;
for (const essencial of ['dashboard', 'caixa', 'pdv', 'agenda', 'financeiro', 'pedidos-site', 'bot-config', 'ia-vendas', 'barb-clientes', 'barb-agenda']) {
  assert.ok(mei.includes(essencial), 'MEI mantem essencial ' + essencial);
}
for (const gestao of ['crm', 'clientes-crm', 'crm_leads', 'ponto', 'compras', 'meeting', 'patrimonio', 'transporte', 'unidades']) {
  assert.ok(!mei.includes(gestao), 'MEI nao traz gestao ' + gestao);
}
assert.ok(camadas[1].modulos.includes('crm') && camadas[1].modulos.includes('compras') && camadas[1].modulos.includes('ponto'));
assert.ok(!camadas[1].modulos.includes('meeting'));
assert.ok(camadas[2].modulos.includes('meeting') && camadas[2].modulos.includes('patrimonio'));
assert.ok(!camadas[2].modulos.includes('unidades'));
assert.ok(camadas[3].modulos.includes('unidades'), 'Grande traz matriz/filial');
assert.ok(camadas[4].modulos.includes('unidades'), 'Acima de 500 traz matriz/filial');
// adiciona = diferenca da camada anterior
assert.ok(camadas[1].adiciona.includes('crm'));
assert.ok(camadas[3].adiciona.includes('unidades'));
// Sem porte = completo (empresa antiga, comportamento de hoje)
assert.deepStrictEqual(porte.modulosPadraoSegmentoPorte(completo, 'barbearia', null), completo);
assert.deepStrictEqual(porte.modulosPadraoSegmentoPorte(completo, 'barbearia', 'invalido'), completo);
// Educacao: lista branca prevalece, sem unidades automatico
assert.ok(!porte.modulosPadraoSegmentoPorte(completo, 'educacao', 'acima_500').includes('unidades'));
// Segmento especifico desconhecido entra em todo porte
assert.ok(mei.includes('barb-sorteios'));

console.log('porte-empresa.test.js OK — totais barbearia-exemplo:', totais.join(' < '));
