-- Rode no Supabase (SQL Editor > New query > cole > Run). Precisa do 018 já rodado.
-- Robô do AvaPro: extensão do Chrome no PC do escritório (pasta avapro-robo) que vigia as notificações de
-- lead da Ademicon, clica em "Qualificar" dentro do prazo e entrega o lead ao CRM.

-- uma linha só: como o robô trabalha (a extensão recebe isto a cada contato com o CRM)
create table if not exists avapro_config (
  id int primary key default 1 check (id = 1),
  clicar boolean not null default true,             -- false = só avisa a equipe, não clica em "Qualificar"
  intervalo_min int not null default 3,             -- de quanto em quanto tempo olha as notificações
  avisar text[] not null default '{}',              -- WhatsApp de quem recebe os avisos (lead novo, robô parado)
  primeiro_contato boolean not null default false,  -- a IA manda a primeira mensagem para o lead do AvaPro
  primeira_mensagem text not null default ''        -- vazia = usa a primeira mensagem da tela WhatsApp
);
insert into avapro_config (id) values (1) on conflict (id) do nothing;
alter table avapro_config enable row level security;

-- um robô por acesso do AvaPro (cada um num perfil do Chrome)
create table if not exists avapro_robos (
  id text primary key,                              -- criado pela extensão quando é instalada
  nome text not null default '',                    -- apelido dado na extensão ("Acesso 1")
  conta text,                                       -- nome que aparece logado no AvaPro
  estado text not null default 'iniciando',         -- vigiando | deslogado | verificacao | sem_resposta | iniciando
  detalhe text,
  versao text,
  visto_em timestamptz,                             -- último contato da extensão com o CRM
  olhou_em timestamptz,                             -- última vez que conseguiu ler as notificações
  avisado_em timestamptz,                           -- aviso de "parado" já enviado (limpa quando volta)
  vendedor_id uuid references vendedores(id) on delete set null,  -- consultor que recebe os leads deste acesso
  criado_em timestamptz not null default now()
);
alter table avapro_robos enable row level security;

-- cada lead que apareceu nas notificações
create table if not exists avapro_leads (
  id uuid primary key default gen_random_uuid(),
  robo_id text not null references avapro_robos(id) on delete cascade,
  chave text not null,                              -- nome + horário da notificação (não repete o mesmo lead)
  nome text not null,
  produto text,
  recebido_em timestamptz not null,
  estado text not null default 'recebido',          -- recebido | qualificado | clicado | aguardando | sem_botao | falhou
  detalhe text,
  telefone text,
  email text,
  valor text,
  lead_id uuid references leads(id) on delete set null,  -- o lead no Kanban, depois de entregue
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (robo_id, chave)
);
create index if not exists avapro_leads_recentes_idx on avapro_leads (criado_em desc);
alter table avapro_leads enable row level security;

-- como a tela estava (sem nome, números nem e-mail): serve para ajustar o robô quando o site muda
create table if not exists avapro_capturas (
  id text primary key,                              -- criado pela extensão (reenvio não duplica)
  robo_id text not null references avapro_robos(id) on delete cascade,
  momento text not null,                            -- notificacao | depois_do_clique | card
  resumo text,
  html text not null,
  criado_em timestamptz not null default now()
);
create index if not exists avapro_capturas_recentes_idx on avapro_capturas (criado_em desc);
alter table avapro_capturas enable row level security;

notify pgrst, 'reload schema';
