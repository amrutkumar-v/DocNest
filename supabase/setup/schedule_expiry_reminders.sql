-- Schedules the daily expiry-reminder run. Run once in the SQL editor after
-- deploying the `expiry-reminders` function. Replace the two placeholders first.
-- Kept out of migrations because it needs project-specific secrets.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
select vault.create_secret('<same value as REMINDERS_CRON_SECRET>', 'reminders_cron_secret');

select cron.schedule(
  'docnest-expiry-reminders',
  '0 3 * * *', -- every day at 03:00 UTC
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/expiry-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
