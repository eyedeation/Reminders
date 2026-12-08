-- ============================================================================
--  Reminders (web) - update 2: send reminders automatically, every 15 minutes
--
--  Run AFTER you have deployed the "reminders-send" Edge Function (see README).
--  Before running, replace the value marked  <<< CHANGE  below:
--    * YOUR-SECRET  - the same value you set as REMINDERS_CRON_SECRET in
--                     Supabase > Edge Functions > Secrets (any long random text)
--  Then: SQL Editor > New query > paste > Run. Safe to run again.
--
--  What it does: every 15 minutes Supabase calls the reminders-send function,
--  which checks each practice's reminders once a day (queuing what is due)
--  and sends every queued e-mail. Texts go from the practice's Android phone.
--
--  Needs the pg_cron and pg_net extensions. This turns them on; if it complains,
--  switch them on under Database > Extensions and run this again.
-- ============================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- remove an older copy of the job, then add it
do $$ begin
    perform cron.unschedule('reminders-send');
exception when others then null; end $$;

select cron.schedule('reminders-send', '*/15 * * * *', $job$
    select net.http_post(
        url     := 'https://qbofismwnhpugckwelir.supabase.co/functions/v1/reminders-send',
        headers := jsonb_build_object('Content-Type', 'application/json',
                                      'x-reminders-secret', 'YOUR-SECRET'),          -- <<< CHANGE
        body    := '{}'::jsonb,
        timeout_milliseconds := 60000);
$job$);

-- See it (and, later, how its runs went):
--   select * from cron.job where jobname = 'reminders-send';
--   select * from cron.job_run_details order by start_time desc limit 10;
select jobid, jobname, schedule from cron.job where jobname = 'reminders-send';
