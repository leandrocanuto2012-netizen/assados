'use strict';

// =====================================================
// ETL — extrair -> transformar -> carregar (Pipeline)
// (Leandro, 2026-12-29: tecnologias da vaga FranQ —
// ETL, Data Storage/Architecture, TDD.)
//
// O que e: mover dado de uma origem para um destino
// passando por transformacao explicita e testavel.
// Exemplos no LcA-ERP: importar planilha/CSV de
// produtos, espelhar tributos ERP -> EDRAS, exportar
// relatorio. Ate aqui isso existia implicito dentro
// de cada rota; este modulo da o trilho unico.
//
// O que NAO e (ainda): agendador, fila, warehouse ou
// ferramenta externa (Airflow/dbt etc.). E uma funcao
// pura de orquestracao: quem chama decide origem,
// destino e quando roda. Caminho futuro em
// docs/ARQUITETURA.md.
//
// Regras:
// - Extrair devolve lista (ou vazio/null = nenhum
//   registro). Vazio e valido: carregar recebe []
//   e o resumo sai zerado, sem erro inventado.
// - Transformar e por registro: devolver null ou
//   undefined descarta o registro (contado, nao erro);
//   devolver lista expande 1 registro em N.
// - Erro de transformar UM registro nao derruba o
//   lote: e isolado em `erros` (salvo pararNoErro).
// - Erro de extrair ou de carregar derruba a execucao
//   (rejeita): sem origem ou sem destino nao ha ETL
//   parcial fingido de sucesso.
// - Vale para todos os segmentos: nenhuma regra de
//   segmento/empresa aqui; a transformacao e de quem
//   chama. LGPD: ETL nao registra aceite/consentimento
//   por ninguem — isso continua so a propria empresa.
// =====================================================

function validarFuncao(nome, fn) {
  if (typeof fn !== 'function') {
    throw new TypeError(nome + ' deve ser funcao');
  }
  return fn;
}

function normalizarRegistros(bruto, etapa) {
  if (bruto === null || bruto === undefined) return [];
  if (Array.isArray(bruto)) return bruto;
  // Texto e iteravel, mas nao e lista de registros: sem esta trava,
  // 'abc' viraria ['a','b','c'] e carregaria letra como registro.
  if (typeof bruto === 'string') {
    throw new TypeError(etapa + ' deve devolver lista de registros (ou vazio), nao texto');
  }
  if (typeof bruto[Symbol.iterator] === 'function') return [...bruto];
  throw new TypeError(etapa + ' deve devolver lista de registros (ou vazio)');
}

// Compoe transformacoes puras em sequencia (Pipe):
// transformarLote(registros, [f, g]) = g(f(registro)).
// null/undefined no meio descarta e nao chama o resto.
function transformarLote(registros, transformacoes) {
  const lista = normalizarRegistros(registros, 'registros');
  const funcoes = (Array.isArray(transformacoes) ? transformacoes : [transformacoes])
    .map((fn, i) => validarFuncao('transformacao[' + i + ']', fn));
  const saida = [];
  const erros = [];
  let descartados = 0;
  lista.forEach((registro, indice) => {
    try {
      let atual = registro;
      for (const fn of funcoes) {
        atual = fn(atual, indice);
        if (atual === null || atual === undefined) break;
      }
      if (atual === null || atual === undefined) { descartados += 1; return; }
      if (Array.isArray(atual)) saida.push(...atual);
      else saida.push(atual);
    } catch (erro) {
      erros.push({ etapa: 'transformar', indice, erro });
    }
  });
  return { registros: saida, descartados, erros };
}

// Executa o pipeline completo. extrair/transformar/
// carregar podem ser sincronos ou assincronos.
// transformar pode ser uma funcao ou lista de funcoes.
// Retorna { extraidos, transformados, carregados,
// descartados, erros }.
async function executarETL(opcoes) {
  const config = opcoes || {};
  const extrair = validarFuncao('extrair', config.extrair);
  const carregar = validarFuncao('carregar', config.carregar);
  const transformacoes = config.transformar === undefined
    ? [(registro) => registro]
    : (Array.isArray(config.transformar) ? config.transformar : [config.transformar]);
  transformacoes.forEach((fn, i) => validarFuncao('transformar[' + i + ']', fn));
  const pararNoErro = config.pararNoErro === true;

  const brutos = normalizarRegistros(await extrair(), 'extrair');

  const transformados = [];
  const erros = [];
  let descartados = 0;
  for (let indice = 0; indice < brutos.length; indice += 1) {
    try {
      let atual = brutos[indice];
      for (const fn of transformacoes) {
        atual = await fn(atual, indice);
        if (atual === null || atual === undefined) break;
      }
      if (atual === null || atual === undefined) { descartados += 1; continue; }
      if (Array.isArray(atual)) transformados.push(...atual);
      else transformados.push(atual);
    } catch (erro) {
      if (pararNoErro) throw erro;
      erros.push({ etapa: 'transformar', indice, erro });
    }
  }

  const resultadoCarga = await carregar(transformados);
  const carregados = typeof resultadoCarga === 'number'
    ? resultadoCarga
    : transformados.length;

  return {
    extraidos: brutos.length,
    transformados: transformados.length,
    carregados,
    descartados,
    erros
  };
}

module.exports = { executarETL, transformarLote };
