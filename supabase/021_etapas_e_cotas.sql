-- Rode no Supabase (SQL Editor > New query > cole > Run). Precisa do 008, do 009 e do 019 já rodados.
-- Etapas novas do Kanban: Novo | Atendimento | Reunião agendada | Proposta lançada | Fechamento |
-- Pagamento efetuado | Descartado. Quente e Frio viram Atendimento; Venda vira Pagamento efetuado
-- (quem já tem pagamento concluído) ou Fechamento. Guarda também a data do fechamento e os dados de cada cota.

-- 1) a etapa vira texto com uma lista fixa (o tipo enum não deixa tirar etapas)
alter table leads alter column status drop default;
alter table leads alter column status type text using status::text;
alter table leads alter column status set default 'lead';

-- 2) datas do fechamento e do pagamento: o tempo de fechamento vai da chegada do lead até fechar
alter table leads add column if not exists fechado_em timestamptz;
alter table leads add column if not exists pago_em timestamptz;

-- 3) leads das etapas que saíram. Sem mandar evento para a Meta: não é uma mudança de etapa de verdade.
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'leads_eventos_meta') then
    execute 'alter table leads disable trigger leads_eventos_meta';
  end if;
end $$;

update leads set status = 'atendimento' where status in ('quente', 'frio');
update leads l set
  status = case when exists (select 1 from vendas v where v.lead_id = l.id and v.pagamento = 'concluido') then 'pago' else 'fechamento' end,
  fechado_em = coalesce(l.fechado_em, (select min(v.created_at) from vendas v where v.lead_id = l.id), l.updated_at),
  pago_em = (select min(v.created_at) from vendas v where v.lead_id = l.id and v.pagamento = 'concluido')
where l.status = 'venda';

do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'leads_eventos_meta') then
    execute 'alter table leads enable trigger leads_eventos_meta';
  end if;
end $$;

alter table leads drop constraint if exists leads_status_check;
alter table leads add constraint leads_status_check
  check (status in ('lead', 'atendimento', 'reuniao', 'proposta', 'fechamento', 'pago', 'descarte'));

-- 4) tempos marcados pelo banco, valem para tudo (arrastar no Kanban, roleta, registrar pagamento)
create or replace function marcar_tempos_lead() returns trigger language plpgsql as $$
begin
  -- ganhou dono (ou trocou de dono antes de ser atendido): o relógio do 1º atendimento começa agora
  if new.vendedor_id is not null and new.atendido_em is null
     and (tg_op = 'INSERT' or new.vendedor_id is distinct from old.vendedor_id) then
    new.atribuido_em := now();
  end if;
  -- saiu de Novo pela primeira vez (descarte não conta como atendimento): o relógio para
  if new.atendido_em is null and new.status in ('atendimento', 'reuniao', 'proposta', 'fechamento', 'pago')
     and (tg_op = 'INSERT' or old.status = 'lead') then
    new.atendido_em := now();
    new.atendido_por := new.vendedor_id;
  end if;
  -- fechou: a primeira vez em Fechamento (ou direto em Pagamento). Voltou para antes: não está mais fechado.
  if new.status in ('fechamento', 'pago') then
    new.fechado_em := coalesce(new.fechado_em, now());
  elsif new.status <> 'descarte' then
    new.fechado_em := null;
  end if;
  if new.status = 'pago' then
    new.pago_em := coalesce(new.pago_em, now());
  elsif new.status <> 'descarte' then
    new.pago_em := null;
  end if;
  return new;
end $$;

-- 5) cada cota que o cliente fechou (um cliente pode fechar várias)
alter table vendas add column if not exists contrato text;                 -- número do contrato
alter table vendas add column if not exists data_fechamento date;
alter table vendas add column if not exists data_primeira_parcela date;     -- quando a primeira parcela foi paga
alter table vendas add column if not exists com_seguro boolean;
alter table vendas add column if not exists plano text;                     -- black_18x | normal_13x
alter table vendas drop constraint if exists vendas_plano_check;
alter table vendas add constraint vendas_plano_check check (plano in ('black_18x', 'normal_13x'));

create index if not exists leads_fechado_em_idx on leads (fechado_em) where fechado_em is not null;
create index if not exists leads_descartado_em_idx on leads (descartado_em) where descartado_em is not null;
create index if not exists vendas_lead_idx on vendas (lead_id);

notify pgrst, 'reload schema';
