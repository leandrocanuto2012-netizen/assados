-- 38 — Ponto -> folha proporcional + hora extra por cargo (Leandro 21/12/2026)
-- Idempotente. Sem rodar, o sistema funciona igual (a persistencia
-- ignora coluna fora do schema); rodando, o detalhe do holerite e o
-- valor da hora do cargo sobrevivem a restart.
alter table public.cargos add column if not exists valor_hora_extra numeric(14,2) default 0;
alter table public.cargos add column if not exists percentual_adicional_extra numeric(8,2) default 50;
alter table public.cargos add column if not exists percentual_feriado numeric(8,2) default 100;

alter table public.folha_pagamento add column if not exists cargo_folha text;
alter table public.folha_pagamento add column if not exists valor_hora_convencional numeric(14,2) default 0;
alter table public.folha_pagamento add column if not exists valor_hora_extra numeric(14,2) default 0;
alter table public.folha_pagamento add column if not exists valor_hora_feriado numeric(14,2) default 0;
alter table public.folha_pagamento add column if not exists percentual_adicional_extra numeric(8,2) default 50;
alter table public.folha_pagamento add column if not exists percentual_feriado numeric(8,2) default 100;
alter table public.folha_pagamento add column if not exists ponto_horas_extras numeric(10,2) default 0;
alter table public.folha_pagamento add column if not exists ponto_extras_valor numeric(14,2) default 0;
alter table public.folha_pagamento add column if not exists ponto_desconto_horas numeric(10,2) default 0;
alter table public.folha_pagamento add column if not exists ponto_desconto_valor numeric(14,2) default 0;
alter table public.folha_pagamento add column if not exists ponto_horas_feriado numeric(10,2) default 0;
alter table public.folha_pagamento add column if not exists ponto_dias_feriado integer default 0;
alter table public.folha_pagamento add column if not exists ponto_feriado_valor numeric(14,2) default 0;
alter table public.folha_pagamento add column if not exists ponto_abonos_horas numeric(10,2) default 0;
alter table public.folha_pagamento add column if not exists ponto_incompletos integer default 0;
alter table public.folha_pagamento add column if not exists extras_manuais_qtd numeric(10,2) default 0;
alter table public.folha_pagamento add column if not exists extras_manuais_valor numeric(14,2) default 0;
alter table public.folha_pagamento add column if not exists faltas_dias numeric(10,2) default 0;
alter table public.folha_pagamento add column if not exists falta_desc numeric(14,2) default 0;
alter table public.folha_pagamento add column if not exists horas_extras_qtd numeric(10,2) default 0;
alter table public.folha_pagamento add column if not exists extra_valor numeric(14,2) default 0;
alter table public.ponto add column if not exists horas_extras_excedentes numeric(10,2) default 0;
alter table public.ponto add column if not exists alerta_extra_excedente boolean default false;
alter table public.folha_pagamento add column if not exists ponto_excedente_horas numeric(10,2) default 0;
alter table public.folha_pagamento add column if not exists ponto_dias_excedente integer default 0;
