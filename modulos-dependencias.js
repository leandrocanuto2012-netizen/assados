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
  'aco-cortes': ['estoque'], 'aco-camara-fria': ['estoque'], 'mer-validade': ['estoque'], 'mer-hortifruti': ['estoque'], 'pad-fornadas': ['producao'], 'pad-encomendas-bolos': ['clientes'], 'res-cardapio': ['fichas-tecnicas'], 'res-reservas': ['clientes', 'agenda'], 'aut-aplicacao': ['estoque'], 'aut-orcamentos': ['clientes', 'estoque'], 'pap-lista-escolar': ['clientes', 'estoque'], 'pap-copias': ['clientes'], 'ele-serie-garantia': ['clientes', 'estoque'], 'ele-assistencia': ['clientes', 'estoque'], 'mov-entregas-montagem': ['clientes', 'transporte'], 'mov-projetos': ['clientes'], 'piz-sabores': ['fichas-tecnicas'], 'piz-entregadores': ['transporte'], 'ger-servicos': ['clientes'], 'ger-encomendas': ['clientes', 'estoque'], 'logarm-seco': ['estoque','estoque-wms'], 'logarm-frio': ['estoque','estoque-wms'], 'logarm-anvisa': ['estoque','estoque-wms'], 'logarm-detran': ['transporte','frota','logistica'], 'logarm-simuladores': ['estoque','transporte','financeiro'], 'logarm-cobrancas': ['financeiro','contas','estoque','transporte'],
  'imob-cci-simulacao': ['imob-cci-clientes'],
  'imob-cci-esteira': ['imob-cci-clientes'],
  'imob-cci-documentos': ['imob-cci-clientes'],
  'imob-cci-comissao': ['imob-cci-esteira', 'contas'],
  'imob-cci-franq': ['imob-cci-esteira'],
  'imob-cci-simuladores': ['imob-cci-clientes'],
  'logarm-inventario': ['estoque', 'estoque-wms'],
  'logarm-etiquetas': ['estoque', 'estoque-wms'],
  'logarm-notas-movimentacao': ['estoque', 'notas-fiscais'],
  'logarm-conferencia-saida': ['estoque', 'estoque-wms', 'protocolo-entregas'],
  'logarm-faturamento-cliente': ['financeiro', 'contas', 'notas-fiscais', 'estoque', 'transporte'],
  'edu-matriculas': ['edu-alunos', 'edu-turmas'],
  'edu-notas': ['edu-alunos', 'edu-turmas'],
  'edu-frequencia': ['edu-alunos', 'edu-turmas'],
  'edu-mensalidades': ['edu-alunos', 'contas'],
  'edu-bolsas': ['edu-alunos', 'edu-mensalidades'],
  'edu-merenda': ['estoque'],
  'edu-transporte': ['frota'],
  'edu-documentos': ['edu-alunos'],
  'edu-conteudos': ['edu-turmas'],
  'edu-grade': ['edu-turmas'],
  'edu-biblioteca': ['edu-alunos'],
  'edu-prestacao-contas': ['contas'],
  'vet-pets': ['vet-tutores'],
  'vet-prontuario': ['vet-pets'],
  'vet-agenda': ['vet-pets', 'agenda'],
  'vet-vacinas': ['vet-pets'],
  'vet-internacao': ['vet-pets'],
  'vet-banho-tosa': ['vet-pets'],
  'locv-reservas': ['locv-frota', 'locv-locatarios'],
  'locv-contratos': ['locv-frota', 'locv-locatarios'],
  'locv-entrega-devolucao': ['locv-contratos'],
  'locv-vistorias': ['locv-frota'],
  'locv-multas': ['locv-frota'],
  'vendv-leads': ['vendv-estoque'],
  'vendv-propostas': ['vendv-estoque', 'vendv-clientes'],
  'vendv-financiamento': ['vendv-clientes'],
  'vendv-simuladores': ['vendv-estoque'],
  'vendv-vendas': ['vendv-estoque', 'vendv-clientes'],
  'vendv-documentos': ['vendv-estoque'],
  'ldep-categorias': ['ldep-departamentos'],
  'ldep-produtos': ['ldep-departamentos', 'ldep-categorias'],
  'ldep-estoque': ['ldep-produtos', 'estoque'],
  'ldep-precos-promocoes': ['ldep-produtos'],
  'ldep-vendas': ['ldep-clientes', 'caixa', 'pdv'],
  'ldep-provador-reserva': ['ldep-produtos', 'ldep-estoque'],
  'ldep-trocas': ['ldep-vendas'],
  'ldep-crediario': ['ldep-clientes', 'contas'],
  'ldep-encomendas': ['ldep-clientes', 'ldep-produtos'],
  'ldep-compras': ['ldep-fornecedores', 'compras'],
  'ldep-inventario': ['ldep-estoque'],
  'ldep-perdas': ['ldep-estoque'],
  'ldep-metas-comissoes': ['ldep-vendas'],
  'lav-veiculos': ['lav-clientes'],
  'lav-agenda': ['lav-clientes', 'lav-veiculos', 'lav-servicos', 'agenda'],
  'lav-patio': ['lav-veiculos'],
  'lav-ordens': ['lav-clientes', 'lav-veiculos', 'lav-servicos'],
  'lav-insumos': ['estoque'],
  'lav-consumo': ['lav-insumos', 'lav-ordens'],
  'lav-assinaturas': ['lav-clientes', 'contas'],
  'lav-vendas': ['lav-clientes', 'caixa', 'pdv'],
  'lav-comissoes': ['lav-vendas', 'contas'],
  'mec-veiculos': ['mec-clientes'],
  'mec-agenda': ['mec-clientes', 'mec-veiculos', 'agenda'],
  'mec-ordens': ['mec-clientes', 'mec-veiculos', 'mec-servicos'],
  'mec-pecas': ['estoque'],
  'mec-consumo': ['mec-pecas', 'mec-ordens'],
  'mec-compras': ['mec-fornecedores', 'compras', 'contas'],
  'mec-garantias': ['mec-ordens'],
  'mec-revisoes': ['mec-veiculos'],
  'mec-assinaturas': ['mec-clientes', 'contas'],
  'mec-vendas': ['mec-clientes', 'caixa', 'pdv'],
  'mec-comissoes': ['mec-vendas', 'contas'],
  'resort-tarifas': ['resort-unidades'],
  'resort-reservas': ['resort-unidades', 'resort-tarifas', 'resort-hospedes'],
  'resort-governanca': ['resort-unidades'],
  'resort-manutencao': ['resort-unidades'],
  'resort-consumos': ['resort-reservas'],
  'resort-eventos': ['resort-unidades'],
  'resort-fidelidade': ['resort-hospedes'],
  'resort-vendas': ['resort-hospedes', 'caixa', 'pdv'],
  'resort-comissoes': ['resort-vendas', 'contas'],
  'resort-leads': ['crm_leads'],
  'est-tarifas': ['est-vagas'],
  'est-veiculos': ['est-clientes'],
  'est-entrada-saida': ['est-vagas', 'est-tarifas', 'est-clientes'],
  'est-patio': ['est-entrada-saida'],
  'est-reservas': ['est-vagas', 'est-clientes'],
  'est-avarias': ['est-veiculos'],
  'est-mensalidades': ['est-clientes', 'contas'],
  'est-vendas': ['est-entrada-saida', 'caixa', 'pdv'],
  'est-comissoes': ['est-vendas', 'contas'],
  'est-leads': ['crm_leads'],
  'ff-cupons': ['ff-cardapio'],
  'ff-pedidos': ['ff-cardapio', 'ff-clientes'],
  'ff-drive-thru': ['ff-pedidos'],
  'ff-kds': ['ff-pedidos'],
  'ff-estoque': ['estoque'],
  'ff-ficha-tecnica': ['ff-cardapio', 'ff-estoque'],
  'ff-delivery': ['ff-pedidos', 'ff-entregadores'],
  'ff-fidelidade': ['ff-clientes'],
  'ff-vendas': ['ff-pedidos', 'caixa', 'pdv'],
  'ff-comissoes': ['ff-vendas', 'contas'],
  'ff-leads': ['crm_leads'],
  'motel-tarifas': ['motel-suites'],
  'motel-reservas': ['motel-suites', 'motel-tarifas', 'motel-clientes'],
  'motel-governanca': ['motel-suites'],
  'motel-manutencao': ['motel-suites'],
  'motel-consumos': ['motel-reservas'],
  'motel-eventos-adultos': ['motel-clientes'],
  'motel-fidelidade': ['motel-clientes'],
  'motel-vendas': ['motel-reservas', 'caixa', 'pdv'],
  'motel-comissoes': ['motel-vendas', 'contas'],
  'motel-leads': ['motel-suites'], 'acad-matriculas': ['acad-alunos','acad-planos'], 'acad-mensalidades': ['acad-matriculas','contas'], 'acad-aulas': ['acad-professores','agenda'], 'acad-treinos': ['acad-alunos','acad-professores'], 'acad-avaliacoes': ['acad-alunos','acad-professores'], 'acad-presencas': ['acad-alunos','acad-mensalidades'], 'acad-fidelidade': ['acad-alunos'], 'acad-vendas': ['acad-alunos','caixa','pdv'], 'acad-comissoes': ['acad-vendas','contas'], 'acad-leads': ['crm_leads'], 'posto-bombas':['posto-tanques'],'posto-bicos':['posto-bombas'],'posto-abastecimentos':['posto-bombas','posto-bicos','posto-precos','posto-clientes'],'posto-servicos':['posto-clientes'],'posto-conveniencia':['estoque'],'posto-vendas':['posto-conveniencia','posto-clientes','caixa','pdv'],'posto-convenios':['posto-clientes'],'posto-afericoes':['posto-bombas','posto-bicos'],'posto-perdas':['posto-tanques'],'posto-medicoes':['posto-tanques'],'posto-turnos':['posto-bombas','posto-abastecimentos'],'posto-faturamentos':['posto-clientes','posto-abastecimentos','contas'],'posto-fidelidade':['posto-clientes'],'posto-comissoes':['posto-abastecimentos','contas'],'posto-leads':['crm_leads'],'pet-pets':['pet-tutores'],'pet-compras':['pet-fornecedores','pet-produtos','compras','contas'],'pet-agenda':['pet-pets','pet-servicos','pet-profissionais','agenda'],'pet-creche-hotel':['pet-pets'],'pet-adestramento':['pet-pets'],'pet-taxi':['pet-pets'],'pet-assinaturas':['pet-tutores','pet-produtos','contas'],'pet-vacinas':['pet-pets'],'pet-fidelidade':['pet-tutores'],'pet-vendas':['pet-produtos','pet-tutores','caixa','pdv'],'pet-comissoes':['pet-agenda','contas'],'pet-leads':['crm_leads'],'sorv-cardapio':['sorv-sabores'],'sorv-compras':['sorv-fornecedores','sorv-insumos','compras','contas'],'sorv-receitas':['sorv-sabores','sorv-insumos'],'sorv-producao':['sorv-receitas','sorv-insumos','sorv-sabores'],'sorv-pedidos':['sorv-cardapio','sorv-clientes','sorv-cupons'],'sorv-taxas-delivery':['sorv-entregadores'],'sorv-encomendas':['sorv-clientes','contas'],'sorv-assinaturas':['sorv-clientes','contas'],'sorv-fidelidade':['sorv-clientes'],'sorv-cupons':['sorv-cardapio'],'sorv-vendas':['sorv-cardapio','sorv-clientes','caixa','pdv'],'sorv-comissoes':['sorv-pedidos','contas'],'sorv-temperaturas':['sorv-sabores'],'sorv-leads':['crm_leads'],'borr-veiculos':['borr-clientes'],'borr-agenda':['borr-clientes','borr-veiculos','borr-servicos','borr-boxes','agenda'],'borr-ordens':['borr-clientes','borr-veiculos','borr-servicos','borr-pneus','caixa','pdv'],'borr-garantias':['borr-clientes','borr-ordens'],'borr-descartes':['borr-pneus'],'borr-compras':['borr-fornecedores','borr-pneus','compras','contas'],'borr-assinaturas':['borr-clientes','contas'],'borr-fidelidade':['borr-clientes'],'borr-vendas':['borr-pneus','borr-servicos','borr-clientes','caixa','pdv'],'borr-comissoes':['borr-ordens','contas'],'borr-leads':['crm_leads'],'sac-produtos':['sac-bancas'],'sac-compras':['sac-fornecedores','sac-produtos','compras','contas'],'sac-perdas':['sac-produtos'],'sac-promocoes':['sac-produtos'],'sac-assinaturas':['sac-clientes','contas'],'sac-pedidos':['sac-produtos','sac-clientes','sac-promocoes','sac-taxas-delivery','caixa','pdv'],'sac-taxas-delivery':['sac-entregadores'],'sac-encomendas':['sac-clientes','contas'],'sac-fidelidade':['sac-clientes'],'sac-vendas':['sac-produtos','sac-clientes','caixa','pdv'],'sac-comissoes':['sac-pedidos','contas'],'sac-leads':['crm_leads'],'barb-agenda':['barb-clientes','barb-barbeiros','barb-servicos','agenda'],'barb-fila':['barb-clientes','barb-servicos'],'barb-assinaturas':['barb-clientes','contas'],'barb-fidelidade':['barb-clientes'],'barb-compras':['barb-fornecedores','barb-produtos','compras','contas'],'barb-vendas':['barb-produtos','barb-clientes','caixa','pdv'],'barb-comissoes':['barb-agenda','barb-vendas','contas'],'barb-sorteios':['barb-clientes'],'barb-participantes':['barb-sorteios','barb-clientes','barb-agenda','barb-assinaturas'],'barb-album':['barb-clientes','barb-figurinhas','barb-agenda','barb-assinaturas','barb-vendas'],'barb-trocas':['barb-album','barb-clientes','barb-figurinhas'],'barb-leads':['crm_leads'],'salao-agenda':['salao-clientes','salao-profissionais','salao-servicos','agenda'],'salao-fila':['salao-clientes','salao-servicos'],'salao-pacotes':['salao-clientes','contas'],'salao-assinaturas':['salao-clientes','contas'],'salao-fidelidade':['salao-clientes'],'salao-compras':['salao-fornecedores','salao-produtos','compras','contas'],'salao-vendas':['salao-produtos','salao-clientes','caixa','pdv'],'salao-comissoes':['salao-agenda','salao-vendas','contas'],'salao-leads':['crm_leads']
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
