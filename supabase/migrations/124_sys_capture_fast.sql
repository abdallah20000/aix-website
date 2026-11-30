-- =====================================================================================
-- 124 — «نظام الشركة» (AIX) — 🎤 / 📷 لأي حد («الصورة دي لـ…»)، ملحوظات، وسرعة الرئيسية
-- لم يُنفّذ — الـ CEO يضغط Run بنفسه | NOT RUN YET.
--
-- المشروع: Supabase بتاع AIX  (ref: xenrnhgxwhujyvtpwmsk)
-- SQL Editor: https://supabase.com/dashboard/project/xenrnhgxwhujyvtpwmsk/sql/new
-- الترتيب: بعد 123. الصق الملف كله، Run. آمن لو اتشغّل مرتين (transaction واحدة).
--
-- (1) sys_ai_targets(): الأماكن اللي صلاحيتي تسمح بيها للصورة/الفويس:
--       purchase (مشتريات يعدّل)، money (قايمة finance_viewers)، client (مبيعات يعدّل)، stock (مخزون يعدّل)،
--       install (تركيبات يعدّل)، task (مهام)، note (ملحوظة — أي حد ليه صلاحية في السيستم).
--     sys_ai_capture(p_mode, p_target, p_files): صورة (لحد 6 صور أو PDF) أو فويس → Gemini يستخرج حسب النوع المختار
--       (أو «افهم من كلامي» = auto للفويس)، وبيقول لو الصورة مش من النوع ده (is_match = false). نفس المفتاح والحد اليومي
--       ونفس sys_ai_result بتوع 122. مفيش حاجة بتتحفظ غير لما المستخدم يوافق.
-- (2) sys_notes: «ملحوظة» (نص + صورة اختياري). sys_note_save / sys_notes_list (الأدمن يشوف الكل، والباقي ملحوظاته بس).
-- (3) السرعة: sys_team_activity بقت بتلف على كل المصادر مرة واحدة للكل (بدل مرتين لكل موظف) — نفس الشكل اللي بترجعه بالظبط؛
--     وفهرس على sys_audit (actor, at). مفيش أي فهرس على جدول قديم (الحجم الحالي صغير والقياس في الـ PR بيوضح إنه مش محتاج).
-- تغييرات على حاجات sys_ (مش جداول قديمة): sys_ai_jobs.kind يقبل 'photo'، sys_balance_moves.source يقبل 'photo' (و sys_balance_move_add بتسجّله).
-- مفيش ALTER / DROP لأي جدول قديم.
--
-- UNDO (يدوي بس):
--   drop function if exists public.sys_ai_targets(), public.sys_ai_capture(text, text, jsonb), public.sys_ai_prompt2(text, text, text[], jsonb),
--     public.sys_note_save(text, text, text, uuid), public.sys_notes_list(boolean), public.sys_ai_target_ok(text);
--   drop table if exists public.sys_notes;  drop index if exists public.sys_audit_actor_at_idx;
--   (sys_team_activity ترجع لنسخة 121 لو شغّلت 121 تاني.)
-- =====================================================================================

begin;

-- ---------- small widenings on sys_ tables ----------
alter table public.sys_ai_jobs drop constraint if exists sys_ai_jobs_kind_check;
alter table public.sys_ai_jobs add constraint sys_ai_jobs_kind_check check (kind in ('invoice','voice','photo'));
alter table public.sys_balance_moves drop constraint if exists sys_balance_moves_source_check;
alter table public.sys_balance_moves add constraint sys_balance_moves_source_check check (source in ('manual','voice','photo'));
create index if not exists sys_audit_actor_at_idx on public.sys_audit (lower(actor), at desc);

-- same as 122, plus source 'photo'
create or replace function public.sys_balance_move_add(p_balance uuid, p_amount numeric, p_note text, p_source text default 'manual', p_ai_job uuid default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_me    text := public.sys_my_email();
  v_b     public.sys_balances;
  v_after numeric;
  v_note  text := btrim(coalesce(p_note, ''));
  v_src   text := case when p_source in ('voice','photo') then p_source else 'manual' end;
begin
  if not public.sys_finance_can() then raise exception 'not allowed'; end if;
  if p_amount is null or p_amount = 0 then raise exception 'amount required'; end if;
  if v_note = '' then raise exception 'note required'; end if;
  select * into v_b from public.sys_balances b where b.id = p_balance for update;
  if not found then raise exception 'account not found'; end if;
  v_after := coalesce(v_b.amount, 0) + p_amount;
  update public.sys_balances set amount = v_after, as_of = (now() at time zone 'Africa/Cairo')::date,
         source = case when p_amount > 0 then 'إيراد: ' else 'مصروف: ' end || left(v_note, 80), updated_by = v_me, updated_at = now()
   where id = p_balance;
  insert into public.sys_balance_moves (balance_id, amount, note, amount_after, source, ai_job, by_email)
  values (p_balance, p_amount, v_note, v_after, v_src,
          (select j.id from public.sys_ai_jobs j where j.id = p_ai_job and j.email = v_me), v_me);
  -- the history list of 119 keeps showing every change of the remaining amount
  insert into public.sys_balance_log (balance_id, account, amount, as_of, source, by_email)
  values (p_balance, v_b.account, v_after, (now() at time zone 'Africa/Cairo')::date,
          case when p_amount > 0 then '+' else '−' end || trim_scale(abs(p_amount))::text || ' ' || left(v_note, 80), v_me);
  return json_build_object('account', v_b.account, 'before', v_b.amount, 'amount', p_amount, 'after', v_after);
end;
$$;
revoke execute on function public.sys_balance_move_add(uuid, numeric, text, text, uuid) from public, anon;
grant execute on function public.sys_balance_move_add(uuid, numeric, text, text, uuid) to authenticated;

-- ---------- notes ----------
create table if not exists public.sys_notes (
  id         uuid primary key default gen_random_uuid(),
  email      text not null,
  title      text,
  body       text not null check (btrim(body) <> '' and length(body) <= 8000),
  image      text check (image is null or (image like 'data:image/%' and length(image) <= 2000000)),
  ai_job     uuid references public.sys_ai_jobs(id),
  created_at timestamptz not null default now()
);
create index if not exists sys_notes_email_idx on public.sys_notes (email, created_at desc);
alter table public.sys_notes enable row level security;
revoke all on public.sys_notes from anon, authenticated;

-- ---------- what may I capture into ----------
create or replace function public.sys_ai_target_ok(p_target text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_any boolean;
begin
  select exists (select 1 from public.sys_companies c where c.active and (public.sys_is_admin()
           or exists (select 1 from public.sys_permissions p where p.company = c.id and p.email = public.sys_my_email()))) into v_any;
  return case p_target
    when 'purchase' then exists (select 1 from public.sys_companies c where c.active and public.sys_can(c.id, 'purchasing', 'edit'))
    when 'money'    then public.sys_finance_can()
    when 'client'   then public.sys_crm_level() >= 2
    when 'stock'    then exists (select 1 from public.sys_companies c where c.active and public.sys_can(c.id, 'inventory', 'edit'))
    when 'install'  then public.sys_lvl('aix', 'installs') >= 2
    when 'task'     then exists (select 1 from public.sys_companies c where c.active and public.sys_can(c.id, 'tasks', 'view'))
    when 'note'     then v_any
    else false end;
end;
$$;
revoke execute on function public.sys_ai_target_ok(text) from public, anon, authenticated;

create or replace function public.sys_ai_targets()
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if public.sys_my_email() = '' then raise exception 'not signed in'; end if;
  return json_build_object('targets', coalesce((select json_agg(t order by o) from unnest(array['purchase','money','client','stock','install','task','note'])
            with ordinality as x(t, o) where public.sys_ai_target_ok(t)), '[]'::json),
    'ready', public.sys_ai_cfg('gemini_api_key', null) is not null and to_regproc('net.http_post') is not null);
end;
$$;
revoke execute on function public.sys_ai_targets() from public, anon;
grant execute on function public.sys_ai_targets() to authenticated;

-- the instruction: one JSON shape for everything — {type, is_match, mismatch, transcript, data}
create or replace function public.sys_ai_prompt2(p_mode text, p_target text, p_allowed text[], p_ctx jsonb)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_schemas jsonb := jsonb_build_object(
    'purchase', '{"supplier": string|null, "date": "YYYY-MM-DD"|null, "invoice_ref": string|null, "items": [{"name": string, "qty": number, "unit_price": number|null}], "shipping": number|null, "total": number|null, "paid": number|null}',
    'money',    '{"direction": "in"|"out", "amount": number|null, "note": string, "date": "YYYY-MM-DD"|null, "account": string|null}',
    'client',   '{"name": string|null, "phone": string|null, "area": string|null, "note": string|null, "next_date": "YYYY-MM-DD"|null}',
    'stock',    '{"direction": "in"|"out", "items": [{"name": string, "qty": number}], "note": string|null}',
    'install',  '{"kind": "document"|"site_photo", "customer_name": string|null, "phone": string|null, "area": string|null, "address": string|null, "date": "YYYY-MM-DD"|null, "time": "HH:MM"|null, "technician": string|null, "notes": string|null}',
    'task',     '{"title": string, "details": string|null, "assignee": string|null, "due_date": "YYYY-MM-DD"|null, "due_time": "HH:MM"|null}',
    'note',     '{"title": string|null, "text": string}');
  v_what jsonb := jsonb_build_object(
    'purchase', 'a purchase from a supplier: an invoice, receipt, price list or delivery note of goods we bought (prices in Egyptian pounds unless another currency is written)',
    'money',    'money in or out of one of our accounts: a payment receipt, bank / InstaPay / wallet transfer screenshot, or an expense bill. «دخل، إيراد، استلمت، حصّلت» = in; «صرفت، دفعت، مصروف، خرج» = out',
    'client',   'a client: a business card, a WhatsApp chat or contact screenshot, a client''s request, or news about a client (call, visit, what they want)',
    'stock',    'goods coming into or going out of our warehouse: a delivery note, a stock list, a photo of boxes with labels and counts',
    'install',  'an installation job: either a document (order, address, appointment, WhatsApp message) or a photo of a site / devices being installed (then kind = site_photo)',
    'task',     'a job someone has to do: a handwritten note, a message, a list of to-dos',
    'note',     'anything worth keeping as a note: write a short title and the useful text in Arabic');
  v_t text;
  v_list text := '';
begin
  if p_target = 'auto' then
    foreach v_t in array p_allowed loop
      v_list := v_list || E'\n  "' || v_t || '" = ' || (v_what ->> v_t) || E'\n     data: ' || (v_schemas ->> v_t);
    end loop;
  else
    v_list := E'\n  "' || p_target || '" = ' || (v_what ->> p_target) || E'\n     data: ' || (v_schemas ->> p_target);
  end if;
  return 'You help AIX, a smart-home company in Egypt, enter data into its system from '
    || case p_mode when 'voice' then 'a short voice note in Egyptian Arabic' else 'photos / PDF pages' end || '.'
    || E'\nToday is ' || to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD (Day)') || ', Cairo time.'
    || case when p_target = 'auto' then E'\nDecide which ONE of these it is:' else E'\nThe user says it is:' end || v_list
    || case when p_target <> 'auto' then E'\nIf it is clearly NOT that, set "is_match": false and say why in "mismatch" (short, Egyptian Arabic) — still fill what you can.' else '' end
    || coalesce(E'\nOur accounts (use one of these names exactly when it is clear): ' || (p_ctx ->> 'accounts'), '')
    || coalesce(E'\nTeam members (use one of these names exactly): ' || (p_ctx ->> 'people'), '')
    || case when p_mode = 'voice' then E'\nTranscribe the voice note word for word in Arabic into "transcript".' else E'\n"transcript" = the main text you read, short (max 400 characters).' end
    || E'\nReturn ONLY one JSON object, no markdown:'
    || E'\n{"type": ' || case when p_target = 'auto' then '"' || array_to_string(p_allowed, '"|"') || '"|"unknown"' else '"' || p_target || '"' end
    || ', "is_match": true|false, "mismatch": string|null, "transcript": string|null, "data": {...the data shape of that type...}}'
    || E'\nNumbers are plain numbers («ألفين ونص» = 2500, no commas, no currency). Copy names as written. Never invent: use null.';
end;
$$;
revoke execute on function public.sys_ai_prompt2(text, text, text[], jsonb) from public, anon, authenticated;

-- p_mode: photo | voice. p_target: purchase|money|client|stock|install|task|note, or auto (voice only).
-- p_files: [{"mime": "image/jpeg"|"image/png"|"image/webp"|"application/pdf"|"audio/...", "data": base64}] — photo: 1..6, voice: 1.
create or replace function public.sys_ai_capture(p_mode text, p_target text, p_files jsonb)
returns json language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me     text := public.sys_my_email();
  v_key    text := public.sys_ai_cfg('gemini_api_key', null);
  v_model  text := public.sys_ai_cfg('gemini_model', 'gemini-3.8-flash');
  v_lim_u  int  := public.sys_ai_cfg('ai_daily_limit_user', '40')::int;
  v_lim_t  int  := public.sys_ai_cfg('ai_daily_limit_total', '400')::int;
  v_day    timestamptz := ((now() at time zone 'Africa/Cairo')::date)::timestamp at time zone 'Africa/Cairo';
  v_used   int;
  v_all    int;
  v_allow  text[];
  v_ctx    jsonb := '{}'::jsonb;
  v_parts  jsonb := '[]'::jsonb;
  f        jsonb;
  v_n      int := 0;
  v_bytes  int := 0;
  v_mime   text;
  v_body   jsonb;
  v_req    bigint;
  v_id     uuid;
begin
  if v_me = '' then raise exception 'not signed in'; end if;
  if p_mode is null or p_mode not in ('photo','voice') then raise exception 'bad kind'; end if;
  select coalesce(array_agg(t order by o), '{}') into v_allow
    from unnest(array['purchase','money','client','stock','install','task','note']) with ordinality as x(t, o) where public.sys_ai_target_ok(t);
  if p_target = 'auto' then
    if p_mode <> 'voice' then raise exception 'choose a target'; end if;
    if cardinality(v_allow) = 0 then raise exception 'not allowed'; end if;
  elsif p_target is null or not (p_target = any(v_allow)) then raise exception 'not allowed';
  end if;
  if jsonb_typeof(coalesce(p_files, 'null'::jsonb)) <> 'array' then raise exception 'empty file'; end if;
  for f in select value from jsonb_array_elements(p_files) loop
    v_mime := f ->> 'mime'; v_n := v_n + 1; v_bytes := v_bytes + coalesce(length(f ->> 'data'), 0);
    if p_mode = 'photo' and coalesce(v_mime, '') not in ('image/jpeg','image/png','image/webp','application/pdf') then raise exception 'bad file type'; end if;
    if p_mode = 'voice' and coalesce(v_mime, '') not in ('audio/wav','audio/webm','audio/ogg','audio/mp3','audio/mpeg','audio/aac','audio/m4a','audio/flac') then raise exception 'bad file type'; end if;
    if coalesce(length(f ->> 'data'), 0) < 100 then raise exception 'empty file'; end if;
    if (f ->> 'data') !~ '^[A-Za-z0-9+/=\s]+$' then raise exception 'bad file'; end if;
    v_parts := v_parts || jsonb_build_array(jsonb_build_object('inline_data', jsonb_build_object('mime_type', v_mime, 'data', regexp_replace(f ->> 'data', '\s', '', 'g'))));
  end loop;
  if v_n = 0 then raise exception 'empty file'; end if;
  if (p_mode = 'photo' and v_n > 6) or (p_mode = 'voice' and v_n > 1) then raise exception 'too many files'; end if;
  if v_bytes > 9000000 then raise exception 'file too big'; end if;
  if v_key is null then raise exception 'ai not configured'; end if;
  if to_regproc('net.http_post') is null then raise exception 'ai not available'; end if;
  perform pg_advisory_xact_lock(hashtext('sys_ai_start'));
  select count(*) filter (where j.email = v_me), count(*) into v_used, v_all from public.sys_ai_jobs j where j.created_at >= v_day;
  if v_used >= v_lim_u then raise exception 'daily limit reached: %', v_lim_u; end if;
  if v_all >= v_lim_t then raise exception 'company daily limit reached: %', v_lim_t; end if;

  if public.sys_finance_can() and (p_target in ('money','auto')) then
    v_ctx := v_ctx || jsonb_build_object('accounts', (select string_agg('«' || b.account || '»', '، ' order by b.sort_order) from public.sys_balances b));
  end if;
  if p_target in ('task','install','auto') then
    v_ctx := v_ctx || jsonb_build_object('people', (select string_agg(distinct '«' || public.sys_name_of(x.e) || '»', '، ')
                        from (select a.email as e from public.sys_admins a union select p.email from public.sys_permissions p) x));
  end if;
  v_body := jsonb_build_object(
    'contents', jsonb_build_array(jsonb_build_object('role', 'user', 'parts',
        jsonb_build_array(jsonb_build_object('text', public.sys_ai_prompt2(p_mode, p_target, v_allow, v_ctx))) || v_parts)),
    'generationConfig', jsonb_build_object('responseMimeType', 'application/json', 'temperature', 0.1));
  begin
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 90000)' into v_req
      using 'https://generativelanguage.googleapis.com/v1beta/models/' || v_model || ':generateContent', v_body,
            jsonb_build_object('Content-Type', 'application/json', 'x-goog-api-key', v_key);
  exception when undefined_function then
    execute 'select net.http_post(url := $1, body := $2, headers := $3)' into v_req
      using 'https://generativelanguage.googleapis.com/v1beta/models/' || v_model || ':generateContent', v_body,
            jsonb_build_object('Content-Type', 'application/json', 'x-goog-api-key', v_key);
  end;
  insert into public.sys_ai_jobs (email, kind, hint, model, request_id, bytes) values (v_me, p_mode, p_target, v_model, v_req, v_bytes)
  returning id into v_id;
  return json_build_object('job', v_id, 'left_today', v_lim_u - v_used - 1);
end;
$$;
revoke execute on function public.sys_ai_capture(text, text, jsonb) from public, anon;
grant execute on function public.sys_ai_capture(text, text, jsonb) to authenticated;

-- ---------- notes ----------
create or replace function public.sys_note_save(p_title text, p_body text, p_image text default null, p_ai_job uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.sys_ai_target_ok('note') then raise exception 'not allowed'; end if;
  if length(btrim(coalesce(p_body, ''))) = 0 then raise exception 'note required'; end if;
  if p_image is not null and (p_image not like 'data:image/%' or length(p_image) > 2000000) then raise exception 'bad file'; end if;
  insert into public.sys_notes (email, title, body, image, ai_job)
  values (public.sys_my_email(), nullif(btrim(coalesce(p_title, '')), ''), btrim(p_body), p_image,
          (select j.id from public.sys_ai_jobs j where j.id = p_ai_job and j.email = public.sys_my_email()))
  returning id into v_id;
  perform public.sys_log('note.save', null, v_id::text, jsonb_build_object('summary', 'ملحوظة: ' || left(coalesce(nullif(btrim(coalesce(p_title, '')), ''), btrim(p_body)), 80)));
  return v_id;
end;
$$;
revoke execute on function public.sys_note_save(text, text, text, uuid) from public, anon;
grant execute on function public.sys_note_save(text, text, text, uuid) to authenticated;

create or replace function public.sys_notes_list(p_all boolean default false)
returns json language plpgsql stable security definer set search_path = '' as $$
declare v_me text := public.sys_my_email(); v_admin boolean := public.sys_is_admin();
begin
  if v_me = '' then raise exception 'not signed in'; end if;
  return coalesce((select json_agg(json_build_object('id', n.id, 'title', n.title, 'body', n.body, 'image', n.image, 'at', n.created_at,
             'by', n.email, 'by_name', public.sys_name_of(n.email), 'mine', n.email = v_me) order by n.created_at desc)
      from (select * from public.sys_notes n where n.email = v_me or (v_admin and coalesce(p_all, false)) order by n.created_at desc limit 200) n), '[]'::json);
end;
$$;
revoke execute on function public.sys_notes_list(boolean) from public, anon;
grant execute on function public.sys_notes_list(boolean) to authenticated;

-- ---------- speed: team activity in one pass ----------
-- Same output as 121. Before: every source was read twice per person (counts + last 5). Now: one read of every source
-- for everybody, the owner resolved once per row, then grouped.
create or replace function public.sys_team_activity(p_range text default 'today')
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_since timestamptz := public.sys_range_start(p_range);
  v_from  timestamptz := least(public.sys_range_start(p_range), now() - interval '60 days');
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  return (
    with ppl as (
      select distinct x.e from (select a.email as e from public.sys_admins a
              union select pm.email from public.sys_permissions pm
              union select lower(btrim(t.email::text)) from public.team_members t where coalesce(btrim(t.email::text), '') like '%@%') x
    ), ev as (
      select lower(a.actor) as e, a.at,
             case when a.action = 'task.status' and a.details ->> 'to' in ('done','review') then 'task_done'
                  when a.action like 'sale.%' or a.action like 'crm.%' then 'sales' else split_part(a.action, '.', 1) end as kind,
             case when a.action like 'task.%' then coalesce(a.details ->> 'summary', a.action) || ' — «' || coalesce(a.details ->> 'title', '') || '»'
                  else coalesce(a.details ->> 'summary', a.action) end as summary,
             case when a.action like 'task.%' then 'task/' || a.target when a.action like 'crm.lead.%' then 'lead/' || a.target
                  when a.action like 'crm.quote.%' then 'quote/' || a.target when a.action like 'sale.%' then 'sale/' || a.target
                  when a.action like 'purchase.%' then 'purchase/' || a.target when a.action like 'inst.%' then 'install/' || a.target end as route
        from public.sys_audit a
       where a.at >= v_from and a.actor is not null
         and a.action not in ('crm.followup','crm.lead.create','crm.quote.create','crm.quote.lines_replaced','crm.interaction','legacy.import')
         and a.action not like 'stock.%' and a.action not like 'crm.task.%'
      union all
      select public.sys_crm_owner_email(u.done_by::text), u.created_at, 'followup',
             'متابعة على «' || coalesce(l.name::text, '') || '»: ' || left(coalesce(u.note::text, ''), 90), 'lead/' || u.lead_id::text
        from public.follow_ups u left join public.leads l on l.id::text = u.lead_id::text where u.created_at >= v_from
      union all
      select public.sys_crm_owner_email(i.done_by::text), i.created_at, 'followup',
             case i.channel::text when 'call' then 'مكالمة' when 'whatsapp' then 'واتساب' when 'visit' then 'زيارة' when 'email' then 'إيميل' else 'تواصل' end
               || ' مع «' || coalesce(l.name::text, '') || '»'
               || coalesce(' — ' || case i.outcome::text when 'interested' then 'مهتم' when 'wants_visit' then 'عايز معاينة' when 'thinking' then 'بيفكر'
                    when 'not_interested' then 'مش مهتم' when 'not_now' then 'مش دلوقتي' when 'no_answer' then 'مردش' end, ''),
             'lead/' || i.lead_id::text
        from public.interactions i left join public.leads l on l.id::text = i.lead_id::text where i.created_at >= v_from
      union all
      select public.sys_crm_owner_email(l.created_by::text), l.created_at, 'lead', 'عميل جديد «' || l.name::text || '»', 'lead/' || l.id::text
        from public.leads l where l.created_at >= v_from
      union all
      select lower(btrim(coalesce(q.created_by::text, ''))), q.created_at, 'quote',
             'عرض سعر ' || coalesce(q.quote_number::text, '') || ' لـ «' || coalesce(q.client_name::text, '') || '» — ' || coalesce(trim_scale(q.total::numeric)::text, '0') || ' ج',
             'quote/' || q.id::text
        from public.quotations q where q.created_at >= v_from
      union all
      select lower(m.by_email), m.at, 'move',
             case m.kind when 'in' then 'وارد ' when 'out' then 'صادر ' when 'adjust' then 'تسوية جرد ' else 'تحويل ' end
               || trim_scale(abs(m.qty))::text || ' «' || coalesce(i.name, '') || '»'
               || coalesce(' — ' || case split_part(m.ref, ':', 1) when 'purchase' then 'شراء ' || split_part(m.ref, ':', 2)
                    when 'sale' then 'بيعة ' || split_part(m.ref, ':', 2) when 'install' then 'تركيب' when 'count' then 'جرد' end, ''), null
        from public.sys_moves m join public.sys_items i on i.id = m.item_id
       where m.at >= v_from and coalesce(m.ref, '') not in ('STOCK30-11-2026','legacy-import') and m.kind <> 'transfer_in'
      union all
      select public.sys_crm_owner_email(t.done_by::text), t.done_at, 'task_done', 'قفل مهمة عميل «' || coalesce(t.title::text, '') || '»',
             case when t.lead_id is null then null else 'lead/' || t.lead_id::text end
        from public.tasks t where t.status::text <> 'open' and t.done_at >= v_from
    ), mine as (
      select ev.* from ev join ppl on ppl.e = ev.e
    ), agg as (
      select p.e, public.sys_name_of(p.e) as name,
             count(m.e) filter (where m.at >= v_since) as total,
             json_build_object('followup', count(m.e) filter (where m.at >= v_since and m.kind = 'followup'),
                               'lead', count(m.e) filter (where m.at >= v_since and m.kind = 'lead'),
                               'quote', count(m.e) filter (where m.at >= v_since and m.kind = 'quote'),
                               'task_done', count(m.e) filter (where m.at >= v_since and m.kind = 'task_done'),
                               'move', count(m.e) filter (where m.at >= v_since and m.kind = 'move'),
                               'total', count(m.e) filter (where m.at >= v_since)) as counts,
             max(m.at) as last_at
        from ppl p left join mine m on m.e = p.e group by p.e
    )
    select json_build_object('range', coalesce(p_range, 'today'), 'since', v_since, 'people', coalesce(json_agg(json_build_object(
             'email', a.e, 'name', a.name, 'counts', a.counts, 'total', a.total, 'last_at', a.last_at,
             'last', coalesce((select json_agg(json_build_object('at', z.at, 'kind', z.kind, 'summary', z.summary, 'route', z.route) order by z.at desc)
                                 from (select * from mine m2 where m2.e = a.e order by m2.at desc limit 5) z), '[]'::json))
           order by a.total desc, a.last_at desc nulls last, a.name), '[]'::json))
      from agg a);
end;
$$;
revoke execute on function public.sys_team_activity(text) from public, anon;
grant execute on function public.sys_team_activity(text) to authenticated;

commit;
