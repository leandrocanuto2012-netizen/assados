-- sql/32 — colunas que o código historicamente gravava e o schema não
-- tinha (reproduzido ao vivo em 2026-12-12: venda do PDV envenenava a
-- fila de persistência com "Could not find the 'cliente' column of
-- 'vendas'"). O código já foi alinhado ao schema (cliente_nome,
-- operador_matricula, atualizado_em, motivo) e a persistência remove
-- coluna desconhecida em vez de travar — esta migração é OPCIONAL e só
-- cria as colunas extras para uso futuro/relatórios.
alter table public.vendas
  add column if not exists meio_pagamento text,
  add column if not exists responsavel text,
  add column if not exists pedido_id bigint,
  add column if not exists desconto numeric(14,2) default 0,
  add column if not exists taxa_entrega numeric(14,2) default 0;

alter table public.estoque
  add column if not exists ultimo_ajuste timestamptz;

alter table public.mov_estoque
  add column if not exists origem text,
  add column if not exists saldo_apos numeric(14,3);
