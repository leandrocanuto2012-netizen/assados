'use strict';

// =====================================================
// EVENTOS — barramento pub/sub em processo (Observer)
// (Leandro, 2026-12-29: tecnologias da vaga FranQ —
// "solucoes baseadas em eventos", Clean Code/Design
// Patterns, TDD.)
//
// O que e: um publicador nao conhece quem escuta.
// Quem produz um fato ("venda.registrada") so publica;
// quem se interessa assina. Isso desacopla modulos:
// caixa, estoque, notificacao e ponte EDRAS podem
// reagir ao mesmo fato sem um chamar o outro direto.
//
// O que NAO e (ainda): fila distribuida, Kafka/SQS,
// entrega garantida entre processos ou persistencia.
// Hoje e em memoria, no mesmo processo Node do ERP.
// O caminho futuro (fila/serverless) esta em
// docs/ARQUITETURA.md — sem fingir que ja roda.
//
// Regras:
// - Erro de um ouvinte NUNCA derruba os outros nem
//   quem publicou: e isolado, contado e reportado.
// - Publicar evento sem ouvinte e valido (vazio).
// - Cancelar assinatura e idempotente.
// - '*' escuta todos os eventos (auditoria/log).
// - Vale para todos os segmentos: modulo generico,
//   sem regra de segmento, empresa ou cargo aqui.
//   Quem liga um evento a uma regra de negocio e o
//   modulo dono da regra — inclusive LGPD: aceite/
//   consentimento continua so a propria empresa
//   registrando; evento nenhum muda isso.
// =====================================================

function validarEvento(evento) {
  if (typeof evento !== 'string' || !evento.trim()) {
    throw new TypeError('evento deve ser texto nao vazio');
  }
  return evento.trim();
}

function validarOuvinte(ouvinte) {
  if (typeof ouvinte !== 'function') {
    throw new TypeError('ouvinte deve ser funcao');
  }
  return ouvinte;
}

// Fabrica (Factory): cada barramento e isolado —
// testes e modulos nao vazam assinatura um pro outro.
function criarBarramento(opcoes) {
  const aoErro = opcoes && typeof opcoes.aoErro === 'function' ? opcoes.aoErro : null;
  const assinaturas = new Map(); // evento -> Set<ouvinte>

  function reportarErro(evento, erro) {
    if (!aoErro) return;
    try { aoErro({ evento, erro }); } catch (_) { /* log nao derruba */ }
  }

  // Assina e devolve a funcao de cancelar.
  function assinar(evento, ouvinte) {
    const nome = validarEvento(evento);
    validarOuvinte(ouvinte);
    if (!assinaturas.has(nome)) assinaturas.set(nome, new Set());
    assinaturas.get(nome).add(ouvinte);
    let ativo = true;
    return function cancelarAssinatura() {
      if (!ativo) return false;
      ativo = false;
      return cancelar(nome, ouvinte);
    };
  }

  function cancelar(evento, ouvinte) {
    const nome = validarEvento(evento);
    const conjunto = assinaturas.get(nome);
    if (!conjunto) return false;
    const removeu = conjunto.delete(ouvinte);
    if (conjunto.size === 0) assinaturas.delete(nome);
    return removeu;
  }

  function ouvintesDe(evento) {
    const nome = validarEvento(evento);
    const diretos = assinaturas.get(nome);
    const todos = nome === '*' ? null : assinaturas.get('*');
    const lista = [];
    if (diretos) lista.push(...diretos);
    if (todos) lista.push(...todos);
    return lista;
  }

  function totalOuvintes(evento) {
    if (evento === undefined) {
      let total = 0;
      for (const conjunto of assinaturas.values()) total += conjunto.size;
      return total;
    }
    return ouvintesDe(evento).length;
  }

  // Publica sincrono. Ouvinte assincrono: a promessa
  // nao e aguardada aqui, mas rejeicao e capturada e
  // reportada (nunca vira unhandled rejection).
  // Retorna { entregues, falhas: [{ evento, erro }] }.
  function publicar(evento, dados) {
    const nome = validarEvento(evento);
    const falhas = [];
    let entregues = 0;
    for (const ouvinte of ouvintesDe(nome)) {
      try {
        const resultado = ouvinte(dados, { evento: nome });
        entregues += 1;
        if (resultado && typeof resultado.catch === 'function') {
          resultado.catch(erro => reportarErro(nome, erro));
        }
      } catch (erro) {
        falhas.push({ evento: nome, erro });
        reportarErro(nome, erro);
      }
    }
    return { entregues, falhas };
  }

  // Publica aguardando ouvintes assincronos, com o
  // mesmo isolamento de erro por ouvinte.
  async function publicarAsync(evento, dados) {
    const nome = validarEvento(evento);
    const falhas = [];
    let entregues = 0;
    for (const ouvinte of ouvintesDe(nome)) {
      try {
        await ouvinte(dados, { evento: nome });
        entregues += 1;
      } catch (erro) {
        falhas.push({ evento: nome, erro });
        reportarErro(nome, erro);
      }
    }
    return { entregues, falhas };
  }

  function limpar(evento) {
    if (evento === undefined) { assinaturas.clear(); return; }
    assinaturas.delete(validarEvento(evento));
  }

  return { assinar, cancelar, publicar, publicarAsync, totalOuvintes, limpar };
}

// Instancia padrao do processo, para quem nao precisa
// de isolamento. Modulo novo deve preferir a fabrica.
const barramentoPadrao = criarBarramento();

module.exports = {
  criarBarramento,
  barramentoPadrao,
  assinar: barramentoPadrao.assinar,
  cancelar: barramentoPadrao.cancelar,
  publicar: barramentoPadrao.publicar,
  publicarAsync: barramentoPadrao.publicarAsync
};
