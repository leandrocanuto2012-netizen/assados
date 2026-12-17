-- 36-diretores-area-grupo.sql — diretores de grupo por area
-- Amplia o CHECK de papeis de grupo_diretores p/ diretor comercial,
-- financeiro, operacoes, RH e tecnologia (decisao Leandro 17/12).
-- Sem esta migracao, o servidor grava diretor de area como
-- CONSELHEIRO com regiao 'area:<Area>' e a tela ja mostra o papel.
do $$
begin
  if to_regclass('public.grupo_diretores') is null then
    raise notice 'grupo_diretores ainda nao existe: rode a sql/25-grupos.sql primeiro.';
    return;
  end if;
  alter table public.grupo_diretores drop constraint if exists grupo_diretores_papel_chk;
  alter table public.grupo_diretores add constraint grupo_diretores_papel_chk
    check (papel in ('DIRETOR_GRUPO','DIRETOR_REGIONAL','CEO','VICE_PRESIDENTE','CFO','CONSELHEIRO',
      'DIRETOR_COMERCIAL','DIRETOR_FINANCEIRO','DIRETOR_OPERACOES','DIRETOR_RH','DIRETOR_TECNOLOGIA'));
end $$;
