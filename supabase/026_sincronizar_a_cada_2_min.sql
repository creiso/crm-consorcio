-- Rode no Supabase (SQL Editor > New query > cole > Run). Pode rodar de novo sem problema.
-- A sincronização das planilhas passa de 1 em 1 minuto para de 2 em 2: metade das chamadas ao CRM,
-- para caber no processamento incluído na Vercel. Lead novo aparece em até 2 minutos.
-- Para voltar ao que era, troque '*/2 * * * *' por '* * * * *' e rode de novo.

do $$
declare
  n int := 0;
begin
  -- banco sem agendador (empresa nova antes do 004): não há o que mudar
  if to_regclass('cron.job') is null then
    raise notice 'Sem agendador neste banco: nada mudou.';
    return;
  end if;
  execute $q$ select count(*) from (select cron.alter_job(jobid, schedule := '*/2 * * * *') from cron.job where jobname = 'sync-planilhas') t $q$ into n;
  raise notice 'Agendamentos alterados: %', n;
end $$;

-- confira: a coluna schedule deve mostrar */2 * * * *
-- select jobname, schedule, active from cron.job;
