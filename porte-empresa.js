'use strict';

// =====================================================
// PORTE DA EMPRESA + MODULOS AUTOMATICOS SEGMENTO x PORTE
// (Leandro, 2026-12-28: "Opcao porte MEI micro pequena grande
// maior 500 funcionarios" + "Segmento+porte modulos
// automaticos MEI1-2 micro4-5 pequena20")
//
// Categorias exatas da tela: MEI, Micro, Pequena, Grande,
// Acima de 500 funcionarios. Valores internos estaveis:
// mei, micro, pequena, grande, acima_500.
//
// Faixas (declaradas, sem buraco silencioso): as faixas
// antigas do primeiro acesso eram 1-2 / 3-5 / 6-500 /
// mais-500. O mapeamento novo reparte sem quebrar leitura
// antiga: MEI = 1-2, Micro = 3-5 (o 3 entra no Micro; o
// Leandro falou 4-5), Pequena = 6-20 (ate ~20), Grande =
// 21-500, Acima de 500 = mais-500. Faixa antiga "6-500"
// continua aceita na leitura, mas NAO vira porte sozinha
// (abrange Pequena e Grande) — empresa antiga sem porte
// mostra "nao informado" e escolhe quando quiser.
//
// Camadas de modulos automaticos (padrao de empresa nova /
// sugestao): essenciais do segmento sempre + camadas por
// porte sobre os modulos genericos de gestao. Modulo
// especifico do segmento (desconhecido desta tabela) entra
// em todo porte. Universais (site/bot/IA/integracoes) sao
// regra anterior e continuam sempre ativos — quem soma e
// o servidor, esta tabela nao os desliga.
//   MEI (1-2): enxuto — operacao do segmento + caixa/PDV/
//     agenda + financeiro basico + universais.
//   Micro (3-5): + equipe pequena (compras, CRM, ponto).
//   Pequena (6-20): + gestao (meeting, patrimonio,
//     transporte, integracao do segmento/iFood, eventos,
//     WMS, checklists/chamados).
//   Grande (21-500) e Acima de 500: padrao completo
//     pertinente + unidades (matriz/filial). Educacao fica
//     na lista branca da escola: sem unidades automatico.
// Porte NAO trava venda nem modulo: fora do padrao continua
// "(liberacao do administrador)" e modulo ja ativo de
// empresa existente nunca e removido ao trocar de porte
// (grandfather — quem garante e o servidor ao gravar).
// MEI aqui e porte/enquadramento: nao grava regime fiscal
// nem limite/DAS/DASN inventado; regime e parametros sao
// do usuario/contador (aviso na tela).
// =====================================================

const PORTES_EMPRESA = [
  { valor: 'mei', rotulo: 'MEI', faixa_funcionarios: '1-2', faixa_rotulo: '1 a 2 funcionários' },
  { valor: 'micro', rotulo: 'Micro', faixa_funcionarios: '3-5', faixa_rotulo: '3 a 5 funcionários' },
  { valor: 'pequena', rotulo: 'Pequena', faixa_funcionarios: '6-20', faixa_rotulo: '6 a 20 funcionários' },
  { valor: 'grande', rotulo: 'Grande', faixa_funcionarios: '21-500', faixa_rotulo: '21 a 500 funcionários' },
  { valor: 'acima_500', rotulo: 'Acima de 500 funcionários', faixa_funcionarios: 'mais-500', faixa_rotulo: 'Mais de 500 funcionários' }
];

const VALORES_PORTE = PORTES_EMPRESA.map(p => p.valor);

// Faixas aceitas (novas + antigas, leitura compativel).
const FAIXAS_FUNCIONARIOS = ['1-2', '3-5', '6-20', '21-500', '6-500', 'mais-500'];

function porteValido(valor) {
  return VALORES_PORTE.includes(String(valor || '').trim());
}

function infoPorte(valor) {
  return PORTES_EMPRESA.find(p => p.valor === String(valor || '').trim()) || null;
}

function faixaDoPorte(valor) {
  const info = infoPorte(valor);
  return info ? info.faixa_funcionarios : null;
}

// Porte sugerido por uma faixa ja gravada. "6-500" (antiga)
// e ambiguo entre Pequena e Grande: devolve null em vez de
// inventar porte para empresa existente.
function porteDaFaixa(faixa) {
  const f = String(faixa || '').trim();
  const info = PORTES_EMPRESA.find(p => p.faixa_funcionarios === f);
  return info ? info.valor : null;
}

function indicePorte(valor) {
  return VALORES_PORTE.indexOf(String(valor || '').trim());
}

// Porte minimo (indice) de cada modulo generico de gestao no
// padrao automatico. Modulo fora desta tabela = especifico
// do segmento (ou essencial) e entra em todo porte.
const PORTE_MINIMO_MODULO = {
  // Micro (equipe pequena): compras/estoque de equipe, CRM, ponto.
  compras: 1,
  crm: 1,
  'clientes-crm': 1,
  crm_leads: 1,
  ponto: 1,
  // Pequena (gestao): reunioes, patrimonio, transporte/entrega,
  // integracao do segmento, eventos e operacao avancada.
  meeting: 2,
  patrimonio: 2,
  transporte: 2,
  ifood: 2,
  eventos: 2,
  'estoque-wms': 2,
  checklists: 2,
  chamados: 2,
  // Grande/Acima de 500: matriz/filial no padrao pertinente.
  unidades: 3
};

// Padrao automatico segmento x porte a partir do padrao
// completo pertinente do segmento. Sem porte (empresa
// antiga / nao informado) devolve o completo, como hoje.
function modulosPadraoSegmentoPorte(padraoCompleto, segmento, porte) {
  const completo = [...new Set((Array.isArray(padraoCompleto) ? padraoCompleto : []).map(String))];
  const idx = indicePorte(porte);
  if (idx < 0) return completo;
  const camada = completo.filter(m => {
    const minimo = PORTE_MINIMO_MODULO[m];
    return minimo === undefined || idx >= minimo;
  });
  // Grande e Acima de 500: matriz/filial entra no padrao.
  // Educacao prevalece com a lista branca da escola.
  if (idx >= 3 && String(segmento || '') !== 'educacao' && !camada.includes('unidades')) {
    camada.push('unidades');
  }
  return camada;
}

// Resumo transparente por porte (tela mostra quantos/quais
// modulos entram automaticamente e o que cada camada soma).
function camadasPorPorte(padraoCompleto, segmento) {
  let anterior = [];
  return PORTES_EMPRESA.map(info => {
    const modulos = modulosPadraoSegmentoPorte(padraoCompleto, segmento, info.valor);
    const adiciona = modulos.filter(m => !anterior.includes(m));
    anterior = modulos;
    return {
      porte: info.valor,
      rotulo: info.rotulo,
      faixa_funcionarios: info.faixa_funcionarios,
      faixa_rotulo: info.faixa_rotulo,
      total_modulos: modulos.length,
      modulos,
      adiciona
    };
  });
}

module.exports = {
  PORTES_EMPRESA,
  VALORES_PORTE,
  FAIXAS_FUNCIONARIOS,
  PORTE_MINIMO_MODULO,
  porteValido,
  infoPorte,
  faixaDoPorte,
  porteDaFaixa,
  indicePorte,
  modulosPadraoSegmentoPorte,
  camadasPorPorte
};
