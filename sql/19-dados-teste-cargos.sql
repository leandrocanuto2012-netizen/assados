-- ============================================================
-- 19-dados-teste-cargos.sql — Dados de teste: 1 pessoa por cargo
-- Assados Nobre ERP — RASCUNHO, ainda não enviado ao GitHub.
--
-- Pedido do LEANDRO1 em 2026-12-09: cadastrar 1 pessoa de teste em
-- cada cargo e 1 item de teste, na matriz e na filial.
-- Rodar no Supabase (SQL Editor) DEPOIS das migrações 01 a 18.
--
-- Idempotente: apaga os registros de teste pelos IDs/matrículas
-- fixos e reinsere. Pode rodar de novo sem duplicar.
-- Senha de todos os usuários de teste: 123 (mesmo padrão do
-- seed sql/04-seed-dados-teste.sql).
--
-- Unidades usadas: 1 (Matriz - Sede) e 2 (a filial que já existe
-- no Supabase). Não cria filial nova: a "filial teste" pedida
-- antes não existe no código, então o teste usa a filial real.
-- Cargos, perfis, níveis e salários-base: iguais à tabela
-- public.cargos (sql/02-cargos.sql).
-- IDs numéricos 9001-9016: no Supabase real o id de funcionarios é bigint (o sql/01 diz text, mas o banco usa bigint).
-- Estoque: ids 90001/90002 explícitos — no Supabase real o id de estoque não tem valor automático (o sql/01 diz identity, mas o banco não gera).
-- ============================================================

BEGIN;

-- ===== FUNCIONÁRIOS DE TESTE: 8 cargos x matriz + filial =====
-- Matrículas fixas TST-*: não colidem com ADM nem com
-- SV-2026-0001..0003 do seed (sql/04).
delete from public.funcionarios where matricula like 'TST-%';

insert into public.funcionarios
  (id, matricula, nome, cargo, unidade_id, unidade_tipo, role, nivel_permissao, senha_hash, status, salario_base, jornada_diaria, data_admissao)
values
  -- Matriz (unidade_id 1)
  ('9001', 'TST-ADM-M', 'Teste Administrador — Matriz', 'Administrador', 1, 'matriz', 'admin', 6, '123', 'ATIVO', 6000.00, 8, '2026-12-09'),
  ('9002', 'TST-GER-M', 'Teste Gerente — Matriz', 'Gerente', 1, 'matriz', 'gerente', 5, '123', 'ATIVO', 4500.00, 8, '2026-12-09'),
  ('9003', 'TST-FIN-M', 'Teste Financeiro — Matriz', 'Financeiro', 1, 'matriz', 'financeiro', 4, '123', 'ATIVO', 3500.00, 8, '2026-12-09'),
  ('9004', 'TST-RH-M', 'Teste RH — Matriz', 'RH', 1, 'matriz', 'rh', 4, '123', 'ATIVO', 3500.00, 8, '2026-12-09'),
  ('9005', 'TST-CX-M', 'Teste Caixa — Matriz', 'Caixa', 1, 'matriz', 'caixa', 3, '123', 'ATIVO', 2000.00, 8, '2026-12-09'),
  ('9006', 'TST-ATD-M', 'Teste Atendente — Matriz', 'Atendente', 1, 'matriz', 'atendente', 3, '123', 'ATIVO', 1800.00, 8, '2026-12-09'),
  ('9007', 'TST-VEN-M', 'Teste Vendedor — Matriz', 'Vendedor', 1, 'matriz', 'vendedor', 3, '123', 'ATIVO', 2000.00, 8, '2026-12-09'),
  ('9008', 'TST-PRO-M', 'Teste Produtor — Matriz', 'Produtor', 1, 'matriz', 'producao', 2, '123', 'ATIVO', 2200.00, 8, '2026-12-09'),
  -- Filial (unidade_id 2)
  ('9009', 'TST-ADM-F', 'Teste Administrador — Filial', 'Administrador', 2, 'filial', 'admin', 6, '123', 'ATIVO', 6000.00, 8, '2026-12-09'),
  ('9010', 'TST-GER-F', 'Teste Gerente — Filial', 'Gerente', 2, 'filial', 'gerente', 5, '123', 'ATIVO', 4500.00, 8, '2026-12-09'),
  ('9011', 'TST-FIN-F', 'Teste Financeiro — Filial', 'Financeiro', 2, 'filial', 'financeiro', 4, '123', 'ATIVO', 3500.00, 8, '2026-12-09'),
  ('9012', 'TST-RH-F', 'Teste RH — Filial', 'RH', 2, 'filial', 'rh', 4, '123', 'ATIVO', 3500.00, 8, '2026-12-09'),
  ('9013', 'TST-CX-F', 'Teste Caixa — Filial', 'Caixa', 2, 'filial', 'caixa', 3, '123', 'ATIVO', 2000.00, 8, '2026-12-09'),
  ('9014', 'TST-ATD-F', 'Teste Atendente — Filial', 'Atendente', 2, 'filial', 'atendente', 3, '123', 'ATIVO', 1800.00, 8, '2026-12-09'),
  ('9015', 'TST-VEN-F', 'Teste Vendedor — Filial', 'Vendedor', 2, 'filial', 'vendedor', 3, '123', 'ATIVO', 2000.00, 8, '2026-12-09'),
  ('9016', 'TST-PRO-F', 'Teste Produtor — Filial', 'Produtor', 2, 'filial', 'producao', 2, '123', 'ATIVO', 2200.00, 8, '2026-12-09');

-- ===== ITEM DE TESTE: 1 produto com estoque nas 2 unidades =====
-- id 100 não colide com o seed (produtos 1 a 10 do sql/04).
-- SKU único por (sku, unidade_id); o produto nasce na matriz e o
-- estoque da filial é uma linha própria em public.estoque, para a
-- filial só vender o que tem no próprio estoque.
delete from public.estoque where produto_id = 100;
delete from public.produtos where id = 100;
insert into public.produtos
  (id, sku, nome, categoria, preco_venda, custo, estoque_minimo, producao_propria, status, unidade_id)
values
  (100, 'TST-ITEM', 'Item Teste', 'Assados', 10.00, 5.00, 0, false, 'ATIVO', 1);

insert into public.estoque
  (id, unidade_id, produto_id, produto_nome, sku, qty, valor_unitario)
values
  (90001, 1, 100, 'Item Teste', 'TST-ITEM', 100, 5.00),
  (90002, 2, 100, 'Item Teste', 'TST-ITEM', 50, 5.00);

COMMIT;

-- Conferência rápida
select 'funcionarios teste matriz' as item, count(*) from public.funcionarios where matricula like 'TST-%' and unidade_id = 1
union all select 'funcionarios teste filial', count(*) from public.funcionarios where matricula like 'TST-%' and unidade_id = 2
union all select 'estoque item teste (linhas)', count(*) from public.estoque where produto_id = 100;
