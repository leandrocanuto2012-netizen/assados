'use strict';
/**
 * Camada central de permissões do ERP Assados.
 *
 * Responsabilidades:
 *  - exigir sessão válida em todas as APIs (com lista explícita de rotas públicas);
 *  - autorizar cada rota de acordo com o perfil/nível do funcionário;
 *  - isolar dados por filial e liberar visão consolidada apenas para matriz/admin;
 *  - registrar acessos negados para o administrador tratar incidentes.
 *
 * Nenhuma regra remove comportamento existente: rotas já protegidas continuam
 * com suas checagens internas (senha de administrador, etc.).
 */

const ROLES_ADMIN = new Set(['admin', 'adm', 'administrador', 'administrador geral']);

// Módulos comuns a qualquer funcionário autenticado (espelha o dashboard).
const MODULOS_COMUNS = ['dashboard', 'agenda', 'post-its', 'calculadora', 'ponto-usuario', 'meeting', 'minha-avaliacao', 'termometro-lideranca', 'configuracoes'];

// Módulos que SÓ o ADM vê (gerenciamento, bots, status, acessos e
// monitorias — definição do usuário, 2026-12-08). Nenhum papel e nenhum
// perfil personalizado libera estes módulos: o filtro é aplicado em
// modulosDoUsuario() e espelhado no front (MODULOS_SO_ADM em dashboard.html).
// 'seguranca' (Segurança/Pânico) fica fora de propósito: a política permite
// que qualquer funcionário autenticado acione o alerta da filial.
const MODULOS_SO_ADM = ['gerente', 'controle-matriz', 'folha_pagamento', 'bot-config', 'bot-celular', 'ia-vendas', 'meta-ia', 'auditoria', 'auditoria-exclusoes', 'suporte_tecnico', 'backup', 'admin', 'descontos-parceiros', 'caixas-adm', 'acesso-remoto', 'permissoes', 'assinatura', 'plataforma-empresas', 'admin-geral', 'conector-ia', 'notificacoes', 'clientes-sem-conta'];

// Perfis padrão (mesma matriz usada em public/dashboard.html).
// Caixa: SOMENTE Ponto e PDV. Atendente: PDV + consultar/cadastrar cliente
// (+ Ponto, para bater o ponto). Gerente: telas operacionais, sem os
// módulos só-de-ADM acima.
const MODULOS_IGREJAS = ['ig-membros','ig-dizimos','ig-celulas','ig-agenda','ig-escalas','ig-patrimonio'];
const MODULOS_CONDOMINIOS = ['cond-unidades','cond-taxas','cond-portaria','cond-areas','cond-assembleias','cond-manutencao','cond-contratos'];
const MODULOS_IMOBILIARIA = ['imob-imoveis','imob-pessoas','imob-contratos','imob-alugueis','imob-visitas','imob-comissoes',...['imob-cci-clientes','imob-cci-captacao','imob-cci-bancos','imob-cci-simulacao','imob-cci-esteira','imob-cci-documentos','imob-cci-comissao','imob-cci-franq','imob-cci-simuladores'],'imob-cci-area-cliente'];
const MODULOS_HOSPITAL = ['hosp-prontuario','hosp-leitos','hosp-agenda'];
const MODULOS_FARMACIA = ['far-receituario','far-validade'];
const MODULOS_VESTUARIO = ['ves-grade','ves-condicional'];
const MODULOS_ACOUGUE = ['aco-cortes', 'aco-camara-fria'];
const MODULOS_MERCEARIA = ['mer-validade', 'mer-hortifruti'];
const MODULOS_PADARIA = ['pad-fornadas', 'pad-encomendas-bolos'];
// Telas legadas da padaria (aba + estoques pad-*): nasceram na Casa de
// Assados e estavam hardcoded na lista do gerente generico, fora do
// mapa por segmento — o filtro de outro segmento nao as enxergava e o
// GERENTE de qualquer empresa (acougue, comercio geral...) recebia
// pad-* (82 telas, achado 2026-12-28). Registradas aqui, so entram na
// padaria (e na empresa 1 legada sem segmento, ver filtro abaixo).
const MODULOS_PADARIA_ESTOQUE = ['padaria', 'pad-estoque-cadastro', 'pad-estoque-geral', 'pad-estoque-balcao', 'pad-estoque-producao', 'pad-estoque-venda', 'pad-estoque-consumo', 'pad-estoque-almoxarifado'];
const MODULOS_RESTAURANTE = ['res-cardapio', 'res-reservas'];
const MODULOS_AUTOPECAS = ['aut-aplicacao', 'aut-orcamentos'];
const MODULOS_PAPELARIA = ['pap-lista-escolar', 'pap-copias'];
const MODULOS_ELETRONICOS = ['ele-serie-garantia', 'ele-assistencia'];
const MODULOS_MOVEIS = ['mov-entregas-montagem', 'mov-projetos'];
const MODULOS_PIZZARIA = ['piz-sabores', 'piz-entregadores'];
const MODULOS_GERAL = ['ger-servicos', 'ger-encomendas'];
const MODULOS_LOGISTICA_ARMAZENS = ['logarm-seco','logarm-frio','logarm-estoque-cliente','logarm-estoque-armazem','logarm-estoque-almoxarifado','logarm-estoque-manutencao','logarm-estoque-epis','logarm-estoque-limpeza','logarm-anvisa','logarm-detran','logarm-simuladores','logarm-cobrancas','logarm-inventario','logarm-etiquetas','logarm-notas-movimentacao','logarm-conferencia-saida','logarm-faturamento-cliente'];
// Operacional logistico (sem financeiro): quem opera armazem nao fatura.
const MODULOS_LOGARM_OPERACIONAL = ['logarm-seco','logarm-frio','logarm-estoque-cliente','logarm-estoque-armazem','logarm-estoque-almoxarifado','logarm-estoque-manutencao','logarm-estoque-epis','logarm-estoque-limpeza','logarm-anvisa','logarm-inventario','logarm-etiquetas','logarm-notas-movimentacao','logarm-conferencia-saida'];
const MODULOS_EDUCACAO = ['edu-diretoria','edu-configuracao','edu-matriculas','edu-alunos','edu-responsaveis','edu-turmas','edu-grade','edu-calendario','edu-documentos','edu-ocorrencias','edu-professor','edu-frequencia','edu-notas','edu-comunicacao','edu-conteudos','edu-biblioteca','edu-orientacao','edu-laboratorios','edu-aulas-diferenciadas','edu-merenda','edu-transporte','edu-mensalidades','edu-bolsas','edu-prestacao-contas','edu-area-aluno','edu-area-pais'];
const MODULOS_VETERINARIA = ['vet-tutores','vet-pets','vet-prontuario','vet-agenda','vet-vacinas','vet-internacao','vet-banho-tosa','vet-area-tutor'];
const MODULOS_LOCADORA = ['locv-locatarios','locv-frota','locv-reservas','locv-contratos','locv-entrega-devolucao','locv-vistorias','locv-multas','locv-area-cliente'];
const MODULOS_VENDEDORA = ['vendv-clientes','vendv-estoque','vendv-leads','vendv-propostas','vendv-financiamento','vendv-simuladores','vendv-vendas','vendv-documentos','vendv-area-cliente'];
const MODULOS_LOJA_DEPARTAMENTOS = ['ldep-departamentos','ldep-categorias','ldep-produtos','ldep-estoque','ldep-precos-promocoes','ldep-vendas','ldep-provador-reserva','ldep-trocas','ldep-crediario','ldep-encomendas','ldep-fornecedores','ldep-compras','ldep-inventario','ldep-perdas','ldep-metas-comissoes','ldep-clientes','ldep-area-cliente'];
const MODULOS_LAVA_CAR = ['lav-clientes','lav-veiculos','lav-servicos','lav-agenda','lav-patio','lav-ordens','lav-insumos','lav-consumo','lav-assinaturas','lav-vendas','lav-comissoes','lav-area-cliente'];
const MODULOS_MECANICA = ['mec-clientes','mec-veiculos','mec-servicos','mec-agenda','mec-ordens','mec-pecas','mec-consumo','mec-fornecedores','mec-compras','mec-garantias','mec-revisoes','mec-assinaturas','mec-vendas','mec-comissoes','mec-area-cliente'];
const MODULOS_RESORT = ['resort-unidades','resort-tarifas','resort-hospedes','resort-reservas','resort-governanca','resort-manutencao','resort-consumos','resort-eventos','resort-pacotes','resort-fidelidade','resort-vendas','resort-comissoes','resort-leads','resort-area-hospede'];
const MODULOS_ESTACIONAMENTO = ['est-vagas','est-tarifas','est-clientes','est-veiculos','est-entrada-saida','est-patio','est-reservas','est-convenios','est-avarias','est-objetos','est-mensalidades','est-vendas','est-comissoes','est-leads','est-area-cliente'];
const MODULOS_FAST_FOOD = ['ff-cardapio','ff-pedidos','ff-drive-thru','ff-kds','ff-clientes','ff-cupons','ff-estoque','ff-ficha-tecnica','ff-entregadores','ff-delivery','ff-fidelidade','ff-vendas','ff-comissoes','ff-leads','ff-area-cliente'];
const MODULOS_MOTEL = ['motel-suites','motel-tarifas','motel-clientes','motel-reservas','motel-governanca','motel-manutencao','motel-consumos','motel-eventos-adultos','motel-fidelidade','motel-vendas','motel-comissoes','motel-leads','motel-area-cliente'];
const MODULOS_ACADEMIA = ['acad-alunos','acad-planos','acad-matriculas','acad-mensalidades','acad-aulas','acad-professores','acad-treinos','acad-avaliacoes','acad-presencas','acad-fidelidade','acad-vendas','acad-comissoes','acad-leads','acad-area-aluno'];
const MODULOS_POSTO = ['posto-clientes','posto-tanques','posto-bombas','posto-bicos','posto-precos','posto-abastecimentos','posto-servicos','posto-conveniencia','posto-vendas','posto-convenios','posto-afericoes','posto-perdas','posto-medicoes','posto-turnos','posto-faturamentos','posto-fidelidade','posto-comissoes','posto-leads','posto-area-cliente'];
const MODULOS_PETSHOP = ['pet-tutores','pet-pets','pet-produtos','pet-fornecedores','pet-compras','pet-servicos','pet-profissionais','pet-agenda','pet-creche-hotel','pet-adestramento','pet-taxi','pet-assinaturas','pet-vacinas','pet-fidelidade','pet-vendas','pet-comissoes','pet-leads','pet-area-tutor'];
const MODULOS_SORVETERIA = ['sorv-clientes','sorv-sabores','sorv-cardapio','sorv-adicionais','sorv-insumos','sorv-fornecedores','sorv-compras','sorv-receitas','sorv-producao','sorv-pedidos','sorv-entregadores','sorv-taxas-delivery','sorv-encomendas','sorv-assinaturas','sorv-fidelidade','sorv-cupons','sorv-vendas','sorv-comissoes','sorv-temperaturas','sorv-leads','sorv-area-cliente'];
const MODULOS_BORRACHARIA = ['borr-clientes','borr-veiculos','borr-pneus','borr-servicos','borr-boxes','borr-agenda','borr-ordens','borr-garantias','borr-descartes','borr-fornecedores','borr-compras','borr-assinaturas','borr-fidelidade','borr-vendas','borr-comissoes','borr-leads','borr-area-cliente'];
const MODULOS_SACOLAO = ['sac-clientes','sac-produtos','sac-bancas','sac-fornecedores','sac-compras','sac-perdas','sac-promocoes','sac-assinaturas','sac-pedidos','sac-entregadores','sac-taxas-delivery','sac-encomendas','sac-fidelidade','sac-vendas','sac-comissoes','sac-leads','sac-area-cliente'];
const MODULOS_BARBEARIA = ['barb-clientes','barb-barbeiros','barb-servicos','barb-agenda','barb-fila','barb-assinaturas','barb-fidelidade','barb-produtos','barb-fornecedores','barb-compras','barb-vendas','barb-comissoes','barb-sorteios','barb-participantes','barb-figurinhas','barb-album','barb-trocas','barb-leads','barb-area-cliente'];
const MODULOS_SALAO = ['salao-clientes','salao-profissionais','salao-servicos','salao-agenda','salao-fila','salao-pacotes','salao-assinaturas','salao-fidelidade','salao-produtos','salao-fornecedores','salao-compras','salao-vendas','salao-comissoes','salao-leads','salao-area-cliente'];
const MODULOS_SEGMENTOS_NOVOS = [...MODULOS_SALAO, ...MODULOS_BARBEARIA, ...MODULOS_SACOLAO, ...MODULOS_BORRACHARIA, ...MODULOS_SORVETERIA, ...MODULOS_PETSHOP, ...MODULOS_POSTO, ...MODULOS_MOTEL, ...MODULOS_FAST_FOOD, ...MODULOS_ESTACIONAMENTO, ...MODULOS_RESORT, ...MODULOS_MECANICA, ...MODULOS_LAVA_CAR, ...MODULOS_LOJA_DEPARTAMENTOS, ...MODULOS_VENDEDORA, ...MODULOS_LOCADORA, ...MODULOS_VETERINARIA, ...MODULOS_EDUCACAO, ...MODULOS_IGREJAS, ...MODULOS_CONDOMINIOS, ...MODULOS_IMOBILIARIA, ...MODULOS_HOSPITAL, ...MODULOS_FARMACIA, ...MODULOS_VESTUARIO, ...MODULOS_ACOUGUE, ...MODULOS_MERCEARIA, ...MODULOS_PADARIA, ...MODULOS_RESTAURANTE, ...MODULOS_AUTOPECAS, ...MODULOS_PAPELARIA, ...MODULOS_ELETRONICOS, ...MODULOS_MOVEIS, ...MODULOS_PIZZARIA, ...MODULOS_GERAL, ...MODULOS_LOGISTICA_ARMAZENS];
const MODULOS_SEG_CORPORATIVA = ['seg-corporativa','seg-monitoria','seg-unidades','seg-bases','seg-viaturas','seg-online','seg-acompanhamento','seg-integracao','seg-contrassenha','seg-panicos','seg-acesso-clientes','seg-ronda-fixa','seg-ronda-temporaria','seg-ronda-precaucoes','seg-reclamacoes','seg-visita-tecnica','seg-visita-comercial','seg-instalacao','seg-troca-equipamento','seg-recolhimento','seg-suporte-remoto'];
// Modulos especificos de cada segmento (2026-12-26, vazamento achado
// pelo Leandro): financeiro/gerente genericos recebiam TODOS os
// segmentos (252/326 telas). Regra: tela de segmento so entra se for
// o segmento da empresa do usuario; generico acompanha o proprio
// segmento, nunca os outros.
const MODULOS_POR_SEGMENTO = {
  acougue: MODULOS_ACOUGUE, mercearia: MODULOS_MERCEARIA, padaria: [...MODULOS_PADARIA, ...MODULOS_PADARIA_ESTOQUE],
  restaurante: MODULOS_RESTAURANTE, vestuario: MODULOS_VESTUARIO, autopecas: MODULOS_AUTOPECAS,
  farmacia: MODULOS_FARMACIA, papelaria: MODULOS_PAPELARIA, eletronicos: MODULOS_ELETRONICOS,
  moveis: MODULOS_MOVEIS, pizzaria: MODULOS_PIZZARIA, hospital: MODULOS_HOSPITAL,
  seguranca_corporativa: MODULOS_SEG_CORPORATIVA, igrejas: MODULOS_IGREJAS,
  condominios: MODULOS_CONDOMINIOS, imobiliaria: MODULOS_IMOBILIARIA,
  logistica_armazens: MODULOS_LOGISTICA_ARMAZENS, educacao: MODULOS_EDUCACAO,
  veterinaria: MODULOS_VETERINARIA, locadora_veiculos: MODULOS_LOCADORA,
  vendedora_veiculos: MODULOS_VENDEDORA, loja_departamentos: MODULOS_LOJA_DEPARTAMENTOS,
  lava_car: MODULOS_LAVA_CAR, mecanica: MODULOS_MECANICA, resort: MODULOS_RESORT,
  estacionamento: MODULOS_ESTACIONAMENTO, fast_food: MODULOS_FAST_FOOD,
  motel: MODULOS_MOTEL, academia: MODULOS_ACADEMIA, posto_combustivel: MODULOS_POSTO, petshop: MODULOS_PETSHOP, sorveteria: MODULOS_SORVETERIA, borracharia: MODULOS_BORRACHARIA, sacolao: MODULOS_SACOLAO, barbearia: MODULOS_BARBEARIA, salao: MODULOS_SALAO, geral: MODULOS_GERAL
};
const TODOS_MODULOS_SEGMENTO = new Set(Object.values(MODULOS_POR_SEGMENTO).flat());
// Financeiro acompanha so o financeiro do proprio segmento (venda,
// comissao, mensalidade, crediario...), nao a operacao inteira.
const MODULOS_FINANCEIRO_SEGMENTO = {
  educacao: ['edu-mensalidades', 'edu-bolsas', 'edu-prestacao-contas'],
  locadora_veiculos: ['locv-contratos', 'locv-multas'],
  vendedora_veiculos: ['vendv-vendas', 'vendv-financiamento'],
  loja_departamentos: ['ldep-vendas', 'ldep-crediario', 'ldep-metas-comissoes', 'ldep-trocas'],
  lava_car: ['lav-vendas', 'lav-comissoes', 'lav-assinaturas'],
  mecanica: ['mec-vendas', 'mec-comissoes', 'mec-assinaturas'],
  resort: ['resort-vendas', 'resort-comissoes', 'resort-consumos'],
  estacionamento: ['est-vendas', 'est-comissoes', 'est-mensalidades'],
  fast_food: ['ff-vendas', 'ff-comissoes'],
  motel: ['motel-vendas', 'motel-comissoes', 'motel-consumos'],
  academia: ['acad-vendas', 'acad-comissoes', 'acad-mensalidades'],
  posto_combustivel: ['posto-vendas', 'posto-comissoes', 'posto-faturamentos', 'posto-precos', 'posto-convenios'],
  petshop: ['pet-vendas', 'pet-comissoes', 'pet-assinaturas', 'pet-compras'],
  sorveteria: ['sorv-vendas', 'sorv-comissoes', 'sorv-assinaturas', 'sorv-encomendas', 'sorv-compras', 'sorv-pedidos'],
  borracharia: ['borr-vendas', 'borr-comissoes', 'borr-assinaturas', 'borr-compras', 'borr-ordens'],
  sacolao: ['sac-vendas', 'sac-comissoes', 'sac-assinaturas', 'sac-encomendas', 'sac-compras', 'sac-pedidos'],
  barbearia: ['barb-vendas', 'barb-comissoes', 'barb-assinaturas', 'barb-compras', 'barb-agenda'],
  salao: ['salao-vendas', 'salao-comissoes', 'salao-assinaturas', 'salao-pacotes', 'salao-compras', 'salao-agenda'],
  imobiliaria: ['imob-alugueis', 'imob-comissoes', 'imob-contratos', 'imob-cci-comissao'],
  igrejas: ['ig-dizimos'],
  condominios: ['cond-taxas', 'cond-contratos'],
  logistica_armazens: ['logarm-cobrancas', 'logarm-faturamento-cliente']
};
function segmentoDoUsuario(usuario) {
  const seg = String((usuario && (usuario.empresa_segmento || usuario.segmento_empresa || usuario.segmento)) || '').trim();
  return MODULOS_POR_SEGMENTO[seg] ? seg : '';
}
function filtrarModulosOutroSegmento(modulos, usuario, roleLower) {
  const segmento = segmentoDoUsuario(usuario);
  // Empresa 1 (Casa de Assados, cliente atual) e legada sem segmento
  // salvo e e onde as telas pad-* nasceram: o gerente dela mantem a
  // padaria. Empresa nova sem segmento nao recebe tela de segmento.
  const legadoAssados = !segmento && Number(usuario && usuario.empresa_id) === 1 && roleLower !== 'financeiro';
  const proprios = new Set(legadoAssados ? MODULOS_POR_SEGMENTO.padaria
    : !segmento ? []
    : roleLower === 'financeiro' ? (MODULOS_FINANCEIRO_SEGMENTO[segmento] || [])
    : MODULOS_POR_SEGMENTO[segmento]);
  // Sem segmento conhecido: papel generico (financeiro/gerente/
  // supervisor) nao recebe tela de segmento nenhum; papel especifico
  // do segmento mantem as telas dele (a empresa dele e daquele ramo).
  const generico = ['financeiro', 'gerente', 'supervisor'].includes(roleLower);
  if (!segmento && !generico) return modulos;
  return modulos.filter(m => !TODOS_MODULOS_SEGMENTO.has(String(m)) || proprios.has(String(m)));
}

const MODULOS_POR_ROLE = {
  'diretor-escolar': [...MODULOS_EDUCACAO, 'estoque','compras','fornecedores','clientes','crm','agenda','eventos','patrimonio','relatorios','financeiro','contas','caixa','tesouraria','livro-diario','boletos','carteira-lca','funcionarios','cargos','ponto','folha-pagamento','recrutamento','configuracoes'],
  'coordenador-pedagogico': ['edu-diretoria','edu-matriculas','edu-alunos','edu-responsaveis','edu-turmas','edu-grade','edu-calendario','edu-documentos','edu-ocorrencias','edu-professor','edu-frequencia','edu-notas','edu-comunicacao','edu-conteudos','edu-biblioteca','edu-orientacao','edu-laboratorios','edu-aulas-diferenciadas','edu-merenda','edu-transporte','agenda','eventos','relatorios'],
  'secretaria-escolar': ['edu-matriculas','edu-alunos','edu-responsaveis','edu-turmas','edu-grade','edu-calendario','edu-documentos','edu-ocorrencias','edu-comunicacao','edu-conteudos','edu-biblioteca','edu-transporte','clientes','agenda','eventos','relatorios'],
  professor: ['edu-professor','edu-frequencia','edu-notas','edu-ocorrencias','edu-alunos','edu-turmas','edu-grade','edu-calendario','edu-comunicacao','edu-conteudos','edu-biblioteca','edu-laboratorios','edu-aulas-diferenciadas','agenda'],
  'auxiliar-escolar': ['edu-frequencia','edu-alunos','edu-turmas','edu-calendario','edu-merenda','edu-transporte','edu-comunicacao'],
  'orientador-educacional': ['edu-orientacao','edu-ocorrencias','edu-alunos','edu-responsaveis','edu-matriculas','edu-turmas','edu-frequencia','edu-notas','edu-comunicacao','edu-conteudos','edu-aulas-diferenciadas','edu-calendario','relatorios'],
  bibliotecario: ['edu-biblioteca','edu-alunos','edu-responsaveis','edu-turmas','edu-calendario','edu-comunicacao','edu-conteudos','estoque'],
  merendeira: ['edu-merenda','edu-calendario','edu-comunicacao','edu-conteudos','estoque'],
  'motorista-escolar': ['edu-transporte','edu-alunos','edu-turmas','edu-calendario','edu-comunicacao','edu-conteudos','transporte','frota'],
  aluno: ['edu-area-aluno'],
  responsavel: ['edu-area-pais'],
  'gerente-veterinaria': [...MODULOS_VETERINARIA, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  veterinario: [...MODULOS_VETERINARIA, 'estoque','compras','fornecedores','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  'auxiliar-veterinario': ['vet-pets','vet-prontuario','vet-agenda','vet-vacinas','vet-internacao','vet-banho-tosa','estoque','agenda','ponto-usuario'],
  'recepcionista-vet': ['vet-tutores','vet-pets','vet-agenda','vet-banho-tosa','agenda','contas','ponto-usuario'],
  'banhista-tosador': ['vet-banho-tosa','vet-pets','vet-agenda','ponto-usuario'],
  tutor: ['vet-area-tutor'],
  'gerente-locadora-veiculos': [...MODULOS_LOCADORA, 'estoque','compras','fornecedores','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  'atendente-locadora': ['locv-locatarios','locv-frota','locv-reservas','locv-contratos','locv-entrega-devolucao','locv-multas','agenda','contas','ponto-usuario'],
  'vistoriador-veiculos': ['locv-frota','locv-entrega-devolucao','locv-vistorias','ponto-usuario'],
  'cliente-locadora': ['locv-area-cliente'],
  'gerente-loja-veiculos': [...MODULOS_VENDEDORA, 'estoque','compras','fornecedores','agenda','patrimonio','relatorios','contas','financeiro','crm','clientes-crm','crm_leads','ponto'],
  'vendedor-veiculos': ['vendv-clientes','vendv-estoque','vendv-leads','vendv-propostas','vendv-simuladores','vendv-vendas','vendv-documentos','crm','clientes-crm','crm_leads','agenda','ponto-usuario'],
  'avaliador-veiculos': ['vendv-estoque','vendv-documentos','ponto-usuario'],
  'cliente-loja-veiculos': ['vendv-area-cliente'],
  'gerente-loja-departamentos': [...MODULOS_LOJA_DEPARTAMENTOS, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','metas','ponto'],
  'supervisor-departamento': [...MODULOS_LOJA_DEPARTAMENTOS.filter(m=>m!=='ldep-area-cliente'), 'caixa','pdv','vendas','estoque','clientes','agenda','metas','ponto-usuario'],
  'vendedor-departamentos': ['ldep-clientes','ldep-produtos','ldep-estoque','ldep-precos-promocoes','ldep-vendas','ldep-provador-reserva','ldep-trocas','ldep-encomendas','ldep-metas-comissoes','pdv-usuario','caixa','vendas','clientes','crm','clientes-crm','crm_leads','agenda','ponto-usuario'],
  'caixa-loja-departamentos': ['ldep-vendas','ldep-trocas','ldep-crediario','ldep-encomendas','ldep-clientes','pdv-usuario','caixa','vendas','clientes','ponto-usuario'],
  'estoquista-departamentos': ['ldep-departamentos','ldep-categorias','ldep-produtos','ldep-estoque','ldep-fornecedores','ldep-compras','ldep-inventario','ldep-perdas','estoque','compras','fornecedores','ponto-usuario'],
  'crediarista-loja': ['ldep-clientes','ldep-crediario','ldep-vendas','clientes','contas','agenda','ponto-usuario'],
  'cliente-loja-departamentos': ['ldep-area-cliente'],
  'gerente-lava-car': [...MODULOS_LAVA_CAR, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  'atendente-lava-car': ['lav-clientes','lav-veiculos','lav-servicos','lav-agenda','lav-patio','lav-ordens','lav-assinaturas','lav-vendas','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  lavador: ['lav-patio','lav-ordens','lav-consumo','lav-agenda','ponto-usuario'],
  'caixa-lava-car': ['lav-vendas','lav-assinaturas','lav-clientes','lav-ordens','pdv-usuario','caixa','vendas','clientes','ponto-usuario'],
  'cliente-lava-car': ['lav-area-cliente'],
  'gerente-mecanica': [...MODULOS_MECANICA, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  'atendente-mecanica': ['mec-clientes','mec-veiculos','mec-servicos','mec-agenda','mec-ordens','mec-garantias','mec-revisoes','mec-assinaturas','mec-vendas','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  mecanico: ['mec-agenda','mec-ordens','mec-consumo','mec-pecas','mec-garantias','mec-revisoes','ponto-usuario'],
  'auxiliar-mecanica': ['mec-ordens','mec-consumo','mec-pecas','ponto-usuario'],
  'caixa-mecanica': ['mec-vendas','mec-assinaturas','mec-clientes','mec-ordens','pdv-usuario','caixa','vendas','clientes','ponto-usuario'],
  'cliente-mecanica': ['mec-area-cliente'],
  'gerente-resort': [...MODULOS_RESORT, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  'recepcao-resort': ['resort-unidades','resort-tarifas','resort-hospedes','resort-reservas','resort-consumos','resort-eventos','resort-pacotes','resort-fidelidade','resort-vendas','resort-leads','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  governanta: ['resort-governanca','resort-unidades','resort-manutencao','resort-reservas','motel-governanca','motel-suites','motel-manutencao','motel-reservas','ponto-usuario'],
  camareira: ['resort-governanca','motel-governanca','ponto-usuario'],
  concierge: ['resort-consumos','resort-eventos','resort-reservas','resort-hospedes','agenda','ponto-usuario'],
  'caixa-resort': ['resort-vendas','resort-consumos','resort-hospedes','resort-reservas','pdv-usuario','caixa','vendas','clientes','ponto-usuario'],
  'hospede-resort': ['resort-area-hospede'],
  'gerente-motel': [...MODULOS_MOTEL, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  'recepcao-motel': ['motel-suites','motel-tarifas','motel-clientes','motel-reservas','motel-consumos','motel-eventos-adultos','motel-fidelidade','motel-vendas','motel-leads','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  'caixa-motel': ['motel-vendas','motel-consumos','motel-clientes','motel-reservas','pdv-usuario','caixa','vendas','clientes','ponto-usuario'],
  'cliente-motel': ['motel-area-cliente'],
  'gerente-academia': [...MODULOS_ACADEMIA, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  'recepcionista-academia': ['acad-alunos','acad-planos','acad-matriculas','acad-mensalidades','acad-presencas','acad-fidelidade','acad-vendas','acad-leads','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  'professor-academia': ['acad-alunos','acad-aulas','acad-treinos','acad-avaliacoes','acad-presencas','agenda','ponto-usuario'],
  'personal-academia': ['acad-alunos','acad-treinos','acad-avaliacoes','acad-presencas','agenda','ponto-usuario'],
  'caixa-academia': ['acad-mensalidades','acad-vendas','acad-fidelidade','acad-alunos','pdv-usuario','caixa','vendas','clientes','ponto-usuario'],
  'aluno-academia': ['acad-area-aluno'],
  'gerente-posto': [...MODULOS_POSTO, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  frentista: ['posto-abastecimentos','posto-servicos','posto-turnos','posto-clientes','posto-precos','posto-bombas','posto-bicos','posto-fidelidade','agenda','ponto-usuario'],
  'caixa-posto': ['posto-vendas','posto-faturamentos','posto-fidelidade','posto-clientes','posto-abastecimentos','posto-precos','posto-convenios','pdv-usuario','caixa','vendas','clientes','ponto-usuario'],
  'atendente-conveniencia': ['posto-conveniencia','posto-vendas','posto-servicos','posto-clientes','posto-fidelidade','posto-precos','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  'estoquista-posto': ['posto-tanques','posto-bombas','posto-bicos','posto-conveniencia','posto-perdas','posto-medicoes','posto-afericoes','estoque','compras','fornecedores','ponto-usuario'],
  'cliente-posto': ['posto-area-cliente'],
  'gerente-petshop': [...MODULOS_PETSHOP, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  'atendente-petshop': ['pet-tutores','pet-pets','pet-agenda','pet-creche-hotel','pet-adestramento','pet-taxi','pet-assinaturas','pet-vacinas','pet-fidelidade','pet-vendas','pet-produtos','pet-servicos','pet-leads','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  'banhista-petshop': ['pet-agenda','pet-pets','pet-servicos','agenda','ponto-usuario'],
  'tosador-petshop': ['pet-agenda','pet-pets','pet-servicos','agenda','ponto-usuario'],
  'caixa-petshop': ['pet-vendas','pet-assinaturas','pet-fidelidade','pet-tutores','pet-pets','pet-agenda','pet-produtos','pdv-usuario','caixa','vendas','clientes','ponto-usuario'],
  'estoquista-petshop': ['pet-produtos','pet-fornecedores','pet-compras','estoque','compras','fornecedores','ponto-usuario'],
  'tutor-petshop': ['pet-area-tutor'],
  'gerente-sorveteria': [...MODULOS_SORVETERIA, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ifood','comandas','ponto'],
  'atendente-sorveteria': ['sorv-clientes','sorv-sabores','sorv-cardapio','sorv-adicionais','sorv-pedidos','sorv-encomendas','sorv-assinaturas','sorv-fidelidade','sorv-cupons','sorv-vendas','sorv-leads','sorv-temperaturas','pdv-usuario','caixa','vendas','comandas','clientes','agenda','ponto-usuario'],
  sorveteiro: ['sorv-sabores','sorv-cardapio','sorv-receitas','sorv-producao','sorv-pedidos','sorv-temperaturas','estoque','ponto-usuario'],
  'producao-sorveteria': ['sorv-sabores','sorv-insumos','sorv-receitas','sorv-producao','sorv-temperaturas','estoque','ponto-usuario'],
  'caixa-sorveteria': ['sorv-clientes','sorv-cardapio','sorv-pedidos','sorv-encomendas','sorv-assinaturas','sorv-fidelidade','sorv-cupons','sorv-vendas','pdv-usuario','caixa','vendas','comandas','clientes','ponto-usuario'],
  'entregador-sorveteria': ['sorv-pedidos','sorv-entregadores','sorv-taxas-delivery','ponto-usuario'],
  'estoquista-sorveteria': ['sorv-sabores','sorv-adicionais','sorv-insumos','sorv-fornecedores','sorv-compras','sorv-temperaturas','estoque','compras','fornecedores','ponto-usuario'],
  'cliente-sorveteria': ['sorv-area-cliente'],
  'gerente-borracharia': [...MODULOS_BORRACHARIA, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  'atendente-borracharia': ['borr-clientes','borr-veiculos','borr-pneus','borr-servicos','borr-boxes','borr-agenda','borr-ordens','borr-garantias','borr-assinaturas','borr-fidelidade','borr-vendas','borr-leads','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  borracheiro: ['borr-veiculos','borr-pneus','borr-servicos','borr-boxes','borr-agenda','borr-ordens','borr-garantias','borr-descartes','estoque','ponto-usuario'],
  alinhador: ['borr-veiculos','borr-servicos','borr-boxes','borr-agenda','borr-ordens','borr-garantias','ponto-usuario'],
  'caixa-borracharia': ['borr-clientes','borr-veiculos','borr-pneus','borr-servicos','borr-agenda','borr-ordens','borr-assinaturas','borr-fidelidade','borr-vendas','pdv-usuario','caixa','vendas','clientes','ponto-usuario'],
  'estoquista-borracharia': ['borr-pneus','borr-fornecedores','borr-compras','borr-descartes','estoque','compras','fornecedores','ponto-usuario'],
  'cliente-borracharia': ['borr-area-cliente'],
  'gerente-sacolao': [...MODULOS_SACOLAO, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto','ifood'],
  'atendente-sacolao': ['sac-clientes','sac-produtos','sac-bancas','sac-promocoes','sac-assinaturas','sac-pedidos','sac-taxas-delivery','sac-encomendas','sac-fidelidade','sac-vendas','sac-leads','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  repositor: ['sac-produtos','sac-bancas','sac-perdas','sac-promocoes','sac-pedidos','estoque','ponto-usuario'],
  'caixa-sacolao': ['sac-clientes','sac-produtos','sac-promocoes','sac-assinaturas','sac-pedidos','sac-encomendas','sac-fidelidade','sac-vendas','pdv-usuario','caixa','vendas','clientes','ponto-usuario'],
  'entregador-sacolao': ['sac-pedidos','sac-taxas-delivery','ponto-usuario'],
  'estoquista-sacolao': ['sac-produtos','sac-bancas','sac-fornecedores','sac-compras','sac-perdas','estoque','compras','fornecedores','ponto-usuario'],
  'cliente-sacolao': ['sac-area-cliente'],
  'gerente-barbearia': [...MODULOS_BARBEARIA, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  barbeiro: ['barb-clientes','barb-barbeiros','barb-servicos','barb-agenda','barb-fila','barb-fidelidade','barb-sorteios','barb-figurinhas','agenda','clientes','ponto-usuario'],
  'atendente-barbearia': ['barb-clientes','barb-barbeiros','barb-servicos','barb-agenda','barb-fila','barb-assinaturas','barb-fidelidade','barb-produtos','barb-vendas','barb-sorteios','barb-participantes','barb-figurinhas','barb-album','barb-trocas','barb-leads','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  'caixa-barbearia': ['barb-clientes','barb-servicos','barb-agenda','barb-fila','barb-assinaturas','barb-fidelidade','barb-produtos','barb-vendas','barb-sorteios','barb-participantes','barb-album','pdv-usuario','caixa','vendas','clientes','ponto-usuario'],
  'estoquista-barbearia': ['barb-produtos','barb-fornecedores','barb-compras','estoque','compras','fornecedores','ponto-usuario'],
  'cliente-barbearia': ['barb-area-cliente'],
  'gerente-salao': [...MODULOS_SALAO, 'caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  cabeleireiro: ['salao-clientes','salao-profissionais','salao-servicos','salao-agenda','salao-fila','salao-fidelidade','agenda','clientes','ponto-usuario'],
  manicure: ['salao-clientes','salao-profissionais','salao-servicos','salao-agenda','salao-fila','salao-fidelidade','agenda','clientes','ponto-usuario'],
  esteticista: ['salao-clientes','salao-profissionais','salao-servicos','salao-agenda','salao-fila','salao-fidelidade','agenda','clientes','ponto-usuario'],
  'atendente-salao': ['salao-clientes','salao-profissionais','salao-servicos','salao-agenda','salao-fila','salao-pacotes','salao-assinaturas','salao-fidelidade','salao-produtos','salao-vendas','salao-leads','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  'caixa-salao': ['salao-clientes','salao-servicos','salao-agenda','salao-fila','salao-pacotes','salao-assinaturas','salao-fidelidade','salao-produtos','salao-vendas','pdv-usuario','caixa','vendas','clientes','ponto-usuario'],
  'estoquista-salao': ['salao-produtos','salao-fornecedores','salao-compras','estoque','compras','fornecedores','ponto-usuario'],
  'cliente-salao': ['salao-area-cliente'],
  'gerente-estacionamento': ['est-vagas','est-tarifas','est-clientes','est-veiculos','est-entrada-saida','est-patio','est-reservas','est-convenios','est-avarias','est-objetos','est-mensalidades','est-vendas','est-comissoes','est-leads','caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  'operador-estacionamento': ['est-vagas','est-tarifas','est-clientes','est-veiculos','est-entrada-saida','est-patio','est-reservas','est-convenios','est-avarias','est-objetos','est-mensalidades','est-vendas','est-leads','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  'manobrista': ['est-vagas','est-veiculos','est-entrada-saida','est-patio','est-avarias','est-objetos','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  'caixa-estacionamento': ['est-clientes','est-entrada-saida','est-patio','est-mensalidades','est-vendas','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  'cliente-estacionamento': ['est-area-cliente'],
  'gerente-fast-food': ['ff-cardapio','ff-pedidos','ff-drive-thru','ff-kds','ff-clientes','ff-cupons','ff-estoque','ff-ficha-tecnica','ff-entregadores','ff-delivery','ff-fidelidade','ff-vendas','ff-comissoes','ff-leads','caixa','pdv','vendas','estoque','compras','fornecedores','clientes','crm','clientes-crm','crm_leads','agenda','patrimonio','relatorios','contas','financeiro','ponto'],
  'atendente-drive-thru': ['ff-cardapio','ff-pedidos','ff-drive-thru','ff-clientes','ff-cupons','ff-delivery','ff-fidelidade','ff-vendas','ff-leads','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  'operador-cozinha': ['ff-cardapio','ff-pedidos','ff-drive-thru','ff-kds','ff-estoque','ff-ficha-tecnica','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  'caixa-fast-food': ['ff-cardapio','ff-pedidos','ff-clientes','ff-cupons','ff-fidelidade','ff-vendas','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  'entregador-fast-food': ['ff-pedidos','ff-entregadores','ff-delivery','pdv-usuario','caixa','vendas','clientes','agenda','ponto-usuario'],
  'cliente-fast-food': ['ff-area-cliente'],
  'corretor-credito-imobiliario': [...MODULOS_IMOBILIARIA, 'corretores','clientes','crm','clientes-crm','crm_leads','contas','financeiro','agenda','ponto-usuario'],
  'analista-credito-imobiliario': ['imob-cci-clientes','imob-cci-bancos','imob-cci-simulacao','imob-cci-esteira','imob-cci-documentos','imob-cci-franq','imob-cci-simuladores','agenda','ponto-usuario'],
  'cliente-credito-imobiliario': ['imob-cci-area-cliente'],
  operador: ['pdv-usuario', 'caixa', 'ponto-usuario'],
  producao: ['fichas-tecnicas', 'ordens-servico', 'producao', 'estoque'],
  'produção': ['fichas-tecnicas', 'ordens-servico', 'producao', 'estoque'],
  caixa: ['pdv-usuario', 'caixa', 'ponto-usuario', 'pedidos-site'],
  vendedor: ['pdv-usuario', 'caixa', 'vendas', 'comandas', 'clientes', 'pedidos-site', 'atendimento', 'crm', 'clientes-crm', 'crm_leads'],
  atendente: ['pdv-usuario', 'caixa', 'clientes', 'ponto-usuario'],
  financeiro: ['gestao-inteligente', 'contas', 'tesouraria', 'tesouraria-bancos', 'fluxo-caixa', 'conciliacao', 'boletos', 'notas-fiscais', 'notas', 'carteira', 'financeiro-integracoes', 'integracoes', 'uber', 'ifood', 'vendas', 'pedidos-site', 'gestao-sap', 'financeiro'],
  rh: ['funcionarios', 'cargos', 'ponto', 'ferias', 'holerites', 'rescisao', 'documentos-rh', 'checklists', 'rh-folha'],
  supervisor: [...MODULOS_SEG_CORPORATIVA, 'caixa', 'vendas', 'comandas', 'clientes', 'produtos', 'fornecedores', 'compras', 'devolucoes', 'estoque', 'ponto', 'checklists', 'logistica', 'chamados', 'pedidos-site', 'crm', 'clientes-crm', 'crm_leads'],
  gerente: ['gestao-inteligente', 'caixa', 'pdv-emergencial', 'configuracao-pdv', 'produtos', 'clientes', 'fornecedores', 'funcionarios', 'cargos', 'unidades', 'patrimonio', 'imoveis', 'fichas-tecnicas', 'ordens-servico', 'producao', 'vendas', 'comandas', 'pedidos-site', 'site-config', 'site-stats', 'site-clientes', 'site-pedidos', 'site-eventos', 'atendimento', 'eventos', 'estoque', 'compras', 'devolucoes', 'contas', 'tesouraria', 'notas-fiscais', 'boletos', 'ifood', 'uber', 'integracoes', 'metas', 'autorizacoes', 'ponto', 'ferias', 'holerites', 'rescisao', 'documentos-rh', 'rh-folha', 'logistica', 'checklists', 'chamados', 'protocolo-entregas', 'crm', 'clientes-crm', 'crm_leads', 'gestao-sap', 'financeiro', 'padaria', 'pad-estoque-cadastro', 'pad-estoque-geral', 'pad-estoque-balcao', 'pad-estoque-producao', 'pad-estoque-venda', 'movimentos', 'estoque-wms', 'producao-controle', 'comandas-mesas', 'pedidos', 'tesouraria-bancos', 'notas', 'pdv', 'frota', 'fluxo-caixa', 'conciliacao', 'carteira', 'financeiro-integracoes'],
  vigilante: ['ponto-usuario', 'seg-monitoria', 'seg-online', 'seg-panicos', 'seg-ronda-fixa', 'seg-ronda-temporaria', 'seg-ronda-precaucoes'],
  'lider-posto': [...MODULOS_SEG_CORPORATIVA, 'ponto', 'checklists', 'chamados'],
  'supervisor-seguranca': [...MODULOS_SEG_CORPORATIVA, 'ponto', 'checklists', 'chamados', 'logistica', 'crm', 'clientes-crm', 'crm_leads'],
  'coordenador-operacional': [...MODULOS_SEG_CORPORATIVA, 'funcionarios', 'cargos', 'ponto', 'checklists', 'chamados', 'logistica', 'crm', 'clientes-crm', 'crm_leads', 'contas'],
  // Segmentos novos (2026-12-16): mesmo padrão fechado — cada cargo só
  // enxerga os módulos do seu segmento/fluxo; financeiro/gerente/ADM
  // acompanham como nos demais segmentos.
  pastor: [...MODULOS_IGREJAS, 'clientes', 'crm', 'clientes-crm', 'agenda', 'eventos', 'ponto', 'checklists'],
  'secretaria-igreja': ['ig-membros', 'ig-celulas', 'ig-agenda', 'ig-escalas', 'clientes', 'agenda', 'ponto-usuario'],
  'tesoureiro-igreja': ['ig-dizimos', 'ig-membros', 'contas', 'financeiro', 'fluxo-caixa', 'boletos', 'ponto-usuario'],
  'lider-ministerio': ['ig-membros', 'ig-celulas', 'ig-agenda', 'ig-escalas', 'agenda', 'ponto-usuario'],
  sindico: [...MODULOS_CONDOMINIOS, 'clientes', 'contas', 'financeiro', 'fornecedores', 'agenda', 'checklists', 'chamados', 'ponto'],
  'administrador-condominio': [...MODULOS_CONDOMINIOS, 'clientes', 'contas', 'boletos', 'fornecedores', 'agenda', 'ponto-usuario'],
  porteiro: ['cond-portaria', 'cond-unidades', 'cond-areas', 'ponto-usuario'],
  zelador: ['cond-manutencao', 'cond-areas', 'cond-unidades', 'checklists', 'chamados', 'ponto-usuario'],
  'operador-logistico': [...MODULOS_LOGARM_OPERACIONAL, 'logarm-detran', 'logarm-simuladores', 'estoque', 'estoque-wms', 'compras', 'fornecedores', 'transporte', 'logistica', 'frota', 'protocolo-entregas', 'checklists', 'chamados', 'clientes', 'ponto-usuario'],
  conferente: [...MODULOS_LOGARM_OPERACIONAL, 'estoque', 'estoque-wms', 'checklists', 'protocolo-entregas', 'ponto-usuario'],
  'encarregado-logistica': [...MODULOS_LOGARM_OPERACIONAL, 'logarm-detran', 'estoque', 'estoque-wms', 'transporte', 'logistica', 'frota', 'protocolo-entregas', 'checklists', 'chamados', 'clientes', 'ponto', 'ponto-usuario'],
  'auxiliar-logistica': ['logarm-seco','logarm-frio','logarm-estoque-cliente','logarm-estoque-armazem','logarm-estoque-almoxarifado','logarm-estoque-manutencao','logarm-estoque-epis','logarm-estoque-limpeza','logarm-etiquetas','logarm-conferencia-saida','estoque','estoque-wms','checklists','protocolo-entregas','ponto-usuario'],
  motorista: ['logarm-detran', 'logistica', 'frota', 'transporte', 'protocolo-entregas', 'checklists', 'chamados', 'ponto-usuario'],
  'gerente-locacao': [...MODULOS_IMOBILIARIA, 'corretores', 'clientes', 'crm', 'clientes-crm', 'crm_leads', 'contas', 'financeiro', 'agenda', 'ponto', 'pedidos-site', 'site-config', 'site-stats', 'site-clientes', 'site-pedidos', 'site-eventos'],
  'corretor-imobiliario': ['imob-imoveis', 'imob-pessoas', 'imob-visitas', 'imob-cci-clientes','imob-cci-captacao','imob-cci-simulacao','imob-cci-esteira','imob-cci-documentos','imob-cci-franq','imob-cci-simuladores', 'clientes', 'crm', 'clientes-crm', 'agenda', 'ponto-usuario'],
  'assistente-locacao': ['imob-imoveis', 'imob-pessoas', 'imob-contratos', 'imob-visitas', 'imob-cci-captacao','imob-cci-esteira','imob-cci-documentos', 'clientes', 'agenda', 'ponto-usuario'],
  // Panificadora/confeitaria: balcão atende comanda; caixa finaliza
  // venda e abre/fecha caixa (atende balcão em emergência).
  // Segmentos antigos + estoquista (2026-12-26, usuarios pre-cadastrados
  // por funcao): cada funcao so as telas dela; financeiro/gerente/ADM
  // acompanham como nos demais segmentos.
  estoquista: ['estoque', 'produtos', 'compras', 'fornecedores', 'devolucoes', 'ponto-usuario'],
  acougueiro: [...MODULOS_ACOUGUE, 'producao', 'fichas-tecnicas', 'estoque', 'ponto-usuario'],
  'atendente-acougue': [...MODULOS_ACOUGUE, 'comandas', 'clientes', 'pdv-usuario', 'caixa', 'vendas', 'ponto-usuario'],
  repositor: [...MODULOS_MERCEARIA, 'estoque', 'produtos', 'ponto-usuario'],
  garcom: [...MODULOS_RESTAURANTE, 'comandas', 'clientes', 'agenda', 'ponto-usuario'],
  cozinheiro: [...MODULOS_RESTAURANTE, 'producao', 'fichas-tecnicas', 'estoque', 'ponto-usuario'],
  pizzaiolo: [...MODULOS_PIZZARIA, 'producao', 'fichas-tecnicas', 'estoque', 'ponto-usuario'],
  'entregador-pizzaria': [...MODULOS_PIZZARIA, 'pedidos-site', 'clientes', 'ponto-usuario'],
  'vendedor-vestuario': [...MODULOS_VESTUARIO, 'pdv-usuario', 'caixa', 'vendas', 'clientes', 'crm', 'clientes-crm', 'crm_leads', 'estoque', 'ponto-usuario'],
  farmaceutico: [...MODULOS_FARMACIA, 'estoque', 'compras', 'fornecedores', 'clientes', 'relatorios', 'ponto'],
  'balconista-farmacia': [...MODULOS_FARMACIA, 'pdv-usuario', 'caixa', 'vendas', 'clientes', 'estoque', 'ponto-usuario'],
  'atendente-papelaria': [...MODULOS_PAPELARIA, 'pdv-usuario', 'caixa', 'vendas', 'clientes', 'ponto-usuario'],
  'tecnico-eletronicos': [...MODULOS_ELETRONICOS, 'ordens-servico', 'estoque', 'clientes', 'ponto-usuario'],
  'projetista-moveis': [...MODULOS_MOVEIS, 'clientes', 'crm', 'clientes-crm', 'crm_leads', 'agenda', 'ponto-usuario'],
  'montador-moveis': [...MODULOS_MOVEIS, 'estoque', 'ponto-usuario'],
  'vendedor-autopecas': [...MODULOS_AUTOPECAS, 'pdv-usuario', 'caixa', 'vendas', 'clientes', 'crm', 'clientes-crm', 'crm_leads', 'estoque', 'ponto-usuario'],
  'diretor-clinico': [...MODULOS_HOSPITAL, 'estoque', 'compras', 'fornecedores', 'agenda', 'patrimonio', 'relatorios', 'contas', 'financeiro', 'funcionarios', 'cargos', 'ponto'],
  medico: [...MODULOS_HOSPITAL, 'agenda', 'estoque', 'ponto-usuario'],
  enfermeiro: [...MODULOS_HOSPITAL, 'agenda', 'estoque', 'ponto-usuario'],
  'recepcionista-hospital': ['hosp-agenda', 'hosp-leitos', 'agenda', 'clientes', 'contas', 'ponto-usuario'],
  atendente_balcao: [...MODULOS_PADARIA, 'comandas', 'producao', 'clientes', 'ponto-usuario'],
  atendente_caixa: [...MODULOS_PADARIA, 'comandas', 'producao', 'caixa', 'pdv-usuario', 'vendas', 'clientes', 'ponto-usuario'],
  padeiro: [...MODULOS_PADARIA, 'producao', 'fichas-tecnicas', 'estoque', 'ponto-usuario']
};

const NIVEIS_ROLE = { operador: 1, producao: 2, 'produção': 2, caixa: 3, vendedor: 3, atendente: 3, supervisor: 4, financeiro: 4, rh: 4, gerente: 5, vigilante: 2, 'lider-posto': 4, 'supervisor-seguranca': 4, 'coordenador-operacional': 5, pastor: 5, 'secretaria-igreja': 3, 'tesoureiro-igreja': 4, 'lider-ministerio': 3, sindico: 5, 'administrador-condominio': 4, porteiro: 2, zelador: 2, 'gerente-locacao': 5, 'corretor-imobiliario': 3, 'assistente-locacao': 3, atendente_balcao: 2, atendente_caixa: 3, padeiro: 2, 'operador-logistico': 3, conferente: 2, 'encarregado-logistica': 4, 'auxiliar-logistica': 2, motorista: 2 };

const MODULOS_POR_NIVEL = {
  1: ['pdv-usuario', 'caixa', 'ponto-usuario'],
  2: ['fichas-tecnicas', 'ordens-servico', 'producao', 'estoque'],
  3: ['caixa', 'vendas', 'comandas', 'clientes', 'pedidos-site', 'atendimento', 'eventos', 'crm', 'clientes-crm', 'crm_leads'],
  4: [...MODULOS_SEG_CORPORATIVA, 'produtos', 'fornecedores', 'compras', 'devolucoes', 'metas', 'ponto', 'checklists', 'logistica', 'chamados', 'protocolo-entregas', 'gerente', 'clientes', 'crm', 'clientes-crm', 'crm_leads'],
  5: MODULOS_POR_ROLE.gerente
};

// ===== MULTINEGÓCIO — isolamento por empresa (fase 1) =====
// A empresa vem do funcionário da sessão (usuario.empresa_id); registro
// sem empresa_id (legado) conta como empresa padrão (Assados Nobre, nº 1).
const EMPRESA_PADRAO = 1;
function empresaIdDoUsuario(usuario) {
  return Number(usuario && usuario.empresa_id) || EMPRESA_PADRAO;
}
function daEmpresaDoUsuario(usuario, lista) {
  const empresaId = empresaIdDoUsuario(usuario);
  return (lista || []).filter(r => Number((r && r.empresa_id) || EMPRESA_PADRAO) === empresaId);
}

function nivelDe(usuario) {
  return Number(usuario && usuario.nivel_permissao ? usuario.nivel_permissao : 0) || 0;
}

function ehAdminTotal(usuario) {
  if (!usuario) return false;
  const role = String(usuario.role || '').trim().toLowerCase();
  return ROLES_ADMIN.has(role) || nivelDe(usuario) >= 6;
}

function ehMatriz(usuario) {
  if (!usuario) return false;
  return String(usuario.unidade_tipo || '').trim().toLowerCase() === 'matriz';
}

function podeVerTodasFiliais(usuario) {
  return ehAdminTotal(usuario) || ehMatriz(usuario);
}

// ---------------------------------------------------------------------------
// Filiais liberadas por funcionário (permissão por filial).
// Mapa guardado em `configuracoes_sistema`, chave `filiais_por_funcionario`,
// valor JSON: { "<funcionario_id>": [unidade_id, ...] }. Sem o mapa, o
// comportamento é exatamente o de hoje (matriz/admin vê tudo; filial só
// vê a própria unidade). `unidadesVisiveis` devolve `null` quando o
// usuário vê todas as filiais, ou a lista de ids que ele pode ver e
// operar (a própria unidade sempre incluída).
// ---------------------------------------------------------------------------
function lerMapaFiliais(configuracoes, empresaId) {
  try {
    const rows = Array.isArray(configuracoes) ? configuracoes : [];
    const empresa = Number(empresaId) || EMPRESA_PADRAO;
    const row = rows.find(r => String(r.chave || '') === 'filiais_por_funcionario' && Number(r.empresa_id || EMPRESA_PADRAO) === empresa);
    if (!row || !row.valor) return {};
    const v = JSON.parse(row.valor);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const mapa = {};
    for (const [k, lista] of Object.entries(v)) {
      if (!Array.isArray(lista)) continue;
      mapa[String(k)] = [...new Set(lista.map(n => Number(n)).filter(n => Number.isFinite(n) && n > 0))];
    }
    return mapa;
  } catch { return {}; }
}

function unidadesVisiveis(usuario, mapa, unidades) {
  if (!usuario) return [];
  if (podeVerTodasFiliais(usuario)) return null;
  const ids = [];
  const own = Number(usuario.unidade_id);
  if (Number.isFinite(own) && own > 0) ids.push(own);
  const liberadas = (mapa && mapa[String(usuario.id)]) || [];
  for (const n of liberadas) {
    const id = Number(n);
    if (Number.isFinite(id) && id > 0) ids.push(id);
  }
  const unidadesDaEmpresa = daEmpresaDoUsuario(usuario, Array.isArray(unidades) ? unidades : []);
  const validas = unidadesDaEmpresa.length
    ? ids.filter(id => unidadesDaEmpresa.some(u => Number(u.id) === Number(id)))
    : ids;
  return [...new Set(validas)];
}

function normalizarModulos(lista) {
  if (Array.isArray(lista)) return lista.map(String);
  if (typeof lista === 'string') {
    try { const v = JSON.parse(lista || '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
  }
  return [];
}

/**
 * Retorna o conjunto de módulos liberados para o usuário.
 * `null` significa acesso total (administrador).
 */
function modulosDoUsuario(usuario, perfis) {
  if (!usuario) return new Set();
  // Corretor/terceiro PJ: só a tela dele (consulta liberada + frequência).
  if (usuario.tipo_usuario === 'corretor' || usuario.tipo_sessao === 'corretor') return new Set(['corretores']);
  if (ehAdminTotal(usuario)) return null;
  const role = String(usuario.role || '').trim();
  const roleLower = role.toLowerCase();
  // Perfil personalizado é identificado pelo NOME (o campo `role` do funcionário
  // guarda o nome do perfil). A comparação antiga usava `String(p.id) === role`
  // (id numérico x nome), que nunca casava e fazia o perfil ser ignorado.
  // Registros antigos que tiveram o id numérico gravado como `role` precisam
  // ser regravados uma vez no cadastro do funcionário, escolhendo o perfil.
  const personalizado = daEmpresaDoUsuario(usuario, perfis || []).find(p => String(p.nome || '').trim().toLowerCase() === roleLower && p.ativo !== false);
  let modulos;
  if (personalizado) {
    modulos = normalizarModulos(personalizado.modulos).filter(m => m !== 'permissoes');
  } else {
    const nivel = Math.min(5, Math.max(1, nivelDe(usuario) || NIVEIS_ROLE[roleLower] || 1));
    modulos = MODULOS_POR_ROLE[roleLower] || MODULOS_POR_NIVEL[nivel] || [];
  }
  // Permissao extra por usuario (2026-12-26): tela que o usuario pediu
  // e o ADM liberou soma a funcao; tela que o ADM bloqueou para aquele
  // usuario sai (ex.: gerente sem a tela restringida). Vem de
  // configuracoes_sistema, anexado a sessao no middleware.
  // Generico acompanha o proprio segmento (financeiro ve mensalidade/
  // crediario/comissao da empresa dele; gerente ve a operacao dela).
  const segmentoUsuario = segmentoDoUsuario(usuario);
  if (segmentoUsuario && ['financeiro', 'gerente', 'supervisor'].includes(roleLower)) {
    modulos = [...modulos, ...(roleLower === 'financeiro'
      ? (MODULOS_FINANCEIRO_SEGMENTO[segmentoUsuario] || [])
      : MODULOS_POR_SEGMENTO[segmentoUsuario])];
  }
  const extras = normalizarModulos(usuario.modulos_extras);
  const bloqueados = new Set(normalizarModulos(usuario.modulos_bloqueados));
  modulos = [...modulos, ...extras].filter(m => !bloqueados.has(String(m)));
  // Módulos só-de-ADM nunca são liberados para quem não é administrador
  // total, mesmo que constem da matriz do papel ou de um perfil personalizado.
  modulos = modulos.filter(m => !MODULOS_SO_ADM.includes(String(m)));
  modulos = filtrarModulosOutroSegmento(modulos, usuario, roleLower);
  return new Set([...MODULOS_COMUNS, ...modulos]);
}

function podeAcessarModulo(usuario, modulo, perfis) {
  if (!usuario) return false;
  const modulos = modulosDoUsuario(usuario, perfis);
  if (modulos === null) return true;
  if (!modulo) return true;
  if (Array.isArray(modulo)) return modulo.some(m => modulos.has(m));
  return modulos.has(String(modulo));
}

// ---------------------------------------------------------------------------
// Rotas públicas (sem sessão). Tudo o que não está aqui exige autenticação.
// ---------------------------------------------------------------------------
const ROTAS_PUBLICAS = [
  { metodo: 'GET', re: /^\/api\/status$/ },
  { metodo: 'GET', re: /^\/api\/health$/ },
  // Contador de visitas: verificação pública só com o total agregado de
  // hoje (sem página/origem/dispositivo). O painel completo é
  // /api/plataforma/visitas, autenticado e restrito no handler.
  { metodo: 'GET', re: /^\/api\/plataforma\/visitas\/resumo-publico$/ },
  // Identidade pública da empresa (nome fantasia, segmento e logo) — usada
  // pela tela de login e pelo dashboard antes/depois do login. Só devolve
  // dados de exibição, nada secreto.
  { metodo: 'GET', re: /^\/api\/empresa-publica$/ },
  { metodo: 'POST', re: /^\/api\/login$/ },
  // 2ª etapa do login: sem sessão (a sessão só nasce depois do código
  // certo); o desafio pendente de 5 min é conferido no handler e não
  // abre nenhuma outra rota.
  { metodo: 'POST', re: /^\/api\/login\/dois-fatores$/ },
  { metodo: 'POST', re: /^\/api\/login\/dois-fatores\/email$/ },
  // Cadastro público de nova empresa (multinegócio fase 2): cria a empresa,
  // a unidade matriz, os cargos padrão e o ADM, com trial de 30 dias.
  // A rota valida tudo e tem limite anti-abuso por IP no servidor.
  { metodo: 'POST', re: /^\/api\/cadastro-empresa$/ },
  { metodo: 'POST', re: /^\/api\/cadastro-empresa\/confirmar$/ },
  // Confirmar empresa pelo número no login: só número+nome público.
  { metodo: 'POST', re: /^\/api\/login\/confirmar-empresa$/ },
  { metodo: 'POST', re: /^\/api\/senha\/solicitar$/ },
  { metodo: 'POST', re: /^\/api\/logout$/ },
  { metodo: 'POST', re: /^\/api\/bot\/webhook$/ },
  { metodo: 'GET', re: /^\/api\/bot\/status$/ },
  // Loja pública (site.html) — somente leitura de catálogo e criação de pedido/conta.
  { metodo: 'GET', re: /^\/api\/site\/produtos$/ },
  // Catálogo público legível por agente (só vitrine: nome/preço/categoria).
  { metodo: 'GET', re: /^\/api\/agente\/catalogo$/ },
  { metodo: 'GET', re: /^\/llms\.txt$/ },
  { metodo: 'GET', re: /^\/api\/site\/config$/ },
  { metodo: 'POST', re: /^\/api\/site\/pedido$/ },
  // Consulta do pedido pelo cliente (NR + telefone) — sem login.
  { metodo: 'GET', re: /^\/api\/site\/pedido\/consultar$/ },
  { metodo: 'POST', re: /^\/api\/site\/cliente\/cadastro$/ },
  { metodo: 'POST', re: /^\/api\/site\/cliente\/login$/ },
  { metodo: 'POST', re: /^\/api\/site\/cci-simulacao$/ },
  // Simulador publico da loja de veiculos (server-supabase2): calcula com
  // parametro informado; lead so com consentimento LGPD no handler.
  { metodo: 'POST', re: /^\/api\/v2\/vendedora\/simuladores\/site$/ },
  { metodo: 'POST', re: /^\/api\/v2\/credito-imobiliario\/simuladores\/site$/ },
  // Solicitacao de reserva do site do resort: lead so com LGPD no handler.
  { metodo: 'POST', re: /^\/api\/v2\/resort\/reserva-site$/ },
  // Solicitacao do site (Estacionamento): lead so com LGPD no handler.
  { metodo: 'POST', re: /^\/api\/v2\/estacionamento\/reserva-site$/ },
  // Solicitacao do site (Fast Food Drive-Thru): lead so com LGPD no handler.
  { metodo: 'POST', re: /^\/api\/v2\/fast-food\/pedido-site$/ },
  // Solicitacao discreta do site do motel: lead so com LGPD+18+ no handler.
  { metodo: 'POST', re: /^\/api\/v2\/motel\/reserva-site$/ },
  { metodo: 'POST', re: /^\/api\/v2\/academia\/aula-experimental-site$/ },
  { metodo: 'POST', re: /^\/api\/v2\/posto\/solicitacao-site$/ },
  { metodo: 'POST', re: /^\/api\/v2\/petshop\/solicitacao-site$/ },
  { metodo: 'POST', re: /^\/api\/v2\/sorveteria\/solicitacao-site$/ },
  { metodo: 'POST', re: /^\/api\/v2\/borracharia\/solicitacao-site$/ },
  { metodo: 'POST', re: /^\/api\/v2\/sacolao\/solicitacao-site$/ },
  { metodo: 'POST', re: /^\/api\/v2\/barbearia\/solicitacao-site$/ },
  { metodo: 'POST', re: /^\/api\/v2\/salao\/solicitacao-site$/ },
  { metodo: 'POST', re: /^\/api\/site\/acesso$/ },
  // Rastreio de acessos do site (visita, carrinho, cadastro, pedido).
  { metodo: 'POST', re: /^\/api\/site\/evento$/ },
  // Servico do bot: responde sem sessao (texto de atendimento) e envia o QR autenticado por token.
  { metodo: 'POST', re: /^\/api\/bot\/responder$/ },
  { metodo: 'POST', re: /^\/api\/bot\/instancia\/qr$/ },
  // Fila de notificações do serviço do bot: sem sessão, autenticada pelo
  // token do serviço da empresa no handler (empresa dona do token).
  { metodo: 'GET', re: /^\/api\/bot\/notificacoes\/fila$/ },
  { metodo: 'POST', re: /^\/api\/bot\/notificacoes\/confirmar$/ },
  // Avaliacoes de produto no site (leitura publica e envio sem login).
  { metodo: 'GET', re: /^\/api\/site\/produto\/[^/]+\/avaliacoes$/ },
  { metodo: 'POST', re: /^\/api\/site\/produto\/[^/]+\/avaliacao$/ },
  { metodo: 'POST', re: /^\/api\/site\/cliente$/ },
  // Mínimo que a loja pública (site.html) consome além de /api/site/*.
  { metodo: 'GET', re: /^\/api\/produtos$/ },
  { metodo: 'POST', re: /^\/api\/bot\/chat$/ },
  // Ponte EDRAS 360°: leitura servidor-a-servidor autenticada pelo
  // segredo compartilhado (X-Ponte-Secret) + opt-in da empresa, tudo
  // conferido no handler — sem segredo/opt-in, 401/403 e nada sai.
  // /estado é o booleano mínimo do opt-in (selo do ecossistema no
  // EDRAS), com o mesmo segredo conferido no handler.
  { metodo: 'GET', re: /^\/api\/ponte-edras\/diagnostico$/ },
  { metodo: 'GET', re: /^\/api\/ponte-edras\/movimentacoes$/ },
  { metodo: 'GET', re: /^\/api\/ponte-edras\/bot-conhecimento$/ },
  { metodo: 'GET', re: /^\/api\/ponte-edras\/estado$/ },
  { metodo: 'GET', re: /^\/api\/ponte-edras\/grupos$/ },
  { metodo: 'GET', re: /^\/api\/ponte-edras\/autorizadas$/ },
  { metodo: 'POST', re: /^\/api\/ponte-edras\/validar-acesso$/ },
  // Conector IA: leitura agregada autenticada pela chave da empresa
  // (X-Api-Key/Bearer lca_...), escopo por endpoint, tudo conferido
  // no handler — sem chave válida 401, sem escopo 403, revogada 401.
  // openapi.json é só o contrato público, sem dados.
  { metodo: 'GET', re: /^\/api\/conector\/v1\/(quem-sou|resumo|vendas|estoque|contas|ambiente|agenda|tarefas|vencimentos|pedidos|clientes|funcionarios|openapi\.json)$/ },
  // Recrutamento público: vagas publicadas da empresa, candidatura com
  // consentimento LGPD e teste por link único (token conferido no
  // handler; gabarito nunca sai). Gestão é autenticada + RH liberado.
  { metodo: 'GET', re: /^\/api\/publico\/vagas\/[^/]+$/ },
  { metodo: 'POST', re: /^\/api\/publico\/vagas\/[^/]+\/[^/]+\/candidatar$/ },
  { metodo: 'GET', re: /^\/api\/publico\/teste\/[^/]+$/ },
  { metodo: 'POST', re: /^\/api\/publico\/teste\/[^/]+\/responder$/ },
  { metodo: 'POST', re: /^\/api\/publico\/vagas\/[^/]+\/candidato\/confirmar$/ },
  { metodo: 'POST', re: /^\/api\/publico\/vagas\/[^/]+\/candidato\/conta$/ },
  { metodo: 'POST', re: /^\/api\/publico\/vagas\/[^/]+\/candidato\/entrar$/ },
  { metodo: 'GET', re: /^\/api\/publico\/vagas\/[^/]+\/candidato\/minhas-candidaturas$/ },
  { metodo: 'POST', re: /^\/api\/publico\/vagas\/[^/]+\/candidato\/meus-dados$/ },
  { metodo: 'POST', re: /^\/api\/publico\/candidato\/[^/]+\/meus-dados$/ },
  { metodo: 'GET', re: /^\/api\/publico\/candidato\/[^/]+$/ },
  { metodo: 'POST', re: /^\/api\/publico\/candidato\/[^/]+\/notificacoes$/ },
  { metodo: 'POST', re: /^\/api\/publico\/candidato\/[^/]+\/documentos$/ },
  { metodo: 'POST', re: /^\/api\/publico\/candidato\/[^/]+\/documentos\/apagar$/ },
  { metodo: 'POST', re: /^\/api\/publico\/candidato\/[^/]+\/banco-talentos$/ },
  { metodo: 'POST', re: /^\/api\/publico\/candidato\/[^/]+\/proposta\/aceitar$/ },
  { metodo: 'POST', re: /^\/api\/publico\/candidato\/[^/]+\/documentacao\/completar$/ },
  { metodo: 'POST', re: /^\/api\/publico\/candidato\/[^/]+\/exame-medico\/confirmar$/ },
  { metodo: 'POST', re: /^\/api\/publico\/candidato\/[^/]+\/exame-medico\/laudo$/ },
  // Webhook InfinitePay antigo: aposentado no handler (409, nada grava).
  { metodo: 'POST', re: /^\/api\/carteira\/infinitepay\/webhook$/ },
  // Checkout InfinitePay (server-supabase2): webhook oficial SEM
  // assinatura — so dispara o payment_check no servidor; aviso falso
  // nao baixa. checkout-site e do cliente do pedido (numero+telefone
  // conferidos no handler, empresa pela loja ?loja=). retorno e a
  // volta do cliente (slug/transaction_nsu) e tambem so confere.
  { metodo: 'POST', re: /^\/api\/v2\/infinitepay\/webhook$/ },
  { metodo: 'POST', re: /^\/api\/v2\/infinitepay\/checkout-site$/ },
  { metodo: 'POST', re: /^\/api\/v2\/infinitepay\/retorno$/ },
  // Webhook iFood: sem sessao, HMAC conferido no handler.
  { metodo: 'POST', re: /^\/api\/ifood\/webhook$/ }
];

function rotaPublica(metodo, caminho) {
  const m = String(metodo || 'GET').toUpperCase();
  if (m === 'OPTIONS' || m === 'HEAD') return true;
  return ROTAS_PUBLICAS.some(r => r.metodo === m && r.re.test(caminho));
}

// ---------------------------------------------------------------------------
// Política por rota. `ler`/`escrever` aceitam: null (qualquer autenticado),
// string, array de módulos, ou 'admin' (somente administrador total).
// ---------------------------------------------------------------------------
const POLITICA = {
  'perfis-permissao': { ler: null, escrever: 'admin' },
  // Preferências do próprio painel (Montar meu painel, fundo, ordem dos
  // atalhos): qualquer usuário logado pode ler e gravar AS SUAS — o handler
  // de /api/usuario/painel-prefs usa a matrícula da sessão e ignora a
  // matrícula do corpo, então ninguém lê/grava a preferência de outro. Sem
  // esta regra, o padrão de moduloDaRota (escrita sem regra = 'admin')
  // devolvia 403 para todo não-ADM e o salvamento falhava em silêncio
  // (o front dizia "Painel salvo." e a escolha voltava na hora).
  'usuario': { ler: null, escrever: null },
  // Verificação em 2 etapas: qualquer logado gerencia A PRÓPRIA conta
  // (ativar/desativar exige senha + código no handler); exigência da
  // empresa e reset de funcionário são só do ADM, conferidos no handler.
  'dois-fatores': { ler: null, escrever: null },
  // Recrutamento: handler exige ADM ou RH liberado a cada chamada.
  'recrutamento': { ler: null, escrever: null },
  // Avaliação de Pessoas (AGP): handler exige ADM ou RH liberado;
  // /minhas é só a própria avaliação do funcionário logado.
  'avaliacao-pessoas': { ler: null, escrever: null },
  // Avaliação sigilosa de supervisores: handler exige ADM/RH liberado
  // na gestão (autores só ADM); termômetro/minha são do próprio
  // funcionário logado, conferidos no handler.
  'avaliacao-lideranca': { ler: null, escrever: null },
  'agenda': { ler: 'agenda', escrever: 'agenda' },
  'post-its': { ler: 'post-its', escrever: 'post-its' },
  'dashboard': { ler: 'admin' },
  'gerente': { ler: 'gerente' },
  'controle-sistema': { ler: 'dashboard', escrever: 'admin' },
  'pdv-emergencial': { ler: 'pdv-emergencial', escrever: 'pdv-emergencial' },
  'unidades': { ler: null, escrever: 'admin' },
  'caixa': { ler: ['caixa', 'pdv-usuario'], escrever: ['caixa', 'pdv-usuario'] },
  'log-caixa': { ler: ['caixa', 'pdv-usuario'] },
  'venda': { ler: ['vendas', 'caixa', 'pdv-usuario'], escrever: ['caixa', 'pdv-usuario'] },
  'vendas': { ler: ['vendas', 'caixa', 'pdv-usuario'], escrever: ['caixa', 'pdv-usuario', 'vendas'] },
  'produtos': { ler: null, escrever: 'produtos' },
  'producao': { ler: 'producao', escrever: 'producao' },
  'clientes': { ler: null, escrever: ['clientes', 'caixa', 'vendas', 'pdv-usuario'] },
  'fidelidade': { ler: 'clientes', escrever: ['clientes', 'caixa', 'pdv-usuario'] },
  'fornecedores': { ler: null, escrever: 'fornecedores' },
  'funcionarios': { ler: 'funcionarios', escrever: 'funcionarios' },
  'cargos': { ler: 'cargos', escrever: 'admin' },
  'patrimonio': { ler: 'patrimonio', escrever: 'patrimonio' },
  'imoveis': { ler: 'imoveis', escrever: 'imoveis' },
  'fichas-tecnicas': { ler: 'fichas-tecnicas', escrever: 'fichas-tecnicas' },
  'ordens-servico': { ler: 'ordens-servico', escrever: 'ordens-servico' },
  'comandas': { ler: ['comandas', 'caixa', 'pdv-usuario'], escrever: ['comandas', 'caixa', 'pdv-usuario'] },
  'eventos': { ler: 'eventos', escrever: 'eventos' },
  'wms': { ler: 'estoque', escrever: 'estoque' },
  'estoque': { ler: 'estoque', escrever: 'estoque' },
  'remessas': { ler: 'estoque', escrever: 'estoque' },
  'contas': { ler: 'contas', escrever: 'contas' },
  'contabilidade': { ler: 'contas', escrever: 'contas' },
  'tesouraria': { ler: 'tesouraria', escrever: 'tesouraria' },
  'nf': { ler: 'notas-fiscais', escrever: 'notas-fiscais' },
  'autorizacoes': { ler: 'autorizacoes', escrever: 'autorizacoes' },
  'logistica': { ler: 'logistica', escrever: 'logistica' },
  'frota': { ler: 'logistica', escrever: 'logistica' },
  'checklists': { ler: 'checklists', escrever: 'checklists' },
  'checklist': { ler: 'checklists', escrever: 'checklists' },
  'bot': { ler: 'bot-config', escrever: 'bot-config' },
  'ia-vendas': { ler: 'ia-vendas', escrever: 'ia-vendas' },
  'crm': { ler: ['clientes', 'crm', 'clientes-crm', 'crm_leads'], escrever: ['clientes', 'crm', 'clientes-crm', 'crm_leads'] },
  'boletos': { ler: 'boletos', escrever: 'boletos' },
  'ifood': { ler: ['ifood', 'integracoes', 'pedidos-site'], escrever: ['ifood', 'integracoes', 'pedidos-site', 'caixa', 'vendas', 'comandas'] },
  'uber': { ler: ['uber', 'integracoes'], escrever: ['uber', 'integracoes'] },
  'lojas': { ler: null },
  'email': { ler: 'integracoes', escrever: 'integracoes' },
  'export': { ler: null },
  'metas': { ler: 'metas', escrever: 'metas' },
  'meta-ia': { ler: 'metas', escrever: 'metas' },
  'chamados': { ler: 'chamados', escrever: 'chamados' },
  'protocolo-entregas': { ler: 'protocolo-entregas', escrever: 'protocolo-entregas' },
  'compras': { ler: 'compras', escrever: 'compras' },
  'devolucoes': { ler: 'devolucoes', escrever: 'devolucoes' },
  'banco': { ler: 'conciliacao', escrever: 'conciliacao' },
  'financeiro': { ler: 'conciliacao' },
  'auditoria': { ler: 'admin', escrever: 'admin' },
  'almoxarifado': { ler: 'estoque', escrever: 'admin' },
  'endomarketing': { ler: null, escrever: 'admin' },
  'treinamentos': { ler: null, escrever: 'admin' },
  'viagens': { ler: null, escrever: 'admin' },
  'suporte': { ler: null, escrever: null },
  'leads': { ler: ['crm', 'clientes-crm', 'crm_leads'], escrever: ['crm', 'clientes-crm', 'crm_leads'] },
  'lgpd': { ler: null, escrever: null },
  'site': { ler: 'site-pedidos', escrever: 'site-pedidos' },
  'pdv': { ler: null, escrever: null },
  'registros': { ler: null, escrever: 'admin' },
  'admin': { ler: 'admin', escrever: 'admin' },
  'folha': { ler: 'rh-folha', escrever: 'rh-folha' },
  'descontos-parceiros': { ler: 'admin' },
  'backup': { ler: 'admin', escrever: 'admin' },
  'atendimento': { ler: null, escrever: null },
  // Troca da propria senha e solicitacao de desbloqueio: qualquer sessao autenticada.
  // A listagem e a redefinicao checam administrador dentro do proprio handler.
  'senha': { ler: null, escrever: null },
  // Seguranca/panico: filial aciona o alerta, matriz atende (checado no handler).
  'seguranca': { ler: null, escrever: null },
  // Aprovacao de produto pela filial e ordens de transporte matriz->filial.
  'transporte': { ler: null, escrever: null },
  'gestao': { ler: null, escrever: null },
  // Grupos de empresas: o handler decide (ADM da empresa forma/entra/sai;
  // diretoria vê o consolidado). Funcionário comum recebe 403 no handler.
  'grupo': { ler: null, escrever: null },
  // Meeting/presença: ferramenta comum de todos; o escopo (empresa,
  // diretoria do grupo, CEO vendo todos) é imposto no handler.
  'meetings': { ler: null, escrever: null },
  'meeting': { ler: null, escrever: null },
  'presenca': { ler: null, escrever: null },
  // Cobrança (item 6): o handler decide — resumo para qualquer logado,
  // tela Assinatura só do ADM da empresa, plataforma só da allowlist
  // do ambiente (PLATAFORMA_ADMIN_MATRICULAS/ADMIN_EMAIL) e
  // Administrador Geral (admin-geral) só da allowlist ou do ADM total
  // da empresa 1 — o handler de /api/plataforma/admin-geral barra o
  // resto com 403 (sem login, 401 aqui no middleware).
  'assinatura': { ler: null, escrever: null },
  // ADM master: o handler decide — só a sessão master (ADM da empresa 1)
  // lista/troca de empresa; qualquer outro usuário recebe 403 no handler.
  'master': { ler: null, escrever: null },
  'plataforma': { ler: null, escrever: null },
  // Ponte EDRAS: o handler decide — autorização só do ADM da empresa
  // (sessão), selo do ecossistema para qualquer logado da empresa;
  // diagnóstico/estado são rotas públicas com segredo.
  'ponte-edras': { ler: null, escrever: null },
  // Notificações ao ADM: o handler decide — só o ADM da empresa lê,
  // configura, testa e verifica (opt-in e destinos são dele).
  'notificacoes': { ler: null, escrever: null },
  // Conector IA (gestão): o handler decide — só o ADM da empresa
  // cria/lista/revoga conectores da própria empresa.
  'conector-ia': { ler: null, escrever: null },
  // Carteira LcA + interruptor do agente: o handler decide — ADM e
  // financeiro com permissão (cargo ou liberado) usam; resto, 403.
  'carteira': { ler: null, escrever: null },
  // Painel do agente embutido: o handler decide — ADM e financeiro
  // com permissão conversam; interruptor desligado corta com 403.
  'agente': { ler: null, escrever: null },
  'seg-corporativa': { ler: MODULOS_SEG_CORPORATIVA, escrever: MODULOS_SEG_CORPORATIVA },
  // Segmentos novos: leitura sensível (membro/dízimo, morador/taxa,
  // inquilino/aluguel) só perfil do segmento/financeiro/gerente/ADM;
  // escrita só fluxo legítimo desses perfis. Fechado por padrão.
  'segmentos-novos': { ler: MODULOS_SEGMENTOS_NOVOS, escrever: MODULOS_SEGMENTOS_NOVOS },
  // server-supabase2 (funcoes novas): handler decide por dominio/segmento;
  // status e leitura da propria sessao, simulador interno exige modulo da loja.
  'v2': { ler: null, escrever: null },
  'educacao': { ler: MODULOS_EDUCACAO, escrever: MODULOS_EDUCACAO },
  'logistica-armazens': { ler: ['estoque', 'estoque-wms', ...MODULOS_LOGARM_OPERACIONAL], escrever: 'admin' }
,
  // Corretores/terceiros PJ: o handler decide — ADM cadastra/exclui com
  // senha, corretor só consulta o liberado e registra a frequência.
  'corretores': { ler: null, escrever: null },
  // --- Segmentos que faltavam na POLITICA (varredura 2026-12-16, G3):
  // sem regra, a escrita caía p/ só-admin (barrando o fluxo legítimo) e a
  // leitura ficava aberta a qualquer logado (inclusive fiscal/config).
  // Cada regra usa módulos já existentes nas matrizes de perfil; nenhum
  // perfil ganha módulo novo e leitura sensível não é mais "qualquer logado".
  // Pedidos ao financeiro: caixa aceita/autentica, financeiro solicita/cria.
  'pedidos-financeiro': { ler: ['caixa', 'pdv-usuario', 'contas', 'tesouraria', 'financeiro'], escrever: ['caixa', 'pdv-usuario', 'contas', 'tesouraria', 'financeiro'] },
  // TI: espelho de acessos é só do ADM (handler exige nível 6); disparar
  // código de liberação é de supervisor p/ cima (handler exige nível >= 4,
  // perfis com ponto/checklists) e horário/exceções seguem só-ADM no handler.
  'ti': { ler: 'admin', escrever: ['ponto', 'checklists'] },
  // Garantias: registradas/acionadas no fluxo de venda (vendedor, caixa, supervisor).
  'garantias': { ler: ['vendas', 'caixa', 'pdv-usuario'], escrever: ['vendas', 'caixa', 'pdv-usuario'] },
  // CT-e: logística/fiscal; emissão continua só da matriz no handler.
  'cte': { ler: ['notas-fiscais', 'financeiro'], escrever: ['notas-fiscais', 'financeiro'] },
  // Integracoes fiscais/transporte (23/12): ADM/financeiro/gerente
  // (modulos notas-fiscais/financeiro/logistica); operacional barrado.
  'mdfe': { ler: ['notas-fiscais', 'financeiro'], escrever: ['notas-fiscais', 'financeiro'] },
  'ciot': { ler: ['notas-fiscais', 'financeiro'], escrever: ['notas-fiscais', 'financeiro'] },
  'transportadoras': { ler: ['notas-fiscais', 'financeiro'], escrever: ['notas-fiscais', 'financeiro'] },
  'nfce': { ler: ['notas-fiscais', 'financeiro'], escrever: ['notas-fiscais', 'financeiro'] },
  'nfse': { ler: ['notas-fiscais', 'financeiro'], escrever: ['notas-fiscais', 'financeiro'] },
  // eSocial: dado de funcionário/folha — só RH (e gerente, que tem os módulos).
  'esocial': { ler: ['funcionarios', 'rh-folha', 'holerites', 'ferias'], escrever: ['funcionarios', 'rh-folha', 'holerites', 'ferias'] },
  // Validar a PRÓPRIA senha: qualquer sessão, mas o middleware amarra a
  // matrícula à da sessão (ignora a do corpo) e limita tentativas — ninguém
  // valida/testa a senha de outro funcionário por esta rota.
  'validar-senha': { ler: null, escrever: null },
  // Integrações (delivery/personalizadas): configuração sensível, módulo próprio.
  'integracoes': { ler: 'integracoes', escrever: 'integracoes' },
  // Fiscal: config/integrações expõem usuário e-CAC e estado de certificado —
  // só financeiro/gerente (notas-fiscais/financeiro); gravar/testar continua
  // só da matriz no handler.
  'fiscal': { ler: ['notas-fiscais', 'financeiro'], escrever: ['notas-fiscais', 'financeiro'] },
  // Comunicados às filiais: funcionário lê os da própria filial (handler
  // escopa por unidade/remetente); enviar é de supervisor/RH/gerente p/ cima.
  'comunicados-filiais': { ler: null, escrever: ['ponto', 'checklists'] },
  // Avaliações do site: moderação só da administração (handler também exige).
  'avaliacoes': { ler: 'admin', escrever: 'admin' },
  // Farmácia: só leitura de alertas de lotes (estoque); sem rota de escrita.
  'farmacia': { ler: ['estoque', 'produtos'], escrever: 'admin' },
  // Autopeças: só busca p/ venda/estoque; sem rota de escrita neste segmento.
  'autopecas': { ler: ['produtos', 'vendas', 'caixa', 'pdv-usuario', 'estoque'], escrever: 'admin' },
  // Caixas (ADM): movimentação de todos os caixas, só administrador.
  'caixas': { ler: 'admin', escrever: 'admin' },
  // Clientes sem conta (crédito/oportunidades): base de prospecção do
  // ADM — leitura e escrita só do administrador total (o handler reforça,
  // inclusive contra concessão pontual de leitura).
  'clientes-sem-conta': { ler: 'admin', escrever: 'admin' }
};

// Exceções explícitas (subcaminho completo) que exigem administrador total.
const ROTAS_ADMIN = [
  /^\/api\/controle-sistema\/(abrir|fechar|mensagem)$/,
  /^\/api\/unidades\/(salvar|excluir)$/,
  /^\/api\/funcionarios\/permissao$/,
  /^\/api\/funcionarios\/filiais$/,
  /^\/api\/funcionarios\/completo$/,
  /^\/api\/registros\/arquivar$/,
  // /api/site/config fora daqui (Leandro 23/12): quem edita a loja é
  // ADM/gerente/perfil com site-config — moduloDaRota + handler decidem.
  /^\/api\/bot\/(config|regras)/,
  /^\/api\/admin\//,
  /^\/api\/backup/,
  /^\/api\/almoxarifado/,
  /^\/api\/descontos-parceiros/,
  /^\/api\/auditoria/
];

function exigirAdmin(metodo, caminho) {
  // Trocar a propria senha nao e acao de administrador: qualquer sessao pode.
  if (/^\/api\/senha\/trocar$/.test(caminho)) return false;
  // Registrar auditoria da propria sessao: qualquer logado (handler usa a
  // identidade da sessao); ler auditoria continua so admin.
  if (String(metodo).toUpperCase() === 'POST' && caminho === '/api/auditoria/registrar') return false;
  if (String(metodo).toUpperCase() === 'GET') {
    return /^\/api\/(auditoria|admin|descontos-parceiros|backup)/.test(caminho) ||
      /^\/api\/bot\/(config|regras)/.test(caminho) ||
      /^\/api\/funcionarios\/completo$/.test(caminho);
  }
  return ROTAS_ADMIN.some(re => re.test(caminho));
}

function moduloDaRota(metodo, caminho) {
  const escrita = String(metodo).toUpperCase() !== 'GET';
  const sub = caminho.replace(/^\/api\//, '');
  const seg = sub.split('/')[0];
  const partes = sub.split('/');

  // Refinamentos por subcaminho.
  if (seg === 'site') {
    if (partes[1] === 'clientes') return escrita ? 'admin' : 'site-clientes';
    if (partes[1] === 'stats') return 'site-stats';
    if (partes[1] === 'pedidos') return 'site-pedidos';
    if (partes[1] === 'pedido') return 'pedidos-site';
    if (partes[1] === 'config') return 'site-config';
    if (partes[1] === 'eventos' || partes[1] === 'evento') return 'site-eventos';
    return 'site-pedidos';
  }
  if (seg === 'rh') {
    const mapa = { ponto: 'ponto', ferias: 'ferias', holerites: 'holerites', rescisao: 'rescisao', documentos: 'documentos-rh', 'decimo-terceiro': 'ferias', abono: 'ponto' };
    return mapa[partes[1]] || 'ponto';
  }
  if (seg === 'funcionarios') {
    // /funcionarios/:id/sensiveis fica no módulo 'funcionarios' de propósito:
    // gerente (nível 5) acessa com a senha do administrador, e o handler
    // impõe nível 5/6 da sessão + senha de admin da própria empresa.
    // (Antes lia partes[1], que é o id — a regra 'admin' nunca valia.)
    return 'funcionarios';
  }
  if (seg === 'autorizacoes' && ['solicitar', 'autorizar-adm'].includes(partes[1])) {
    // Pedir autorização e o ADM autorizar na hora: qualquer usuário
    // logado (é justamente quem não tem a permissão que pede); quem
    // autoriza é conferido no handler (senha/QR/cartão de administrador).
    return null;
  }
  if (seg === 'auditoria' && partes[1] === 'registrar' && escrita) return null;
  if (seg === 'checklists' || seg === 'checklist') {
    // Execução de checklist pelo próprio funcionário é liberada pelo perfil.
    return 'checklists';
  }
  if (seg === 'producao' && partes[1] === 'estoque') return 'estoque';
  const regra = POLITICA[seg];
  if (!regra) return escrita ? 'admin' : null;
  const valor = escrita ? regra.escrever : regra.ler;
  return valor === undefined ? (escrita ? 'admin' : null) : valor;
}

// ---------------------------------------------------------------------------
// Diretoria de grupo (sql/25): sessão acima das empresas, SOMENTE leitura
// consolidada. O diretor não é funcionário de empresa nenhuma e não opera
// dentro delas: fora das rotas do grupo, do meeting do grupo (escopo por
// papel imposto no handler: CEO vê todos, restante da diretoria só a
// diretoria) e sessão/logout/troca da própria senha, qualquer API
// responde 403 — inclusive as públicas quando o token da diretoria é
// apresentado.
// ---------------------------------------------------------------------------
function ehDiretoriaGrupo(usuario) {
  return !!usuario && (usuario.tipo_usuario === 'diretoria' || usuario.tipo_sessao === 'diretoria');
}
// CEO/administrador do grupo (decisão Leandro 17-18/12): acima da
// diretoria, acessa o grupo e entra nas empresas/filiais dele. Dentro
// de uma empresa do grupo (empresa_id da sessão, validada no servidor
// contra o grupo dele a cada reconstrução da sessão) é SOMENTE
// CONSULTA (regra Leandro 18/12 22:32): vê menu, telas, campos e
// botões, mas tudo cinza/desabilitado no painel e o servidor recusa
// gravação, alteração e exclusão na empresa. No acesso do grupo ele
// administra normalmente (consolidado, empresas, diretores,
// transferências, meeting). A diretoria comum segue somente leitura
// consolidada.
function ehCeoGrupoEmEmpresa(usuario) {
  return ehDiretoriaGrupo(usuario) && usuario.administrador_grupo === true
    && Number(usuario.empresa_id) > 0 && Number(usuario.grupo_id) > 0;
}
const ERRO_CEO_SOMENTE_LEITURA = 'Acesso do CEO nesta empresa é somente consulta: gravações, alterações e exclusões não são permitidas. Volte ao acesso do CEO / grupo para administrar o grupo.';
// Dentro da empresa o CEO só consulta: leitura (GET/HEAD) liberada e
// escrita apenas no que é do grupo/sessão (voltar/entrar, diretores,
// transferências, meeting, presença, própria senha, logout) ou
// consulta que viaja em POST (listar/buscar/consultar/simular/
// verificar, sem os verificar que geram registro).
function rotaPermitidaCeoEmEmpresa(metodo, caminho) {
  const m = String(metodo || 'GET').toUpperCase();
  if (m === 'GET' || m === 'HEAD') return true;
  if (/^\/api\/grupo(\/|$)/.test(caminho)) return true;
  if (caminho === '/api/meetings' || /^\/api\/meetings\/[^/]+\/mensagens$/.test(caminho)) return true;
  if (['/api/meeting/dms', '/api/presenca', '/api/session', '/api/logout', '/api/senha/trocar', '/api/status', '/api/health'].includes(caminho)) return true;
  if (m === 'POST' && /^\/api\/(?!notificacoes\/|conector-ia\/)/.test(caminho)
    && /\/(listar|buscar|consultar|simular|verificar)$/.test(caminho)) return true;
  return false;
}
function rotaPermitidaDiretoria(caminho) {
  return /^\/api\/grupo(\/|$)/.test(caminho)
    || caminho === '/api/meetings'
    || /^\/api\/meetings\/[^/]+\/mensagens$/.test(caminho)
    || caminho === '/api/meeting/dms'
    || caminho === '/api/presenca'
    || caminho === '/api/session'
    || caminho === '/api/logout'
    || caminho === '/api/senha/trocar'
    || caminho === '/api/status'
    || caminho === '/api/health';
}

function ehCorretorTerceiro(usuario) {
  return !!usuario && (usuario.tipo_usuario === 'corretor' || usuario.tipo_sessao === 'corretor');
}
function rotaPermitidaCorretor(caminho) {
  return /^\/api\/corretores(\/|$)/.test(caminho)
    || caminho === '/api/session'
    || caminho === '/api/logout'
    || caminho === '/api/empresa-publica'
    || caminho === '/api/status'
    || caminho === '/api/health'
    || caminho === '/api/login';
}

function ehEmpresaPai(usuario) {
  return !!usuario && (usuario.tipo_usuario === 'pai' || usuario.tipo_sessao === 'pai');
}
function rotaPermitidaPai(caminho) {
  return /^\/api\/pai(\/|$)/.test(caminho)
    || caminho === '/api/session' || caminho === '/api/logout'
    || caminho === '/api/status' || caminho === '/api/health' || caminho === '/api/login';
}
function autorizar(usuario, metodo, caminho, perfis) {
  if (!usuario) return { ok: false, status: 401, erro: 'Sessão inválida ou expirada. Faça login novamente.' };
  // Corretor/terceiro PJ: somente leitura do que o ADM liberou (clientes
  // e/ou unidades, conferido no handler) + registrar a frequência.
  // Qualquer outra API responde 403 — ele não opera dentro da empresa.
  if (ehEmpresaPai(usuario)) {
    return rotaPermitidaPai(caminho)
      ? { ok: true }
      : { ok: false, status: 403, erro: 'Empresa pai/franqueadora só vê as empresas e a carteira liberadas pelo administrador.' };
  }
  if (ehCorretorTerceiro(usuario)) {
    return rotaPermitidaCorretor(caminho)
      ? { ok: true }
      : { ok: false, status: 403, erro: 'Corretor/terceiro PJ só consulta o que foi liberado e registra a frequência.' };
  }
  if (ehDiretoriaGrupo(usuario)) {
    if (ehCeoGrupoEmEmpresa(usuario)) {
      return rotaPermitidaCeoEmEmpresa(metodo, caminho)
        ? { ok: true }
        : { ok: false, status: 403, erro: ERRO_CEO_SOMENTE_LEITURA };
    }
    return rotaPermitidaDiretoria(caminho)
      ? { ok: true }
      : { ok: false, status: 403, erro: 'A diretoria do grupo tem visão consolidada somente leitura e não opera dentro das empresas (o meeting do grupo é a exceção, com escopo por papel). O CEO entra na empresa pelo painel do grupo.' };
  }
  if (ehAdminTotal(usuario)) return { ok: true };
  if (exigirAdmin(metodo, caminho)) {
    return { ok: false, status: 403, erro: 'Ação exclusiva do administrador/master. Contate a matriz.' };
  }
  const modulo = moduloDaRota(metodo, caminho);
  if (modulo === 'admin') {
    return { ok: false, status: 403, erro: 'Ação exclusiva do administrador/master. Contate a matriz.' };
  }
  if (modulo && !podeAcessarModulo(usuario, modulo, perfis)) {
    return { ok: false, status: 403, erro: `Seu perfil não tem permissão para este recurso (${[].concat(modulo).join('/')}).` };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Isolamento por unidade
// ---------------------------------------------------------------------------
function escopoDe(req, mapa, unidades) {
  const usuario = (req && req.usuario) || null;
  const todas = podeVerTodasFiliais(usuario);
  const unidadeId = Number(usuario && usuario.unidade_id);
  return { usuario, todas, empresaId: empresaIdDoUsuario(usuario), unidadeId: Number.isFinite(unidadeId) && unidadeId > 0 ? unidadeId : null, unidades: unidadesVisiveis(usuario, mapa, unidades) };
}

function normalizarIdsUnidade(unidadeIds) {
  if (unidadeIds === null || unidadeIds === undefined) return null;
  const ids = (Array.isArray(unidadeIds) ? unidadeIds : [unidadeIds]).map(n => Number(n)).filter(n => Number.isFinite(n));
  return ids;
}

function filtrarLista(lista, unidadeIds) {
  if (!Array.isArray(lista)) return lista;
  const ids = normalizarIdsUnidade(unidadeIds);
  if (ids === null) return lista;
  const objetos = lista.filter(x => x && typeof x === 'object' && !Array.isArray(x));
  const temUnidade = objetos.some(x => x.unidade_id !== undefined || x.unidadeId !== undefined);
  if (!temUnidade) return lista;
  return lista.filter(x => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return true;
    const uid = x.unidade_id !== undefined ? x.unidade_id : x.unidadeId;
    if (uid === undefined || uid === null || uid === '') return true;
    return ids.includes(Number(uid));
  });
}

const CHAVES_SEM_FILTRO = new Set(['itens', 'produtos', 'dados_json', 'resumo', 'totais', 'alertas', 'modulos', 'permissoes', 'configuracoes', 'empresas_master']);

// Multinegócio: mesma rede de segurança, por empresa. Só filtra listas em
// que os registros têm empresa_id (catálogo/config sem empresa_id passa);
// registro único de outra empresa tem o conteúdo bloqueado.
function filtrarListaPorEmpresa(lista, empresaId) {
  if (!Array.isArray(lista)) return lista;
  const objetos = lista.filter(x => x && typeof x === 'object' && !Array.isArray(x));
  if (!objetos.some(x => x.empresa_id !== undefined)) return lista;
  return lista.filter(x => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return true;
    return Number(x.empresa_id || EMPRESA_PADRAO) === empresaId;
  });
}

function filtrarPorEmpresa(payload, empresaId, profundidade = 0) {
  if (Array.isArray(payload)) return filtrarListaPorEmpresa(payload, empresaId);
  if (!payload || typeof payload !== 'object') return payload;
  if (payload.id !== undefined && payload.empresa_id !== undefined && Number(payload.empresa_id || EMPRESA_PADRAO) !== empresaId) {
    return { sucesso: false, erro: 'Registro pertence a outra empresa.' };
  }
  if (profundidade >= 2) return payload;
  const copia = {};
  for (const [chave, valor] of Object.entries(payload)) {
    if (CHAVES_SEM_FILTRO.has(chave)) { copia[chave] = valor; continue; }
    if (Array.isArray(valor)) copia[chave] = filtrarListaPorEmpresa(valor, empresaId);
    else if (valor && typeof valor === 'object') copia[chave] = filtrarPorEmpresa(valor, empresaId, profundidade + 1);
    else copia[chave] = valor;
  }
  return copia;
}

function filtrarPorEscopo(payload, unidadeIds, profundidade = 0) {
  if (unidadeIds === null || unidadeIds === undefined) return payload;
  if (Array.isArray(payload)) return filtrarLista(payload, unidadeIds);
  if (!payload || typeof payload !== 'object') return payload;
  // Registro único de outra unidade: bloqueia o conteúdo.
  const ids = normalizarIdsUnidade(unidadeIds);
  if (payload.id !== undefined && payload.unidade_id !== undefined && !ids.includes(Number(payload.unidade_id))) {
    return { sucesso: false, erro: 'Registro pertence a outra unidade.' };
  }
  if (profundidade >= 2) return payload;
  const copia = {};
  for (const [chave, valor] of Object.entries(payload)) {
    if (CHAVES_SEM_FILTRO.has(chave)) { copia[chave] = valor; continue; }
    if (Array.isArray(valor)) copia[chave] = filtrarLista(valor, unidadeIds);
    else if (valor && typeof valor === 'object') copia[chave] = filtrarPorEscopo(valor, unidadeIds, profundidade + 1);
    else copia[chave] = valor;
  }
  return copia;
}

// Rotas que já aplicam o próprio escopo e não devem ser filtradas de novo.
// Master (loja de ERPs) e parceiro Pay/Investimentos enxergam TODAS as
// empresas por desenho; o handler de cada rota ja trava (so-master /
// carteira do parceiro). Sem esta isencao o filtro de resposta cortava
// a lista p/ empresa da sessao (Master Parceiros so via a empresa 1).
const ROTAS_ESCOPO_PROPRIO = [/^\/api\/master(\/|$)/, /^\/api\/pai(\/|$)/, /^\/api\/clientes-sem-conta(\/|$)/, /^\/api\/corretores(\/|$)/, /^\/api\/atendimento/, /^\/api\/gestao/, /^\/api\/site\//, /^\/api\/bot\//, /^\/api\/grupo\//, /^\/api\/meetings(\/|$)/, /^\/api\/meeting\//, /^\/api\/presenca$/, /^\/api\/assinatura(\/|$)/, /^\/api\/plataforma(\/|$)/, /^\/api\/ponte-edras(\/|$)/, /^\/api\/notificacoes(\/|$)/, /^\/api\/conector-ia(\/|$)/, /^\/api\/conector\//];

// Somente segmentos transacionais são filtrados por unidade. Catálogos
// compartilhados (produtos, clientes, fornecedores, unidades) continuam
// visíveis para todas as filiais — o isolamento vale para o dado operacional.
const SEGMENTOS_COM_ESCOPO = new Set([
  'vendas', 'venda', 'caixa', 'log-caixa', 'comandas', 'contas', 'tesouraria', 'nf',
  'estoque', 'wms', 'remessas', 'ponto', 'rh', 'ferias', 'holerites', 'funcionarios',
  'patrimonio', 'imoveis', 'logistica', 'frota', 'metas', 'compras', 'devolucoes',
  'chamados', 'eventos', 'ordens-servico', 'checklists', 'checklist', 'pdv-emergencial',
  'movimentos', 'auditoria', 'banco', 'financeiro', 'contabilidade', 'protocolo-entregas',
  'treinamentos', 'endomarketing', 'almoxarifado', 'suporte', 'leads', 'viagens',
  'pedidos-financeiro', 'garantias', 'cte', 'esocial', 'comunicados-filiais',
  'farmacia', 'avaliacoes', 'caixas'
]);

// Tentativas de /api/validar-senha por sessão (janela de 1 min): confirmar
// a própria senha é 1 chamada por ação; acima disso é teste de senha.
const TENTATIVAS_VALIDAR_SENHA = new Map();
function validarSenhaDentroDoLimite(usuario) {
  const chave = empresaIdDoUsuario(usuario) + ':' + String(usuario.id || usuario.matricula || '');
  const agoraMs = Date.now();
  const recentes = (TENTATIVAS_VALIDAR_SENHA.get(chave) || []).filter(t => agoraMs - t < 60000);
  recentes.push(agoraMs);
  TENTATIVAS_VALIDAR_SENHA.set(chave, recentes);
  if (TENTATIVAS_VALIDAR_SENHA.size > 1000) {
    for (const [k, v] of TENTATIVAS_VALIDAR_SENHA) if (!v.length || agoraMs - v[v.length - 1] >= 60000) TENTATIVAS_VALIDAR_SENHA.delete(k);
  }
  return recentes.length <= 10;
}

function segmentoDaRota(caminho) {
  return String(caminho || '').replace(/^\/api\//, '').split('/')[0];
}

function middlewareApi({ obterUsuario, obterDB, agora }) {
  if (typeof obterUsuario !== 'function') throw new Error('middlewareApi exige obterUsuario.');
  return async function (req, res, next) {
    const caminho = String(req.originalUrl || req.url || '').split('?')[0];
    if (!caminho.startsWith('/api/')) return next();
    // Rota pública não exige sessão, mas se houver sessão válida ela é
    // resolvida: sem isso, GET /api/produtos logado caía no ramo público
    // (empresa padrão) e vazava o catálogo da empresa 1 para as outras
    // (teste de vazamento multinegócio, 11/12/2026).
    if (rotaPublica(req.method, caminho)) {
      req.usuario = (await obterUsuario(req)) || null;
      // Cadastro publico de empresa nova ignora a sessao anterior: master
      // dentro de empresa sem liberacao, diretoria ou CEO nao podem barrar
      // a criacao da propria empresa/ADM (bug 22/12/2026).
      if (req.method === 'POST' && /^\/api\/cadastro-empresa(\/confirmar)?$/.test(caminho)) return next();
      // Token da diretoria não abre nem rota pública operacional (ex.:
      // catálogo da loja): a visão dela é só o consolidado do grupo.
      if (ehCorretorTerceiro(req.usuario) && !rotaPermitidaCorretor(caminho)) {
        return res.status(403).json({ sucesso: false, erro: 'Corretor/terceiro PJ só consulta o que foi liberado e registra a frequência.' });
      }
      if (ehDiretoriaGrupo(req.usuario) && !ehCeoGrupoEmEmpresa(req.usuario) && !rotaPermitidaDiretoria(caminho) && caminho !== '/api/login') {
        return res.status(403).json({ sucesso: false, erro: 'A diretoria do grupo tem visão consolidada somente leitura e não opera dentro das empresas (o meeting do grupo é a exceção, com escopo por papel).' });
      }
      // CEO dentro da empresa: rota pública também é só consulta.
      if (ehCeoGrupoEmEmpresa(req.usuario) && !rotaPermitidaCeoEmEmpresa(req.method, caminho)) {
        return res.status(403).json({ sucesso: false, erro: ERRO_CEO_SOMENTE_LEITURA });
      }
      return next();
    }

    const usuario = await obterUsuario(req);
    req.usuario = usuario || null;
    const db = typeof obterDB === 'function' ? obterDB() : null;
    const perfis = daEmpresaDoUsuario(usuario, (db && db.perfis_permissao) || []);

    if (!usuario) {
      registrarNegacao(db, { tipo: 'sem_sessao', metodo: req.method, rota: caminho, ip: req.ip, quando: agora ? agora() : new Date().toISOString() });
      return res.status(401).json({ sucesso: false, erro: 'Sessão inválida ou expirada. Faça login novamente.' });
    }

    // /api/validar-senha é só da própria sessão: a matrícula do corpo é
    // substituída pela da sessão (o chamador legítimo já manda a própria),
    // então a rota não serve p/ testar a senha de outro funcionário.
    if (caminho === '/api/validar-senha') {
      if (!validarSenhaDentroDoLimite(usuario)) {
        return res.status(429).json({ sucesso: false, erro: 'Muitas tentativas de validação de senha. Aguarde um minuto e tente de novo.' });
      }
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
      req.body.matricula = usuario.matricula || '';
    }

    // Permissao extra/bloqueio por usuario (configuracoes_sistema,
    // chave permissoes_extras_funcionario): anexado a sessao para a
    // matriz valer igual no servidor e na tela (modulos_usuario).
    if (db && usuario && usuario.id != null && !usuario.modulos_extras && !usuario.modulos_bloqueados) {
      try {
        const row = (db.configuracoes_sistema || []).find(r => String(r.chave || '') === 'permissoes_extras_funcionario'
          && Number(r.empresa_id || EMPRESA_PADRAO) === empresaIdDoUsuario(usuario));
        const mapa = row && row.valor ? JSON.parse(row.valor) : {};
        const registro = (mapa && typeof mapa === 'object' && mapa[String(usuario.id)]) || {};
        usuario.modulos_extras = Array.isArray(registro.extras) ? registro.extras : [];
        usuario.modulos_bloqueados = Array.isArray(registro.bloqueados) ? registro.bloqueados : [];
      } catch (e) { /* sem mapa, vale so a funcao */ }
    }

    // Segmento da empresa na sessao: tela de outro segmento nao entra
    // na permissao de ninguem (financeiro/gerente genericos incluiam
    // todos os segmentos). Fonte: config empresa_segmento, estado do
    // primeiro acesso ou cadastro da empresa.
    if (db && usuario && !usuario.empresa_segmento) {
      try {
        const empresaIdSessao = empresaIdDoUsuario(usuario);
        const cfgSeg = (db.configuracoes_sistema || []).find(r => String(r.chave || '') === 'empresa_segmento'
          && Number(r.empresa_id || EMPRESA_PADRAO) === empresaIdSessao);
        let seg = cfgSeg && cfgSeg.valor ? String(cfgSeg.valor).trim() : '';
        if (!seg) {
          const cfgEst = (db.configuracoes_sistema || []).find(r => String(r.chave || '') === 'primeiro_acesso_estado'
            && Number(r.empresa_id || EMPRESA_PADRAO) === empresaIdSessao);
          const est = cfgEst && cfgEst.valor ? JSON.parse(cfgEst.valor) : null;
          seg = est && est.segmento ? String(est.segmento).trim() : '';
        }
        if (!seg) {
          const emp = (db.empresas || []).find(e => Number(e.id) === empresaIdSessao);
          seg = emp && emp.segmento ? String(emp.segmento).trim() : '';
        }
        if (seg) usuario.empresa_segmento = seg;
      } catch (e) { /* sem segmento, generico nao recebe tela de segmento */ }
    }

    const decisao = autorizar(usuario, req.method, caminho, perfis);
    // Autorização pontual do administrador (2026-12-16): usuário sem a
    // permissão pede, o ADM autoriza na hora (senha/QR/cartão) e nasce
    // uma concessão curta (token no cabeçalho X-Autorizacao-Adm) só para
    // aquela tela (5 min, leitura) ou aquela ação (uso único). Não eleva
    // o perfil de ninguém; o registro fica em DB.autorizacoes (auditoria).
    if (!decisao.ok && db && concessaoAdmValida(db, usuario, req, caminho)) {
      return next();
    }
    if (!decisao.ok) {
      registrarNegacao(db, {
        tipo: 'sem_permissao',
        funcionario: usuario.nome || usuario.matricula || usuario.id,
        empresa_id: empresaIdDoUsuario(usuario),
        matricula: usuario.matricula || null,
        role: usuario.role || null,
        unidade_id: usuario.unidade_id || null,
        metodo: req.method,
        rota: caminho,
        motivo: decisao.erro,
        ip: req.ip,
        quando: agora ? agora() : new Date().toISOString()
      });
      return res.status(decisao.status).json({ sucesso: false, erro: decisao.erro });
    }

    // Reforço de escopo: usuário de filial não escolhe outra unidade no corpo.
    // Unidade liberada no mapa pode ser escolhida; qualquer outra volta
    // para a unidade do usuário. Sem mapa, só a própria unidade vale.
    const mapaFiliais = lerMapaFiliais(db && db.configuracoes_sistema, empresaIdDoUsuario(usuario));
    const unidadesLista = (db && db.unidades) || [];
    const { todas, unidadeId, unidades, empresaId } = escopoDe(req, mapaFiliais, unidadesLista);
    const escopoProprio = ROTAS_ESCOPO_PROPRIO.some(re => re.test(caminho));
    if (!escopoProprio && req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
      for (const chave of ['unidade_id', 'unidadeId']) {
        if (Object.prototype.hasOwnProperty.call(req.body, chave)) {
          const pedido = Number(req.body[chave]);
          const unidadePedida = unidadesLista.find(u => Number(u.id) === pedido);
          if (unidadePedida && Number(unidadePedida.empresa_id || EMPRESA_PADRAO) !== empresaId) {
            req.body[chave] = unidadeId || null;
          }
        }
      }
    }
    if (!todas && unidadeId && !escopoProprio && req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
      const visiveis = Array.isArray(unidades) ? unidades : [];
      for (const chave of ['unidade_id', 'unidadeId']) {
        if (Object.prototype.hasOwnProperty.call(req.body, chave)) {
          const pedido = Number(req.body[chave]);
          req.body[chave] = (Number.isFinite(pedido) && visiveis.includes(pedido)) ? pedido : unidadeId;
        }
      }
    }

    // Filtro de resposta (rede de segurança para rotas de leitura não ajustadas).
    // Por empresa vale para todo autenticado; por unidade, como antes.
    // controle_sistema é por empresa (uma linha por empresa_id); a rota de
    // estado já devolve só a linha da empresa da sessão.
    const filtrarUnidade = !todas && unidadeId && SEGMENTOS_COM_ESCOPO.has(segmentoDaRota(caminho));
    if (String(req.method).toUpperCase() === 'GET' && !escopoProprio && segmentoDaRota(caminho) !== 'controle-sistema') {
      const jsonOriginal = res.json.bind(res);
      res.json = function (payload) {
        try { payload = filtrarPorEmpresa(payload, empresaId); } catch (e) { /* nunca quebra a resposta */ }
        if (filtrarUnidade) {
          try { payload = filtrarPorEscopo(payload, unidades); } catch (e) { /* nunca quebra a resposta */ }
        }
        return jsonOriginal(payload);
      };
    }
    return next();
  };
}

function concessaoAdmValida(db, usuario, req, caminho) {
  try {
    const bruto = String((req.headers && (req.headers['x-autorizacao-adm'] || req.headers['X-Autorizacao-Adm'])) || '');
    const ponto = bruto.indexOf('.');
    if (ponto <= 0) return false;
    const id = bruto.slice(0, ponto);
    const token = bruto.slice(ponto + 1);
    if (!token) return false;
    const crypto = require('crypto');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const aut = (db.autorizacoes || []).find(a => a && String(a.id) === id && a.status === 'aprovada'
      && Number(a.empresa_id || EMPRESA_PADRAO) === empresaIdDoUsuario(usuario));
    if (!aut) return false;
    const dados = aut.dados_acao || {};
    if (!dados.token_hash || dados.token_hash !== hash) return false;
    if (String(aut.solicitante_id) !== String(usuario.id) && String(aut.solicitante_matricula || '') !== String(usuario.matricula || '')) return false;
    if (!dados.expira_em || Date.now() > Date.parse(dados.expira_em)) return false;
    const metodo = String(req.method || 'GET').toUpperCase();
    if (dados.escopo === 'acao') {
      if (dados.usado_em) return false;
      if (String(dados.acao || '') !== caminho) return false;
      dados.usado_em = new Date().toISOString();
      aut.dados_acao = dados;
      return true;
    }
    // Escopo tela: libera a leitura das APIs daquela tela por 5 minutos.
    // Escrita continua exigindo a senha do próprio usuário / ação pontual.
    if (metodo !== 'GET') return false;
    const modulo = moduloDaRota(metodo, caminho);
    const modulos = [].concat(modulo || []);
    if (modulos.includes(dados.modulo) || modulos.some(m => (dados.modulos || []).includes(m))) return true;
    if (modulo === 'admin' && dados.modulo) return true;
    if (!modulo) return true;
    return false;
  } catch { return false; }
}

function registrarNegacao(db, dados) {
  if (!db) return;
  try {
    db.log_acessos_negados = db.log_acessos_negados || [];
    db.log_acessos_negados.push({ id: (db.log_acessos_negados.length || 0) + 1, ...dados });
    if (db.log_acessos_negados.length > 500) db.log_acessos_negados = db.log_acessos_negados.slice(-500);
  } catch { /* registro é best-effort */ }
}

module.exports = { MODULOS_EDUCACAO,
  ROLES_ADMIN,
  MODULOS_COMUNS,
  MODULOS_SO_ADM,
  MODULOS_POR_ROLE,
  MODULOS_POR_NIVEL,
  nivelDe,
  ehAdminTotal,
  ehMatriz,
  podeVerTodasFiliais,
  lerMapaFiliais,
  unidadesVisiveis,
  MODULOS_POR_SEGMENTO,
  modulosDoUsuario,
  ehCorretorTerceiro,
  podeAcessarModulo,
  rotaPublica,
  autorizar,
  moduloDaRota,
  exigirAdmin,
  escopoDe,
  EMPRESA_PADRAO,
  empresaIdDoUsuario,
  daEmpresaDoUsuario,
  SEGMENTOS_COM_ESCOPO,
  filtrarLista,
  filtrarPorEscopo,
  filtrarPorEmpresa,
  middlewareApi,
  registrarNegacao,
  ehDiretoriaGrupo,
  ehCeoGrupoEmEmpresa,
  rotaPermitidaCeoEmEmpresa,
  ERRO_CEO_SOMENTE_LEITURA,
  rotaPermitidaDiretoria
};
