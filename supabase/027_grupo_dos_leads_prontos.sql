-- Rode DEPOIS do 024 (SQL Editor > New query > cole > Run). Pode rodar de novo sem problema.
-- Grupo do WhatsApp que recebe os dados do lead quando a IA decide que ele está pronto para um consultor.
-- O chip do CRM precisa participar do grupo. A lista de grupos vem do conector.

-- grupo escolhido na tela WhatsApp > IA (vazio = não avisa em grupo)
alter table whatsapp_ia add column if not exists grupo_aviso text;
alter table whatsapp_ia add column if not exists grupo_aviso_nome text;

-- grupos de que o número participa, como o conector viu por último: [{"id": "...@g.us", "nome": "..."}]
alter table whatsapp_conexao add column if not exists grupos jsonb;
alter table whatsapp_conexao add column if not exists grupos_em timestamptz;

notify pgrst, 'reload schema';
