-- sql-11-colunas-funcionarios.sql
-- Assados Nobre ERP - correcao do cadastro de funcionarios (2026-12-07)
--
-- CORRECAO (2026-12-07 22:43): a primeira versao deste arquivo dizia que a
-- tabela tinha so 15 colunas e que faltavam 17. Estava errado: a contagem
-- veio de uma leitura incompleta do resultado. A tabela tem 124 colunas e
-- TODAS as 17 ja existiam. Este ALTER nao adiciona nada (IF NOT EXISTS) e
-- fica aqui so como registro/garantia. A causa real da falha ao gravar era
-- outra: o log do Render mostrou "null value in column deve_trocar_senha
-- violates not-null constraint" - um registro em memoria chegava com
-- deve_trocar_senha null e o upsert, que manda a tabela inteira, rejeitava
-- tudo em silencio (a API ja tinha devolvido sucesso). O conserto esta no
-- servidor (normalizarFuncionariosParaUpsert + limite da fila de save, v14).

alter table public.funcionarios
  add column if not exists role text not null default 'operador',
  add column if not exists ultimas_senhas jsonb,
  add column if not exists nivel_permissao integer,
  add column if not exists salario_base numeric(14,2) not null default 0,
  add column if not exists jornada_diaria numeric(6,2) not null default 8,
  add column if not exists data_admissao date,
  add column if not exists email text,
  add column if not exists telefone text,
  add column if not exists cpf text,
  add column if not exists horas_extras numeric(10,2) default 0,
  add column if not exists adicional_noturno numeric(10,2) default 0,
  add column if not exists vr numeric(10,2) default 0,
  add column if not exists va numeric(10,2) default 0,
  add column if not exists combustivel numeric(10,2) default 0,
  add column if not exists passagens numeric(10,2) default 0,
  add column if not exists ultimo_aceite_lgpd timestamptz,
  add column if not exists proximo_vencimento_lgpd timestamptz;
