-- sql/31 — reforço da fila de persistência (2026-12-12)
-- Achado ao vivo: fila travada com fidelidade (duplicate key
-- ux_fidelidade_cliente), site_pedidos e gestao_lancamentos_contabeis
-- (id numérico inválido para uuid). O código já corrige sem esta
-- migração (converte id inválido para UUID e adota o id real da
-- fidelidade); esta SQL só reforça o banco. Idempotente e tolerante:
-- cada bloco ignora o que não se aplica ao banco vivo.

-- 1) Fidelidade: funde duplicadas por cliente_id mantendo a linha de
--    maiores pontos (não perde ponto) e garante o índice único.
do $$
begin
  if to_regclass('public.fidelidade') is not null then
    delete from public.fidelidade f
    using public.fidelidade g
    where f.cliente_id = g.cliente_id
      and (coalesce(g.pontos_total,0), g.id) > (coalesce(f.pontos_total,0), f.id);
    execute 'create unique index if not exists ux_fidelidade_cliente on public.fidelidade (cliente_id)';
  end if;
exception when others then
  raise notice 'sql/31 fidelidade ignorado: %', sqlerrm;
end $$;

-- 2) Tabelas de id UUID: garante default gen_random_uuid() para insert
--    sem id nunca nascer inválido.
do $$
declare t text;
begin
  foreach t in array array['site_pedidos','gestao_lancamentos_contabeis'] loop
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = t
        and column_name = 'id' and data_type = 'uuid'
    ) then
      execute format('alter table public.%I alter column id set default gen_random_uuid()', t);
    end if;
  end loop;
exception when others then
  raise notice 'sql/31 uuid default ignorado: %', sqlerrm;
end $$;
