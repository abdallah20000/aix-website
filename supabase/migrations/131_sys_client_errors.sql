-- 131: log of connection problems seen by the browsers of the system (Dec 14 2026).
-- The office Wi-Fi drops the system now and then. system/net.js keeps a small buffer of what went wrong
-- (network failure after retries, token refresh failure, unexpected sign-out) and sends it here when the net is back.
-- Run by hand in the Supabase SQL editor. The app works without it (it just keeps the buffer, 50 entries max).
--
-- New: table sys_client_errors (no direct access for anon / authenticated),
--      sys_log_client_error(jsonb)  insert only; anon + authenticated; fields capped; rate cap (30 per minute per user, 60 per minute for anon),
--      sys_client_errors_list(int)  admin only, newest first.
-- Undo:
--   drop function if exists public.sys_client_errors_list(int);
--   drop function if exists public.sys_log_client_error(jsonb);
--   drop table if exists public.sys_client_errors;
begin;

create table if not exists public.sys_client_errors (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  user_id    uuid,
  email      text,
  kind       text not null,
  message    text,
  path       text,
  user_agent text,
  online     boolean
);
create index if not exists sys_client_errors_at_idx on public.sys_client_errors (at desc);
alter table public.sys_client_errors enable row level security;
revoke all on public.sys_client_errors from anon, authenticated;

create or replace function public.sys_log_client_error(p jsonb)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_limit int  := case when auth.uid() is null then 60 else 30 end;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return false; end if;
  -- rate cap: over the limit the call is quietly ignored (the browser must never see an error from logging)
  if (select count(*) from public.sys_client_errors e
       where e.at > now() - interval '1 minute' and e.user_id is not distinct from v_uid) >= v_limit then
    return false;
  end if;
  insert into public.sys_client_errors (user_id, email, kind, message, path, user_agent, online)
  values (v_uid,
          nullif(public.sys_my_email(), ''),   -- from the token, never from the client
          left(coalesce(nullif(btrim(p ->> 'kind'), ''), 'other'), 40),
          left(p ->> 'message', 500),
          left(p ->> 'path', 200),
          left(p ->> 'user_agent', 300),
          case when p ->> 'online' in ('true', 'false') then (p ->> 'online')::boolean end);
  return true;
end;
$$;
revoke execute on function public.sys_log_client_error(jsonb) from public;
grant execute on function public.sys_log_client_error(jsonb) to anon, authenticated;

create or replace function public.sys_client_errors_list(p_limit int default 100)
returns setof public.sys_client_errors language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  return query select * from public.sys_client_errors e order by e.at desc limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;
revoke execute on function public.sys_client_errors_list(int) from public, anon;
grant execute on function public.sys_client_errors_list(int) to authenticated;

commit;
