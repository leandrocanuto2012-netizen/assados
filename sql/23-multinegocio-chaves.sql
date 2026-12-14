-- sql/23 — Chaves compostas por empresa (multinegócio)
-- Rodar no SQL Editor do Supabase DO ERP (projeto txfofitynndgvcweaxsu).
-- Idempotente. Sem ela, o código NÃO grava linha de outra empresa na
-- chave global (falha visível 503) para não sobrescrever o vizinho.
-- 1) Registros legados sem empresa_id passam a ser da empresa 1.
-- 2) Índice único composto (chave, empresa_id) nas tabelas chave/valor
--    e (matricula, empresa_id) nas tabelas por matrícula — é o que o
--    upsert ON CONFLICT do servidor espera.
DO $$
DECLARE
  t text;
  tabelas_chave text[] := ARRAY['configuracoes_sistema'];
  tabelas_matricula text[] := ARRAY['login_security','usuario_painel_prefs','meeting_presenca'];
BEGIN
  FOREACH t IN ARRAY tabelas_chave LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=t) THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS empresa_id bigint', t);
      EXECUTE format('UPDATE public.%I SET empresa_id = 1 WHERE empresa_id IS NULL', t);
      EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON public.%I (chave, empresa_id)', 'uq_'||t||'_chave_empresa', t);
    END IF;
  END LOOP;
  FOREACH t IN ARRAY tabelas_matricula LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=t) THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS empresa_id bigint', t);
      EXECUTE format('UPDATE public.%I SET empresa_id = 1 WHERE empresa_id IS NULL', t);
      EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON public.%I (matricula, empresa_id)', 'uq_'||t||'_matricula_empresa', t);
    END IF;
  END LOOP;
END $$;
-- Conferência: deve listar os 4 índices únicos compostos.
SELECT indexname FROM pg_indexes
WHERE schemaname='public' AND indexname LIKE 'uq_%_empresa'
ORDER BY indexname;
