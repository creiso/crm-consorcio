-- Rode no Supabase (SQL Editor > New query > cole > Run). Pode rodar de novo sem problema.
-- A sincronização das planilhas passa de 2 em 2 minutos para de 15 em 15 segundos. Com o Kanban se
-- atualizando a cada 15 s, o lead novo da planilha aparece na tela em até 30 s.
-- Custa mais processamento na Vercel (8 vezes mais chamadas que a cada 2 min): pede o plano Pro.
-- Para voltar ao que era, troque '15 seconds' por '*/2 * * * *' e rode de novo.

do $$
declare
  n int := 0;
begin
  -- banco sem agendador (empresa nova antes do 004): não há o que mudar
  if to_regclass('cron.job') is null then
    raise notice 'Sem agendador neste banco: nada mudou.';
    return;
  end if;
  execute $q$ select count(*) from (select cron.alter_job(jobid, schedule := '15 seconds') from cron.job where jobname = 'sync-planilhas') t $q$ into n;
  raise notice 'Agendamentos alterados: %', n;
end $$;

-- confira: a coluna schedule deve mostrar 15 seconds
-- select jobname, schedule, active from cron.job;
