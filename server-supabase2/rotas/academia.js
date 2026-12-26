'use strict';

// Academia (Leandro, 2026-12-26): alunos, planos, matriculas,
// mensalidades, grade de aulas, professores, treinos, avaliacao
// fisica (IMC calculado, sem diagnostico), catraca/presenca com
// bloqueio de mensalidade vencida (excecao registrada), fidelidade,
// venda vinculada ao PDV/caixa existente, comissao, lead do site
// (aula experimental) so com LGPD e area do aluno so com os dados
// dele. Integrado aos genericos (integracao-segmentos): aluno vira
// cliente generico, mensalidade vira conta a receber, comissao
// conta a pagar vinculada ao funcionario, lead vai ao CRM — dados
// reais, preco so o cadastrado/informado, nada forcado.

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'academia';
const COLECOES = [
  'alunos_acad', 'planos_acad', 'matriculas_acad', 'mensalidades_acad',
  'aulas_acad', 'professores_acad', 'treinos_acad', 'avaliacoes_acad',
  'presencas_acad', 'fidelidade_acad', 'vendas_acad', 'comissoes_acad',
  'leads_acad'
];
const ESCRITA = {
  'gerente-academia': null,
  'recepcionista-academia': ['alunos_acad', 'planos_acad', 'matriculas_acad',
    'mensalidades_acad', 'presencas_acad', 'fidelidade_acad', 'vendas_acad', 'leads_acad'],
  atendente: ['alunos_acad', 'matriculas_acad', 'presencas_acad', 'leads_acad'],
  'professor-academia': ['aulas_acad', 'treinos_acad', 'avaliacoes_acad', 'presencas_acad'],
  'personal-academia': ['treinos_acad', 'avaliacoes_acad', 'presencas_acad'],
  'caixa-academia': ['mensalidades_acad', 'vendas_acad', 'fidelidade_acad'],
  caixa: ['mensalidades_acad', 'vendas_acad'],
  financeiro: ['planos_acad', 'mensalidades_acad', 'vendas_acad', 'comissoes_acad'],
  'aluno-academia': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-academia', 'recepcionista-academia',
  'atendente', 'professor-academia', 'personal-academia', 'caixa-academia',
  'caixa', 'financeiro', 'vendedor', 'supervisor'];

function txt(v) { return String(v == null ? '' : v).trim(); }
function norm(v) {
  return txt(v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
}
function num(v) {
  if (v === null || v === undefined || txt(v) === '') return null;
  const n = Number(txt(v).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}
function inteiro(v) {
  const n = num(v);
  return n === null ? null : (Number.isInteger(n) ? n : NaN);
}
function arred(v) { return Math.round(v * 100) / 100; }
function dataValida(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(txt(s))) return false;
  const d = new Date(txt(s) + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === txt(s);
}
function diasEntre(deISO, ateISO) {
  return Math.round((Date.parse(ateISO + 'T00:00:00Z') - Date.parse(deISO + 'T00:00:00Z')) / 86400000);
}
function somarMesesISO(iso, meses) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + meses);
  return d.toISOString().slice(0, 10);
}
function sim(v) { return ['sim', 's', 'true', '1'].includes(txt(v).toLowerCase()); }
function roleDe(req) {
  const u = (req && req.usuario) || {};
  return txt(u.role || u.cargo).toLowerCase();
}
function ehAdmin(req) {
  const u = (req && req.usuario) || {};
  return u.master === true || ['admin', 'adm', 'administrador', 'administrador geral'].includes(roleDe(req)) ||
    Number(u.nivel_permissao || 0) >= 6;
}
function horaMin(v) {
  const m = txt(v).match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]); const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}
function statusNorm(v, mapa, padrao) { return mapa[norm(v)] || padrao || ''; }
const STATUS_MATRICULA = { ativa: 'Ativa', ativo: 'Ativa', trancada: 'Trancada', trancado: 'Trancada',
  cancelada: 'Cancelada', cancelado: 'Cancelada', expirada: 'Expirada', expirado: 'Expirada',
  pendente: 'Pendente' };
const STATUS_MENSALIDADE = { aberta: 'Aberta', aberto: 'Aberta', pendente: 'Aberta',
  paga: 'Paga', pago: 'Paga', recebida: 'Paga', atrasada: 'Atrasada', vencida: 'Atrasada',
  cancelada: 'Cancelada', cancelado: 'Cancelada' };
const DIAS_SEMANA = { segunda: 'Segunda', seg: 'Segunda', terca: 'Terça', ter: 'Terça',
  quarta: 'Quarta', qua: 'Quarta', quinta: 'Quinta', qui: 'Quinta', sexta: 'Sexta',
  sex: 'Sexta', sabado: 'Sábado', sab: 'Sábado', domingo: 'Domingo', dom: 'Domingo' };

function podeColecaoAcademia(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'aluno-academia';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Aluno (login pela matricula_acesso) so ve os dados dele; grade de
// aulas e planos sao catalogo; comissoes/leads/professores nao vao.
function filtrarDadosAcademia(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'aluno-academia') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const alunos = (dados.alunos_acad || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(alunos.map(r => String(r.id)));
  const meu = r => ids.has(String(r.aluno_id || ''));
  for (const c of COLECOES) {
    if (c === 'alunos_acad') saida[c] = alunos.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (['planos_acad', 'aulas_acad'].includes(c)) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    else if (['matriculas_acad', 'mensalidades_acad', 'treinos_acad', 'avaliacoes_acad',
      'presencas_acad', 'fidelidade_acad', 'vendas_acad'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => {
        const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x;
      });
    } else saida[c] = [];
  }
  return saida;
}

function validarRegistroAcademia(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado nesta academia. Edite o registro existente em vez de duplicar.' : null;
  };
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const alunoExiste = (obrigatorio) => {
    if (!txt(registro.aluno_id)) return obrigatorio ? 'Informe o ID do aluno (cadastre em Alunos).' : null;
    const a = porId('alunos_acad', registro.aluno_id);
    if (!a) return 'Aluno não encontrado nesta academia. Confira o ID em Alunos.';
    if (!txt(registro.aluno)) registro.aluno = a.nome || '';
    return null;
  };
  const professorExiste = (obrigatorio) => {
    if (!txt(registro.professor_id)) return obrigatorio ? 'Informe o ID do professor (cadastre em Professores).' : null;
    const p = porId('professores_acad', registro.professor_id);
    if (!p) return 'Professor não encontrado nesta academia. Confira o ID em Professores.';
    if (!txt(registro.professor)) registro.professor = p.nome || '';
    return null;
  };
  const pdvConfere = () => {
    if (!txt(registro.venda_pdv_id)) return null;
    const doPdv = (ex.vendasExistentes || []).map(String);
    return doPdv.includes(txt(registro.venda_pdv_id)) ? null
      : 'Venda do PDV não encontrada nesta empresa. Confira o nº/id no PDV existente — aqui não se cria caixa duplicado.';
  };
  const comissao = () => {
    const pct = num(registro.comissao_percentual);
    if (pct === null) return null;
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return 'Comissão entre 0 e 100% (só a informada).';
    const base = num(registro.valor_total);
    if (base !== null && Number.isFinite(base)) registro.valor_comissao = String(arred(base * pct / 100));
    return null;
  };
  for (const campo of ['data', 'vencimento', 'inicio', 'fim', 'nascimento', 'revisao_em']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };

  if (colecao === 'alunos_acad') {
    if (!txt(registro.nome)) return 'Informe o nome do aluno.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do aluno precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do aluno') || dup('matricula_acesso', 'Matrícula de acesso do aluno');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Aluno ' + txt(registro.nome) + ' cadastrado na academia' +
      (txt(registro.objetivo) ? ' (objetivo: ' + txt(registro.objetivo) + ')' : '') + '.';
    return null;
  }
  if (colecao === 'planos_acad') {
    if (!txt(registro.nome)) return 'Informe o nome do plano (ex.: Mensal musculação, Trimestral completo, Anual).';
    const e = dup('nome', 'Plano'); if (e) return e;
    const valor = num(registro.valor_mensal);
    if (valor === null) return 'Informe o valor mensal cadastrado do plano — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor < 0) return 'Valor mensal do plano inválido.';
    const meses = inteiro(registro.duracao_meses);
    if (meses !== null && (!Number.isFinite(meses) || meses < 1 || meses > 60)) return 'Duração do plano entre 1 e 60 meses.';
    const erroMat = naoNegativo('taxa_matricula', 'Taxa de matrícula'); if (erroMat) return erroMat;
    registro.resultado = 'Plano ' + txt(registro.nome) + ': R$ ' + valor.toFixed(2) + '/mês' +
      (meses ? ', duração de ' + meses + ' mês(es)' : '') +
      (txt(registro.modalidades) ? ' (' + txt(registro.modalidades) + ')' : '') + '.';
    return null;
  }
  if (colecao === 'professores_acad') {
    if (!txt(registro.nome)) return 'Informe o nome do professor/personal.';
    const e = dup('cref', 'CREF do professor') || dup('matricula_funcionario', 'Matrícula do funcionário');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Professor ' + txt(registro.nome) + ' cadastrado' +
      (txt(registro.especialidade) ? ' (' + txt(registro.especialidade) + ')' : '') +
      (txt(registro.cref) ? ', CREF ' + txt(registro.cref) : '') + '.';
    return null;
  }
  if (colecao === 'matriculas_acad') {
    let e = alunoExiste(true); if (e) return e;
    if (!txt(registro.plano_id)) return 'Informe o ID do plano (cadastre em Planos).';
    const plano = porId('planos_acad', registro.plano_id);
    if (!plano) return 'Plano não encontrado nesta academia. Confira o ID em Planos.';
    if (!txt(registro.plano)) registro.plano = plano.nome || '';
    if (!dataValida(registro.inicio)) return 'Informe o início da matrícula (AAAA-MM-DD).';
    const status = statusNorm(registro.status, STATUS_MATRICULA, 'Ativa');
    if (txt(registro.status) && !STATUS_MATRICULA[norm(registro.status)]) {
      return 'Status da matrícula inválido: Ativa, Trancada, Cancelada, Expirada ou Pendente.';
    }
    registro.status = status;
    const meses = inteiro(registro.duracao_meses) ?? inteiro(plano.duracao_meses);
    if (meses !== null && (!Number.isFinite(meses) || meses < 1 || meses > 60)) return 'Duração da matrícula entre 1 e 60 meses.';
    if (meses && !dataValida(registro.fim)) registro.fim = somarMesesISO(txt(registro.inicio), meses);
    if (dataValida(registro.fim) && txt(registro.fim) < txt(registro.inicio)) {
      return 'Fim da matrícula precisa ser depois do início.';
    }
    if (status === 'Ativa') {
      const outra = existentes.some(r => String(r.id) !== String(registro.id || '') &&
        String(r.aluno_id) === txt(registro.aluno_id) &&
        statusNorm(r.status, STATUS_MATRICULA) === 'Ativa');
      if (outra) return 'Aluno já tem matrícula ativa nesta academia. Tranque/cancele a atual antes de matricular de novo.';
    }
    let valor = num(registro.valor_mensal);
    if (valor === null) valor = num(plano.valor_mensal);
    if (valor === null || !Number.isFinite(valor) || valor < 0) {
      return 'Informe o valor mensal ou cadastre o valor do plano — nenhum preço é inventado.';
    }
    registro.valor_mensal = String(arred(valor));
    e = comissao(); if (e) return e;
    registro.resultado = 'Matrícula de ' + (txt(registro.aluno) || 'aluno') + ' no plano ' +
      txt(registro.plano) + ' (' + status + '), R$ ' + valor.toFixed(2) + '/mês, de ' +
      txt(registro.inicio) + (registro.fim ? ' até ' + registro.fim : '') + '.';
    return null;
  }
  if (colecao === 'mensalidades_acad') {
    let e = alunoExiste(true); if (e) return e;
    let matricula = null;
    if (txt(registro.matricula_id)) {
      matricula = porId('matriculas_acad', registro.matricula_id);
      if (!matricula) return 'Matrícula não encontrada nesta academia.';
      if (String(matricula.aluno_id) !== txt(registro.aluno_id)) {
        return 'Esta matrícula pertence a outro aluno. Confira aluno e matrícula.';
      }
      if (!txt(registro.plano)) registro.plano = matricula.plano || '';
    }
    if (!dataValida(registro.vencimento)) return 'Informe o vencimento da mensalidade (AAAA-MM-DD).';
    if (txt(registro.competencia) && !/^\d{4}-\d{2}$/.test(txt(registro.competencia))) {
      return 'Competência da mensalidade em AAAA-MM.';
    }
    if (!txt(registro.competencia)) registro.competencia = txt(registro.vencimento).slice(0, 7);
    let valor = num(registro.valor);
    if (valor === null && matricula) valor = num(matricula.valor_mensal);
    if (valor === null) return 'Informe o valor da mensalidade ou vincule a matrícula com valor cadastrado — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor < 0) return 'Valor da mensalidade inválido.';
    const desconto = num(registro.desconto) || 0;
    if (!Number.isFinite(desconto) || desconto < 0 || desconto > valor) return 'Desconto da mensalidade inválido (não pode passar do valor).';
    registro.valor = String(arred(valor - desconto));
    const status = statusNorm(registro.status, STATUS_MENSALIDADE, 'Aberta');
    if (txt(registro.status) && !STATUS_MENSALIDADE[norm(registro.status)]) {
      return 'Status da mensalidade inválido: Aberta, Paga, Atrasada ou Cancelada.';
    }
    registro.status = status;
    e = pdvConfere(); if (e) return e;
    registro.resultado = 'Mensalidade ' + txt(registro.competencia) + ' de ' +
      (txt(registro.aluno) || 'aluno') + ': R$ ' + num(registro.valor).toFixed(2) +
      ', vence em ' + txt(registro.vencimento) + ' (' + status + ')' +
      (txt(registro.venda_pdv_id) ? ', vinculada ao PDV ' + txt(registro.venda_pdv_id) : '') + '.';
    return null;
  }
  if (colecao === 'aulas_acad') {
    if (!txt(registro.modalidade)) return 'Informe a modalidade da aula (ex.: Musculação, Spinning, Funcional, Yoga).';
    let e = professorExiste(false); if (e) return e;
    const dia = DIAS_SEMANA[norm(registro.dia_semana)];
    if (!dia) return 'Informe o dia da semana da aula (Segunda a Domingo).';
    registro.dia_semana = dia;
    const ini = horaMin(registro.hora_inicio); const fim = horaMin(registro.hora_fim);
    if (ini === null || fim === null) return 'Informe hora de início e fim da aula (HH:MM).';
    if (fim <= ini) return 'Hora de fim da aula precisa ser depois do início.';
    const capacidade = inteiro(registro.capacidade);
    if (capacidade !== null && (!Number.isFinite(capacidade) || capacidade < 1)) return 'Capacidade da aula precisa ser maior que zero.';
    const conflito = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      DIAS_SEMANA[norm(r.dia_semana)] === dia &&
      horaMin(r.hora_inicio) !== null && horaMin(r.hora_fim) !== null &&
      ini < horaMin(r.hora_fim) && horaMin(r.hora_inicio) < fim &&
      ((txt(registro.professor_id) && String(r.professor_id || '') === txt(registro.professor_id)) ||
        (txt(registro.sala) && norm(r.sala) === norm(registro.sala))));
    if (conflito) return 'Conflito de grade: professor ou sala já tem aula neste dia/horário. Confira a grade antes de gravar.';
    registro.resultado = 'Aula de ' + txt(registro.modalidade) + ' — ' + dia + ' ' +
      txt(registro.hora_inicio) + '–' + txt(registro.hora_fim) +
      (txt(registro.professor) ? ' com ' + txt(registro.professor) : '') +
      (capacidade ? ', capacidade ' + capacidade : '') + '.';
    return null;
  }
  if (colecao === 'treinos_acad') {
    let e = alunoExiste(true); if (e) return e;
    e = professorExiste(false); if (e) return e;
    if (!txt(registro.exercicios) && !txt(registro.descricao)) {
      return 'Informe os exercícios/series do treino (ex.: A: supino 4x10, crucifixo 3x12...).';
    }
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Treino de ' + (txt(registro.aluno) || 'aluno') +
      (txt(registro.objetivo) ? ' (' + txt(registro.objetivo) + ')' : '') +
      (txt(registro.revisao_em) ? ', revisão em ' + txt(registro.revisao_em) : '') + '.';
    return null;
  }
  if (colecao === 'avaliacoes_acad') {
    let e = alunoExiste(true); if (e) return e;
    e = professorExiste(false); if (e) return e;
    if (!dataValida(registro.data)) return 'Informe a data da avaliação física (AAAA-MM-DD).';
    const peso = num(registro.peso_kg); const altura = num(registro.altura_m);
    if (peso !== null && (!Number.isFinite(peso) || peso <= 0 || peso > 500)) return 'Peso da avaliação inválido (kg).';
    if (altura !== null && (!Number.isFinite(altura) || altura < 0.5 || altura > 2.8)) {
      return 'Altura da avaliação inválida: informe em metros (ex.: 1.75).';
    }
    const gordura = num(registro.gordura_percentual);
    if (gordura !== null && (!Number.isFinite(gordura) || gordura < 0 || gordura > 80)) return 'Percentual de gordura inválido.';
    if (peso !== null && altura !== null) registro.imc = String(arred(peso / (altura * altura)));
    registro.resultado = 'Avaliação física de ' + (txt(registro.aluno) || 'aluno') + ' em ' +
      txt(registro.data) + (registro.imc ? ': IMC ' + registro.imc + ' (calculado de peso/altura informados)' : '') +
      (gordura !== null ? ', gordura ' + gordura + '%' : '') +
      '. Registro de acompanhamento — não é diagnóstico médico.';
    return null;
  }
  if (colecao === 'presencas_acad') {
    let e = alunoExiste(true); if (e) return e;
    const entrada = txt(registro.entrada);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(entrada)) return 'Informe a entrada na catraca (AAAA-MM-DDTHH:MM).';
    const saida = txt(registro.saida);
    if (saida && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(saida)) return 'Saída da catraca inválida (AAAA-MM-DDTHH:MM).';
    if (saida && saida < entrada) return 'Saída da catraca não pode ser antes da entrada.';
    const aberta = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      String(r.aluno_id) === txt(registro.aluno_id) && !txt(r.saida));
    if (!saida && aberta) return 'Aluno já está dentro (entrada sem saída). Registre a saída antes de nova entrada.';
    // Catraca: mensalidade vencida em aberto bloqueia; excecao so
    // registrada com responsavel (nada de tolerancia inventada).
    const hojePresenca = entrada.slice(0, 10);
    const vencida = (dados.mensalidades_acad || []).find(m =>
      String(m.aluno_id) === txt(registro.aluno_id) &&
      ['Aberta', 'Atrasada'].includes(statusNorm(m.status, STATUS_MENSALIDADE)) &&
      dataValida(m.vencimento) && txt(m.vencimento) < hojePresenca);
    if (vencida && !sim(registro.liberar_excecao)) {
      return 'Catraca bloqueada: mensalidade ' + (vencida.competencia || '') + ' vencida em ' +
        vencida.vencimento + ' em aberto. Regularize no caixa/PDV ou registre exceção com responsável.';
    }
    if (vencida && sim(registro.liberar_excecao) && !txt(registro.responsavel_excecao)) {
      return 'Exceção de catraca exige o responsável que liberou.';
    }
    if (!txt(registro.origem)) registro.origem = 'Catraca';
    registro.status = saida ? 'Saiu' : 'Dentro';
    registro.resultado = 'Presença de ' + (txt(registro.aluno) || 'aluno') + ': entrada ' +
      entrada.replace('T', ' ') + (saida ? ', saída ' + saida.replace('T', ' ') : ' (dentro)') +
      ' via ' + txt(registro.origem) +
      (vencida ? '; exceção liberada por ' + txt(registro.responsavel_excecao) + ' com mensalidade vencida' : '') + '.';
    return null;
  }
  if (colecao === 'fidelidade_acad') {
    const e = alunoExiste(true); if (e) return e;
    const pontos = num(registro.pontos);
    if (pontos === null || !Number.isFinite(pontos) || pontos < 0) return 'Informe os pontos de fidelidade (não negativos).';
    const resgatados = num(registro.pontos_resgatados) || 0;
    if (!Number.isFinite(resgatados) || resgatados < 0 || resgatados > pontos) {
      return 'Pontos resgatados acima do saldo de fidelidade. Confira.';
    }
    registro.saldo_pontos = String(arred(pontos - resgatados));
    registro.resultado = 'Fidelidade de ' + (txt(registro.aluno) || 'aluno') + ': saldo de ' +
      registro.saldo_pontos + ' ponto(s)' +
      (txt(registro.vencimento) ? ', vence em ' + txt(registro.vencimento) : '') + '.';
    return null;
  }
  if (colecao === 'vendas_acad') {
    let e = alunoExiste(false); if (e) return e;
    if (!txt(registro.descricao) && !txt(registro.item)) {
      return 'Informe a descrição da venda (ex.: suplemento, personal avulso, taxa de matrícula).';
    }
    const valor = num(registro.valor_total);
    if (valor === null) return 'Informe o valor da venda — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor < 0) return 'Valor da venda inválido (não pode ser negativo).';
    registro.valor_total = String(arred(valor));
    e = comissao(); if (e) return e;
    e = pdvConfere(); if (e) return e;
    registro.resultado = 'Venda de R$ ' + valor.toFixed(2) +
      (txt(registro.venda_pdv_id)
        ? ' vinculada à venda do PDV ' + txt(registro.venda_pdv_id) + ' (caixa é o existente, sem duplicar)'
        : ' sem vínculo com o PDV — finalize no PDV/caixa existente e informe o nº aqui') +
      (registro.valor_comissao ? '; comissão R$ ' + Number(registro.valor_comissao).toFixed(2) : '') + '.';
    return null;
  }
  if (colecao === 'comissoes_acad') {
    if (!txt(registro.responsavel)) return 'Informe o responsável da comissão (recepção/professor/personal).';
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão entre 0 e 100% (só a informada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const vendas = (dados.vendas_acad || []).filter(r =>
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === txt(registro.periodo) &&
        !['cancelada', 'cancelado'].includes(norm(r.status)));
      const matriculas = (dados.matriculas_acad || []).filter(r =>
        norm(r.responsavel_venda || r.responsavel) === norm(registro.responsavel) &&
        txt(r.inicio).slice(0, 7) === txt(registro.periodo) &&
        statusNorm(r.status, STATUS_MATRICULA) === 'Ativa');
      realizado = vendas.reduce((s, r) => s + (num(r.valor_total) || 0), 0) +
        matriculas.reduce((s, r) => s + (num(r.valor_mensal) || 0), 0);
      fonte = 'somado das vendas e matrículas ativas do responsável no período';
      registro.realizado = String(arred(realizado));
    }
    if (!Number.isFinite(realizado) || realizado < 0) return 'Valor realizado inválido.';
    if (pct !== null) registro.valor_comissao = String(arred(realizado * pct / 100));
    else if (num(registro.valor_comissao) === null) {
      return 'Informe o percentual de comissão ou o valor da comissão — nenhum percentual é inventado.';
    }
    registro.resultado = 'Comissão de ' + txt(registro.responsavel) + ' em ' + txt(registro.periodo) +
      ': base R$ ' + realizado.toFixed(2) + ' (' + fonte + '), comissão R$ ' +
      num(registro.valor_comissao).toFixed(2) + '.';
    return null;
  }
  if (colecao === 'leads_acad') {
    if (!txt(registro.nome)) return 'Informe o nome de quem solicitou a aula experimental/visita.';
    if (!txt(registro.telefone) && !txt(registro.email)) return 'Informe telefone ou e-mail de contato da solicitação.';
    if (!sim(registro.consentimento_lgpd)) {
      return 'Solicitação do site só é registrada com consentimento LGPD do solicitante.';
    }
    if (!txt(registro.status)) registro.status = 'Novo';
    registro.resultado = 'Solicitação de ' + txt(registro.nome) + ' registrada como lead' +
      (txt(registro.interesse) ? ' (' + txt(registro.interesse) + ')' : '') +
      ' — preço e disponibilidade são confirmados pela recepção, nada é prometido pelo site.';
    return null;
  }
  return 'Módulo inválido.';
}

function avisosAcademia(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  for (const m of dados.mensalidades_acad || []) {
    const status = statusNorm(m.status, STATUS_MENSALIDADE);
    if (!['Aberta', 'Atrasada'].includes(status) || !dataValida(m.vencimento)) continue;
    const dias = diasEntre(hoje, txt(m.vencimento));
    if (dias < 0) avisos.push({ colecao: 'mensalidades_acad', id: m.id, campo: 'vencimento',
      rotulo: 'Mensalidade vencida', data: m.vencimento, situacao: 'vencido',
      mensagem: 'Mensalidade de ' + (m.aluno || 'aluno') + ' vencida em ' + m.vencimento +
        ' (R$ ' + (num(m.valor) || 0).toFixed(2) + ') — catraca bloqueia até regularizar ou exceção registrada.' });
    else if (dias <= 7) avisos.push({ colecao: 'mensalidades_acad', id: m.id, campo: 'vencimento',
      rotulo: 'Mensalidade vencendo', data: m.vencimento, situacao: 'vencendo',
      mensagem: 'Mensalidade de ' + (m.aluno || 'aluno') + ' vence em ' + m.vencimento +
        ' (' + dias + ' dia(s), R$ ' + (num(m.valor) || 0).toFixed(2) + ').' });
  }
  for (const m of dados.matriculas_acad || []) {
    if (statusNorm(m.status, STATUS_MATRICULA) !== 'Ativa' || !dataValida(m.fim)) continue;
    const dias = diasEntre(hoje, txt(m.fim));
    if (dias < 0) avisos.push({ colecao: 'matriculas_acad', id: m.id, campo: 'fim',
      rotulo: 'Matrícula expirada', data: m.fim, situacao: 'vencido',
      mensagem: 'Matrícula de ' + (m.aluno || 'aluno') + ' expirou em ' + m.fim + ' e segue Ativa — renove ou encerre.' });
    else if (dias <= 30) avisos.push({ colecao: 'matriculas_acad', id: m.id, campo: 'fim',
      rotulo: 'Matrícula expirando', data: m.fim, situacao: 'vencendo',
      mensagem: 'Matrícula de ' + (m.aluno || 'aluno') + ' expira em ' + m.fim + ' (' + dias + ' dia(s)) — ofereça renovação.' });
  }
  for (const t of dados.treinos_acad || []) {
    if (!dataValida(t.revisao_em) || ['cancelado', 'encerrado'].includes(norm(t.status))) continue;
    const dias = diasEntre(hoje, txt(t.revisao_em));
    if (dias <= 7) avisos.push({ colecao: 'treinos_acad', id: t.id, campo: 'revisao_em',
      rotulo: dias < 0 ? 'Revisão de treino atrasada' : 'Revisão de treino próxima',
      data: t.revisao_em, situacao: dias < 0 ? 'vencido' : 'vencendo',
      mensagem: 'Revisão do treino de ' + (t.aluno || 'aluno') + ' em ' + t.revisao_em + '.' });
  }
  for (const l of dados.leads_acad || []) {
    if (norm(l.status) === 'novo') avisos.push({ colecao: 'leads_acad', id: l.id, campo: 'status',
      rotulo: 'Solicitação do site', data: hoje, situacao: 'hoje',
      mensagem: 'Lead do site aguardando retorno: ' + (l.nome || '') +
        (l.interesse ? ' (' + l.interesse + ')' : '') + '.' });
  }
  return avisos;
}

function resumoAcademia(dados, hojeISO) {
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  const mes = hoje.slice(0, 7);
  const matriculasAtivas = (dados.matriculas_acad || [])
    .filter(m => statusNorm(m.status, STATUS_MATRICULA) === 'Ativa');
  const mensalidades = dados.mensalidades_acad || [];
  const abertas = mensalidades.filter(m => ['Aberta', 'Atrasada'].includes(statusNorm(m.status, STATUS_MENSALIDADE)));
  const vencidas = abertas.filter(m => dataValida(m.vencimento) && txt(m.vencimento) < hoje);
  const vendasMes = (dados.vendas_acad || []).filter(v => txt(v.data).slice(0, 7) === mes &&
    !['cancelada', 'cancelado'].includes(norm(v.status)));
  const pagasMes = mensalidades.filter(m => statusNorm(m.status, STATUS_MENSALIDADE) === 'Paga' &&
    txt(m.competencia || m.vencimento).slice(0, 7) === mes);
  const receitaMes = arred(vendasMes.reduce((t, v) => t + (num(v.valor_total) || 0), 0) +
    pagasMes.reduce((t, m) => t + (num(m.valor) || 0), 0));
  return {
    data: hoje,
    alunos_total: (dados.alunos_acad || []).length,
    matriculas_ativas: matriculasAtivas.length,
    mensalidades_abertas: abertas.length,
    mensalidades_vencidas: vencidas.length,
    valor_vencido: arred(vencidas.reduce((t, m) => t + (num(m.valor) || 0), 0)),
    presencas_hoje: (dados.presencas_acad || []).filter(p => txt(p.entrada).slice(0, 10) === hoje).length,
    dentro_agora: (dados.presencas_acad || []).filter(p => !txt(p.saida)).length,
    receita_mes: receitaMes,
    leads_novos: (dados.leads_acad || []).filter(l => norm(l.status) === 'novo').length,
    fonte: 'registros reais da academia; receita do mes = vendas do mes + mensalidades pagas da competencia'
  };
}
function paginarAcademia(lista, query) {
  const q = query || {};
  let itens = lista.slice();
  const de = txt(q.de), ate = txt(q.ate);
  if (de || ate) itens = itens.filter(r => {
    const d = txt(r.data || r.entrada || r.inicio || r.vencimento || r.criado_em).slice(0, 10);
    return (!de || d >= de) && (!ate || d <= ate);
  });
  const total = itens.length;
  const porPagina = Math.min(200, Math.max(1, parseInt(q.por_pagina || q.limite || '50', 10) || 50));
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const pagina = Math.min(paginas, Math.max(1, parseInt(q.pagina || '1', 10) || 1));
  return { itens: itens.slice((pagina - 1) * porPagina, pagina * porPagina),
    paginacao: { total, pagina, por_pagina: porPagina, paginas } };
}

function registrarAcademia(app, contexto) {
  function empresaDaAcademia(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Academia. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
      return null;
    }
    return empresaId;
  }
  function lerDados(empresaId) {
    const dados = contexto.lerSegmentoNovo(SEGMENTO, empresaId);
    for (const c of COLECOES) if (!Array.isArray(dados[c])) dados[c] = [];
    return dados;
  }
  function vendasDoPdv(empresaId) {
    try {
      const db = contexto.obterDB() || {};
      const lista = typeof contexto.daEmpresa === 'function'
        ? contexto.daEmpresa(empresaId, db.vendas || []) : (db.vendas || []);
      const ids = [];
      for (const v of lista) { if (v.id != null) ids.push(String(v.id)); if (v.numero != null) ids.push(String(v.numero)); }
      return ids;
    } catch (e) { return []; }
  }
  function responder(req, res, dados) {
    const saida = filtrarDadosAcademia(req, dados);
    res.json({ sucesso: true, segmento: SEGMENTO, dados: saida,
      avisos: avisosAcademia(saida), resumo: resumoAcademia(saida) });
  }

  app.get('/api/v2/academia', (req, res) => {
    try {
      const empresaId = empresaDaAcademia(req, res);
      if (!empresaId) return;
      if (!podeColecaoAcademia(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para a Academia.' });
      }
      const dados = lerDados(empresaId);
      const q = req.query || {};
      if (txt(q.resumo) === '1') {
        const saida = filtrarDadosAcademia(req, dados);
        return res.json({ sucesso: true, segmento: SEGMENTO, resumo: resumoAcademia(saida),
          avisos: avisosAcademia(saida) });
      }
      if (txt(q.colecao) && COLECOES.includes(txt(q.colecao))) {
        const saida = filtrarDadosAcademia(req, dados);
        const pagina = paginarAcademia(saida[txt(q.colecao)] || [], q);
        return res.json({ sucesso: true, segmento: SEGMENTO, colecao: txt(q.colecao),
          itens: pagina.itens, paginacao: pagina.paginacao, resumo: resumoAcademia(saida) });
      }
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar a Academia agora.' }); }
  });

  app.post('/api/v2/academia/salvar', (req, res) => {
    try {
      const empresaId = empresaDaAcademia(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoAcademia(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função da Academia.' });
      }
      const entrada = (b.registro && typeof b.registro === 'object' && !Array.isArray(b.registro)) ? b.registro : {};
      const registro = {};
      for (const [k, v] of Object.entries(entrada)) {
        if (k === 'senha_hash' || k === 'senha') continue;
        if (typeof v === 'string') registro[k] = v.trim().slice(0, 1000);
        else if (typeof v === 'number' || typeof v === 'boolean') registro[k] = String(v);
      }
      if (!Object.keys(registro).some(k => k !== 'id' && registro[k] !== '')) {
        return res.status(400).json({ sucesso: false, erro: 'Preencha pelo menos um campo do registro.' });
      }
      if (!registro.id) registro.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const dados = lerDados(empresaId);
      const idx = dados[colecao].findIndex(r => String(r.id) === String(registro.id));
      const base = idx >= 0 ? { ...dados[colecao][idx], ...registro } : registro;
      const erro = validarRegistroAcademia(colecao, base, dados, { vendasExistentes: vendasDoPdv(empresaId) });
      if (erro) return res.status(400).json({ sucesso: false, erro });
      base.atualizado_em = contexto.agora();
      base.atualizado_por = (req.usuario && (req.usuario.nome || req.usuario.matricula)) || '';
      if (idx >= 0) dados[colecao][idx] = base;
      else { base.criado_em = contexto.agora(); dados[colecao].push(base); }
      integrarSalvar(contexto, empresaId, SEGMENTO, colecao, base, dados);
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar agora. Nada foi gravado.' }); }
  });

  app.post('/api/v2/academia/excluir', (req, res) => {
    try {
      const empresaId = empresaDaAcademia(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoAcademia(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função da Academia.' });
      }
      const dados = lerDados(empresaId);
      const erroRef = erroExcluirReferencial(contexto, empresaId, SEGMENTO, colecao, txt(b.id), dados);
      if (erroRef) return res.status(409).json({ sucesso: false, erro: erroRef });
      const antes = dados[colecao].length;
      dados[colecao] = dados[colecao].filter(r => String(r.id) !== txt(b.id));
      if (dados[colecao].length === antes) return res.status(404).json({ sucesso: false, erro: 'Registro não encontrado nesta empresa.' });
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível excluir agora.' }); }
  });

  // Aula experimental/visita pelo site: lead so com LGPD, vai ao CRM.
  app.post('/api/v2/academia/aula-experimental-site', (req, res) => {
    try {
      const empresaId = empresaDaAcademia(req, res);
      if (!empresaId) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const registro = {
        id: 'lead-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        nome: txt(b.nome).slice(0, 160),
        telefone: txt(b.telefone).slice(0, 40),
        email: txt(b.email).slice(0, 160),
        interesse: txt(b.interesse || b.modalidade).slice(0, 200),
        observacoes: txt(b.observacoes).slice(0, 500),
        consentimento_lgpd: sim(b.consentimento_lgpd) ? 'Sim' : 'Não',
        origem: 'site-academia',
        status: 'Novo'
      };
      const dados = lerDados(empresaId);
      const erro = validarRegistroAcademia('leads_acad', registro, dados, {});
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const duplicado = dados.leads_acad.some(l => norm(l.status) === 'novo' &&
        ((registro.telefone && txt(l.telefone) === registro.telefone) ||
          (registro.email && txt(l.email).toLowerCase() === registro.email.toLowerCase())) &&
        norm(l.interesse) === norm(registro.interesse));
      if (!duplicado) {
        registro.criado_em = contexto.agora();
        integrarSalvar(contexto, empresaId, SEGMENTO, 'leads_acad', registro, dados);
        dados.leads_acad.push(registro);
        contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      }
      res.json({ sucesso: true, lead_registrado: true, ja_registrado: duplicado,
        mensagem: 'Solicitação registrada. A recepção confirma horário e valores pelo contato informado — nada está confirmado ainda.' });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível registrar a solicitação agora.' }); }
  });
}

module.exports = {
  registrarAcademia, COLECOES, validarRegistroAcademia,
  filtrarDadosAcademia, podeColecaoAcademia, avisosAcademia, resumoAcademia
};
