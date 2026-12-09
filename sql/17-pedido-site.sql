-- ============================================================
-- Assados Nobre ERP — Migração 17: Pedido do site (NR + pipeline)
-- Rodar DEPOIS da sql/16, no SQL Editor do Supabase.
--
-- O fluxo do pedido do site (site -> Financeiro -> PDV -> entrega
-- -> comprovante -> confirmação do pagamento) grava novas colunas
-- em site_pedidos / pedidos_financeiro / vendas. O saveDB grava a
-- linha inteira dessas tabelas, então sem estas colunas o pedido
-- do site falha no servidor.
--
-- Pedidos antigos (sem NR) continuam válidos: o servidor gera o
-- NR (PED-AAAAMMDD-NNNN) apenas para pedidos novos. Nenhum dado
-- existente é apagado.
-- ============================================================

alter table if exists public.site_pedidos
  add column if not exists numero text,
  add column if not exists codigo text,
  add column if not exists historico jsonb not null default '[]'::jsonb,
  add column if not exists pedido_financeiro_id bigint,
  add column if not exists estoque_baixado boolean not null default false,
  add column if not exists estoque_baixado_em timestamptz,
  add column if not exists comprovante_tipo text,
  add column if not exists comprovante_ref text,
  add column if not exists comprovante_em timestamptz,
  add column if not exists entregue_em timestamptz,
  add column if not exists pagamento_confirmado_em timestamptz;

create unique index if not exists site_pedidos_numero_unq
  on public.site_pedidos (numero)
  where numero is not null;

alter table if exists public.pedidos_financeiro
  add column if not exists pedido_site_id bigint;

alter table if exists public.vendas
  add column if not exists pedido_site_id bigint;
