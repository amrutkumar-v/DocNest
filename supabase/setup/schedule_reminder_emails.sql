-- Sends queued reminder emails every 15 minutes, a few minutes after the
-- database has worked out which reminders are due.
--
-- Run once in the SQL editor, after the migrations and after deploying the
-- `expiry-reminders` function with its secrets. Replace the two placeholders
-- first. Not a migration, because it needs values that belong to one project.
-- Without this step reminders still appear in the app; only email is missing.

create extension if not exists pg_net;

select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
select vault.create_secret('<same value as REMINDERS_CRON_SECRET>', 'reminders_cron_secret');

-- Scheduling the same name again replaces the job.
select cron.schedule(
  'docnest-expiry-reminders',
  '5-59/15 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/expiry-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);

-- To check on it later:
--   select * from cron.job_run_details order by start_time desc limit 10;
--   select status_code, content from net._http_response order by created desc limit 10;
