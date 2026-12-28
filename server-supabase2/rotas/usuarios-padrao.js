'use strict';

// =====================================================
// USUARIOS PRE-CADASTRADOS POR FUNCAO (Leandro, 2026-12-26)
//
// Cada segmento nasce com um usuario para cada funcao de
// trabalho (gerente, caixa, vendedor, lavador, mecanico...),
// para o ADM entrar, ver que as funcoes existem, validar e
// depois adicionar mais usuarios do mesmo tipo. Cada funcao
// abre so as telas dela (matriz em permissoes.js); permissao
// extra o usuario solicita e o ADM libera (fica liberado,
// registrado) ou bloqueia tela especifica de um usuario
// (ex.: gerente sem a tela que o ADM restringiu).
//
// Regras que nao quebram o existente:
//  - Idempotente: funcao que ja tem usuario (mesma matricula
//    padrao ou mesmo papel) NAO duplica nem sobrescreve.
//    Matricula padrao ocupada por outra pessoa/papel vira
//    conflito declarado, sem tocar no cadastro dela.
//  - Usuario pre-cadastrado nasce status PRE_CADASTRO com
//    senha temporaria e troca obrigatoria no 1o login; fora
//    da folha/eSocial ate o ADM validar (vira ATIVO).
//  - Senha temporaria nunca e conhecida/publica: aleatoria
//    (ou a que o ADM definir na tela), mostrada uma unica vez
//    a quem cria/gera; no banco so o hash.
//  - Cliente/aluno/responsavel/tutor/hospede NAO sao funcao
//    da equipe: nascem no cadastro do proprio segmento.
//  - Extras/bloqueios por usuario ficam em
//    configuracoes_sistema (sem coluna nova), mesmo padrao
//    de filiais_por_funcionario/cracha_segredos.
// =====================================================

const crypto = require('crypto');
const permissoes = require('../../permissoes');

const STATUS_PRE_CADASTRO = 'PRE_CADASTRO';
const CHAVE_ESTADO = 'usuarios_padrao_estado';
const CHAVE_EXTRAS = 'permissoes_extras_funcionario';

// [matricula, cargo, role, nivel, salario_base]
const F = {
  gerente: ['GERENTE', 'Gerente', 'gerente', 5, 4500],
  financeiro: ['FINANCEIRO', 'Financeiro', 'financeiro', 4, 3500],
  rh: ['RH', 'RH', 'rh', 4, 3500],
  supervisor: ['SUPERVISOR', 'Supervisor(a)', 'supervisor', 4, 3500],
  atendente: ['ATENDENTE', 'Atendente', 'atendente', 3, 1800],
  caixa: ['CAIXA', 'Caixa', 'caixa', 3, 2000],
  vendedor: ['VENDEDOR', 'Vendedor(a)', 'vendedor', 3, 2000],
  estoquista: ['ESTOQUISTA', 'Estoquista', 'estoquista', 2, 2200],
  produtor: ['PRODUTOR', 'Produtor(a)', 'producao', 2, 2200]
};
const BASE_COMERCIO = [F.gerente, F.financeiro, F.rh, F.supervisor, F.atendente, F.caixa, F.vendedor, F.estoquista];

const CATALOGO = {
  acougue: [F.gerente, F.financeiro, F.rh, F.supervisor,
    ['ACOUGUEIRO', 'Açougueiro(a)', 'acougueiro', 3, 2600],
    ['ATENDENTE-BALCAO', 'Atendente de balcão', 'atendente-acougue', 3, 2000],
    F.caixa, F.estoquista],
  mercearia: [F.gerente, F.financeiro, F.rh, F.supervisor, F.atendente, F.caixa,
    ['REPOSITOR', 'Repositor(a)', 'repositor', 2, 2000], F.estoquista],
  padaria: [F.gerente, F.financeiro, F.rh, F.supervisor,
    ['ATENDENTE-BALCAO', 'Atendente de balcão', 'atendente_balcao', 2, 1800],
    ['ATENDENTE-CAIXA', 'Atendente de caixa', 'atendente_caixa', 3, 2000],
    ['PADEIRO', 'Padeiro(a)', 'padeiro', 2, 2400], F.estoquista],
  restaurante: [F.gerente, F.financeiro, F.rh, F.supervisor,
    ['GARCOM', 'Garçom / garçonete', 'garcom', 3, 2200],
    ['COZINHEIRO', 'Cozinheiro(a)', 'cozinheiro', 3, 2800],
    F.atendente, F.caixa, F.estoquista],
  vestuario: [F.gerente, F.financeiro, F.rh, F.supervisor,
    ['VENDEDOR', 'Vendedor(a) de vestuário', 'vendedor-vestuario', 3, 2200],
    F.caixa, F.estoquista],
  autopecas: [F.gerente, F.financeiro, F.rh, F.supervisor,
    ['VENDEDOR', 'Vendedor(a) de autopeças', 'vendedor-autopecas', 3, 2600],
    F.atendente, F.caixa, F.estoquista],
  farmacia: [F.gerente, F.financeiro, F.rh,
    ['FARMACEUTICO', 'Farmacêutico(a)', 'farmaceutico', 5, 5500],
    ['BALCONISTA', 'Balconista de farmácia', 'balconista-farmacia', 3, 2400],
    F.caixa, F.estoquista],
  papelaria: [F.gerente, F.financeiro, F.rh, F.supervisor,
    ['ATENDENTE', 'Atendente de papelaria', 'atendente-papelaria', 3, 2000],
    F.vendedor, F.caixa, F.estoquista],
  eletronicos: [F.gerente, F.financeiro, F.rh, F.supervisor, F.vendedor,
    ['TECNICO', 'Técnico(a) de assistência', 'tecnico-eletronicos', 3, 3200],
    F.caixa, F.estoquista],
  moveis: [F.gerente, F.financeiro, F.rh, F.supervisor, F.vendedor,
    ['PROJETISTA', 'Projetista de móveis', 'projetista-moveis', 4, 3800],
    ['MONTADOR', 'Montador(a) / entregador(a)', 'montador-moveis', 2, 2600],
    F.caixa, F.estoquista],
  pizzaria: [F.gerente, F.financeiro, F.rh, F.supervisor,
    ['PIZZAIOLO', 'Pizzaiolo(a)', 'pizzaiolo', 3, 2800],
    F.atendente, F.caixa,
    ['ENTREGADOR', 'Entregador(a)', 'entregador-pizzaria', 2, 2400], F.estoquista],
  hospital: [
    ['DIRETOR-CLINICO', 'Diretor(a) clínico(a)', 'diretor-clinico', 5, 12000],
    ['MEDICO', 'Médico(a)', 'medico', 5, 12000],
    ['ENFERMEIRO', 'Enfermeiro(a)', 'enfermeiro', 4, 5500],
    ['RECEPCAO', 'Recepcionista hospitalar', 'recepcionista-hospital', 3, 2600],
    F.financeiro, F.rh, F.caixa],
  seguranca_corporativa: [
    ['COORDENADOR', 'Coordenador operacional', 'coordenador-operacional', 5, 4500],
    ['SUPERVISOR-SEGURANCA', 'Supervisor de segurança', 'supervisor-seguranca', 4, 3500],
    ['LIDER-POSTO', 'Líder de posto', 'lider-posto', 4, 3500],
    ['VIGILANTE', 'Vigilante', 'vigilante', 2, 2200],
    F.financeiro, F.rh],
  igrejas: [
    ['PASTOR', 'Pastor(a)', 'pastor', 5, 4500],
    ['SECRETARIA', 'Secretaria da igreja', 'secretaria-igreja', 3, 2200],
    ['TESOUREIRO', 'Tesoureiro(a) da igreja', 'tesoureiro-igreja', 4, 3500],
    ['LIDER-MINISTERIO', 'Líder de ministério', 'lider-ministerio', 3, 2200],
    F.rh],
  condominios: [
    ['SINDICO', 'Síndico(a)', 'sindico', 5, 4500],
    ['ADM-CONDOMINIO', 'Administrador(a) de condomínio', 'administrador-condominio', 4, 3500],
    ['PORTEIRO', 'Porteiro(a)', 'porteiro', 2, 2000],
    ['ZELADOR', 'Zelador(a)', 'zelador', 2, 2200],
    F.financeiro, F.rh],
  imobiliaria: [
    ['GERENTE-LOCACAO', 'Gerente de locação', 'gerente-locacao', 5, 4500],
    ['CORRETOR', 'Corretor(a) de imóveis', 'corretor-imobiliario', 3, 2500],
    ['ASSISTENTE-LOCACAO', 'Assistente de locação', 'assistente-locacao', 3, 2200],
    ['CORRETOR-CREDITO', 'Corretor(a) de crédito imobiliário', 'corretor-credito-imobiliario', 4, 3500],
    ['ANALISTA-CREDITO', 'Analista de crédito imobiliário', 'analista-credito-imobiliario', 4, 3500],
    F.financeiro, F.rh],
  logistica_armazens: [
    ['GERENTE', 'Gerente de logística', 'gerente', 5, 5500],
    ['ENCARREGADO', 'Encarregado(a) de logística', 'encarregado-logistica', 4, 3800],
    ['OPERADOR-LOGISTICO', 'Operador(a) logístico(a)', 'operador-logistico', 3, 2600],
    ['CONFERENTE', 'Conferente de armazém', 'conferente', 2, 2400],
    ['AUXILIAR-LOGISTICA', 'Auxiliar de logística', 'auxiliar-logistica', 2, 2000],
    ['MOTORISTA', 'Motorista', 'motorista', 2, 3200],
    F.financeiro, F.rh],
  educacao: [
    ['DIRETOR', 'Diretor(a) escolar', 'diretor-escolar', 5, 6500],
    ['COORDENADOR', 'Coordenador(a) pedagógico(a)', 'coordenador-pedagogico', 5, 5200],
    ['SECRETARIA', 'Secretaria escolar', 'secretaria-escolar', 3, 2800],
    ['PROFESSOR', 'Professor(a)', 'professor', 3, 3800],
    ['AUXILIAR', 'Auxiliar / monitor(a) escolar', 'auxiliar-escolar', 2, 2200],
    ['ORIENTADOR', 'Orientador(a) educacional', 'orientador-educacional', 4, 4500],
    ['BIBLIOTECARIO', 'Bibliotecário(a)', 'bibliotecario', 3, 3000],
    ['MERENDEIRA', 'Merendeira(o)', 'merendeira', 2, 2200],
    ['MOTORISTA-ESCOLAR', 'Motorista escolar', 'motorista-escolar', 2, 3200],
    F.financeiro, F.rh],
  veterinaria: [
    ['GERENTE', 'Gerente da clínica veterinária', 'gerente-veterinaria', 5, 6500],
    ['VETERINARIO', 'Veterinário(a)', 'veterinario', 5, 6500],
    ['AUXILIAR-VET', 'Auxiliar veterinário(a)', 'auxiliar-veterinario', 3, 2400],
    ['RECEPCAO-VET', 'Recepcionista da clínica', 'recepcionista-vet', 3, 2200],
    ['BANHISTA', 'Banhista / tosador(a)', 'banhista-tosador', 2, 2200],
    F.caixa, F.financeiro, F.rh],
  locadora_veiculos: [
    ['GERENTE', 'Gerente da locadora', 'gerente-locadora-veiculos', 5, 5500],
    ['ATENDENTE', 'Atendente da locadora', 'atendente-locadora', 3, 2400],
    ['VISTORIADOR', 'Vistoriador(a) de veículos', 'vistoriador-veiculos', 3, 2400],
    F.caixa, F.financeiro, F.rh],
  vendedora_veiculos: [
    ['GERENTE', 'Gerente da loja de veículos', 'gerente-loja-veiculos', 5, 6500],
    ['VENDEDOR', 'Vendedor(a) de veículos', 'vendedor-veiculos', 3, 2800],
    ['AVALIADOR', 'Avaliador(a) de veículos', 'avaliador-veiculos', 4, 3500],
    F.caixa, F.financeiro, F.rh],
  loja_departamentos: [
    ['GERENTE', 'Gerente da loja de departamentos', 'gerente-loja-departamentos', 5, 6500],
    ['SUPERVISOR', 'Supervisor(a) de departamento', 'supervisor-departamento', 4, 3800],
    ['VENDEDOR', 'Vendedor(a) de departamentos', 'vendedor-departamentos', 3, 2200],
    ['CAIXA', 'Caixa da loja de departamentos', 'caixa-loja-departamentos', 3, 2000],
    ['ESTOQUISTA', 'Estoquista de departamentos', 'estoquista-departamentos', 2, 2200],
    ['CREDIARISTA', 'Crediarista / analista de crédito da loja', 'crediarista-loja', 3, 2800],
    F.financeiro, F.rh],
  lava_car: [
    ['GERENTE', 'Gerente do lava car', 'gerente-lava-car', 5, 4500],
    ['ATENDENTE', 'Atendente do lava car', 'atendente-lava-car', 3, 2200],
    ['LAVADOR', 'Lavador(a)', 'lavador', 2, 2000],
    ['CAIXA', 'Caixa do lava car', 'caixa-lava-car', 3, 2000],
    F.financeiro, F.rh],
  mecanica: [
    ['GERENTE', 'Gerente da mecânica', 'gerente-mecanica', 5, 5500],
    ['ATENDENTE', 'Atendente-mecânico', 'atendente-mecanica', 3, 2800],
    ['MECANICO', 'Mecânico(a)', 'mecanico', 3, 3500],
    ['AUXILIAR', 'Auxiliar de mecânica', 'auxiliar-mecanica', 2, 2200],
    ['CAIXA', 'Caixa da mecânica', 'caixa-mecanica', 3, 2200],
    F.estoquista, F.financeiro, F.rh],
  resort: [
    ['GERENTE', 'Gerente do resort', 'gerente-resort', 5, 9000],
    ['RECEPCAO', 'Recepcionista do resort', 'recepcao-resort', 3, 2800],
    ['GOVERNANTA', 'Governanta', 'governanta', 4, 3800],
    ['CAMAREIRA', 'Camareira', 'camareira', 2, 2200],
    ['CONCIERGE', 'Concierge', 'concierge', 3, 3500],
    ['CAIXA', 'Caixa do resort', 'caixa-resort', 3, 2500],
    F.financeiro, F.rh],
  estacionamento: [
    ['GERENTE', 'Gerente do estacionamento', 'gerente-estacionamento', 5, 6000],
    ['OPERADOR', 'Operador de estacionamento', 'operador-estacionamento', 3, 2600],
    ['MANOBRISTA', 'Manobrista', 'manobrista', 2, 2300],
    ['CAIXA', 'Caixa do estacionamento', 'caixa-estacionamento', 3, 2500],
    F.financeiro, F.rh],
  fast_food: [
    ['GERENTE', 'Gerente do fast food', 'gerente-fast-food', 5, 6500],
    ['ATENDENTE', 'Atendente drive-thru', 'atendente-drive-thru', 3, 2600],
    ['COZINHA', 'Operador de cozinha (KDS)', 'operador-cozinha', 3, 2700],
    ['CAIXA', 'Caixa do fast food', 'caixa-fast-food', 3, 2500],
    ['ENTREGADOR', 'Entregador', 'entregador-fast-food', 2, 2400],
    F.estoquista, F.financeiro, F.rh],
  motel: [
    ['GERENTE', 'Gerente do motel', 'gerente-motel', 5, 7000],
    ['RECEPCAO', 'Recepcionista do motel', 'recepcao-motel', 3, 2800],
    ['GOVERNANTA', 'Governanta', 'governanta', 4, 3800],
    ['CAMAREIRA', 'Camareira', 'camareira', 2, 2200],
    ['CAIXA', 'Caixa do motel', 'caixa-motel', 3, 2500],
    F.financeiro, F.rh],
  academia: [
    ['GERENTE', 'Gerente da academia', 'gerente-academia', 5, 6500],
    ['RECEPCAO', 'Recepcionista da academia', 'recepcionista-academia', 3, 2400],
    ['PROFESSOR', 'Professor(a) da academia', 'professor-academia', 3, 3500],
    ['PERSONAL', 'Personal trainer', 'personal-academia', 3, 4000],
    ['CAIXA', 'Caixa da academia', 'caixa-academia', 3, 2200],
    F.financeiro, F.rh],
  posto_combustivel: [
    ['GERENTE', 'Gerente do posto', 'gerente-posto', 5, 6500],
    ['FRENTISTA', 'Frentista', 'frentista', 3, 2400],
    ['CAIXA', 'Caixa do posto', 'caixa-posto', 3, 2400],
    ['CONVENIENCIA', 'Atendente da loja de conveniência', 'atendente-conveniencia', 3, 2200],
    ['ESTOQUISTA', 'Estoquista do posto', 'estoquista-posto', 2, 2400],
    F.financeiro, F.rh],
  petshop: [
    ['GERENTE', 'Gerente do petshop', 'gerente-petshop', 5, 5500],
    ['ATENDENTE', 'Atendente do petshop', 'atendente-petshop', 3, 2200],
    ['BANHISTA', 'Banhista', 'banhista-petshop', 2, 2200],
    ['TOSADOR', 'Tosador(a)', 'tosador-petshop', 3, 2600],
    ['CAIXA', 'Caixa do petshop', 'caixa-petshop', 3, 2200],
    ['ESTOQUISTA', 'Estoquista do petshop', 'estoquista-petshop', 2, 2200],
    F.financeiro, F.rh],
  sorveteria: [
    ['GERENTE', 'Gerente da sorveteria', 'gerente-sorveteria', 5, 5500],
    ['ATENDENTE', 'Atendente da sorveteria', 'atendente-sorveteria', 3, 2200],
    ['SORVETEIRO', 'Sorveteiro(a)', 'sorveteiro', 3, 2600],
    ['PRODUCAO', 'Produção da sorveteria', 'producao-sorveteria', 2, 2400],
    ['CAIXA', 'Caixa da sorveteria', 'caixa-sorveteria', 3, 2200],
    ['ENTREGADOR', 'Entregador da sorveteria', 'entregador-sorveteria', 2, 2200],
    ['ESTOQUISTA', 'Estoquista da sorveteria', 'estoquista-sorveteria', 2, 2200],
    F.financeiro, F.rh],
  borracharia: [
    ['GERENTE', 'Gerente da borracharia', 'gerente-borracharia', 5, 5500],
    ['ATENDENTE', 'Atendente da borracharia', 'atendente-borracharia', 3, 2200],
    ['BORRACHEIRO', 'Borracheiro(a)', 'borracheiro', 3, 2800],
    ['ALINHADOR', 'Alinhador(a) / balanceador(a)', 'alinhador', 3, 3000],
    ['CAIXA', 'Caixa da borracharia', 'caixa-borracharia', 3, 2200],
    ['ESTOQUISTA', 'Estoquista da borracharia', 'estoquista-borracharia', 2, 2200],
    F.financeiro, F.rh],
  sacolao: [
    ['GERENTE', 'Gerente do sacolão', 'gerente-sacolao', 5, 5500],
    ['ATENDENTE', 'Atendente do sacolão', 'atendente-sacolao', 3, 2200],
    ['REPOSITOR', 'Repositor(a) de bancas', 'repositor', 2, 2200],
    ['CAIXA', 'Caixa do sacolão', 'caixa-sacolao', 3, 2200],
    ['ENTREGADOR', 'Entregador do sacolão', 'entregador-sacolao', 2, 2200],
    ['ESTOQUISTA', 'Estoquista do sacolão', 'estoquista-sacolao', 2, 2200],
    F.financeiro, F.rh],
  barbearia: [
    ['GERENTE', 'Gerente da barbearia', 'gerente-barbearia', 5, 5500],
    ['BARBEIRO', 'Barbeiro', 'barbeiro', 3, 2200],
    ['ATENDENTE', 'Atendente/recepção da barbearia', 'atendente-barbearia', 3, 2200],
    ['CAIXA', 'Caixa da barbearia', 'caixa-barbearia', 3, 2200],
    ['ESTOQUISTA', 'Estoquista da barbearia', 'estoquista-barbearia', 2, 2200],
    F.financeiro, F.rh],
  salao: [
    ['GERENTE', 'Gerente do salão', 'gerente-salao', 5, 5500],
    ['CABELEIREIRO', 'Cabeleireiro(a)', 'cabeleireiro', 3, 2200],
    ['MANICURE', 'Manicure/pedicure', 'manicure', 3, 2200],
    ['ESTETICISTA', 'Esteticista', 'esteticista', 3, 2200],
    ['ATENDENTE', 'Atendente/recepção do salão', 'atendente-salao', 3, 2200],
    ['CAIXA', 'Caixa do salão', 'caixa-salao', 3, 2200],
    ['ESTOQUISTA', 'Estoquista do salão', 'estoquista-salao', 2, 2200],
    F.financeiro, F.rh],
  geral: BASE_COMERCIO
};

function catalogoDoSegmento(segmento) {
  const lista = CATALOGO[String(segmento || '').trim()] || [];
  return lista.map(([matricula, cargo, role, nivel, salario]) => ({
    matricula, cargo, role, nivel_permissao: nivel, salario_base: salario
  }));
}

function norm(v) {
  return String(v || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
}

function gerarSenhaTemporaria() {
  // Legivel p/ o ADM entregar uma vez; troca obrigatoria no 1o login.
  return 'Tmp-' + crypto.randomBytes(6).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x') + '9';
}

function lerJSON(bruto, padrao) {
  try {
    const v = JSON.parse(bruto || 'null');
    return (v && typeof v === 'object') ? v : padrao;
  } catch (e) { return padrao; }
}

// Estado de cada funcao do catalogo na empresa (sem criar nada).
function situacaoFuncoes(DB, empresaId, segmento) {
  const funcionarios = (DB.funcionarios || []).filter(f => Number(f.empresa_id || 1) === Number(empresaId));
  return catalogoDoSegmento(segmento).map(funcao => {
    const porMatricula = funcionarios.find(f => norm(f.matricula) === norm(funcao.matricula));
    const porPapel = funcionarios.find(f => String(f.role || '').trim().toLowerCase() === funcao.role
      && String(f.status || '').toUpperCase() !== 'INATIVO');
    const existente = porMatricula || porPapel || null;
    let situacao = 'faltante';
    const papelExistente = porMatricula ? String(porMatricula.role || '').trim().toLowerCase() : '';
    // Legado 26/12: gerente da veterinaria nasceu com papel generico
    // 'gerente' (vazava todos os segmentos); conta como a funcao nova.
    const legadoGerenteVet = funcao.role === 'gerente-veterinaria' && papelExistente === 'gerente';
    if (porMatricula && papelExistente !== funcao.role && !legadoGerenteVet) situacao = 'conflito_matricula';
    else if (existente) situacao = String(existente.status || '').toUpperCase() === STATUS_PRE_CADASTRO ? 'pre_cadastrado' : 'existente';
    return {
      ...funcao,
      situacao,
      funcionario_id: existente ? existente.id : null,
      funcionario_nome: existente ? (existente.nome || '') : null,
      funcionario_matricula: existente ? (existente.matricula || '') : null,
      funcionario_status: existente ? (existente.status || '') : null
    };
  });
}

// Cria os faltantes (cargos + usuarios). ctx traz as primitivas do
// servidor atual; nada aqui cria cliente de banco nem le segredo.
function garantirUsuariosPadrao(ctx, { empresaId, segmento, senhaInicial }) {
  const { DB, nextId, hashSenha, agora, hoje, unidadeMatrizId, emailDe } = ctx;
  const catalogo = catalogoDoSegmento(segmento);
  const resultado = { segmento: segmento || null, total_funcoes: catalogo.length, criados: [], existentes: [], conflitos: [], cargos_criados: [] };
  if (!catalogo.length) return resultado;
  DB.cargos = DB.cargos || [];
  DB.funcionarios = DB.funcionarios || [];

  for (const funcao of catalogo) {
    const cargoExiste = DB.cargos.some(c => Number(c.empresa_id || 1) === Number(empresaId)
      && (norm(c.nome) === norm(funcao.cargo)
        || String(c.role || '').trim().toLowerCase() === funcao.role));
    if (!cargoExiste) {
      const cargo = {
        id: nextId('cargos'), nome: funcao.cargo, salario_base: funcao.salario_base,
        role: funcao.role, nivel_permissao: funcao.nivel_permissao,
        descricao: 'Função pré-cadastrada do segmento — o administrador valida e pode adicionar mais usuários deste tipo.',
        ativo: true, empresa_id: Number(empresaId), criado_em: agora(), atualizado_em: agora()
      };
      DB.cargos.push(cargo);
      resultado.cargos_criados.push(funcao.cargo);
    }
  }

  for (const item of situacaoFuncoes(DB, empresaId, segmento)) {
    if (item.situacao === 'conflito_matricula') {
      resultado.conflitos.push({ matricula: item.matricula, cargo: item.cargo, motivo: 'Matrícula padrão já usada por ' + (item.funcionario_nome || 'outro usuário') + ' — nada foi alterado.' });
      continue;
    }
    if (item.situacao !== 'faltante') {
      const existente = DB.funcionarios.find(f => String(f.id) === String(item.funcionario_id));
      if (existente && item.role === 'gerente-veterinaria'
        && String(existente.role || '').trim().toLowerCase() === 'gerente'
        && String(existente.status || '').toUpperCase() === STATUS_PRE_CADASTRO) {
        existente.role = 'gerente-veterinaria';
        existente.cargo = item.cargo;
        resultado.migrados = resultado.migrados || [];
        resultado.migrados.push({ matricula: item.funcionario_matricula, de: 'gerente', para: 'gerente-veterinaria' });
      }
      resultado.existentes.push({ matricula: item.funcionario_matricula, cargo: item.cargo, role: item.role, status: item.funcionario_status });
      continue;
    }
    const senha = senhaInicial || gerarSenhaTemporaria();
    const nome = item.cargo + ' (pré-cadastrado)';
    const emailsExistentes = DB.funcionarios
      .filter(f => Number(f.empresa_id || 1) === Number(empresaId)).map(f => f.email);
    const funcionario = {
      id: nextId('funcionarios'),
      matricula: item.matricula,
      nome,
      cargo: item.cargo,
      unidade_id: unidadeMatrizId || null,
      unidade_tipo: 'matriz',
      role: item.role,
      nivel_permissao: item.nivel_permissao,
      salario_base: item.salario_base,
      salario: item.salario_base,
      dependentes: 0, plano_saude: 0, vale_transporte: 0,
      jornada_diaria: 8,
      email: typeof emailDe === 'function' ? emailDe(nome, item.matricula, emailsExistentes) : null,
      senha_hash: hashSenha(senha),
      deve_trocar_senha: true,
      status: STATUS_PRE_CADASTRO,
      data_admissao: hoje(),
      empresa_id: Number(empresaId)
    };
    DB.funcionarios.push(funcionario);
    resultado.criados.push({
      funcionario_id: funcionario.id, matricula: item.matricula, cargo: item.cargo,
      role: item.role, nivel_permissao: item.nivel_permissao, senha_temporaria: senha
    });
  }
  return resultado;
}

function lerMapaExtras(contexto, empresaId) {
  return lerJSON(contexto.lerConfigEmpresa(CHAVE_EXTRAS, empresaId), {});
}
function salvarMapaExtras(contexto, empresaId, mapa) {
  contexto.salvarConfigEmpresa(CHAVE_EXTRAS, JSON.stringify(mapa), empresaId);
}
function lerEstado(contexto, empresaId) {
  return lerJSON(contexto.lerConfigEmpresa(CHAVE_ESTADO, empresaId), {});
}
function registrarEstado(contexto, empresaId, segmento, resultado, porMatricula) {
  const anterior = lerEstado(contexto, empresaId);
  const estado = {
    ...anterior,
    segmento: segmento || anterior.segmento || null,
    atualizado_em: contexto.agora(),
    atualizado_por: porMatricula || anterior.atualizado_por || null,
    total_funcoes: resultado.total_funcoes,
    matriculas: catalogoDoSegmento(segmento).map(f => f.matricula)
  };
  contexto.salvarConfigEmpresa(CHAVE_ESTADO, JSON.stringify(estado), empresaId);
  return estado;
}


// Telas internas dos segmentos do server-supabase2: a escrita nas
// colecoes e decidida pela funcao no handler do segmento. Liberar
// extra aqui prometeria uma tela que o servidor barraria ao gravar,
// entao recusa honesta: dentro do segmento, o ADM troca o cargo.
const PREFIXOS_SEGMENTO_V2 = ['lav-', 'mec-', 'resort-', 'est-', 'ff-', 'motel-', 'acad-', 'ldep-'];
function moduloSegmentoV2(modulo) {
  return PREFIXOS_SEGMENTO_V2.some(prefixo => String(modulo || '').startsWith(prefixo));
}
const ERRO_SEGMENTO_V2 = 'Tela interna do segmento: quem manda é a função do usuário. Para liberar, o administrador troca o cargo/função dele em Funcionários; permissão extra vale para as telas gerais do ERP.';

function ehAdmin(usuario) {
  return permissoes.ehAdminTotal(usuario) || (usuario && usuario.master === true);
}

function registrarUsuariosPadrao(app, contexto) {
  const { obterDB, empresaIdDe, daEmpresa, saveDB, agora, erroCliente } = contexto;

  function contextoGarantir(req, empresaId) {
    const DB = obterDB();
    const matriz = daEmpresa(empresaId, DB.unidades || []).find(u => u.e_matriz || String(u.tipo || '').toLowerCase() === 'matriz')
      || daEmpresa(empresaId, DB.unidades || [])[0] || null;
    return {
      DB, nextId: contexto.nextId, hashSenha: contexto.hashSenha, agora, hoje: contexto.hoje,
      unidadeMatrizId: matriz ? matriz.id : null,
      emailDe: typeof contexto.emailFuncionarioDe === 'function'
        ? (nome, matricula, existentes) => contexto.emailFuncionarioDe(empresaId, nome, matricula, existentes)
        : null
    };
  }
  function segmentoDaEmpresa(empresaId) {
    return String(contexto.segmentoEmpresa(empresaId) || '').trim();
  }
  function recusarSemSegmento(res) {
    return res.status(400).json({ sucesso: false, erro: 'A empresa ainda não tem segmento definido — conclua o primeiro acesso escolhendo o segmento; os usuários de cada função nascem junto.' });
  }

  app.get('/api/v2/usuarios-padrao', (req, res) => {
    if (!ehAdmin(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador vê os usuários pré-cadastrados por função.' });
    const empresaId = empresaIdDe(req);
    const segmento = segmentoDaEmpresa(empresaId);
    if (!segmento) return recusarSemSegmento(res);
    const DB = obterDB();
    const mapa = lerMapaExtras(contexto, empresaId);
    const funcoes = situacaoFuncoes(DB, empresaId, segmento).map(item => {
      const registro = item.funcionario_id != null ? (mapa[String(item.funcionario_id)] || {}) : {};
      const funcionario = item.funcionario_id != null
        ? daEmpresa(req, DB.funcionarios || []).find(f => String(f.id) === String(item.funcionario_id)) : null;
      const modulos = funcionario
        ? permissoes.modulosDoUsuario({ ...funcionario, empresa_segmento: segmento, modulos_extras: registro.extras || [], modulos_bloqueados: registro.bloqueados || [] }, DB.perfis_permissao || [])
        : null;
      return {
        ...item,
        modulos_extras: registro.extras || [],
        modulos_bloqueados: registro.bloqueados || [],
        modulos_efetivos: modulos === null ? null : [...modulos].sort()
      };
    });
    return res.json({ sucesso: true, segmento, estado: lerEstado(contexto, empresaId), funcoes });
  });

  app.post('/api/v2/usuarios-padrao/garantir', (req, res) => {
    if (!ehAdmin(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador cria os usuários pré-cadastrados.' });
    if (!contexto.confirmarSenhaDaSessao(req, res)) return;
    const empresaId = empresaIdDe(req);
    const segmento = segmentoDaEmpresa(empresaId);
    if (!segmento) return recusarSemSegmento(res);
    const senhaInicial = typeof (req.body || {}).senha_inicial === 'string' ? req.body.senha_inicial : '';
    if (senhaInicial && (senhaInicial.length < 8 || !/[A-Za-z]/.test(senhaInicial) || !/\d/.test(senhaInicial))) {
      return res.status(400).json({ sucesso: false, erro: 'Senha inicial precisa ter no mínimo 8 caracteres, com letras e números.' });
    }
    const resultado = garantirUsuariosPadrao(contextoGarantir(req, empresaId), { empresaId, segmento, senhaInicial: senhaInicial || null });
    const estado = registrarEstado(contexto, empresaId, segmento, resultado, req.usuario && req.usuario.matricula);
    saveDB(['funcionarios', 'cargos', 'configuracoes_sistema']);
    return res.json({
      sucesso: true, segmento, estado,
      total_funcoes: resultado.total_funcoes,
      criados: resultado.criados, existentes: resultado.existentes, conflitos: resultado.conflitos,
      mensagem: resultado.criados.length
        ? resultado.criados.length + ' usuário(s) pré-cadastrado(s). Anote as senhas temporárias (aparecem só agora), valide cada função e entregue a matrícula ao funcionário — ele troca a senha no primeiro acesso.'
        : 'Todas as funções do segmento já têm usuário — nada foi duplicado nem alterado.'
    });
  });

  app.post('/api/v2/usuarios-padrao/validar', (req, res) => {
    if (!ehAdmin(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador valida os usuários pré-cadastrados.' });
    if (!contexto.confirmarSenhaDaSessao(req, res)) return;
    const empresaId = empresaIdDe(req);
    const DB = obterDB();
    const b = req.body || {};
    const alvos = daEmpresa(req, DB.funcionarios || []).filter(f =>
      String(f.status || '').toUpperCase() === STATUS_PRE_CADASTRO
      && (b.todos === true || String(f.id) === String(b.funcionario_id || '')));
    if (!alvos.length) return res.status(404).json({ sucesso: false, erro: 'Nenhum usuário pré-cadastrado aguardando validação.' });
    for (const f of alvos) { f.status = 'ATIVO'; f.atualizado_em = agora(); }
    const restantes = daEmpresa(req, DB.funcionarios || [])
      .filter(f => String(f.status || '').toUpperCase() === STATUS_PRE_CADASTRO).length;
    const estado = lerEstado(contexto, empresaId);
    if (!restantes) {
      estado.validado_em = agora();
      estado.validado_por = (req.usuario && req.usuario.matricula) || null;
      contexto.salvarConfigEmpresa(CHAVE_ESTADO, JSON.stringify(estado), empresaId);
    }
    saveDB(['funcionarios', 'configuracoes_sistema']);
    return res.json({
      sucesso: true, validados: alvos.map(f => ({ funcionario_id: f.id, matricula: f.matricula, cargo: f.cargo })),
      restantes, estado,
      mensagem: alvos.length + ' usuário(s) validado(s) e ativo(s). Edite o nome para o da pessoa real em Funcionários quando entregar o acesso.'
    });
  });

  app.post('/api/v2/usuarios-padrao/gerar-senha', (req, res) => {
    if (!ehAdmin(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador gera senha temporária.' });
    if (!contexto.confirmarSenhaDaSessao(req, res)) return;
    const DB = obterDB();
    const alvo = daEmpresa(req, DB.funcionarios || []).find(f => String(f.id) === String((req.body || {}).funcionario_id || ''));
    if (!alvo) return res.status(404).json({ sucesso: false, erro: 'Funcionário não encontrado nesta empresa.' });
    if (String(alvo.status || '').toUpperCase() !== STATUS_PRE_CADASTRO) {
      return res.status(400).json({ sucesso: false, erro: 'Senha temporária por aqui é só para usuário pré-cadastrado ainda não validado. Para os demais, use a redefinição de senha do administrador.' });
    }
    const senha = gerarSenhaTemporaria();
    alvo.senha_hash = contexto.hashSenha(senha);
    alvo.deve_trocar_senha = true;
    alvo.atualizado_em = agora();
    saveDB(['funcionarios']);
    return res.json({ sucesso: true, matricula: alvo.matricula, senha_temporaria: senha, mensagem: 'Senha temporária gerada — anote agora, ela não aparece de novo. O funcionário troca no primeiro acesso.' });
  });

  // Liberar/bloquear tela especifica de um usuario (ADM decide).
  app.post('/api/v2/usuarios-padrao/permissao-extra', (req, res) => {
    if (!ehAdmin(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador libera ou bloqueia tela de um usuário.' });
    if (!contexto.confirmarSenhaDaSessao(req, res)) return;
    const empresaId = empresaIdDe(req);
    const DB = obterDB();
    const b = req.body || {};
    const modulo = String(b.modulo || '').trim().slice(0, 80);
    const acao = String(b.acao || '').trim().toLowerCase();
    if (!modulo || !['liberar', 'bloquear', 'remover'].includes(acao)) {
      return res.status(400).json({ sucesso: false, erro: 'Informe a tela (módulo) e a ação: liberar, bloquear ou remover.' });
    }
    if (permissoes.MODULOS_SO_ADM.includes(modulo)) {
      return res.status(400).json({ sucesso: false, erro: 'Esta tela é só do administrador e não pode ser liberada para outro usuário.' });
    }
    if (moduloSegmentoV2(modulo)) return res.status(400).json({ sucesso: false, erro: ERRO_SEGMENTO_V2 });
    const alvo = daEmpresa(req, DB.funcionarios || []).find(f => String(f.id) === String(b.funcionario_id || ''));
    if (!alvo) return res.status(404).json({ sucesso: false, erro: 'Funcionário não encontrado nesta empresa.' });
    if (permissoes.ehAdminTotal(alvo)) return res.status(400).json({ sucesso: false, erro: 'Administrador já tem todas as telas.' });
    const mapa = lerMapaExtras(contexto, empresaId);
    const registro = mapa[String(alvo.id)] || { extras: [], bloqueados: [] };
    registro.extras = (registro.extras || []).filter(m => m !== modulo);
    registro.bloqueados = (registro.bloqueados || []).filter(m => m !== modulo);
    if (acao === 'liberar') registro.extras.push(modulo);
    if (acao === 'bloquear') registro.bloqueados.push(modulo);
    registro.atualizado_em = agora();
    registro.atualizado_por = (req.usuario && req.usuario.matricula) || null;
    mapa[String(alvo.id)] = registro;
    salvarMapaExtras(contexto, empresaId, mapa);
    saveDB(['configuracoes_sistema']);
    const modulos = permissoes.modulosDoUsuario(
      { ...alvo, empresa_segmento: segmentoDaEmpresa(empresaId), modulos_extras: registro.extras, modulos_bloqueados: registro.bloqueados },
      DB.perfis_permissao || []);
    return res.json({
      sucesso: true, funcionario_id: alvo.id, matricula: alvo.matricula, modulo, acao,
      modulos_extras: registro.extras, modulos_bloqueados: registro.bloqueados,
      modulos_efetivos: modulos === null ? null : [...modulos].sort(),
      mensagem: acao === 'liberar' ? 'Tela liberada para ' + alvo.matricula + ' (fica liberada até o administrador remover).'
        : acao === 'bloquear' ? 'Tela bloqueada para ' + alvo.matricula + '.'
        : 'Liberação/bloqueio removido — volta a valer a permissão da função.'
    });
  });

  // Usuario pede uma tela a mais; o pedido vai para o ADM decidir
  // (Autorizacoes). Aprovado = liberado de forma permanente.
  app.post('/api/v2/usuarios-padrao/solicitar-modulo', (req, res) => {
    const u = req.usuario;
    if (!u) return res.status(401).json({ sucesso: false, erro: 'Sessão obrigatória para solicitar permissão.' });
    const modulo = String((req.body || {}).modulo || '').trim().slice(0, 80);
    const descricao = String((req.body || {}).descricao || '').trim().slice(0, 300);
    if (!modulo) return res.status(400).json({ sucesso: false, erro: 'Informe a tela que você precisa acessar.' });
    if (permissoes.MODULOS_SO_ADM.includes(modulo)) {
      return res.status(400).json({ sucesso: false, erro: 'Esta tela é só do administrador e não pode ser liberada.' });
    }
    if (moduloSegmentoV2(modulo)) return res.status(400).json({ sucesso: false, erro: ERRO_SEGMENTO_V2 });
    const DB = obterDB();
    DB.autorizacoes = DB.autorizacoes || [];
    let aut = daEmpresa(req, DB.autorizacoes).find(a => a.status === 'pendente' && a.tipo_acao === 'permissao_extra'
      && String(a.solicitante_id) === String(u.id)
      && String((a.dados_acao || {}).modulo || '') === modulo);
    if (!aut) {
      aut = {
        id: contexto.nextId('autorizacoes'), codigo: 'AUT-' + Date.now(), tipo_acao: 'permissao_extra',
        solicitante_id: u.id, solicitante_matricula: u.matricula || '', solicitante_nome: u.nome || '',
        dados_acao: { modulo, descricao }, motivo: descricao || ('Liberar a tela ' + modulo),
        status: 'pendente', data_solicitacao: agora(), criado_em: agora(),
        empresa_id: empresaIdDe(req)
      };
      DB.autorizacoes.push(aut);
      saveDB(['autorizacoes']);
    }
    return res.json({ sucesso: true, autorizacao_id: aut.id, status: aut.status, mensagem: 'Solicitação enviada ao administrador. Se ele aprovar, a tela fica liberada para você.' });
  });

  app.post('/api/v2/usuarios-padrao/decidir-solicitacao', (req, res) => {
    if (!ehAdmin(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador decide solicitação de permissão.' });
    if (!contexto.confirmarSenhaDaSessao(req, res)) return;
    const empresaId = empresaIdDe(req);
    const DB = obterDB();
    const b = req.body || {};
    const decisao = String(b.decisao || '').trim().toLowerCase();
    if (!['aprovada', 'negada'].includes(decisao)) return res.status(400).json({ sucesso: false, erro: 'Decisão inválida — use aprovada ou negada.' });
    const aut = daEmpresa(req, DB.autorizacoes || []).find(a => String(a.id) === String(b.autorizacao_id || '') && a.tipo_acao === 'permissao_extra');
    if (!aut) return res.status(404).json({ sucesso: false, erro: 'Solicitação de permissão não encontrada.' });
    if (aut.status !== 'pendente') return res.status(409).json({ sucesso: false, erro: 'Esta solicitação já foi decidida.' });
    const modulo = String((aut.dados_acao || {}).modulo || '').trim();
    if (decisao === 'aprovada') {
      if (!modulo || permissoes.MODULOS_SO_ADM.includes(modulo)) {
        return res.status(400).json({ sucesso: false, erro: 'Tela só do administrador não pode ser liberada.' });
      }
      const alvo = daEmpresa(req, DB.funcionarios || []).find(f => String(f.id) === String(aut.solicitante_id));
      if (!alvo) return res.status(404).json({ sucesso: false, erro: 'Funcionário solicitante não encontrado nesta empresa.' });
      const mapa = lerMapaExtras(contexto, empresaId);
      const registro = mapa[String(alvo.id)] || { extras: [], bloqueados: [] };
      registro.extras = [...new Set([...(registro.extras || []), modulo])];
      registro.bloqueados = (registro.bloqueados || []).filter(m => m !== modulo);
      registro.atualizado_em = agora();
      registro.atualizado_por = (req.usuario && req.usuario.matricula) || null;
      mapa[String(alvo.id)] = registro;
      salvarMapaExtras(contexto, empresaId, mapa);
    }
    aut.status = decisao;
    aut.autorizador_id = req.usuario.id;
    aut.autorizador_matricula = req.usuario.matricula || '';
    aut.autorizador_nome = req.usuario.nome || '';
    aut.meio_autorizacao = 'senha';
    aut.data_autorizacao = agora();
    saveDB(['autorizacoes', 'configuracoes_sistema']);
    return res.json({
      sucesso: true, decisao, modulo,
      detalhe: decisao === 'aprovada'
        ? 'Tela ' + modulo + ' liberada para ' + (aut.solicitante_matricula || aut.solicitante_nome || 'o solicitante') + ' — fica liberada até o administrador remover em Permissões.'
        : 'Solicitação negada — nada foi liberado.'
    });
  });
}

module.exports = {
  registrarUsuariosPadrao, garantirUsuariosPadrao, catalogoDoSegmento,
  situacaoFuncoes, gerarSenhaTemporaria, STATUS_PRE_CADASTRO,
  CHAVE_ESTADO, CHAVE_EXTRAS
};
