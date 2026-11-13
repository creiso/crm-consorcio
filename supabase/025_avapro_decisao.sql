-- Rode no Supabase (SQL Editor > New query > cole > Run). Precisa do 020 já rodado.
-- O botão "Qualificar" não aparece na notificação do AvaPro: quem decide é uma pessoa. O lead novo aparece no
-- Kanban do CRM (com som e notificação do Windows) e o consultor marca se ficou qualificado ou foi perdido.

alter table avapro_leads
  add column if not exists decisao text check (decisao in ('qualificado', 'perdido')),
  add column if not exists decidido_em timestamptz,
  add column if not exists decidido_por uuid references vendedores(id) on delete set null;

-- o Kanban procura a cada poucos segundos os que ainda esperam decisão
create index if not exists avapro_leads_sem_decisao_idx on avapro_leads (recebido_em desc) where decisao is null;
create index if not exists avapro_leads_recebidos_idx on avapro_leads (recebido_em);

notify pgrst, 'reload schema';
