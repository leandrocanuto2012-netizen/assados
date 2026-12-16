'use strict';
/*
 * Bot de vendas do site (conversa por etapas, com pedido real).
 * Nao envia nada por WhatsApp: so responde no chat do site e grava o pedido
 * pelo mesmo caminho do carrinho (criarPedido, injetado pelo servidor).
 *
 * Fluxo: itens -> nome -> telefone -> entrega/retirada -> endereco -> resumo -> confirma.
 * Multinegócio: sem banco próprio; produtos, nome, taxa e pedido vêm do
 * servidor já escopados pela loja visitada (empresa dona da vitrine).
 */

const SESSOES = new Map();
const TTL_MS = 30 * 60 * 1000;

// Plurais e apelidos comuns -> forma do cardapio.
function normalizarFala(t) {
  return String(t)
    .replace(/\bpaes\b/g, 'pao').replace(/\bpaozinhos?\b/g, 'pao').replace(/\bfrangos\b/g, 'frango')
    .replace(/\bbolos\b/g, 'bolo').replace(/\brefris?\b/g, 'refrigerante').replace(/\brefrigerantes\b/g, 'refrigerante')
    .replace(/\bcoca\b/g, 'cola').replace(/\bsalgados\b/g, 'salgado').replace(/\bdoces\b/g, 'doce');
}
function semAcento(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}
function brl(v) {
  return 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');
}
function limpar() {
  const agora = Date.now();
  for (const [k, s] of SESSOES) if (agora - s.ts > TTL_MS) SESSOES.delete(k);
}
function sessao(id) {
  limpar();
  const chave = String(id || 'anon').slice(0, 80);
  let s = SESSOES.get(chave);
  if (!s) { s = { etapa: 'livre', itens: [], nome: '', telefone: '', tipo: '', endereco: '', ts: Date.now() }; SESSOES.set(chave, s); }
  s.ts = Date.now();
  return s;
}

const NUMEROS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, meia: 0.5, meio: 0.5 };

function quantidadeAntes(texto, indice) {
  // olha so a clausula atual (depois do ultimo 'e', virgula ou 'mais')
  const trecho = texto.slice(0, indice).split(/,|;|\be\b|\bmais\b|\+/).pop().trim();
  if (!trecho) return 1;
  const palavras = trecho.split(/\s+/);
  for (let i = palavras.length - 1; i >= 0; i--) {
    const p = palavras[i];
    const n = p.match(/^(\d+(?:[.,]\d+)?)(?:x|un|kg)?$/);
    if (n) return Number(n[1].replace(',', '.'));
    const w = p.replace(/[^a-z]/g, '');
    if (Object.prototype.hasOwnProperty.call(NUMEROS, w) && NUMEROS[w] > 0) return NUMEROS[w];
  }
  return 1;
}

// Procura palavra inteira (evita 'cola' casar dentro de 'chocolate'); aceita plural simples.
function achaPalavra(texto, termo) {
  const esc = termo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp('(^|[^a-z0-9])' + esc + '(s|es)?($|[^a-z0-9])').exec(texto);
  return m ? m.index + m[1].length : -1;
}

// Acha produtos citados na frase (por nome completo ou por palavra distintiva).
function acharProdutos(texto, produtos) {
  const t = normalizarFala(semAcento(texto));
  const achados = [];
  for (const p of produtos) {
    const nome = semAcento(p.nome);
    let pos = achaPalavra(t, nome);
    if (pos < 0) {
      const palavras = nome.split(/\s+/).filter(w => w.length >= 3 && !['inteiro', 'inteira', 'assado', 'assada', '350ml', '1kg', 'com', 'para', 'de', 'do', 'da'].includes(w));
      for (const w of palavras) { const i = achaPalavra(t, w); if (i >= 0) { pos = i; break; } }
    }
    if (pos >= 0) achados.push({ produto: p, quantidade: quantidadeAntes(t, pos), pos });
  }
  achados.sort((a, b) => a.pos - b.pos);
  const vistos = new Set();
  return achados.filter(a => !vistos.has(a.produto.id) && vistos.add(a.produto.id));
}

function somar(s, achados) {
  for (const a of achados) {
    const q = Math.min(50, Math.max(0.5, Number(a.quantidade) || 1));
    const ex = s.itens.find(i => String(i.produto_id) === String(a.produto.id));
    if (ex) ex.quantidade = Math.min(50, ex.quantidade + q);
    else s.itens.push({ produto_id: a.produto.id, nome: a.produto.nome, preco: Number(a.produto.preco_venda), quantidade: q });
  }
}
function subtotal(s) {
  return Math.round(s.itens.reduce((t, i) => t + i.preco * i.quantidade, 0) * 100) / 100;
}
function linhasCarrinho(s) {
  return s.itens.map(i => '• ' + i.quantidade + 'x ' + i.nome + ' = ' + brl(i.preco * i.quantidade)).join('\n');
}
function cardapio(produtos, limite) {
  return produtos.slice(0, limite || 8).map(p => '• ' + p.nome + ' — ' + brl(p.preco_venda)).join('\n');
}

const SIM = /^(sim|s|isso|confirmo|confirmar|pode|pode sim|ok|certo|fechado|fechou|positivo|claro|bora|quero|vamos)\b/;
const NAO = /^(nao|n|cancela|cancelar|desisto|deixa|deixa pra la|esquece)\b/;
const FINALIZAR = /\b(fechar|finalizar|finaliza|e so isso|so isso|eh so isso|pode fechar|e isso|mais nada|nada mais|concluir)\b/;

/**
 * ctx: { produtos, config, criarPedido(payload) -> Promise<{sucesso,pedido_id,total,erro}>, nomeLoja, taxaEntrega }
 * Retorna { resposta, acao?, pedido_id?, carrinho? }
 */
async function conversar({ sessaoId, mensagem, ctx }) {
  const bruto = String(mensagem || '').trim().slice(0, 500);
  const t = semAcento(bruto);
  const s = sessao(sessaoId);
  const loja = ctx.nomeLoja || 'Assados Nobre';
  const catalogo = ctx.rotuloCatalogo || 'cardápio';
  const exemplo = ctx.exemploPedido || '"2 frango assado e 1 bolo"';
  const produtos = (ctx.produtos || []).filter(p => Number(p.preco_venda) > 0);
  const taxa = Number(ctx.taxaEntrega || 0);

  if (!t) return { resposta: 'Pode falar! Me diz o que você quer pedir ou pergunta o ' + catalogo + '. 😊' };

  if (/\b(cancelar pedido|cancela tudo|limpar|recomecar|comecar de novo|zerar)\b/.test(t)) {
    SESSOES.delete(String(sessaoId || 'anon').slice(0, 80));
    return { resposta: 'Pronto, zerei tudo. Quando quiser, é só dizer o que você quer pedir. 😊', acao: 'limpar' };
  }

  // ---- Etapas de coleta (têm prioridade sobre perguntas livres) ----
  if (s.etapa === 'nome') {
    if (bruto.length < 2) return { resposta: 'Pode me dizer seu nome, por favor?' };
    s.nome = bruto.replace(/[^\p{L}\s'.-]/gu, '').trim().slice(0, 80) || bruto.slice(0, 80);
    s.etapa = 'telefone';
    return { resposta: 'Prazer, ' + s.nome.split(' ')[0] + '! 😊 Qual o seu telefone com DDD? (para avisar sobre o pedido)' };
  }
  if (s.etapa === 'telefone') {
    const d = bruto.replace(/\D/g, '');
    if (d.length < 10 || d.length > 13) return { resposta: 'Não consegui entender o telefone. Pode mandar com DDD? Exemplo: 41 99999-9999' };
    s.telefone = d;
    s.etapa = 'tipo';
    return { resposta: 'Perfeito. Como você prefere receber?\n\n1) Entrega' + (taxa ? ' (taxa ' + brl(taxa) + ')' : '') + '\n2) Retirar na loja\n\nDigite 1 ou 2.' };
  }
  if (s.etapa === 'tipo') {
    if (/^1\b|entrega|entregar|delivery|casa/.test(t)) {
      s.tipo = 'entrega'; s.etapa = 'endereco';
      return { resposta: 'Certo, entrega. Me passa o endereço completo (rua, número e bairro).' };
    }
    if (/^2\b|retira|retirar|balcao|buscar|loja/.test(t)) {
      s.tipo = 'retirada'; s.etapa = 'confirmar';
      return resumo(s, taxa);
    }
    return { resposta: 'Digite 1 para entrega ou 2 para retirar na loja. 🙂' };
  }
  if (s.etapa === 'endereco') {
    if (bruto.length < 8) return { resposta: 'Preciso do endereço completo: rua, número e bairro. Pode mandar?' };
    s.endereco = bruto.slice(0, 300);
    s.etapa = 'confirmar';
    return resumo(s, taxa);
  }
  if (s.etapa === 'confirmar') {
    if (SIM.test(t)) {
      if (!s.itens.length) { s.etapa = 'livre'; return { resposta: 'Seu carrinho está vazio. O que você gostaria de pedir?' }; }
      const r = await ctx.criarPedido({
        cliente_nome: s.nome, telefone: s.telefone, tipo_entrega: s.tipo, endereco: s.endereco,
        observacao: 'Pedido feito pelo assistente do site',
        itens: s.itens.map(i => ({ produto_id: i.produto_id, quantidade: i.quantidade }))
      });
      if (!r || !r.sucesso) {
        s.etapa = 'confirmar';
        return { resposta: 'Não consegui fechar o pedido: ' + ((r && r.erro) || 'tente novamente') + '. Se quiser, diga "mudar" para ajustar os itens.', acao: 'erro' };
      }
      SESSOES.delete(String(sessaoId || 'anon').slice(0, 80));
      return {
        resposta: '✅ Pedido #' + r.pedido_id + ' confirmado! Total ' + brl(r.total) + '.\n\n' +
          (s.tipo === 'entrega' ? 'Vamos preparar e entregar no endereço informado.' : 'Pode retirar na loja assim que ficar pronto.') +
          '\nObrigado por pedir na ' + loja + '! 🙏',
        acao: 'pedido_criado', pedido_id: r.pedido_id, total: r.total
      };
    }
    if (NAO.test(t) || /\b(mudar|alterar|trocar|ajustar|corrigir)\b/.test(t)) {
      s.etapa = 'livre';
      return { resposta: 'Sem problema! Seu carrinho continua assim:\n\n' + linhasCarrinho(s) + '\n\nO que você quer adicionar ou tirar? (para tirar, diga "tira o ...")' };
    }
    return { resposta: 'Posso confirmar o pedido? Responda "sim" para fechar ou "mudar" para ajustar.' };
  }

  // ---- Conversa livre ----
  const remover = t.match(/\b(tira|tirar|remove|remover|retira|sem)\s+(?:o\s+|a\s+|os\s+|as\s+)?(.+)/);
  if (remover && s.itens.length) {
    const alvo = acharProdutos(remover[2], s.itens.map(i => ({ id: i.produto_id, nome: i.nome })));
    if (alvo.length) {
      s.itens = s.itens.filter(i => !alvo.some(a => String(a.produto.id) === String(i.produto_id)));
      return { resposta: s.itens.length ? 'Tirei. Seu pedido agora:\n\n' + linhasCarrinho(s) + '\nSubtotal ' + brl(subtotal(s)) + '\n\nMais alguma coisa ou posso fechar?' : 'Tirei. Seu carrinho ficou vazio. O que você gostaria?', carrinho: s.itens };
    }
  }

  if (remover && !s.itens.length) return { resposta: 'Seu carrinho está vazio, não tem nada para tirar. O que você gostaria de pedir?' };
  const achados = acharProdutos(t, produtos);
  const querPreco = /\b(preco|quanto|valor|custa|sai)\b/.test(t);
  if (achados.length && querPreco && !/\b(quero|vou querer|me ve|manda|coloca|adiciona|pedir|pedido)\b/.test(t)) {
    return { resposta: achados.map(a => a.produto.nome + ' está ' + brl(a.produto.preco_venda)).join('\n') + '\n\nQuer que eu coloque no seu pedido? É só dizer a quantidade. 😊' };
  }
  if (achados.length) {
    somar(s, achados);
    return {
      resposta: 'Anotado! 🛒\n\n' + linhasCarrinho(s) + '\nSubtotal ' + brl(subtotal(s)) + '\n\nQuer mais alguma coisa? Se for só isso, diga "fechar".',
      acao: 'carrinho', carrinho: s.itens
    };
  }

  if (FINALIZAR.test(t) || /\b(fechar pedido|finalizar pedido|concluir pedido)\b/.test(t)) {
    if (!s.itens.length) return { resposta: 'Seu carrinho está vazio ainda. Me diz o que você quer pedir:\n\n' + cardapio(produtos, 6) };
    s.etapa = 'nome';
    return { resposta: 'Vamos fechar! Seu pedido:\n\n' + linhasCarrinho(s) + '\nSubtotal ' + brl(subtotal(s)) + '\n\nPara começar, qual o seu nome?' };
  }
  if (/\b(carrinho|meu pedido|o que pedi|resumo)\b/.test(t)) {
    if (!s.itens.length) return { resposta: 'Seu carrinho está vazio. Quer ver o ' + catalogo + '?' };
    return { resposta: 'Seu pedido até agora:\n\n' + linhasCarrinho(s) + '\nSubtotal ' + brl(subtotal(s)) + '\n\nDiga "fechar" para finalizar.' };
  }
  if (/\b(cardapio|menu|o que tem|opcoes|produtos|catalogo|lista)\b/.test(t)) {
    return { resposta: produtos.length ? 'Nosso ' + catalogo + ' hoje:\n\n' + cardapio(produtos, 10) + '\n\nÉ só me dizer o que quer e a quantidade. Exemplo: ' + exemplo + '. 😊' : 'Estamos atualizando o ' + catalogo + ', volte em instantes.' };
  }
  if (/\b(horario|abre|fecha|funciona|aberto)\b/.test(t)) {
    return { resposta: ctx.horario || 'Atendemos de segunda a sábado das 10h às 22h e domingo das 11h às 20h.' };
  }
  if (/\b(entrega|entregam|frete|taxa|delivery)\b/.test(t)) {
    return { resposta: 'Fazemos entrega' + (taxa ? ' com taxa de ' + brl(taxa) : '') + ' e também retirada na loja. Quer fazer um pedido?' };
  }
  if (!/\b(aceita|aceitam|cartao|pagar|pagamento|pix)\b/.test(t) && (/\b(contabilidade|contabil)\b/.test(t) || (/\bdebito\b/.test(t) && /\bcredito\b/.test(t) && /\b(o que|significa|conceito)\b/.test(t)))) {
    return { resposta: 'Na contabilidade, débito e crédito são os dois lados de cada lançamento: débito aumenta ativo e despesas e diminui passivo e patrimônio; crédito faz o contrário. Não é a mesma coisa que cartão de débito ou crédito. 📒' };
  }
  if (/\b(pagamento|pagar|pago|aceita|aceitam|pix|cartao|dinheiro)\b/.test(t)) {
    return { resposta: 'Aceitamos Pix, dinheiro, débito e crédito. O pagamento é combinado na entrega ou retirada.' };
  }
  if (/\b(encomenda|festa|aniversario|evento|atacado)\b/.test(t)) {
    return { resposta: catalogo === 'cardápio'
      ? 'Fazemos encomendas para festas e eventos! Para um orçamento, use o carrinho do site escolhendo "Encomenda" com a data, ou me diga os itens e a quantidade que eu anoto.'
      : 'Fazemos pedidos programados! Para um orçamento, use o carrinho do site escolhendo "Encomenda" com a data, ou me diga os itens e a quantidade que eu anoto.' };
  }
  if (/\b(oi|ola|bom dia|boa tarde|boa noite|eai|opa|e ai)\b/.test(t) && t.length < 30) {
    return { resposta: 'Olá! 😊 Sou o assistente da ' + loja + '. Posso mostrar o ' + catalogo + ' e já anotar seu pedido. O que você gostaria?' };
  }
  if (/\b(obrigad|valeu|agradec)\b/.test(t)) return { resposta: 'Por nada! Qualquer coisa é só chamar. 🙏' };

  return {
    resposta: 'Não encontrei esse item no ' + catalogo + '. Veja o que temos:\n\n' + cardapio(produtos, 8) + '\n\nMe diga o nome e a quantidade que eu anoto o pedido. 😊'
  };
}

function resumo(s, taxa) {
  const sub = subtotal(s);
  const frete = s.tipo === 'entrega' ? taxa : 0;
  return {
    resposta: 'Confere seu pedido:\n\n' + linhasCarrinho(s) +
      '\n\nSubtotal ' + brl(sub) + (frete ? '\nEntrega ' + brl(frete) : '') + '\nTotal ' + brl(sub + frete) +
      '\n\n👤 ' + s.nome + ' • 📞 ' + s.telefone + '\n' + (s.tipo === 'entrega' ? '🛵 Entrega: ' + s.endereco : '🏪 Retirada na loja') +
      '\n\nPosso confirmar? Responda "sim" ou "mudar".',
    acao: 'resumo'
  };
}

module.exports = { conversar, _sessoes: SESSOES };
