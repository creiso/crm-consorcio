-- Rode DEPOIS do 021 (SQL Editor > New query > cole > Run). Pode rodar de novo sem problema.
-- Follow-up do lead: cada ligação, mensagem ou observação que o consultor registra fica no histórico,
-- e o card do Kanban mostra quantas foram e quando foi o último contato.
-- Também guarda o valor da proposta e o tipo de interesse (os mesmos tipos das cotas).

alter table leads add column if not exists valor_proposta numeric(14,2);
alter table leads add column if not exists tipo_interesse text;
alter table leads drop constraint if exists leads_valor_proposta_check;
alter table leads add constraint leads_valor_proposta_check check (valor_proposta > 0);
alter table leads drop constraint if exists leads_tipo_interesse_check;
alter table leads add constraint leads_tipo_interesse_check check (tipo_interesse in ('imovel', 'automovel', 'servicos'));

-- contadores do card (o gatilho lá embaixo mantém em dia)
alter table leads add column if not exists qtd_ligacoes int not null default 0;
alter table leads add column if not exists qtd_mensagens int not null default 0;
alter table leads add column if not exists qtd_observacoes int not null default 0;
alter table leads add column if not exists ultimo_contato_em timestamptz;  -- última ligação ou mensagem

create table if not exists lead_followups (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  tipo text not null check (tipo in ('ligacao', 'mensagem', 'observacao')),
  texto text check (char_length(texto) <= 2000),
  autor_id uuid references vendedores(id) on delete set null,  -- quem registrou
  criado_em timestamptz not null default now()
);
create index if not exists lead_followups_lead_idx on lead_followups (lead_id, criado_em desc);
alter table lead_followups enable row level security;  -- só o servidor do CRM (service role) lê e grava

-- recontar a cada registro novo ou apagado: o número do card nunca fica diferente do histórico
create or replace function contar_followups() returns trigger language plpgsql as $$
declare
  alvo uuid;
begin
  if tg_op = 'DELETE' then alvo := old.lead_id; else alvo := new.lead_id; end if;
  update leads set
    qtd_ligacoes = (select count(*) from lead_followups f where f.lead_id = alvo and f.tipo = 'ligacao'),
    qtd_mensagens = (select count(*) from lead_followups f where f.lead_id = alvo and f.tipo = 'mensagem'),
    qtd_observacoes = (select count(*) from lead_followups f where f.lead_id = alvo and f.tipo = 'observacao'),
    ultimo_contato_em = (select max(f.criado_em) from lead_followups f where f.lead_id = alvo and f.tipo in ('ligacao', 'mensagem'))
  where id = alvo;
  return null;
end $$;

drop trigger if exists lead_followups_contar on lead_followups;
create trigger lead_followups_contar after insert or delete on lead_followups
  for each row execute function contar_followups();

notify pgrst, 'reload schema';
