-- LcA-ERP: empresa_id nos chamados de suporte (sql/27)
-- Idempotente: pode rodar mais de uma vez.
-- A tabela suporte_chamados ficou fora da lista da sql/22 (fundação
-- multinegócios) e não tinha empresa_id: listar, abrir e fechar
-- chamado não filtravam por empresa. Esta migração adiciona a coluna
-- no mesmo padrão da sql/22 (legado conta como empresa 1, a Assados),
-- e o código passa a escopar /api/suporte* pela empresa da sessão.
-- Sem esta migração, o restante do ERP funciona como hoje; só as
-- rotas /api/suporte (chamados) respondem 503 pedindo esta sql. As
-- chamadas de suporte remoto do painel (/api/suporte/chamadas) não
-- dependem desta migração.

do $$
begin
  if to_regclass('public.suporte_chamados') is null then
    raise notice 'suporte_chamados ainda nao existe: nada a fazer.';
    return;
  end if;

  alter table public.suporte_chamados
    add column if not exists empresa_id bigint;

  update public.suporte_chamados
    set empresa_id = 1
    where empresa_id is null;

  alter table public.suporte_chamados
    alter column empresa_id set default 1;

  create index if not exists idx_suporte_chamados_empresa
    on public.suporte_chamados (empresa_id);

  if to_regclass('public.empresas') is not null
     and not exists (
       select 1 from pg_constraint
       where conname = 'fk_suporte_chamados_empresa'
     ) then
    alter table public.suporte_chamados
      add constraint fk_suporte_chamados_empresa
      foreign key (empresa_id) references public.empresas(id);
  end if;
end $$;

-- Verificação: chamados por empresa (legado deve cair na empresa 1).
select empresa_id, count(*) as chamados
from public.suporte_chamados
group by empresa_id
order by empresa_id;
