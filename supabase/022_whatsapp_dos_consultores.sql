-- Rode no Supabase (SQL Editor > New query > cole > Run). Precisa do 016 e do 017 já rodados.
-- WhatsApp de cada consultor: além do chip da empresa (conexão 1), cada consultor pode ligar o próprio número
-- pelo perfil. A IA é a mesma; no número do consultor ela só conversa com os leads dele.

-- várias conexões: a 1 continua sendo o chip da empresa
alter table whatsapp_conexao drop constraint if exists whatsapp_conexao_id_check;
create sequence if not exists whatsapp_conexao_id_seq as int start with 2 owned by whatsapp_conexao.id;
alter table whatsapp_conexao alter column id set default nextval('whatsapp_conexao_id_seq');
alter table whatsapp_conexao add column if not exists vendedor_id uuid unique references vendedores(id) on delete set null;
alter table whatsapp_conexao add column if not exists ativa boolean not null default true;   -- false: desligado (o conector sai do WhatsApp e apaga a sessão)
alter table whatsapp_conexao add column if not exists pedido_em timestamptz;                 -- quando o consultor pediu o QR code (vale alguns minutos)
alter table whatsapp_conexao add column if not exists criada_em timestamptz not null default now();

-- de qual número saiu ou chegou cada mensagem. O mesmo cliente pode falar com o chip e com o consultor:
-- são duas conversas (no número do consultor, a chave da conversa começa com o número da conexão).
alter table whatsapp_mensagens add column if not exists conexao_id int not null default 1 references whatsapp_conexao(id);
alter table whatsapp_conversas add column if not exists conexao_id int not null default 1 references whatsapp_conexao(id);
create index if not exists whatsapp_mensagens_conexao_fila_idx on whatsapp_mensagens (conexao_id, criada_em) where status in ('pendente', 'enviando');

notify pgrst, 'reload schema';
