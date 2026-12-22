'use strict';
/**
 * Recrutamento e Seleção (vagas das empresas) — núcleo puro.
 * Estado por empresa em configuracoes_sistema (chave 'recrutamento').
 * Sem publicar vaga, nada muda para a empresa (Assados idêntica).
 * Dado pessoal de candidato só existe dentro do estado da empresa da
 * vaga; exclusão LGPD apaga o candidato e suas aplicações.
 */
const crypto = require('crypto');

const ETAPAS_PADRAO = [
  { id: 'triagem', rotulo: 'Triagem' },
  { id: 'teste', rotulo: 'Teste' },
  { id: 'entrevista', rotulo: 'Entrevista' },
  { id: 'proposta', rotulo: 'Proposta' },
  { id: 'contratado', rotulo: 'Contratado' },
  { id: 'reprovado', rotulo: 'Reprovado' }
];
const TIPOS_VAGA = ['CLT', 'PJ', 'Estágio', 'Temporário', 'Autônomo', 'Outro'];
// Estados da vaga (Leandro 21/12): pendente (rascunho/aguardando
// inicio), ativa (recebendo inscricoes), suspensa (limite de
// candidatos atingido ou suspensa pelo RH — nao e preenchida),
// preenchida, cancelada e reaberta (voltou a receber inscricoes).
const SITUACOES_VAGA = { pendente: 'Pendente', ativa: 'Ativa', suspensa: 'Suspensa', preenchida: 'Preenchida', cancelada: 'Cancelada', reaberta: 'Reaberta' };
const LIMITES = { vagas: 200, candidatos: 2000, contas_candidato: 5000, testes: 1000, perguntas: 50, aplicacoes: 4000, auditoria: 500 };
// Foto e perfil opcional do candidato (Leandro 21/12): tudo
// autodeclarado e opcional, com aceite especifico (LGPD). Nunca
// bloqueia candidatura nem entra em triagem automatica.
const OPCOES_GENERO = { feminino: 'Feminino', masculino: 'Masculino', nao_binario: 'Não binário', outro: 'Outro', prefiro_nao_informar: 'Prefiro não informar' };
const OPCOES_COR_RACA = { branca: 'Branca', preta: 'Preta', parda: 'Parda', amarela: 'Amarela', indigena: 'Indígena', prefiro_nao_informar: 'Prefiro não informar' };
const OPCOES_PCD = { sim: 'Sim — sou PCD', nao: 'Não', prefiro_nao_informar: 'Prefiro não informar' };
// Foto do candidato (Leandro 21/12, "muito pequeno"): a tela aceita
// foto de celular de ate 15 MB e comprime no navegador (max 1200px,
// JPEG) antes de enviar; o servidor guarda ate 2 MB e recusa
// dimensoes absurdas (protecao contra imagem-bomba).
const FOTO_CANDIDATO_MAX_BYTES = 2 * 1024 * 1024;
const FOTO_CANDIDATO_MAX_PIXELS = 40 * 1000 * 1000;
const FOTO_CANDIDATO_MAX_DIMENSAO = 10000;
// Teste de exemplo pronto (Leandro 21/12): um clique cria perguntas e
// respostas para testar o fluxo; a empresa usa como está ou cria o seu.
const TESTE_EXEMPLO = {
  titulo: 'Teste de exemplo — atendimento e caixa',
  descricao: 'Exemplo pronto para testar o recrutamento. Múltipla escolha corrige sozinha; a última pergunta é aberta para o RH ler.',
  tempo_minutos: 15,
  embaralhar: false,
  perguntas: [
    { tipo: 'multipla', enunciado: 'Quanto é 2 + 2?', alternativas: ['3', '4', '5', '6'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'O cliente pagou uma compra de R$ 37,50 com uma nota de R$ 50,00. Qual é o troco?', alternativas: ['R$ 11,50', 'R$ 12,50', 'R$ 13,50', 'R$ 22,50'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'Você encontrou um produto vencido na prateleira. O que faz?', alternativas: ['Deixa lá para vender mais barato', 'Retira da venda e avisa o responsável', 'Troca a etiqueta de validade', 'Esconde atrás dos outros produtos'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'A fila do caixa cresceu e um cliente está impaciente. Qual é a melhor atitude?', alternativas: ['Ignorar e continuar no mesmo ritmo', 'Atender por ordem de chegada, com calma, e avisar o responsável para ajudar', 'Passar o cliente impaciente na frente de todos', 'Fechar o caixa até a fila diminuir'], gabarito: 1 },
    { tipo: 'dissertativa', enunciado: 'Conte sua experiência com atendimento ao cliente (ou por que quer trabalhar nesta área).' }
  ]
};

// Testes de inferencia/raciocinio prontos (Leandro 21/12): pegar o
// modelo e usar. Multipla escolha corrige sozinha; a dissertativa vai
// ao avaliador/RH dar a nota, somando com a multipla na nota final.
const MODELOS_INFERENCIA = [
  { id: 'inferencia-logica', titulo: 'Inferência — raciocínio lógico', descricao: 'Sequências, ordem e dedução lógica.', tempo_minutos: 15, embaralhar: false, perguntas: [
    { tipo: 'multipla', enunciado: 'Qual é o próximo número da sequência 2, 6, 12, 20, 30, …?', alternativas: ['36', '40', '42', '44'], gabarito: 2 },
    { tipo: 'multipla', enunciado: 'Ana é mais alta que Bia. Bia é mais alta que Caio. Quem é o mais baixo?', alternativas: ['Ana', 'Bia', 'Caio', 'Não dá para saber'], gabarito: 2 },
    { tipo: 'multipla', enunciado: 'Todos os funcionários usam crachá. Maria é funcionária. O que se pode concluir?', alternativas: ['Maria usa crachá', 'Maria não usa crachá', 'Só Maria usa crachá', 'Nada se pode concluir'], gabarito: 0 },
    { tipo: 'multipla', enunciado: 'Se hoje é quarta-feira, que dia será daqui a 10 dias?', alternativas: ['Sexta-feira', 'Sábado', 'Domingo', 'Segunda-feira'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'Uma caixa tem 3 bolas vermelhas e 1 azul. Tirando uma sem olhar, o que é mais provável?', alternativas: ['Sair azul', 'Sair vermelha', 'É igual', 'Não sair nenhuma'], gabarito: 1 },
    { tipo: 'dissertativa', enunciado: 'Explique como você descobriu o próximo número da sequência 2, 6, 12, 20, 30.' }
  ] },
  { id: 'inferencia-verbal', titulo: 'Inferência — interpretação de texto', descricao: 'Concluir o que o texto diz sem estar escrito com todas as letras.', tempo_minutos: 15, embaralhar: false, perguntas: [
    { tipo: 'multipla', enunciado: '“João chegou encharcado e guardou o guarda-chuva quebrado.” O que se pode inferir?', alternativas: ['Estava chovendo e o guarda-chuva não protegeu bem', 'João foi à praia', 'João comprou um guarda-chuva novo', 'Não choveu'], gabarito: 0 },
    { tipo: 'multipla', enunciado: '“A loja fechou mais cedo porque o movimento estava fraco.” Qual foi a causa do fechamento?', alternativas: ['Falta de funcionários', 'Poucos clientes', 'Reforma da loja', 'Feriado'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'Qual frase tem o mesmo sentido de “Ele não deixou de comparecer”?', alternativas: ['Ele faltou', 'Ele compareceu', 'Ele chegou atrasado', 'Ele foi embora'], gabarito: 1 },
    { tipo: 'multipla', enunciado: '“Maria economizou o ano todo e, em dezembro, comprou a moto à vista.” O que se pode concluir?', alternativas: ['Maria fez um empréstimo', 'Maria juntou dinheiro para comprar sem parcelar', 'Maria ganhou a moto', 'Maria vendeu a moto'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'Num aviso: “Proibido estacionar em frente ao portão.” Qual é o objetivo principal?', alternativas: ['Enfeitar o portão', 'Manter a passagem livre', 'Vender vagas', 'Avisar do feriado'], gabarito: 1 },
    { tipo: 'dissertativa', enunciado: 'Leia: “O cliente olhou o relógio três vezes enquanto esperava.” O que isso sugere sobre o cliente? Explique.' }
  ] },
  { id: 'inferencia-numeros', titulo: 'Inferência — números e proporções', descricao: 'Contas do dia a dia, porcentagem e proporção.', tempo_minutos: 15, embaralhar: false, perguntas: [
    { tipo: 'multipla', enunciado: 'Um produto de R$ 80 teve 25% de desconto. Quanto custa agora?', alternativas: ['R$ 55', 'R$ 60', 'R$ 65', 'R$ 75'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'Se 3 padeiros fazem 90 pães em 1 hora, quantos pães 1 padeiro faz em 1 hora, no mesmo ritmo?', alternativas: ['20', '30', '45', '90'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'Qual número completa a proporção 4 está para 8 assim como 6 está para …?', alternativas: ['10', '12', '14', '16'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'Uma receita para 4 pessoas usa 200 g de farinha. Para 10 pessoas, quanta farinha?', alternativas: ['400 g', '500 g', '600 g', '1 kg'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'O estoque tinha 120 unidades e venderam 30. Que fração do estoque foi vendida?', alternativas: ['Um meio', 'Um terço', 'Um quarto', 'Um quinto'], gabarito: 2 },
    { tipo: 'dissertativa', enunciado: 'Explique como você calcularia o troco de uma compra de R$ 63,70 paga com R$ 100.' }
  ] },
  { id: 'inferencia-trabalho', titulo: 'Inferência — situações do trabalho', descricao: 'Prioridade, consequência e bom senso no serviço.', tempo_minutos: 15, embaralhar: false, perguntas: [
    { tipo: 'multipla', enunciado: 'Faltam 10 minutos para fechar e chega uma entrega grande. Qual é a melhor primeira atitude?', alternativas: ['Recusar a entrega sem avisar ninguém', 'Conferir a nota, avisar o responsável e organizar o recebimento', 'Deixar tudo na rua até amanhã', 'Assinar sem conferir'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'Você percebe que o preço na prateleira está diferente do caixa. O que fazer?', alternativas: ['Cobrar o maior e ficar quieto', 'Avisar o responsável para corrigir e atender o cliente pelo preço anunciado', 'Esconder a etiqueta', 'Mandar o cliente embora'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'Um colega faltou e o setor ficou sozinho com fila. O que se pode inferir da melhor decisão?', alternativas: ['Fechar o setor', 'Priorizar o atendimento e pedir ajuda a outro setor', 'Atender só conhecidos', 'Ir embora também'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'O estoque de um item que vende muito está acabando. Qual consequência é mais provável se ninguém pedir reposição?', alternativas: ['Vender mais', 'Faltar produto e perder venda', 'O preço baixar sozinho', 'Nada acontece'], gabarito: 1 },
    { tipo: 'multipla', enunciado: 'Um cliente reclama de um produto estragado. Qual atitude resolve melhor?', alternativas: ['Discutir com o cliente', 'Ouvir, trocar o produto conforme a regra da loja e avisar o responsável', 'Ignorar', 'Culpar outro funcionário na frente dele'], gabarito: 1 },
    { tipo: 'dissertativa', enunciado: 'Conte uma situação em que você precisou decidir rápido no trabalho ou em casa. O que você fez e por quê?' }
  ] }
];

function estadoPadrao() {
  return { vagas: [], candidatos: [], contas_candidato: [], testes: [], aplicacoes: [], liberacoes_rh: [], etapas: ETAPAS_PADRAO.map(e => ({ ...e })), auditoria: [] };
}
function arr(v) { return Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []; }
function normalizarEstado(bruto) {
  const b = (bruto && typeof bruto === 'object' && !Array.isArray(bruto)) ? bruto : {};
  const e = estadoPadrao();
  e.vagas = arr(b.vagas); e.candidatos = arr(b.candidatos); e.contas_candidato = arr(b.contas_candidato); e.testes = arr(b.testes);
  e.aplicacoes = arr(b.aplicacoes); e.liberacoes_rh = arr(b.liberacoes_rh); e.auditoria = arr(b.auditoria);
  if (Array.isArray(b.etapas) && b.etapas.length) {
    const etapas = b.etapas.filter(x => x && x.id && x.rotulo).map(x => ({ id: String(x.id).slice(0, 40), rotulo: String(x.rotulo).slice(0, 60) }));
    if (etapas.length >= 2) e.etapas = etapas;
  }
  return e;
}
function novoId(prefixo) { return prefixo + '-' + Date.now().toString(36) + '-' + crypto.randomBytes(5).toString('hex'); }
function texto(v, max) { return String(v == null ? '' : v).trim().slice(0, max); }
// Campo de texto de verdade: objeto/array/booleano/número não vira
// "[object Object]" nem "123" em silêncio (2026-12-13, matriz de
// duplicidade/vazios). Ausente/null = não informado.
function campoTexto(c, campo, rotulo, max, base) {
  const v = c[campo] !== undefined ? c[campo] : base;
  if (v === undefined || v === null) return { valor: '' };
  if (typeof v !== 'string') return { erro: rotulo + ' inválido — informe um texto.' };
  return { valor: v.trim().slice(0, max) };
}
function emailValido(v) { return typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) && v.trim().length <= 254; }
function digitosTelefone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  return d;
}
function telefoneValido(v) {
  if (typeof v !== 'string') return false;
  const d = digitosTelefone(v);
  // DDD + 8/9 dígitos, DDD não pode ser 00 e número todo repetido é lixo.
  return (d.length === 10 || d.length === 11) && !d.startsWith('0') && !/^(\d)\1+$/.test(d);
}
function dataValida(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T12:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
// Chave de comparação sem acento/caixa/espaço duplo (duplicidade).
function chaveTexto(v) {
  return String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function validarVaga(corpo, atual) {
  const c = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : null;
  if (!c) return { erro: 'Informe os dados da vaga.' };
  const base = atual || {};
  const campos = {};
  for (const [campo, rotulo, max] of [['cargo', 'Cargo da vaga', 120], ['area', 'Área da vaga', 80], ['unidade', 'Unidade da vaga', 120], ['tipo', 'Tipo de vaga', 30], ['descricao', 'Descrição da vaga', 8000], ['perfil_candidatos', 'Perfil dos candidatos procurados', 4000], ['requisitos', 'Requisitos da vaga', 8000]]) {
    const r = campoTexto(c, campo, rotulo, max, campo === 'tipo' ? (base.tipo || 'CLT') : base[campo]);
    if (r.erro) return r;
    campos[campo] = r.valor;
  }
  let unidadeId = base.unidade_id || null;
  if (c.unidade_id !== undefined) {
    if (c.unidade_id === null || c.unidade_id === '') unidadeId = null;
    else if (typeof c.unidade_id === 'number' && Number.isInteger(c.unidade_id) && c.unidade_id > 0) unidadeId = c.unidade_id;
    else if (typeof c.unidade_id === 'string' && /^\d+$/.test(c.unidade_id.trim())) unidadeId = Number(c.unidade_id);
    else return { erro: 'Unidade da vaga inválida — escolha uma unidade da empresa.' };
  }
  let salario = base.salario ?? null;
  if (c.salario !== undefined) {
    if (c.salario === null || (typeof c.salario === 'string' && c.salario.trim() === '')) salario = null;
    else if (typeof c.salario === 'number' && Number.isFinite(c.salario)) salario = c.salario;
    else if (typeof c.salario === 'string' && /^-?\d+([.,]\d+)?$/.test(c.salario.trim())) salario = Number(c.salario.trim().replace(',', '.'));
    else return { erro: 'Salário inválido — informe um número (ex.: 2500 ou 2500,00) ou deixe em branco.' };
  }
  if (c.mostrar_salario !== undefined && typeof c.mostrar_salario !== 'boolean') return { erro: 'Mostrar salário inválido — marque sim ou não.' };
  // Inscricoes por data e/ou por limite de candidatos (ex.: 10): ao
  // atingir o limite a vaga fica suspensa para a triagem, sem estar
  // preenchida; liberando um candidato na triagem, volta a ativa.
  const lerInteiro = (campo, rotulo, atual, padrao) => {
    if (c[campo] === undefined) return { valor: atual !== undefined && atual !== null ? atual : padrao };
    if (c[campo] === null || (typeof c[campo] === 'string' && c[campo].trim() === '')) return { valor: padrao };
    if (typeof c[campo] === 'number' && Number.isInteger(c[campo])) return { valor: c[campo] };
    if (typeof c[campo] === 'string' && /^\d+$/.test(c[campo].trim())) return { valor: Number(c[campo].trim()) };
    return { erro: rotulo + ' inválido — informe um número inteiro ou deixe em branco.' };
  };
  const limiteR = lerInteiro('limite_candidatos', 'Limite de candidatos', base.limite_candidatos, null);
  if (limiteR.erro) return limiteR;
  const qtdR = lerInteiro('quantidade_vagas', 'Quantidade de vagas', base.quantidade_vagas, 1);
  if (qtdR.erro) return qtdR;
  // Nivel hierarquico do cargo (1-5): automatico pelo cargo, o RH pode
  // ajustar. Serve ao bloqueio do reprovado (3 meses no mesmo nivel ou
  // abaixo; cargo superior pode se candidatar).
  const nivelManual = c.nivel_hierarquico !== undefined && c.nivel_hierarquico !== null && !(typeof c.nivel_hierarquico === 'string' && c.nivel_hierarquico.trim() === '');
  const nivelR = lerInteiro('nivel_hierarquico', 'Nível hierárquico do cargo', nivelManual ? undefined : (base.nivel_hierarquico_manual ? base.nivel_hierarquico : undefined), null);
  if (nivelR.erro) return nivelR;
  // Inscrições: data de início e data de fim (prazo = fim, legado).
  const lerData = (campo, rotulo, atual) => {
    if (c[campo] === undefined) return { valor: atual || null };
    if (c[campo] === null || (typeof c[campo] === 'string' && c[campo].trim() === '')) return { valor: null };
    if (typeof c[campo] === 'string') return { valor: c[campo].trim() };
    return { erro: rotulo + ' inválida — informe uma data (AAAA-MM-DD) ou deixe em branco.' };
  };
  const inicioR = lerData('inscricao_inicio', 'Data de início das inscrições', base.inscricao_inicio);
  if (inicioR.erro) return inicioR;
  const fimR = lerData('inscricao_fim', 'Data de fim das inscrições', base.inscricao_fim || base.prazo);
  if (fimR.erro) return fimR;
  const prazoR = lerData('prazo', 'Prazo', base.prazo);
  if (prazoR.erro) return prazoR;
  const inscricao_inicio = inicioR.valor;
  const inscricao_fim = c.inscricao_fim !== undefined ? fimR.valor : (c.prazo !== undefined ? prazoR.valor : fimR.valor);
  const prazo = inscricao_fim;
  const vaga = {
    ...campos,
    unidade_id: unidadeId,
    salario,
    mostrar_salario: c.mostrar_salario !== undefined ? c.mostrar_salario : base.mostrar_salario === true,
    prazo, inscricao_inicio, inscricao_fim,
    limite_candidatos: limiteR.valor, quantidade_vagas: qtdR.valor,
    nivel_hierarquico: nivelR.valor !== null ? nivelR.valor : perfilContratacao(campos.cargo).nivel_permissao,
    nivel_hierarquico_manual: nivelManual || base.nivel_hierarquico_manual === true
  };
  if (vaga.cargo.length < 2) return { erro: 'Informe o cargo da vaga (pelo menos 2 letras).' };
  if (!TIPOS_VAGA.includes(vaga.tipo)) return { erro: 'Tipo de vaga inválido. Use: ' + TIPOS_VAGA.join(', ') + '.' };
  if (vaga.salario !== null && (vaga.salario < 0 || vaga.salario > 10000000)) return { erro: 'Salário inválido — informe um valor entre zero e 10.000.000 ou deixe em branco.' };
  if (vaga.inscricao_inicio && !dataValida(vaga.inscricao_inicio)) return { erro: 'Data de início das inscrições inválida — essa data não existe; use AAAA-MM-DD.' };
  if (vaga.inscricao_fim && !dataValida(vaga.inscricao_fim)) return { erro: 'Data de fim das inscrições inválida — essa data não existe; use AAAA-MM-DD.' };
  if (vaga.inscricao_inicio && vaga.inscricao_fim && vaga.inscricao_fim < vaga.inscricao_inicio) return { erro: 'Fim das inscrições antes do início — confira as datas da vaga.' };
  if (vaga.limite_candidatos !== null && (vaga.limite_candidatos < 1 || vaga.limite_candidatos > LIMITES.candidatos)) return { erro: 'Limite de candidatos: entre 1 e ' + LIMITES.candidatos + ', ou deixe em branco para não limitar.' };
  if (!vaga.quantidade_vagas || vaga.quantidade_vagas < 1 || vaga.quantidade_vagas > 100) return { erro: 'Quantidade de vagas: entre 1 e 100.' };
  if (!Number.isInteger(vaga.nivel_hierarquico) || vaga.nivel_hierarquico < 1 || vaga.nivel_hierarquico > 5) return { erro: 'Nível hierárquico do cargo: entre 1 (operacional) e 5 (gerência), ou deixe em branco para o sistema definir pelo cargo.' };
  return { vaga };
}
// Quem ocupa o limite: candidato ainda no processo. Reprovado/
// liberado, banco de talentos e contratado nao ocupam — a triagem
// liberando um candidato reativa a vaga suspensa pelo limite.
function candidatosOcupandoVaga(vaga, candidatos) {
  return (candidatos || []).filter(c => vaga && c.vaga_id === vaga.id
    && (!c.situacao || c.situacao === 'em_processo')
    && c.etapa !== 'reprovado' && c.etapa !== 'contratado').length;
}
function contratadosVaga(vaga, candidatos) {
  return (candidatos || []).filter(c => vaga && c.vaga_id === vaga.id
    && (c.situacao === 'contratado' || c.etapa === 'contratado')).length;
}
function situacaoVaga(vaga, candidatos, hojeISO) {
  const ocupantes = candidatosOcupandoVaga(vaga, candidatos);
  const contratados = contratadosVaga(vaga, candidatos);
  const limite = vaga && Number.isInteger(vaga.limite_candidatos) && vaga.limite_candidatos > 0 ? vaga.limite_candidatos : null;
  const quantidade = vaga && Number.isInteger(vaga.quantidade_vagas) && vaga.quantidade_vagas > 0 ? vaga.quantidade_vagas : 1;
  const base = { ocupantes, limite_candidatos: limite, restantes: limite === null ? null : Math.max(0, limite - ocupantes), contratados, quantidade_vagas: quantidade };
  const montar = (situacao, motivo) => ({ ...base, situacao, rotulo: SITUACOES_VAGA[situacao], motivo, aceita_candidaturas: situacao === 'ativa' || situacao === 'reaberta' });
  if (!vaga) return montar('pendente', 'Vaga não cadastrada.');
  const guardada = SITUACOES_VAGA[vaga.situacao] ? vaga.situacao : null;
  if (guardada === 'cancelada') return montar('cancelada', 'Vaga cancelada pelo RH.');
  if (guardada === 'preenchida' || (contratados > 0 && contratados >= quantidade)) return montar('preenchida', 'Vaga preenchida (' + contratados + ' contratado(s) de ' + quantidade + ').');
  if (vaga.publicada !== true) return montar('pendente', 'Rascunho — ainda não publicada.');
  const inicio = vaga.inscricao_inicio || null;
  const fim = vaga.inscricao_fim || vaga.prazo || null;
  if (hojeISO && inicio && String(inicio) > hojeISO) return montar('pendente', 'Inscrições abrem em ' + String(inicio).split('-').reverse().join('/') + '.');
  if (guardada === 'suspensa') return montar('suspensa', 'Inscrições suspensas pelo RH.');
  if (hojeISO && fim && String(fim) < hojeISO) return montar('suspensa', 'Período de inscrições encerrado em ' + String(fim).split('-').reverse().join('/') + '.');
  if (limite !== null && ocupantes >= limite) return montar('suspensa', 'Limite de ' + limite + ' candidato(s) atingido — inscrições suspensas para a triagem (a vaga não está preenchida). Liberando um candidato na triagem, ela volta a ficar ativa.');
  if (guardada === 'reaberta') return montar('reaberta', 'Vaga reaberta — recebendo inscrições.');
  return montar('ativa', 'Recebendo inscrições.');
}
function vagaAberta(vaga, hojeISO, candidatos) {
  return situacaoVaga(vaga, candidatos, hojeISO).aceita_candidaturas;
}
// Fluxo da vaga (Leandro 21/12): 1 cadastrar vaga -> 2 configurar
// processo (triagem/seleção de currículo) -> 3 teste, se selecionado
// -> 4 visualizar vaga/candidatos/andamento. Cada passo só libera
// depois do anterior; o servidor recusa pular etapa.
function fluxoVaga(vaga, candidatos, testes, hojeISO) {
  const processo = (vaga && vaga.processo) || null;
  const processoConfigurado = !!(processo && processo.configurado_em);
  const temTeste = processoConfigurado && processo.tem_teste === true;
  const testeConfigurado = temTeste && !!(processo.teste_id && (testes || []).some(t => t.id === processo.teste_id));
  const daVaga = (candidatos || []).filter(c => c.vaga_id === (vaga && vaga.id));
  const andamento = {};
  daVaga.forEach(c => { const e = c.etapa || 'triagem'; andamento[e] = (andamento[e] || 0) + 1; });
  return {
    vaga_cadastrada: !!vaga,
    processo_configurado: processoConfigurado,
    teste_selecionado: temTeste,
    teste_configurado: testeConfigurado,
    sem_teste: processoConfigurado && processo.tem_teste === false,
    pode_configurar_processo: !!vaga,
    pode_configurar_teste: temTeste && !testeConfigurado,
    pode_visualizar: processoConfigurado && (processo.tem_teste === false || testeConfigurado),
    candidatos: daVaga.length,
    situacao_vaga: situacaoVaga(vaga, candidatos, hojeISO),
    andamento
  };
}
function validarProcesso(corpo) {
  const c = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : null;
  if (!c) return { erro: 'Informe a configuração do processo da vaga.' };
  const triagemR = campoTexto(c, 'triagem_descricao', 'Triagem/seleção de currículo', 4000);
  if (triagemR.erro) return triagemR;
  let criterios = [];
  if (c.criterios_triagem !== undefined) {
    const lista = typeof c.criterios_triagem === 'string' ? c.criterios_triagem.split('\n') : c.criterios_triagem;
    if (!Array.isArray(lista)) return { erro: 'Critérios de triagem inválidos — um critério por linha.' };
    for (const item of lista) {
      if (typeof item !== 'string') return { erro: 'Critério de triagem inválido — informe texto.' };
      if (item.trim()) criterios.push(item.trim().slice(0, 200));
    }
    if (criterios.length > 20) return { erro: 'Critérios de triagem: máximo de 20.' };
  }
  if (c.tem_teste !== undefined && typeof c.tem_teste !== 'boolean') return { erro: 'Teste no processo inválido — marque sim ou não.' };
  return { processo: { triagem_descricao: triagemR.valor, criterios_triagem: criterios, tem_teste: c.tem_teste === true } };
}
function vagaPublica(vaga, candidatos, hojeISO) {
  const estado = situacaoVaga(vaga, candidatos, hojeISO);
  return {
    id: vaga.id, cargo: vaga.cargo, area: vaga.area || '', unidade: vaga.unidade || '',
    tipo: vaga.tipo, salario: vaga.mostrar_salario ? vaga.salario : null,
    mostrar_salario: vaga.mostrar_salario === true,
    descricao: vaga.descricao || '', perfil_candidatos: vaga.perfil_candidatos || '', requisitos: vaga.requisitos || '', prazo: vaga.inscricao_fim || vaga.prazo || null, inscricao_inicio: vaga.inscricao_inicio || null, inscricao_fim: vaga.inscricao_fim || vaga.prazo || null,
    limite_candidatos: estado.limite_candidatos, quantidade_vagas: estado.quantidade_vagas, nivel_hierarquico: vaga.nivel_hierarquico || perfilContratacao(vaga.cargo).nivel_permissao,
    situacao: estado.situacao, situacao_rotulo: estado.rotulo, situacao_motivo: estado.motivo,
    aceita_candidaturas: estado.aceita_candidaturas,
    publicada_em: vaga.publicada_em || null
  };
}
// Duplicidade de vaga: conteúdo idêntico (cargo/área/unidade/tipo/
// salário/descrição/requisitos/prazo) na mesma empresa é a mesma vaga
// submetida de novo. Mesmo cargo com descrição/turno diferente continua
// permitido (duas vagas reais do mesmo cargo).
function mesmaVaga(a, b) {
  if (!a || !b) return false;
  return chaveTexto(a.cargo) === chaveTexto(b.cargo)
    && chaveTexto(a.area) === chaveTexto(b.area)
    && chaveTexto(a.unidade) === chaveTexto(b.unidade)
    && Number(a.unidade_id || 0) === Number(b.unidade_id || 0)
    && chaveTexto(a.tipo) === chaveTexto(b.tipo)
    && Number(a.salario || 0) === Number(b.salario || 0)
    && chaveTexto(a.descricao) === chaveTexto(b.descricao)
    && chaveTexto(a.perfil_candidatos) === chaveTexto(b.perfil_candidatos)
    && Number(a.limite_candidatos || 0) === Number(b.limite_candidatos || 0)
    && Number(a.quantidade_vagas || 1) === Number(b.quantidade_vagas || 1)
    && chaveTexto(a.requisitos) === chaveTexto(b.requisitos)
    && String(a.inscricao_inicio || '') === String(b.inscricao_inicio || '')
    && String(a.inscricao_fim || a.prazo || '') === String(b.inscricao_fim || b.prazo || '');
}
function vagaDuplicada(vagas, candidata, ignorarId) {
  return (vagas || []).find(v => String(v.id) !== String(ignorarId || '') && mesmaVaga(v, candidata)) || null;
}
// Duplicidade de teste: mesmo título e mesmas perguntas/gabarito.
function mesmoTeste(a, b) {
  if (!a || !b || chaveTexto(a.titulo) !== chaveTexto(b.titulo)) return false;
  const perguntas = t => (t.perguntas || []).map(p => [p.tipo, chaveTexto(p.enunciado), (p.alternativas || []).map(chaveTexto).join('|'), p.gabarito].join('::')).join(';;');
  return perguntas(a) === perguntas(b);
}
function testeDuplicado(testes, candidato, ignorarId) {
  return (testes || []).find(t => String(t.id) !== String(ignorarId || '') && mesmoTeste(t, candidato)) || null;
}
// Dimensoes declaradas no cabecalho da imagem (PNG/JPEG/WebP), sem
// decodificar: serve para recusar imagem-bomba. null = nao deu para
// ler (arquivo truncado continua valendo pela assinatura, como antes).
function dimensoesImagem(buf, tipo) {
  try {
    if (tipo === 'png' && buf.length >= 24 && buf.subarray(12, 16).toString('latin1') === 'IHDR') {
      return { largura: buf.readUInt32BE(16), altura: buf.readUInt32BE(20) };
    }
    if ((tipo === 'jpg' || tipo === 'jpeg') && buf.length > 4) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marcador = buf[i + 1];
        if (marcador === 0xd8 || marcador === 0x01 || (marcador >= 0xd0 && marcador <= 0xd7)) { i += 2; continue; }
        const tamanho = buf.readUInt16BE(i + 2);
        if (tamanho < 2) return null;
        // SOF0/SOF1/SOF2 trazem altura/largura.
        if (marcador === 0xc0 || marcador === 0xc1 || marcador === 0xc2) {
          return { altura: buf.readUInt16BE(i + 5), largura: buf.readUInt16BE(i + 7) };
        }
        if (marcador === 0xda) return null; // inicio dos dados, sem SOF
        i += 2 + tamanho;
      }
      return null;
    }
    if (tipo === 'webp' && buf.length >= 30) {
      const formato = buf.subarray(12, 16).toString('latin1');
      if (formato === 'VP8X') {
        return { largura: 1 + buf.readUIntLE(24, 3), altura: 1 + buf.readUIntLE(27, 3) };
      }
      if (formato === 'VP8L' && buf[20] === 0x2f) {
        const bits = buf.readUInt32LE(21);
        return { largura: 1 + (bits & 0x3fff), altura: 1 + ((bits >> 14) & 0x3fff) };
      }
      if (formato === 'VP8 ' && buf.length >= 30) {
        return { largura: buf.readUInt16LE(26) & 0x3fff, altura: buf.readUInt16LE(28) & 0x3fff };
      }
    }
  } catch (_) { return null; }
  return null;
}
// Arquivo do candidato: extensão permitida E conteúdo compatível
// (executável renomeado para .pdf é recusado), nunca vazio.
function validarArquivoCandidato(a, rotulo, extensoes, opcoes) {
  const maxBytes = (opcoes && opcoes.maxBytes) || 525000;
  const rotuloMax = (opcoes && opcoes.rotuloMax) || '~500 KB';
  if (!a || typeof a !== 'object' || Array.isArray(a)) return { erro: rotulo + ' inválido — envie o arquivo de novo.' };
  if (typeof a.nome !== 'string' || !a.nome.trim()) return { erro: rotulo + ' sem nome — envie o arquivo de novo.' };
  const nomeArq = a.nome.trim().slice(0, 160);
  const ext = (nomeArq.match(/\.([a-z0-9]+)$/i) || [])[1];
  if (!ext || !extensoes.includes(ext.toLowerCase())) return { erro: rotulo + ' "' + nomeArq + '": tipo não permitido. Envie ' + extensoes.map(e => e.toUpperCase()).join(', ') + '.' };
  if (typeof a.dados_base64 !== 'string' || !a.dados_base64.trim()) return { erro: rotulo + ' "' + nomeArq + '" está vazio — envie o arquivo com conteúdo.' };
  const dados = a.dados_base64.replace(/\s/g, '');
  if (dados.length > Math.ceil(maxBytes / 3) * 4) return { erro: rotulo + ' "' + nomeArq + '" muito grande (máximo ' + rotuloMax + '). Reduza o arquivo e envie de novo.' };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(dados) || dados.length % 4 !== 0) return { erro: rotulo + ' "' + nomeArq + '" inválido ou corrompido — envie o arquivo de novo.' };
  const buf = Buffer.from(dados, 'base64');
  if (!buf.length) return { erro: rotulo + ' "' + nomeArq + '" está vazio — envie o arquivo com conteúdo.' };
  const comeca = (bytes) => bytes.every((b, i) => buf[i] === b);
  const tipo = ext.toLowerCase();
  const compativel = tipo === 'pdf' ? buf.subarray(0, 5).toString('latin1') === '%PDF-'
    : tipo === 'png' ? comeca([0x89, 0x50, 0x4e, 0x47])
    : (tipo === 'jpg' || tipo === 'jpeg') ? comeca([0xff, 0xd8, 0xff])
    : tipo === 'docx' ? comeca([0x50, 0x4b, 0x03, 0x04])
    : tipo === 'doc' ? comeca([0xd0, 0xcf, 0x11, 0xe0])
    : tipo === 'webp' ? (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP')
    : tipo === 'txt' ? !buf.includes(0)
    : false;
  if (!compativel) return { erro: rotulo + ' "' + nomeArq + '": o conteúdo não é um ' + tipo.toUpperCase() + ' de verdade. Envie o arquivo original.' };
  if (buf.length > maxBytes) return { erro: rotulo + ' "' + nomeArq + '" muito grande (máximo ' + rotuloMax + '). Reduza o arquivo e envie de novo.' };
  if (opcoes && opcoes.foto) {
    const dim = dimensoesImagem(buf, tipo);
    if (dim && (dim.largura > FOTO_CANDIDATO_MAX_DIMENSAO || dim.altura > FOTO_CANDIDATO_MAX_DIMENSAO
      || dim.largura * dim.altura > FOTO_CANDIDATO_MAX_PIXELS)) {
      return { erro: rotulo + ' "' + nomeArq + '" tem dimensões muito grandes (' + dim.largura + 'x' + dim.altura + '). Envie uma foto menor.' };
    }
  }
  return { arquivo: { nome: nomeArq, dados_base64: dados, tamanho: buf.length } };
}
// Reprovado (Leandro 21/12): bloqueado por 3 meses para a mesma vaga
// e para cargos de nivel hierarquico igual ou inferior ao da vaga em
// que foi reprovado. Cargo superior pode se candidatar normalmente.
function nivelVaga(vaga) {
  if (!vaga) return 1;
  return Number.isInteger(vaga.nivel_hierarquico) && vaga.nivel_hierarquico >= 1 && vaga.nivel_hierarquico <= 5
    ? vaga.nivel_hierarquico : perfilContratacao(vaga.cargo).nivel_permissao;
}
function bloqueioReprovado(candidatos, contato, vagaAlvo, agoraISO) {
  if (!vagaAlvo || !contato) return null;
  const email = String(contato.email || '').toLowerCase();
  const tel = digitosTelefone(contato.telefone);
  const nivelAlvo = nivelVaga(vagaAlvo);
  const agoraMs = new Date(agoraISO || new Date().toISOString()).getTime();
  for (const c of candidatos || []) {
    const mesmo = (email && String(c.email || '').toLowerCase() === email)
      || (contato.conta_id && c.conta_id === contato.conta_id)
      || (tel.length >= 10 && digitosTelefone(c.telefone) === tel);
    if (!mesmo) continue;
    const reprovadoEm = c.reprovado_em || (c.etapa === 'reprovado' ? (c.atualizado_em || c.criado_em) : null);
    if (!reprovadoEm) continue;
    const liberado = new Date(reprovadoEm);
    if (Number.isNaN(liberado.getTime())) continue;
    liberado.setMonth(liberado.getMonth() + 3);
    if (agoraMs >= liberado.getTime()) continue;
    const mesmaVaga = c.vaga_id === vagaAlvo.id || (c.reprovado_vaga_id && c.reprovado_vaga_id === vagaAlvo.id);
    const nivelReprovado = Number.isInteger(c.reprovado_nivel) ? c.reprovado_nivel : null;
    if (mesmaVaga || (nivelReprovado !== null && nivelAlvo <= nivelReprovado)) {
      return { liberado_em: liberado.toISOString(), mesma_vaga: !!mesmaVaga, nivel_reprovado: nivelReprovado, nivel_alvo: nivelAlvo };
    }
  }
  return null;
}
// Foto + genero/cor-raca/PCD opcionais. Ausente mantem o atual;
// ''/null limpa o campo (foto null remove). Preencher qualquer um
// exige aceite especifico consentimento_dados_opcionais === true.
function validarPerfilOpcionalCandidato(c, atual) {
  const base = atual || {};
  const perfil = {};
  for (const [campo, rotulo, opcoes] of [
    ['genero', 'Gênero', OPCOES_GENERO],
    ['cor_raca', 'Cor/raça', OPCOES_COR_RACA],
    ['pcd', 'PCD', OPCOES_PCD]
  ]) {
    const v = c[campo] !== undefined ? c[campo] : base[campo];
    if (v === undefined || v === null || v === '') { perfil[campo] = ''; continue; }
    if (typeof v !== 'string' || !Object.prototype.hasOwnProperty.call(opcoes, v.trim())) {
      return { erro: rotulo + ' inválido — escolha uma das opções ou deixe em branco (é opcional).' };
    }
    perfil[campo] = v.trim();
  }
  if (c.foto === undefined) perfil.foto = base.foto || null;
  else if (c.foto === null) perfil.foto = null;
  else {
    const r = validarArquivoCandidato(c.foto, 'Foto do candidato', ['jpg', 'jpeg', 'png', 'webp'], { foto: true, maxBytes: FOTO_CANDIDATO_MAX_BYTES, rotuloMax: '2 MB' });
    if (r.erro) return r;
    perfil.foto = r.arquivo;
  }
  const temOpcional = !!(perfil.genero || perfil.cor_raca || perfil.pcd || perfil.foto);
  const mudouOpcional = perfil.genero !== (base.genero || '') || perfil.cor_raca !== (base.cor_raca || '')
    || perfil.pcd !== (base.pcd || '') || perfil.foto !== (base.foto || null);
  if (temOpcional && mudouOpcional && c.consentimento_dados_opcionais !== true) {
    return { erro: 'Para guardar foto, gênero, cor/raça ou PCD (opcionais), marque o aceite de uso dessas informações (LGPD) — ou deixe os campos em branco.' };
  }
  perfil.consentimento_dados_opcionais = temOpcional;
  return { perfil };
}
// Conta do candidato (Leandro 21/12): primeiro cria a conta e entra,
// depois se candidata; as candidaturas ficam ligadas a conta para ele
// consultar/acompanhar em "Minhas candidaturas".
function validarContaCandidato(corpo) {
  const c = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : null;
  if (!c) return { erro: 'Informe seus dados para criar a conta de candidato.' };
  if (c.consentimento_lgpd !== true) return { erro: 'É preciso aceitar o uso dos seus dados para criar a conta e participar dos processos seletivos (LGPD).' };
  const nomeR = campoTexto(c, 'nome', 'Nome completo', 160); if (nomeR.erro) return nomeR;
  const emailR = campoTexto(c, 'email', 'E-mail', 254); if (emailR.erro) return emailR;
  const telR = campoTexto(c, 'telefone', 'Telefone', 30); if (telR.erro) return telR;
  if (nomeR.valor.length < 3) return { erro: 'Informe seu nome completo.' };
  const email = emailR.valor.toLowerCase();
  if (!emailValido(email)) return { erro: 'Informe um e-mail válido (ex.: nome@empresa.com).' };
  if (telR.valor && !telefoneValido(telR.valor)) return { erro: 'Telefone inválido — informe DDD + número (ex.: (41) 99999-9999) ou deixe em branco.' };
  if (typeof c.senha !== 'string' || c.senha.length < 6 || c.senha.length > 200) return { erro: 'Crie uma senha de pelo menos 6 caracteres para entrar como candidato.' };
  const perfilR = validarPerfilOpcionalCandidato(c, null); if (perfilR.erro) return perfilR;
  return { conta: { nome: nomeR.valor, email, telefone: telR.valor, senha: c.senha, ...perfilR.perfil } };
}

// Alterar meus dados (Leandro 21/12): candidato edita nome, telefone,
// e-mail e observação na própria conta/área. Tipo errado não coage.
function validarEdicaoDadosCandidato(corpo, atual) {
  const c = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : null;
  if (!c) return { erro: 'Informe os dados que você quer alterar.' };
  const base = atual || {};
  const campos = {};
  for (const [campo, rotulo, max, baseValor] of [
    ['nome', 'Nome completo', 160, base.nome],
    ['email', 'E-mail', 254, base.email],
    ['telefone', 'Telefone', 30, base.telefone],
    ['observacao', 'Observação', 1000, base.observacao !== undefined ? base.observacao : base.observacao_candidato]
  ]) {
    if (typeof c[campo] === 'string' && c[campo].trim().length > max) return { erro: rotulo + ' muito longo — máximo de ' + max + ' caracteres.' };
    const r = campoTexto(c, campo, rotulo, max, baseValor);
    if (r.erro) return r;
    campos[campo] = r.valor;
  }
  if (campos.nome.length < 3) return { erro: 'Informe seu nome completo.' };
  campos.email = campos.email.toLowerCase();
  if (!emailValido(campos.email)) return { erro: 'Informe um e-mail válido (ex.: nome@empresa.com).' };
  if (campos.telefone && !telefoneValido(campos.telefone)) return { erro: 'Telefone inválido — informe DDD + número (ex.: (41) 99999-9999) ou deixe em branco.' };
  const perfilR = validarPerfilOpcionalCandidato(c, base); if (perfilR.erro) return perfilR;
  return { dados: { ...campos, ...perfilR.perfil } };
}

function validarCandidatura(corpo) {
  const c = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : null;
  if (!c) return { erro: 'Informe seus dados para se candidatar.' };
  if (c.consentimento_lgpd !== true) return { erro: 'É preciso aceitar o uso dos seus dados para este processo seletivo (LGPD).' };
  if (c.banco_talentos_opt_in !== undefined && typeof c.banco_talentos_opt_in !== 'boolean') return { erro: 'Banco de talentos inválido — marque sim ou não.' };
  const nomeR = campoTexto(c, 'nome', 'Nome completo', 160);
  if (nomeR.erro) return nomeR;
  const emailR = campoTexto(c, 'email', 'E-mail', 254);
  if (emailR.erro) return emailR;
  const telR = campoTexto(c, 'telefone', 'Telefone', 30);
  if (telR.erro) return telR;
  const currR = campoTexto(c, 'curriculo_texto', 'Currículo em texto', 20000);
  if (currR.erro) return currR;
  const nome = nomeR.valor;
  const email = emailR.valor.toLowerCase();
  const telefone = telR.valor;
  if (nome.length < 3) return { erro: 'Informe seu nome completo.' };
  if (!emailValido(email)) return { erro: 'Informe um e-mail válido (ex.: nome@empresa.com).' };
  if (telefone && !telefoneValido(telefone)) return { erro: 'Telefone inválido — informe DDD + número (ex.: (41) 99999-9999) ou deixe em branco.' };
  let arquivo = null;
  if (c.curriculo_arquivo !== undefined && c.curriculo_arquivo !== null) {
    const r = validarArquivoCandidato(c.curriculo_arquivo, 'Currículo', ['pdf', 'txt', 'doc', 'docx']);
    if (r.erro) return r;
    arquivo = r.arquivo;
  }
  const documentos = [];
  if (c.documentos !== undefined) {
    if (!Array.isArray(c.documentos)) return { erro: 'Documentos inválidos — envie a lista de arquivos.' };
    if (c.documentos.length > 5) return { erro: 'Documentos: envie no máximo 5 arquivos por vez.' };
    for (const d of c.documentos) {
      const r = validarArquivoCandidato(d, 'Documento', ['pdf', 'txt', 'doc', 'docx', 'jpg', 'jpeg', 'png']);
      if (r.erro) return r;
      if (d.tipo !== undefined && typeof d.tipo !== 'string') return { erro: 'Tipo do documento inválido — informe um texto.' };
      documentos.push({ id: novoId('doc'), tipo: texto(d.tipo, 60) || 'documento', ...r.arquivo });
    }
  }
  const perfilR = validarPerfilOpcionalCandidato(c, null); if (perfilR.erro) return perfilR;
  return { candidato: { nome, email, telefone, ...perfilR.perfil, banco_talentos_opt_in: c.banco_talentos_opt_in === true, curriculo_texto: currR.valor, curriculo_arquivo: arquivo, documentos, consentimento_lgpd: true } };
}
function validarTeste(corpo, atual) {
  const c = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : null;
  if (!c) return { erro: 'Informe os dados do teste.' };
  const base = atual || {};
  const tituloR = campoTexto(c, 'titulo', 'Título do teste', 160, base.titulo);
  if (tituloR.erro) return tituloR;
  const descricaoR = campoTexto(c, 'descricao', 'Descrição do teste', 4000, base.descricao);
  if (descricaoR.erro) return descricaoR;
  const titulo = tituloR.valor;
  if (titulo.length < 2) return { erro: 'Informe o título do teste (pelo menos 2 letras).' };
  const perguntasBrutas = c.perguntas !== undefined ? c.perguntas : base.perguntas;
  if (!Array.isArray(perguntasBrutas) || !perguntasBrutas.length) return { erro: 'O teste precisa de pelo menos uma pergunta.' };
  if (perguntasBrutas.length > LIMITES.perguntas) return { erro: 'Máximo de ' + LIMITES.perguntas + ' perguntas por teste.' };
  const perguntas = [];
  const enunciados = new Set();
  for (let i = 0; i < perguntasBrutas.length; i++) {
    const p = perguntasBrutas[i];
    if (!p || typeof p !== 'object' || Array.isArray(p)) return { erro: 'Pergunta ' + (i + 1) + ' inválida — confira os dados da pergunta.' };
    if (p.tipo !== undefined && p.tipo !== 'multipla' && p.tipo !== 'dissertativa') return { erro: 'Pergunta ' + (i + 1) + ': tipo inválido. Use múltipla escolha ou dissertativa.' };
    const enunciadoR = campoTexto(p, 'enunciado', 'Pergunta ' + (i + 1) + ': enunciado', 2000);
    if (enunciadoR.erro) return enunciadoR;
    const enunciado = enunciadoR.valor;
    if (enunciado.length < 2) return { erro: 'Pergunta ' + (i + 1) + ': informe o enunciado.' };
    if (enunciados.has(chaveTexto(enunciado))) return { erro: 'Pergunta ' + (i + 1) + ' repetida neste teste — apague a duplicada ou mude o enunciado.' };
    enunciados.add(chaveTexto(enunciado));
    const idPergunta = typeof p.id === 'string' && p.id.trim() ? p.id.trim().slice(0, 80) : novoId('perg');
    if (p.tipo === 'dissertativa') { perguntas.push({ id: idPergunta, tipo: 'dissertativa', enunciado, alternativas: [], gabarito: null }); continue; }
    if (!Array.isArray(p.alternativas)) return { erro: 'Pergunta ' + (i + 1) + ': informe as alternativas da múltipla escolha.' };
    const alternativas = [];
    for (const a of p.alternativas) {
      if (typeof a !== 'string') return { erro: 'Pergunta ' + (i + 1) + ': alternativa inválida — informe um texto.' };
      if (a.trim()) alternativas.push(a.trim().slice(0, 500));
    }
    if (alternativas.length < 2 || alternativas.length > 8) return { erro: 'Pergunta ' + (i + 1) + ': múltipla escolha precisa de 2 a 8 alternativas preenchidas.' };
    if (new Set(alternativas.map(chaveTexto)).size !== alternativas.length) return { erro: 'Pergunta ' + (i + 1) + ': há alternativas repetidas — deixe cada alternativa diferente.' };
    if (typeof p.gabarito !== 'number' || !Number.isInteger(p.gabarito) || p.gabarito < 0 || p.gabarito >= alternativas.length) return { erro: 'Pergunta ' + (i + 1) + ': marque a alternativa correta (gabarito).' };
    perguntas.push({ id: idPergunta, tipo: 'multipla', enunciado, alternativas, gabarito: p.gabarito });
  }
  let tempo = base.tempo_minutos || 30;
  if (c.tempo_minutos !== undefined) {
    if (typeof c.tempo_minutos === 'number' && Number.isFinite(c.tempo_minutos)) tempo = c.tempo_minutos;
    else if (typeof c.tempo_minutos === 'string' && /^\d+$/.test(c.tempo_minutos.trim())) tempo = Number(c.tempo_minutos);
    else return { erro: 'Tempo do teste inválido — informe os minutos (1 a 480).' };
  }
  if (tempo < 1 || tempo > 480) return { erro: 'Tempo do teste: entre 1 e 480 minutos.' };
  if (c.embaralhar !== undefined && typeof c.embaralhar !== 'boolean') return { erro: 'Embaralhar perguntas inválido — marque sim ou não.' };
  return { teste: { titulo, descricao: descricaoR.valor, tempo_minutos: Math.round(tempo), embaralhar: c.embaralhar !== undefined ? c.embaralhar : base.embaralhar !== false, perguntas } };
}
// Perguntas para o candidato: sem gabarito, ordem embaralhada se configurado.
function perguntasParaCandidato(teste, aleatorio) {
  const lista = (teste.perguntas || []).map(p => ({ id: p.id, tipo: p.tipo, enunciado: p.enunciado, alternativas: [...(p.alternativas || [])] }));
  if (teste.embaralhar) {
    const rnd = aleatorio || Math.random;
    for (let i = lista.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [lista[i], lista[j]] = [lista[j], lista[i]]; }
    lista.forEach(p => { for (let i = p.alternativas.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p.alternativas[i], p.alternativas[j]] = [p.alternativas[j], p.alternativas[i]]; } });
  }
  return lista;
}
// Correção: múltipla escolha por texto da alternativa (ordem embaralhada
// não quebra); dissertativa fica para o RH ler. Nota = % das múltiplas.
function corrigir(teste, respostas) {
  const r = (respostas && typeof respostas === 'object' && !Array.isArray(respostas)) ? respostas : {};
  let total = 0, acertos = 0;
  const detalhe = (teste.perguntas || []).map(p => {
    const resp = r[p.id];
    if (p.tipo === 'dissertativa') return { pergunta_id: p.id, tipo: p.tipo, enunciado: p.enunciado, resposta: texto(resp, 8000), correta: null };
    total += 1;
    const corretaTexto = p.alternativas[p.gabarito];
    const ok = typeof resp === 'string' && resp.trim() === String(corretaTexto).trim();
    if (ok) acertos += 1;
    return { pergunta_id: p.id, tipo: p.tipo, enunciado: p.enunciado, resposta: texto(resp, 500), correta: ok, gabarito: corretaTexto };
  });
  return { acertos, total_multipla: total, nota: total ? Math.round(acertos / total * 1000) / 10 : null, detalhe };
}
function tokenHash(token) { return crypto.createHash('sha256').update(String(token || '')).digest('hex'); }
function novoToken() { return crypto.randomBytes(24).toString('hex'); }
function auditar(estado, ator, acao, detalhe, agoraISO) {
  estado.auditoria = estado.auditoria || [];
  estado.auditoria.push({ em: agoraISO, ator: ator ? { nome: texto(ator.nome, 120), matricula: texto(ator.matricula, 60) } : null, acao, detalhe: texto(detalhe, 500) });
  estado.auditoria = estado.auditoria.slice(-LIMITES.auditoria);
}
function liberacaoRhDe(estado, funcionarioId) {
  const id = String(funcionarioId ?? '');
  return (estado.liberacoes_rh || []).find(l => String(l.funcionario_id) === id) || null;
}
// Perfil (role/nivel) do funcionário criado na contratação, a partir do
// cargo da vaga. Sem isto todo contratado nascia role 'funcionario'
// nivel 1: um Atendente contratado não autenticava o caixa (exige
// nivel >= 3) nem tinha os módulos do cargo. Cargo cadastrado na
// empresa (com role/nivel próprios) manda; senão vale o mapa de cargos
// conhecidos (mesmos niveis de permissoes.js/dashboard). Recrutamento
// NUNCA cria administrador: cargo administrativo cai no padrão e o ADM
// promove depois, se for o caso.
const PERFIS_CARGO = [
  [/gerente/, 'gerente', 5],
  [/supervisor|coordenador|encarregado|chefe de/, 'supervisor', 4],
  [/financeiro|tesouraria|contabil/, 'financeiro', 4],
  [/\brh\b|recursos humanos/, 'rh', 4],
  [/atendente|atendimento/, 'atendente', 3],
  [/caixa/, 'caixa', 3],
  [/vendedor|vendas/, 'vendedor', 3],
  [/producao|produção/, 'producao', 2],
  [/operador/, 'operador', 1]
];
const ROLES_CONTRATACAO = new Set(['operador', 'producao', 'produção', 'caixa', 'vendedor', 'atendente', 'supervisor', 'financeiro', 'rh', 'gerente']);
function perfilContratacao(cargoVaga, cargoCadastrado) {
  const cadastrado = (cargoCadastrado && typeof cargoCadastrado === 'object') ? cargoCadastrado : null;
  if (cadastrado) {
    const role = chaveTexto(cadastrado.role);
    const nivel = Number(cadastrado.nivel_permissao);
    if (ROLES_CONTRATACAO.has(role) && Number.isFinite(nivel) && nivel >= 1 && nivel <= 5) {
      return { role, nivel_permissao: Math.round(nivel) };
    }
  }
  const cargo = chaveTexto(cargoVaga);
  for (const [re, role, nivel] of PERFIS_CARGO) {
    if (re.test(cargo)) return { role, nivel_permissao: nivel };
  }
  return { role: 'funcionario', nivel_permissao: 1 };
}
// Limpar testes do recrutamento (Leandro 21/12): apaga candidatos
// (inclusive contratados — o funcionario ja criado NAO e apagado),
// contas de candidato, aplicacoes de teste e os testes de EXEMPLO.
// Vagas, funcionarios, testes proprios da empresa, modelos de
// inferencia usados, etapas e liberacoes de RH ficam intactos. Vaga
// cujo processo apontava para o teste de exemplo volta a poder
// configurar o teste (tem_teste continua como estava).
function ehTesteExemplo(teste) {
  if (!teste || typeof teste !== 'object') return false;
  if (teste.modelo_inferencia) return false;
  if (teste.exemplo === true) return true;
  return chaveTexto(teste.titulo) === chaveTexto(TESTE_EXEMPLO.titulo) || mesmoTeste(teste, TESTE_EXEMPLO);
}
function limparCandidatosETestesExemplo(estado, agoraISO) {
  const testesExemplo = (estado.testes || []).filter(ehTesteExemplo);
  const idsExemplo = new Set(testesExemplo.map(t => t.id));
  const contagem = {
    candidatos: (estado.candidatos || []).length,
    contas_candidato: (estado.contas_candidato || []).length,
    aplicacoes: (estado.aplicacoes || []).length,
    testes_exemplo: testesExemplo.length,
    vagas_desvinculadas: 0
  };
  estado.candidatos = [];
  estado.contas_candidato = [];
  estado.aplicacoes = [];
  estado.testes = (estado.testes || []).filter(t => !idsExemplo.has(t.id));
  for (const vaga of estado.vagas || []) {
    if (vaga.processo && idsExemplo.has(vaga.processo.teste_id)) {
      vaga.processo.teste_id = null;
      vaga.processo.teste_configurado_em = null;
      vaga.atualizada_em = agoraISO;
      contagem.vagas_desvinculadas += 1;
    }
  }
  return contagem;
}
module.exports = { ETAPAS_PADRAO, TIPOS_VAGA, SITUACOES_VAGA, LIMITES, OPCOES_GENERO, OPCOES_COR_RACA, OPCOES_PCD, FOTO_CANDIDATO_MAX_BYTES, validarPerfilOpcionalCandidato, TESTE_EXEMPLO, MODELOS_INFERENCIA, estadoPadrao, normalizarEstado, novoId, texto, emailValido, telefoneValido, digitosTelefone, chaveTexto, validarVaga, vagaAberta, situacaoVaga, candidatosOcupandoVaga, nivelVaga, bloqueioReprovado, fluxoVaga, validarProcesso, vagaPublica, vagaDuplicada, testeDuplicado, ehTesteExemplo, limparCandidatosETestesExemplo, validarContaCandidato, validarEdicaoDadosCandidato, validarCandidatura, validarTeste, perguntasParaCandidato, corrigir, tokenHash, novoToken, auditar, liberacaoRhDe, perfilContratacao };
