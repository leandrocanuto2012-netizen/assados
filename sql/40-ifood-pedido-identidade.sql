-- iFood: identidade do pedido em colunas proprias (23/12/2026).
-- Sem esta migracao o codigo guarda a identidade no historico (jsonb)
-- e deduplica igual; com ela, ifood_* persiste direto e o indice
-- unico impede duplicar empresa+pedido iFood no banco.
-- Rodar no Supabase do LcA-ERP. Idempotente.
alter table public.site_pedidos add column if not exists ifood_order_id text;
alter table public.site_pedidos add column if not exists ifood_display_id text;
alter table public.site_pedidos add column if not exists ifood_merchant_id text;
alter table public.site_pedidos add column if not exists ifood_status text;
alter table public.site_pedidos add column if not exists ifood_eventos jsonb;
alter table public.site_pedidos add column if not exists pagamento_ifood text;
-- Se ja houver duplicado gravado, o indice abaixo falha: consolide
-- antes (a tela Integracao iFood consolida na leitura) e rode de novo.
create unique index if not exists site_pedidos_ifood_unico
  on public.site_pedidos (empresa_id, ifood_order_id)
  where ifood_order_id is not null and ifood_order_id <> '';
