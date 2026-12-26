'use strict';
// Academia (2026-12-26): validacao servidor sem subir o servidor inteiro.
// Aluno/plano/matricula/mensalidade/grade/treino/avaliacao/catraca/
// fidelidade/venda PDV/comissao/lead LGPD + filtro do aluno + cargos.
const assert = require('assert');
const {
  COLECOES, validarRegistroAcademia, filtrarDadosAcademia,
  podeColecaoAcademia, avisosAcademia, resumoAcademia
} = require('../server-supabase2/rotas/academia');

const dados = {};
for (const c of COLECOES) dados[c] = [];
function salvar(colecao, registro, extras) {
  const erro = validarRegistroAcademia(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
  if (!erro) {
    const idx = dados[colecao].findIndex(r => String(r.id) === String(registro.id));
    if (idx >= 0) dados[colecao][idx] = { ...dados[colecao][idx], ...registro };
    else dados[colecao].push(registro);
  }
  return erro;
}
const hoje = new Date().toISOString().slice(0, 10);
const mes = hoje.slice(0, 7);

// Alunos / planos / professores
assert.ok(salvar('alunos_acad', { nome: 'Ana', documento: '123' }).includes('11 (CPF)'));
assert.strictEqual(salvar('alunos_acad', { id: 'a1', nome: 'Ana Aluna', documento: '11144477735', telefone: '41999990000', matricula_acesso: 'ACAD-2612' }), null);
assert.ok(salvar('alunos_acad', { nome: 'Outra', documento: '11144477735' }).includes('já cadastrado'));
assert.ok(salvar('alunos_acad', { nome: 'Outra', matricula_acesso: 'acad-2612' }).includes('já cadastrado'));
assert.strictEqual(salvar('alunos_acad', { id: 'a2', nome: 'Bruno Aluno', matricula_acesso: 'ACAD-2613' }), null);
assert.ok(salvar('planos_acad', { nome: 'Mensal' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('planos_acad', { id: 'p1', nome: 'Mensal musculação', valor_mensal: '119.90', duracao_meses: '12' }), null);
assert.strictEqual(salvar('professores_acad', { id: 'pr1', nome: 'Prof. Carla', especialidade: 'Musculação', cref: '123456-G/PR' }), null);

// Matricula: uma ativa por aluno, valor/fim do plano
assert.ok(salvar('matriculas_acad', { aluno_id: 'nada', plano_id: 'p1', inicio: hoje }).includes('não encontrado'));
const mat = { id: 'm1', aluno_id: 'a1', plano_id: 'p1', inicio: hoje, status: 'Ativa', responsavel_venda: 'Recepção Teste', comissao_percentual: '10' };
assert.strictEqual(salvar('matriculas_acad', mat), null);
assert.strictEqual(String(mat.valor_mensal), '119.9');
assert.ok(mat.fim > hoje);
assert.ok(salvar('matriculas_acad', { aluno_id: 'a1', plano_id: 'p1', inicio: hoje, status: 'Ativa' }).includes('já tem matrícula ativa'));

// Mensalidade: valor da matricula, desconto, competencia
assert.ok(salvar('mensalidades_acad', { aluno_id: 'a1', matricula_id: 'm1' }).includes('vencimento'));
const mens = { id: 'ms1', aluno_id: 'a1', matricula_id: 'm1', vencimento: hoje, status: 'Aberta' };
assert.strictEqual(salvar('mensalidades_acad', mens), null);
assert.strictEqual(String(mens.valor), '119.9');
assert.strictEqual(mens.competencia, mes);
assert.ok(salvar('mensalidades_acad', { aluno_id: 'a2', matricula_id: 'm1', vencimento: hoje }).includes('outro aluno'));
assert.ok(salvar('mensalidades_acad', { aluno_id: 'a1', vencimento: hoje, valor: '100', desconto: '150' }).includes('não pode passar'));
// Mensalidade vencida p/ catraca
assert.strictEqual(salvar('mensalidades_acad', { id: 'ms0', aluno_id: 'a2', vencimento: '2020-01-10', valor: '99', status: 'Aberta' }), null);

// Grade: conflito professor/sala
assert.strictEqual(salvar('aulas_acad', { id: 'au1', modalidade: 'Spinning', professor_id: 'pr1', dia_semana: 'Segunda', hora_inicio: '07:00', hora_fim: '08:00', sala: 'Sala 1', capacidade: '20' }), null);
assert.ok(salvar('aulas_acad', { modalidade: 'Funcional', professor_id: 'pr1', dia_semana: 'Segunda', hora_inicio: '07:30', hora_fim: '08:30', sala: 'Sala 2' }).includes('Conflito de grade'));
assert.ok(salvar('aulas_acad', { modalidade: 'Yoga', dia_semana: 'Segunda', hora_inicio: '07:30', hora_fim: '08:30', sala: 'Sala 1' }).includes('Conflito de grade'));
assert.ok(salvar('aulas_acad', { modalidade: 'Yoga', dia_semana: 'Segunda', hora_inicio: '09:00', hora_fim: '08:00' }).includes('depois do início'));

// Treino / avaliacao IMC
assert.ok(salvar('treinos_acad', { aluno_id: 'a1', professor_id: 'pr1' }).includes('exercícios'));
assert.strictEqual(salvar('treinos_acad', { id: 't1', aluno_id: 'a1', professor_id: 'pr1', exercicios: 'A: supino 4x10', revisao_em: hoje }), null);
const av = { id: 'av1', aluno_id: 'a1', professor_id: 'pr1', data: hoje, peso_kg: '70', altura_m: '1.75' };
assert.strictEqual(salvar('avaliacoes_acad', av), null);
assert.ok(Math.abs(Number(av.imc) - 22.9) < 0.2, 'IMC calculado: ' + av.imc);
assert.ok(salvar('avaliacoes_acad', { aluno_id: 'a1', data: hoje, altura_m: '175' }).includes('em metros'));

// Catraca: bloqueio por vencida, excecao com responsavel, entrada duplicada
assert.ok(salvar('presencas_acad', { aluno_id: 'a2', entrada: hoje + 'T07:00' }).includes('Catraca bloqueada'));
assert.ok(salvar('presencas_acad', { aluno_id: 'a2', entrada: hoje + 'T07:00', liberar_excecao: 'Sim' }).includes('responsável'));
assert.strictEqual(salvar('presencas_acad', { id: 'pe2', aluno_id: 'a2', entrada: hoje + 'T07:00', saida: hoje + 'T08:00', liberar_excecao: 'Sim', responsavel_excecao: 'Gerente Teste' }), null);
assert.strictEqual(salvar('presencas_acad', { id: 'pe1', aluno_id: 'a1', entrada: hoje + 'T07:10' }), null);
assert.ok(salvar('presencas_acad', { aluno_id: 'a1', entrada: hoje + 'T07:20' }).includes('já está dentro'));
assert.ok(salvar('presencas_acad', { aluno_id: 'a1', entrada: hoje + 'T09:00', saida: hoje + 'T08:00' }).includes('antes da entrada'));

// Fidelidade / venda / comissao / lead
assert.ok(salvar('fidelidade_acad', { aluno_id: 'a1', pontos: '100', pontos_resgatados: '150' }).includes('acima do saldo'));
assert.strictEqual(salvar('fidelidade_acad', { id: 'f1', aluno_id: 'a1', pontos: '100', pontos_resgatados: '30' }), null);
assert.ok(salvar('vendas_acad', { descricao: 'Whey' }).includes('nenhum preço é inventado'));
assert.ok(salvar('vendas_acad', { descricao: 'Whey', valor_total: '150', venda_pdv_id: '9999' }).includes('PDV'));
assert.strictEqual(salvar('vendas_acad', { id: 'v1', data: hoje, aluno_id: 'a1', descricao: 'Whey', valor_total: '150', responsavel: 'Recepção Teste', status: 'Paga', venda_pdv_id: '9001' }), null);
const com = { id: 'c1', responsavel: 'Recepção Teste', periodo: mes, comissao_percentual: '10', status: 'Aberta' };
assert.strictEqual(salvar('comissoes_acad', com), null);
assert.strictEqual(Number(com.realizado), 269.9); // venda 150 + matricula ativa 119,90
assert.strictEqual(Number(com.valor_comissao), 26.99);
assert.ok(salvar('comissoes_acad', { responsavel: 'X', periodo: mes }).includes('nenhum percentual é inventado'));
assert.ok(salvar('leads_acad', { nome: 'Interessado', telefone: '41988880000' }).includes('LGPD'));
assert.strictEqual(salvar('leads_acad', { id: 'l1', nome: 'Interessado', telefone: '41988880000', interesse: 'Musculação', consentimento_lgpd: 'Sim', status: 'Novo' }), null);

// Filtro do aluno: so os dados dele, sem documento/comissao/lead
const reqAluno = { usuario: { role: 'aluno-academia', nome: 'Ana Aluna', matricula: 'ACAD-2612' } };
const visao = filtrarDadosAcademia(reqAluno, dados);
assert.strictEqual(visao.alunos_acad.length, 1);
assert.strictEqual(visao.alunos_acad[0].documento, undefined);
assert.strictEqual(visao.mensalidades_acad.length, 1);
assert.strictEqual(visao.comissoes_acad.length, 0);
assert.strictEqual(visao.leads_acad.length, 0);
assert.ok(visao.planos_acad.length >= 1 && visao.aulas_acad.length >= 1);

// Cargos
const req = role => ({ usuario: { role } });
assert.strictEqual(podeColecaoAcademia(req('aluno-academia'), 'alunos_acad', true), false);
assert.strictEqual(podeColecaoAcademia(req('professor-academia'), 'treinos_acad', true), true);
assert.strictEqual(podeColecaoAcademia(req('professor-academia'), 'mensalidades_acad', true), false);
assert.strictEqual(podeColecaoAcademia(req('recepcionista-academia'), 'matriculas_acad', true), true);
assert.strictEqual(podeColecaoAcademia(req('caixa-academia'), 'comissoes_acad', true), false);
assert.strictEqual(podeColecaoAcademia(req('gerente-academia'), 'comissoes_acad', true), true);

// Avisos/resumo com dados reais
const avisos = avisosAcademia(dados, hoje);
assert.ok(avisos.some(a => /vencid/i.test(a.texto || a.mensagem || JSON.stringify(a))));
const resumo = resumoAcademia(dados, hoje);
assert.strictEqual(resumo.alunos_total, 2);
assert.strictEqual(resumo.matriculas_ativas, 1);
assert.ok(resumo.dentro_agora >= 1);

console.log('academia.test.js OK');
