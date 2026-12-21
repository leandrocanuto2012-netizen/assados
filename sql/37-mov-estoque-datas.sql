-- sql/37 — data da movimentação separada da data da compra/NF no
-- estoque (Leandro 21/12/2026). O código já grava data_movimentacao
-- em created_at e descarta campo extra sem travar a fila; esta
-- migração cria as colunas para guardar as três informações à parte.
alter table public.mov_estoque
  add column if not exists data_movimentacao date,
  add column if not exists data_compra date,
  add column if not exists nf_entrada text;
