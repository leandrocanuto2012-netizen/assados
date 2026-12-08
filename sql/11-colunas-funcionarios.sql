-- sql-11-colunas-funcionarios.sql
-- Assados Nobre ERP - correcao do cadastro de funcionarios (2026-12-07)
--
-- A tabela public.funcionarios tinha so 15 colunas. O servidor
-- (server-supabase.js, whitelist COLUNAS_FUNCIONARIO, v13) grava cpf,
-- salario_base, role, nivel_permissao, jornada_diaria, data_admissao etc.
-- em toda criacao/edicao. Como o upsert manda a tabela inteira, uma unica
-- coluna desconhecida rejeitava a gravacao inteira em silencio (a API ja
-- tinha devolvido sucesso) e os funcionarios so existiam na lista local
-- do app - por isso o login de LOCAL-3/LOCAL-4 falhava, o Perfil nascia
-- "sem-acesso" e os salarios apareciam R$ 0,00.
-- Estas 17 colunas alinham a tabela ao sql-01-estrutura-completa.sql.
-- Aplicar no SQL Editor do projeto "assassados" no Supabase.
-- Depois: salvar os funcionarios de teste de novo no app e testar o login.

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
