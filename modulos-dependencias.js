'use strict';
/* Dependencias entre modulos (regra do dono 17/12): modulo fiel as
   dependencias — liberar um modulo sem a dependencia dele da erro na
   operacao, entao o conjunto liberado tem que ser FECHADO: ticar um
   modulo puxa as dependencias (ex.: estoque puxa fornecedores e
   clientes; vendas puxa clientes, estoque e contas/banco p/ consulta
   e recebimento). Espelha DEPENDENCIAS_MODULOS do dashboard e
   DEPENDENCIAS_MODULOS_PRIMEIRO_ACESSO do servidor; ao mudar um,
   mudar os tres. */
const DEPENDENCIAS_MODULOS = {
  'pdv': ['caixa', 'estoque'], 'estoque': ['fornecedores', 'clientes'], 'vendas': ['clientes', 'estoque', 'contas'],
  'caixa': ['contas'], 'fluxo-caixa': ['financeiro', 'contas'],
  'boletos': ['contas', 'clientes'], 'notas-fiscais': ['vendas', 'clientes'],
  'notas': ['clientes'], 'crm': ['clientes'], 'clientes-crm': ['clientes'],
  'crm_leads': ['clientes-crm', 'clientes'], 'ponto': ['funcionarios'],
  'compras': ['estoque', 'contas', 'fornecedores'], 'estoque-wms': ['estoque'],
  'pedidos': ['clientes', 'estoque'], 'pedidos-site': ['clientes'],
  'ifood': ['pedidos-site', 'estoque'], 'comandas': ['pdv', 'estoque'],
  'comandas-mesas': ['comandas'], 'fichas-tecnicas': ['estoque'],
  'producao': ['fichas-tecnicas', 'estoque'], 'producao-controle': ['producao'],
  'ordens-servico': ['clientes', 'estoque'], 'eventos': ['clientes'],
  'transporte': ['clientes'],
  'seg-corporativa': ['seg-unidades', 'seg-monitoria'],
  'seg-monitoria': ['seg-unidades'], 'seg-bases': ['seg-unidades'],
  'seg-viaturas': ['seg-unidades'], 'seg-online': ['seg-unidades'],
  'seg-acompanhamento': ['seg-unidades', 'seg-online'],
  'seg-integracao': ['seg-unidades'], 'seg-contrassenha': ['seg-unidades'],
  'seg-panicos': ['seg-contrassenha', 'seg-unidades'],
  'seg-acesso-clientes': ['clientes', 'seg-unidades'],
  'seg-ronda-fixa': ['seg-unidades'], 'seg-ronda-temporaria': ['seg-unidades'],
  'seg-ronda-precaucoes': ['seg-unidades'],
  'seg-reclamacoes': ['clientes', 'seg-unidades'],
  'seg-visita-tecnica': ['seg-unidades'], 'seg-visita-comercial': ['seg-unidades'],
  'seg-instalacao': ['seg-unidades'], 'seg-troca-equipamento': ['seg-unidades'],
  'seg-recolhimento': ['seg-unidades'], 'seg-suporte-remoto': ['seg-unidades'],
  'ig-dizimos': ['ig-membros', 'contas'], 'ig-celulas': ['ig-membros'],
  'ig-agenda': ['agenda'], 'ig-escalas': ['ig-membros', 'ig-agenda'],
  'cond-taxas': ['cond-unidades', 'contas'], 'cond-portaria': ['cond-unidades'],
  'cond-areas': ['cond-unidades'], 'cond-assembleias': ['cond-unidades'],
  'cond-manutencao': ['cond-unidades', 'checklists'], 'cond-contratos': ['fornecedores', 'contas'],
  'imob-contratos': ['imob-imoveis', 'imob-pessoas'],
  'imob-alugueis': ['imob-contratos', 'contas'], 'imob-visitas': ['imob-imoveis', 'agenda'],
  'imob-comissoes': ['imob-contratos', 'contas', 'corretores'],
  'hosp-leitos': ['hosp-prontuario'], 'hosp-agenda': ['hosp-prontuario', 'agenda'],
  'far-validade': ['estoque'], 'ves-condicional': ['clientes', 'estoque'],
  'aco-cortes': ['estoque'], 'aco-camara-fria': ['estoque'], 'mer-validade': ['estoque'], 'mer-hortifruti': ['estoque'], 'pad-fornadas': ['producao'], 'pad-encomendas-bolos': ['clientes'], 'res-cardapio': ['fichas-tecnicas'], 'res-reservas': ['clientes', 'agenda'], 'aut-aplicacao': ['estoque'], 'aut-orcamentos': ['clientes', 'estoque'], 'pap-lista-escolar': ['clientes', 'estoque'], 'pap-copias': ['clientes'], 'ele-serie-garantia': ['clientes', 'estoque'], 'ele-assistencia': ['clientes', 'estoque'], 'mov-entregas-montagem': ['clientes', 'transporte'], 'mov-projetos': ['clientes'], 'piz-sabores': ['fichas-tecnicas'], 'piz-entregadores': ['transporte'], 'ger-servicos': ['clientes'], 'ger-encomendas': ['clientes', 'estoque'], 'logarm-seco': ['estoque','estoque-wms'], 'logarm-frio': ['estoque','estoque-wms'], 'logarm-anvisa': ['estoque','estoque-wms'], 'logarm-detran': ['transporte','frota','logistica'], 'logarm-simuladores': ['estoque','transporte','financeiro'], 'logarm-cobrancas': ['financeiro','contas','estoque','transporte']
};

function dependenciasDiretas(modulo) {
  return DEPENDENCIAS_MODULOS[String(modulo || '')] || [];
}
/* Fecha o conjunto: adiciona toda dependencia (transitiva) que
   estiver no universo permitido (sem universo, adiciona todas). */
function fecharDependencias(modulos, universo) {
  const resultado = new Set((modulos || []).map(String));
  let mudou = true;
  while (mudou) {
    mudou = false;
    [...resultado].forEach(modulo => dependenciasDiretas(modulo).forEach(dep => {
      if ((!universo || universo.includes(dep)) && !resultado.has(dep)) { resultado.add(dep); mudou = true; }
    }));
  }
  return [...resultado];
}
/* Quem depende (direto ou indireto) de um modulo: desmarcar a
   dependencia tem que desmarcar todos estes junto. */
function dependentesDe(modulo) {
  const alvo = String(modulo || '');
  const resultado = new Set();
  let mudou = true;
  while (mudou) {
    mudou = false;
    Object.entries(DEPENDENCIAS_MODULOS).forEach(([mod, deps]) => {
      if (mod !== alvo && !resultado.has(mod) && deps.some(d => d === alvo || resultado.has(d))) {
        resultado.add(mod); mudou = true;
      }
    });
  }
  return [...resultado];
}
/* Dependencias que faltam para o conjunto ser valido, considerando o
   que a empresa ja tem (padrao do segmento/universais em jaTem). */
function dependenciasFaltantes(modulos, jaTem) {
  /* So cobra dependencia do conjunto PEDIDO (fechado transitivo);
     modulo do padrao/universal em jaTem nao gera cobranca — senao
     revogar tudo (conjunto vazio) era recusado pelo padrao (17/12). */
  const conjunto = new Set([...(modulos || []).map(String), ...[...(jaTem || [])].map(String)]);
  return fecharDependencias(modulos || []).filter(dep => !conjunto.has(dep)).sort();
}
function conjuntoValido(modulos, jaTem) {
  return dependenciasFaltantes(modulos, jaTem).length === 0;
}
module.exports = { DEPENDENCIAS_MODULOS, dependenciasDiretas, fecharDependencias, dependentesDe, dependenciasFaltantes, conjuntoValido };
