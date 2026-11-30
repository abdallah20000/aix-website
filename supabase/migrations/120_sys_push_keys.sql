-- 120_sys_push_keys.sql — Web Push keys live in Supabase (sys_config), no Netlify env vars needed.
--   sys_config keys: vapid_public, vapid_private (secret, never readable by the app), push_url.
--   push_secret is now optional (only checked if SYS_PUSH_SECRET is also set on Netlify).

create or replace function public.sys_push_public_key()
returns text language sql stable security definer set search_path = '' as $$
  select c.value from public.sys_config c where c.key = 'vapid_public';
$$;
revoke execute on function public.sys_push_public_key() from public, anon;
grant execute on function public.sys_push_public_key() to authenticated;

create or replace function public.sys_push_dispatch(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_n      record;
  v_url    text;
  v_secret text;
  v_pub    text;
  v_priv   text;
  v_subs   jsonb;
begin
  if to_regproc('net.http_post') is null then return; end if;
  select c.value into v_url    from public.sys_config c where c.key = 'push_url';
  select c.value into v_secret from public.sys_config c where c.key = 'push_secret';
  select c.value into v_pub    from public.sys_config c where c.key = 'vapid_public';
  select c.value into v_priv   from public.sys_config c where c.key = 'vapid_private';
  if coalesce(btrim(v_url), '') = '' then return; end if;
  select * into v_n from public.sys_notifications n where n.id = p_id;
  if not found then return; end if;
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
    into v_subs from public.sys_push_subs s where s.email = v_n.email;
  if v_subs = '[]'::jsonb then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    using btrim(v_url),
          jsonb_build_object(
            'notification', jsonb_build_object('id', v_n.id, 'company', v_n.company, 'kind', v_n.kind,
                                               'title', v_n.title, 'body', v_n.body, 'ref', v_n.ref, 'url', '/system/'),
            'subscriptions', v_subs,
            'vapid', jsonb_build_object('publicKey', btrim(coalesce(v_pub, '')), 'privateKey', btrim(coalesce(v_priv, '')))),
          jsonb_build_object('Content-Type', 'application/json', 'x-sys-push-secret', btrim(coalesce(v_secret, '')));
exception when others then
  return;
end;
$$;
revoke execute on function public.sys_push_dispatch(uuid) from public, anon, authenticated;
