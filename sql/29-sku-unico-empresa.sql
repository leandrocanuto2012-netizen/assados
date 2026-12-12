-- ============================================================
-- 29-sku-unico-empresa.sql — LcA-ERP: SKU único por empresa
--
-- O QUE FAZ (idempotente — pode rodar de novo sem erro):
--   Cria índice único em public.produtos (empresa_id, upper(sku))
--   para produtos não arquivados/inativos com SKU preenchido.
--   Antes o índice era (sku, unidade_id): produto sem unidade_id
--   (NULL) nunca colidia com outro NULL, então o mesmo SKU
--   duplicava — reproduzido no diagnóstico de 2026-12-12
--   (mesmo produto enviado 3x em paralelo = 3 registros).
--
-- QUANDO RODAR: depois do deploy do código de validação +
-- idempotência (2026-12-12). O servidor já recusa SKU duplicado
-- por empresa (409) mesmo sem esta migração; o índice é a
-- proteção no banco. Se já existirem SKUs duplicados na mesma
-- empresa, a criação do índice é ignorada com aviso (nada
-- quebra): limpe os duplicados e rode de novo. Faça backup
-- antes (o automático serve).
-- ============================================================

do $q$
begin
  create unique index if not exists ux_produtos_sku_empresa
    on public.produtos (empresa_id, upper(btrim(sku)))
    where sku is not null and btrim(sku) <> ''
      and coalesce(upper(status), 'ATIVO') not in ('ARQUIVADO', 'INATIVO');
exception
  when others then
    raise notice 'indice ux_produtos_sku_empresa ignorado (coluna/tabela ausente ou SKU duplicado existente): %', sqlerrm;
end
$q$;
