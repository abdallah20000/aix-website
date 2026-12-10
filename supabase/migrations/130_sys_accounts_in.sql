-- 130: the accounts WhatsApp groups feed the money card by themselves (Abdullah, Dec 9 2026).
-- n8n is the source of truth: it reads the group, works out the balance and POSTs every movement to
--   https://aixegypt.com/api/sys-accounts   (Cloudflare Pages Function, header x-aix-secret)
-- which calls sys_accounts_in() below. The system only stores what arrives and shows it; it never calculates a balance.
--
-- New: table sys_accounts_in (one row per WhatsApp message id = the dedupe key + a log of what arrived),
--      sys_balance_moves.ext_id (the message id) and source 'whatsapp', function sys_accounts_in(jsonb).
-- Nothing existing changes: no row is edited, sys_balances_get() and the app stay as they are.
--
-- The secret is NOT here. After running this file, whoever runs it sets it once (same value Abdullah types in n8n):
--   insert into public.sys_config (key, value) values ('accounts_in_secret', '<the secret>')
--     on conflict (key) do update set value = excluded.value;
-- While the key is missing or empty, every call is refused ('not configured').
--
-- Undo:
--   drop function if exists public.sys_accounts_in(jsonb);
--   drop table if exists public.sys_accounts_in;
--   delete from public.sys_config where key = 'accounts_in_secret';
begin;

create table if not exists public.sys_accounts_in (
  id_message  text primary key check (btrim(id_message) <> ''),
  balance_id  uuid not null references public.sys_balances(id),
  grp         text not null,                       -- the group name as n8n sent it
  sender      text,
  body        text,
  kind        text not null,
  amount      numeric,
  balance_after numeric,
  msg_at      timestamptz not null,                -- when the message was written (n8n's "at"), or when it arrived
  applied     boolean not null,                    -- false = an older message that arrived late: logged, the balance was not touched
  received_at timestamptz not null default now()
);
create index if not exists sys_accounts_in_acc_idx on public.sys_accounts_in (balance_id, msg_at desc);
alter table public.sys_accounts_in enable row level security;
revoke all on public.sys_accounts_in from anon, authenticated;

alter table public.sys_balance_moves add column if not exists ext_id text;
create unique index if not exists sys_balance_moves_ext_uq on public.sys_balance_moves (ext_id) where ext_id is not null;
alter table public.sys_balance_moves drop constraint if exists sys_balance_moves_source_check;
alter table public.sys_balance_moves add constraint sys_balance_moves_source_check check (source in ('manual','voice','photo','whatsapp'));

-- 1,234.5 -> '1,234.5' ; 266784 -> '266,784'
create or replace function public.sys_fmt_num(p numeric)
returns text language sql immutable set search_path = '' as $$
  select rtrim(to_char(abs(p), 'FM999,999,999,999,990.99'), '.');
$$;
revoke execute on function public.sys_fmt_num(numeric) from public, anon, authenticated;

-- p = {group, sender, text, kind, amount, balance_after, id_message, at}
--   group         «الحسابات aix» -> account «حسابات AIX» ; «حسابات عبدالله» -> account «حسابات عبدالله»
--   kind          balance_set | fixed  : set the remaining amount, notification «اتعدّل الباقي»
--                 balance_ok           : nothing to change, no notification (logged only)
--                 anything else        : a movement. expense -> minus, income -> plus, otherwise the sign of amount is kept
--   balance_after comes ready from n8n and becomes the account's amount (as_of = today, Cairo)
--   id_message    seen before -> {"duplicate":true}, nothing is written, nobody is notified
-- Called by anon (through the Pages Function); the caller is checked by header x-aix-secret = sys_config.accounts_in_secret.
create or replace function public.sys_accounts_in(p jsonb)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_want   text;
  v_got    text;
  v_id     text := btrim(coalesce(p ->> 'id_message', ''));
  v_grp    text := btrim(coalesce(p ->> 'group', ''));
  v_kind   text := lower(btrim(coalesce(p ->> 'kind', '')));
  v_text   text := btrim(coalesce(p ->> 'text', ''));
  v_sender text := nullif(btrim(coalesce(p ->> 'sender', '')), '');
  v_who    text;
  v_amt    numeric;
  v_after  numeric;
  v_at     timestamptz;
  v_acc    text;
  v_b      public.sys_balances;
  v_today  date := (now() at time zone 'Africa/Cairo')::date;
  v_apply  boolean;
  v_to     text[];
  v_src    text;
  v_body   text;
  v_mode   text;
begin
  select nullif(btrim(c.value), '') into v_want from public.sys_config c where c.key = 'accounts_in_secret';
  if v_want is null then raise exception 'not configured'; end if;
  begin
    v_got := coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-aix-secret', '');
  exception when others then v_got := ''; end;
  if sha256(convert_to(v_got, 'UTF8')) <> sha256(convert_to(v_want, 'UTF8')) then raise exception 'unauthorized'; end if;

  if v_id = '' then raise exception 'bad id_message'; end if;
  if v_kind = '' then raise exception 'bad kind'; end if;
  v_acc := case when v_grp ~* 'aix' then 'حسابات AIX'
                when v_grp ~ 'عبد ?الله' then 'حسابات عبدالله' end;
  if v_acc is null then raise exception 'bad group'; end if;
  begin
    v_amt   := nullif(btrim(p ->> 'amount'), '')::numeric;
    v_after := nullif(btrim(p ->> 'balance_after'), '')::numeric;
  exception when others then raise exception 'bad number'; end;
  begin v_at := nullif(btrim(p ->> 'at'), '')::timestamptz; exception when others then v_at := null; end;
  v_at := coalesce(v_at, now());
  v_who := coalesce(v_sender, 'واتساب');
  v_mode := case when v_kind in ('balance_set', 'fixed') then 'set' when v_kind = 'balance_ok' then 'ok' else 'move' end;
  if v_mode = 'move' then
    if v_amt is null or v_amt = 0 then raise exception 'bad amount'; end if;
    v_amt := case v_kind when 'expense' then -abs(v_amt) when 'income' then abs(v_amt) else v_amt end;
  end if;
  if v_mode <> 'ok' and v_after is null then raise exception 'bad balance_after'; end if;

  select * into v_b from public.sys_balances b where b.account = v_acc for update;   -- also serialises two calls on one account
  if not found then raise exception 'account not found'; end if;
  -- a message older than one already applied (an n8n retry that arrives late) is logged but must not roll the balance back
  v_apply := not exists (select 1 from public.sys_accounts_in i where i.balance_id = v_b.id and i.applied and i.msg_at > v_at);

  insert into public.sys_accounts_in (id_message, balance_id, grp, sender, body, kind, amount, balance_after, msg_at, applied)
  values (v_id, v_b.id, v_grp, v_sender, nullif(v_text, ''), v_kind, v_amt, v_after, v_at, v_apply and v_mode <> 'ok')
  on conflict (id_message) do nothing;
  if not found then return json_build_object('ok', true, 'duplicate', true); end if;

  if v_mode = 'ok' then return json_build_object('ok', true, 'account', v_acc, 'kind', v_kind, 'notified', 0); end if;

  if v_mode = 'move' then
    v_body := case when v_amt > 0 then '+' else '−' end || public.sys_fmt_num(v_amt) || case when v_text <> '' then ' ' || left(v_text, 80) else '' end;
    insert into public.sys_balance_moves (balance_id, amount, note, amount_after, source, by_email, at, ext_id)
    values (v_b.id, v_amt, coalesce(nullif(left(v_text, 300), ''), case when v_amt > 0 then 'إيراد' else 'مصروف' end), v_after, 'whatsapp', v_who, v_at, v_id);
    v_src := 'واتساب: ' || v_body;
  else
    v_body := 'اتعدّل الباقي';
    v_src := 'واتساب: اتعدّل الباقي';
  end if;

  if v_apply then
    update public.sys_balances set amount = v_after, as_of = v_today, source = v_src, updated_by = v_who, updated_at = now() where id = v_b.id;
    insert into public.sys_balance_log (balance_id, account, amount, as_of, source, by_email) values (v_b.id, v_acc, v_after, v_today, v_src, v_who);
  end if;

  select coalesce(array_agg(distinct lower(btrim(e))) filter (where btrim(e) <> ''), '{}') into v_to
    from public.sys_config c, unnest(string_to_array(c.value, ',')) as e where c.key = 'finance_viewers';
  -- «حسابات AIX: −6,800 عِدّة (محمد أيمن) ← الباقي 266,784»
  perform public.sys_notify('aix', v_to, null, 'money.' || v_mode, v_acc,
    v_body || case when v_sender is not null then ' (' || v_sender || ')' else '' end
           || case when v_apply then ' ← الباقي ' || case when v_after < 0 then '−' else '' end || public.sys_fmt_num(v_after)
                   else ' (رسالة قديمة وصلت متأخر — الباقي في الكارت ما اتغيّرش)' end,
    jsonb_build_object('route', 'dash'));
  return json_build_object('ok', true, 'account', v_acc, 'kind', v_kind, 'balance', v_after, 'applied', v_apply, 'notified', coalesce(array_length(v_to, 1), 0));
end;
$$;
revoke execute on function public.sys_accounts_in(jsonb) from public, authenticated;
grant execute on function public.sys_accounts_in(jsonb) to anon;

commit;
