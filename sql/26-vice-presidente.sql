-- LcA-ERP: papel VICE_PRESIDENTE na diretoria do grupo (sql/26)
-- Idempotente: pode rodar mais de uma vez.
-- Amplia o CHECK de papéis de grupo_diretores (criado na sql/25) para
-- aceitar VICE_PRESIDENTE — alto escalão, mesmo nível de visão do CEO
-- (consolidado do grupo todo, somente leitura) e, junto com o CEO, o
-- único papel que vê a faixa de mercado no painel da diretoria.
-- Sem esta migração, o restante do ERP e dos grupos funciona como
-- hoje; só cadastrar/editar um vice-presidente responde erro claro.

do $$
begin
  if to_regclass('public.grupo_diretores') is null then
    raise notice 'grupo_diretores ainda nao existe: rode a sql/25-grupos.sql primeiro.';
    return;
  end if;

  alter table public.grupo_diretores
    drop constraint if exists grupo_diretores_papel_chk;

  alter table public.grupo_diretores
    add constraint grupo_diretores_papel_chk
    check (papel in ('DIRETOR_GRUPO','DIRETOR_REGIONAL','CEO','VICE_PRESIDENTE','CFO','CONSELHEIRO'));
end $$;

-- Verificação: papéis aceitos e quantos vices já existem.
select
  (select count(*) from public.grupo_diretores where papel = 'VICE_PRESIDENTE') as vices_criados;
