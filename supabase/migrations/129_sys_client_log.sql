-- 129: a tiny log the app writes when something fails on a person's device (e.g. the quote PDF),
-- so the admin can see the real reason without asking for a screenshot. One transaction, no data changes.
begin;
create table if not exists public.sys_client_log (
  id     bigint generated always as identity primary key,
  at     timestamptz not null default now(),
  email  text,
  step   text not null,
  msg    text,
  ua     text,
  extra  jsonb
);
create index if not exists sys_client_log_at_idx on public.sys_client_log (at desc);
alter table public.sys_client_log enable row level security;
revoke all on public.sys_client_log from anon, authenticated;

create or replace function public.sys_client_log_add(p_step text, p_msg text, p_ua text, p_extra jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return; end if;
  insert into public.sys_client_log (email, step, msg, ua, extra)
  values (public.sys_my_email(), left(coalesce(p_step, ''), 60), left(p_msg, 1000), left(p_ua, 400), p_extra);
end;
$$;
revoke execute on function public.sys_client_log_add(text, text, text, jsonb) from public, anon;
grant execute on function public.sys_client_log_add(text, text, text, jsonb) to authenticated;
commit;
