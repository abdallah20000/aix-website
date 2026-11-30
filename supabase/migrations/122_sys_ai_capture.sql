-- =====================================================================================
-- 122 — «نظام الشركة» (AIX) — المرحلة 4: تسجيل بالصورة والفويس (Gemini) + حركات الفلوس
-- لم يُنفّذ — الـ CEO يضغط Run بنفسه | NOT RUN YET.
--
-- المشروع: Supabase بتاع AIX  (ref: xenrnhgxwhujyvtpwmsk)
-- SQL Editor: https://supabase.com/dashboard/project/xenrnhgxwhujyvtpwmsk/sql/new
-- الترتيب: بعد 121. الصق الملف كله، Run. آمن لو اتشغّل مرتين (transaction واحدة).
--
-- بعد الـ Run، عبدالله بيحط المفتاح بنفسه (مش في الملف ده، ومش في Netlify، ومش بيوصل للمتصفح أبداً):
--   insert into public.sys_config (key, value) values ('gemini_api_key', 'المفتاح هنا')
--   on conflict (key) do update set value = excluded.value;
-- اختياري:
--   'gemini_model'          الموديل (الافتراضي gemini-3.8-flash — الدوكيومنتيشن بتقول للمشاريع الجديدة استخدموا 3.8 Flash،
--                            وإن gemini-2.5-flash لسه شغال بس لمستخدمين استخدموه قريب). لو عايز 2.5: حط 'gemini-2.5-flash'.
--   'ai_daily_limit_user'   حد الطلبات لكل شخص في اليوم (الافتراضي 40)
--   'ai_daily_limit_total'  حد الطلبات للشركة كلها في اليوم (الافتراضي 400)
--
-- إزاي بيشتغل (من غير Edge Function ومن غير أي نشر): النداء لـ Gemini بيخرج من جوه Supabase بـ pg_net.
--   1) sys_ai_start(...)  من مستخدم مسجّل عنده الصلاحية: بيشيّك الحد اليومي، وبيبعت الطلب بـ net.http_post (المفتاح في الـ header
--      من sys_config — دالة security definer، فالمتصفح عمره ما بيشوفه)، وبيرجّع رقم الطلب.
--   2) sys_ai_result(job) الصفحة بتسأل كل ثانية ونص: أول ما رد Gemini يوصل في net._http_response، بيتقرا ويتحفظ كـ JSON في الطلب.
--   مفيش حاجة بتتحفظ في الشراء أو الحساب أو العميل غير لما المستخدم يراجع ويدوس «حفظ» بنفسه.
--
-- جداول جديدة (sys_، RLS من غير policy، الدخول من الدوال بس):
--   sys_ai_jobs          كل طلب: مين، النوع (invoice / voice)، الحالة، النتيجة (JSON)، الخطأ — للحد اليومي والمراجعة. الصورة/الصوت مش بيتحفظوا هنا.
--   sys_purchase_docs    صورة الفاتورة متحفظة مع الشراء (data:image مضغوطة من الموبايل، ≤ 2MB)
--   sys_balance_moves    حركات الحساب: الحساب، المبلغ بالإشارة (+ إيراد / − مصروف)، البيان، مين، إمتى، المصدر (يدوي / فويس)
--                         المتبقي = المتبقي + الحركة. نفس قايمة finance_viewers بتاعة 119.
-- دالة sys_ اتحدّثت: sys_balances_get (نفس 119 + آخر الحركات).
-- مفيش ALTER / DROP لأي جدول قديم.
--
-- UNDO (يدوي بس):
--   drop function if exists public.sys_ai_start(text, text, text, text), public.sys_ai_result(uuid), public.sys_ai_usage(),
--     public.sys_ai_prompt(text, text, jsonb), public.sys_ai_cfg(text, text), public.sys_ai_can(text),
--     public.sys_purchase_doc_add(uuid, text, uuid), public.sys_purchase_docs(uuid), public.sys_balance_move_add(uuid, numeric, text, text, uuid);
--   drop table if exists public.sys_balance_moves, public.sys_purchase_docs, public.sys_ai_jobs;
--   delete from public.sys_config where key in ('gemini_api_key','gemini_model','ai_daily_limit_user','ai_daily_limit_total');
--   (sys_balances_get ترجع لنسختها لو شغّلت 119 تاني.)
-- =====================================================================================

begin;

-- =====================================================================================
-- 1) tables
-- =====================================================================================
create table if not exists public.sys_ai_jobs (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,
  kind        text not null check (kind in ('invoice','voice')),
  hint        text,
  model       text,
  status      text not null default 'pending' check (status in ('pending','done','error')),
  request_id  bigint,
  bytes       int,
  result      jsonb,
  error       text,
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists sys_ai_jobs_email_idx on public.sys_ai_jobs (email, created_at desc);
create index if not exists sys_ai_jobs_created_idx on public.sys_ai_jobs (created_at desc);

create table if not exists public.sys_purchase_docs (
  id          uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.sys_purchases(id),
  image       text not null check (image like 'data:image/%' and length(image) <= 2000000),
  ai_job      uuid references public.sys_ai_jobs(id),
  created_by  text,
  created_at  timestamptz not null default now()
);
create index if not exists sys_purchase_docs_purchase_idx on public.sys_purchase_docs (purchase_id);

create table if not exists public.sys_balance_moves (
  id         bigint generated always as identity primary key,
  balance_id uuid not null references public.sys_balances(id),
  amount     numeric not null check (amount <> 0),          -- + إيراد / − مصروف
  note       text not null check (btrim(note) <> ''),
  amount_after numeric not null,
  source     text not null default 'manual' check (source in ('manual','voice')),
  ai_job     uuid references public.sys_ai_jobs(id),
  by_email   text not null,
  at         timestamptz not null default now()
);
create index if not exists sys_balance_moves_at_idx on public.sys_balance_moves (at desc);

alter table public.sys_ai_jobs       enable row level security;
alter table public.sys_purchase_docs enable row level security;
alter table public.sys_balance_moves enable row level security;
revoke all on public.sys_ai_jobs, public.sys_purchase_docs, public.sys_balance_moves from anon, authenticated;

-- =====================================================================================
-- 2) Gemini through pg_net
-- =====================================================================================
create or replace function public.sys_ai_cfg(p_key text, p_default text)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select nullif(btrim(c.value), '') from public.sys_config c where c.key = p_key), p_default);
$$;
revoke execute on function public.sys_ai_cfg(text, text) from public, anon, authenticated;

-- invoice: purchasing = edit somewhere. voice: anything it can turn into a draft (purchase, follow-up, task, money).
create or replace function public.sys_ai_can(p_kind text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_pur boolean;
begin
  select exists (select 1 from public.sys_companies c where c.active and public.sys_can(c.id, 'purchasing', 'edit')) into v_pur;
  if p_kind = 'invoice' then return v_pur; end if;
  if p_kind = 'voice' then
    return v_pur or public.sys_crm_level() >= 2 or public.sys_finance_can()
        or exists (select 1 from public.sys_companies c where c.active and public.sys_can(c.id, 'tasks', 'view'));
  end if;
  return false;
end;
$$;
revoke execute on function public.sys_ai_can(text) from public, anon, authenticated;

-- the instruction sent with the photo / voice note. Only what the caller may use goes in (accounts only for finance viewers).
create or replace function public.sys_ai_prompt(p_kind text, p_hint text, p_ctx jsonb)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if p_kind = 'invoice' then
    return 'You read a photo of a supplier invoice / receipt for AIX, a smart-home company in Egypt. Prices are in Egyptian pounds.'
      || E'\nReturn ONLY one JSON object, no markdown, exactly this shape:'
      || E'\n{"supplier": string|null, "date": "YYYY-MM-DD"|null, "invoice_ref": string|null,'
      || E'\n "items": [{"name": string, "qty": number, "unit_price": number|null}], "shipping": number|null, "total": number|null, "notes": string|null}'
      || E'\nRules: copy item names as written (Arabic or English). qty and prices are plain numbers (no commas, no currency).'
      || E'\nIf a line only shows a line total, put unit_price = line total / qty. Never invent anything you cannot read: use null.'
      || E'\nIf the photo is not an invoice, return {"supplier": null, "items": [], "notes": "not an invoice"}.';
  end if;
  return 'You get a short voice note in Egyptian Arabic from an employee of AIX (smart-home company in Egypt).'
    || E'\nToday is ' || to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD (Day)') || ', Cairo time.'
    || case when coalesce(p_hint, '') <> '' then E'\nThe user pressed the microphone on the «' || p_hint || E'» screen, so prefer type "' || p_hint || '".' else '' end
    || E'\n1) Transcribe it word for word in Arabic. 2) Decide what it is: '
    || E'\n  "purchase" = we bought goods from a supplier; "money" = money in or out of one of our accounts (income or expense);'
    || E'\n  "followup" = a call / visit / news about a client; "task" = asking someone to do something; "unknown" = none of these.'
    || E'\nFor money: «دخل، إيراد، استلمت، حصّلت، جالنا» = "in"; «صرفت، دفعت، مصروف، اشترينا، خرج» = "out".'
    || coalesce(E'\nOur accounts (use one of these names exactly when it is clear): ' || (p_ctx ->> 'accounts'), '')
    || coalesce(E'\nTeam members (use one of these names exactly for a task): ' || (p_ctx ->> 'people'), '')
    || E'\nReturn ONLY one JSON object, no markdown, exactly this shape (fill only the object of the chosen type, the others null):'
    || E'\n{"transcript": string, "type": "purchase"|"money"|"followup"|"task"|"unknown",'
    || E'\n "money": {"account": string|null, "direction": "in"|"out", "amount": number, "note": string}|null,'
    || E'\n "purchase": {"supplier": string|null, "items": [{"name": string, "qty": number, "unit_price": number|null}], "shipping": number|null, "paid": number|null}|null,'
    || E'\n "followup": {"client": string|null, "phone": string|null, "note": string, "next_date": "YYYY-MM-DD"|null}|null,'
    || E'\n "task": {"assignee": string|null, "title": string, "details": string|null, "due_date": "YYYY-MM-DD"|null, "due_time": "HH:MM"|null}|null}'
    || E'\nNumbers are plain numbers in Egyptian pounds («ألفين ونص» = 2500). Never invent: use null when it was not said.';
end;
$$;
revoke execute on function public.sys_ai_prompt(text, text, jsonb) from public, anon, authenticated;

-- p_kind: invoice (p_mime image/jpeg|png|webp) | voice (audio/wav|webm|ogg|mp3|aac|m4a). p_data: base64 without the data: prefix.
-- p_hint (voice): 'money' | 'purchase' | 'followup' | 'task' — the screen the mic was pressed on.
create or replace function public.sys_ai_start(p_kind text, p_mime text, p_data text, p_hint text default null)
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
  v_ctx    jsonb := '{}'::jsonb;
  v_hint   text := nullif(btrim(coalesce(p_hint, '')), '');
  v_body   jsonb;
  v_req    bigint;
  v_id     uuid;
begin
  if v_me = '' then raise exception 'not signed in'; end if;
  if p_kind is null or p_kind not in ('invoice','voice') then raise exception 'bad kind'; end if;
  if not public.sys_ai_can(p_kind) then raise exception 'not allowed'; end if;
  if p_kind = 'invoice' and coalesce(p_mime, '') not in ('image/jpeg','image/png','image/webp') then raise exception 'bad file type'; end if;
  if p_kind = 'voice' and coalesce(p_mime, '') not in ('audio/wav','audio/webm','audio/ogg','audio/mp3','audio/mpeg','audio/aac','audio/m4a','audio/flac') then raise exception 'bad file type'; end if;
  if v_hint is not null and v_hint not in ('money','purchase','followup','task') then v_hint := null; end if;
  if coalesce(length(p_data), 0) < 100 then raise exception 'empty file'; end if;
  if length(p_data) > 6000000 then raise exception 'file too big'; end if;
  if p_data !~ '^[A-Za-z0-9+/=\s]+$' then raise exception 'bad file'; end if;
  if v_key is null then raise exception 'ai not configured'; end if;
  if to_regproc('net.http_post') is null then raise exception 'ai not available'; end if;
  perform pg_advisory_xact_lock(hashtext('sys_ai_start'));   -- the daily counters can't be raced
  select count(*) filter (where j.email = v_me), count(*) into v_used, v_all from public.sys_ai_jobs j where j.created_at >= v_day;
  if v_used >= v_lim_u then raise exception 'daily limit reached: %', v_lim_u; end if;
  if v_all >= v_lim_t then raise exception 'company daily limit reached: %', v_lim_t; end if;

  if p_kind = 'voice' then
    if public.sys_finance_can() then
      v_ctx := v_ctx || jsonb_build_object('accounts', (select string_agg('«' || b.account || '»', '، ' order by b.sort_order) from public.sys_balances b));
    end if;
    v_ctx := v_ctx || jsonb_build_object('people', (select string_agg(distinct '«' || public.sys_name_of(x.e) || '»', '، ')
                        from (select a.email as e from public.sys_admins a union select p.email from public.sys_permissions p) x));
  end if;
  v_body := jsonb_build_object(
    'contents', jsonb_build_array(jsonb_build_object('role', 'user', 'parts', jsonb_build_array(
        jsonb_build_object('text', public.sys_ai_prompt(p_kind, v_hint, v_ctx)),
        jsonb_build_object('inline_data', jsonb_build_object('mime_type', p_mime, 'data', regexp_replace(p_data, '\s', '', 'g')))))),
    'generationConfig', jsonb_build_object('responseMimeType', 'application/json', 'temperature', 0.1));
  begin
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 90000)' into v_req
      using 'https://generativelanguage.googleapis.com/v1beta/models/' || v_model || ':generateContent', v_body,
            jsonb_build_object('Content-Type', 'application/json', 'x-goog-api-key', v_key);
  exception when undefined_function then   -- an older pg_net without the timeout argument
    execute 'select net.http_post(url := $1, body := $2, headers := $3)' into v_req
      using 'https://generativelanguage.googleapis.com/v1beta/models/' || v_model || ':generateContent', v_body,
            jsonb_build_object('Content-Type', 'application/json', 'x-goog-api-key', v_key);
  end;
  insert into public.sys_ai_jobs (email, kind, hint, model, request_id, bytes) values (v_me, p_kind, v_hint, v_model, v_req, length(p_data))
  returning id into v_id;
  return json_build_object('job', v_id, 'left_today', v_lim_u - v_used - 1);
end;
$$;
revoke execute on function public.sys_ai_start(text, text, text, text) from public, anon;
grant execute on function public.sys_ai_start(text, text, text, text) to authenticated;

-- the page asks every ~1.5s. pending -> done (result = the JSON Gemini returned) | error.
create or replace function public.sys_ai_result(p_job uuid)
returns json language plpgsql volatile security definer set search_path = '' as $$
declare
  j      public.sys_ai_jobs;
  r      record;
  v_txt  text;
  v_res  jsonb;
  v_err  text;
begin
  select * into j from public.sys_ai_jobs x where x.id = p_job and x.email = public.sys_my_email() for update;
  if not found then raise exception 'not allowed'; end if;
  if j.status <> 'pending' then return json_build_object('status', j.status, 'result', j.result, 'error', j.error, 'kind', j.kind); end if;
  begin
    execute 'select status_code, content, timed_out, error_msg from net._http_response where id = $1' into r using j.request_id;
  exception when others then r := null;
  end;
  if r is null or (r.status_code is null and not coalesce(r.timed_out, false) and r.error_msg is null) then
    if j.created_at < now() - interval '2 minutes' then
      update public.sys_ai_jobs set status = 'error', error = 'timeout', finished_at = now() where id = j.id;
      return json_build_object('status', 'error', 'error', 'timeout', 'kind', j.kind);
    end if;
    return json_build_object('status', 'pending', 'kind', j.kind);
  end if;
  if coalesce(r.timed_out, false) or r.error_msg is not null then
    v_err := 'network: ' || coalesce(r.error_msg, 'timeout');
  elsif r.status_code <> 200 then
    begin v_err := 'gemini ' || r.status_code || ': ' || coalesce(r.content::jsonb #>> '{error,message}', left(r.content, 300));
    exception when others then v_err := 'gemini ' || r.status_code; end;
  else
    begin
      -- every text part of the first answer (thinking parts are skipped), then strip ```json fences if the model added them
      select string_agg(p ->> 'text', '' order by o) into v_txt
        from jsonb_array_elements(r.content::jsonb #> '{candidates,0,content,parts}') with ordinality as t(p, o)
       where p ? 'text' and coalesce((p ->> 'thought')::boolean, false) = false;
      v_txt := btrim(regexp_replace(regexp_replace(coalesce(v_txt, ''), '^\s*```(json)?', ''), '```\s*$', ''));
      v_res := v_txt::jsonb;
      if jsonb_typeof(v_res) <> 'object' then raise exception 'not an object'; end if;
    exception when others then v_err := 'unreadable answer';
    end;
  end if;
  if v_err is not null then
    update public.sys_ai_jobs set status = 'error', error = left(v_err, 500), finished_at = now() where id = j.id;
    return json_build_object('status', 'error', 'error', left(v_err, 500), 'kind', j.kind);
  end if;
  update public.sys_ai_jobs set status = 'done', result = v_res, finished_at = now() where id = j.id;
  return json_build_object('status', 'done', 'result', v_res, 'kind', j.kind);
end;
$$;
revoke execute on function public.sys_ai_result(uuid) from public, anon;
grant execute on function public.sys_ai_result(uuid) to authenticated;

-- what the buttons need to know: may I use it, is it set up, how many left today
create or replace function public.sys_ai_usage()
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_me  text := public.sys_my_email();
  v_day timestamptz := ((now() at time zone 'Africa/Cairo')::date)::timestamp at time zone 'Africa/Cairo';
  v_lim int := public.sys_ai_cfg('ai_daily_limit_user', '40')::int;
begin
  if v_me = '' then raise exception 'not signed in'; end if;
  return json_build_object('invoice', public.sys_ai_can('invoice'), 'voice', public.sys_ai_can('voice'),
    'ready', public.sys_ai_cfg('gemini_api_key', null) is not null and to_regproc('net.http_post') is not null,
    'limit', v_lim, 'used', (select count(*) from public.sys_ai_jobs j where j.email = v_me and j.created_at >= v_day));
end;
$$;
revoke execute on function public.sys_ai_usage() from public, anon;
grant execute on function public.sys_ai_usage() to authenticated;

-- =====================================================================================
-- 3) the invoice photo stays with the purchase
-- =====================================================================================
create or replace function public.sys_purchase_doc_add(p_purchase uuid, p_image text, p_ai_job uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_co text;
  v_id uuid;
begin
  select p.company into v_co from public.sys_purchases p where p.id = p_purchase;
  if v_co is null then raise exception 'purchase not found'; end if;
  if public.sys_lvl(v_co, 'purchasing') < 2 then raise exception 'not allowed'; end if;
  if coalesce(p_image, '') not like 'data:image/%' or length(p_image) > 2000000 then raise exception 'bad file'; end if;
  insert into public.sys_purchase_docs (purchase_id, image, ai_job, created_by)
  values (p_purchase, p_image, (select j.id from public.sys_ai_jobs j where j.id = p_ai_job and j.email = public.sys_my_email()), public.sys_my_email())
  returning id into v_id;
  perform public.sys_log('purchase.doc', v_co, p_purchase::text, jsonb_build_object('summary', 'صورة فاتورة اتحفظت على ' ||
    coalesce((select p.number from public.sys_purchases p where p.id = p_purchase), ''), 'ai_job', p_ai_job));
  return v_id;
end;
$$;
revoke execute on function public.sys_purchase_doc_add(uuid, text, uuid) from public, anon;
grant execute on function public.sys_purchase_doc_add(uuid, text, uuid) to authenticated;

create or replace function public.sys_purchase_docs(p_purchase uuid)
returns json language plpgsql stable security definer set search_path = '' as $$
declare v_co text;
begin
  select p.company into v_co from public.sys_purchases p where p.id = p_purchase;
  if v_co is null then raise exception 'purchase not found'; end if;
  if public.sys_lvl(v_co, 'purchasing') < 1 then raise exception 'not allowed'; end if;
  return coalesce((select json_agg(json_build_object('id', d.id, 'image', d.image, 'by_name', public.sys_name_of(d.created_by), 'at', d.created_at,
                     'from_ai', d.ai_job is not null) order by d.created_at)
                     from public.sys_purchase_docs d where d.purchase_id = p_purchase), '[]'::json);
end;
$$;
revoke execute on function public.sys_purchase_docs(uuid) from public, anon;
grant execute on function public.sys_purchase_docs(uuid) to authenticated;

-- =====================================================================================
-- 4) money: movements on an account (finance_viewers only)
-- =====================================================================================
create or replace function public.sys_balance_move_add(p_balance uuid, p_amount numeric, p_note text, p_source text default 'manual', p_ai_job uuid default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_me    text := public.sys_my_email();
  v_b     public.sys_balances;
  v_after numeric;
  v_note  text := btrim(coalesce(p_note, ''));
  v_src   text := case when p_source = 'voice' then 'voice' else 'manual' end;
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

-- same as 119 + 'moves' (the last 20 movements)
create or replace function public.sys_balances_get()
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.sys_finance_can() then raise exception 'not allowed'; end if;
  return json_build_object(
    'accounts', coalesce((select json_agg(json_build_object('id', b.id, 'account', b.account, 'amount', b.amount, 'as_of', b.as_of,
                  'source', b.source, 'updated_by', b.updated_by, 'updated_by_name', case when b.updated_by is null then null else public.sys_name_of(b.updated_by) end,
                  'updated_at', b.updated_at) order by b.sort_order, b.created_at) from public.sys_balances b), '[]'::json),
    'total', (select sum(b.amount) from public.sys_balances b),
    'missing', (select count(*) from public.sys_balances b where b.amount is null),
    'last_updated', (select max(b.updated_at) from public.sys_balances b),
    'viewers', coalesce((select json_agg(json_build_object('email', lower(btrim(e)), 'name', public.sys_name_of(lower(btrim(e)))))
                  from public.sys_config c, unnest(string_to_array(c.value, ',')) as e where c.key = 'finance_viewers' and btrim(e) <> ''), '[]'::json),
    'history', coalesce((select json_agg(h.j) from (select json_build_object('account', l.account, 'amount', l.amount, 'as_of', l.as_of,
                  'source', l.source, 'by_name', public.sys_name_of(l.by_email), 'at', l.at) as j
                  from public.sys_balance_log l order by l.at desc, l.id desc limit 12) h), '[]'::json),
    'moves', coalesce((select json_agg(m.j) from (select json_build_object('id', x.id, 'account', b.account, 'amount', x.amount, 'note', x.note,
                  'after', x.amount_after, 'source', x.source, 'by_name', public.sys_name_of(x.by_email), 'at', x.at) as j
                  from public.sys_balance_moves x join public.sys_balances b on b.id = x.balance_id order by x.at desc, x.id desc limit 20) m), '[]'::json));
end;
$$;
revoke execute on function public.sys_balances_get() from public, anon;
grant execute on function public.sys_balances_get() to authenticated;

commit;
