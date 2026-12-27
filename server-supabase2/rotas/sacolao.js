'use strict';

// Sacolao/hortifruti (Leandro, 2026-12-26, 5o de 7): produtos
// hortifruti por unidade/kg/caixa com preco so cadastrado, estoque
// com validade/lote, bancas/setores, fornecedores/CEASA e compras
// (caixa x peso informado entra no estoque), perdas/quebra declarada
// com baixa e limite percentual informado, promocoes do dia/feira
// com preco promocional cadastrado, clientes (particular/restaurante),
// cestas/assinatura semanal, pedidos delivery/retirada em etapas com
// taxa por bairro cadastrada, encomendas de restaurantes, fidelidade,
// venda PDV peso x preco sem duplicar caixa, comissao (conta a pagar)
// e lead do site so com LGPD. Integrado aos genericos
// (integracao-segmentos): cliente/fornecedor/produto genericos,
// compra conta a pagar, cesta/encomenda conta a receber, comissao
// conta a pagar, lead CRM. Alimentacao: iFood no padrao do segmento.
// Dado real, preco so o cadastrado/informado.

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'sacolao';
const COLECOES = [
  'clientes_sac', 'produtos_sac', 'bancas_sac', 'fornecedores_sac',
  'compras_sac', 'perdas_sac', 'promocoes_sac', 'assinaturas_sac',
  'pedidos_sac', 'entregadores_sac', 'taxas_delivery_sac',
  'encomendas_sac', 'fidelidade_sac', 'vendas_sac', 'comissoes_sac',
  'leads_sac'
];
const ESCRITA = {
  'gerente-sacolao': null,
  'atendente-sacolao': ['clientes_sac', 'pedidos_sac', 'encomendas_sac',
    'assinaturas_sac', 'fidelidade_sac', 'vendas_sac', 'leads_sac'],
  repositor: ['produtos_sac', 'bancas_sac', 'perdas_sac', 'pedidos_sac'],
  'caixa-sacolao': ['clientes_sac', 'pedidos_sac', 'encomendas_sac',
    'assinaturas_sac', 'fidelidade_sac', 'vendas_sac'],
  caixa: ['pedidos_sac', 'vendas_sac', 'assinaturas_sac'],
  'entregador-sacolao': ['pedidos_sac'],
  'estoquista-sacolao': ['produtos_sac', 'bancas_sac', 'fornecedores_sac',
    'compras_sac', 'perdas_sac'],
  estoquista: ['produtos_sac', 'compras_sac', 'perdas_sac'],
  financeiro: ['clientes_sac', 'produtos_sac', 'promocoes_sac', 'compras_sac',
    'taxas_delivery_sac', 'encomendas_sac', 'assinaturas_sac',
    'vendas_sac', 'comissoes_sac'],
  'cliente-sacolao': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-sacolao', 'atendente-sacolao',
  'repositor', 'caixa-sacolao', 'caixa', 'entregador-sacolao',
  'estoquista-sacolao', 'estoquista', 'financeiro',
  'vendedor', 'supervisor', 'atendente'];
const DIAS_SEMANA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];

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
function diaSemanaDe(iso) {
  return DIAS_SEMANA[new Date(Date.parse(iso + 'T00:00:00Z')).getUTCDay()];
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

function podeColecaoSacolao(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'cliente-sacolao';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Cliente (login pela matricula_acesso) so ve os dados dele; produtos,
// bancas, promocoes e taxas sao catalogo sem custo/estoque; compra,
// perda, comissao, fornecedor, entregador e lead nao vao.
function filtrarDadosSacolao(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'cliente-sacolao') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const clientes = (dados.clientes_sac || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(clientes.map(r => String(r.id)));
  const meu = r => ids.has(String(r.cliente_id || ''));
  for (const c of COLECOES) {
    if (c === 'clientes_sac') saida[c] = clientes.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (c === 'produtos_sac') {
      saida[c] = (dados[c] || []).map(r => {
        const x = { ...r };
        delete x.estoque_atual; delete x.estoque_minimo; delete x.custo;
        delete x.lote; delete x.perda_limite_percentual;
        return x;
      });
    } else if (['bancas_sac', 'promocoes_sac', 'taxas_delivery_sac'].includes(c)) {
      saida[c] = (dados[c] || []).map(r => ({ ...r }));
    } else if (['pedidos_sac', 'encomendas_sac', 'assinaturas_sac',
      'fidelidade_sac', 'vendas_sac'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => {
        const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x;
      });
    } else saida[c] = [];
  }
  return saida;
}

function validarRegistroSacolao(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const existente = existentes.find(r => String(r.id) === String(registro.id || '')) || null;
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado neste sacolão. Edite o registro existente em vez de duplicar.' : null;
  };
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const clienteExiste = (obrigatorio) => {
    if (!txt(registro.cliente_id)) return obrigatorio ? 'Informe o ID do cliente (cadastre em Clientes).' : null;
    const c = porId('clientes_sac', registro.cliente_id);
    if (!c) return 'Cliente não encontrado neste sacolão. Confira o ID em Clientes.';
    if (!txt(registro.cliente)) registro.cliente = c.nome || '';
    return null;
  };
  const produtoExiste = (obrigatorio) => {
    if (!txt(registro.produto_id)) return obrigatorio ? 'Informe o ID do produto hortifruti (cadastre em Produtos).' : null;
    const p = porId('produtos_sac', registro.produto_id);
    if (!p) return 'Produto não encontrado neste sacolão. Confira o ID em Produtos.';
    if (!txt(registro.produto)) registro.produto = p.nome || '';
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
  // Preco do produto, ou preco promocional cadastrado se promocao
  // informada e vigente na data (periodo e/ou dia da semana/feira).
  const precoComPromocao = (produto, dataISO) => {
    const base = num(produto.preco);
    if (base === null || !(base > 0)) {
      return { erro: 'Produto ' + (produto.nome || '') + ' sem preço cadastrado. Cadastre o preço antes — nenhum preço é inventado.' };
    }
    if (!txt(registro.promocao_id)) return { preco: base, promocao: null };
    const promo = porId('promocoes_sac', registro.promocao_id);
    if (!promo) return { erro: 'Promoção não encontrada. Confira o ID em Promoções.' };
    if (String(promo.produto_id || '') !== String(produto.id)) {
      return { erro: 'Promoção é de outro produto (' + (promo.produto || '') + '). Confira.' };
    }
    if (norm(promo.status || 'Ativa') === 'inativa' || cancelado(promo)) {
      return { erro: 'Promoção inativa p/ ' + (produto.nome || '') + '.' };
    }
    if (dataValida(promo.data_inicio) && dataISO < txt(promo.data_inicio)) {
      return { erro: 'Promoção de ' + (produto.nome || '') + ' só começa em ' + promo.data_inicio + '.' };
    }
    if (dataValida(promo.data_fim) && dataISO > txt(promo.data_fim)) {
      return { erro: 'Promoção de ' + (produto.nome || '') + ' terminou em ' + promo.data_fim + '.' };
    }
    if (txt(promo.dia_semana) && norm(promo.dia_semana) !== norm(diaSemanaDe(dataISO))) {
      return { erro: 'Promoção de ' + (produto.nome || '') + ' é só na ' + txt(promo.dia_semana) +
        ' (dia da feira); a data informada cai em ' + diaSemanaDe(dataISO) + '.' };
    }
    const precoPromo = num(promo.preco_promocional);
    if (precoPromo === null || !(precoPromo > 0)) {
      return { erro: 'Promoção sem preço promocional cadastrado. Cadastre antes.' };
    }
    registro.promocao = (promo.tipo || 'Promoção') + ' ' + (produto.nome || '');
    return { preco: precoPromo, promocao: promo };
  };
  for (const campo of ['data', 'vencimento', 'inicio', 'fim', 'validade',
    'data_entrega', 'data_pedido', 'proxima_entrega', 'ultima_entrega',
    'data_inicio', 'data_fim']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };

  if (colecao === 'clientes_sac') {
    if (!txt(registro.nome)) return 'Informe o nome do cliente.';
    if (!txt(registro.tipo)) registro.tipo = 'Particular';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do cliente precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do cliente') || dup('matricula_acesso', 'Matrícula de acesso do cliente');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Cliente ' + txt(registro.nome) + ' (' + txt(registro.tipo) + ')' +
      (txt(registro.matricula_acesso) ? ', acesso ao site pela matrícula ' + txt(registro.matricula_acesso) : '') + '.';
    return null;
  }
  if (colecao === 'bancas_sac') {
    if (!txt(registro.nome)) return 'Informe a banca/setor (ex.: Banca das frutas, Setor de verduras, Câmara fria).';
    if (!txt(registro.tipo)) registro.tipo = 'Banca';
    const e = dup('nome', 'Banca/setor'); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativa';
    registro.resultado = txt(registro.tipo) + ' ' + txt(registro.nome) +
      (txt(registro.responsavel) ? ', responsável ' + txt(registro.responsavel) : '') + '.';
    return null;
  }
  if (colecao === 'produtos_sac') {
    if (!txt(registro.nome)) return 'Informe o produto hortifruti (ex.: banana prata, tomate, alface).';
    if (!txt(registro.categoria)) registro.categoria = 'Hortifruti';
    const unidades = ['kg', 'unidade', 'caixa', 'bandeja', 'maco', 'pacote', 'duzia'];
    if (!txt(registro.unidade_venda)) return 'Informe a unidade de venda (kg/unidade/caixa/bandeja/maço/pacote/dúzia).';
    if (!unidades.includes(norm(registro.unidade_venda))) {
      return 'Unidade de venda inválida: use kg, unidade, caixa, bandeja, maço, pacote ou dúzia.';
    }
    registro.unidade = txt(registro.unidade_venda);
    const preco = num(registro.preco ?? registro.preco_venda ?? registro.valor);
    if (preco === null) return 'Informe o preço cadastrado por ' + txt(registro.unidade_venda) + ' — nenhum preço é inventado.';
    if (!Number.isFinite(preco) || preco <= 0) return 'Preço do produto inválido (maior que zero).';
    registro.preco = String(arred(preco));
    registro.preco_venda = registro.preco;
    if (txt(registro.banca_id)) {
      const banca = porId('bancas_sac', registro.banca_id);
      if (!banca) return 'Banca/setor não encontrado. Confira o ID em Bancas/setores.';
      registro.banca = banca.nome || '';
    }
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      norm(r.nome) === norm(registro.nome) &&
      norm(r.unidade_venda) === norm(registro.unidade_venda) &&
      String(r.banca_id || '') === txt(registro.banca_id));
    if (duplicado) return 'Produto ' + txt(registro.nome) + ' já cadastrado nesta unidade/banca. Edite o existente em vez de duplicar.';
    const estoque = num(registro.estoque_atual);
    if (estoque !== null && (!Number.isFinite(estoque) || estoque < 0)) return 'Estoque do produto inválido (nunca negativo).';
    if (estoque === null) registro.estoque_atual = existente ? (existente.estoque_atual || '0') : '0';
    const e = naoNegativo('estoque_minimo', 'Estoque mínimo do produto') ||
      naoNegativo('custo', 'Custo do produto');
    if (e) return e;
    const limitePerda = num(registro.perda_limite_percentual);
    if (limitePerda !== null && (!Number.isFinite(limitePerda) || limitePerda < 0 || limitePerda > 100)) {
      return 'Limite de perda informado entre 0 e 100%.';
    }
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Produto ' + txt(registro.nome) + ' (' + txt(registro.categoria) + '): R$ ' +
      preco.toFixed(2) + '/' + txt(registro.unidade_venda) + ', estoque ' +
      txt(registro.estoque_atual) + ' ' + txt(registro.unidade_venda) +
      (txt(registro.banca) ? ' na ' + txt(registro.banca) : '') +
      (dataValida(registro.validade) ? ', validade ' + txt(registro.validade) : '') +
      (txt(registro.lote) ? ', lote ' + txt(registro.lote) : '') + '.';
    return null;
  }
  if (colecao === 'fornecedores_sac') {
    if (!txt(registro.nome)) return 'Informe o nome do fornecedor (CEASA, produtor, distribuidor...).';
    if (!txt(registro.tipo)) registro.tipo = 'CEASA';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do fornecedor precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do fornecedor') || dup('nome', 'Fornecedor');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Fornecedor ' + txt(registro.nome) + ' (' + txt(registro.tipo) +
      (txt(registro.box_ceasa) ? ', box ' + txt(registro.box_ceasa) : '') +
      ') cadastrado (também no cadastro genérico, sem duplicar).';
    return null;
  }
  if (colecao === 'compras_sac') {
    if (!dataValida(registro.data)) return 'Informe a data da compra (AAAA-MM-DD).';
    if (!txt(registro.fornecedor_id) && !txt(registro.fornecedor)) return 'Informe o fornecedor/CEASA da compra (ID ou nome).';
    if (txt(registro.fornecedor_id)) {
      const f = porId('fornecedores_sac', registro.fornecedor_id);
      if (!f) return 'Fornecedor não encontrado neste sacolão. Confira o ID em Fornecedores/CEASA.';
      registro.fornecedor = f.nome || '';
      if (f.fornecedor_generico_id) registro.fornecedor_generico_id = String(f.fornecedor_generico_id);
    }
    const e0 = produtoExiste(true); if (e0) return e0;
    const produto = porId('produtos_sac', registro.produto_id);
    if (existente && String(existente.produto_id || '') !== txt(registro.produto_id)) {
      return 'Produto da compra não muda em edição (o estoque já entrou). Cancele e lance outra compra.';
    }
    // Entrada na unidade do produto: quantidade direta, ou caixas x
    // peso/quantidade por caixa informado (compra de CEASA).
    const caixas = num(registro.caixas_qtd);
    const porCaixa = num(registro.peso_por_caixa ?? registro.quantidade_por_caixa);
    if ((caixas === null) !== (porCaixa === null)) {
      return 'Informe caixas e peso/quantidade por caixa juntos, ou só a quantidade de entrada.';
    }
    if (caixas !== null && (!Number.isFinite(caixas) || caixas <= 0 ||
        !Number.isFinite(porCaixa) || porCaixa <= 0)) {
      return 'Caixas/peso por caixa inválidos (maiores que zero, só os informados).';
    }
    let qtd = num(registro.quantidade);
    if (qtd === null && caixas !== null) qtd = arred3(caixas * porCaixa);
    if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) {
      return 'Informe a quantidade de entrada (na unidade do produto) ou caixas × peso por caixa.';
    }
    registro.quantidade = String(arred3(qtd));
    const custoCaixa = num(registro.custo_caixa);
    const custo = num(registro.custo_unitario ?? registro.custo);
    if (custo === null && custoCaixa === null) {
      return 'Informe o custo da compra (unitário ou por caixa) — nenhum custo é inventado.';
    }
    if (custo !== null && (!Number.isFinite(custo) || custo < 0)) return 'Custo unitário da compra inválido.';
    if (custoCaixa !== null && (!Number.isFinite(custoCaixa) || custoCaixa < 0)) return 'Custo por caixa inválido.';
    if (custoCaixa !== null && caixas === null) return 'Custo por caixa exige a quantidade de caixas.';
    registro.valor_total = String(arred(custoCaixa !== null ? caixas * custoCaixa : qtd * custo));
    if (custo !== null) registro.custo_unitario = String(arred(custo));
    const canc = cancelado(registro);
    const qtdAntiga = existente && !cancelado(existente) ? (num(existente.quantidade) || 0) : 0;
    const delta = arred3((canc ? 0 : qtd) - qtdAntiga);
    const estoque = num(produto.estoque_atual) || 0;
    if (estoque + delta < 0) {
      return 'Cancelar/reduzir esta compra deixaria o estoque negativo (' + estoque +
        ' em estoque, delta ' + delta + '). Confira as vendas/perdas antes.';
    }
    produto.estoque_atual = String(arred3(estoque + delta));
    if (txt(registro.lote)) produto.lote = txt(registro.lote);
    if (dataValida(registro.validade)) produto.validade = txt(registro.validade);
    registro.estoque_apos = produto.estoque_atual;
    if (!txt(registro.status)) registro.status = 'Concluída';
    if (!dataValida(registro.vencimento)) registro.vencimento = txt(registro.data);
    registro.resultado = 'Compra de ' + txt(registro.produto) + ' de ' + txt(registro.fornecedor) +
      (caixas !== null ? ': ' + caixas + ' caixa(s) × ' + porCaixa + ' = ' + qtd + ' ' +
        (produto.unidade_venda || '') : ': ' + qtd + ' ' + (produto.unidade_venda || '')) +
      ', total R$ ' + num(registro.valor_total).toFixed(2) +
      (canc ? ' (cancelada, estoque estornado)' : ', estoque agora ' + produto.estoque_atual) + '.';
    return null;
  }
  if (colecao === 'perdas_sac') {
    if (!dataValida(registro.data)) return 'Informe a data da perda/quebra (AAAA-MM-DD).';
    const e0 = produtoExiste(true); if (e0) return e0;
    const produto = porId('produtos_sac', registro.produto_id);
    if (!txt(registro.motivo)) return 'Informe o motivo da perda declarada (quebra, vencimento, maturação, avaria...).';
    const qtd = num(registro.quantidade);
    if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe a quantidade perdida (maior que zero, na unidade do produto).';
    registro.quantidade = String(arred3(qtd));
    const canc = cancelado(registro);
    const aplicadoAntes = existente && (num(existente.baixa_aplicada) || 0) > 0;
    if (existente && aplicadoAntes && !canc) {
      if (String(existente.produto_id || '') !== txt(registro.produto_id) ||
          (num(existente.quantidade) || 0) !== qtd) {
        return 'Perda já baixou o estoque: produto e quantidade não mudam em edição. Cancele (estorna) e lance outra perda.';
      }
      registro.baixa_aplicada = existente.baixa_aplicada;
      registro.estoque_apos = produto.estoque_atual;
    } else if (canc) {
      if (existente && aplicadoAntes) {
        produto.estoque_atual = String(arred3((num(produto.estoque_atual) || 0) +
          (num(existente.baixa_aplicada) || 0)));
      }
      registro.baixa_aplicada = '0';
      registro.status = 'Cancelada';
      registro.estoque_apos = produto.estoque_atual;
    } else {
      const estoque = num(produto.estoque_atual) || 0;
      if (estoque < qtd) {
        return 'Perda maior que o estoque de ' + (produto.nome || '') + ': ' + estoque +
          ' em estoque, perda declarada de ' + qtd + '. Confira a contagem.';
      }
      registro.percentual_sobre_estoque = String(estoque > 0 ? arred(qtd / estoque * 100) : 0);
      produto.estoque_atual = String(arred3(estoque - qtd));
      registro.baixa_aplicada = String(arred3(qtd));
      registro.estoque_apos = produto.estoque_atual;
    }
    const valorUnitario = num(produto.custo) !== null ? num(produto.custo) : (num(produto.preco) || 0);
    registro.valor_perda = String(arred(qtd * valorUnitario));
    const limite = num(produto.perda_limite_percentual);
    registro.acima_do_limite_informado = (limite !== null &&
      (num(registro.percentual_sobre_estoque) || 0) > limite) ? 'Sim' : 'Não';
    if (!txt(registro.status)) registro.status = 'Declarada';
    registro.resultado = 'Perda declarada de ' + qtd + ' ' + (produto.unidade_venda || '') +
      ' de ' + txt(registro.produto) + ' (' + txt(registro.motivo) + '): valor R$ ' +
      num(registro.valor_perda).toFixed(2) +
      (registro.percentual_sobre_estoque ? ', ' + registro.percentual_sobre_estoque + '% do estoque' : '') +
      (registro.acima_do_limite_informado === 'Sim'
        ? ' — ACIMA do limite informado de ' + limite + '%, conferir a banca' : '') +
      ', estoque agora ' + registro.estoque_apos + '.';
    return null;
  }
  if (colecao === 'promocoes_sac') {
    const e0 = produtoExiste(true); if (e0) return e0;
    const produto = porId('produtos_sac', registro.produto_id);
    if (!txt(registro.tipo)) registro.tipo = 'Dia da feira';
    const precoPromo = num(registro.preco_promocional ?? registro.preco);
    if (precoPromo === null) return 'Informe o preço promocional cadastrado — nenhum preço é inventado.';
    if (!Number.isFinite(precoPromo) || precoPromo <= 0) return 'Preço promocional inválido (maior que zero).';
    const precoBase = num(produto.preco);
    if (precoBase === null || !(precoBase > 0)) {
      return 'Produto sem preço cadastrado: cadastre o preço normal antes da promoção.';
    }
    if (precoPromo >= precoBase) {
      return 'Preço promocional (R$ ' + precoPromo.toFixed(2) + ') não é menor que o preço cadastrado (R$ ' +
        precoBase.toFixed(2) + '). Confira.';
    }
    registro.preco_promocional = String(arred(precoPromo));
    registro.preco_normal = String(arred(precoBase));
    registro.desconto_percentual = String(arred((precoBase - precoPromo) / precoBase * 100));
    if (txt(registro.dia_semana) && !DIAS_SEMANA.includes(norm(registro.dia_semana))) {
      return 'Dia da semana da promoção inválido (domingo a sábado).';
    }
    if (dataValida(registro.data_inicio) && dataValida(registro.data_fim) &&
        txt(registro.data_fim) < txt(registro.data_inicio)) {
      return 'Fim da promoção antes do início. Confira as datas.';
    }
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      !cancelado(r) && norm(r.status || 'Ativa') !== 'inativa' &&
      String(r.produto_id || '') === txt(registro.produto_id) &&
      norm(r.dia_semana) === norm(registro.dia_semana) &&
      txt(r.data_inicio) === txt(registro.data_inicio));
    if (duplicado && !cancelado(registro)) {
      return 'Já existe promoção ativa deste produto neste dia/início. Edite a existente em vez de duplicar.';
    }
    if (!txt(registro.status)) registro.status = 'Ativa';
    registro.resultado = 'Promoção ' + txt(registro.tipo) + ' de ' + txt(registro.produto) +
      ': de R$ ' + precoBase.toFixed(2) + ' por R$ ' + precoPromo.toFixed(2) + '/' +
      (produto.unidade_venda || '') + ' (−' + registro.desconto_percentual + '%)' +
      (txt(registro.dia_semana) ? ', só na ' + txt(registro.dia_semana) : '') +
      (dataValida(registro.data_inicio) ? ', de ' + txt(registro.data_inicio) +
        (dataValida(registro.data_fim) ? ' a ' + txt(registro.data_fim) : '') : '') + '.';
    return null;
  }
  if (colecao === 'entregadores_sac') {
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
  if (colecao === 'taxas_delivery_sac') {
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
  if (colecao === 'pedidos_sac') {
    if (!dataValida(registro.data)) return 'Informe a data do pedido (AAAA-MM-DD).';
    let e = clienteExiste(false); if (e) return e;
    const canal = norm(registro.canal || 'retirada');
    if (!['balcao', 'delivery', 'retirada'].includes(canal)) {
      return 'Canal do pedido inválido: balcão, delivery ou retirada.';
    }
    registro.canal = canal === 'balcao' ? 'Balcão' : (canal === 'delivery' ? 'Delivery' : 'Retirada');
    e = produtoExiste(true); if (e) return e;
    const produto = porId('produtos_sac', registro.produto_id);
    const qtd = num(registro.quantidade);
    if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) {
      return 'Informe a quantidade/peso do pedido (maior que zero, na unidade do produto).';
    }
    registro.quantidade = String(arred3(qtd));
    const precoInfo = precoComPromocao(produto, txt(registro.data));
    if (precoInfo.erro) return precoInfo.erro;
    registro.preco_unitario = String(arred(precoInfo.preco));
    const subtotal = arred(qtd * precoInfo.preco);
    registro.subtotal = String(subtotal);
    let taxaValor = 0;
    if (canal === 'delivery') {
      if (!txt(registro.taxa_id)) {
        return 'Pedido delivery exige a taxa cadastrada do bairro (ID em Taxas de delivery) — nenhuma taxa é inventada.';
      }
      const taxa = porId('taxas_delivery_sac', registro.taxa_id);
      if (!taxa) return 'Taxa de delivery não encontrada. Confira o ID em Taxas de delivery.';
      if (num(taxa.taxa) === null) return 'Taxa do bairro sem valor cadastrado. Cadastre antes de pedir.';
      registro.bairro = taxa.bairro || '';
      taxaValor = num(taxa.taxa);
      if (num(taxa.pedido_minimo) && subtotal < num(taxa.pedido_minimo)) {
        return 'Delivery p/ ' + (taxa.bairro || '') + ' exige pedido mínimo de R$ ' +
          num(taxa.pedido_minimo).toFixed(2) + ' (subtotal R$ ' + subtotal.toFixed(2) + ').';
      }
      if (txt(registro.entregador_id)) {
        const entregador = porId('entregadores_sac', registro.entregador_id);
        if (!entregador) return 'Entregador não encontrado. Confira o ID em Entregadores.';
        registro.entregador = entregador.nome || '';
      }
      if (!txt(registro.endereco) && !txt(registro.cliente_id)) {
        return 'Informe o endereço de entrega ou o cliente do delivery.';
      }
    } else {
      registro.taxa_id = '';
    }
    registro.taxa_delivery_valor = String(arred(taxaValor));
    const desconto = num(registro.desconto) || 0;
    if (!Number.isFinite(desconto) || desconto < 0 || desconto > subtotal) return 'Desconto do pedido inválido.';
    registro.valor_total = String(arred(subtotal - desconto + taxaValor));
    const etapas = ['recebido', 'separando', 'pronto', 'saiuparaentrega', 'entregue'];
    const canc = cancelado(registro);
    if (!txt(registro.status)) registro.status = 'Recebido';
    if (!canc) {
      const idxEtapa = etapas.indexOf(norm(registro.status));
      if (idxEtapa < 0) {
        return 'Etapa do pedido inválida: Recebido, Separando, Pronto, Saiu para entrega, Entregue ou Cancelado.';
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
    const aplicadoAntes = existente && (num(existente.baixa_aplicada) || 0) > 0;
    if (existente && aplicadoAntes && !canc) {
      if (String(existente.produto_id || '') !== txt(registro.produto_id) ||
          (num(existente.quantidade) || 0) !== qtd ||
          String(existente.promocao_id || '') !== txt(registro.promocao_id)) {
        return 'Pedido já baixou estoque: produto, quantidade/peso e promoção não mudam em edição (só a etapa). Cancele (estorna) e lance outro pedido.';
      }
      registro.baixa_aplicada = existente.baixa_aplicada;
      registro.estoque_apos = produto.estoque_atual;
    } else if (canc) {
      if (existente && aplicadoAntes) {
        produto.estoque_atual = String(arred3((num(produto.estoque_atual) || 0) +
          (num(existente.baixa_aplicada) || 0)));
      }
      registro.baixa_aplicada = '0';
      registro.status = 'Cancelado';
      registro.estoque_apos = produto.estoque_atual;
    } else {
      if (dataValida(produto.validade) && txt(produto.validade) < txt(registro.data)) {
        return 'Produto ' + (produto.nome || '') + ' vencido em ' + produto.validade +
          ' — pedido recusado. Retire da banca antes.';
      }
      if ((num(produto.estoque_atual) || 0) < qtd) {
        return 'Estoque insuficiente de ' + (produto.nome || '') + ': ' +
          (num(produto.estoque_atual) || 0) + ' ' + (produto.unidade_venda || '') +
          ' p/ baixar ' + qtd + '.';
      }
      produto.estoque_atual = String(arred3((num(produto.estoque_atual) || 0) - qtd));
      registro.baixa_aplicada = String(arred3(qtd));
      registro.estoque_apos = produto.estoque_atual;
    }
    registro.resultado = 'Pedido ' + registro.canal + ' ' + qtd + ' ' +
      (produto.unidade_venda || '') + ' × ' + txt(registro.produto) + ' a R$ ' +
      precoInfo.preco.toFixed(2) + (precoInfo.promocao ? ' (promoção cadastrada)' : '') +
      ': subtotal R$ ' + subtotal.toFixed(2) +
      (taxaValor ? ' + taxa delivery ' + txt(registro.bairro) + ' R$ ' + taxaValor.toFixed(2) : '') +
      ', total R$ ' + num(registro.valor_total).toFixed(2) + ' (' + txt(registro.status) + ')' +
      (txt(registro.venda_pdv_id) ? ', vinculado ao PDV ' + txt(registro.venda_pdv_id) + ' sem duplicar caixa'
        : ', finalize no PDV/caixa existente e informe o nº') + '.';
    return null;
  }
  if (colecao === 'encomendas_sac') {
    let e = clienteExiste(true); if (e) return e;
    if (!dataValida(registro.data_entrega)) return 'Informe a data de entrega da encomenda (AAAA-MM-DD).';
    if (!dataValida(registro.data_pedido)) registro.data_pedido = txt(registro.data) || txt(registro.data_entrega);
    if (txt(registro.data_entrega) < txt(registro.data_pedido)) {
      return 'Data de entrega da encomenda antes do pedido. Confira.';
    }
    if (txt(registro.hora) && horaMin(registro.hora) === null) return 'Hora da encomenda inválida (HH:MM).';
    if (!txt(registro.tipo)) registro.tipo = 'Restaurante';
    const qtd = num(registro.quantidade) || 1;
    if (!Number.isFinite(qtd) || qtd <= 0) return 'Quantidade/peso da encomenda inválido.';
    registro.quantidade = String(arred3(qtd));
    let valor = num(registro.valor_total ?? registro.valor);
    if (txt(registro.produto_id)) {
      e = produtoExiste(true); if (e) return e;
      const produto = porId('produtos_sac', registro.produto_id);
      const precoInfo = precoComPromocao(produto, txt(registro.data_entrega));
      if (precoInfo.erro) return precoInfo.erro;
      registro.preco_unitario = String(arred(precoInfo.preco));
      if (valor === null) valor = arred(qtd * precoInfo.preco);
    }
    if (valor === null) {
      return 'Informe o valor total da encomenda, ou vincule produto com preço cadastrado — nenhum preço é inventado.';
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
      ': ' + qtd + ' × ' + (txt(registro.produto) || txt(registro.descricao) || 'hortifruti') +
      ', total R$ ' + valor.toFixed(2) + ', sinal R$ ' + sinal.toFixed(2) +
      ', saldo R$ ' + registro.saldo_aberto + ' (' + txt(registro.status) + ').';
    return null;
  }
  if (colecao === 'assinaturas_sac') {
    const e = clienteExiste(true); if (e) return e;
    if (!txt(registro.plano)) registro.plano = 'Cesta semanal';
    const valor = num(registro.valor_mensal ?? registro.valor_total ?? registro.valor);
    if (valor === null) return 'Informe o valor da cesta/assinatura — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor <= 0) return 'Valor da cesta/assinatura inválido.';
    registro.valor_mensal = String(arred(valor));
    registro.valor_total = registro.valor_mensal;
    const periodicidade = inteiro(registro.periodicidade_dias) || 7;
    if (!Number.isFinite(periodicidade) || periodicidade <= 0 || periodicidade > 365) {
      return 'Periodicidade da cesta em dias inválida (1 a 365; semanal = 7).';
    }
    registro.periodicidade_dias = String(periodicidade);
    if (!dataValida(registro.inicio) && !dataValida(registro.data)) {
      return 'Informe o início da cesta/assinatura (AAAA-MM-DD).';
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
      return 'Cliente já tem esta cesta/assinatura ativa. Edite a existente em vez de duplicar.';
    }
    if (!txt(registro.status)) registro.status = 'Ativa';
    registro.resultado = 'Cesta/assinatura ' + txt(registro.plano) + ' de ' + txt(registro.cliente) +
      ': R$ ' + valor.toFixed(2) + ' a cada ' + periodicidade + ' dia(s), próxima entrega ' +
      txt(registro.proxima_entrega) + ', vencimento ' + txt(registro.vencimento) +
      (txt(registro.itens) ? ' (' + txt(registro.itens) + ')' : '') + '.';
    return null;
  }
  if (colecao === 'fidelidade_sac') {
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
  if (colecao === 'vendas_sac') {
    if (!dataValida(registro.data)) return 'Informe a data da venda (AAAA-MM-DD).';
    let e = clienteExiste(false); if (e) return e;
    e = pdvConfere(); if (e) return e;
    const canc = cancelado(registro);
    let produto = null, qtd = 0;
    if (txt(registro.produto_id)) {
      e = produtoExiste(true); if (e) return e;
      produto = porId('produtos_sac', registro.produto_id);
      qtd = num(registro.quantidade);
      if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) {
        return 'Informe a quantidade/peso vendido (maior que zero, na unidade do produto).';
      }
      registro.quantidade = String(arred3(qtd));
      if (!txt(registro.descricao)) registro.descricao = produto.nome || '';
      const precoInfo = precoComPromocao(produto, txt(registro.data));
      if (precoInfo.erro) return precoInfo.erro;
      registro.preco_unitario = String(arred(precoInfo.preco));
      const desconto = num(registro.desconto) || 0;
      if (!Number.isFinite(desconto) || desconto < 0 || desconto > qtd * precoInfo.preco) {
        return 'Desconto da venda inválido.';
      }
      registro.valor_total = String(arred(qtd * precoInfo.preco - desconto));
    } else {
      if (!txt(registro.descricao)) return 'Informe o produto ou a descrição da venda.';
      const valor = num(registro.valor_total);
      if (valor === null) return 'Informe o valor da venda — nenhum preço é inventado.';
      if (!Number.isFinite(valor) || valor < 0) return 'Valor da venda inválido.';
      registro.valor_total = String(arred(valor));
    }
    const aplicadoAntes = existente && (num(existente.baixa_aplicada) || 0) > 0;
    if (existente && aplicadoAntes && !canc) {
      if (String(existente.produto_id || '') !== txt(registro.produto_id) ||
          (num(existente.quantidade) || 0) !== qtd ||
          String(existente.promocao_id || '') !== txt(registro.promocao_id)) {
        return 'Venda já baixou o estoque: produto, quantidade/peso e promoção não mudam em edição. Cancele (estorna) e lance outra venda.';
      }
      registro.baixa_aplicada = existente.baixa_aplicada;
      if (produto) registro.estoque_apos = produto.estoque_atual;
    } else if (canc) {
      if (existente && aplicadoAntes && produto) {
        produto.estoque_atual = String(arred3((num(produto.estoque_atual) || 0) +
          (num(existente.baixa_aplicada) || 0)));
      }
      registro.baixa_aplicada = '0';
      registro.status = 'Cancelada';
      if (produto) registro.estoque_apos = produto.estoque_atual;
    } else {
      if (produto && qtd > 0) {
        if (dataValida(produto.validade) && txt(produto.validade) < txt(registro.data)) {
          return 'Produto ' + (produto.nome || '') + ' vencido em ' + produto.validade + ' — venda recusada.';
        }
        if ((num(produto.estoque_atual) || 0) < qtd) {
          return 'Estoque insuficiente de ' + (produto.nome || '') + ': ' +
            (num(produto.estoque_atual) || 0) + ' ' + (produto.unidade_venda || '') +
            ' p/ baixar ' + qtd + '.';
        }
        produto.estoque_atual = String(arred3((num(produto.estoque_atual) || 0) - qtd));
        registro.estoque_apos = produto.estoque_atual;
      }
      registro.baixa_aplicada = String(arred3(qtd));
    }
    e = comissao(); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Paga';
    registro.resultado = 'Venda de R$ ' + num(registro.valor_total).toFixed(2) +
      (produto ? ' (' + qtd + ' ' + (produto.unidade_venda || '') + ' × ' +
        (produto.nome || '') + ' a R$ ' + num(registro.preco_unitario).toFixed(2) + ')'
        : (txt(registro.descricao) ? ' (' + txt(registro.descricao) + ')' : '')) +
      (txt(registro.venda_pdv_id)
        ? ' vinculada à venda do PDV ' + txt(registro.venda_pdv_id) + ' (caixa é o existente, sem duplicar)'
        : ' sem vínculo com o PDV — finalize no PDV/caixa existente e informe o nº') +
      (canc ? ' (cancelada, estoque estornado)' : '') + '.';
    return null;
  }
  if (colecao === 'comissoes_sac') {
    if (!txt(registro.responsavel)) return 'Informe o responsável da comissão (atendente/repositor/entregador).';
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão entre 0 e 100% (só a informada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const comp = txt(registro.periodo);
      const pedidos = (dados.pedidos_sac || []).filter(r =>
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp && norm(r.status) === 'entregue');
      const vendas = (dados.vendas_sac || []).filter(r =>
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
  if (colecao === 'leads_sac') {
    if (!txt(registro.nome)) return 'Informe o nome de quem solicitou contato do sacolão.';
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

function avisosSacolao(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  for (const p of dados.produtos_sac || []) {
    const estoque = num(p.estoque_atual) || 0;
    const minimo = num(p.estoque_minimo);
    if (minimo !== null && estoque <= minimo) {
      avisos.push({ colecao: 'produtos_sac', id: p.id, campo: 'estoque_atual',
        rotulo: 'Estoque baixo — produto', data: hoje, situacao: 'vencendo',
        mensagem: 'Produto ' + (p.nome || '') + ' com estoque ' + estoque + ' ' +
          (p.unidade_venda || '') + ' (mínimo ' + minimo + ') — comprar no CEASA antes de acabar.' });
    }
    if (dataValida(p.validade)) {
      const dias = diasEntre(hoje, txt(p.validade));
      if (dias <= 7) avisos.push({ colecao: 'produtos_sac', id: p.id, campo: 'validade',
        rotulo: dias < 0 ? 'Vencido — produto' : 'Validade vencendo — produto',
        data: p.validade, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Produto ' + (p.nome || '') + (p.lote ? ' lote ' + p.lote : '') +
          ' com validade em ' + p.validade + ' (' + dias + ' dia(s)) — girar a banca ou declarar a perda.' });
    }
    // Perda alta: perdas declaradas dos ultimos 30 dias sobre
    // (estoque atual + perdas) acima do limite informado no produto.
    const limite = num(p.perda_limite_percentual);
    if (limite !== null) {
      const perdas30 = (dados.perdas_sac || []).filter(r =>
        String(r.produto_id || '') === String(p.id) && !cancelado(r) &&
        dataValida(r.data) && diasEntre(txt(r.data), hoje) >= 0 &&
        diasEntre(txt(r.data), hoje) <= 30);
      const qtdPerda = perdas30.reduce((s, r) => s + (num(r.quantidade) || 0), 0);
      const base = estoque + qtdPerda;
      if (qtdPerda > 0 && base > 0 && qtdPerda / base * 100 > limite) {
        avisos.push({ colecao: 'perdas_sac', id: p.id, campo: 'quantidade',
          rotulo: 'Perda alta — produto', data: hoje, situacao: 'vencido',
          mensagem: 'Perda de ' + (p.nome || '') + ' em 30 dias: ' + arred3(qtdPerda) + ' ' +
            (p.unidade_venda || '') + ' (' + arred(qtdPerda / base * 100) +
            '% do estoque+perdas), acima do limite informado de ' + limite + '% — conferir banca/validade.' });
      }
    }
  }
  for (const pr of dados.promocoes_sac || []) {
    if (cancelado(pr) || norm(pr.status || 'Ativa') === 'inativa') continue;
    const hojeDia = txt(pr.dia_semana) && norm(pr.dia_semana) === norm(diaSemanaDe(hoje));
    const noPeriodo = (!dataValida(pr.data_inicio) || txt(pr.data_inicio) <= hoje) &&
      (!dataValida(pr.data_fim) || txt(pr.data_fim) >= hoje);
    if (hojeDia && noPeriodo) {
      avisos.push({ colecao: 'promocoes_sac', id: pr.id, campo: 'dia_semana',
        rotulo: 'Promoção do dia/feira hoje', data: hoje, situacao: 'hoje',
        mensagem: 'Hoje é dia da promoção de ' + (pr.produto || '') + ': R$ ' +
          (pr.preco_promocional || '') + ' (de R$ ' + (pr.preco_normal || '') + ').' });
    } else if (dataValida(pr.data_fim)) {
      const dias = diasEntre(hoje, txt(pr.data_fim));
      if (dias >= 0 && dias <= 3) avisos.push({ colecao: 'promocoes_sac', id: pr.id,
        campo: 'data_fim', rotulo: 'Promoção terminando', data: pr.data_fim,
        situacao: 'vencendo',
        mensagem: 'Promoção de ' + (pr.produto || '') + ' termina em ' + pr.data_fim +
          ' (' + dias + ' dia(s)).' });
    }
  }
  for (const p of dados.pedidos_sac || []) {
    if (cancelado(p) || norm(p.status) === 'entregue' || !dataValida(p.data)) continue;
    const dias = diasEntre(hoje, txt(p.data));
    if (dias === 0) {
      avisos.push({ colecao: 'pedidos_sac', id: p.id, campo: 'data',
        rotulo: 'Pedido de hoje em aberto', data: p.data, situacao: 'hoje',
        mensagem: 'Pedido ' + (p.canal || '') + ' ' + (p.quantidade || '') + ' × ' +
          (p.produto || '') + ' em "' + (p.status || '') + '" — total R$ ' + (p.valor_total || '0') + '.' });
    } else if (dias < 0) {
      avisos.push({ colecao: 'pedidos_sac', id: p.id, campo: 'data',
        rotulo: 'Pedido atrasado em aberto', data: p.data, situacao: 'vencido',
        mensagem: 'Pedido de ' + p.data + ' (' + (p.produto || '') + ') segue "' +
          (p.status || '') + '" — concluir ou cancelar.' });
    }
  }
  for (const e of dados.encomendas_sac || []) {
    if (cancelado(e) || norm(e.status) === 'entregue' || !dataValida(e.data_entrega)) continue;
    const dias = diasEntre(hoje, txt(e.data_entrega));
    if (dias <= 3) {
      avisos.push({ colecao: 'encomendas_sac', id: e.id, campo: 'data_entrega',
        rotulo: dias < 0 ? 'Encomenda atrasada' : 'Encomenda chegando',
        data: e.data_entrega, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Encomenda de ' + (e.cliente || '') + ' p/ ' + e.data_entrega +
          ' (' + dias + ' dia(s)), saldo R$ ' + (e.saldo_aberto || '0') + '.' });
    }
  }
  for (const a of dados.assinaturas_sac || []) {
    if (cancelado(a) || norm(a.status || 'Ativa') === 'inativa') continue;
    if (dataValida(a.proxima_entrega)) {
      const dias = diasEntre(hoje, txt(a.proxima_entrega));
      if (dias <= 3) avisos.push({ colecao: 'assinaturas_sac', id: a.id, campo: 'proxima_entrega',
        rotulo: dias < 0 ? 'Cesta atrasada' : 'Cesta chegando', data: a.proxima_entrega,
        situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Cesta ' + (a.plano || '') + ' de ' + (a.cliente || '') +
          ' com próxima entrega em ' + a.proxima_entrega + ' (' + dias + ' dia(s)).' });
    }
  }
  for (const f of dados.fidelidade_sac || []) {
    if (!dataValida(f.vencimento)) continue;
    const dias = diasEntre(hoje, txt(f.vencimento));
    if (dias <= 30 && (num(f.saldo_pontos) || 0) > 0) {
      avisos.push({ colecao: 'fidelidade_sac', id: f.id, campo: 'vencimento',
        rotulo: dias < 0 ? 'Fidelidade vencida' : 'Fidelidade vencendo', data: f.vencimento,
        situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Fidelidade de ' + (f.cliente || '') + ' com saldo ' + (f.saldo_pontos || 0) +
          ' ponto(s) vencendo em ' + f.vencimento + '.' });
    }
  }
  for (const l of dados.leads_sac || []) {
    if (norm(l.status) === 'novo') avisos.push({ colecao: 'leads_sac', id: l.id, campo: 'status',
      rotulo: 'Solicitação do site', data: hoje, situacao: 'hoje',
      mensagem: 'Lead do site aguardando retorno: ' + (l.nome || '') +
        (l.interesse ? ' (' + l.interesse + ')' : '') + '.' });
  }
  return avisos;
}

function resumoSacolao(dados, hojeISO) {
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  const mes = hoje.slice(0, 7);
  const vivos = lista => (lista || []).filter(r => !cancelado(r));
  const pedidos = vivos(dados.pedidos_sac);
  const entregues = pedidos.filter(r => norm(r.status) === 'entregue');
  const vendas = vivos(dados.vendas_sac);
  const perdasMes = vivos(dados.perdas_sac).filter(r => txt(r.data).slice(0, 7) === mes);
  const somaMes = lista => arred(lista.filter(r => txt(r.data).slice(0, 7) === mes)
    .reduce((t, r) => t + (num(r.valor_total) || 0), 0));
  return {
    data: hoje,
    clientes_total: (dados.clientes_sac || []).length,
    produtos_total: (dados.produtos_sac || []).length,
    bancas_total: (dados.bancas_sac || []).length,
    pedidos_hoje_qtd: pedidos.filter(r => txt(r.data) === hoje).length,
    pedidos_abertos: pedidos.filter(r => norm(r.status) !== 'entregue').length,
    delivery_hoje_qtd: pedidos.filter(r => txt(r.data) === hoje && norm(r.canal) === 'delivery').length,
    encomendas_proximas_7d: vivos(dados.encomendas_sac).filter(r =>
      dataValida(r.data_entrega) && diasEntre(hoje, txt(r.data_entrega)) >= 0 &&
      diasEntre(hoje, txt(r.data_entrega)) <= 7 && norm(r.status) !== 'entregue').length,
    assinaturas_ativas: vivos(dados.assinaturas_sac)
      .filter(a => norm(a.status || 'Ativa') !== 'inativa').length,
    promocoes_ativas: vivos(dados.promocoes_sac)
      .filter(a => norm(a.status || 'Ativa') !== 'inativa').length,
    perdas_mes_qtd: perdasMes.length,
    perdas_mes_valor: arred(perdasMes.reduce((t, r) => t + (num(r.valor_perda) || 0), 0)),
    receita_mes: arred(somaMes(entregues) + somaMes(vendas)),
    leads_novos: (dados.leads_sac || []).filter(l => norm(l.status) === 'novo').length,
    fonte: 'registros reais do sacolao; receita do mes = pedidos entregues + vendas avulsas do mes (sem duplicar PDV; cesta/encomenda sao conta a receber)'
  };
}
function paginarSacolao(lista, query) {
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

function registrarSacolao(app, contexto) {
  function empresaDoSacolao(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Sacolão/hortifruti. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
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
    const saida = filtrarDadosSacolao(req, dados);
    res.json({ sucesso: true, segmento: SEGMENTO, dados: saida,
      avisos: avisosSacolao(saida), resumo: resumoSacolao(saida) });
  }

  app.get('/api/v2/sacolao', (req, res) => {
    try {
      const empresaId = empresaDoSacolao(req, res);
      if (!empresaId) return;
      if (!podeColecaoSacolao(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para o Sacolão.' });
      }
      const dados = lerDados(empresaId);
      const q = req.query || {};
      if (txt(q.resumo) === '1') {
        const saida = filtrarDadosSacolao(req, dados);
        return res.json({ sucesso: true, segmento: SEGMENTO, resumo: resumoSacolao(saida),
          avisos: avisosSacolao(saida) });
      }
      if (txt(q.colecao) && COLECOES.includes(txt(q.colecao))) {
        const saida = filtrarDadosSacolao(req, dados);
        const pagina = paginarSacolao(saida[txt(q.colecao)] || [], q);
        return res.json({ sucesso: true, segmento: SEGMENTO, colecao: txt(q.colecao),
          itens: pagina.itens, paginacao: pagina.paginacao, resumo: resumoSacolao(saida) });
      }
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar o Sacolão agora.' }); }
  });

  app.post('/api/v2/sacolao/salvar', (req, res) => {
    try {
      const empresaId = empresaDoSacolao(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoSacolao(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função do Sacolão.' });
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
      const erro = validarRegistroSacolao(colecao, base, dados, { vendasExistentes: vendasDoPdv(empresaId) });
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

  app.post('/api/v2/sacolao/excluir', (req, res) => {
    try {
      const empresaId = empresaDoSacolao(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoSacolao(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função do Sacolão.' });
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

  // Solicitacao pelo site (cesta semanal, delivery, encomenda de
  // restaurante): lead so com LGPD, vai ao CRM.
  app.post('/api/v2/sacolao/solicitacao-site', (req, res) => {
    try {
      const empresaId = empresaDoSacolao(req, res);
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
        origem: 'site-sacolao',
        status: 'Novo'
      };
      const dados = lerDados(empresaId);
      const erro = validarRegistroSacolao('leads_sac', registro, dados, {});
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const duplicado = dados.leads_sac.some(l => norm(l.status) === 'novo' &&
        ((registro.telefone && txt(l.telefone) === registro.telefone) ||
          (registro.email && txt(l.email).toLowerCase() === registro.email.toLowerCase())) &&
        norm(l.interesse) === norm(registro.interesse));
      if (!duplicado) {
        registro.criado_em = contexto.agora();
        integrarSalvar(contexto, empresaId, SEGMENTO, 'leads_sac', registro, dados);
        dados.leads_sac.push(registro);
        contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      }
      res.json({ sucesso: true, lead_registrado: true, ja_registrado: duplicado,
        mensagem: 'Solicitação registrada. A equipe confirma preço e disponibilidade pelo contato informado — nada está confirmado ainda.' });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível registrar a solicitação agora.' }); }
  });
}

module.exports = {
  registrarSacolao, COLECOES, validarRegistroSacolao,
  filtrarDadosSacolao, podeColecaoSacolao, avisosSacolao, resumoSacolao
};
