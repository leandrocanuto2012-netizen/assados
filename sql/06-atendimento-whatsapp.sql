-- Assados Nobre ERP — Atendimento WhatsApp (pedidos, encomendas, elogios, sugestões e reclamações)
-- Migração 06. Aplicar no Supabase SQL Editor após backup. Segura para reexecução.
--
-- IMPORTANTE:
--   * Este módulo SOMENTE registra o atendimento no ERP. Não há envio de WhatsApp.
--   * O módulo de pânico/segurança é independente e não usa nenhuma destas tabelas.
--   * O acesso ocorre exclusivamente pelo backend com a chave service_role.
--   * Toda linha carrega unidade_id (filial/matriz) para preservar o isolamento.

begin;

-- =====================================================
-- 1. Vínculo instância do WhatsApp -> unidade (filial/matriz)
-- =====================================================
create table if not exists public.bot_instancias (
  id bigserial primary key,
  instancia text not null unique,
  unidade_id bigint not null,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- =====================================================
-- 2. Conversas
-- =====================================================
create table if not exists public.atendimento_conversas (
  id bigserial primary key,
  unidade_id bigint not null,
  canal text not null default 'whatsapp' check (canal in ('whatsapp','painel','site')),
  instancia text,
  contato_e164 text not null,
  contato_digitos text not null,
  cliente_id bigint,
  nome_contato text,
  status text not null default 'aberta' check (status in ('aberta','aguardando','encerrada')),
  ultima_mensagem_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- Uma conversa aberta/aguardando por contato e canal dentro da mesma unidade.
create unique index if not exists ux_atendimento_conversa_aberta
  on public.atendimento_conversas (unidade_id, canal, contato_digitos)
  where status <> 'encerrada';

create index if not exists ix_atendimento_conversas_unidade
  on public.atendimento_conversas (unidade_id, ultima_mensagem_em desc);

-- =====================================================
-- 3. Mensagens (idempotência pelo id da mensagem do provedor)
-- =====================================================
create table if not exists public.atendimento_mensagens (
  id bigserial primary key,
  conversa_id bigint not null references public.atendimento_conversas(id) on delete cascade,
  unidade_id bigint not null,
  direcao text not null default 'entrada' check (direcao in ('entrada','saida')),
  external_message_id text,
  tipo text not null default 'texto' check (tipo in ('texto','audio','imagem','video','documento','outro')),
  conteudo text not null default '',
  payload_json jsonb,
  criado_em timestamptz not null default now()
);

-- UNIQUE permite vários NULL; garante que a mesma mensagem do provedor não seja processada duas vezes.
create unique index if not exists ux_atendimento_mensagem_externa
  on public.atendimento_mensagens (external_message_id);

create index if not exists ix_atendimento_mensagens_conversa
  on public.atendimento_mensagens (conversa_id, criado_em);

create index if not exists ix_atendimento_mensagens_unidade
  on public.atendimento_mensagens (unidade_id, criado_em desc);

-- =====================================================
-- 4. Registros de atendimento (pedido/encomenda/elogio/sugestão/reclamação)
-- =====================================================
create table if not exists public.atendimento_registros (
  id bigserial primary key,
  protocolo text not null unique,
  unidade_id bigint not null,
  conversa_id bigint references public.atendimento_conversas(id) on delete set null,
  mensagem_id bigint references public.atendimento_mensagens(id) on delete set null,
  pedido_id bigint,
  categoria text not null check (categoria in ('pedido','encomenda','elogio','sugestao','reclamacao')),
  status text not null check (status in (
    'SOLICITADO','CONFIRMADO','EM_PREPARO','EM_ENTREGA','ENTREGUE','CANCELADO',
    'SOLICITADA','CONFIRMADA','EM_PRODUCAO','PRONTA','CANCELADA',
    'REGISTRADO','EM_ANALISE','ARQUIVADO',
    'REGISTRADA','APROVADA','RECUSADA','ARQUIVADA',
    'ABERTA','EM_TRATATIVA','RESOLVIDA'
  )),
  cliente_id bigint,
  cliente_nome text not null default 'Cliente',
  telefone text,
  descricao text not null,
  dados_json jsonb not null default '{}'::jsonb,
  valor_estimado numeric(14,2) check (valor_estimado is null or valor_estimado >= 0),
  data_encomenda date,
  classificacao_confianca numeric(4,3) check (classificacao_confianca is null or (classificacao_confianca >= 0 and classificacao_confianca <= 1)),
  origem text not null default 'whatsapp' check (origem in ('whatsapp','painel','site')),
  criado_por text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create index if not exists ix_atendimento_registros_filtro
  on public.atendimento_registros (unidade_id, categoria, status, criado_em desc);

create index if not exists ix_atendimento_registros_unidade_data
  on public.atendimento_registros (unidade_id, criado_em desc);

create index if not exists ix_atendimento_registros_cliente
  on public.atendimento_registros (cliente_id, criado_em desc);

create index if not exists ix_atendimento_registros_pedido
  on public.atendimento_registros (pedido_id);

-- =====================================================
-- 5. Histórico (trilha de status e tratativas)
-- =====================================================
create table if not exists public.atendimento_historico (
  id bigserial primary key,
  registro_id bigint not null references public.atendimento_registros(id) on delete cascade,
  unidade_id bigint not null,
  status_anterior text,
  status_novo text,
  observacao text,
  usuario_id text,
  criado_em timestamptz not null default now()
);

create index if not exists ix_atendimento_historico_registro
  on public.atendimento_historico (registro_id, criado_em);

create index if not exists ix_atendimento_historico_unidade
  on public.atendimento_historico (unidade_id, criado_em desc);

-- =====================================================
-- 6. Compatibilidade do fluxo de pedidos existente
--    (o cabeçalho de site_pedidos passa a carregar a unidade)
-- =====================================================
do $$
begin
  if to_regclass('public.site_pedidos') is not null then
    execute 'alter table public.site_pedidos add column if not exists unidade_id bigint';
    execute 'alter table public.site_pedidos add column if not exists canal text';
    execute 'alter table public.site_pedidos add column if not exists atendimento_id bigint';
    execute 'alter table public.site_pedidos add column if not exists criado_em timestamptz';
    execute 'alter table public.site_pedidos add column if not exists atualizado_em timestamptz';
    -- Nunca depende da antiga coluna data. Em instalações antigas, status pode não existir.
    if exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'site_pedidos'
        and column_name = 'status'
    ) then
      execute 'create index if not exists ix_site_pedidos_unidade on public.site_pedidos (unidade_id, status, criado_em desc)';
    else
      execute 'create index if not exists ix_site_pedidos_unidade on public.site_pedidos (unidade_id, criado_em desc)';
    end if;
    execute 'create index if not exists ix_site_pedidos_atendimento on public.site_pedidos (atendimento_id)';
  end if;

  -- Clientes criados a partir do WhatsApp usam os mesmos campos do cadastro do site.
  if to_regclass('public.site_clientes') is not null then
    execute 'alter table public.site_clientes add column if not exists telefone_e164 text';
    execute 'alter table public.site_clientes add column if not exists unidade_id bigint';
    execute 'alter table public.site_clientes add column if not exists ativo boolean default true';
    execute 'alter table public.site_clientes add column if not exists criado_em timestamptz';
    execute 'create index if not exists ix_site_clientes_unidade on public.site_clientes (unidade_id)';
  end if;
end $$;

-- =====================================================
-- 7. RLS: somente o backend (service_role) acessa
-- =====================================================
alter table public.bot_instancias enable row level security;
alter table public.atendimento_conversas enable row level security;
alter table public.atendimento_mensagens enable row level security;
alter table public.atendimento_registros enable row level security;
alter table public.atendimento_historico enable row level security;

drop policy if exists bot_instancias_service_only on public.bot_instancias;
create policy bot_instancias_service_only on public.bot_instancias
  for all to service_role using (true) with check (true);

drop policy if exists atendimento_conversas_service_only on public.atendimento_conversas;
create policy atendimento_conversas_service_only on public.atendimento_conversas
  for all to service_role using (true) with check (true);

drop policy if exists atendimento_mensagens_service_only on public.atendimento_mensagens;
create policy atendimento_mensagens_service_only on public.atendimento_mensagens
  for all to service_role using (true) with check (true);

drop policy if exists atendimento_registros_service_only on public.atendimento_registros;
create policy atendimento_registros_service_only on public.atendimento_registros
  for all to service_role using (true) with check (true);

drop policy if exists atendimento_historico_service_only on public.atendimento_historico;
create policy atendimento_historico_service_only on public.atendimento_historico
  for all to service_role using (true) with check (true);

grant all on public.bot_instancias,
             public.atendimento_conversas,
             public.atendimento_mensagens,
             public.atendimento_registros,
             public.atendimento_historico
  to service_role;

grant usage, select on sequence public.bot_instancias_id_seq to service_role;
grant usage, select on sequence public.atendimento_conversas_id_seq to service_role;
grant usage, select on sequence public.atendimento_mensagens_id_seq to service_role;
grant usage, select on sequence public.atendimento_registros_id_seq to service_role;
grant usage, select on sequence public.atendimento_historico_id_seq to service_role;

comment on table public.atendimento_conversas is 'Conversas de atendimento (WhatsApp/painel) por unidade. Nenhum envio de mensagem é feito pelo ERP.';
comment on table public.atendimento_mensagens is 'Mensagens recebidas/registradas; external_message_id garante idempotência do webhook.';
comment on table public.atendimento_registros is 'Pedidos, encomendas, elogios, sugestões e reclamações classificados, com filial, cliente, status e conteúdo.';
comment on table public.atendimento_historico is 'Histórico de status/tratativas de cada registro de atendimento.';
comment on table public.bot_instancias is 'Vínculo explícito entre instância do WhatsApp e unidade do ERP (nunca inferido pelo produto).';

commit;
