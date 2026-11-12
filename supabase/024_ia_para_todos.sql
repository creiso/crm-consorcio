-- Rode DEPOIS do 022 (SQL Editor > New query > cole > Run). Pode rodar de novo sem problema.
-- Cada consultor escolhe, em Meu perfil, com quem a IA fala no WhatsApp dele:
--   'leads' (padrão, como já era): só com os leads dele no CRM; as outras conversas do celular não entram no CRM.
--   'todos': também com quem chamar e ainda não for lead (a pessoa vira lead dele no Kanban).
--            Quem o consultor chamou pelo celular continua com ele: a IA não entra nessa conversa.

alter table whatsapp_conexao add column if not exists ia_para text not null default 'leads';
alter table whatsapp_conexao drop constraint if exists whatsapp_conexao_ia_para_check;
alter table whatsapp_conexao add constraint whatsapp_conexao_ia_para_check check (ia_para in ('leads', 'todos'));

notify pgrst, 'reload schema';
