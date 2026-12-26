'use strict';

// Sorveteria (Leandro, 2026-12-26, 3o de 7): sabores em baldes com
// estoque em bolas/validade/lote/temperatura, cardapio bola/copo/
// casquinha/acai/milkshake/picole/torta com preco so cadastrado,
// adicionais/coberturas, pedidos balcao/delivery/retirada em etapas,
// producao em lotes com receita e baixa de insumos, clientes, clube
// de assinatura/fidelidade, encomendas de festa, delivery com
// entregador e taxa cadastrada por bairro, cupons, venda vinculada
// ao PDV/caixa existente sem duplicar, comissao (conta a pagar),
// temperaturas com faixa informada e lead do site so com LGPD.
// Integrado aos genericos (integracao-segmentos): cliente/fornecedor/
// produto genericos, compra conta a pagar, clube/encomenda conta a
// receber, comissao conta a pagar, lead CRM. Alimentacao: iFood no
// padrao do segmento. Dado real, preco so o cadastrado/informado.

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'sorveteria';
const COLECOES = [
  'clientes_sorv', 'sabores_sorv', 'cardapio_sorv', 'adicionais_sorv',
  'insumos_sorv', 'fornecedores_sorv', 'compras_sorv', 'receitas_sorv',
  'producao_sorv', 'pedidos_sorv', 'entregadores_sorv', 'taxas_delivery_sorv',
  'encomendas_sorv', 'assinaturas_sorv', 'fidelidade_sorv', 'cupons_sorv',
  'vendas_sorv', 'comissoes_sorv', 'temperaturas_sorv', 'leads_sorv'
];
const ESCRITA = {
  'gerente-sorveteria': null,
  'atendente-sorveteria': ['clientes_sorv', 'pedidos_sorv', 'encomendas_sorv',
    'assinaturas_sorv', 'fidelidade_sorv', 'vendas_sorv', 'leads_sorv', 'temperaturas_sorv'],
  sorveteiro: ['sabores_sorv', 'receitas_sorv', 'producao_sorv', 'pedidos_sorv', 'temperaturas_sorv'],
  'producao-sorveteria': ['sabores_sorv', 'insumos_sorv', 'receitas_sorv', 'producao_sorv', 'temperaturas_sorv'],
  'caixa-sorveteria': ['clientes_sorv', 'pedidos_sorv', 'encomendas_sorv',
    'assinaturas_sorv', 'fidelidade_sorv', 'vendas_sorv'],
  caixa: ['pedidos_sorv', 'vendas_sorv', 'assinaturas_sorv'],
  'entregador-sorveteria': ['pedidos_sorv'],
  'estoquista-sorveteria': ['sabores_sorv', 'adicionais_sorv', 'insumos_sorv',
    'fornecedores_sorv', 'compras_sorv', 'temperaturas_sorv'],
  estoquista: ['sabores_sorv', 'insumos_sorv', 'compras_sorv'],
  financeiro: ['clientes_sorv', 'cardapio_sorv', 'adicionais_sorv', 'compras_sorv',
    'taxas_delivery_sorv', 'encomendas_sorv', 'assinaturas_sorv', 'cupons_sorv',
    'vendas_sorv', 'comissoes_sorv'],
  'cliente-sorveteria': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-sorveteria', 'atendente-sorveteria',
  'sorveteiro', 'producao-sorveteria', 'caixa-sorveteria', 'caixa',
  'entregador-sorveteria', 'estoquista-sorveteria', 'estoquista', 'financeiro',
  'vendedor', 'supervisor', 'atendente'];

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
function arred3(v) { return Math.round(v * 1000) / 1000; }
function dataValida(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(txt(s))) return false;
  const d = new Date(txt(s) + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === txt(s);
}
function diasEntre(deISO, ateISO) {
  return Math.round((Date.parse(ateISO + 'T00:00:00Z') - Date.parse(deISO + 'T00:00:00Z')) / 86400000);
}
function somarDias(iso, dias) {
  const d = new Date(Date.parse(iso + 'T00:00:00Z') + dias * 86400000);
  return d.toISOString().slice(0, 10);
}
function horaMin(v) {
  const m = txt(v).match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  return (h >= 0 && h <= 23 && mi >= 0 && mi <= 59) ? h * 60 + mi : null;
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
function cancelado(r) {
  return ['cancelado', 'cancelada'].includes(norm(r && r.status));
}

function podeColecaoSorveteria(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'cliente-sorveteria';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Cliente (login pela matricula_acesso) so ve os dados dele; cardapio,
// adicionais, sabores (vitrine), cupons e taxas sao catalogo sem custo/
// estoque; compra, producao, comissao, fornecedor, insumo, receita,
// temperatura, entregador e lead nao vao.
function filtrarDadosSorveteria(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'cliente-sorveteria') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const clientes = (dados.clientes_sorv || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(clientes.map(r => String(r.id)));
  const meu = r => ids.has(String(r.cliente_id || ''));
  for (const c of COLECOES) {
    if (c === 'clientes_sorv') saida[c] = clientes.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (c === 'sabores_sorv') {
      saida[c] = (dados[c] || []).map(r => {
        const x = { ...r };
        delete x.estoque_atual; delete x.estoque_minimo; delete x.lote;
        delete x.temperatura_atual; delete x.temp_min; delete x.temp_max; delete x.baldes_qtd;
        return x;
      });
    } else if (c === 'adicionais_sorv') {
      saida[c] = (dados[c] || []).map(r => {
        const x = { ...r }; delete x.estoque_atual; delete x.estoque_minimo; delete x.lote; return x;
      });
    } else if (['cardapio_sorv', 'cupons_sorv', 'taxas_delivery_sorv'].includes(c)) {
      saida[c] = (dados[c] || []).map(r => ({ ...r }));
    } else if (['pedidos_sorv', 'encomendas_sorv', 'assinaturas_sorv',
      'fidelidade_sorv', 'vendas_sorv'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => {
        const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x;
      });
    } else saida[c] = [];
  }
  return saida;
}

function validarRegistroSorveteria(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const existente = existentes.find(r => String(r.id) === String(registro.id || '')) || null;
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado nesta sorveteria. Edite o registro existente em vez de duplicar.' : null;
  };
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const clienteExiste = (obrigatorio) => {
    if (!txt(registro.cliente_id)) return obrigatorio ? 'Informe o ID do cliente (cadastre em Clientes).' : null;
    const c = porId('clientes_sorv', registro.cliente_id);
    if (!c) return 'Cliente não encontrado nesta sorveteria. Confira o ID em Clientes.';
    if (!txt(registro.cliente)) registro.cliente = c.nome || '';
    return null;
  };
  const saborExiste = (obrigatorio) => {
    if (!txt(registro.sabor_id)) return obrigatorio ? 'Informe o ID do sabor/balde (cadastre em Sabores).' : null;
    const s = porId('sabores_sorv', registro.sabor_id);
    if (!s) return 'Sabor não encontrado nesta sorveteria. Confira o ID em Sabores.';
    if (!txt(registro.sabor)) registro.sabor = s.nome || '';
    return null;
  };
  const pdvConfere = () => {
    if (!txt(registro.venda_pdv_id)) return null;
    const doPdv = (ex.vendasExistentes || []).map(String);
    return doPdv.includes(txt(registro.venda_pdv_id)) ? null
      : 'Venda do PDV não encontrada nesta empresa. Confira o nº/id no PDV existente — aqui não se cria caixa duplicado.';
  };
  const comissao = () => {
    const pct = num(registro.comissao_percentual);
    if (pct === null) return null;
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return 'Comissão entre 0 e 100% (só a informada).';
    const base = num(registro.valor_total);
    if (base !== null && Number.isFinite(base)) registro.valor_comissao = String(arred(base * pct / 100));
    return null;
  };
  for (const campo of ['data', 'vencimento', 'inicio', 'fim', 'validade',
    'data_entrega', 'data_pedido', 'proxima_entrega', 'ultima_entrega']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };
  const faixaTemperatura = (prefixo) => {
    const min = num(registro.temp_min), max = num(registro.temp_max);
    if ((min === null) !== (max === null)) {
      return 'Informe a faixa de temperatura completa (' + prefixo + ' mínima e máxima informadas) ou deixe as duas em branco.';
    }
    if (min !== null && (!Number.isFinite(min) || !Number.isFinite(max) || min >= max)) {
      return 'Faixa de temperatura inválida: mínima precisa ser menor que a máxima (só a faixa informada vale).';
    }
    return null;
  };

  if (colecao === 'clientes_sorv') {
    if (!txt(registro.nome)) return 'Informe o nome do cliente.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do cliente precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do cliente') || dup('matricula_acesso', 'Matrícula de acesso do cliente');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Cliente ' + txt(registro.nome) +
      (txt(registro.matricula_acesso) ? ', acesso ao site pela matrícula ' + txt(registro.matricula_acesso) : '') + '.';
    return null;
  }
  if (colecao === 'sabores_sorv') {
    if (!txt(registro.nome)) return 'Informe o sabor (ex.: chocolate, morango, açaí).';
    if (!txt(registro.tipo)) registro.tipo = 'Sorvete';
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      norm(r.nome) === norm(registro.nome) && norm(r.tipo) === norm(registro.tipo) &&
      norm(r.local) === norm(registro.local));
    if (duplicado) return 'Sabor ' + txt(registro.nome) + ' já cadastrado neste tipo/local. Edite o balde existente em vez de duplicar.';
    const estoque = num(registro.estoque_atual);
    if (estoque !== null && (!Number.isFinite(estoque) || estoque < 0)) return 'Estoque do sabor em bolas inválido (nunca negativo).';
    if (estoque === null) registro.estoque_atual = existente ? (existente.estoque_atual || '0') : '0';
    for (const campo of ['estoque_minimo', 'baldes_qtd', 'bolas_por_balde']) {
      const e = naoNegativo(campo, 'Campo ' + campo + ' do sabor'); if (e) return e;
    }
    const baldes = num(registro.baldes_qtd), porBalde = num(registro.bolas_por_balde);
    if (baldes !== null && porBalde !== null) {
      registro.estoque_bolas_estimado = String(arred3(baldes * porBalde));
    }
    let e = faixaTemperatura('temperatura do freezer/vitrine'); if (e) return e;
    const temp = num(registro.temperatura_atual);
    if (temp !== null && !Number.isFinite(temp)) return 'Temperatura atual do sabor inválida (°C).';
    if (temp !== null && num(registro.temp_min) !== null) {
      const fora = temp < num(registro.temp_min) || temp > num(registro.temp_max);
      registro.temperatura_fora_faixa = fora ? 'Sim' : 'Não';
    }
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Sabor ' + txt(registro.nome) + ' (' + txt(registro.tipo) + '): estoque ' +
      txt(registro.estoque_atual) + ' bola(s)' +
      (baldes !== null ? ', ' + baldes + ' balde(s)' : '') +
      (txt(registro.local) ? ' em ' + txt(registro.local) : '') +
      (dataValida(registro.validade) ? ', validade ' + txt(registro.validade) : '') +
      (temp !== null ? ', temperatura ' + temp + '°C' +
        (registro.temperatura_fora_faixa === 'Sim' ? ' FORA da faixa informada' : '') : '') + '.';
    return null;
  }
  if (colecao === 'cardapio_sorv') {
    if (!txt(registro.nome)) return 'Informe o item do cardápio (ex.: bola no copo, casquinha, açaí 500ml).';
    const tipos = ['bola', 'copo', 'casquinha', 'acai', 'milkshake', 'picole', 'torta', 'pote', 'outro'];
    if (!txt(registro.tipo)) return 'Informe o tipo do item (bola/copo/casquinha/açaí/milkshake/picolé/torta).';
    if (!tipos.includes(norm(registro.tipo))) {
      return 'Tipo do item inválido: use bola, copo, casquinha, açaí, milkshake, picolé, torta, pote ou outro.';
    }
    const preco = num(registro.preco ?? registro.preco_venda ?? registro.valor);
    if (preco === null) return 'Informe o preço cadastrado do item — nenhum preço é inventado.';
    if (!Number.isFinite(preco) || preco <= 0) return 'Preço do item inválido (maior que zero).';
    registro.preco = String(arred(preco));
    registro.preco_venda = registro.preco;
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      norm(r.nome) === norm(registro.nome) && norm(r.tipo) === norm(registro.tipo) &&
      norm(r.tamanho) === norm(registro.tamanho));
    if (duplicado) return 'Item ' + txt(registro.nome) + ' já cadastrado neste tipo/tamanho. Edite o cardápio existente em vez de duplicar.';
    let bolas = num(registro.bolas_qtd);
    if (bolas === null) bolas = ['bola', 'copo', 'casquinha'].includes(norm(registro.tipo)) ? 1 : 0;
    if (!Number.isFinite(bolas) || bolas < 0) return 'Bolas por item inválido (quantas bolas do sabor baixa por unidade).';
    registro.bolas_qtd = String(bolas);
    const e = saborExiste(false); if (e) return e;
    registro.categoria = 'Sorveteria — ' + txt(registro.tipo);
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Cardápio: ' + txt(registro.nome) + ' (' + txt(registro.tipo) +
      (txt(registro.tamanho) ? ' ' + txt(registro.tamanho) : '') + ') R$ ' + preco.toFixed(2) +
      ', baixa ' + bolas + ' bola(s) do sabor por unidade.';
    return null;
  }
  if (colecao === 'adicionais_sorv') {
    if (!txt(registro.nome)) return 'Informe o adicional/cobertura (ex.: calda de chocolate, granulado, leite ninho).';
    if (!txt(registro.tipo)) registro.tipo = 'Adicional';
    const preco = num(registro.preco ?? registro.preco_venda ?? registro.valor);
    if (preco === null) return 'Informe o preço cadastrado do adicional/cobertura — nenhum preço é inventado.';
    if (!Number.isFinite(preco) || preco < 0) return 'Preço do adicional inválido.';
    registro.preco = String(arred(preco));
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      norm(r.nome) === norm(registro.nome) && norm(r.tipo) === norm(registro.tipo));
    if (duplicado) return 'Adicional ' + txt(registro.nome) + ' já cadastrado. Edite o existente em vez de duplicar.';
    const estoque = num(registro.estoque_atual);
    if (estoque !== null && (!Number.isFinite(estoque) || estoque < 0)) return 'Estoque do adicional inválido (nunca negativo).';
    if (estoque === null) registro.estoque_atual = existente ? (existente.estoque_atual || '0') : '0';
    const e = naoNegativo('estoque_minimo', 'Estoque mínimo do adicional'); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = txt(registro.tipo) + ' ' + txt(registro.nome) + ': R$ ' + preco.toFixed(2) +
      ', estoque ' + txt(registro.estoque_atual) +
      (dataValida(registro.validade) ? ', validade ' + txt(registro.validade) : '') + '.';
    return null;
  }
  if (colecao === 'insumos_sorv') {
    if (!txt(registro.nome)) return 'Informe o insumo (leite, açúcar, polpa, casquinha, copo...).';
    const e = dup('sku', 'SKU/código do insumo');
    if (e) return e;
    const estoque = num(registro.estoque_atual);
    if (estoque !== null && (!Number.isFinite(estoque) || estoque < 0)) return 'Estoque do insumo inválido (nunca negativo).';
    if (estoque === null) registro.estoque_atual = existente ? (existente.estoque_atual || '0') : '0';
    const e2 = naoNegativo('estoque_minimo', 'Estoque mínimo do insumo') ||
      naoNegativo('custo', 'Custo do insumo');
    if (e2) return e2;
    if (!txt(registro.unidade)) registro.unidade = 'unidade';
    registro.categoria = 'Insumos';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Insumo ' + txt(registro.nome) + ': estoque ' + txt(registro.estoque_atual) +
      ' ' + txt(registro.unidade) +
      (dataValida(registro.validade) ? ', validade ' + txt(registro.validade) : '') + '.';
    return null;
  }
  if (colecao === 'fornecedores_sorv') {
    if (!txt(registro.nome)) return 'Informe o nome do fornecedor.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do fornecedor precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do fornecedor') || dup('nome', 'Fornecedor');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Fornecedor ' + txt(registro.nome) + ' cadastrado (também no cadastro genérico, sem duplicar).';
    return null;
  }
  if (colecao === 'compras_sorv') {
    if (!dataValida(registro.data)) return 'Informe a data da compra (AAAA-MM-DD).';
    if (!txt(registro.fornecedor_id) && !txt(registro.fornecedor)) return 'Informe o fornecedor da compra (ID ou nome).';
    if (txt(registro.fornecedor_id)) {
      const f = porId('fornecedores_sorv', registro.fornecedor_id);
      if (!f) return 'Fornecedor não encontrado nesta sorveteria. Confira o ID em Fornecedores.';
      registro.fornecedor = f.nome || '';
      if (f.fornecedor_generico_id) registro.fornecedor_generico_id = String(f.fornecedor_generico_id);
    }
    const temInsumo = !!txt(registro.insumo_id), temSabor = !!txt(registro.sabor_id);
    if (temInsumo === temSabor) return 'Informe o ID do insumo OU do sabor comprado (um dos dois).';
    const alvo = temInsumo ? porId('insumos_sorv', registro.insumo_id) : porId('sabores_sorv', registro.sabor_id);
    if (!alvo) return (temInsumo ? 'Insumo' : 'Sabor') + ' não encontrado nesta sorveteria. Confira o ID.';
    if (existente && (String(existente.insumo_id || '') !== txt(registro.insumo_id) ||
        String(existente.sabor_id || '') !== txt(registro.sabor_id))) {
      return 'Item da compra não muda em edição (o estoque já entrou). Cancele e lance outra compra.';
    }
    registro.item = alvo.nome || '';
    const qtd = num(registro.quantidade);
    if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe a quantidade comprada (maior que zero; sabor em bolas, insumo na unidade dele).';
    const custo = num(registro.custo_unitario ?? registro.custo);
    if (custo === null) return 'Informe o custo unitário da compra — nenhum custo é inventado.';
    if (!Number.isFinite(custo) || custo < 0) return 'Custo unitário da compra inválido.';
    registro.custo_unitario = String(arred(custo));
    registro.valor_total = String(arred(qtd * custo));
    const canc = cancelado(registro);
    const qtdAntiga = existente && !cancelado(existente) ? (num(existente.quantidade) || 0) : 0;
    const delta = arred3((canc ? 0 : qtd) - qtdAntiga);
    const estoque = num(alvo.estoque_atual) || 0;
    if (estoque + delta < 0) {
      return 'Cancelar/reduzir esta compra deixaria o estoque negativo (' + estoque +
        ' em estoque, delta ' + delta + '). Confira o consumo antes.';
    }
    alvo.estoque_atual = String(arred3(estoque + delta));
    if (txt(registro.lote)) alvo.lote = txt(registro.lote);
    if (dataValida(registro.validade)) alvo.validade = txt(registro.validade);
    registro.estoque_apos = alvo.estoque_atual;
    if (!txt(registro.status)) registro.status = 'Concluída';
    if (!dataValida(registro.vencimento)) registro.vencimento = txt(registro.data);
    registro.resultado = 'Compra de ' + qtd + ' × ' + txt(registro.item) + ' de ' +
      txt(registro.fornecedor) + ': ' + qtd + ' × R$ ' + custo.toFixed(2) + ' = R$ ' +
      num(registro.valor_total).toFixed(2) +
      (canc ? ' (cancelada, estoque estornado)' : ', estoque agora ' + alvo.estoque_atual) + '.';
    return null;
  }
  if (colecao === 'receitas_sorv') {
    if (!txt(registro.nome)) return 'Informe o nome da receita (ex.: base de chocolate).';
    const e = dup('nome', 'Receita'); if (e) return e;
    const e2 = saborExiste(true); if (e2) return e2;
    const rendimento = num(registro.rendimento_bolas);
    if (rendimento === null || !Number.isFinite(rendimento) || rendimento <= 0) {
      return 'Informe o rendimento da receita em bolas por lote (maior que zero).';
    }
    registro.rendimento_bolas = String(rendimento);
    if (!txt(registro.insumo_id)) return 'Informe o ID do insumo principal da receita.';
    const insumo = porId('insumos_sorv', registro.insumo_id);
    if (!insumo) return 'Insumo da receita não encontrado. Confira o ID em Insumos.';
    registro.insumo = insumo.nome || '';
    const qtd = num(registro.quantidade_insumo);
    if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe quanto do insumo principal vai por lote (maior que zero).';
    registro.quantidade_insumo = String(qtd);
    if (txt(registro.insumo2_id)) {
      const insumo2 = porId('insumos_sorv', registro.insumo2_id);
      if (!insumo2) return 'Segundo insumo da receita não encontrado. Confira o ID em Insumos.';
      if (String(insumo2.id) === String(insumo.id)) return 'Segundo insumo igual ao principal: some a quantidade no principal.';
      registro.insumo2 = insumo2.nome || '';
      const qtd2 = num(registro.quantidade_insumo2);
      if (qtd2 === null || !Number.isFinite(qtd2) || qtd2 <= 0) return 'Informe quanto do segundo insumo vai por lote.';
      registro.quantidade_insumo2 = String(qtd2);
    }
    if (!txt(registro.status)) registro.status = 'Ativa';
    registro.resultado = 'Receita ' + txt(registro.nome) + ': rende ' + rendimento +
      ' bola(s) de ' + txt(registro.sabor) + ' por lote, baixa ' + qtd + ' de ' +
      txt(registro.insumo) + (txt(registro.insumo2) ? ' + ' + txt(registro.quantidade_insumo2) +
      ' de ' + txt(registro.insumo2) : '') + ' por lote.';
    return null;
  }
  if (colecao === 'producao_sorv') {
    if (!dataValida(registro.data)) return 'Informe a data da produção (AAAA-MM-DD).';
    if (!txt(registro.receita_id)) return 'Informe o ID da receita produzida.';
    const receita = porId('receitas_sorv', registro.receita_id);
    if (!receita) return 'Receita não encontrada nesta sorveteria. Confira o ID em Receitas.';
    registro.receita = receita.nome || '';
    if (!txt(registro.sabor_id)) registro.sabor_id = String(receita.sabor_id || '');
    const e = saborExiste(true); if (e) return e;
    const sabor = porId('sabores_sorv', registro.sabor_id);
    const lotes = num(registro.lotes);
    if (lotes === null || !Number.isFinite(lotes) || lotes <= 0) return 'Informe quantos lotes foram produzidos (maior que zero).';
    registro.lotes = String(lotes);
    const produzidoInformado = num(registro.quantidade_produzida);
    if (produzidoInformado !== null && (!Number.isFinite(produzidoInformado) || produzidoInformado <= 0)) {
      return 'Quantidade produzida em bolas inválida.';
    }
    const produzido = produzidoInformado !== null
      ? produzidoInformado : arred3((num(receita.rendimento_bolas) || 0) * lotes);
    registro.quantidade_produzida = String(produzido);
    const insumo1 = porId('insumos_sorv', receita.insumo_id);
    const insumo2 = txt(receita.insumo2_id) ? porId('insumos_sorv', receita.insumo2_id) : null;
    if (!insumo1) return 'Insumo principal da receita não encontrado. Confira a receita.';
    const baixa1 = arred3((num(receita.quantidade_insumo) || 0) * lotes);
    const baixa2 = insumo2 ? arred3((num(receita.quantidade_insumo2) || 0) * lotes) : 0;
    const canc = cancelado(registro);
    const entradaAplicada = existente ? (num(existente.entrada_aplicada) || 0) : 0;
    if (existente && entradaAplicada > 0 && !canc) {
      if (String(existente.receita_id || '') !== txt(registro.receita_id) ||
          (num(existente.lotes) || 0) !== lotes ||
          String(existente.sabor_id || '') !== txt(registro.sabor_id)) {
        return 'Produção já baixou insumos e entrou no sabor: receita/lotes/sabor não mudam em edição. Cancele (estorna) e lance outra produção.';
      }
      registro.entrada_aplicada = existente.entrada_aplicada;
      registro.baixa_insumo_aplicada = existente.baixa_insumo_aplicada || '0';
      registro.baixa_insumo2_aplicada = existente.baixa_insumo2_aplicada || '0';
      registro.estoque_sabor_apos = sabor.estoque_atual;
      if (!txt(registro.status)) registro.status = existente.status || 'Concluída';
      registro.resultado = 'Produção de ' + lotes + ' lote(s) de ' + txt(registro.receita) +
        ': ' + produzido + ' bola(s) de ' + txt(registro.sabor) + ' (baixa já aplicada, sem duplicar).';
      return null;
    }
    if (canc) {
      if (existente && entradaAplicada > 0) {
        const estoqueSabor = num(sabor.estoque_atual) || 0;
        if (estoqueSabor < entradaAplicada) {
          return 'Cancelar esta produção deixaria o sabor negativo (' + estoqueSabor +
            ' bola(s) em estoque, entrada foi ' + entradaAplicada + '). Confira as vendas antes.';
        }
        sabor.estoque_atual = String(arred3(estoqueSabor - entradaAplicada));
        insumo1.estoque_atual = String(arred3((num(insumo1.estoque_atual) || 0) +
          (num(existente.baixa_insumo_aplicada) || 0)));
        if (insumo2) insumo2.estoque_atual = String(arred3((num(insumo2.estoque_atual) || 0) +
          (num(existente.baixa_insumo2_aplicada) || 0)));
      }
      registro.entrada_aplicada = '0';
      registro.baixa_insumo_aplicada = '0';
      registro.baixa_insumo2_aplicada = '0';
      registro.status = 'Cancelada';
      registro.resultado = 'Produção de ' + txt(registro.receita) + ' cancelada (insumos devolvidos, sabor estornado).';
      return null;
    }
    if ((num(insumo1.estoque_atual) || 0) < baixa1) {
      return 'Insumo insuficiente p/ produzir: ' + (num(insumo1.estoque_atual) || 0) + ' de ' +
        (insumo1.nome || '') + ' em estoque, receita pede ' + baixa1 + ' p/ ' + lotes + ' lote(s).';
    }
    if (insumo2 && (num(insumo2.estoque_atual) || 0) < baixa2) {
      return 'Insumo insuficiente p/ produzir: ' + (num(insumo2.estoque_atual) || 0) + ' de ' +
        (insumo2.nome || '') + ' em estoque, receita pede ' + baixa2 + ' p/ ' + lotes + ' lote(s).';
    }
    insumo1.estoque_atual = String(arred3((num(insumo1.estoque_atual) || 0) - baixa1));
    if (insumo2) insumo2.estoque_atual = String(arred3((num(insumo2.estoque_atual) || 0) - baixa2));
    sabor.estoque_atual = String(arred3((num(sabor.estoque_atual) || 0) + produzido));
    if (txt(registro.lote)) sabor.lote = txt(registro.lote);
    if (dataValida(registro.validade)) sabor.validade = txt(registro.validade);
    registro.entrada_aplicada = String(produzido);
    registro.baixa_insumo_aplicada = String(baixa1);
    registro.baixa_insumo2_aplicada = String(baixa2);
    registro.estoque_sabor_apos = sabor.estoque_atual;
    if (!txt(registro.status)) registro.status = 'Concluída';
    registro.resultado = 'Produção de ' + lotes + ' lote(s) de ' + txt(registro.receita) +
      (txt(registro.responsavel) ? ' por ' + txt(registro.responsavel) : '') + ': baixou ' +
      baixa1 + ' de ' + (insumo1.nome || '') +
      (insumo2 ? ' + ' + baixa2 + ' de ' + (insumo2.nome || '') : '') + ', entrou ' +
      produzido + ' bola(s) de ' + txt(registro.sabor) + ' (estoque agora ' +
      sabor.estoque_atual + ')' +
      (dataValida(registro.validade) ? ', validade ' + txt(registro.validade) : '') + '.';
    return null;
  }
  if (colecao === 'entregadores_sorv') {
    if (!txt(registro.nome)) return 'Informe o nome do entregador.';
    const e = dup('matricula', 'Matrícula do entregador') || dup('telefone', 'Telefone do entregador');
    if (e) return e;
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão do entregador entre 0 e 100% (só a cadastrada).';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Entregador ' + txt(registro.nome) +
      (txt(registro.veiculo) ? ' (' + txt(registro.veiculo) + ')' : '') +
      (pct !== null ? ', comissão cadastrada de ' + pct + '%' : '') + '.';
    return null;
  }
  if (colecao === 'taxas_delivery_sorv') {
    if (!txt(registro.bairro) && !txt(registro.regiao)) return 'Informe o bairro/região da taxa de delivery.';
    if (!txt(registro.bairro)) registro.bairro = txt(registro.regiao);
    const taxa = num(registro.taxa ?? registro.valor);
    if (taxa === null) return 'Informe a taxa de delivery cadastrada p/ este bairro — nenhuma taxa é inventada.';
    if (!Number.isFinite(taxa) || taxa < 0) return 'Taxa de delivery inválida.';
    registro.taxa = String(arred(taxa));
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      norm(r.bairro || r.regiao) === norm(registro.bairro));
    if (duplicado) return 'Taxa já cadastrada p/ ' + txt(registro.bairro) + '. Edite a taxa existente em vez de duplicar.';
    const e = naoNegativo('pedido_minimo', 'Pedido mínimo da taxa') ||
      naoNegativo('tempo_estimado_min', 'Tempo estimado da taxa');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativa';
    registro.resultado = 'Delivery ' + txt(registro.bairro) + ': taxa cadastrada R$ ' + taxa.toFixed(2) +
      (num(registro.pedido_minimo) ? ', pedido mínimo R$ ' + num(registro.pedido_minimo).toFixed(2) : '') +
      (num(registro.tempo_estimado_min) ? ', tempo estimado informado ' + num(registro.tempo_estimado_min) + ' min' : '') + '.';
    return null;
  }
  if (colecao === 'cupons_sorv') {
    if (!txt(registro.codigo)) return 'Informe o código do cupom.';
    registro.codigo = txt(registro.codigo).toUpperCase();
    const e = dup('codigo', 'Código do cupom'); if (e) return e;
    if (!txt(registro.tipo)) registro.tipo = 'percentual';
    if (!['percentual', 'valor'].includes(norm(registro.tipo))) return 'Tipo do cupom: percentual ou valor.';
    const desconto = num(registro.desconto ?? registro.valor);
    if (desconto === null || !Number.isFinite(desconto) || desconto <= 0) return 'Informe o desconto do cupom (maior que zero, só o cadastrado).';
    if (norm(registro.tipo) === 'percentual' && desconto > 100) return 'Cupom percentual acima de 100%. Confira.';
    registro.desconto = String(arred(desconto));
    const e2 = naoNegativo('pedido_minimo', 'Pedido mínimo do cupom') ||
      naoNegativo('limite_usos', 'Limite de usos do cupom');
    if (e2) return e2;
    registro.usados = existente ? (existente.usados || '0') : (txt(registro.usados) || '0');
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Cupom ' + registro.codigo + ': ' +
      (norm(registro.tipo) === 'percentual' ? desconto + '%' : 'R$ ' + desconto.toFixed(2)) +
      ' de desconto' +
      (dataValida(registro.validade) ? ', válido até ' + txt(registro.validade) : '') +
      (num(registro.pedido_minimo) ? ', pedido mínimo R$ ' + num(registro.pedido_minimo).toFixed(2) : '') +
      (num(registro.limite_usos) ? ', limite ' + num(registro.limite_usos) + ' uso(s), usados ' + registro.usados : '') + '.';
    return null;
  }
  if (colecao === 'pedidos_sorv') {
    if (!dataValida(registro.data)) return 'Informe a data do pedido (AAAA-MM-DD).';
    let e = clienteExiste(false); if (e) return e;
    const canal = norm(registro.canal || 'balcao');
    if (!['balcao', 'delivery', 'retirada'].includes(canal)) {
      return 'Canal do pedido inválido: balcão, delivery ou retirada.';
    }
    registro.canal = canal === 'balcao' ? 'Balcão' : (canal === 'delivery' ? 'Delivery' : 'Retirada');
    if (!txt(registro.item_id)) return 'Informe o ID do item do cardápio do pedido.';
    const item = porId('cardapio_sorv', registro.item_id);
    if (!item) return 'Item não encontrado no cardápio. Confira o ID em Cardápio.';
    if (num(item.preco) === null || !(num(item.preco) > 0)) {
      return 'Item sem preço cadastrado no cardápio. Cadastre o preço antes de pedir — nenhum preço é inventado.';
    }
    registro.item = item.nome || '';
    const qtd = num(registro.quantidade) || 1;
    if (!Number.isFinite(qtd) || qtd <= 0) return 'Quantidade do pedido inválida (maior que zero).';
    registro.quantidade = String(qtd);
    const bolasPorItem = num(item.bolas_qtd) || 0;
    if (bolasPorItem > 0 && !txt(registro.sabor_id) && txt(item.sabor_id)) {
      registro.sabor_id = String(item.sabor_id);
    }
    if (bolasPorItem > 0) { e = saborExiste(true); if (e) return e; }
    else { e = saborExiste(false); if (e) return e; }
    const sabor = txt(registro.sabor_id) ? porId('sabores_sorv', registro.sabor_id) : null;
    let adicional = null, adicionalQtd = 0, adicionalTotal = 0;
    if (txt(registro.adicional_id)) {
      adicional = porId('adicionais_sorv', registro.adicional_id);
      if (!adicional) return 'Adicional/cobertura não encontrado. Confira o ID em Adicionais.';
      if (num(adicional.preco) === null) return 'Adicional sem preço cadastrado. Cadastre antes de pedir.';
      registro.adicional = adicional.nome || '';
      adicionalQtd = num(registro.adicional_qtd) || qtd;
      if (!Number.isFinite(adicionalQtd) || adicionalQtd <= 0) return 'Quantidade do adicional inválida.';
      registro.adicional_qtd = String(adicionalQtd);
      adicionalTotal = arred(adicionalQtd * num(adicional.preco));
    }
    const subtotal = arred(qtd * num(item.preco) + adicionalTotal);
    registro.subtotal = String(subtotal);
    // Cupom so o cadastrado, com validade/minimo/limite conferidos.
    let descontoCupom = 0, cupom = null;
    if (txt(registro.cupom_codigo)) {
      const codigo = txt(registro.cupom_codigo).toUpperCase();
      registro.cupom_codigo = codigo;
      cupom = (dados.cupons_sorv || []).find(c => norm(c.codigo) === norm(codigo)) || null;
      if (!cupom) return 'Cupom ' + codigo + ' não cadastrado nesta sorveteria. Confira o código.';
      if (norm(cupom.status || 'Ativo') === 'inativo') return 'Cupom ' + codigo + ' inativo.';
      if (dataValida(cupom.validade) && txt(cupom.validade) < txt(registro.data)) {
        return 'Cupom ' + codigo + ' vencido em ' + cupom.validade + '.';
      }
      if (num(cupom.pedido_minimo) && subtotal < num(cupom.pedido_minimo)) {
        return 'Cupom ' + codigo + ' exige pedido mínimo de R$ ' +
          num(cupom.pedido_minimo).toFixed(2) + ' (subtotal R$ ' + subtotal.toFixed(2) + ').';
      }
      const jaAplicado = existente && norm(existente.cupom_aplicado_codigo) === norm(codigo) &&
        !cancelado(existente);
      const limite = num(cupom.limite_usos);
      if (limite !== null && limite > 0 && !jaAplicado && (num(cupom.usados) || 0) >= limite) {
        return 'Cupom ' + codigo + ' atingiu o limite de ' + limite + ' uso(s).';
      }
      descontoCupom = norm(cupom.tipo) === 'percentual'
        ? arred(subtotal * (num(cupom.desconto) || 0) / 100)
        : Math.min(subtotal, num(cupom.desconto) || 0);
    }
    registro.desconto_cupom = String(arred(descontoCupom));
    let taxaValor = 0;
    if (canal === 'delivery') {
      if (!txt(registro.taxa_id)) {
        return 'Pedido delivery exige a taxa cadastrada do bairro (ID em Taxas de delivery) — nenhuma taxa é inventada.';
      }
      const taxa = porId('taxas_delivery_sorv', registro.taxa_id);
      if (!taxa) return 'Taxa de delivery não encontrada. Confira o ID em Taxas de delivery.';
      if (num(taxa.taxa) === null) return 'Taxa do bairro sem valor cadastrado. Cadastre antes de pedir.';
      registro.bairro = taxa.bairro || '';
      taxaValor = num(taxa.taxa);
      if (num(taxa.pedido_minimo) && subtotal < num(taxa.pedido_minimo)) {
        return 'Delivery p/ ' + (taxa.bairro || '') + ' exige pedido mínimo de R$ ' +
          num(taxa.pedido_minimo).toFixed(2) + ' (subtotal R$ ' + subtotal.toFixed(2) + ').';
      }
      if (txt(registro.entregador_id)) {
        const entregador = porId('entregadores_sorv', registro.entregador_id);
        if (!entregador) return 'Entregador não encontrado. Confira o ID em Entregadores.';
        registro.entregador = entregador.nome || '';
      }
      if (!txt(registro.endereco) && !txt(registro.cliente_id)) {
        return 'Informe o endereço de entrega ou o cliente do delivery.';
      }
    } else {
      registro.taxa_id = '';
      registro.taxa_delivery_valor = '0';
    }
    registro.taxa_delivery_valor = String(arred(taxaValor));
    const desconto = num(registro.desconto) || 0;
    if (!Number.isFinite(desconto) || desconto < 0 || desconto > subtotal) return 'Desconto do pedido inválido.';
    registro.valor_total = String(arred(subtotal - descontoCupom - desconto + taxaValor));
    // Etapas: avanca, nunca regride; saiu p/ entrega so no delivery.
    const etapas = ['recebido', 'preparo', 'pronto', 'saiuparaentrega', 'entregue'];
    const canc = cancelado(registro);
    if (!txt(registro.status)) registro.status = 'Recebido';
    if (!canc) {
      const idxEtapa = etapas.indexOf(norm(registro.status));
      if (idxEtapa < 0) {
        return 'Etapa do pedido inválida: Recebido, Preparo, Pronto, Saiu para entrega, Entregue ou Cancelado.';
      }
      if (norm(registro.status) === 'saiuparaentrega' && canal !== 'delivery') {
        return 'Etapa "Saiu para entrega" só vale p/ pedido delivery.';
      }
      if (existente && !cancelado(existente)) {
        const idxAntiga = etapas.indexOf(norm(existente.status || 'Recebido'));
        if (idxAntiga > idxEtapa) {
          return 'Pedido já está em "' + (existente.status || '') + '" — etapa não regride p/ "' +
            txt(registro.status) + '".';
        }
      }
    }
    e = pdvConfere(); if (e) return e;
    e = comissao(); if (e) return e;
    const baixaBolas = arred3(bolasPorItem * qtd);
    const baixaAdicional = adicional ? adicionalQtd : 0;
    const aplicadoAntes = existente && ((num(existente.baixa_bolas_aplicada) || 0) > 0 ||
      (num(existente.baixa_adicional_aplicada) || 0) > 0 ||
      txt(existente.cupom_aplicado_codigo));
    if (existente && aplicadoAntes && !canc) {
      if (String(existente.item_id || '') !== txt(registro.item_id) ||
          (num(existente.quantidade) || 0) !== qtd ||
          String(existente.sabor_id || '') !== txt(registro.sabor_id) ||
          String(existente.adicional_id || '') !== txt(registro.adicional_id) ||
          norm(existente.cupom_codigo) !== norm(registro.cupom_codigo)) {
        return 'Pedido já baixou estoque/cupom: item, quantidade, sabor, adicional e cupom não mudam em edição (só a etapa). Cancele (estorna) e lance outro pedido.';
      }
      registro.baixa_bolas_aplicada = existente.baixa_bolas_aplicada || '0';
      registro.baixa_adicional_aplicada = existente.baixa_adicional_aplicada || '0';
      registro.cupom_aplicado_codigo = existente.cupom_aplicado_codigo || '';
    } else if (canc) {
      if (existente && aplicadoAntes) {
        if (sabor && (num(existente.baixa_bolas_aplicada) || 0) > 0) {
          sabor.estoque_atual = String(arred3((num(sabor.estoque_atual) || 0) +
            (num(existente.baixa_bolas_aplicada) || 0)));
        }
        if (adicional && (num(existente.baixa_adicional_aplicada) || 0) > 0) {
          adicional.estoque_atual = String(arred3((num(adicional.estoque_atual) || 0) +
            (num(existente.baixa_adicional_aplicada) || 0)));
        }
        if (cupom && txt(existente.cupom_aplicado_codigo)) {
          cupom.usados = String(Math.max(0, (num(cupom.usados) || 0) - 1));
        }
      }
      registro.baixa_bolas_aplicada = '0';
      registro.baixa_adicional_aplicada = '0';
      registro.cupom_aplicado_codigo = '';
      registro.status = 'Cancelado';
    } else {
      if (sabor && baixaBolas > 0) {
        if (dataValida(sabor.validade) && txt(sabor.validade) < txt(registro.data)) {
          return 'Sabor ' + (sabor.nome || '') + ' vencido em ' + sabor.validade +
            ' — pedido recusado. Retire o balde antes.';
        }
        if ((num(sabor.estoque_atual) || 0) < baixaBolas) {
          return 'Estoque insuficiente do sabor ' + (sabor.nome || '') + ': ' +
            (num(sabor.estoque_atual) || 0) + ' bola(s) p/ baixar ' + baixaBolas + '.';
        }
      }
      if (adicional && baixaAdicional > 0) {
        if (dataValida(adicional.validade) && txt(adicional.validade) < txt(registro.data)) {
          return 'Adicional ' + (adicional.nome || '') + ' vencido em ' + adicional.validade + ' — pedido recusado.';
        }
        if ((num(adicional.estoque_atual) || 0) < baixaAdicional) {
          return 'Estoque insuficiente do adicional ' + (adicional.nome || '') + ': ' +
            (num(adicional.estoque_atual) || 0) + ' p/ baixar ' + baixaAdicional + '.';
        }
      }
      if (sabor && baixaBolas > 0) {
        sabor.estoque_atual = String(arred3((num(sabor.estoque_atual) || 0) - baixaBolas));
        registro.estoque_sabor_apos = sabor.estoque_atual;
      }
      if (adicional && baixaAdicional > 0) {
        adicional.estoque_atual = String(arred3((num(adicional.estoque_atual) || 0) - baixaAdicional));
      }
      if (cupom) cupom.usados = String((num(cupom.usados) || 0) + 1);
      registro.baixa_bolas_aplicada = String(baixaBolas);
      registro.baixa_adicional_aplicada = String(baixaAdicional);
      registro.cupom_aplicado_codigo = cupom ? registro.cupom_codigo : '';
    }
    registro.resultado = 'Pedido ' + registro.canal + ' ' + qtd + ' × ' + txt(registro.item) +
      (txt(registro.sabor) ? ' de ' + txt(registro.sabor) : '') +
      (adicional ? ' + ' + adicionalQtd + ' × ' + txt(registro.adicional) : '') +
      ': subtotal R$ ' + subtotal.toFixed(2) +
      (descontoCupom ? ' − cupom ' + txt(registro.cupom_codigo) + ' R$ ' + descontoCupom.toFixed(2) : '') +
      (taxaValor ? ' + taxa delivery ' + txt(registro.bairro) + ' R$ ' + taxaValor.toFixed(2) : '') +
      ', total R$ ' + num(registro.valor_total).toFixed(2) + ' (' + txt(registro.status) + ')' +
      (txt(registro.venda_pdv_id) ? ', vinculado ao PDV ' + txt(registro.venda_pdv_id) + ' sem duplicar caixa'
        : ', finalize no PDV/caixa existente e informe o nº') + '.';
    return null;
  }
  if (colecao === 'encomendas_sorv') {
    let e = clienteExiste(true); if (e) return e;
    if (!dataValida(registro.data_entrega)) return 'Informe a data de entrega da encomenda (AAAA-MM-DD).';
    if (!dataValida(registro.data_pedido)) registro.data_pedido = txt(registro.data) || txt(registro.data_entrega);
    if (txt(registro.data_entrega) < txt(registro.data_pedido)) {
      return 'Data de entrega da encomenda antes do pedido. Confira.';
    }
    if (txt(registro.hora) && horaMin(registro.hora) === null) return 'Hora da encomenda inválida (HH:MM).';
    if (!txt(registro.tipo)) registro.tipo = 'Festa';
    e = saborExiste(false); if (e) return e;
    const qtd = num(registro.quantidade) || 1;
    if (!Number.isFinite(qtd) || qtd <= 0) return 'Quantidade da encomenda inválida.';
    registro.quantidade = String(qtd);
    let valor = num(registro.valor_total ?? registro.valor);
    if (txt(registro.item_id)) {
      const item = porId('cardapio_sorv', registro.item_id);
      if (!item) return 'Item da encomenda não encontrado no cardápio. Confira o ID.';
      if (num(item.preco) === null) return 'Item da encomenda sem preço cadastrado.';
      registro.item = item.nome || '';
      if (valor === null) valor = arred(qtd * num(item.preco));
    }
    if (valor === null) {
      return 'Informe o valor total da encomenda, ou vincule item do cardápio com preço cadastrado — nenhum preço é inventado.';
    }
    if (!Number.isFinite(valor) || valor <= 0) return 'Valor da encomenda inválido.';
    registro.valor_total = String(arred(valor));
    const sinal = num(registro.sinal) || 0;
    if (!Number.isFinite(sinal) || sinal < 0 || sinal > valor) return 'Sinal da encomenda acima do valor total. Confira.';
    registro.sinal = String(arred(sinal));
    registro.saldo_aberto = String(arred(valor - sinal));
    registro.vencimento = txt(registro.data_entrega);
    e = pdvConfere(); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Confirmada';
    registro.resultado = 'Encomenda ' + txt(registro.tipo) + ' de ' + txt(registro.cliente) +
      ' p/ ' + txt(registro.data_entrega) + (txt(registro.hora) ? ' às ' + txt(registro.hora) : '') +
      ': ' + qtd + ' × ' + (txt(registro.item) || txt(registro.descricao) || 'sorvete') +
      (txt(registro.sabor) ? ' de ' + txt(registro.sabor) : '') + ', total R$ ' + valor.toFixed(2) +
      ', sinal R$ ' + sinal.toFixed(2) + ', saldo R$ ' + registro.saldo_aberto +
      ' (' + txt(registro.status) + ').';
    return null;
  }
  if (colecao === 'assinaturas_sorv') {
    const e = clienteExiste(true); if (e) return e;
    if (!txt(registro.plano)) registro.plano = 'Clube da sorveteria';
    const valor = num(registro.valor_mensal ?? registro.valor_total ?? registro.valor);
    if (valor === null) return 'Informe o valor mensal do clube/assinatura — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor <= 0) return 'Valor mensal do clube inválido.';
    registro.valor_mensal = String(arred(valor));
    registro.valor_total = registro.valor_mensal;
    const periodicidade = inteiro(registro.periodicidade_dias) || 30;
    if (!Number.isFinite(periodicidade) || periodicidade <= 0 || periodicidade > 365) {
      return 'Periodicidade do clube em dias inválida (1 a 365).';
    }
    registro.periodicidade_dias = String(periodicidade);
    if (!dataValida(registro.inicio) && !dataValida(registro.data)) {
      return 'Informe o início do clube/assinatura (AAAA-MM-DD).';
    }
    if (!dataValida(registro.inicio)) registro.inicio = txt(registro.data);
    if (!dataValida(registro.proxima_entrega)) {
      const base = dataValida(registro.ultima_entrega) ? txt(registro.ultima_entrega) : txt(registro.inicio);
      registro.proxima_entrega = somarDias(base, periodicidade);
    }
    if (!dataValida(registro.vencimento)) registro.vencimento = txt(registro.proxima_entrega);
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      !cancelado(r) && norm(r.status || 'Ativa') !== 'inativa' &&
      String(r.cliente_id || '') === txt(registro.cliente_id) &&
      norm(r.plano) === norm(registro.plano));
    if (duplicado && !cancelado(registro)) {
      return 'Cliente já tem este plano do clube ativo. Edite a assinatura existente em vez de duplicar.';
    }
    if (!txt(registro.status)) registro.status = 'Ativa';
    registro.resultado = 'Clube ' + txt(registro.plano) + ' de ' + txt(registro.cliente) +
      ': R$ ' + valor.toFixed(2) + ' a cada ' + periodicidade + ' dia(s), próximo ciclo ' +
      txt(registro.proxima_entrega) + ', vencimento ' + txt(registro.vencimento) +
      (txt(registro.beneficios) ? ' (' + txt(registro.beneficios) + ')' : '') + '.';
    return null;
  }
  if (colecao === 'fidelidade_sorv') {
    const e = clienteExiste(true); if (e) return e;
    const pontos = num(registro.pontos);
    if (pontos === null || !Number.isFinite(pontos) || pontos < 0) return 'Informe os pontos de fidelidade (não negativos).';
    const resgatados = num(registro.pontos_resgatados) || 0;
    if (!Number.isFinite(resgatados) || resgatados < 0 || resgatados > pontos) {
      return 'Pontos resgatados acima do saldo de fidelidade. Confira.';
    }
    registro.saldo_pontos = String(arred(pontos - resgatados));
    registro.resultado = 'Fidelidade de ' + txt(registro.cliente) + ': saldo de ' +
      registro.saldo_pontos + ' ponto(s)' +
      (dataValida(registro.vencimento) ? ', vence em ' + txt(registro.vencimento) : '') + '.';
    return null;
  }
  if (colecao === 'vendas_sorv') {
    if (!dataValida(registro.data)) return 'Informe a data da venda (AAAA-MM-DD).';
    let e = clienteExiste(false); if (e) return e;
    e = pdvConfere(); if (e) return e;
    const canc = cancelado(registro);
    let sabor = null, baixaBolas = 0;
    if (txt(registro.item_id)) {
      const item = porId('cardapio_sorv', registro.item_id);
      if (!item) return 'Item não encontrado no cardápio. Confira o ID em Cardápio.';
      if (num(item.preco) === null || !(num(item.preco) > 0)) {
        return 'Item sem preço cadastrado no cardápio. Cadastre o preço antes de vender.';
      }
      const qtd = num(registro.quantidade);
      if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe a quantidade vendida (maior que zero).';
      registro.quantidade = String(qtd);
      registro.item = item.nome || '';
      if (!txt(registro.descricao)) registro.descricao = item.nome || '';
      registro.preco_unitario = String(num(item.preco));
      const desconto = num(registro.desconto) || 0;
      if (!Number.isFinite(desconto) || desconto < 0 || desconto > qtd * num(item.preco)) return 'Desconto da venda inválido.';
      registro.valor_total = String(arred(qtd * num(item.preco) - desconto));
      const bolasPorItem = num(item.bolas_qtd) || 0;
      if (bolasPorItem > 0 && !txt(registro.sabor_id) && txt(item.sabor_id)) {
        registro.sabor_id = String(item.sabor_id);
      }
      if (bolasPorItem > 0) { e = saborExiste(true); if (e) return e; }
      else { e = saborExiste(false); if (e) return e; }
      sabor = txt(registro.sabor_id) ? porId('sabores_sorv', registro.sabor_id) : null;
      baixaBolas = arred3(bolasPorItem * qtd);
    } else {
      if (!txt(registro.descricao)) return 'Informe o item do cardápio ou a descrição da venda.';
      const valor = num(registro.valor_total);
      if (valor === null) return 'Informe o valor da venda — nenhum preço é inventado.';
      if (!Number.isFinite(valor) || valor < 0) return 'Valor da venda inválido.';
      registro.valor_total = String(arred(valor));
      e = saborExiste(false); if (e) return e;
      sabor = txt(registro.sabor_id) ? porId('sabores_sorv', registro.sabor_id) : null;
    }
    const aplicadoAntes = existente && (num(existente.baixa_bolas_aplicada) || 0) > 0;
    if (existente && aplicadoAntes && !canc) {
      if (String(existente.item_id || '') !== txt(registro.item_id) ||
          (num(existente.quantidade) || 0) !== (num(registro.quantidade) || 0) ||
          String(existente.sabor_id || '') !== txt(registro.sabor_id)) {
        return 'Venda já baixou o sabor: item, quantidade e sabor não mudam em edição. Cancele (estorna) e lance outra venda.';
      }
      registro.baixa_bolas_aplicada = existente.baixa_bolas_aplicada;
    } else if (canc) {
      if (existente && aplicadoAntes && sabor) {
        sabor.estoque_atual = String(arred3((num(sabor.estoque_atual) || 0) +
          (num(existente.baixa_bolas_aplicada) || 0)));
      }
      registro.baixa_bolas_aplicada = '0';
      registro.status = 'Cancelada';
    } else {
      if (sabor && baixaBolas > 0) {
        if (dataValida(sabor.validade) && txt(sabor.validade) < txt(registro.data)) {
          return 'Sabor ' + (sabor.nome || '') + ' vencido em ' + sabor.validade + ' — venda recusada.';
        }
        if ((num(sabor.estoque_atual) || 0) < baixaBolas) {
          return 'Estoque insuficiente do sabor ' + (sabor.nome || '') + ': ' +
            (num(sabor.estoque_atual) || 0) + ' bola(s) p/ baixar ' + baixaBolas + '.';
        }
        sabor.estoque_atual = String(arred3((num(sabor.estoque_atual) || 0) - baixaBolas));
        registro.estoque_sabor_apos = sabor.estoque_atual;
      }
      registro.baixa_bolas_aplicada = String(baixaBolas);
    }
    e = comissao(); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Paga';
    registro.resultado = 'Venda de R$ ' + num(registro.valor_total).toFixed(2) +
      (txt(registro.descricao) ? ' (' + txt(registro.descricao) + ')' : '') +
      (txt(registro.venda_pdv_id)
        ? ' vinculada à venda do PDV ' + txt(registro.venda_pdv_id) + ' (caixa é o existente, sem duplicar)'
        : ' sem vínculo com o PDV — finalize no PDV/caixa existente e informe o nº') +
      (canc ? ' (cancelada, sabor estornado)' : '') + '.';
    return null;
  }
  if (colecao === 'comissoes_sorv') {
    if (!txt(registro.responsavel)) return 'Informe o responsável da comissão (atendente/sorveteiro/entregador).';
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão entre 0 e 100% (só a informada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const comp = txt(registro.periodo);
      const pedidos = (dados.pedidos_sorv || []).filter(r =>
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp && norm(r.status) === 'entregue');
      const vendas = (dados.vendas_sorv || []).filter(r =>
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp && !cancelado(r));
      realizado = pedidos.reduce((s, r) => s + (num(r.valor_total) || 0), 0) +
        vendas.reduce((s, r) => s + (num(r.valor_total) || 0), 0);
      fonte = 'somado dos pedidos entregues e das vendas do responsável no período';
      registro.realizado = String(arred(realizado));
      registro.pedidos_qtd = String(pedidos.length);
    }
    if (!Number.isFinite(realizado) || realizado < 0) return 'Valor realizado inválido.';
    if (pct !== null) registro.valor_comissao = String(arred(realizado * pct / 100));
    else if (num(registro.valor_comissao) === null) {
      return 'Informe o percentual de comissão ou o valor da comissão — nenhum percentual é inventado.';
    }
    if (!txt(registro.status)) registro.status = 'Aberta';
    registro.resultado = 'Comissão de ' + txt(registro.responsavel) + ' em ' + txt(registro.periodo) +
      ': base R$ ' + arred(realizado).toFixed(2) + ' (' + fonte + '), comissão R$ ' +
      num(registro.valor_comissao).toFixed(2) + '.';
    return null;
  }
  if (colecao === 'temperaturas_sorv') {
    if (!dataValida(registro.data)) return 'Informe a data da medição de temperatura (AAAA-MM-DD).';
    if (txt(registro.hora) && horaMin(registro.hora) === null) return 'Hora da medição inválida (HH:MM).';
    if (!txt(registro.local)) return 'Informe o local medido (freezer, vitrine, câmara...).';
    const e = saborExiste(false); if (e) return e;
    const temp = num(registro.temperatura);
    if (temp === null || !Number.isFinite(temp)) return 'Informe a temperatura medida (°C).';
    registro.temperatura = String(temp);
    if (num(registro.temp_min) === null || num(registro.temp_max) === null) {
      return 'Informe a faixa esperada (mínima e máxima) p/ conferir — faixa nenhuma é inventada.';
    }
    const e2 = faixaTemperatura('faixa esperada'); if (e2) return e2;
    const fora = temp < num(registro.temp_min) || temp > num(registro.temp_max);
    registro.fora_da_faixa = fora ? 'Sim' : 'Não';
    registro.desvio = String(arred(fora
      ? (temp < num(registro.temp_min) ? num(registro.temp_min) - temp : temp - num(registro.temp_max))
      : 0));
    if (!txt(registro.status)) registro.status = fora ? 'Fora da faixa' : 'Dentro da faixa';
    registro.resultado = 'Temperatura de ' + txt(registro.local) +
      (txt(registro.sabor) ? ' (' + txt(registro.sabor) + ')' : '') + ' em ' + txt(registro.data) +
      (txt(registro.hora) ? ' às ' + txt(registro.hora) : '') + ': ' + temp + '°C, faixa informada ' +
      txt(registro.temp_min) + ' a ' + txt(registro.temp_max) + '°C — ' +
      (fora ? 'FORA da faixa (desvio de ' + registro.desvio + '°C), conferir freezer/vitrine e o produto.'
        : 'dentro da faixa.');
    return null;
  }
  if (colecao === 'leads_sorv') {
    if (!txt(registro.nome)) return 'Informe o nome de quem solicitou contato da sorveteria.';
    if (!txt(registro.telefone) && !txt(registro.email)) return 'Informe telefone ou e-mail de contato da solicitação.';
    if (!sim(registro.consentimento_lgpd)) {
      return 'Solicitação do site só é registrada com consentimento LGPD do solicitante.';
    }
    if (!txt(registro.status)) registro.status = 'Novo';
    registro.resultado = 'Solicitação de ' + txt(registro.nome) + ' registrada como lead' +
      (txt(registro.interesse) ? ' (' + txt(registro.interesse) + ')' : '') +
      ' — preço e disponibilidade são confirmados pela equipe, nada é prometido pelo site.';
    return null;
  }
  return 'Módulo inválido.';
}

function avisosSorveteria(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  const estoqueValidade = (lista, colecao, rotulo) => {
    for (const p of lista || []) {
      const estoque = num(p.estoque_atual) || 0;
      const minimo = num(p.estoque_minimo);
      if (minimo !== null && estoque <= minimo) {
        avisos.push({ colecao, id: p.id, campo: 'estoque_atual',
          rotulo: 'Estoque baixo — ' + rotulo, data: hoje, situacao: 'vencendo',
          mensagem: rotulo + ' ' + (p.nome || '') + ' com estoque ' + estoque +
            ' (mínimo ' + minimo + ') — produzir/comprar antes de acabar.' });
      }
      if (dataValida(p.validade)) {
        const dias = diasEntre(hoje, txt(p.validade));
        if (dias <= 30) avisos.push({ colecao, id: p.id, campo: 'validade',
          rotulo: dias < 0 ? 'Vencido — ' + rotulo : 'Validade vencendo — ' + rotulo,
          data: p.validade, situacao: dias < 0 ? 'vencido' : 'vencendo',
          mensagem: rotulo + ' ' + (p.nome || '') + (p.lote ? ' lote ' + p.lote : '') +
            ' com validade em ' + p.validade + ' (' + dias + ' dia(s)).' });
      }
    }
  };
  estoqueValidade(dados.sabores_sorv, 'sabores_sorv', 'sabor');
  estoqueValidade(dados.insumos_sorv, 'insumos_sorv', 'insumo');
  estoqueValidade(dados.adicionais_sorv, 'adicionais_sorv', 'adicional');
  for (const s of dados.sabores_sorv || []) {
    const temp = num(s.temperatura_atual);
    if (temp !== null && num(s.temp_min) !== null &&
        (temp < num(s.temp_min) || temp > num(s.temp_max))) {
      avisos.push({ colecao: 'sabores_sorv', id: s.id, campo: 'temperatura_atual',
        rotulo: 'Temperatura fora da faixa', data: hoje, situacao: 'vencido',
        mensagem: 'Sabor ' + (s.nome || '') + ' a ' + temp + '°C, fora da faixa informada ' +
          s.temp_min + ' a ' + s.temp_max + '°C — conferir freezer/vitrine.' });
    }
  }
  for (const t of dados.temperaturas_sorv || []) {
    if (!dataValida(t.data) || norm(t.fora_da_faixa) !== 'sim') continue;
    const dias = diasEntre(txt(t.data), hoje);
    if (dias >= 0 && dias <= 7) {
      avisos.push({ colecao: 'temperaturas_sorv', id: t.id, campo: 'temperatura',
        rotulo: 'Temperatura fora da faixa', data: t.data, situacao: 'vencido',
        mensagem: 'Medição de ' + (t.local || '') + ' em ' + t.data + ': ' + t.temperatura +
          '°C fora da faixa informada ' + t.temp_min + ' a ' + t.temp_max + '°C.' });
    }
  }
  for (const p of dados.pedidos_sorv || []) {
    if (cancelado(p) || norm(p.status) === 'entregue' || !dataValida(p.data)) continue;
    const dias = diasEntre(hoje, txt(p.data));
    if (dias === 0) {
      avisos.push({ colecao: 'pedidos_sorv', id: p.id, campo: 'data',
        rotulo: 'Pedido de hoje em aberto', data: p.data, situacao: 'hoje',
        mensagem: 'Pedido ' + (p.canal || '') + ' ' + (p.quantidade || '') + ' × ' +
          (p.item || '') + ' em "' + (p.status || '') + '" — total R$ ' + (p.valor_total || '0') + '.' });
    } else if (dias < 0) {
      avisos.push({ colecao: 'pedidos_sorv', id: p.id, campo: 'data',
        rotulo: 'Pedido atrasado em aberto', data: p.data, situacao: 'vencido',
        mensagem: 'Pedido de ' + p.data + ' (' + (p.item || '') + ') segue "' +
          (p.status || '') + '" — concluir ou cancelar.' });
    }
  }
  for (const e of dados.encomendas_sorv || []) {
    if (cancelado(e) || norm(e.status) === 'entregue' || !dataValida(e.data_entrega)) continue;
    const dias = diasEntre(hoje, txt(e.data_entrega));
    if (dias <= 3) {
      avisos.push({ colecao: 'encomendas_sorv', id: e.id, campo: 'data_entrega',
        rotulo: dias < 0 ? 'Encomenda atrasada' : 'Encomenda chegando',
        data: e.data_entrega, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Encomenda de ' + (e.cliente || '') + ' p/ ' + e.data_entrega +
          ' (' + dias + ' dia(s)), saldo R$ ' + (e.saldo_aberto || '0') + '.' });
    }
  }
  for (const a of dados.assinaturas_sorv || []) {
    if (cancelado(a) || norm(a.status || 'Ativa') === 'inativa') continue;
    if (dataValida(a.proxima_entrega)) {
      const dias = diasEntre(hoje, txt(a.proxima_entrega));
      if (dias <= 7) avisos.push({ colecao: 'assinaturas_sorv', id: a.id, campo: 'proxima_entrega',
        rotulo: dias < 0 ? 'Clube vencido' : 'Clube renovando', data: a.proxima_entrega,
        situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Clube ' + (a.plano || '') + ' de ' + (a.cliente || '') +
          ' com próximo ciclo em ' + a.proxima_entrega + ' (' + dias + ' dia(s)).' });
    }
  }
  for (const c of dados.cupons_sorv || []) {
    if (!dataValida(c.validade) || norm(c.status || 'Ativo') === 'inativo') continue;
    const dias = diasEntre(hoje, txt(c.validade));
    if (dias <= 7) avisos.push({ colecao: 'cupons_sorv', id: c.id, campo: 'validade',
      rotulo: dias < 0 ? 'Cupom vencido' : 'Cupom vencendo', data: c.validade,
      situacao: dias < 0 ? 'vencido' : 'vencendo',
      mensagem: 'Cupom ' + (c.codigo || '') + ' válido até ' + c.validade + ' (' + dias + ' dia(s)).' });
  }
  for (const f of dados.fidelidade_sorv || []) {
    if (!dataValida(f.vencimento)) continue;
    const dias = diasEntre(hoje, txt(f.vencimento));
    if (dias <= 30 && (num(f.saldo_pontos) || 0) > 0) {
      avisos.push({ colecao: 'fidelidade_sorv', id: f.id, campo: 'vencimento',
        rotulo: dias < 0 ? 'Fidelidade vencida' : 'Fidelidade vencendo', data: f.vencimento,
        situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Fidelidade de ' + (f.cliente || '') + ' com saldo ' + (f.saldo_pontos || 0) +
          ' ponto(s) vencendo em ' + f.vencimento + '.' });
    }
  }
  for (const l of dados.leads_sorv || []) {
    if (norm(l.status) === 'novo') avisos.push({ colecao: 'leads_sorv', id: l.id, campo: 'status',
      rotulo: 'Solicitação do site', data: hoje, situacao: 'hoje',
      mensagem: 'Lead do site aguardando retorno: ' + (l.nome || '') +
        (l.interesse ? ' (' + l.interesse + ')' : '') + '.' });
  }
  return avisos;
}

function resumoSorveteria(dados, hojeISO) {
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  const mes = hoje.slice(0, 7);
  const vivos = lista => (lista || []).filter(r => !cancelado(r));
  const pedidos = vivos(dados.pedidos_sorv);
  const entregues = pedidos.filter(r => norm(r.status) === 'entregue');
  const vendas = vivos(dados.vendas_sorv);
  const somaMes = lista => arred(lista.filter(r => txt(r.data).slice(0, 7) === mes)
    .reduce((t, r) => t + (num(r.valor_total) || 0), 0));
  return {
    data: hoje,
    clientes_total: (dados.clientes_sorv || []).length,
    sabores_total: (dados.sabores_sorv || []).length,
    pedidos_hoje_qtd: pedidos.filter(r => txt(r.data) === hoje).length,
    pedidos_abertos: pedidos.filter(r => norm(r.status) !== 'entregue').length,
    delivery_hoje_qtd: pedidos.filter(r => txt(r.data) === hoje && norm(r.canal) === 'delivery').length,
    encomendas_proximas_7d: vivos(dados.encomendas_sorv).filter(r =>
      dataValida(r.data_entrega) && diasEntre(hoje, txt(r.data_entrega)) >= 0 &&
      diasEntre(hoje, txt(r.data_entrega)) <= 7 && norm(r.status) !== 'entregue').length,
    assinaturas_ativas: vivos(dados.assinaturas_sorv)
      .filter(a => norm(a.status || 'Ativa') !== 'inativa').length,
    temperaturas_fora_faixa_7d: (dados.temperaturas_sorv || []).filter(t =>
      dataValida(t.data) && norm(t.fora_da_faixa) === 'sim' &&
      diasEntre(txt(t.data), hoje) >= 0 && diasEntre(txt(t.data), hoje) <= 7).length,
    receita_mes: arred(somaMes(entregues) + somaMes(vendas)),
    leads_novos: (dados.leads_sorv || []).filter(l => norm(l.status) === 'novo').length,
    fonte: 'registros reais da sorveteria; receita do mes = pedidos entregues + vendas avulsas do mes (sem duplicar PDV; clube/encomenda sao conta a receber)'
  };
}
function paginarSorveteria(lista, query) {
  const q = query || {};
  let itens = lista.slice();
  const de = txt(q.de), ate = txt(q.ate);
  if (de || ate) itens = itens.filter(r => {
    const d = txt(r.data || r.data_entrega || r.vencimento || r.criado_em).slice(0, 10);
    return (!de || d >= de) && (!ate || d <= ate);
  });
  const total = itens.length;
  const porPagina = Math.min(200, Math.max(1, parseInt(q.por_pagina || q.limite || '50', 10) || 50));
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const pagina = Math.min(paginas, Math.max(1, parseInt(q.pagina || '1', 10) || 1));
  return { itens: itens.slice((pagina - 1) * porPagina, pagina * porPagina),
    paginacao: { total, pagina, por_pagina: porPagina, paginas } };
}

function registrarSorveteria(app, contexto) {
  function empresaDaSorveteria(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Sorveteria. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
      return null;
    }
    return empresaId;
  }
  function lerDados(empresaId) {
    const dados = contexto.lerSegmentoNovo(SEGMENTO, empresaId);
    for (const c of COLECOES) if (!Array.isArray(dados[c])) dados[c] = [];
    return dados;
  }
  function vendasDoPdv(empresaId) {
    try {
      const db = contexto.obterDB() || {};
      const lista = typeof contexto.daEmpresa === 'function'
        ? contexto.daEmpresa(empresaId, db.vendas || []) : (db.vendas || []);
      const ids = [];
      for (const v of lista) { if (v.id != null) ids.push(String(v.id)); if (v.numero != null) ids.push(String(v.numero)); }
      return ids;
    } catch (e) { return []; }
  }
  function responder(req, res, dados) {
    const saida = filtrarDadosSorveteria(req, dados);
    res.json({ sucesso: true, segmento: SEGMENTO, dados: saida,
      avisos: avisosSorveteria(saida), resumo: resumoSorveteria(saida) });
  }

  app.get('/api/v2/sorveteria', (req, res) => {
    try {
      const empresaId = empresaDaSorveteria(req, res);
      if (!empresaId) return;
      if (!podeColecaoSorveteria(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para a Sorveteria.' });
      }
      const dados = lerDados(empresaId);
      const q = req.query || {};
      if (txt(q.resumo) === '1') {
        const saida = filtrarDadosSorveteria(req, dados);
        return res.json({ sucesso: true, segmento: SEGMENTO, resumo: resumoSorveteria(saida),
          avisos: avisosSorveteria(saida) });
      }
      if (txt(q.colecao) && COLECOES.includes(txt(q.colecao))) {
        const saida = filtrarDadosSorveteria(req, dados);
        const pagina = paginarSorveteria(saida[txt(q.colecao)] || [], q);
        return res.json({ sucesso: true, segmento: SEGMENTO, colecao: txt(q.colecao),
          itens: pagina.itens, paginacao: pagina.paginacao, resumo: resumoSorveteria(saida) });
      }
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar a Sorveteria agora.' }); }
  });

  app.post('/api/v2/sorveteria/salvar', (req, res) => {
    try {
      const empresaId = empresaDaSorveteria(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoSorveteria(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função da Sorveteria.' });
      }
      const entrada = (b.registro && typeof b.registro === 'object' && !Array.isArray(b.registro)) ? b.registro : {};
      const registro = {};
      for (const [k, v] of Object.entries(entrada)) {
        if (k === 'senha_hash' || k === 'senha') continue;
        if (typeof v === 'string') registro[k] = v.trim().slice(0, 1000);
        else if (typeof v === 'number' || typeof v === 'boolean') registro[k] = String(v);
      }
      if (!Object.keys(registro).some(k => k !== 'id' && registro[k] !== '')) {
        return res.status(400).json({ sucesso: false, erro: 'Preencha pelo menos um campo do registro.' });
      }
      if (!registro.id) registro.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const dados = lerDados(empresaId);
      const idx = dados[colecao].findIndex(r => String(r.id) === String(registro.id));
      const base = idx >= 0 ? { ...dados[colecao][idx], ...registro } : registro;
      const erro = validarRegistroSorveteria(colecao, base, dados, { vendasExistentes: vendasDoPdv(empresaId) });
      if (erro) return res.status(400).json({ sucesso: false, erro });
      base.atualizado_em = contexto.agora();
      base.atualizado_por = (req.usuario && (req.usuario.nome || req.usuario.matricula)) || '';
      if (idx >= 0) dados[colecao][idx] = base;
      else { base.criado_em = contexto.agora(); dados[colecao].push(base); }
      integrarSalvar(contexto, empresaId, SEGMENTO, colecao, base, dados);
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar agora. Nada foi gravado.' }); }
  });

  app.post('/api/v2/sorveteria/excluir', (req, res) => {
    try {
      const empresaId = empresaDaSorveteria(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoSorveteria(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função da Sorveteria.' });
      }
      const dados = lerDados(empresaId);
      const erroRef = erroExcluirReferencial(contexto, empresaId, SEGMENTO, colecao, txt(b.id), dados);
      if (erroRef) return res.status(409).json({ sucesso: false, erro: erroRef });
      const antes = dados[colecao].length;
      dados[colecao] = dados[colecao].filter(r => String(r.id) !== txt(b.id));
      if (dados[colecao].length === antes) return res.status(404).json({ sucesso: false, erro: 'Registro não encontrado nesta empresa.' });
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível excluir agora.' }); }
  });

  // Solicitacao pelo site (encomenda de festa, clube, delivery): lead so com LGPD, vai ao CRM.
  app.post('/api/v2/sorveteria/solicitacao-site', (req, res) => {
    try {
      const empresaId = empresaDaSorveteria(req, res);
      if (!empresaId) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const registro = {
        id: 'lead-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        nome: txt(b.nome).slice(0, 160),
        telefone: txt(b.telefone).slice(0, 40),
        email: txt(b.email).slice(0, 160),
        interesse: txt(b.interesse).slice(0, 200),
        observacoes: txt(b.observacoes).slice(0, 500),
        consentimento_lgpd: sim(b.consentimento_lgpd) ? 'Sim' : 'Não',
        origem: 'site-sorveteria',
        status: 'Novo'
      };
      const dados = lerDados(empresaId);
      const erro = validarRegistroSorveteria('leads_sorv', registro, dados, {});
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const duplicado = dados.leads_sorv.some(l => norm(l.status) === 'novo' &&
        ((registro.telefone && txt(l.telefone) === registro.telefone) ||
          (registro.email && txt(l.email).toLowerCase() === registro.email.toLowerCase())) &&
        norm(l.interesse) === norm(registro.interesse));
      if (!duplicado) {
        registro.criado_em = contexto.agora();
        integrarSalvar(contexto, empresaId, SEGMENTO, 'leads_sorv', registro, dados);
        dados.leads_sorv.push(registro);
        contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      }
      res.json({ sucesso: true, lead_registrado: true, ja_registrado: duplicado,
        mensagem: 'Solicitação registrada. A equipe confirma preço e disponibilidade pelo contato informado — nada está confirmado ainda.' });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível registrar a solicitação agora.' }); }
  });
}

module.exports = {
  registrarSorveteria, COLECOES, validarRegistroSorveteria,
  filtrarDadosSorveteria, podeColecaoSorveteria, avisosSorveteria, resumoSorveteria
};
