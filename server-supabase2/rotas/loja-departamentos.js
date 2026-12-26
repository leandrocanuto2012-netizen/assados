'use strict';

// Loja de Departamentos (Leandro, 2026-12-25): departamento/setor,
// categoria, produto em grade (tamanho/cor/variação, SKU e código de
// barras), estoque por loja/setor, preço/promoção, venda espelho do PDV
// (caixa continua o existente — nada de caixa duplicado), provador/
// reserva, troca/devolução só de venda existente, crediário/cartão da
// loja com limite e taxa só informada, encomenda/retirada, fornecedor/
// compra, inventário, perdas, metas/comissão e cliente completo LGPD.
// Função nova: nasce no server-supabase2. Dados reais, nada forçado:
// preço, taxa e limite só os cadastrados/informados; sem eles o sistema
// declara a falta em vez de inventar.

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'loja_departamentos';
const COLECOES = [
  'departamentos_loja', 'categorias_loja', 'produtos_grade', 'estoque_grade',
  'precos_promocoes', 'vendas_loja', 'provador_reservas', 'trocas_devolucoes',
  'crediario_loja', 'encomendas_retirada', 'fornecedores_loja', 'compras_loja',
  'inventario_loja', 'perdas_loja', 'metas_comissoes', 'clientes_loja_dep'
];

// Escrita por cargo (null = todas). Leitura: equipe ampla lê o
// operacional; cliente da loja só lê o dele (filtrarDadosLojaDep).
const ESCRITA = {
  'gerente-loja-departamentos': null,
  'supervisor-departamento': ['departamentos_loja', 'categorias_loja', 'produtos_grade', 'estoque_grade',
    'precos_promocoes', 'vendas_loja', 'provador_reservas', 'trocas_devolucoes', 'encomendas_retirada',
    'inventario_loja', 'perdas_loja', 'metas_comissoes', 'clientes_loja_dep'],
  'vendedor-departamentos': ['clientes_loja_dep', 'vendas_loja', 'provador_reservas', 'encomendas_retirada', 'trocas_devolucoes'],
  'caixa-loja-departamentos': ['vendas_loja', 'trocas_devolucoes', 'crediario_loja', 'encomendas_retirada'],
  'estoquista-departamentos': ['produtos_grade', 'estoque_grade', 'inventario_loja', 'perdas_loja', 'compras_loja', 'fornecedores_loja'],
  'crediarista-loja': ['clientes_loja_dep', 'crediario_loja'],
  financeiro: ['crediario_loja', 'compras_loja', 'fornecedores_loja', 'metas_comissoes'],
  'cliente-loja-departamentos': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-loja-departamentos', 'supervisor-departamento',
  'vendedor-departamentos', 'caixa-loja-departamentos', 'estoquista-departamentos',
  'crediarista-loja', 'financeiro', 'caixa', 'vendedor', 'atendente', 'supervisor'];

function txt(v) { return String(v == null ? '' : v).trim(); }
function norm(v) {
  return txt(v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
}
function num(v) {
  if (v === null || v === undefined || txt(v) === '') return null;
  const n = Number(txt(v).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}
function inteiro(v) {
  const n = num(v);
  return n === null ? null : (Number.isInteger(n) ? n : NaN);
}
function arred(v) { return Math.round(v * 100) / 100; }
function dataValida(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(txt(s))) return false;
  const d = new Date(txt(s) + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === txt(s);
}
function diasEntre(deISO, ateISO) {
  return Math.round((Date.parse(ateISO + 'T00:00:00Z') - Date.parse(deISO + 'T00:00:00Z')) / 86400000);
}
function somarMesesISO(dataISO, meses) {
  const d = new Date(dataISO + 'T00:00:00Z');
  const dia = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + meses);
  if (d.getUTCDate() !== dia) d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}
function sim(v) { return ['sim', 's', 'true', '1'].includes(txt(v).toLowerCase()); }
function roleDe(req) {
  const u = (req && req.usuario) || {};
  return txt(u.role || u.cargo).toLowerCase();
}
function ehAdmin(req) {
  const u = (req && req.usuario) || {};
  return u.master === true || ['admin', 'adm', 'administrador', 'administrador geral'].includes(roleDe(req)) ||
    Number(u.nivel_permissao || 0) >= 6;
}

function podeColecaoLojaDep(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'cliente-loja-departamentos';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Cliente da loja (login pela matricula_acesso do cadastro) só vê os
// dados dele; catálogo/promoção sem custo; estoque só disponibilidade.
// Equipe lê conforme o cargo; quem não é da loja não lê nada daqui.
function filtrarDadosLojaDep(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || ['gerente', 'gerente-loja-departamentos', 'supervisor-departamento',
    'vendedor-departamentos', 'caixa-loja-departamentos', 'estoquista-departamentos',
    'crediarista-loja', 'financeiro'].includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'cliente-loja-departamentos') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const clientes = (dados.clientes_loja_dep || []).filter(r => txt(r.matricula_acesso).toLowerCase() === mat && mat);
  const ids = new Set(clientes.map(r => String(r.id)));
  const meu = r => ids.has(String(r.cliente_id || '')) || (mat && txt(r.cliente_matricula).toLowerCase() === mat);
  for (const c of COLECOES) {
    if (c === 'clientes_loja_dep') saida[c] = clientes.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (['departamentos_loja', 'categorias_loja', 'precos_promocoes'].includes(c)) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    else if (c === 'produtos_grade') saida[c] = (dados[c] || []).map(r => { const x = { ...r }; delete x.custo; delete x.fornecedor_id; return x; });
    else if (c === 'estoque_grade') saida[c] = (dados[c] || []).map(r => ({
      id: r.id, sku: r.sku, produto_nome: r.produto_nome, loja: r.loja, setor: r.setor,
      disponivel: Math.max(0, (num(r.quantidade) || 0) - (num(r.quantidade_reservada) || 0))
    }));
    else if (['vendas_loja', 'provador_reservas', 'trocas_devolucoes', 'crediario_loja', 'encomendas_retirada'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => ({ ...r }));
    } else saida[c] = [];
  }
  return saida;
}

function produtoPorSku(dados, sku) {
  const alvo = norm(sku);
  if (!alvo) return null;
  return (dados.produtos_grade || []).find(p => norm(p.sku) === alvo) || null;
}
function estoqueDoSku(dados, sku, loja, setor) {
  return (dados.estoque_grade || []).filter(e => norm(e.sku) === norm(sku) &&
    (!txt(loja) || norm(e.loja) === norm(loja)) && (!txt(setor) || norm(e.setor) === norm(setor)));
}
function disponivelSku(dados, sku, loja, setor) {
  return estoqueDoSku(dados, sku, loja, setor)
    .reduce((s, e) => s + Math.max(0, (num(e.quantidade) || 0) - (num(e.quantidade_reservada) || 0)), 0);
}

// Crediário/cartão da loja: parcela PRICE só com taxa informada; sem
// taxa, divide o valor sem juros e declara — nenhuma taxa inventada.
function calcularCrediario(valor, parcelas, taxaMensalPercentual) {
  const v = num(valor); const p = inteiro(parcelas);
  if (!Number.isFinite(v) || v <= 0) return { erro: 'Informe o valor da compra no crediário (maior que zero).' };
  if (!Number.isFinite(p) || p < 1 || p > 36) return { erro: 'Parcelas do crediário entre 1 e 36.' };
  const taxa = num(taxaMensalPercentual);
  if (taxa !== null && (!Number.isFinite(taxa) || taxa < 0 || taxa > 20)) {
    return { erro: 'Taxa mensal do crediário entre 0 e 20% ao mês (só a informada pela loja).' };
  }
  let parcela;
  if (taxa === null || taxa === 0) parcela = v / p;
  else {
    const i = taxa / 100; const f = Math.pow(1 + i, p);
    parcela = v * i * f / (f - 1);
  }
  return {
    valor: arred(v), parcelas: p, taxa_mensal_percentual: taxa,
    valor_parcela: arred(parcela), total: arred(parcela * p),
    juros_total: arred(parcela * p - v),
    aviso: taxa === null
      ? 'Sem taxa informada: parcelas sem juros (valor dividido). Informe a taxa da loja para calcular com juros.'
      : 'Parcela PRICE com a taxa informada pela loja; CET, seguros e tarifas são do contrato.'
  };
}

// extras: { vendasExistentes: [ids/números das vendas do PDV da empresa],
//           hoje: 'AAAA-MM-DD' }
function validarRegistroLojaDep(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado nesta loja. Edite o registro existente em vez de duplicar.' : null;
  };
  const existeId = (col, id) => (dados[col] || []).some(r => String(r.id) === txt(id));
  const clienteExiste = () => {
    if (!txt(registro.cliente_id)) return 'Informe o ID do cliente (cadastre em Clientes da loja).';
    return existeId('clientes_loja_dep', registro.cliente_id) ? null : 'Cliente não encontrado nesta loja. Confira o ID em Clientes da loja.';
  };
  const skuExiste = (obrigatorio) => {
    if (!txt(registro.sku)) return obrigatorio ? 'Informe o SKU da variação (grade tamanho/cor).' : null;
    return produtoPorSku(dados, registro.sku) ? null : 'SKU não encontrado na grade de produtos desta loja. Cadastre o produto/variação antes.';
  };
  for (const campo of ['data', 'inicio', 'fim', 'vencimento', 'primeiro_vencimento', 'previsao_entrega',
    'previsao_retirada', 'validade_reserva', 'nascimento']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };
  const qtdInteira = (campo, rotulo, minimo) => {
    const v = inteiro(registro[campo]);
    if (v === null) return 'Informe ' + rotulo + '.';
    if (!Number.isFinite(v) || v < minimo) return rotulo + ' precisa ser número inteiro maior ou igual a ' + minimo + ' (estoque da grade nunca fica negativo).';
    return null;
  };

  if (colecao === 'departamentos_loja') {
    if (!txt(registro.nome)) return 'Informe o nome do departamento/setor (ex.: Calçados, Esporte, Eletro).';
    const e = dup('nome', 'Departamento') || dup('codigo', 'Código do departamento');
    if (e) return e;
    registro.resultado = 'Departamento ' + txt(registro.nome) + (txt(registro.setor) ? ' · setor ' + txt(registro.setor) : '') + ' cadastrado.';
    return null;
  }
  if (colecao === 'categorias_loja') {
    if (!txt(registro.nome)) return 'Informe o nome da categoria (ex.: Tênis corrida, Camisetas).';
    if (txt(registro.departamento_id) && !existeId('departamentos_loja', registro.departamento_id)) {
      return 'Departamento não encontrado nesta loja. Confira o ID em Departamentos/setores.';
    }
    const repetida = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      norm(r.nome) === norm(registro.nome) && String(r.departamento_id || '') === txt(registro.departamento_id));
    if (repetida) return 'Categoria já cadastrada neste departamento. Edite a existente em vez de duplicar.';
    registro.resultado = 'Categoria ' + txt(registro.nome) + ' cadastrada.';
    return null;
  }
  if (colecao === 'clientes_loja_dep') {
    if (!txt(registro.nome)) return 'Informe o nome do cliente.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do cliente precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do cliente') || dup('matricula_acesso', 'Matrícula de acesso do cliente');
    if (e) return e;
    for (const [campo, rotulo] of [['limite_crediario', 'Limite de crediário'], ['limite_cartao_loja', 'Limite do cartão da loja']]) {
      const erro = naoNegativo(campo, rotulo); if (erro) return erro;
    }
    registro.resultado = 'Cliente ' + txt(registro.nome) + ' cadastrado' +
      (num(registro.limite_crediario) !== null ? ' com limite de crediário de R$ ' + num(registro.limite_crediario).toFixed(2) : ' (sem limite de crediário informado — crediário exige limite cadastrado)') + '.';
    return null;
  }
  if (colecao === 'produtos_grade') {
    if (!txt(registro.nome)) return 'Informe o nome do produto.';
    if (!txt(registro.sku)) return 'Informe o SKU da variação — cada tamanho/cor/variação tem o seu SKU.';
    const e = dup('sku', 'SKU') || dup('codigo_barras', 'Código de barras');
    if (e) return e;
    if (!txt(registro.tamanho) && !txt(registro.cor) && !txt(registro.variacao)) {
      return 'Informe a grade da variação: tamanho, cor ou outra variação (voltagem, capacidade...).';
    }
    if (txt(registro.departamento_id) && !existeId('departamentos_loja', registro.departamento_id)) return 'Departamento não encontrado nesta loja.';
    if (txt(registro.categoria_id) && !existeId('categorias_loja', registro.categoria_id)) return 'Categoria não encontrada nesta loja.';
    for (const [campo, rotulo] of [['preco_venda', 'Preço de venda'], ['custo', 'Custo'], ['estoque_minimo', 'Estoque mínimo']]) {
      const erro = naoNegativo(campo, rotulo); if (erro) return erro;
    }
    registro.resultado = 'Variação ' + txt(registro.sku) + ' (' +
      [registro.tamanho, registro.cor, registro.variacao].map(txt).filter(Boolean).join(' · ') + ')' +
      (num(registro.preco_venda) !== null ? ' por R$ ' + num(registro.preco_venda).toFixed(2) : ' sem preço informado — informe o preço antes de vender (nenhum preço é inventado)') + '.';
    return null;
  }
  if (colecao === 'estoque_grade') {
    const e = skuExiste(true); if (e) return e;
    if (!txt(registro.loja) && !txt(registro.setor)) return 'Informe a loja e/ou o setor deste estoque (ex.: Loja Centro · Calçados).';
    const erroQtd = qtdInteira('quantidade', 'a quantidade em estoque', 0); if (erroQtd) return erroQtd;
    const reservada = inteiro(registro.quantidade_reservada) ?? 0;
    if (!Number.isFinite(reservada) || reservada < 0) return 'Quantidade reservada inválida (não pode ser negativa).';
    if (reservada > inteiro(registro.quantidade)) return 'Quantidade reservada maior que o estoque: a grade ficaria negativa. Confira a contagem.';
    const repetido = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      norm(r.sku) === norm(registro.sku) && norm(r.loja) === norm(registro.loja) && norm(r.setor) === norm(registro.setor));
    if (repetido) return 'Este SKU já tem estoque nesta loja/setor. Edite a linha existente em vez de duplicar.';
    const prod = produtoPorSku(dados, registro.sku);
    if (prod && !txt(registro.produto_nome)) registro.produto_nome = prod.nome || '';
    registro.disponivel = String(inteiro(registro.quantidade) - reservada);
    registro.resultado = 'Estoque do SKU ' + txt(registro.sku) + ': ' + inteiro(registro.quantidade) +
      ' peça(s), ' + registro.disponivel + ' disponível(is) em ' + [registro.loja, registro.setor].map(txt).filter(Boolean).join(' · ') + '.';
    return null;
  }
  if (colecao === 'precos_promocoes') {
    const e = skuExiste(false); if (e) return e;
    if (!txt(registro.sku) && !txt(registro.categoria_id) && !txt(registro.departamento_id) && !txt(registro.nome)) {
      return 'Informe o escopo da promoção: SKU, categoria, departamento ou nome da campanha.';
    }
    const preco = num(registro.preco_promocional);
    const desconto = num(registro.desconto_percentual);
    if (preco === null && desconto === null) return 'Informe o preço promocional ou o desconto (%) da promoção — nenhum preço é inventado.';
    if (preco !== null && (!Number.isFinite(preco) || preco < 0)) return 'Preço promocional inválido.';
    if (desconto !== null && (!Number.isFinite(desconto) || desconto < 0 || desconto > 100)) return 'Desconto da promoção entre 0 e 100%.';
    if (txt(registro.inicio) && txt(registro.fim) && txt(registro.fim) < txt(registro.inicio)) return 'O fim da promoção não pode ser antes do início.';
    const prod = txt(registro.sku) ? produtoPorSku(dados, registro.sku) : null;
    if (prod && preco !== null && num(prod.preco_venda) !== null && preco > num(prod.preco_venda)) {
      return 'Preço promocional maior que o preço de venda cadastrado (R$ ' + num(prod.preco_venda).toFixed(2) + '). Confira.';
    }
    registro.resultado = 'Promoção ' + (txt(registro.nome) || txt(registro.sku)) +
      (preco !== null ? ' por R$ ' + preco.toFixed(2) : ' com ' + desconto + '% de desconto') +
      (txt(registro.fim) ? ' até ' + txt(registro.fim) : ' (sem data de fim informada)') + '.';
    return null;
  }
  if (colecao === 'vendas_loja') {
    if (txt(registro.cliente_id)) { const e = clienteExiste(); if (e) return e; }
    const e = skuExiste(false); if (e) return e;
    const erroValor = naoNegativo('valor_total', 'Valor total da venda'); if (erroValor) return erroValor;
    if (txt(registro.venda_pdv_id)) {
      const doPdv = (ex.vendasExistentes || []).map(String);
      if (!doPdv.includes(txt(registro.venda_pdv_id))) {
        return 'Venda do PDV não encontrada nesta empresa. Confira o nº/id da venda no PDV existente — aqui não se cria caixa duplicado.';
      }
    }
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão do vendedor entre 0 e 100%.';
    if (pct !== null && num(registro.valor_total) !== null) {
      registro.valor_comissao = String(arred(num(registro.valor_total) * pct / 100));
    }
    registro.resultado = 'Venda registrada' + (txt(registro.vendedor) ? ' por ' + txt(registro.vendedor) : '') +
      (txt(registro.venda_pdv_id) ? ' vinculada à venda do PDV ' + txt(registro.venda_pdv_id) + ' (caixa/estoque geral são os do PDV existente)' :
        ' sem vínculo com o PDV — finalize a venda no PDV/caixa existente e informe o nº aqui') +
      (registro.valor_comissao ? '; comissão R$ ' + Number(registro.valor_comissao).toFixed(2) : '') + '.';
    return null;
  }
  if (colecao === 'provador_reservas') {
    const e = skuExiste(true); if (e) return e;
    if (txt(registro.cliente_id)) { const ec = clienteExiste(); if (ec) return ec; }
    const erroQtd = qtdInteira('quantidade', 'a quantidade de peças', 1); if (erroQtd) return erroQtd;
    const ativa = s => !['cancelada', 'cancelado', 'expirada', 'expirado', 'vendida', 'devolvida', 'entregue'].includes(txt(s).toLowerCase());
    if (ativa(registro.status || 'Reservada')) {
      const outras = existentes.filter(r => String(r.id) !== String(registro.id || '') &&
        norm(r.sku) === norm(registro.sku) && ativa(r.status))
        .reduce((s, r) => s + (inteiro(r.quantidade) || 0), 0);
      const disp = disponivelSku(dados, registro.sku, registro.loja, registro.setor);
      const linhas = estoqueDoSku(dados, registro.sku, registro.loja, registro.setor).length;
      if (linhas && outras + inteiro(registro.quantidade) > disp) {
        return 'Reserva maior que o estoque disponível da grade (' + disp + ' disponível(is), ' + outras + ' já reservada(s)).';
      }
    }
    registro.resultado = (txt(registro.tipo).toLowerCase().includes('provador') ? 'Provador' : 'Reserva') +
      ' de ' + inteiro(registro.quantidade) + ' peça(s) do SKU ' + txt(registro.sku) +
      (txt(registro.validade_reserva) ? ' até ' + txt(registro.validade_reserva) : '') + '.';
    return null;
  }
  if (colecao === 'trocas_devolucoes') {
    if (!txt(registro.venda_id)) return 'Informe o ID/nº da venda original — troca/devolução só de venda existente.';
    const daLoja = (dados.vendas_loja || []).some(v => String(v.id) === txt(registro.venda_id));
    const doPdv = (ex.vendasExistentes || []).map(String).includes(txt(registro.venda_id));
    if (!daLoja && !doPdv) return 'Venda original não encontrada nesta loja/PDV. Troca/devolução só de venda existente — confira o ID/nº da venda.';
    const e = skuExiste(false); if (e) return e;
    if (!txt(registro.motivo)) return 'Informe o motivo da troca/devolução (tamanho, cor, defeito, arrependimento...).';
    const erroValor = naoNegativo('valor_diferenca', 'Valor da diferença'); if (erroValor) return erroValor;
    registro.resultado = (txt(registro.tipo) || 'Troca') + ' da venda ' + txt(registro.venda_id) + ' registrada (' + txt(registro.motivo) + ')' +
      (num(registro.valor_diferenca) ? '; diferença de R$ ' + num(registro.valor_diferenca).toFixed(2) + ' acerta no caixa existente' : '') + '.';
    return null;
  }
  if (colecao === 'crediario_loja') {
    const e = clienteExiste(); if (e) return e;
    const cliente = (dados.clientes_loja_dep || []).find(c => String(c.id) === txt(registro.cliente_id));
    const cartao = txt(registro.tipo).toLowerCase().includes('cart');
    const limite = num(cartao ? cliente.limite_cartao_loja : cliente.limite_crediario);
    if (limite === null) {
      return 'Cliente sem limite de ' + (cartao ? 'cartão da loja' : 'crediário') +
        ' cadastrado. Cadastre o limite em Clientes da loja — limite não é inventado.';
    }
    const calc = calcularCrediario(registro.valor_compra, registro.parcelas, registro.taxa_mensal_percentual);
    if (calc.erro) return calc.erro;
    const aberto = s => !['quitado', 'quitada', 'cancelado', 'cancelada', 'pago', 'paga'].includes(txt(s).toLowerCase());
    const saldoOutros = existentes.filter(r => String(r.id) !== String(registro.id || '') &&
      String(r.cliente_id) === txt(registro.cliente_id) && aberto(r.status) &&
      txt(r.tipo).toLowerCase().includes('cart') === cartao)
      .reduce((s, r) => s + (num(r.saldo_aberto) ?? num(r.total) ?? num(r.valor_compra) ?? 0), 0);
    if (saldoOutros + calc.total > limite) {
      return 'Compra acima do limite: limite R$ ' + limite.toFixed(2) + ', já aberto R$ ' + saldoOutros.toFixed(2) +
        ', esta compra R$ ' + calc.total.toFixed(2) + '. Reduza o valor ou revise o limite do cliente.';
    }
    const numeroCartao = txt(registro.cartao_ultimos_digitos).replace(/\D/g, '');
    if (numeroCartao.length > 4) return 'Informe só os últimos 4 dígitos do cartão da loja — nunca o número completo.';
    registro.valor_parcela = String(calc.valor_parcela);
    registro.total = String(calc.total);
    registro.juros_total = String(calc.juros_total);
    if (num(registro.saldo_aberto) === null) registro.saldo_aberto = String(calc.total);
    if (txt(registro.primeiro_vencimento)) {
      registro.proximo_vencimento = txt(registro.primeiro_vencimento);
      registro.parcelas_resumo = Array.from({ length: calc.parcelas }, (_, i) =>
        (i + 1) + '/' + calc.parcelas + ' R$ ' + calc.valor_parcela.toFixed(2) + ' vence ' +
        somarMesesISO(txt(registro.primeiro_vencimento), i)).join(' · ').slice(0, 1000);
    }
    registro.resultado = (cartao ? 'Cartão da loja' : 'Crediário') + ': R$ ' + calc.valor.toFixed(2) + ' em ' +
      calc.parcelas + 'x de R$ ' + calc.valor_parcela.toFixed(2) + ' (total R$ ' + calc.total.toFixed(2) + '). ' + calc.aviso;
    return null;
  }
  if (colecao === 'encomendas_retirada') {
    if (txt(registro.cliente_id)) { const e = clienteExiste(); if (e) return e; }
    const e = skuExiste(false); if (e) return e;
    if (!txt(registro.sku) && !txt(registro.produto)) return 'Informe o SKU ou o produto encomendado.';
    if (!txt(registro.loja_retirada)) return 'Informe a loja de retirada da encomenda.';
    const erroValor = naoNegativo('valor_total', 'Valor total') || naoNegativo('sinal', 'Sinal'); if (erroValor) return erroValor;
    if (num(registro.sinal) !== null && num(registro.valor_total) !== null && num(registro.sinal) > num(registro.valor_total)) {
      return 'Sinal maior que o valor total da encomenda. Confira.';
    }
    const erroDup = dup('codigo_retirada', 'Código de retirada'); if (erroDup) return erroDup;
    if (num(registro.valor_total) !== null) {
      registro.saldo_retirada = String(arred(num(registro.valor_total) - (num(registro.sinal) || 0)));
    }
    registro.resultado = 'Encomenda para retirada em ' + txt(registro.loja_retirada) +
      (txt(registro.previsao_retirada) ? ' com previsão em ' + txt(registro.previsao_retirada) : '') +
      (registro.saldo_retirada ? '; saldo na retirada R$ ' + Number(registro.saldo_retirada).toFixed(2) : '') + '.';
    return null;
  }
  if (colecao === 'fornecedores_loja') {
    if (!txt(registro.nome)) return 'Informe o nome do fornecedor/marca.';
    const e = dup('documento', 'Documento do fornecedor'); if (e) return e;
    registro.resultado = 'Fornecedor ' + txt(registro.nome) + ' cadastrado' +
      (txt(registro.departamentos) ? ' para ' + txt(registro.departamentos) : '') + '.';
    return null;
  }
  if (colecao === 'compras_loja') {
    if (!txt(registro.fornecedor_id)) return 'Informe o ID do fornecedor (cadastre em Fornecedores da loja).';
    if (!existeId('fornecedores_loja', registro.fornecedor_id)) return 'Fornecedor não encontrado nesta loja.';
    const e = skuExiste(false); if (e) return e;
    const erroQtd = qtdInteira('quantidade', 'a quantidade comprada', 1); if (erroQtd) return erroQtd;
    const erroCusto = naoNegativo('custo_unitario', 'Custo unitário'); if (erroCusto) return erroCusto;
    if (num(registro.custo_unitario) !== null) {
      registro.valor_total = String(arred(inteiro(registro.quantidade) * num(registro.custo_unitario)));
    }
    registro.resultado = 'Compra de ' + inteiro(registro.quantidade) + ' peça(s)' +
      (registro.valor_total ? ' por R$ ' + Number(registro.valor_total).toFixed(2) : ' (sem custo informado)') +
      (txt(registro.previsao_entrega) ? ', entrega prevista em ' + txt(registro.previsao_entrega) : '') +
      '. Pagamento segue em Contas/Financeiro existente.';
    return null;
  }
  if (colecao === 'inventario_loja') {
    const e = skuExiste(true); if (e) return e;
    const erroContada = qtdInteira('quantidade_contada', 'a quantidade contada', 0); if (erroContada) return erroContada;
    let sistema = inteiro(registro.quantidade_sistema);
    if (sistema === null) {
      const linhas = estoqueDoSku(dados, registro.sku, registro.loja, registro.setor);
      sistema = linhas.reduce((s, x) => s + (inteiro(x.quantidade) || 0), 0);
      registro.quantidade_sistema = String(sistema);
    }
    if (!Number.isFinite(sistema) || sistema < 0) return 'Quantidade do sistema inválida (não pode ser negativa).';
    registro.divergencia = String(inteiro(registro.quantidade_contada) - sistema);
    registro.resultado = 'Inventário do SKU ' + txt(registro.sku) + ': sistema ' + sistema + ', contado ' +
      inteiro(registro.quantidade_contada) + ', divergência ' + registro.divergencia + ' peça(s).';
    return null;
  }
  if (colecao === 'perdas_loja') {
    const e = skuExiste(true); if (e) return e;
    const erroQtd = qtdInteira('quantidade', 'a quantidade perdida', 1); if (erroQtd) return erroQtd;
    if (!txt(registro.motivo)) return 'Informe o motivo da perda (avaria, furto, vencimento, defeito...).';
    const prod = produtoPorSku(dados, registro.sku);
    if (num(registro.valor_perda) === null && prod && num(prod.custo) !== null) {
      registro.valor_perda = String(arred(inteiro(registro.quantidade) * num(prod.custo)));
    }
    registro.resultado = 'Perda de ' + inteiro(registro.quantidade) + ' peça(s) do SKU ' + txt(registro.sku) +
      ' (' + txt(registro.motivo) + ')' +
      (num(registro.valor_perda) !== null ? ' avaliada em R$ ' + num(registro.valor_perda).toFixed(2) + ' pelo custo cadastrado' : ' sem custo cadastrado para avaliar') + '.';
    return null;
  }
  if (colecao === 'metas_comissoes') {
    if (!txt(registro.vendedor)) return 'Informe o vendedor (ou a equipe/departamento) da meta.';
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da meta em AAAA-MM.';
    const meta = num(registro.meta_valor);
    if (meta === null || !Number.isFinite(meta) || meta <= 0) return 'Informe a meta de vendas do período (maior que zero) — meta não é inventada.';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      realizado = (dados.vendas_loja || [])
        .filter(v => norm(v.vendedor) === norm(registro.vendedor) &&
          txt(v.data).slice(0, 7) === txt(registro.periodo) &&
          !['cancelada', 'cancelado', 'devolvida'].includes(txt(v.status).toLowerCase()))
        .reduce((s, v) => s + (num(v.valor_total) || 0), 0);
      fonte = 'somado das vendas registradas na loja no período';
      registro.realizado = String(arred(realizado));
    }
    if (!Number.isFinite(realizado) || realizado < 0) return 'Valor realizado inválido.';
    registro.percentual_atingido = String(arred(realizado / meta * 100));
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão entre 0 e 100%.';
    if (pct !== null) registro.valor_comissao = String(arred(realizado * pct / 100));
    registro.resultado = 'Meta de ' + txt(registro.vendedor) + ' em ' + txt(registro.periodo) + ': R$ ' +
      realizado.toFixed(2) + ' de R$ ' + meta.toFixed(2) + ' (' + registro.percentual_atingido + '%, ' + fonte + ')' +
      (registro.valor_comissao ? '; comissão R$ ' + Number(registro.valor_comissao).toFixed(2) : '') + '.';
    return null;
  }
  return 'Módulo inválido.';
}

// Efeitos no estoque da grade só quando a tela pede explicitamente
// (baixar/entrar/retornar/ajustar = Sim): venda finalizada no PDV já
// baixou o estoque geral lá — aqui não se duplica a baixa. Idempotente:
// registro já movimentado não movimenta de novo ao editar.
function aplicarEfeitosEstoqueLojaDep(colecao, registro, dados) {
  if (sim(registro.estoque_movimentado)) return null;
  const linha = () => estoqueDoSku(dados, registro.sku, registro.loja, registro.setor)[0] || null;
  const ajustar = (delta, rotulo) => {
    const e = linha();
    if (!e) return 'Estoque da grade não encontrado para o SKU ' + txt(registro.sku) +
      ' nesta loja/setor — cadastre a linha em Estoque por loja/setor ou deixe a movimentação em Não.';
    const atual = inteiro(e.quantidade) || 0;
    if (atual + delta < 0) return rotulo + ' maior que o estoque da grade (' + atual + ' peça(s)): a grade nunca fica negativa.';
    e.quantidade = String(atual + delta);
    e.disponivel = String(Math.max(0, atual + delta - (inteiro(e.quantidade_reservada) || 0)));
    registro.estoque_movimentado = 'Sim';
    return null;
  };
  if (colecao === 'vendas_loja' && sim(registro.baixar_estoque_grade)) {
    return ajustar(-(inteiro(registro.quantidade) || 1), 'Venda');
  }
  if (colecao === 'trocas_devolucoes' && sim(registro.retornar_estoque_grade)) {
    return ajustar(inteiro(registro.quantidade) || 1, 'Retorno');
  }
  if (colecao === 'compras_loja' && sim(registro.entrar_estoque_grade)) {
    if (!txt(registro.sku)) return 'Informe o SKU para dar entrada no estoque da grade.';
    return ajustar(inteiro(registro.quantidade) || 0, 'Entrada');
  }
  if (colecao === 'perdas_loja' && sim(registro.baixar_estoque_grade)) {
    return ajustar(-(inteiro(registro.quantidade) || 0), 'Perda');
  }
  if (colecao === 'inventario_loja' && sim(registro.ajustar_estoque_grade)) {
    const e = linha();
    if (!e) return 'Estoque da grade não encontrado para ajustar o inventário nesta loja/setor.';
    e.quantidade = String(inteiro(registro.quantidade_contada) || 0);
    e.disponivel = String(Math.max(0, (inteiro(e.quantidade) || 0) - (inteiro(e.quantidade_reservada) || 0)));
    registro.estoque_movimentado = 'Sim';
    return null;
  }
  return null;
}

function avisosLojaDep(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  for (const e of dados.estoque_grade || []) {
    const prod = produtoPorSku(dados, e.sku);
    const minimo = num(e.estoque_minimo) ?? (prod ? num(prod.estoque_minimo) : null);
    const disp = Math.max(0, (num(e.quantidade) || 0) - (num(e.quantidade_reservada) || 0));
    if (minimo !== null && disp <= minimo) {
      avisos.push({ colecao: 'estoque_grade', id: e.id, campo: 'quantidade', rotulo: 'Estoque baixo', data: '',
        situacao: disp === 0 ? 'zerado' : 'baixo',
        mensagem: 'Estoque ' + (disp === 0 ? 'zerado' : 'baixo') + ': SKU ' + (e.sku || '') +
          (prod && prod.nome ? ' (' + prod.nome + ')' : '') + ' com ' + disp + ' disponível(is) em ' +
          [e.loja, e.setor].map(txt).filter(Boolean).join(' · ') + ' (mínimo ' + minimo + ').' });
    }
  }
  for (const p of dados.precos_promocoes || []) {
    if (['encerrada', 'cancelada', 'inativa'].includes(txt(p.status).toLowerCase())) continue;
    if (!dataValida(p.fim)) continue;
    const dias = diasEntre(hoje, txt(p.fim));
    if (dias < 0) avisos.push({ colecao: 'precos_promocoes', id: p.id, campo: 'fim', rotulo: 'Promoção vencida', data: p.fim,
      situacao: 'vencido', mensagem: 'Promoção ' + (p.nome || p.sku || '') + ' venceu em ' + p.fim + ' e continua ativa — encerre ou prorrogue.' });
    else if (dias <= 7) avisos.push({ colecao: 'precos_promocoes', id: p.id, campo: 'fim', rotulo: 'Promoção vencendo', data: p.fim,
      situacao: 'vencendo', mensagem: 'Promoção ' + (p.nome || p.sku || '') + ' vence em ' + p.fim + ' (' + dias + ' dia(s)).' });
  }
  for (const c of dados.crediario_loja || []) {
    if (['quitado', 'quitada', 'cancelado', 'cancelada', 'pago', 'paga'].includes(txt(c.status).toLowerCase())) continue;
    const venc = txt(c.proximo_vencimento || c.primeiro_vencimento);
    if (!dataValida(venc)) continue;
    const dias = diasEntre(hoje, venc);
    if (dias < 0) avisos.push({ colecao: 'crediario_loja', id: c.id, campo: 'proximo_vencimento', rotulo: 'Crediário vencido', data: venc,
      situacao: 'vencido', mensagem: 'Crediário do cliente ' + (c.cliente_id || '') + ' com parcela vencida em ' + venc +
        (num(c.valor_parcela) !== null ? ' (R$ ' + num(c.valor_parcela).toFixed(2) + ')' : '') + '.' });
    else if (dias <= 7) avisos.push({ colecao: 'crediario_loja', id: c.id, campo: 'proximo_vencimento', rotulo: 'Crediário vencendo', data: venc,
      situacao: 'vencendo', mensagem: 'Crediário do cliente ' + (c.cliente_id || '') + ' vence em ' + venc + ' (' + dias + ' dia(s)).' });
  }
  for (const e of dados.encomendas_retirada || []) {
    if (['entregue', 'cancelada', 'cancelado'].includes(txt(e.status).toLowerCase())) continue;
    if (!dataValida(e.previsao_retirada)) continue;
    const dias = diasEntre(hoje, txt(e.previsao_retirada));
    if (dias <= 0) avisos.push({ colecao: 'encomendas_retirada', id: e.id, campo: 'previsao_retirada', rotulo: 'Retirada de encomenda',
      data: e.previsao_retirada, situacao: dias === 0 ? 'hoje' : 'vencido',
      mensagem: 'Encomenda ' + (e.sku || e.produto || '') + ' para retirada em ' + (e.loja_retirada || '') +
        (dias === 0 ? ' hoje.' : ' com previsão vencida em ' + e.previsao_retirada + '.') });
  }
  for (const r of dados.provador_reservas || []) {
    if (['cancelada', 'cancelado', 'expirada', 'expirado', 'vendida', 'devolvida', 'entregue'].includes(txt(r.status).toLowerCase())) continue;
    if (!dataValida(r.validade_reserva)) continue;
    const dias = diasEntre(hoje, txt(r.validade_reserva));
    if (dias < 0) avisos.push({ colecao: 'provador_reservas', id: r.id, campo: 'validade_reserva', rotulo: 'Reserva expirada',
      data: r.validade_reserva, situacao: 'vencido',
      mensagem: 'Reserva do SKU ' + (r.sku || '') + ' expirou em ' + r.validade_reserva + ' — libere a peça para a grade.' });
  }
  return avisos;
}

function registrarLojaDepartamentos(app, contexto) {
  function empresaDaLoja(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Loja de Departamentos. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
      return null;
    }
    return empresaId;
  }
  function lerDados(empresaId) {
    const dados = contexto.lerSegmentoNovo(SEGMENTO, empresaId);
    for (const c of COLECOES) if (!Array.isArray(dados[c])) dados[c] = [];
    return dados;
  }
  function vendasDoPdv(req, empresaId) {
    try {
      const db = contexto.obterDB() || {};
      const lista = typeof contexto.daEmpresa === 'function'
        ? contexto.daEmpresa(empresaId, db.vendas || []) : (db.vendas || []);
      const ids = [];
      for (const v of lista) { if (v.id != null) ids.push(String(v.id)); if (v.numero != null) ids.push(String(v.numero)); }
      return ids;
    } catch (e) { return []; }
  }
  function responder(req, res, empresaId, dados) {
    const saida = filtrarDadosLojaDep(req, dados);
    res.json({ sucesso: true, segmento: SEGMENTO, dados: saida, avisos: avisosLojaDep(saida) });
  }

  app.get('/api/v2/loja-departamentos', (req, res) => {
    try {
      const empresaId = empresaDaLoja(req, res);
      if (!empresaId) return;
      if (!podeColecaoLojaDep(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para a Loja de Departamentos.' });
      }
      responder(req, res, empresaId, lerDados(empresaId));
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar a Loja de Departamentos agora.' }); }
  });

  app.post('/api/v2/loja-departamentos/salvar', (req, res) => {
    try {
      const empresaId = empresaDaLoja(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoLojaDep(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função da Loja de Departamentos.' });
      }
      const entrada = (b.registro && typeof b.registro === 'object' && !Array.isArray(b.registro)) ? b.registro : {};
      const registro = {};
      for (const [k, v] of Object.entries(entrada)) {
        if (k === 'senha_hash' || k === 'senha') continue; // senha nunca em cadastro de segmento
        if (typeof v === 'string') registro[k] = v.trim().slice(0, 1000);
        else if (typeof v === 'number' || typeof v === 'boolean') registro[k] = String(v);
      }
      if (!Object.keys(registro).some(k => k !== 'id' && registro[k] !== '')) {
        return res.status(400).json({ sucesso: false, erro: 'Preencha pelo menos um campo do registro.' });
      }
      if (!registro.id) registro.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const dados = lerDados(empresaId);
      const idx = dados[colecao].findIndex(r => String(r.id) === String(registro.id));
      const anterior = idx >= 0 ? dados[colecao][idx] : null;
      if (anterior && sim(anterior.estoque_movimentado)) registro.estoque_movimentado = 'Sim';
      const erro = validarRegistroLojaDep(colecao, registro, dados, { vendasExistentes: vendasDoPdv(req, empresaId) });
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const erroEstoque = aplicarEfeitosEstoqueLojaDep(colecao, registro, dados);
      if (erroEstoque) return res.status(400).json({ sucesso: false, erro: erroEstoque });
      registro.atualizado_em = contexto.agora();
      registro.atualizado_por = (req.usuario && (req.usuario.nome || req.usuario.matricula)) || '';
      if (idx >= 0) dados[colecao][idx] = { ...dados[colecao][idx], ...registro };
      else { registro.criado_em = contexto.agora(); dados[colecao].push(registro); }
      { const alvoIntegracao = dados[colecao].find(r => String(r.id) === String(registro.id));
        if (alvoIntegracao) integrarSalvar(contexto, empresaId, SEGMENTO, colecao, alvoIntegracao, dados); }
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, empresaId, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar agora. Nada foi gravado.' }); }
  });

  app.post('/api/v2/loja-departamentos/excluir', (req, res) => {
    try {
      const empresaId = empresaDaLoja(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoLojaDep(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função da Loja de Departamentos.' });
      }
      const dados = lerDados(empresaId);
      const erroRef = erroExcluirReferencial(contexto, empresaId, SEGMENTO, colecao, txt(b.id), dados);
      if (erroRef) return res.status(409).json({ sucesso: false, erro: erroRef });
      const antes = dados[colecao].length;
      dados[colecao] = dados[colecao].filter(r => String(r.id) !== txt(b.id));
      if (dados[colecao].length === antes) return res.status(404).json({ sucesso: false, erro: 'Registro não encontrado nesta empresa.' });
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, empresaId, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível excluir agora.' }); }
  });
}

module.exports = {
  registrarLojaDepartamentos, COLECOES, validarRegistroLojaDep,
  aplicarEfeitosEstoqueLojaDep, filtrarDadosLojaDep, podeColecaoLojaDep,
  avisosLojaDep, calcularCrediario
};
