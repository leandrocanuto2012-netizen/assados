-- LcA-ERP sql/35 — Reforma Tributaria IBS/CBS (Fase 0, 2026-12-17)
-- OPCIONAL/documental: o sistema ja funciona sem rodar (classificacao
-- fiscal do produto, CNAE/normativa da empresa e snapshot de tributos da
-- nota vivem em configuracoes_sistema JSON por empresa). Rodar cria as
-- colunas para espelhar no banco quando o dono quiser. Idempotente.
alter table produtos add column if not exists ncm text;
alter table produtos add column if not exists cest text;
alter table produtos add column if not exists cfop text;
alter table produtos add column if not exists cst text;
alter table produtos add column if not exists csosn text;
alter table produtos add column if not exists origem int;
alter table produtos add column if not exists categoria_fiscal text;
alter table produtos add column if not exists cclasstrib text;
alter table produtos add column if not exists codigo_servico text;
alter table empresas add column if not exists cnae_principal text;
alter table empresas add column if not exists cnaes_secundarios jsonb default '[]'::jsonb;
alter table empresas add column if not exists normativa_fiscal text default 'automatica';
alter table notas_fiscais add column if not exists competencia text;
alter table notas_fiscais add column if not exists normativa_efetiva text;
alter table notas_fiscais add column if not exists tributos jsonb;
