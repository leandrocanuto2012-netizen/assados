'use strict';

// Fast Food com drive-thru (Leandro, 2026-12-26, apos Estacionamento):
// cardapio itens/combos/adicionais com preco so cadastrado, pedidos
// balcao/drive-thru/delivery/retirada nas etapas recebido -> preparo ->
// pronto -> entregue, fila drive-thru com janelas pedido/pagamento/
// retirada, KDS/cozinha com tempos, clientes, cupons/promocoes, estoque
// de insumos com baixa por ficha tecnica sem negativo, delivery com
// entregadores e taxas cadastradas, fidelidade, venda vinculada ao
// caixa/PDV existente (sem duplicar), comissao e avisos de pedido
// atrasado/estoque baixo/cupom vencendo. Site: cardapio e area do
// cliente so com os dados dele; pedido/solicitacao como lead so com
// consentimento LGPD — preco e disponibilidade nunca sao inventados
// nem confirmados pelo site. Funcao nova: nasce no server-supabase2.
// Dados reais, nada forcado.

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'fast_food';
const COLECOES = [
  'cardapio_ff', 'pedidos_ff', 'clientes_ff', 'cupons_ff', 'insumos_ff',
  'ficha_ff', 'entregadores_ff', 'entregas_ff', 'fidelidade_ff',
  'vendas_ff', 'comissoes_ff', 'leads_ff'
];

const ESCRITA = {
  'gerente-fast-food': null,
  'atendente-drive-thru': ['cardapio_ff', 'pedidos_ff', 'clientes_ff', 'cupons_ff',
    'entregas_ff', 'fidelidade_ff', 'vendas_ff', 'leads_ff'],
  atendente: ['pedidos_ff', 'clientes_ff', 'leads_ff'],
  'operador-cozinha': ['pedidos_ff', 'insumos_ff', 'ficha_ff'],
  'caixa-fast-food': ['pedidos_ff', 'clientes_ff', 'cupons_ff', 'fidelidade_ff', 'vendas_ff'],
  caixa: ['vendas_ff', 'pedidos_ff'],
  'entregador-fast-food': ['pedidos_ff'],
  financeiro: ['cardapio_ff', 'cupons_ff', 'insumos_ff', 'entregas_ff', 'vendas_ff', 'comissoes_ff'],
  'cliente-fast-food': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-fast-food', 'atendente-drive-thru', 'atendente',
  'operador-cozinha', 'caixa-fast-food', 'caixa', 'entregador-fast-food', 'financeiro',
  'vendedor', 'supervisor'];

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
function dataHoraMs(s) {
  const v = txt(s).replace(' ', 'T');
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(v)) return NaN;
  const ms = Date.parse(v.length === 10 ? v + 'T00:00:00Z' : v + (v.length === 16 ? ':00Z' : 'Z'));
  return Number.isFinite(ms) ? ms : NaN;
}
function diasEntre(deISO, ateISO) {
  return Math.round((Date.parse(ateISO + 'T00:00:00Z') - Date.parse(deISO + 'T00:00:00Z')) / 86400000);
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
function canalNorm(v) {
  const mapa = { balcao: 'Balcão', drivethru: 'Drive-thru', drive: 'Drive-thru',
    delivery: 'Delivery', entrega: 'Delivery', retirada: 'Retirada', retirar: 'Retirada' };
  return mapa[norm(v)] || '';
}
function etapaNorm(v) {
  const mapa = { recebido: 'Recebido', preparo: 'Preparo', empreparo: 'Preparo',
    pronto: 'Pronto', entregue: 'Entregue', cancelado: 'Cancelado', cancelada: 'Cancelado' };
  return mapa[norm(v)] || '';
}
function etapaAtiva(etapa) {
  return ['Recebido', 'Preparo', 'Pronto'].includes(etapaNorm(etapa));
}

function podeColecaoFastFood(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'cliente-fast-food';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Cliente (login pela matricula_acesso) so ve os dados dele; cardapio,
// cupons ativos e zonas de entrega sao catalogo com preco cadastrado;
// insumos, ficha tecnica, entregadores, comissoes e leads nao vao
// para a area do cliente.
function filtrarDadosFastFood(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'cliente-fast-food') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const clientes = (dados.clientes_ff || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(clientes.map(r => String(r.id)));
  const meu = r => ids.has(String(r.cliente_id || '')) ||
    (mat && txt(r.cliente_matricula).toLowerCase() === mat);
  for (const c of COLECOES) {
    if (c === 'clientes_ff') saida[c] = clientes.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (c === 'cardapio_ff' || c === 'entregas_ff') {
      saida[c] = (dados[c] || []).map(r => { const x = { ...r }; delete x.custo; return x; });
    } else if (c === 'cupons_ff') {
      saida[c] = (dados[c] || []).filter(r => norm(r.status || 'Ativo') === 'ativo')
        .map(r => { const x = { ...r }; delete x.usados; delete x.uso_maximo; return x; });
    } else if (['pedidos_ff', 'fidelidade_ff', 'vendas_ff'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => {
        const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x;
      });
    } else saida[c] = [];
  }
  return saida;
}

// extras: { vendasExistentes: [ids/numeros das vendas do PDV] }
function validarRegistroFastFood(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado neste fast food. Edite o registro existente em vez de duplicar.' : null;
  };
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const clienteExiste = (obrigatorio) => {
    if (!txt(registro.cliente_id)) return obrigatorio ? 'Informe o ID do cliente (cadastre em Clientes).' : null;
    const c = porId('clientes_ff', registro.cliente_id);
    if (!c) return 'Cliente não encontrado neste fast food. Confira o ID em Clientes.';
    if (!txt(registro.cliente)) registro.cliente = c.nome || '';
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
  for (const campo of ['data', 'vencimento', 'validade_inicio', 'validade_fim']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };

  if (colecao === 'cardapio_ff') {
    if (!txt(registro.nome)) return 'Informe o nome do item/combo/adicional (ex.: X-Burger, Combo 1, Bacon extra).';
    const e = dup('nome', 'Item do cardápio'); if (e) return e;
    if (!txt(registro.tipo)) registro.tipo = 'Item';
    const preco = num(registro.preco);
    if (preco === null) return 'Informe o preço cadastrado do item — nenhum preço é inventado.';
    if (!Number.isFinite(preco) || preco < 0) return 'Preço do item inválido (não pode ser negativo).';
    const tempo = inteiro(registro.tempo_preparo_min);
    if (tempo !== null && (!Number.isFinite(tempo) || tempo < 0)) return 'Tempo de preparo (min) inválido.';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = txt(registro.tipo) + ' ' + txt(registro.nome) + ' por R$ ' + preco.toFixed(2) +
      ' (preço cadastrado)' + (txt(registro.categoria) ? ', ' + txt(registro.categoria) : '') +
      (tempo !== null ? ', preparo de ' + tempo + ' min' : '') + '.';
    return null;
  }
  if (colecao === 'clientes_ff') {
    if (!txt(registro.nome)) return 'Informe o nome do cliente.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do cliente precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do cliente') || dup('matricula_acesso', 'Matrícula de acesso do cliente');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Cliente ' + txt(registro.nome) + ' cadastrado no fast food.';
    return null;
  }
  if (colecao === 'cupons_ff') {
    if (!txt(registro.codigo)) return 'Informe o código do cupom (ex.: COMBO10).';
    const e = dup('codigo', 'Cupom'); if (e) return e;
    const pct = num(registro.desconto_percentual);
    const valor = num(registro.desconto_valor);
    if (pct === null && valor === null) {
      return 'Informe o desconto cadastrado do cupom: percentual ou valor — nenhum desconto é inventado.';
    }
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Desconto do cupom entre 0 e 100%.';
    if (valor !== null && (!Number.isFinite(valor) || valor < 0)) return 'Desconto do cupom (R$) inválido.';
    const erroMin = naoNegativo('pedido_minimo', 'Pedido mínimo do cupom'); if (erroMin) return erroMin;
    if (dataValida(registro.validade_inicio) && dataValida(registro.validade_fim) &&
        txt(registro.validade_fim) < txt(registro.validade_inicio)) {
      return 'Fim da validade do cupom precisa ser depois do início.';
    }
    const usoMaximo = inteiro(registro.uso_maximo);
    if (usoMaximo !== null && (!Number.isFinite(usoMaximo) || usoMaximo <= 0)) return 'Uso máximo do cupom precisa ser maior que zero.';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Cupom ' + txt(registro.codigo).toUpperCase() + ': ' +
      (pct !== null ? pct + '% de desconto' : 'R$ ' + valor.toFixed(2) + ' de desconto') +
      (num(registro.pedido_minimo) ? ' em pedidos a partir de R$ ' + num(registro.pedido_minimo).toFixed(2) : '') +
      (dataValida(registro.validade_fim) ? ', válido até ' + txt(registro.validade_fim) : '') + ' cadastrado.';
    return null;
  }
  if (colecao === 'insumos_ff') {
    if (!txt(registro.nome)) return 'Informe o nome do insumo (ex.: Pão brioche, Blend 180g, Queijo cheddar).';
    const e = dup('nome', 'Insumo'); if (e) return e;
    const estoque = num(registro.estoque);
    if (estoque !== null && (!Number.isFinite(estoque) || estoque < 0)) return 'Estoque do insumo não pode ser negativo.';
    const minimo = num(registro.estoque_minimo);
    if (minimo !== null && (!Number.isFinite(minimo) || minimo < 0)) return 'Estoque mínimo inválido.';
    if (!txt(registro.unidade)) registro.unidade = 'un';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Insumo ' + txt(registro.nome) + ': estoque de ' +
      (estoque === null ? 'não informado' : estoque + ' ' + txt(registro.unidade)) +
      (minimo !== null ? ' (mínimo ' + minimo + ')' : '') + '.';
    return null;
  }
  if (colecao === 'ficha_ff') {
    if (!txt(registro.item_id)) return 'Informe o ID do item/combo da ficha técnica.';
    const item = porId('cardapio_ff', registro.item_id);
    if (!item) return 'Item não encontrado no cardápio. Confira o ID em Cardápio/combos/adicionais.';
    if (!txt(registro.item)) registro.item = item.nome || '';
    if (!txt(registro.insumo_id)) return 'Informe o ID do insumo da ficha técnica.';
    const insumo = porId('insumos_ff', registro.insumo_id);
    if (!insumo) return 'Insumo não encontrado. Confira o ID em Estoque de insumos.';
    if (!txt(registro.insumo)) registro.insumo = insumo.nome || '';
    const qtd = num(registro.quantidade_por_item);
    if (qtd === null) return 'Informe quanto do insumo cada item consome (ficha técnica).';
    if (!Number.isFinite(qtd) || qtd <= 0) return 'Quantidade por item precisa ser maior que zero.';
    const duplicada = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      String(r.item_id || '') === txt(registro.item_id) && String(r.insumo_id || '') === txt(registro.insumo_id));
    if (duplicada) return 'Ficha técnica já cadastrada para este item + insumo. Edite a existente em vez de duplicar.';
    registro.resultado = 'Ficha técnica: cada ' + (txt(registro.item) || 'item') + ' consome ' + qtd +
      ' ' + (insumo.unidade || 'un') + ' de ' + (txt(registro.insumo) || 'insumo') + '.';
    return null;
  }
  if (colecao === 'entregadores_ff') {
    if (!txt(registro.nome)) return 'Informe o nome do entregador.';
    const e = dup('placa', 'Placa do entregador'); if (e) return e;
    if (!txt(registro.veiculo)) registro.veiculo = 'Moto';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Entregador ' + txt(registro.nome) + ' (' + txt(registro.veiculo) +
      (txt(registro.placa) ? ', placa ' + txt(registro.placa).toUpperCase() : '') + ') cadastrado.';
    return null;
  }
  if (colecao === 'entregas_ff') {
    if (!txt(registro.zona)) return 'Informe a zona/bairro de entrega.';
    const e = dup('zona', 'Zona de entrega'); if (e) return e;
    const taxa = num(registro.taxa);
    if (taxa === null) return 'Informe a taxa de entrega cadastrada da zona — nenhuma taxa é inventada.';
    if (!Number.isFinite(taxa) || taxa < 0) return 'Taxa de entrega inválida (não pode ser negativa).';
    const tempo = inteiro(registro.tempo_estimado_min);
    if (tempo !== null && (!Number.isFinite(tempo) || tempo < 0)) return 'Tempo estimado (min) inválido.';
    const erroMin = naoNegativo('pedido_minimo', 'Pedido mínimo da zona'); if (erroMin) return erroMin;
    if (!txt(registro.status)) registro.status = 'Ativa';
    registro.resultado = 'Delivery ' + txt(registro.zona) + ': taxa cadastrada de R$ ' + taxa.toFixed(2) +
      (tempo !== null ? ', tempo estimado de ' + tempo + ' min' : '') + '.';
    return null;
  }
  if (colecao === 'pedidos_ff') {
    let e = clienteExiste(false); if (e) return e;
    const canal = canalNorm(registro.canal || 'Balcão');
    if (!canal) return 'Canal do pedido inválido: Balcão, Drive-thru, Delivery ou Retirada.';
    registro.canal = canal;
    const etapa = etapaNorm(registro.etapa || 'Recebido');
    if (!etapa) return 'Etapa do pedido inválida: Recebido, Preparo, Pronto, Entregue ou Cancelado.';
    registro.etapa = etapa;
    // Item/combo + adicional pelo preco cadastrado
    let item = null;
    let adicional = null;
    if (txt(registro.item_id)) {
      item = porId('cardapio_ff', registro.item_id);
      if (!item) return 'Item não encontrado no cardápio. Confira o ID em Cardápio/combos/adicionais.';
      if (norm(item.status || 'Ativo') !== 'ativo') return 'Item ' + (item.nome || '') + ' está inativo no cardápio. Confira antes de vender.';
      if (!txt(registro.item)) registro.item = item.nome || '';
    }
    if (txt(registro.adicional_id)) {
      adicional = porId('cardapio_ff', registro.adicional_id);
      if (!adicional) return 'Adicional não encontrado no cardápio. Confira o ID em Cardápio/combos/adicionais.';
      if (!txt(registro.adicional)) registro.adicional = adicional.nome || '';
    }
    const qtd = inteiro(registro.quantidade);
    const quantidade = qtd === null ? 1 : qtd;
    if (!Number.isFinite(quantidade) || quantidade <= 0) return 'Quantidade do pedido inválida (maior que zero).';
    registro.quantidade = String(quantidade);
    const qtdAd = inteiro(registro.quantidade_adicional);
    const quantidadeAdicional = qtdAd === null ? (adicional ? quantidade : 0) : qtdAd;
    if (!Number.isFinite(quantidadeAdicional) || quantidadeAdicional < 0) return 'Quantidade do adicional inválida.';
    if (adicional) registro.quantidade_adicional = String(quantidadeAdicional);
    const totalInformado = num(registro.valor_total);
    if (totalInformado !== null && (!Number.isFinite(totalInformado) || totalInformado < 0)) return 'Valor total do pedido inválido.';
    if (!item && totalInformado === null) {
      return 'Informe o item/combo do cardápio (preço cadastrado) ou o valor total — nenhum preço é inventado.';
    }
    if (!item && !txt(registro.descricao) && !txt(registro.item)) {
      return 'Informe o item/combo do pedido ou a descrição.';
    }
    let subtotal = null;
    if (item) {
      if (num(item.preco) === null) return 'Item sem preço cadastrado no cardápio. Cadastre o preço antes de vender.';
      subtotal = arred(quantidade * num(item.preco) +
        (adicional ? quantidadeAdicional * (num(adicional.preco) || 0) : 0));
      registro.subtotal = String(subtotal);
    }
    // Cupom cadastrado
    let descontoCupom = 0;
    let cupom = null;
    if (txt(registro.cupom_codigo)) {
      cupom = (dados.cupons_ff || []).find(c => norm(c.codigo) === norm(registro.cupom_codigo));
      if (!cupom) return 'Cupom ' + txt(registro.cupom_codigo).toUpperCase() + ' não encontrado. Confira o código em Cupons/promoções.';
      if (norm(cupom.status || 'Ativo') !== 'ativo') return 'Cupom ' + txt(cupom.codigo).toUpperCase() + ' está inativo.';
      const diaPedido = txt(registro.data || registro.recebido_em).slice(0, 10);
      const dia = dataValida(diaPedido) ? diaPedido : new Date().toISOString().slice(0, 10);
      if (dataValida(cupom.validade_inicio) && dia < txt(cupom.validade_inicio)) {
        return 'Cupom ' + txt(cupom.codigo).toUpperCase() + ' só vale a partir de ' + txt(cupom.validade_inicio) + '.';
      }
      if (dataValida(cupom.validade_fim) && dia > txt(cupom.validade_fim)) {
        return 'Cupom ' + txt(cupom.codigo).toUpperCase() + ' venceu em ' + txt(cupom.validade_fim) + '.';
      }
      const usoMaximo = inteiro(cupom.uso_maximo);
      const usados = inteiro(cupom.usados) || 0;
      if (usoMaximo !== null && usados >= usoMaximo && !sim(registro.cupom_contabilizado)) {
        return 'Cupom ' + txt(cupom.codigo).toUpperCase() + ' atingiu o limite de uso (' + usoMaximo + ').';
      }
      if (subtotal !== null) {
        const minimo = num(cupom.pedido_minimo);
        if (minimo !== null && subtotal < minimo) {
          return 'Cupom ' + txt(cupom.codigo).toUpperCase() + ' exige pedido mínimo de R$ ' +
            minimo.toFixed(2) + ' e o subtotal é R$ ' + subtotal.toFixed(2) + '.';
        }
        descontoCupom = num(cupom.desconto_percentual) !== null
          ? arred(subtotal * num(cupom.desconto_percentual) / 100)
          : Math.min(subtotal, num(cupom.desconto_valor) || 0);
      }
      registro.desconto_cupom = String(arred(descontoCupom));
    }
    // Delivery: taxa cadastrada da zona ou informada
    let taxaEntrega = num(registro.taxa_entrega);
    if (taxaEntrega !== null && (!Number.isFinite(taxaEntrega) || taxaEntrega < 0)) return 'Taxa de entrega inválida.';
    if (txt(registro.entrega_id)) {
      const zona = porId('entregas_ff', registro.entrega_id);
      if (!zona) return 'Zona de entrega não encontrada. Confira o ID em Delivery e taxas.';
      if (!txt(registro.zona)) registro.zona = zona.zona || '';
      if (taxaEntrega === null && num(zona.taxa) !== null) taxaEntrega = num(zona.taxa);
    }
    if (canal === 'Delivery' && taxaEntrega === null) {
      return 'Pedido delivery precisa da zona com taxa cadastrada (ou da taxa informada) — nenhuma taxa é inventada.';
    }
    if (taxaEntrega !== null) registro.taxa_entrega = String(arred(taxaEntrega));
    if (txt(registro.entregador_id)) {
      const entregador = porId('entregadores_ff', registro.entregador_id);
      if (!entregador) return 'Entregador não encontrado. Confira o ID em Entregadores.';
      if (!txt(registro.entregador)) registro.entregador = entregador.nome || '';
    }
    // Drive-thru: fila e janelas
    if (canal === 'Drive-thru') {
      const posicao = inteiro(registro.posicao_fila);
      if (posicao !== null && (!Number.isFinite(posicao) || posicao <= 0)) return 'Posição na fila do drive-thru inválida.';
      if (posicao !== null && etapaAtiva(etapa)) {
        const conflito = existentes.find(r => String(r.id) !== String(registro.id || '') &&
          canalNorm(r.canal) === 'Drive-thru' && etapaAtiva(r.etapa) &&
          inteiro(r.posicao_fila) === posicao);
        if (conflito) {
          return 'Conflito na fila do drive-thru: a posição ' + posicao + ' já está com o pedido ' +
            (conflito.item || conflito.id) + ' (' + etapaNorm(conflito.etapa) + '). Confira a fila.';
        }
      }
      const jp = dataHoraMs(registro.janela_pedido);
      const jg = dataHoraMs(registro.janela_pagamento);
      const jr = dataHoraMs(registro.janela_retirada);
      if (txt(registro.janela_pedido) && !Number.isFinite(jp)) return 'Janela do pedido inválida (AAAA-MM-DDTHH:MM).';
      if (txt(registro.janela_pagamento) && !Number.isFinite(jg)) return 'Janela do pagamento inválida (AAAA-MM-DDTHH:MM).';
      if (txt(registro.janela_retirada) && !Number.isFinite(jr)) return 'Janela da retirada inválida (AAAA-MM-DDTHH:MM).';
      if (Number.isFinite(jp) && Number.isFinite(jg) && jg < jp) return 'Janela do pagamento precisa ser depois da janela do pedido.';
      if (Number.isFinite(jg) && Number.isFinite(jr) && jr < jg) return 'Janela da retirada precisa ser depois da janela do pagamento.';
    }
    // Tempos KDS
    const recebidoMs = dataHoraMs(registro.recebido_em);
    const prontoMs = dataHoraMs(registro.pronto_em);
    const entregueMs = dataHoraMs(registro.entregue_em);
    if (txt(registro.recebido_em) && !Number.isFinite(recebidoMs)) return 'Recebido em inválido (AAAA-MM-DDTHH:MM).';
    if (txt(registro.pronto_em) && !Number.isFinite(prontoMs)) return 'Pronto em inválido (AAAA-MM-DDTHH:MM).';
    if (txt(registro.entregue_em) && !Number.isFinite(entregueMs)) return 'Entregue em inválido (AAAA-MM-DDTHH:MM).';
    if (txt(registro.previsao) && !Number.isFinite(dataHoraMs(registro.previsao))) return 'Previsão inválida (AAAA-MM-DDTHH:MM).';
    if (Number.isFinite(recebidoMs) && Number.isFinite(prontoMs)) {
      if (prontoMs < recebidoMs) return 'Pronto precisa ser depois do recebido.';
      registro.tempo_preparo_min = String(Math.round((prontoMs - recebidoMs) / 60000));
    }
    if (Number.isFinite(recebidoMs) && Number.isFinite(entregueMs)) {
      if (entregueMs < recebidoMs) return 'Entregue precisa ser depois do recebido.';
      registro.tempo_total_min = String(Math.round((entregueMs - recebidoMs) / 60000));
    }
    // Estoque: ficha tecnica nao deixa negativo (baixa no handler)
    if (item && etapa !== 'Cancelado' && !sim(registro.baixa_estoque)) {
      const necessidades = [];
      const somarFicha = (itemId, qtdItem) => {
        for (const f of dados.ficha_ff || []) {
          if (String(f.item_id || '') !== String(itemId)) continue;
          const insumo = porId('insumos_ff', f.insumo_id);
          if (!insumo) continue;
          necessidades.push({ insumo, precisa: arred((num(f.quantidade_por_item) || 0) * qtdItem) });
        }
      };
      somarFicha(item.id, quantidade);
      if (adicional) somarFicha(adicional.id, quantidadeAdicional);
      for (const n of necessidades) {
        const estoque = num(n.insumo.estoque);
        if (estoque !== null && estoque < n.precisa) {
          return 'Estoque insuficiente de ' + (n.insumo.nome || 'insumo') + ': precisa de ' + n.precisa +
            ' ' + (n.insumo.unidade || 'un') + ' e há ' + estoque + '. Confira o estoque/ficha técnica — nada fica negativo.';
        }
      }
      if (necessidades.length) {
        registro.baixa_descricao = necessidades.map(n =>
          n.precisa + ' ' + (n.insumo.unidade || 'un') + ' de ' + (n.insumo.nome || '')).join('; ');
      }
    }
    // Total
    if (subtotal !== null) {
      const total = arred(subtotal - descontoCupom + (taxaEntrega || 0));
      if (total < 0) return 'Desconto maior que o subtotal: o total não pode ficar negativo.';
      registro.valor_total = String(total);
      registro.valor_fonte = quantidade + ' × ' + (txt(registro.item) || 'item') +
        (adicional ? ' + ' + quantidadeAdicional + ' × ' + (txt(registro.adicional) || 'adicional') : '') +
        ' pelo preço cadastrado' +
        (descontoCupom > 0 ? ' − cupom ' + txt(registro.cupom_codigo).toUpperCase() : '') +
        (taxaEntrega ? ' + taxa de entrega cadastrada' : '');
    } else {
      registro.valor_total = String(arred(totalInformado));
      registro.valor_fonte = 'total informado';
    }
    e = comissao(); if (e) return e;
    e = pdvConfere(); if (e) return e;
    registro.resultado = 'Pedido ' + canal + ' (' + etapa + '): ' +
      (item ? quantidade + ' × ' + (txt(registro.item) || '') +
        (adicional ? ' + ' + quantidadeAdicional + ' × ' + (txt(registro.adicional) || '') : '')
        : (txt(registro.descricao) || txt(registro.item) || 'avulso')) +
      ' = R$ ' + num(registro.valor_total).toFixed(2) + ' (' + registro.valor_fonte + ')' +
      (canal === 'Drive-thru' && txt(registro.posicao_fila) ? ', posição ' + txt(registro.posicao_fila) + ' na fila' : '') +
      (registro.tempo_preparo_min ? ', preparo de ' + registro.tempo_preparo_min + ' min' : '') + '.';
    return null;
  }
  if (colecao === 'fidelidade_ff') {
    const e = clienteExiste(true); if (e) return e;
    if (!txt(registro.programa) && !txt(registro.nivel)) return 'Informe o programa/nível de fidelidade.';
    const pontos = num(registro.pontos);
    const resgatados = num(registro.pontos_resgatados);
    if (pontos !== null && (!Number.isFinite(pontos) || pontos < 0)) return 'Pontos de fidelidade inválidos.';
    if (resgatados !== null && (!Number.isFinite(resgatados) || resgatados < 0)) return 'Pontos resgatados inválidos.';
    if (pontos !== null && resgatados !== null && resgatados > pontos) {
      return 'Pontos resgatados (' + resgatados + ') acima do saldo (' + pontos + '). Confira a fidelidade.';
    }
    if (pontos !== null) registro.saldo_pontos = String(arred(pontos - (resgatados || 0)));
    registro.resultado = 'Fidelidade ' + (txt(registro.programa) || txt(registro.nivel)) + ' de ' +
      (txt(registro.cliente) || '-') +
      (registro.saldo_pontos ? ': saldo de ' + registro.saldo_pontos + ' ponto(s)' : '') +
      (dataValida(registro.vencimento) ? ', vence em ' + txt(registro.vencimento) : '') + '.';
    return null;
  }
  if (colecao === 'vendas_ff') {
    let e = clienteExiste(false); if (e) return e;
    if (txt(registro.pedido_id)) {
      const pedido = porId('pedidos_ff', registro.pedido_id);
      if (!pedido) return 'Pedido não encontrado neste fast food. Confira o ID em Pedidos.';
      if (!txt(registro.cliente_id) && txt(pedido.cliente_id)) registro.cliente_id = String(pedido.cliente_id);
      if (num(registro.valor_total) === null && num(pedido.valor_total) !== null) {
        registro.valor_total = String(arred(num(pedido.valor_total)));
        registro.valor_fonte = 'total do pedido ' + (pedido.item || '');
      }
    }
    if (!txt(registro.pedido_id) && !txt(registro.descricao)) return 'Informe o pedido ou a descrição da venda.';
    const valor = num(registro.valor_total);
    if (valor === null) return 'Informe o valor da venda ou vincule o pedido com total — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor < 0) return 'Valor da venda inválido (não pode ser negativo).';
    registro.valor_total = String(arred(valor));
    e = comissao(); if (e) return e;
    e = pdvConfere(); if (e) return e;
    registro.resultado = 'Venda de R$ ' + valor.toFixed(2) +
      (txt(registro.venda_pdv_id)
        ? ' vinculada à venda do PDV ' + txt(registro.venda_pdv_id) + ' (caixa é o existente, sem duplicar)'
        : ' sem vínculo com o PDV — finalize no PDV/caixa existente e informe o nº aqui') +
      (registro.valor_comissao ? '; comissão R$ ' + Number(registro.valor_comissao).toFixed(2) : '') + '.';
    return null;
  }
  if (colecao === 'comissoes_ff') {
    if (!txt(registro.responsavel)) return 'Informe o responsável da comissão (atendente/entregador).';
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão entre 0 e 100% (só a informada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const vendas = (dados.vendas_ff || []).filter(r =>
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === txt(registro.periodo) &&
        !['cancelada', 'cancelado'].includes(norm(r.status)));
      const pedidosComVenda = new Set(vendas.map(r => txt(r.pedido_id)).filter(Boolean));
      const pedidos = (dados.pedidos_ff || []).filter(r =>
        !pedidosComVenda.has(txt(r.id)) &&
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data || r.recebido_em).slice(0, 7) === txt(registro.periodo) &&
        etapaNorm(r.etapa) === 'Entregue');
      realizado = [...vendas, ...pedidos].reduce((s, r) => s + (num(r.valor_total) || 0), 0);
      fonte = 'somado das vendas/pedidos entregues do responsável no período';
      registro.realizado = String(arred(realizado));
    }
    if (!Number.isFinite(realizado) || realizado < 0) return 'Valor realizado inválido.';
    if (pct !== null) registro.valor_comissao = String(arred(realizado * pct / 100));
    else if (num(registro.valor_comissao) === null) {
      return 'Informe o percentual de comissão ou o valor da comissão — nenhum percentual é inventado.';
    }
    registro.resultado = 'Comissão de ' + txt(registro.responsavel) + ' em ' + txt(registro.periodo) +
      ': base R$ ' + realizado.toFixed(2) + ' (' + fonte + '), comissão R$ ' +
      num(registro.valor_comissao).toFixed(2) + '.';
    return null;
  }
  if (colecao === 'leads_ff') {
    if (!txt(registro.nome)) return 'Informe o nome de quem solicitou o pedido.';
    if (!txt(registro.telefone) && !txt(registro.email)) return 'Informe telefone ou e-mail de contato da solicitação.';
    if (!sim(registro.consentimento_lgpd)) {
      return 'Solicitação do site só é registrada com consentimento LGPD do solicitante.';
    }
    if (txt(registro.canal) && !canalNorm(registro.canal)) {
      return 'Canal inválido: Balcão, Drive-thru, Delivery ou Retirada.';
    }
    if (txt(registro.canal)) registro.canal = canalNorm(registro.canal);
    if (!txt(registro.status)) registro.status = 'Novo';
    registro.resultado = 'Solicitação de pedido de ' + txt(registro.nome) + ' registrada como lead' +
      (txt(registro.canal) ? ' (' + txt(registro.canal) + ')' : '') +
      (txt(registro.itens_desejados) ? ': ' + txt(registro.itens_desejados) : '') +
      ' — preço e disponibilidade são confirmados pela equipe, nada é prometido pelo site.';
    return null;
  }
  return 'Módulo inválido.';
}

function avisosFastFood(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  const fila = (dados.pedidos_ff || []).filter(p =>
    canalNorm(p.canal) === 'Drive-thru' && etapaAtiva(p.etapa));
  if (fila.length >= 3) {
    avisos.push({ colecao: 'pedidos_ff', id: '', campo: 'posicao_fila', rotulo: 'Fila do drive-thru',
      data: hoje, situacao: 'hoje',
      mensagem: 'Fila do drive-thru com ' + fila.length + ' pedido(s) ativo(s). Confira as janelas de pedido/pagamento/retirada.' });
  }
  for (const p of dados.pedidos_ff || []) {
    if (!['Recebido', 'Preparo'].includes(etapaNorm(p.etapa))) continue;
    const previsaoDia = txt(p.previsao).slice(0, 10);
    if (dataValida(previsaoDia) && diasEntre(previsaoDia, hoje) > 0) {
      avisos.push({ colecao: 'pedidos_ff', id: p.id, campo: 'previsao', rotulo: 'Pedido atrasado',
        data: previsaoDia, situacao: 'vencido',
        mensagem: 'Pedido atrasado (' + (p.canal || '') + ', ' + etapaNorm(p.etapa) + '): ' +
          (p.item || p.descricao || '') + ' tinha previsão ' + txt(p.previsao) + '.' });
    }
  }
  for (const i of dados.insumos_ff || []) {
    const estoque = num(i.estoque);
    const minimo = num(i.estoque_minimo);
    if (estoque === null || minimo === null) continue;
    if (estoque <= minimo) {
      avisos.push({ colecao: 'insumos_ff', id: i.id, campo: 'estoque', rotulo: 'Estoque baixo',
        data: hoje, situacao: estoque <= 0 ? 'vencido' : 'vencendo',
        mensagem: 'Estoque baixo: ' + (i.nome || '') + ' com ' + estoque + ' ' + (i.unidade || 'un') +
          ' (mínimo ' + minimo + ').' });
    }
  }
  for (const c of dados.cupons_ff || []) {
    if (norm(c.status || 'Ativo') !== 'ativo') continue;
    if (!dataValida(c.validade_fim)) continue;
    const dias = diasEntre(hoje, txt(c.validade_fim));
    if (dias < 0) avisos.push({ colecao: 'cupons_ff', id: c.id, campo: 'validade_fim',
      rotulo: 'Cupom vencido', data: c.validade_fim, situacao: 'vencido',
      mensagem: 'Cupom ' + txt(c.codigo).toUpperCase() + ' venceu em ' + c.validade_fim + ' e segue ativo.' });
    else if (dias <= 7) avisos.push({ colecao: 'cupons_ff', id: c.id, campo: 'validade_fim',
      rotulo: 'Cupom vencendo', data: c.validade_fim, situacao: 'vencendo',
      mensagem: 'Cupom ' + txt(c.codigo).toUpperCase() + ' vence em ' + c.validade_fim +
        ' (' + dias + ' dia(s)).' });
  }
  for (const f of dados.fidelidade_ff || []) {
    if (!dataValida(f.vencimento)) continue;
    const dias = diasEntre(hoje, txt(f.vencimento));
    if (dias >= 0 && dias <= 30) {
      avisos.push({ colecao: 'fidelidade_ff', id: f.id, campo: 'vencimento', rotulo: 'Fidelidade vencendo',
        data: f.vencimento, situacao: 'vencendo',
        mensagem: 'Pontos de fidelidade de ' + (f.cliente || f.cliente_id || '') +
          ' vencem em ' + f.vencimento + ' (' + dias + ' dia(s)).' });
    }
  }
  for (const l of dados.leads_ff || []) {
    if (norm(l.status) === 'novo') {
      avisos.push({ colecao: 'leads_ff', id: l.id, campo: 'status', rotulo: 'Solicitação do site',
        data: '', situacao: 'hoje',
        mensagem: 'Solicitação de pedido do site aguardando retorno: ' + (l.nome || '') +
          (l.canal ? ' (' + l.canal + ')' : '') +
          (l.itens_desejados ? ': ' + l.itens_desejados : '') +
          ' (confirmar preço/disponibilidade com a equipe).' });
    }
  }
  return avisos;
}

function registrarFastFood(app, contexto) {
  function empresaDoFastFood(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Fast Food Drive-Thru. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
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
    const saida = filtrarDadosFastFood(req, dados);
    res.json({ sucesso: true, segmento: SEGMENTO, dados: saida, avisos: avisosFastFood(saida) });
  }
  // Baixa de estoque pela ficha tecnica + uso do cupom, uma vez so por
  // pedido (flags baixa_estoque/cupom_contabilizado no proprio pedido).
  function aplicarBaixas(dados, registro) {
    if (etapaNorm(registro.etapa) === 'Cancelado') return;
    if (!sim(registro.baixa_estoque) && txt(registro.item_id)) {
      const somarFicha = (itemId, qtdItem) => {
        for (const f of dados.ficha_ff || []) {
          if (String(f.item_id || '') !== String(itemId)) continue;
          const insumo = (dados.insumos_ff || []).find(r => String(r.id) === txt(f.insumo_id));
          if (!insumo || num(insumo.estoque) === null) continue;
          const precisa = arred((num(f.quantidade_por_item) || 0) * qtdItem);
          insumo.estoque = String(arred(Math.max(0, num(insumo.estoque) - precisa)));
        }
      };
      somarFicha(registro.item_id, inteiro(registro.quantidade) || 1);
      if (txt(registro.adicional_id)) {
        somarFicha(registro.adicional_id, inteiro(registro.quantidade_adicional) || 0);
      }
      registro.baixa_estoque = 'Sim';
    }
    if (!sim(registro.cupom_contabilizado) && txt(registro.cupom_codigo)) {
      const cupom = (dados.cupons_ff || []).find(c => norm(c.codigo) === norm(registro.cupom_codigo));
      if (cupom) {
        cupom.usados = String((inteiro(cupom.usados) || 0) + 1);
        registro.cupom_contabilizado = 'Sim';
      }
    }
  }

  app.get('/api/v2/fast-food', (req, res) => {
    try {
      const empresaId = empresaDoFastFood(req, res);
      if (!empresaId) return;
      if (!podeColecaoFastFood(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para o Fast Food Drive-Thru.' });
      }
      responder(req, res, lerDados(empresaId));
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar o Fast Food agora.' }); }
  });

  app.post('/api/v2/fast-food/salvar', (req, res) => {
    try {
      const empresaId = empresaDoFastFood(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoFastFood(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função do Fast Food.' });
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
      if (idx >= 0 && colecao === 'pedidos_ff') {
        // Edicao nao repete baixa de estoque nem uso de cupom.
        if (!txt(registro.baixa_estoque) && txt(dados[colecao][idx].baixa_estoque)) {
          registro.baixa_estoque = dados[colecao][idx].baixa_estoque;
        }
        if (!txt(registro.cupom_contabilizado) && txt(dados[colecao][idx].cupom_contabilizado)) {
          registro.cupom_contabilizado = dados[colecao][idx].cupom_contabilizado;
        }
      }
      const erro = validarRegistroFastFood(colecao, registro, dados, { vendasExistentes: vendasDoPdv(empresaId) });
      if (erro) return res.status(400).json({ sucesso: false, erro });
      if (colecao === 'pedidos_ff') aplicarBaixas(dados, registro);
      registro.atualizado_em = contexto.agora();
      registro.atualizado_por = (req.usuario && (req.usuario.nome || req.usuario.matricula)) || '';
      if (idx >= 0) dados[colecao][idx] = { ...dados[colecao][idx], ...registro };
      else { registro.criado_em = contexto.agora(); dados[colecao].push(registro); }
      { const alvoIntegracao = dados[colecao].find(r => String(r.id) === String(registro.id));
        if (alvoIntegracao) integrarSalvar(contexto, empresaId, SEGMENTO, colecao, alvoIntegracao, dados); }
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar agora. Nada foi gravado.' }); }
  });

  app.post('/api/v2/fast-food/excluir', (req, res) => {
    try {
      const empresaId = empresaDoFastFood(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoFastFood(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função do Fast Food.' });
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

  // Pedido/solicitacao pelo site: lead so com consentimento LGPD.
  // Nao confirma preco nem disponibilidade — a equipe retorna.
  app.post('/api/v2/fast-food/pedido-site', (req, res) => {
    try {
      const empresaId = empresaDoFastFood(req, res);
      if (!empresaId) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const registro = {
        id: 'lead-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        nome: txt(b.nome).slice(0, 160),
        telefone: txt(b.telefone).slice(0, 40),
        email: txt(b.email).slice(0, 160),
        canal: txt(b.canal).slice(0, 40),
        itens_desejados: txt(b.itens_desejados).slice(0, 500),
        observacoes: txt(b.observacoes).slice(0, 500),
        consentimento_lgpd: sim(b.consentimento_lgpd) ? 'Sim' : 'Não',
        origem: 'site-fast-food',
        status: 'Novo'
      };
      const dados = lerDados(empresaId);
      const erro = validarRegistroFastFood('leads_ff', registro, dados, {});
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const duplicado = dados.leads_ff.some(l => norm(l.status) === 'novo' &&
        ((registro.telefone && txt(l.telefone) === registro.telefone) ||
          (registro.email && txt(l.email).toLowerCase() === registro.email.toLowerCase())) &&
        norm(l.itens_desejados) === norm(registro.itens_desejados));
      if (!duplicado) {
        registro.criado_em = contexto.agora();
        integrarSalvar(contexto, empresaId, SEGMENTO, 'leads_ff', registro, dados);
        dados.leads_ff.push(registro);
        contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      }
      res.json({ sucesso: true, lead_registrado: true, ja_registrado: duplicado,
        mensagem: 'Solicitação registrada. A equipe confirma preço e disponibilidade pelo contato informado — nada está confirmado ainda.' });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível registrar a solicitação agora.' }); }
  });
}

module.exports = {
  registrarFastFood, COLECOES, validarRegistroFastFood,
  filtrarDadosFastFood, podeColecaoFastFood, avisosFastFood
};
