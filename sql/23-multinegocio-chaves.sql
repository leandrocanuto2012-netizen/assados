-- ============================================================
-- 23-multinegocio-chaves.sql
-- LcA-ERP multinegócio: chaves compostas por empresa.
--
-- QUANDO RODAR: logo DEPOIS do deploy do código que acompanha esta
-- migração (correções do teste de mesa de 11/12/2026). O código tolera a
-- janela entre o deploy e esta migração: sem as constraints compostas, ele
-- grava com a chave legada e avisa no log ("rode sql/23..."). Depois que
-- esta migração roda, vale a chave composta e uma empresa não sobrescreve
-- mais a configuração/bloqueio/preferência/presença da outra.
--
-- O QUE FAZ (idempotente — pode rodar mais de uma vez; não apaga dados de
-- negócio; a única remoção é de linhas DUPLICADAS da mesma chave+empresa,
-- mantendo a mais recente, para a chave composta poder ser criada):
--   1. configuracoes_sistema: PK (chave) -> PK (chave, empresa_id)
--   2. login_security:        PK (matricula) -> PK (matricula, empresa_id)
--   3. usuario_painel_prefs:  PK (matricula) -> PK (matricula, empresa_id)
--   4. meeting_presenca:      PK (matricula) -> PK (matricula, empresa_id)
--   5. funcionarios:         UNIQUE (matricula) -> UNIQUE (matricula, empresa_id)
--      (a mesma matrícula pode existir em empresas diferentes; o login
--      desambigua pela senha)
--   6. controle_sistema:      empresa_id (se faltar) + backfill 1 +
--      UNIQUE (empresa_id) — uma linha de controle por empresa; a linha
--      atual vira a da empresa 1 (Casa de Assados), sem mudar comportamento
--   7. gestao_documentos:     empresa_id (se a tabela existir) + backfill
--      pela empresa da unidade (sem unidade conhecida, empresa 1) + índice
--   Em todas: empresa_id NOT NULL com DEFAULT 1 (o default fica como rede
--   de segurança para gravação legada; o código sempre carimba a empresa
--   da sessão) e FK para public.empresas(id).
--
-- PRÉ-REQUISITO: sql/22-multinegocio-fundacao.sql (cria public.empresas e a
-- coluna empresa_id nas tabelas operacionais). Se empresas não existir,
-- esta migração cria o mínimo (empresa 1) para não falhar.
-- Faça backup antes (o backup automático do sistema serve).
-- ============================================================

-- 0) Garante a tabela de empresas (mínimo, igual à sql/22) -------------------
create table if not exists public.empresas (
  id bigint primary key,
  nome text not null,
  plano text not null default 'full',
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
insert into public.empresas (id, nome, plano)
values (1, 'Casa de Assados', 'full')
on conflict (id) do nothing;

-- 1-4) Tabelas chave/valor e por matrícula: PK simples -> PK composta --------
do $$
declare
  alvo record;
  pk_nome text;
  pk_def text;
begin
  for alvo in
    select * from (values
      ('configuracoes_sistema', 'chave',     'atualizado_em'),
      ('login_security',        'matricula', 'atualizado_em'),
      ('usuario_painel_prefs',  'matricula', 'atualizado_em'),
      ('meeting_presenca',      'matricula', 'ultimo_sinal')
    ) as t(tabela, chave, ordem)
  loop
    if to_regclass('public.' || alvo.tabela) is null then
      raise notice 'Tabela % nao existe; pulando.', alvo.tabela;
      continue;
    end if;

    execute format('alter table public.%I add column if not exists empresa_id bigint', alvo.tabela);
    execute format('update public.%I set empresa_id = 1 where empresa_id is null', alvo.tabela);

    -- Remove duplicidades da mesma (chave, empresa_id), mantendo a mais
    -- recente, para a PK composta poder ser criada sem erro.
    execute format($q$
      delete from public.%I a
      using public.%I b
      where a.%I = b.%I
        and a.empresa_id = b.empresa_id
        and (coalesce(a.%I, 'epoch'::timestamptz), a.ctid) < (coalesce(b.%I, 'epoch'::timestamptz), b.ctid)
    $q$, alvo.tabela, alvo.tabela, alvo.chave, alvo.chave, alvo.ordem, alvo.ordem);

    execute format('alter table public.%I alter column empresa_id set default 1', alvo.tabela);
    execute format('alter table public.%I alter column empresa_id set not null', alvo.tabela);

    select conname, pg_get_constraintdef(oid) into pk_nome, pk_def
    from pg_constraint
    where conrelid = ('public.' || alvo.tabela)::regclass and contype = 'p';

    if pk_nome is not null and pk_def ilike '%(' || alvo.chave || ', empresa_id)%' then
      raise notice 'Tabela %: PK composta ja existe (%).', alvo.tabela, pk_def;
    else
      if pk_nome is not null then
        execute format('alter table public.%I drop constraint %I', alvo.tabela, pk_nome);
      end if;
      execute format('alter table public.%I add primary key (%I, empresa_id)', alvo.tabela, alvo.chave);
      raise notice 'Tabela %: PK trocada para (%, empresa_id).', alvo.tabela, alvo.chave;
    end if;

    if not exists (
      select 1 from pg_constraint
      where conrelid = ('public.' || alvo.tabela)::regclass
        and conname = alvo.tabela || '_empresa_fk'
    ) then
      execute format(
        'alter table public.%I add constraint %I foreign key (empresa_id) references public.empresas(id)',
        alvo.tabela, alvo.tabela || '_empresa_fk');
    end if;

    execute format('create index if not exists %I on public.%I (empresa_id)',
      alvo.tabela || '_empresa_idx', alvo.tabela);
  end loop;
end $$;

-- 5) funcionarios: matrícula única por empresa --------------------------------
do $$
declare
  c record;
begin
  if to_regclass('public.funcionarios') is null then
    raise notice 'Tabela funcionarios nao existe; pulando.';
    return;
  end if;

  execute 'alter table public.funcionarios add column if not exists empresa_id bigint';
  execute 'update public.funcionarios set empresa_id = 1 where empresa_id is null';
  execute 'alter table public.funcionarios alter column empresa_id set default 1';

  -- Remove a UNIQUE global só de matricula (se existir), sem tocar em
  -- outras constraints. A composta entra logo abaixo.
  for c in
    select conname from pg_constraint
    where conrelid = 'public.funcionarios'::regclass
      and contype = 'u'
      and pg_get_constraintdef(oid) ilike 'UNIQUE (matricula)'
  loop
    execute format('alter table public.funcionarios drop constraint %I', c.conname);
    raise notice 'funcionarios: UNIQUE global de matricula removida (%).', c.conname;
  end loop;
  -- Índice único solto só de matricula (sem constraint), se houver.
  for c in
    select indexname from pg_indexes
    where schemaname = 'public' and tablename = 'funcionarios'
      and indexdef ilike '%unique index% (matricula)%'
      and indexname not in (
        select conname from pg_constraint where conrelid = 'public.funcionarios'::regclass)
  loop
    execute format('drop index if exists public.%I', c.indexname);
    raise notice 'funcionarios: indice unico global de matricula removido (%).', c.indexname;
  end loop;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.funcionarios'::regclass
      and conname = 'funcionarios_matricula_empresa_unq'
  ) then
    execute 'alter table public.funcionarios '
         || 'add constraint funcionarios_matricula_empresa_unq unique (matricula, empresa_id)';
    raise notice 'funcionarios: UNIQUE (matricula, empresa_id) criada.';
  end if;
end $$;

-- 6) controle_sistema: uma linha por empresa ----------------------------------
do $$
begin
  if to_regclass('public.controle_sistema') is null then
    raise notice 'Tabela controle_sistema nao existe; pulando.';
    return;
  end if;

  execute 'alter table public.controle_sistema add column if not exists empresa_id bigint';
  execute 'update public.controle_sistema set empresa_id = 1 where empresa_id is null';

  -- Se houver mais de uma linha para a mesma empresa (não deveria), mantém
  -- a de maior id (a mais recente) para a UNIQUE poder ser criada.
  execute $q$
    delete from public.controle_sistema a
    using public.controle_sistema b
    where a.empresa_id = b.empresa_id and a.id < b.id
  $q$;

  execute 'alter table public.controle_sistema alter column empresa_id set default 1';
  execute 'alter table public.controle_sistema alter column empresa_id set not null';

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.controle_sistema'::regclass
      and conname = 'controle_sistema_empresa_unq'
  ) then
    execute 'alter table public.controle_sistema '
         || 'add constraint controle_sistema_empresa_unq unique (empresa_id)';
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.controle_sistema'::regclass
      and conname = 'controle_sistema_empresa_fk'
  ) then
    execute 'alter table public.controle_sistema '
         || 'add constraint controle_sistema_empresa_fk '
         || 'foreign key (empresa_id) references public.empresas(id)';
  end if;

  -- Garante a linha da empresa 1 (comportamento atual da Assados).
  execute $q$
    insert into public.controle_sistema
      (id, empresa_id, matriz_aberta, status_geral, permite_pdv_emergencial, mensagem_aviso)
    select coalesce((select max(id) from public.controle_sistema), 0) + 1,
           1, true, 'aberta', true, 'Sistema operando normalmente'
    where not exists (select 1 from public.controle_sistema where empresa_id = 1)
  $q$;
end $$;

-- 7) gestao_documentos: empresa do documento ----------------------------------
-- A tabela pode não existir em instalação nova (ela não está nas migrações
-- anteriores); nesse caso nada é criado aqui — quando ela existir, rodar
-- esta migração de novo completa a coluna.
do $$
begin
  if to_regclass('public.gestao_documentos') is null then
    raise notice 'Tabela gestao_documentos nao existe; pulando (rode a sql/23 de novo quando ela existir).';
    return;
  end if;

  execute 'alter table public.gestao_documentos add column if not exists empresa_id bigint';

  -- Backfill pela empresa dona da unidade do documento.
  if to_regclass('public.unidades') is not null then
    execute $q$
      update public.gestao_documentos d
      set empresa_id = coalesce(u.empresa_id, 1)
      from public.unidades u
      where u.id = d.unidade_id and d.empresa_id is null
    $q$;
  end if;
  execute 'update public.gestao_documentos set empresa_id = 1 where empresa_id is null';
  execute 'alter table public.gestao_documentos alter column empresa_id set default 1';
  execute 'alter table public.gestao_documentos alter column empresa_id set not null';

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.gestao_documentos'::regclass
      and conname = 'gestao_documentos_empresa_fk'
  ) then
    execute 'alter table public.gestao_documentos '
         || 'add constraint gestao_documentos_empresa_fk '
         || 'foreign key (empresa_id) references public.empresas(id)';
  end if;

  execute 'create index if not exists gestao_documentos_empresa_idx '
       || 'on public.gestao_documentos (empresa_id)';
end $$;

-- Conferências (avisos no log; duplicidade = problema a investigar) ----------
do $$
declare
  qtd bigint;
begin
  if to_regclass('public.configuracoes_sistema') is not null then
    select count(*) into qtd from (
      select chave, empresa_id from public.configuracoes_sistema
      group by chave, empresa_id having count(*) > 1
    ) d;
    raise notice 'configuracoes_sistema: % chave(s) duplicada(s) por empresa (esperado 0).', qtd;
  end if;
  if to_regclass('public.controle_sistema') is not null then
    select count(*) into qtd from (
      select empresa_id from public.controle_sistema
      group by empresa_id having count(*) > 1
    ) d;
    raise notice 'controle_sistema: % empresa(s) com mais de uma linha (esperado 0).', qtd;
  end if;
  raise notice 'sql/23 concluida: chaves compostas por empresa ativas.';
end $$;
