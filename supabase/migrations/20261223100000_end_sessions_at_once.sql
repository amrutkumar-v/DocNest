-- An access token stays valid until it expires, even after its session is ended
-- by signing out or "end all sessions". Require the session to still exist, so
-- ending it takes effect on the next request. Every restrictive policy and
-- require_user() already go through this one function.
--
-- To undo, restore the definition from 20261222100000_phase7_workspace.sql.
create or replace function private.session_is_allowed()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select (
      -- jarvis_call() borrows the owner's identity after checking an API token;
      -- it has no session. Clients cannot set this value through the API.
      coalesce(current_setting('docnest.actor', true), '') = 'jarvis'
      or exists (
        select 1 from auth.sessions s
        where s.id::text = (select auth.jwt()) ->> 'session_id'
          and s.user_id = (select auth.uid())
          and (s.not_after is null or s.not_after > now())
      )
    ) and (
      coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2'
      or not exists (
        select 1 from auth.mfa_factors f
        where f.user_id = (select auth.uid()) and f.status = 'verified'
      )
    );
$$;
