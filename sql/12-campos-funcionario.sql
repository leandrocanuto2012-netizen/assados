-- sql/12-campos-funcionario.sql
-- Assados Nobre ERP - colunas que faltavam em public.funcionarios (2026-12-08)
--
-- CONTEXTO: o formulário de funcionário (modal + dados da folha) envia
-- pis, titulo, dep, vt, saude e banco, mas a tabela não tinha essas colunas
-- e o servidor as descartava em sanitizarFuncionario — o usuário digitava,
-- parecia salvo no navegador e sumia quando a lista recarregava do servidor.
-- As colunas va e data_admissao já existiam (sql/01 e sql/11) e NÃO entram
-- aqui. Rodar no Supabase SQL Editor, como foi feito com 02-cargos.sql.
-- Todas as colunas usam IF NOT EXISTS (seguro rodar de novo).

alter table public.funcionarios
  add column if not exists pis text,
  add column if not exists titulo text,
  add column if not exists dep integer not null default 0,
  add column if not exists vt numeric(14,2) not null default 0,
  add column if not exists saude numeric(14,2) not null default 0,
  add column if not exists banco text;
