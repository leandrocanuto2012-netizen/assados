-- sql/20-painel-usuario-atalhos.sql — atalhos escolhidos pelo usuário no
-- próprio painel ("Montar meu painel", 2026-12-09)
-- Rode no SQL Editor do Supabase, DEPOIS da sql/18. SQL simples, sem DO/FOREACH.
-- Sem esta migração: o painel do usuário continua mostrando todos os
-- atalhos permitidos (a escolha do usuário não persiste — o servidor
-- ignora o campo novo e o front volta a mostrar tudo que é permitido).

-- 1. usuario_painel_prefs.atalhos_visiveis: lista de atalhos que o usuário
--    escolheu para o painel dele (só entre as telas que o perfil dele
--    permite — o front nunca oferece tela só-de-ADM). NULL = sem escolha
--    salva (mostra tudo que é permitido, como antes). O upsert do servidor
--    (saveDB) grava a tabela inteira, então a coluna precisa existir antes
--    de o usuário salvar o painel pela primeira vez.
alter table public.usuario_painel_prefs
  add column if not exists atalhos_visiveis jsonb;
