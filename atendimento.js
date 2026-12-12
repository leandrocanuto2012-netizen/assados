'use strict';
/**
 * Atendimento WhatsApp -> ERP (Assados Nobre)
 * ------------------------------------------------------------------
 * Este módulo APENAS classifica e registra o atendimento no ERP.
 * Não existe nenhuma função de envio de WhatsApp aqui (nem fetch/axios).
 * O módulo de pânico/segurança é independente e não é tocado por este arquivo.
 *
 * Camadas:
 *   1. Classificador determinístico (pedido, encomenda, elogio, sugestão, reclamação)
 *   2. Extração de dados (telefone, data de encomenda, quantidade, valor, itens)
 *   3. Serviço de persistência com escopo por filial/matriz
 *   4. Router Express para o painel (/api/atendimento)
 *
 * O serviço recebe `getDB` (getter, pois o server troca a referência de DB no loadDB),
 * `persistir` (gravação por linha no Supabase ou saveDB no modo local) e `nextId`.
 */

const express = require('express');

const CATEGORIAS = Object.freeze(['pedido', 'encomenda', 'elogio', 'sugestao', 'reclamacao']);
const CATEGORIA_OUTRO = 'outro';
const CANAIS = Object.freeze(['whatsapp', 'painel', 'site']);
const ORIGENS = Object.freeze(['whatsapp', 'painel', 'site']);
const TABELAS_ATENDIMENTO = Object.freeze([
  'atendimento_conversas',
  'atendimento_mensagens',
  'atendimento_registros',
  'atendimento_historico'
]);

const STATUS_POR_CATEGORIA = Object.freeze({
  pedido: Object.freeze(['SOLICITADO', 'CONFIRMADO', 'EM_PREPARO', 'EM_ENTREGA', 'ENTREGUE', 'CANCELADO']),
  encomenda: Object.freeze(['SOLICITADA', 'CONFIRMADA', 'EM_PRODUCAO', 'PRONTA', 'ENTREGUE', 'CANCELADA']),
  elogio: Object.freeze(['REGISTRADO', 'EM_ANALISE', 'ARQUIVADO']),
  sugestao: Object.freeze(['REGISTRADA', 'EM_ANALISE', 'APROVADA', 'RECUSADA', 'ARQUIVADA']),
  reclamacao: Object.freeze(['ABERTA', 'EM_TRATATIVA', 'RESOLVIDA', 'CANCELADA'])
});

const STATUS_INICIAL = Object.freeze({
  pedido: 'SOLICITADO',
  encomenda: 'SOLICITADA',
  elogio: 'REGISTRADO',
  sugestao: 'REGISTRADA',
  reclamacao: 'ABERTA'
});

const STATUS_FINAIS = Object.freeze({
  pedido: Object.freeze(['ENTREGUE', 'CANCELADO']),
  encomenda: Object.freeze(['ENTREGUE', 'CANCELADA']),
  elogio: Object.freeze(['ARQUIVADO']),
  sugestao: Object.freeze(['APROVADA', 'RECUSADA', 'ARQUIVADA']),
  reclamacao: Object.freeze(['RESOLVIDA', 'CANCELADA'])
});

// Status do atendimento -> status aceito pelo cabeçalho de site_pedidos (fluxo existente do ERP).
const MAPA_STATUS_PEDIDO = Object.freeze({
  SOLICITADO: 'SOLICITADO', SOLICITADA: 'SOLICITADO',
  CONFIRMADO: 'CONFIRMADO', CONFIRMADA: 'CONFIRMADO',
  EM_PREPARO: 'CONFIRMADO', EM_PRODUCAO: 'CONFIRMADO', PRONTA: 'CONFIRMADO',
  EM_ENTREGA: 'EM_ENTREGA',
  ENTREGUE: 'ENTREGUE',
  CANCELADO: 'CANCELADO', CANCELADA: 'CANCELADO'
});

const ORDEM_DESEMPATE = Object.freeze(['reclamacao', 'sugestao', 'elogio', 'encomenda', 'pedido']);

// =====================================================
// Helpers básicos
// =====================================================
function normalizarTexto(valor) {
  return String(valor == null ? '' : valor)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function limitarTexto(valor, max = 500) {
  const texto = String(valor == null ? '' : valor).replace(/\s+/g, ' ').trim();
  return texto.length > max ? texto.slice(0, max) : texto;
}

function apenasDigitos(valor) {
  return String(valor == null ? '' : valor).replace(/\D/g, '');
}

function round2(valor) {
  return Math.round((Number(valor) || 0) * 100) / 100;
}

function dataISO(data) {
  return data.toISOString().slice(0, 10);
}

function paraE164(digitos) {
  if (!digitos) return null;
  if (digitos.startsWith('55') && digitos.length >= 12) return '+' + digitos;
  if (digitos.length === 10 || digitos.length === 11) return '+55' + digitos;
  return '+' + digitos;
}

function normalizarContato(valor) {
  const bruto = String(valor == null ? '' : valor).trim();
  if (!bruto) return null;
  const semJid = bruto.includes('@') ? bruto.split('@')[0] : bruto;
  let digitos = apenasDigitos(semJid);
  if (digitos.startsWith('00')) digitos = digitos.slice(2);
  if (digitos.length === 12 || digitos.length === 13) {
    // Já veio com DDI 55; mantém apenas os dígitos.
    if (digitos.startsWith('55')) return digitos;
  }
  return digitos.length >= 8 ? digitos : null;
}

function tokenizar(texto) {
  return normalizarTexto(texto)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(singularizar);
}

function singularizar(token) {
  const irregulares = { paes: 'pao', paezinhos: 'paozinho', frango: 'frango' };
  if (irregulares[token]) return irregulares[token];
  if (token.length > 4 && token.endsWith('oes')) return token.slice(0, -3) + 'ao';
  if (token.length > 3 && token.endsWith('es')) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith('s')) return token.slice(0, -1);
  return token;
}

// =====================================================
// Classificador determinístico
// =====================================================
const PADROES = {
  reclamacao: [
    [/\breclama(r|cao|coes|ndo|ram|mento)?\b/, 4, 'reclamação'],
    [/\bqueixa\b/, 3, 'queixa'],
    [/\bpessim[oa]s?\b/, 4, 'péssimo'],
    [/\bhorrivel\b|\bhorriveis\b/, 4, 'horrível'],
    [/\bruim\b|\bruins\b/, 3, 'ruim'],
    [/\batras(ou|aram|ado|ada|o)\b/, 3, 'atraso'],
    [/\bestragad/, 4, 'estragado'],
    [/\bvencid/, 4, 'vencido'],
    [/\bmofad/, 4, 'mofado'],
    [/\bazed[oa]s?\b/, 3, 'azedo'],
    [/\bqueimad/, 3, 'queimado'],
    [/\bfrio\b|\bfria\b/, 2, 'frio'],
    [/\bfaltou\b|\bfaltando\b|\bfaltaram\b/, 2, 'faltou'],
    [/\bnao chegou\b|\bnao chegaram\b|\bnao veio\b|\bnao vieram\b|\bnao entregaram\b|\bnao foi entregue\b/, 4, 'não entregue'],
    [/\bcade\b/, 3, 'cadê'],
    [/\bate agora\b|\bdesde (ontem|hoje|cedo)\b|\bha \d+ (hora|horas|dia|dias)\b/, 3, 'demora'],
    [/\bveio (faltando|errado|amassado|frio|seco|sem)\b/, 4, 'pedido com problema'],
    [/\bnao ficou (pronta|pronto)\b/, 4, 'não ficou pronto'],
    [/\bmal atendid|\bmal atendimento\b/, 4, 'mal atendido'],
    [/\bseco\b|\bseca\b|\bsem sabor\b|\bsem gosto\b|\bamassad/, 2, 'qualidade'],
    [/\bnao compro mais\b|\bnao voltarei\b|\bnao volto mais\b/, 3, 'perdeu o cliente'],
    [/\bnao recebi\b/, 4, 'não recebi'],
    [/\bnao gostei\b|\bnao curti\b|\bnao recomendo\b/, 4, 'não gostei'],
    [/\bdecepcion/, 4, 'decepção'],
    [/\binsatisfeit/, 4, 'insatisfeito'],
    [/\bdefeito\b/, 3, 'defeito'],
    [/\babsurdo\b/, 3, 'absurdo'],
    [/\bdescaso\b/, 3, 'descaso'],
    [/\bdemor(ou|a|aram|ando)\b/, 2, 'demora'],
    [/\berrad[oa]s?\b/, 3, 'errado'],
    [/\bproblema\b/, 2, 'problema']
  ],
  elogio: [
    [/\bparabens\b/, 4, 'parabéns'],
    [/\belog(iar|io|ios|iando)\b/, 4, 'elogio'],
    [/\bmaravilhos/, 3, 'maravilhoso'],
    [/\bexcelente\b/, 3, 'excelente'],
    [/\botim[oa]s?\b/, 3, 'ótimo'],
    [/\badorei\b/, 3, 'adorei'],
    [/\bamei\b/, 3, 'amei'],
    [/\bdelicios/, 3, 'delicioso'],
    [/\bperfeito\b|\bperfeita\b/, 2, 'perfeito'],
    [/\bmuito bom\b|\bmuito boa\b/, 2, 'muito bom'],
    [/\brecomendo\b/, 2, 'recomendo'],
    [/\bagradec/, 2, 'agradecimento'],
    [/\bobrigad[oa]s?\b/, 1, 'obrigado'],
    [/\bshow de bola\b/, 3, 'show de bola'],
    [/\bcaprich(o|ad[oa]s?)\b/, 2, 'capricho'],
    [/\bsaboros/, 2, 'saboroso'],
    [/\bimpecavel\b|\bimpecaveis\b/, 3, 'impecável'],
    [/\bsatisfeit/, 2, 'satisfeito'],
    [/\btop\b/, 2, 'top']
  ],
  sugestao: [
    [/\bsugest(ao|oes|ar|ou|ando|ao)?\b/, 4, 'sugestão'],
    [/\bsugiro\b/, 4, 'sugiro'],
    [/\bseria bom\b|\bseria otimo\b|\bseria interessante\b/, 3, 'seria bom'],
    [/\bpoderia(m)?\b/, 2, 'poderia'],
    [/\bideia\b/, 2, 'ideia'],
    [/\bproposta\b/, 2, 'proposta'],
    [/\bmelhorar\b|\bmelhoria\b/, 2, 'melhorar'],
    [/\bincluir\b|\bincluam\b|\bacrescentar\b/, 2, 'incluir'],
    [/\bteria como\b/, 2, 'teria como'],
    [/\bvale a pena\b/, 1, 'vale a pena'],
    [/\bfica a dica\b/, 3, 'fica a dica'],
    [/\bdeveriam\b|\bdeviam\b|\bdeveria\b/, 3, 'deveriam'],
    [/\bfalta\b/, 3, 'falta'],
    [/\bgostaria que\b/, 3, 'gostaria que'],
    [/\bseria legal\b|\bseria util\b/, 3, 'seria legal'],
    [/\bpor que nao\b/, 2, 'por que não']
  ],
  encomenda: [
    [/\bencomenda(s)?\b|\bencomendar\b|\bencomendei\b/, 4, 'encomenda'],
    [/\bsob encomenda\b/, 4, 'sob encomenda'],
    [/\bpara (amanha|depois de amanha|hoje|sabado|domingo|segunda|terca|quarta|quinta|sexta)\b/, 3, 'data de encomenda'],
    [/\b(festa|aniversario|casamento|evento|confraternizacao|formatura)\b/, 3, 'evento'],
    [/\bcento(s)?\b|\bduzia(s)?\b|\bbandeja(s)?\b/, 2, 'quantidade grande'],
    [/\bquantidade grande\b|\bem grande quantidade\b/, 3, 'quantidade grande'],
    [/\breservar\b|\breserva\b/, 2, 'reserva']
  ],
  pedido: [
    [/\bpedido(s)?\b/, 3, 'pedido'],
    [/\bfazer um pedido\b|\bfazer pedido\b/, 4, 'fazer pedido'],
    [/\bquero pedir\b|\bvou querer\b|\bquero encomendar\b/, 3, 'quero pedir'],
    [/\bquero\b/, 2, 'quero'],
    [/\bgostaria\b/, 2, 'gostaria'],
    [/\bme vende\b|\bme manda\b|\bpode mandar\b|\bpode enviar\b/, 3, 'pedir para enviar'],
    [/\bcomprar\b|\bcompra\b/, 2, 'comprar'],
    [/\bentrega\b|\bdelivery\b/, 2, 'entrega'],
    [/\bretirada\b|\bretirar\b/, 2, 'retirada'],
    [/\bcardapio\b/, 1, 'cardápio'],
    [/\bpreco\b|\bvalor\b/, 1, 'preço']
  ]
};

const PADRAO_CONSULTA_INFORMACAO = /\b(quanto custa|quanto e|qual o preco|qual o valor|quero saber|gostaria de saber|me informa|informacao|informacoes|voces tem|tem disponivel|esta aberto|qual o horario|horario de funcionamento|como funciona)\b/;
const PADRAO_QUANTIDADE = /\b\d+(?:[.,]\d+)?\s*(kg|quilos?|unidades?|un|centos?|duzias?|caixas?|bandejas?|pacotes?)\b/;
const PADRAO_ENTREGA = /\b(entrega|entregar|delivery|motoboy)\b/;
const PADRAO_RETIRADA = /\b(retirada|retirar|buscar|busco ai|vou buscar)\b/;

function mencionaProduto(textoNormalizado, produtos = []) {
  const tokensTexto = new Set(tokenizar(textoNormalizado));
  return (produtos || []).some((produto) => {
    const tokensProduto = tokenizar(produto && produto.nome)
      .filter((t) => t.length >= 3 && /^[a-z]+$/.test(t));
    if (!tokensProduto.length) return false;
    return tokensProduto.some((t) => tokensTexto.has(t));
  });
}

function pontuarCategoria(textoNormalizado, categoria) {
  let pontos = 0;
  let maiorSinal = 0;
  const sinais = [];
  for (const [regex, peso, rotulo] of PADROES[categoria]) {
    if (regex.test(textoNormalizado)) {
      pontos += peso;
      maiorSinal = Math.max(maiorSinal, peso);
      sinais.push(rotulo);
    }
  }
  return { pontos, maiorSinal, sinais };
}

/**
 * Classifica uma mensagem de texto.
 * @param {string} texto
 * @param {{produtos?: Array}} [opcoes]
 * @returns {{categoria:string, confianca:number, pontuacao:number, categorias_detectadas:Array, sinais:Array, ambigua:boolean, motivo:string}}
 */
function classificar(texto, opcoes = {}) {
  const original = String(texto == null ? '' : texto);
  const normalizado = normalizarTexto(original);
  if (!normalizado) {
    return {
      categoria: CATEGORIA_OUTRO,
      confianca: 0,
      pontuacao: 0,
      categorias_detectadas: [],
      sinais: [],
      ambigua: false,
      motivo: 'mensagem_vazia'
    };
  }

  const detectadas = [];
  for (const categoria of CATEGORIAS) {
    const resultado = pontuarCategoria(normalizado, categoria);
    if (resultado.pontos > 0) {
      detectadas.push({ categoria, ...resultado });
    }
  }

  // Negação: "não gostei" não pode virar elogio.
  if (/\bnao gostei\b|\bnao curti\b|\bnao recomendo\b|\bnao foi bom\b|\bdeixou a desejar\b/.test(normalizado)) {
    const rec = detectadas.find((d) => d.categoria === 'reclamacao');
    if (rec) {
      rec.pontos += 2;
      rec.maiorSinal = Math.max(rec.maiorSinal, 4);
      if (!rec.sinais.includes('negativa')) rec.sinais.push('negativa');
    } else {
      detectadas.push({ categoria: 'reclamacao', pontos: 6, maiorSinal: 4, sinais: ['negativa'] });
    }
    const elogio = detectadas.find((d) => d.categoria === 'elogio');
    if (elogio) elogio.pontos = Math.max(0, elogio.pontos - 3);
  }

  // Elogio com ressalva ("adorei, mas poderiam ter...") é sugestão acionável.
  const sugestaoDetectada = detectadas.find((d) => d.categoria === 'sugestao');
  const elogioDetectado = detectadas.find((d) => d.categoria === 'elogio');
  if (sugestaoDetectada && elogioDetectado && /\b(mas|porem|so que|entretanto)\b/.test(normalizado)) {
    sugestaoDetectada.pontos += 2;
    if (!sugestaoDetectada.sinais.includes('ressalva')) sugestaoDetectada.sinais.push('ressalva');
  }

  // Produto citado reforça a intenção comercial já detectada.
  // Se a mensagem é uma encomenda, o reforço vai para encomenda (nunca rebaixa para pedido).
  const produtos = Array.isArray(opcoes.produtos) ? opcoes.produtos : [];
  if (produtos.length && mencionaProduto(normalizado, produtos)) {
    const encomenda = detectadas.find((d) => d.categoria === 'encomenda');
    const pedido = detectadas.find((d) => d.categoria === 'pedido');
    if (encomenda) encomenda.pontos += 1;
    else if (pedido) pedido.pontos += 1;
    else detectadas.push({ categoria: 'pedido', pontos: 1, maiorSinal: 1, sinais: ['produto citado'] });
  }

  detectadas.sort((a, b) => {
    if (b.pontos !== a.pontos) return b.pontos - a.pontos;
    return ORDEM_DESEMPATE.indexOf(a.categoria) - ORDEM_DESEMPATE.indexOf(b.categoria);
  });

  const topo = detectadas[0] || { categoria: CATEGORIA_OUTRO, pontos: 0, maiorSinal: 0, sinais: [] };
  const segundo = detectadas[1] || { pontos: 0 };
  const margem = topo.pontos - segundo.pontos;
  const ambigua = topo.pontos > 0 && segundo.pontos > 0 && margem === 0;

  // Pergunta informativa não deve ser registrada como pedido sem sinal forte.
  if (PADRAO_CONSULTA_INFORMACAO.test(normalizado) &&
      (topo.categoria === 'pedido' || topo.categoria === 'encomenda') &&
      topo.maiorSinal < 3) {
    return {
      categoria: CATEGORIA_OUTRO,
      confianca: 0.2,
      pontuacao: topo.pontos,
      categorias_detectadas: detectadas.map(({ categoria, pontos, sinais }) => ({ categoria, pontuacao: pontos, sinais })),
      sinais: topo.sinais,
      ambigua,
      motivo: 'consulta_informacao'
    };
  }

  if (topo.pontos < 2) {
    return {
      categoria: CATEGORIA_OUTRO,
      confianca: topo.pontos > 0 ? 0.3 : 0,
      pontuacao: topo.pontos,
      categorias_detectadas: detectadas.map(({ categoria, pontos, sinais }) => ({ categoria, pontuacao: pontos, sinais })),
      sinais: topo.sinais,
      ambigua,
      motivo: topo.pontos > 0 ? 'sinal_fraco' : 'sem_sinal'
    };
  }

  let confianca;
  if (topo.pontos >= 5 && margem >= 2) confianca = 0.97;
  else if (topo.pontos >= 4 && margem >= 1) confianca = 0.9;
  else if (topo.pontos >= 3) confianca = 0.8;
  else confianca = 0.65;
  if (ambigua) confianca -= 0.15;
  if (PADRAO_QUANTIDADE.test(normalizado) && (topo.categoria === 'pedido' || topo.categoria === 'encomenda')) confianca += 0.02;
  confianca = Math.max(0.35, Math.min(0.99, Number(confianca.toFixed(2))));

  return {
    categoria: topo.categoria,
    confianca,
    pontuacao: topo.pontos,
    categorias_detectadas: detectadas.map(({ categoria, pontos, sinais }) => ({ categoria, pontuacao: pontos, sinais })),
    sinais: topo.sinais,
    ambigua,
    motivo: 'classificado'
  };
}

// =====================================================
// Extração de dados
// =====================================================
function extrairTelefone(texto) {
  const bruto = String(texto == null ? '' : texto);
  const regex = /(?:\+?55[\s.-]?)?(?:\(?\d{2}\)?[\s.-]?)?9?\d{4}[\s.-]?\d{4}/g;
  let achado = null;
  for (const m of bruto.matchAll(regex)) {
    const digitos = apenasDigitos(m[0]);
    if (digitos.length >= 10 && digitos.length <= 13) {
      achado = digitos;
      break;
    }
  }
  if (!achado) return { telefone: null, telefone_e164: null };
  let local = achado;
  if (local.startsWith('55') && local.length >= 12) local = local.slice(2);
  return { telefone: local, telefone_e164: paraE164(local) };
}

function extrairDataEncomenda(texto, base = new Date()) {
  const normalizado = normalizarTexto(texto);
  const hoje = new Date(base.getTime());
  hoje.setHours(12, 0, 0, 0);

  if (/\bdepois de amanha\b/.test(normalizado)) {
    const d = new Date(hoje); d.setDate(d.getDate() + 2); return dataISO(d);
  }
  if (/\bamanha\b/.test(normalizado)) {
    const d = new Date(hoje); d.setDate(d.getDate() + 1); return dataISO(d);
  }
  if (/\bhoje\b/.test(normalizado)) return dataISO(hoje);

  const diasSemana = { domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6 };
  for (const [nome, dia] of Object.entries(diasSemana)) {
    if (new RegExp(`\\b${nome}\\b`).test(normalizado)) {
      const d = new Date(hoje);
      let diff = (dia - d.getDay() + 7) % 7;
      if (diff === 0) diff = 7;
      d.setDate(d.getDate() + diff);
      return dataISO(d);
    }
  }

  const m = String(texto == null ? '' : texto).match(/\b(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?\b/);
  if (m) {
    const dia = Number(m[1]);
    const mes = Number(m[2]);
    let ano = m[3] ? Number(m[3]) : hoje.getFullYear();
    if (ano < 100) ano += 2000;
    if (dia >= 1 && dia <= 31 && mes >= 1 && mes <= 12) {
      const d = new Date(Date.UTC(ano, mes - 1, dia, 12));
      if (d.getUTCDate() === dia && d.getUTCMonth() === mes - 1) {
        const baseUTC = new Date(Date.UTC(hoje.getFullYear(), hoje.getMonth(), hoje.getDate(), 12));
        if (!m[3] && d.getTime() < baseUTC.getTime()) d.setUTCFullYear(ano + 1);
        return d.toISOString().slice(0, 10);
      }
    }
  }
  return null;
}

function extrairValor(texto) {
  const m = String(texto == null ? '' : texto).match(/r\$\s*([\d.]+(?:,\d{1,2})?)/i);
  if (!m) return null;
  const normalizado = m[1].replace(/\./g, '').replace(',', '.');
  const valor = Number(normalizado);
  return Number.isFinite(valor) && valor > 0 ? round2(valor) : null;
}

function extrairQuantidade(texto) {
  const m = String(texto == null ? '' : texto).match(/(\d+(?:[.,]\d+)?)\s*(kg|quilos?|unidades?|un|centos?|duzias?|caixas?|bandejas?|pacotes?)?/i);
  if (!m) return null;
  const valor = Number(String(m[1]).replace(',', '.'));
  if (!Number.isFinite(valor) || valor <= 0) return null;
  return { valor, unidade: (m[2] || 'unidade').toLowerCase() };
}

function extrairEndereco(texto) {
  const m = String(texto == null ? '' : texto).match(/(?:entrega|entregar|endereco|endereço)\s+(?:em|no|na|para)\s+([^.;\n]{5,200})/i);
  return m ? limitarTexto(m[1], 200) : null;
}

function extrairItens(texto, produtos = []) {
  const normalizado = normalizarTexto(texto);
  const tokensTexto = new Set(tokenizar(normalizado));
  const quantidades = [];
  for (const m of String(texto == null ? '' : texto).matchAll(/(\d+(?:[.,]\d+)?)\s*(kg|quilos?|unidades?|un|centos?|duzias?|caixas?|bandejas?|pacotes?)?/gi)) {
    const valor = Number(String(m[1]).replace(',', '.'));
    if (Number.isFinite(valor) && valor > 0) {
      quantidades.push({ valor, indice: m.index || 0, unidade: (m[2] || '').toLowerCase() });
    }
  }

  const itens = [];
  for (const produto of produtos || []) {
    const nome = normalizarTexto(produto && produto.nome);
    if (!nome) continue;
    const tokensProduto = tokenizar(nome).filter((t) => t.length >= 3 && /^[a-z]+$/.test(t));
    if (!tokensProduto.length) continue;

    const encontrados = tokensProduto.filter((tok) => {
      if (tokensTexto.has(tok)) return true;
      return [...tokensTexto].some((t) => t.length >= 4 && (t.startsWith(tok) || tok.startsWith(t)));
    });
    const minimo = tokensProduto.length <= 2 ? 1 : 2;
    const nomeCompleto = nome.length > 3 && normalizado.includes(nome);
    if (!nomeCompleto && encontrados.length < minimo) continue;

    const posicaoProduto = Math.max(0, normalizado.indexOf(tokensProduto[0]));
    let quantidade = 1;
    const anterior = quantidades.filter((q) => q.indice <= posicaoProduto + 5).sort((a, b) => b.indice - a.indice)[0];
    if (anterior) quantidade = anterior.valor;
    else if (quantidades[0]) quantidade = quantidades[0].valor;
    quantidade = Math.min(999, Math.max(1, quantidade));

    const preco = Number(produto.preco_venda || 0);
    itens.push({
      produto_id: produto.id,
      unidade_id: Number(produto.unidade_id) || null,
      nome: produto.nome,
      quantidade,
      preco_unitario: round2(preco),
      total: round2(preco * quantidade)
    });
  }
  return itens;
}

/**
 * Extrai dados úteis da mensagem (sem persistir nada).
 * @param {string} texto
 * @param {{produtos?: Array, base?: Date}} [opcoes]
 */
function extrairDados(texto, opcoes = {}) {
  const produtos = Array.isArray(opcoes.produtos) ? opcoes.produtos : [];
  const base = opcoes.base instanceof Date ? opcoes.base : new Date();
  const normalizado = normalizarTexto(texto);
  const telefone = extrairTelefone(texto);
  const quantidade = extrairQuantidade(texto);
  const itens = extrairItens(texto, produtos);
  return {
    telefone: telefone.telefone,
    telefone_e164: telefone.telefone_e164,
    data_encomenda: extrairDataEncomenda(texto, base),
    valor_estimado: extrairValor(texto),
    quantidade: quantidade ? quantidade.valor : null,
    unidade_quantidade: quantidade ? quantidade.unidade : null,
    itens,
    endereco: extrairEndereco(texto),
    entrega: PADRAO_ENTREGA.test(normalizado),
    retirada: PADRAO_RETIRADA.test(normalizado),
    texto_normalizado: normalizado
  };
}

// =====================================================
// Ingestão de webhook (normalização de payloads)
// =====================================================
function textoDe(valor) {
  if (valor == null) return '';
  if (typeof valor === 'string') return valor;
  if (typeof valor === 'number' || typeof valor === 'boolean') return String(valor);
  if (typeof valor === 'object') {
    return String(valor.message || valor.text || valor.body || valor.conversation || '');
  }
  return '';
}

function parseMapaInstancias(valor) {
  const texto = String(valor == null ? '' : valor).trim();
  if (!texto) return {};
  try {
    const json = JSON.parse(texto);
    if (json && typeof json === 'object' && !Array.isArray(json)) {
      const mapa = {};
      for (const [k, v] of Object.entries(json)) mapa[String(k)] = Number(v);
      return mapa;
    }
  } catch { /* tenta formato a:1,b:2 */ }
  const mapa = {};
  for (const par of texto.split(',')) {
    const [chave, unidade] = par.split(':').map((x) => String(x || '').trim());
    if (chave && unidade && Number.isFinite(Number(unidade))) mapa[chave] = Number(unidade);
  }
  return mapa;
}

function mapaInstanciasEnv() {
  return parseMapaInstancias(process.env.WHATSAPP_INSTANCIA_UNIDADE || '');
}

/**
 * Converte payload de provedor (Evolution/Z-API/Twilio) ou o formato legado do ERP
 * em uma entrada canônica. Nunca responde ao WhatsApp.
 */
function normalizarPayloadWebhook(body = {}) {
  const payload = body && typeof body === 'object' ? body : {};
  const evento = String(payload.event || payload.type || '').toLowerCase();
  const dadosBrutos = Array.isArray(payload.data) ? payload.data[0] : payload.data;
  const dados = dadosBrutos && typeof dadosBrutos === 'object' ? dadosBrutos : null;

  // Meta WhatsApp Cloud API (entry[].changes[].value.messages[])
  const mudancaMeta = payload.entry && payload.entry[0] && payload.entry[0].changes && payload.entry[0].changes[0];
  const valorMeta = mudancaMeta && mudancaMeta.value;
  if (valorMeta && Array.isArray(valorMeta.messages)) {
    const msgMeta = valorMeta.messages[0] || {};
    const meta = valorMeta.metadata || {};
    if (!msgMeta.from) return { ignorar: true, motivo: 'sem_mensagem', provedor: 'meta' };
    return {
      ignorar: false,
      provedor: 'meta',
      evento: 'mensagem',
      instancia: String(meta.phone_number_id || ''),
      destino_numero: String(meta.display_phone_number || ''),
      external_message_id: msgMeta.id || null,
      contato: String(msgMeta.from),
      nome_contato: (valorMeta.contacts && valorMeta.contacts[0] && valorMeta.contacts[0].profile && valorMeta.contacts[0].profile.name) || '',
      mensagem: String((msgMeta.text && msgMeta.text.body) || ''),
      tipo: msgMeta.type === 'text' ? 'texto' : String(msgMeta.type || 'outro'),
      payload
    };
  }

  // Evolution API v2 (messages.upsert)
  if (dados && (dados.key || evento.includes('messages.upsert'))) {
    const key = dados.key || {};
    if (key.fromMe === true || dados.fromMe === true) {
      return { ignorar: true, motivo: 'from_me', provedor: 'evolution' };
    }
    const remoteJid = String(key.remoteJid || dados.remoteJid || '');
    if (!remoteJid) return { ignorar: true, motivo: 'sem_contato', provedor: 'evolution' };
    if (remoteJid.includes('@g.us') || remoteJid.startsWith('status@') || remoteJid === 'status@broadcast') {
      return { ignorar: true, motivo: 'grupo_ou_status', provedor: 'evolution' };
    }
    const msg = dados.message || {};
    const texto = msg.conversation
      || (msg.extendedTextMessage && msg.extendedTextMessage.text)
      || (msg.imageMessage && msg.imageMessage.caption)
      || (msg.videoMessage && msg.videoMessage.caption)
      || (msg.documentMessage && msg.documentMessage.caption)
      || (msg.buttonsResponseMessage && msg.buttonsResponseMessage.selectedDisplayText)
      || (msg.listResponseMessage && msg.listResponseMessage.title)
      || (msg.templateButtonReplyMessage && msg.templateButtonReplyMessage.selectedDisplayText)
      || '';
    const tipo = (msg.conversation || msg.extendedTextMessage) ? 'texto'
      : msg.audioMessage ? 'audio'
        : msg.imageMessage ? 'imagem'
          : msg.videoMessage ? 'video'
            : msg.documentMessage ? 'documento'
              : 'outro';
    return {
      ignorar: false,
      provedor: 'evolution',
      evento: payload.event || '',
      instancia: String(payload.instance || dados.instance || ''),
      destino_numero: String(payload.sender || dados.sender || '').split('@')[0],
      external_message_id: key.id || dados.id || null,
      contato: remoteJid.split('@')[0],
      nome_contato: dados.pushName || payload.pushName || '',
      mensagem: String(texto || ''),
      tipo,
      payload
    };
  }

  // Z-API
  if (payload.phone && (payload.text || payload.body || payload.message)) {
    const texto = textoDe(payload.text) || textoDe(payload.body) || textoDe(payload.message);
    return {
      ignorar: false,
      provedor: 'zapi',
      evento: payload.type || 'mensagem',
      instancia: String(payload.instance || payload.instancia || ''),
      destino_numero: String(payload.connectedPhone || payload.numero_destino || ''),
      external_message_id: payload.messageId || payload.id || null,
      contato: String(payload.phone),
      nome_contato: payload.senderName || payload.pushName || '',
      mensagem: texto,
      tipo: payload.text && payload.text.message ? 'texto' : 'texto',
      payload
    };
  }

  // Twilio
  if (payload.From && payload.Body !== undefined) {
    return {
      ignorar: false,
      provedor: 'twilio',
      evento: 'mensagem',
      instancia: String(payload.instance || payload.instancia || ''),
      destino_numero: String(payload.To || ''),
      external_message_id: payload.MessageSid || payload.SmsMessageSid || null,
      contato: String(payload.From),
      nome_contato: payload.ProfileName || '',
      mensagem: String(payload.Body || ''),
      tipo: 'texto',
      payload
    };
  }

  // Formato legado do ERP (POST /api/bot/webhook com {message, from})
  const mensagem = textoDe(payload.message) || textoDe(payload.text) || textoDe(payload.body);
  const contato = payload.from ?? payload.remetente ?? payload.phone ?? payload.contato ?? '';
  if (!String(mensagem).trim() && !String(contato).trim()) {
    return { ignorar: true, motivo: 'sem_conteudo', provedor: 'legado' };
  }
  return {
    ignorar: false,
    provedor: 'legado',
    evento: payload.event || 'mensagem',
    instancia: String(payload.instance || payload.instancia || ''),
    destino_numero: String(payload.numero_destino || payload.destino || payload.to || payload.para || ''),
    external_message_id: payload.message_id || payload.id || null,
    contato: String(contato),
    nome_contato: payload.nome || payload.pushName || '',
    mensagem: String(mensagem),
    tipo: payload.tipo || 'texto',
    payload
  };
}

/**
 * Resolve a unidade (filial/matriz) de uma instância do WhatsApp.
 * Ordem: tabela bot_instancias -> env WHATSAPP_INSTANCIA_UNIDADE -> bot_config.instancia_unidade -> fallback/matriz.
 * Nunca infere unidade pelo produto.
 */
function resolverUnidadePorInstancia({ db = {}, instancia, fallback, estrito } = {}) {
  const nome = String(instancia == null ? '' : instancia).trim();
  const unidades = Array.isArray(db.unidades) ? db.unidades : [];
  const existe = (id) => Number.isFinite(Number(id)) && unidades.some((u) => Number(u.id) === Number(id));

  if (nome) {
    const registro = (Array.isArray(db.bot_instancias) ? db.bot_instancias : [])
      .find((i) => String(i.instancia) === nome && i.ativo !== false);
    if (registro && existe(registro.unidade_id)) return Number(registro.unidade_id);

    const mapaEnv = mapaInstanciasEnv();
    if (mapaEnv[nome] && existe(mapaEnv[nome])) return Number(mapaEnv[nome]);

    const cfg = (Array.isArray(db.bot_config) ? db.bot_config : []).find((c) => c.nome === 'instancia_unidade');
    if (cfg) {
      const mapaCfg = parseMapaInstancias(cfg.valor);
      if (mapaCfg[nome] && existe(mapaCfg[nome])) return Number(mapaCfg[nome]);
    }
  }

  if (estrito) return null;
  if (fallback !== undefined && fallback !== null && existe(fallback)) return Number(fallback);
  const matriz = unidades.find((u) => u.e_matriz === true || String(u.tipo || '').toLowerCase() === 'matriz');
  if (matriz) return Number(matriz.id);
  return unidades.length ? Number(unidades[0].id) : null;
}

// =====================================================
// Serviço de atendimento
// =====================================================
class ErroAtendimento extends Error {
  constructor(mensagem, status = 400, codigo = 'erro_atendimento') {
    super(mensagem);
    this.name = 'ErroAtendimento';
    this.status = status;
    this.codigo = codigo;
  }
}

function criarServicoAtendimento(opcoes = {}) {
  const getDB = typeof opcoes.getDB === 'function' ? opcoes.getDB : () => opcoes.db || {};
  const persistir = typeof opcoes.persistir === 'function' ? opcoes.persistir : async () => {};
  // Hook opcional: quando um pedido/encomenda do atendimento vira ENTREGUE, o ERP
  // registra a venda (mesma rotina do pedido do site). Recebe (pedido, contexto)
  // e devolve { sucesso: true } ou { sucesso: false, erro, status }.
  const aoEntregarPedido = typeof opcoes.aoEntregarPedido === 'function' ? opcoes.aoEntregarPedido : null;
  const agora = typeof opcoes.agora === 'function' ? opcoes.agora : () => new Date().toISOString();
  const nextId = typeof opcoes.nextId === 'function'
    ? opcoes.nextId
    : (tabela) => {
      const lista = db()[tabela] || [];
      return lista.reduce((maior, r) => Math.max(maior, Number(r.id) || 0), 0) + 1;
    };

  function db() {
    const base = getDB() || {};
    for (const tabela of TABELAS_ATENDIMENTO) {
      if (!Array.isArray(base[tabela])) base[tabela] = [];
    }
    if (!Array.isArray(base.bot_instancias)) base.bot_instancias = [];
    if (!Array.isArray(base.unidades)) base.unidades = [];
    if (!Array.isArray(base.site_pedidos)) base.site_pedidos = Array.isArray(base.pedidos_site) ? base.pedidos_site : [];
    if (!base.pedidos_site) base.pedidos_site = base.site_pedidos;
    return base;
  }

  // Multinegócio (fase 1): a empresa vem do funcionário da sessão; nas
  // entradas sem sessão (webhook/painel), da unidade dona do registro.
  // Registro sem empresa_id (legado) conta como empresa padrão (nº 1).
  const EMPRESA_PADRAO = 1;
  function empresaDaUnidade(d, unidadeId) {
    const unidade = (d.unidades || []).find((u) => Number(u.id) === Number(unidadeId));
    return Number(unidade && unidade.empresa_id) || EMPRESA_PADRAO;
  }
  function daEmpresaId(empresaId, lista) {
    return (lista || []).filter((r) => Number((r && r.empresa_id) || EMPRESA_PADRAO) === empresaId);
  }
  function pertenceEmpresaId(empresaId, registro) {
    return !!registro && Number(registro.empresa_id || EMPRESA_PADRAO) === empresaId;
  }

  function escopoDe(usuario) {
    const unidadeId = Number(usuario && usuario.unidade_id);
    const tipo = String((usuario && usuario.unidade_tipo) || '').toLowerCase();
    const role = String((usuario && usuario.role) || '').toLowerCase();
    const todas = (usuario && usuario.pode_ver_todas_filiais === true) || tipo === 'matriz' || role === 'admin';
    return {
      unidade_id: Number.isInteger(unidadeId) && unidadeId > 0 ? unidadeId : null,
      empresa_id: Number(usuario && usuario.empresa_id) || EMPRESA_PADRAO,
      todas,
      tipo,
      role
    };
  }

  function exigirEscopo(usuario) {
    const escopo = escopoDe(usuario);
    if (!escopo.todas && !escopo.unidade_id) {
      throw new ErroAtendimento('Usuário sem filial válida para consultar o atendimento.', 403, 'sem_unidade');
    }
    return escopo;
  }

  function unidadesVisiveis(usuario) {
    const d = db();
    const escopo = exigirEscopo(usuario);
    if (escopo.todas) return daEmpresaId(escopo.empresa_id, d.unidades).map((u) => Number(u.id));
    return [escopo.unidade_id];
  }

  function unidadeSolicitada(usuario, valor) {
    if (valor === undefined || valor === null || String(valor).trim() === '') return null;
    const numero = Number(valor);
    if (!Number.isInteger(numero) || numero <= 0) {
      throw new ErroAtendimento('unidade_id inválido.', 400, 'unidade_invalida');
    }
    const escopo = exigirEscopo(usuario);
    if (empresaDaUnidade(db(), numero) !== escopo.empresa_id) {
      throw new ErroAtendimento('Sem permissão para acessar outra filial.', 403, 'fora_do_escopo');
    }
    if (!escopo.todas && numero !== escopo.unidade_id) {
      throw new ErroAtendimento('Sem permissão para acessar outra filial.', 403, 'fora_do_escopo');
    }
    return numero;
  }

  function unidadesDoFiltro(usuario, filtros = {}) {
    const solicitada = unidadeSolicitada(usuario, filtros.unidade_id);
    if (solicitada) return [solicitada];
    return unidadesVisiveis(usuario);
  }

  function nomeUnidade(d, id) {
    const unidade = d.unidades.find((u) => Number(u.id) === Number(id));
    return unidade ? unidade.nome : null;
  }

  function idUsuario(usuario) {
    if (!usuario) return 'sistema';
    return String(usuario.matricula || usuario.id || usuario.email || 'sistema');
  }

  function gerarProtocolo(d, ts) {
    const ano = String(ts || agora()).slice(0, 4);
    const usados = new Set(d.atendimento_registros.map((r) => String(r.protocolo || '')));
    let sequencia = d.atendimento_registros.length + 1;
    let protocolo = '';
    do {
      protocolo = `ATD-${ano}-${String(sequencia).padStart(5, '0')}`;
      sequencia += 1;
    } while (usados.has(protocolo));
    return protocolo;
  }

  function criarHistorico(d, { registro, statusAnterior, statusNovo, observacao, usuarioId, ts }) {
    const historico = {
      id: nextId('atendimento_historico'),
      empresa_id: Number(registro.empresa_id) || empresaDaUnidade(d, registro.unidade_id),
      registro_id: registro.id,
      unidade_id: registro.unidade_id,
      status_anterior: statusAnterior,
      status_novo: statusNovo,
      observacao: limitarTexto(observacao, 500),
      usuario_id: usuarioId || 'sistema',
      criado_em: ts
    };
    d.atendimento_historico.push(historico);
    return historico;
  }

  function buscarPedido(d, pedidoId) {
    return d.site_pedidos.find((p) => String(p.id) === String(pedidoId)) || null;
  }

  function localizarRegistroVisivel(d, id, usuario) {
    const registro = d.atendimento_registros.find((r) => String(r.id) === String(id));
    const escopo = exigirEscopo(usuario);
    if (!registro || !pertenceEmpresaId(escopo.empresa_id, registro)) {
      throw new ErroAtendimento('Registro de atendimento não encontrado.', 404, 'nao_encontrado');
    }
    if (!escopo.todas && Number(registro.unidade_id) !== escopo.unidade_id) {
      throw new ErroAtendimento('Registro pertence a outra filial.', 403, 'fora_do_escopo');
    }
    return registro;
  }

  async function garantirCliente(d, { unidadeId, telefone, nome, ts }) {
    const digitos = apenasDigitos(telefone);
    if (!digitos) return { cliente: null, criado: false };
    const empresaId = empresaDaUnidade(d, unidadeId);
    const procurar = (lista) => daEmpresaId(empresaId, Array.isArray(lista) ? lista : [])
      .find((c) => apenasDigitos(c.telefone || c.celular || c.whatsapp || '') === digitos);
    let cliente = procurar(d.clientes) || procurar(d.site_clientes);
    if (cliente) return { cliente, criado: false };

    if (!Array.isArray(d.site_clientes)) d.site_clientes = [];
    cliente = {
      id: nextId('site_clientes'),
      empresa_id: empresaId,
      nome: limitarTexto(nome, 120) || 'Contato WhatsApp',
      telefone: digitos,
      telefone_e164: paraE164(digitos),
      email: '',
      origem: 'whatsapp',
      unidade_id: unidadeId,
      ativo: true,
      criado_em: ts
    };
    d.site_clientes.push(cliente);
    await persistir('site_clientes', cliente, 'insert');
    return { cliente, criado: true };
  }

  function montarPedidoWhatsApp(d, { registro, dados, unidadeId, contato, cliente, mensagem, categoria, ts }) {
    const itens = Array.isArray(dados.itens) ? dados.itens : [];
    const subtotal = round2(itens.reduce((soma, item) => soma + Number(item.total || 0), 0));
    const tipoEntrega = categoria === 'encomenda' ? 'encomenda' : (dados.entrega ? 'entrega' : 'retirada');
    return {
      id: nextId('site_pedidos'),
      empresa_id: Number(registro.empresa_id) || empresaDaUnidade(d, unidadeId),
      unidade_id: unidadeId,
      cliente_id: cliente ? cliente.id : null,
      cliente_nome: (cliente && cliente.nome) || 'Contato WhatsApp',
      telefone: contato,
      email: '',
      tipo_entrega: tipoEntrega,
      endereco: dados.endereco || '',
      data_encomenda: dados.data_encomenda || '',
      observacao: limitarTexto(mensagem, 500),
      itens,
      subtotal,
      cupom: '',
      desconto: 0,
      taxa_entrega: 0,
      total: subtotal,
      origem: 'whatsapp',
      canal: 'whatsapp',
      status: 'SOLICITADO',
      nf_emitida: false,
      atendimento_id: registro.id,
      data: ts,
      criado_em: ts,
      atualizado_em: ts
    };
  }

  /**
   * Registra uma mensagem recebida (WhatsApp ou painel), classifica e cria o registro.
   * Idempotente por external_message_id.
   */
  async function registrarEntrada(entrada = {}) {
    const d = db();
    const ts = agora();
    const unidadeId = Number(entrada.unidade_id);
    if (!Number.isInteger(unidadeId) || unidadeId <= 0) {
      throw new ErroAtendimento('unidade_id é obrigatório para registrar o atendimento.', 400, 'unidade_obrigatoria');
    }
    if (!d.unidades.some((u) => Number(u.id) === unidadeId)) {
      throw new ErroAtendimento('Unidade (filial/matriz) não encontrada.', 422, 'unidade_invalida');
    }
    const empresaId = empresaDaUnidade(d, unidadeId);

    const canal = CANAIS.includes(entrada.canal) ? entrada.canal : 'whatsapp';
    const origem = ORIGENS.includes(entrada.origem) ? entrada.origem : 'whatsapp';
    const contato = normalizarContato(entrada.contato);
    if (!contato) throw new ErroAtendimento('Contato do cliente é obrigatório.', 400, 'contato_obrigatorio');

    const externalId = limitarTexto(entrada.external_message_id, 200) || null;
    if (externalId) {
      const existente = daEmpresaId(empresaId, d.atendimento_mensagens).find((m) => String(m.external_message_id || '') === externalId);
      if (existente) {
        const registro = d.atendimento_registros.find((r) => String(r.mensagem_id) === String(existente.id)) || null;
        return {
          duplicada: true,
          conversa: d.atendimento_conversas.find((c) => String(c.id) === String(existente.conversa_id)) || null,
          mensagem: existente,
          registro,
          pedido: registro && registro.pedido_id ? buscarPedido(d, registro.pedido_id) : null,
          classificacao: null,
          dados: null,
          cliente: null
        };
      }
    }

    const mensagemTexto = limitarTexto(entrada.mensagem, 4000);
    const tipo = limitarTexto(entrada.tipo, 20) || 'texto';

    let conversa = daEmpresaId(empresaId, d.atendimento_conversas)
      .filter((c) => Number(c.unidade_id) === unidadeId
        && c.canal === canal
        && apenasDigitos(c.contato_digitos || c.contato_e164) === contato
        && c.status !== 'encerrada')
      .sort((a, b) => Number(b.id) - Number(a.id))[0];

    if (!conversa) {
      conversa = {
        id: nextId('atendimento_conversas'),
        empresa_id: empresaId,
        unidade_id: unidadeId,
        canal,
        instancia: limitarTexto(entrada.instancia, 120) || null,
        contato_e164: paraE164(contato),
        contato_digitos: contato,
        cliente_id: null,
        nome_contato: limitarTexto(entrada.nome_contato, 120) || null,
        status: 'aberta',
        ultima_mensagem_em: ts,
        criado_em: ts,
        atualizado_em: ts
      };
      d.atendimento_conversas.push(conversa);
      await persistir('atendimento_conversas', conversa, 'insert');
    } else {
      conversa.ultima_mensagem_em = ts;
      conversa.atualizado_em = ts;
      if (!conversa.nome_contato && entrada.nome_contato) conversa.nome_contato = limitarTexto(entrada.nome_contato, 120);
      if (!conversa.instancia && entrada.instancia) conversa.instancia = limitarTexto(entrada.instancia, 120);
      await persistir('atendimento_conversas', conversa, 'upsert');
    }

    const mensagem = {
      id: nextId('atendimento_mensagens'),
      empresa_id: empresaId,
      conversa_id: conversa.id,
      unidade_id: unidadeId,
      direcao: 'entrada',
      external_message_id: externalId,
      tipo,
      conteudo: mensagemTexto,
      payload_json: entrada.payload === undefined ? null : entrada.payload,
      criado_em: ts
    };
    d.atendimento_mensagens.push(mensagem);
    await persistir('atendimento_mensagens', mensagem, 'insert');

    const clienteInfo = await garantirCliente(d, {
      unidadeId,
      telefone: contato,
      nome: entrada.nome_contato || conversa.nome_contato,
      ts
    });
    if (clienteInfo.cliente && conversa.cliente_id !== clienteInfo.cliente.id) {
      conversa.cliente_id = clienteInfo.cliente.id;
      await persistir('atendimento_conversas', conversa, 'upsert');
    }

    const produtos = daEmpresaId(empresaId, d.produtos).filter((p) => Number(p.unidade_id) === unidadeId
      && String(p.status || 'ATIVO').toUpperCase() !== 'INATIVO'
      && p.categoria !== 'Insumos');
    const classificacao = classificar(mensagemTexto, { produtos });
    const dados = extrairDados(mensagemTexto, { produtos, base: new Date(ts) });

    let registro = null;
    let pedido = null;

    if (classificacao.categoria !== CATEGORIA_OUTRO) {
      const statusInicial = STATUS_INICIAL[classificacao.categoria];
      registro = {
        id: nextId('atendimento_registros'),
        empresa_id: empresaId,
        protocolo: gerarProtocolo(d, ts),
        unidade_id: unidadeId,
        conversa_id: conversa.id,
        mensagem_id: mensagem.id,
        pedido_id: null,
        categoria: classificacao.categoria,
        status: statusInicial,
        cliente_id: clienteInfo.cliente ? clienteInfo.cliente.id : null,
        cliente_nome: (clienteInfo.cliente && clienteInfo.cliente.nome)
          || limitarTexto(entrada.nome_contato, 120)
          || 'Contato WhatsApp',
        telefone: paraE164(contato),
        descricao: mensagemTexto,
        dados_json: {
          ...dados,
          instancia: entrada.instancia || null,
          mensagem_externa_id: externalId,
          canal,
          classificacao: {
            categoria: classificacao.categoria,
            confianca: classificacao.confianca,
            pontuacao: classificacao.pontuacao,
            sinais: classificacao.sinais,
            ambigua: classificacao.ambigua,
            motivo: classificacao.motivo,
            categorias_detectadas: classificacao.categorias_detectadas
          }
        },
        valor_estimado: dados.valor_estimado,
        data_encomenda: dados.data_encomenda,
        classificacao_confianca: classificacao.confianca,
        origem,
        criado_por: limitarTexto(entrada.criado_por, 120) || 'sistema',
        criado_em: ts,
        atualizado_em: ts
      };
      d.atendimento_registros.push(registro);

      if (classificacao.categoria === 'pedido' || classificacao.categoria === 'encomenda') {
        pedido = montarPedidoWhatsApp(d, {
          registro,
          dados,
          unidadeId,
          contato: paraE164(contato),
          cliente: clienteInfo.cliente,
          mensagem: mensagemTexto,
          categoria: classificacao.categoria,
          ts
        });
        d.site_pedidos.push(pedido);
        d.pedidos_site = d.site_pedidos;
        registro.pedido_id = pedido.id;
        registro.dados_json.pedido_id = pedido.id;
        if (!registro.valor_estimado && pedido.total) registro.valor_estimado = pedido.total;
        await persistir('site_pedidos', pedido, 'insert');
      }

      await persistir('atendimento_registros', registro, 'insert');
      const historico = criarHistorico(d, {
        registro,
        statusAnterior: null,
        statusNovo: statusInicial,
        observacao: origem === 'painel'
          ? 'Registro criado manualmente no painel.'
          : 'Registro criado a partir de mensagem recebida no WhatsApp.',
        usuarioId: limitarTexto(entrada.criado_por, 120) || 'sistema',
        ts
      });
      await persistir('atendimento_historico', historico, 'insert');
    }

    conversa.status = classificacao.categoria === CATEGORIA_OUTRO ? 'aberta' : 'aguardando';
    conversa.atualizado_em = ts;
    await persistir('atendimento_conversas', conversa, 'upsert');

    return {
      duplicada: false,
      conversa,
      mensagem,
      registro,
      pedido,
      classificacao,
      dados,
      cliente: clienteInfo.cliente
    };
  }

  async function registrarManual({ usuario, dados = {} }) {
    const d = db();
    const ts = agora();
    const escopo = exigirEscopo(usuario);
    const unidadeId = unidadeSolicitada(usuario, dados.unidade_id) || escopo.unidade_id;
    if (!unidadeId || !d.unidades.some((u) => Number(u.id) === Number(unidadeId))) {
      throw new ErroAtendimento('Unidade (filial/matriz) não encontrada.', 422, 'unidade_invalida');
    }

    const categoria = String(dados.categoria || '').trim().toLowerCase();
    if (!CATEGORIAS.includes(categoria)) {
      throw new ErroAtendimento(`Categoria inválida. Use: ${CATEGORIAS.join(', ')}.`, 400, 'categoria_invalida');
    }
    const descricao = limitarTexto(dados.descricao ?? dados.conteudo ?? dados.mensagem, 4000);
    if (descricao.length < 3) {
      throw new ErroAtendimento('Descreva o conteúdo do atendimento.', 400, 'descricao_obrigatoria');
    }

    const status = String(dados.status || STATUS_INICIAL[categoria]).trim().toUpperCase();
    if (!STATUS_POR_CATEGORIA[categoria].includes(status)) {
      throw new ErroAtendimento(`Status inválido para ${categoria}. Use: ${STATUS_POR_CATEGORIA[categoria].join(', ')}.`, 400, 'status_invalido');
    }

    // Pedido vinculado manualmente precisa existir e pertencer à mesma unidade.
    let pedidoId = null;
    if (dados.pedido_id !== undefined && dados.pedido_id !== null && String(dados.pedido_id).trim() !== '') {
      const pedido = d.site_pedidos.find((p) => String(p.id) === String(dados.pedido_id));
      if (!pedido || !pertenceEmpresaId(escopo.empresa_id, pedido)) {
        throw new ErroAtendimento('Pedido não encontrado.', 422, 'pedido_invalido');
      }
      const unidadePedido = Number(pedido.unidade_id
        || (Array.isArray(pedido.itens) && pedido.itens[0] && pedido.itens[0].unidade_id));
      if (Number.isFinite(unidadePedido) && unidadePedido !== Number(unidadeId)) {
        throw new ErroAtendimento('Pedido pertence a outra unidade.', 403, 'fora_do_escopo');
      }
      if (!Number.isFinite(unidadePedido) && !escopo.todas) {
        throw new ErroAtendimento('Pedido sem unidade definida; somente a matriz pode vinculá-lo.', 403, 'pedido_sem_unidade');
      }
      pedidoId = Number(pedido.id);
    }

    const contatoDigitos = normalizarContato(dados.telefone || dados.contato);
    const clienteInfo = contatoDigitos
      ? await garantirCliente(d, {
        unidadeId,
        telefone: contatoDigitos,
        nome: dados.cliente_nome || dados.nome_contato,
        ts
      })
      : { cliente: null };

    const registro = {
      id: nextId('atendimento_registros'),
      empresa_id: empresaDaUnidade(d, unidadeId),
      protocolo: gerarProtocolo(d, ts),
      unidade_id: Number(unidadeId),
      conversa_id: null,
      mensagem_id: null,
      pedido_id: pedidoId,
      categoria,
      status,
      cliente_id: clienteInfo.cliente ? clienteInfo.cliente.id : null,
      cliente_nome: limitarTexto(dados.cliente_nome, 120)
        || (clienteInfo.cliente && clienteInfo.cliente.nome)
        || 'Cliente',
      telefone: contatoDigitos ? paraE164(contatoDigitos) : null,
      descricao,
      dados_json: {
        ...(dados.dados_json && typeof dados.dados_json === 'object' ? dados.dados_json : {}),
        origem_manual: true
      },
      valor_estimado: dados.valor_estimado != null ? round2(dados.valor_estimado) : null,
      data_encomenda: dados.data_encomenda || null,
      classificacao_confianca: dados.classificacao_confianca != null ? Number(dados.classificacao_confianca) : null,
      origem: 'painel',
      criado_por: idUsuario(usuario),
      criado_em: ts,
      atualizado_em: ts
    };
    d.atendimento_registros.push(registro);
    await persistir('atendimento_registros', registro, 'insert');
    const historico = criarHistorico(d, {
      registro,
      statusAnterior: null,
      statusNovo: status,
      observacao: limitarTexto(dados.observacao, 500) || 'Registro criado manualmente no painel.',
      usuarioId: idUsuario(usuario),
      ts
    });
    await persistir('atendimento_historico', historico, 'insert');
    return { registro, historico };
  }

  function aplicarFiltros(registros, filtros = {}) {
    const categorias = String(filtros.categoria || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    const statuses = String(filtros.status || '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
    const busca = normalizarTexto(filtros.q || filtros.busca || '');
    const de = String(filtros.de || '').slice(0, 10);
    const ate = String(filtros.ate || '').slice(0, 10);
    return registros.filter((r) => {
      if (categorias.length && !categorias.includes(String(r.categoria))) return false;
      if (statuses.length && !statuses.includes(String(r.status))) return false;
      if (filtros.cliente_id && String(r.cliente_id) !== String(filtros.cliente_id)) return false;
      if (filtros.origem && String(r.origem) !== String(filtros.origem)) return false;
      if (filtros.protocolo && String(r.protocolo) !== String(filtros.protocolo)) return false;
      if (de && String(r.criado_em || '').slice(0, 10) < de) return false;
      if (ate && String(r.criado_em || '').slice(0, 10) > ate) return false;
      if (busca) {
        const alvo = normalizarTexto([r.protocolo, r.cliente_nome, r.telefone, r.descricao].join(' '));
        if (!alvo.includes(busca)) return false;
      }
      return true;
    });
  }

  function listarUnidades({ usuario } = {}) {
    const d = db();
    const ids = unidadesVisiveis(usuario);
    return d.unidades
      .filter((u) => ids.includes(Number(u.id)))
      .map((u) => ({ id: Number(u.id), nome: u.nome, tipo: u.tipo, e_matriz: u.e_matriz === true }));
  }

  async function listar({ usuario, filtros = {} } = {}) {
    const d = db();
    const unidades = unidadesDoFiltro(usuario, filtros);
    const permitidos = new Set(unidades.map(Number));
    let registros = daEmpresaId(exigirEscopo(usuario).empresa_id, d.atendimento_registros).filter((r) => permitidos.has(Number(r.unidade_id)));
    registros = aplicarFiltros(registros, filtros);

    const ordenar = String(filtros.ordenar || 'criado_em_desc');
    registros.sort((a, b) => {
      const dataA = String(a.criado_em || '');
      const dataB = String(b.criado_em || '');
      if (dataA !== dataB) return ordenar === 'criado_em_asc' ? dataA.localeCompare(dataB) : dataB.localeCompare(dataA);
      return ordenar === 'criado_em_asc' ? Number(a.id) - Number(b.id) : Number(b.id) - Number(a.id);
    });

    const total = registros.length;
    const limite = Math.min(200, Math.max(1, Number(filtros.limit) || 50));
    const offset = Math.max(0, Number(filtros.offset) || 0);
    const pagina = registros.slice(offset, offset + limite).map((r) => ({
      ...r,
      unidade_nome: nomeUnidade(d, r.unidade_id),
      historico_count: d.atendimento_historico.filter((h) => String(h.registro_id) === String(r.id)).length
    }));

    return {
      registros: pagina,
      total,
      limit: limite,
      offset,
      unidades_visiveis: unidades.map((id) => ({ id, nome: nomeUnidade(d, id) })),
      filtros: {
        categoria: filtros.categoria || null,
        status: filtros.status || null,
        unidade_id: filtros.unidade_id || null
      }
    };
  }

  async function obter({ id, usuario } = {}) {
    const d = db();
    const registro = localizarRegistroVisivel(d, id, usuario);
    const historico = d.atendimento_historico
      .filter((h) => String(h.registro_id) === String(registro.id))
      .sort((a, b) => String(a.criado_em || '').localeCompare(String(b.criado_em || '')) || Number(a.id) - Number(b.id));
    const mensagens = registro.conversa_id
      ? d.atendimento_mensagens
        .filter((m) => String(m.conversa_id) === String(registro.conversa_id))
        .sort((a, b) => String(a.criado_em || '').localeCompare(String(b.criado_em || '')) || Number(a.id) - Number(b.id))
      : [];
    const conversa = registro.conversa_id
      ? d.atendimento_conversas.find((c) => String(c.id) === String(registro.conversa_id)) || null
      : null;
    const pedido = registro.pedido_id ? buscarPedido(d, registro.pedido_id) : null;
    return {
      registro: { ...registro, unidade_nome: nomeUnidade(d, registro.unidade_id) },
      historico,
      mensagens,
      conversa,
      pedido
    };
  }

  async function atualizarStatus({ id, status, usuario, observacao } = {}) {
    const d = db();
    const ts = agora();
    const registro = localizarRegistroVisivel(d, id, usuario);
    const novo = String(status || '').trim().toUpperCase();
    const permitidos = STATUS_POR_CATEGORIA[registro.categoria] || [];
    if (!permitidos.includes(novo)) {
      throw new ErroAtendimento(`Status inválido para ${registro.categoria}. Use: ${permitidos.join(', ')}.`, 400, 'status_invalido');
    }

    const anterior = registro.status;
    if (anterior === novo && !observacao) {
      return { registro, historico: null, alterado: false, pedido: registro.pedido_id ? buscarPedido(d, registro.pedido_id) : null };
    }

    // ENTREGUE de pedido/encomenda: fatura a venda antes de mudar o status.
    // Se o caixa/tesouraria da unidade estiverem fechados ou faltar estoque,
    // devolve 409 e NADA e alterado (mesmo comportamento do pedido do site).
    let vendaRegistrada = null;
    if (aoEntregarPedido && MAPA_STATUS_PEDIDO[novo] === 'ENTREGUE' && registro.pedido_id) {
      const pedidoAtual = buscarPedido(d, registro.pedido_id);
      if (pedidoAtual && !pedidoAtual.venda_id) {
        const resultado = await aoEntregarPedido(pedidoAtual, { registro, usuario, status: novo });
        if (resultado && resultado.sucesso === false) {
          throw new ErroAtendimento(resultado.erro || 'Não foi possível registrar a venda do pedido.', resultado.status || 409, resultado.codigo || 'venda_nao_registrada');
        }
        if (resultado && resultado.sucesso) {
          vendaRegistrada = resultado.venda_id || pedidoAtual.venda_id || null;
          await persistir('site_pedidos', pedidoAtual, 'upsert');
        }
      }
    }

    registro.status = novo;
    registro.atualizado_em = ts;
    await persistir('atendimento_registros', registro, 'upsert');

    const historico = criarHistorico(d, {
      registro,
      statusAnterior: anterior,
      statusNovo: novo,
      observacao: limitarTexto(observacao, 500) || `Status alterado de ${anterior} para ${novo}.`,
      usuarioId: idUsuario(usuario),
      ts
    });
    await persistir('atendimento_historico', historico, 'insert');

    let pedido = null;
    if (registro.pedido_id) {
      pedido = buscarPedido(d, registro.pedido_id);
      if (pedido) {
        const statusPedido = MAPA_STATUS_PEDIDO[novo];
        if (statusPedido && pedido.status !== statusPedido) {
          pedido.status = statusPedido;
          pedido.atualizado_em = ts;
          await persistir('site_pedidos', pedido, 'upsert');
        }
      }
    }

    return { registro, historico, alterado: true, pedido, venda_id: vendaRegistrada };
  }

  async function adicionarHistorico({ id, usuario, observacao, status } = {}) {
    if (status) {
      return atualizarStatus({ id, status, usuario, observacao });
    }
    const d = db();
    const ts = agora();
    const registro = localizarRegistroVisivel(d, id, usuario);
    const texto = limitarTexto(observacao, 500);
    if (texto.length < 2) {
      throw new ErroAtendimento('Informe a observação do histórico.', 400, 'observacao_obrigatoria');
    }
    const historico = criarHistorico(d, {
      registro,
      statusAnterior: registro.status,
      statusNovo: registro.status,
      observacao: texto,
      usuarioId: idUsuario(usuario),
      ts
    });
    registro.atualizado_em = ts;
    await persistir('atendimento_historico', historico, 'insert');
    await persistir('atendimento_registros', registro, 'upsert');
    return { registro, historico, alterado: false };
  }

  async function estatisticas({ usuario, filtros = {} } = {}) {
    const d = db();
    const unidades = unidadesDoFiltro(usuario, filtros);
    const permitidos = new Set(unidades.map(Number));
    let registros = daEmpresaId(exigirEscopo(usuario).empresa_id, d.atendimento_registros).filter((r) => permitidos.has(Number(r.unidade_id)));
    registros = aplicarFiltros(registros, filtros);

    const porCategoria = {};
    for (const categoria of CATEGORIAS) porCategoria[categoria] = 0;
    const porStatus = {};
    const porUnidade = {};
    let abertos = 0;
    let valorPedidos = 0;
    const limiteSeteDias = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    for (const registro of registros) {
      porCategoria[registro.categoria] = (porCategoria[registro.categoria] || 0) + 1;
      porStatus[registro.status] = (porStatus[registro.status] || 0) + 1;
      const uid = Number(registro.unidade_id);
      if (!porUnidade[uid]) porUnidade[uid] = { unidade_id: uid, unidade_nome: nomeUnidade(d, uid), total: 0 };
      porUnidade[uid].total += 1;
      const finais = STATUS_FINAIS[registro.categoria] || [];
      if (!finais.includes(registro.status)) abertos += 1;
      if (registro.categoria === 'pedido' || registro.categoria === 'encomenda') {
        valorPedidos += Number(registro.valor_estimado || 0);
      }
    }

    return {
      total: registros.length,
      abertos,
      por_categoria: porCategoria,
      por_status: porStatus,
      por_unidade: Object.values(porUnidade).sort((a, b) => a.unidade_id - b.unidade_id),
      valor_pedidos: round2(valorPedidos),
      ultimos_7_dias: registros.filter((r) => String(r.criado_em || '') >= limiteSeteDias).length,
      unidades_visiveis: unidades.map((id) => ({ id, nome: nomeUnidade(d, id) }))
    };
  }

  async function listarConversas({ usuario, filtros = {} } = {}) {
    const d = db();
    const unidades = unidadesDoFiltro(usuario, filtros);
    const permitidos = new Set(unidades.map(Number));
    let conversas = daEmpresaId(exigirEscopo(usuario).empresa_id, d.atendimento_conversas).filter((c) => permitidos.has(Number(c.unidade_id)));
    if (filtros.status) conversas = conversas.filter((c) => c.status === filtros.status);
    if (filtros.contato) {
      const digitos = apenasDigitos(filtros.contato);
      conversas = conversas.filter((c) => apenasDigitos(c.contato_digitos || c.contato_e164) === digitos);
    }
    if (filtros.q) {
      const busca = normalizarTexto(filtros.q);
      conversas = conversas.filter((c) => normalizarTexto([c.nome_contato, c.contato_e164].join(' ')).includes(busca));
    }
    conversas.sort((a, b) => String(b.ultima_mensagem_em || '').localeCompare(String(a.ultima_mensagem_em || '')) || Number(b.id) - Number(a.id));
    const limite = Math.min(200, Math.max(1, Number(filtros.limit) || 50));
    const offset = Math.max(0, Number(filtros.offset) || 0);
    const total = conversas.length;
    const pagina = conversas.slice(offset, offset + limite).map((c) => {
      const mensagens = d.atendimento_mensagens.filter((m) => String(m.conversa_id) === String(c.id));
      const registros = d.atendimento_registros.filter((r) => String(r.conversa_id) === String(c.id));
      return {
        ...c,
        unidade_nome: nomeUnidade(d, c.unidade_id),
        mensagens_count: mensagens.length,
        registros_count: registros.length,
        ultima_categoria: registros.length ? registros[registros.length - 1].categoria : null
      };
    });
    return { conversas: pagina, total, limit: limite, offset };
  }

  async function obterConversa({ id, usuario } = {}) {
    const d = db();
    const conversa = d.atendimento_conversas.find((c) => String(c.id) === String(id));
    const escopo = exigirEscopo(usuario);
    if (!conversa || !pertenceEmpresaId(escopo.empresa_id, conversa)) {
      throw new ErroAtendimento('Conversa não encontrada.', 404, 'nao_encontrado');
    }
    if (!escopo.todas && Number(conversa.unidade_id) !== escopo.unidade_id) {
      throw new ErroAtendimento('Conversa pertence a outra filial.', 403, 'fora_do_escopo');
    }
    const mensagens = d.atendimento_mensagens
      .filter((m) => String(m.conversa_id) === String(conversa.id))
      .sort((a, b) => String(a.criado_em || '').localeCompare(String(b.criado_em || '')) || Number(a.id) - Number(b.id));
    const registros = d.atendimento_registros
      .filter((r) => String(r.conversa_id) === String(conversa.id))
      .sort((a, b) => String(a.criado_em || '').localeCompare(String(b.criado_em || '')) || Number(a.id) - Number(b.id));
    return {
      conversa: { ...conversa, unidade_nome: nomeUnidade(d, conversa.unidade_id) },
      mensagens,
      registros
    };
  }

  function classificarTexto(texto, opcoes = {}) {
    const d = db();
    const empresaId = Number(opcoes.empresa_id || (opcoes.usuario && opcoes.usuario.empresa_id)) || EMPRESA_PADRAO;
    const produtos = Array.isArray(opcoes.produtos)
      ? opcoes.produtos
      : daEmpresaId(empresaId, d.produtos).filter((p) => p.categoria !== 'Insumos');
    const classificacao = classificar(texto, { produtos });
    const dados = extrairDados(texto, { produtos });
    return { classificacao, dados };
  }

  function listarInstancias({ usuario } = {}) {
    const escopo = exigirEscopo(usuario);
    if (!escopo.todas) {
      throw new ErroAtendimento('Apenas a matriz pode consultar o vínculo de instâncias.', 403, 'apenas_matriz');
    }
    const d = db();
    return daEmpresaId(escopo.empresa_id, d.bot_instancias).map((i) => {
      const { token, token_servico, token_provedor, webhook_token, qr, ...publico } = i;
      return { ...publico, unidade_nome: nomeUnidade(d, i.unidade_id) };
    });
  }

  async function salvarInstancia({ usuario, instancia, unidade_id, ativo } = {}) {
    const escopo = exigirEscopo(usuario);
    if (!escopo.todas) {
      throw new ErroAtendimento('Apenas a matriz pode vincular instâncias a filiais.', 403, 'apenas_matriz');
    }
    const d = db();
    const nome = limitarTexto(instancia, 120);
    if (!nome) throw new ErroAtendimento('Informe o nome da instância.', 400, 'instancia_obrigatoria');
    const unidadeId = Number(unidade_id);
    if (!Number.isInteger(unidadeId) || !d.unidades.some((u) => Number(u.id) === unidadeId)
      || empresaDaUnidade(d, unidadeId) !== escopo.empresa_id) {
      throw new ErroAtendimento('Unidade (filial/matriz) não encontrada.', 422, 'unidade_invalida');
    }
    const deOutraEmpresa = (d.bot_instancias || []).some((i) => String(i.instancia || '').toLowerCase() === nome.toLowerCase()
      && Number(i.empresa_id || EMPRESA_PADRAO) !== escopo.empresa_id);
    if (deOutraEmpresa) {
      throw new ErroAtendimento('Esta instância de WhatsApp já está vinculada a outra empresa.', 409, 'instancia_outra_empresa');
    }
    const ts = agora();
    let registro = daEmpresaId(escopo.empresa_id, d.bot_instancias).find((i) => String(i.instancia) === nome);
    if (registro) {
      registro.unidade_id = unidadeId;
      registro.ativo = ativo !== false;
      registro.atualizado_em = ts;
    } else {
      registro = {
        id: nextId('bot_instancias'),
        empresa_id: escopo.empresa_id,
        instancia: nome,
        unidade_id: unidadeId,
        ativo: ativo !== false,
        criado_em: ts,
        atualizado_em: ts
      };
      d.bot_instancias.push(registro);
    }
    await persistir('bot_instancias', registro, 'upsert');
    return registro;
  }

  return {
    CATEGORIAS,
    STATUS_POR_CATEGORIA,
    STATUS_INICIAL,
    escopoDe,
    unidadesVisiveis,
    listarUnidades,
    registrarEntrada,
    registrarManual,
    listar,
    obter,
    atualizarStatus,
    adicionarHistorico,
    estatisticas,
    listarConversas,
    obterConversa,
    classificarTexto,
    listarInstancias,
    salvarInstancia
  };
}

// =====================================================
// Router Express (/api/atendimento)
// =====================================================
function criarRouterAtendimento({ servico, autenticar } = {}) {
  if (!servico) throw new Error('Serviço de atendimento é obrigatório.');
  const router = express.Router();

  router.use((req, res, next) => {
    if (typeof autenticar !== 'function') {
      return res.status(401).json({ sucesso: false, erro: 'Autenticação necessária.' });
    }
    return autenticar(req, res, next);
  });

  const ok = (res, payload, status = 200) => res.status(status).json({ sucesso: true, ...payload });
  const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const usuario = (req) => req.usuario || req.user;

  router.get('/categorias', (req, res) => ok(res, {
    categorias: CATEGORIAS,
    status_por_categoria: STATUS_POR_CATEGORIA,
    status_inicial: STATUS_INICIAL,
    status_finais: STATUS_FINAIS
  }));

  router.get('/unidades', handle(async (req, res) => {
    ok(res, { unidades: servico.listarUnidades({ usuario: usuario(req) }) });
  }));

  router.get('/registros', handle(async (req, res) => {
    ok(res, await servico.listar({ usuario: usuario(req), filtros: req.query }));
  }));

  router.get('/registros/:id', handle(async (req, res) => {
    ok(res, await servico.obter({ id: req.params.id, usuario: usuario(req) }));
  }));

  router.post('/registros', handle(async (req, res) => {
    ok(res, await servico.registrarManual({ usuario: usuario(req), dados: req.body || {} }), 201);
  }));

  router.post('/registros/:id/status', handle(async (req, res) => {
    const body = req.body || {};
    ok(res, await servico.atualizarStatus({
      id: req.params.id,
      status: body.status,
      observacao: body.observacao,
      usuario: usuario(req)
    }));
  }));

  router.post('/registros/:id/historico', handle(async (req, res) => {
    const body = req.body || {};
    ok(res, await servico.adicionarHistorico({
      id: req.params.id,
      observacao: body.observacao,
      status: body.status,
      usuario: usuario(req)
    }), 201);
  }));

  router.get('/estatisticas', handle(async (req, res) => {
    ok(res, await servico.estatisticas({ usuario: usuario(req), filtros: req.query }));
  }));

  router.get('/conversas', handle(async (req, res) => {
    ok(res, await servico.listarConversas({ usuario: usuario(req), filtros: req.query }));
  }));

  router.get('/conversas/:id', handle(async (req, res) => {
    ok(res, await servico.obterConversa({ id: req.params.id, usuario: usuario(req) }));
  }));

  router.post('/classificar', handle(async (req, res) => {
    const texto = (req.body || {}).texto || (req.body || {}).mensagem || '';
    ok(res, servico.classificarTexto(texto, { usuario: usuario(req) }));
  }));

  router.get('/instancias', handle(async (req, res) => {
    ok(res, { instancias: servico.listarInstancias({ usuario: usuario(req) }) });
  }));

  router.post('/instancias', handle(async (req, res) => {
    const body = req.body || {};
    ok(res, {
      instancia: await servico.salvarInstancia({
        usuario: usuario(req),
        instancia: body.instancia,
        unidade_id: body.unidade_id,
        ativo: body.ativo
      })
    }, 201);
  }));

  router.use((err, req, res, next) => {
    if (err && err.name === 'ErroAtendimento') {
      return res.status(err.status || 400).json({ sucesso: false, erro: err.message, codigo: err.codigo });
    }
    console.error('[atendimento] falha interna:', err && err.message ? err.message : err);
    return res.status(500).json({ sucesso: false, erro: 'Falha interna no atendimento.' });
  });

  return router;
}

module.exports = {
  CATEGORIAS,
  CATEGORIA_OUTRO,
  STATUS_POR_CATEGORIA,
  STATUS_INICIAL,
  STATUS_FINAIS,
  TABELAS_ATENDIMENTO,
  ErroAtendimento,
  normalizarTexto,
  normalizarContato,
  paraE164,
  classificar,
  extrairTelefone,
  extrairDataEncomenda,
  extrairValor,
  extrairQuantidade,
  extrairItens,
  extrairDados,
  normalizarPayloadWebhook,
  resolverUnidadePorInstancia,
  parseMapaInstancias,
  criarServicoAtendimento,
  criarRouterAtendimento
};
