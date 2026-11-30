-- 126 — الفويس كان بيفشل بعد 90 ثانية على الحقيقي (network: Timeout of 90000 ms).
-- السبب: الموديل كان بيفكّر (thinking) قبل ما يرد، والطلب كان بيستنى لحد 90 ثانية من غير بديل.
--
-- اللي اتغيّر (كله دوال + جدول جديد sys_ai_sends — ولا جدول قديم ولا داتا قديمة اتلمست):
--   1) كل طلب لـ Gemini بقى فيه generationConfig: responseMimeType = application/json + maxOutputTokens (4096، تتغير من ai_max_tokens)
--      + thinkingConfig بأقل تفكير: موديلات gemini-3 ← thinkingLevel = minimal (الـ pro ← low)، وأي موديل تاني ← thinkingBudget = 0.
--      لو Gemini رفض الـ thinkingConfig (400 فيه كلمة thinking) الطلب بيتبعت تاني لوحده من غيره.
--   2) timeout الطلب 30 ثانية بدل 90 (ai_timeout_ms في sys_config لو حبّيت تغيّره).
--   3) الموديل الافتراضي gemini-flash-latest، ولو عمل timeout الطلب بيتبعت تلقائي لـ gemini-flash-lite-latest
--      (gemini_fallback_model في sys_config لو حبّيت تغيّره). sys_ai_jobs.model بيبقى فيه آخر موديل اتجرّب.
--   4) أي 4xx/5xx بيرجع فورًا (status = error) ومعاه رسالة Gemini نفسها، والـ error في sys_ai_jobs بيقول الموديلات اللي اتجربت.
--
-- sys_ai_sends: نسخة من الطلب (من غير المفتاح) عشان نقدر نعيد إرساله بموديل تاني. بتتمسح أول ما الطلب يخلص أو بعد 15 دقيقة.
--
-- الرجوع (لو احتجت): شغّل 122 ثم 124 تاني (بيرجّعوا الدوال القديمة)، وبعدين:
--   drop function if exists public.sys_ai_post(text, jsonb, boolean), public.sys_ai_gen_config(text, boolean); drop table if exists public.sys_ai_sends;

create table if not exists public.sys_ai_sends (
  job_id    uuid primary key references public.sys_ai_jobs(id) on delete cascade,
  contents  jsonb not null,                    -- {"contents": [...]} بالظبط زي ما اتبعت — من غير المفتاح
  models    text[] not null,                   -- الموديلات اللي اتجربت بالترتيب
  thinking  boolean not null default true,     -- false بعد ما Gemini رفض الـ thinkingConfig
  attempt   int not null default 1,
  sent_at   timestamptz not null default now()
);
alter table public.sys_ai_sends enable row level security;
revoke all on public.sys_ai_sends from anon, authenticated;

-- the smallest thinking each model family accepts, JSON answer, capped length
create or replace function public.sys_ai_gen_config(p_model text, p_thinking boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('responseMimeType', 'application/json', 'temperature', 0.1,
           'maxOutputTokens', coalesce(nullif(public.sys_ai_cfg('ai_max_tokens', '4096'), '')::int, 4096))
      || case when not p_thinking then '{}'::jsonb
              when p_model ~* '^gemini-3' then jsonb_build_object('thinkingConfig', jsonb_build_object('thinkingLevel', case when p_model ~* 'pro' then 'low' else 'minimal' end))
              else jsonb_build_object('thinkingConfig', jsonb_build_object('thinkingBudget', 0)) end;
$$;
revoke execute on function public.sys_ai_gen_config(text, boolean) from public, anon, authenticated;

-- one POST to Gemini through pg_net (30s). p_body = {"contents": [...]}; the key is read here and never stored with the body.
create or replace function public.sys_ai_post(p_model text, p_body jsonb, p_thinking boolean)
returns bigint language plpgsql volatile security definer set search_path = '' as $$
declare
  v_key  text := public.sys_ai_cfg('gemini_api_key', null);
  v_ms   int  := coalesce(nullif(public.sys_ai_cfg('ai_timeout_ms', '30000'), '')::int, 30000);
  v_url  text := 'https://generativelanguage.googleapis.com/v1beta/models/' || p_model || ':generateContent';
  v_body jsonb := p_body || jsonb_build_object('generationConfig', public.sys_ai_gen_config(p_model, p_thinking));
  v_hdr  jsonb;
  v_req  bigint;
begin
  if v_key is null then raise exception 'ai not configured'; end if;
  if p_model !~ '^[A-Za-z0-9._-]+$' then raise exception 'bad model name'; end if;
  v_hdr := jsonb_build_object('Content-Type', 'application/json', 'x-goog-api-key', v_key);
  begin
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := $4)' into v_req using v_url, v_body, v_hdr, v_ms;
  exception when undefined_function then   -- an older pg_net without the timeout argument
    execute 'select net.http_post(url := $1, body := $2, headers := $3)' into v_req using v_url, v_body, v_hdr;
  end;
  return v_req;
end;
$$;
revoke execute on function public.sys_ai_post(text, jsonb, boolean) from public, anon, authenticated;

-- the old invoice / voice entry (122), same checks, new sender
create or replace function public.sys_ai_start(p_kind text, p_mime text, p_data text, p_hint text default null)
returns json language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me     text := public.sys_my_email();
  v_key    text := public.sys_ai_cfg('gemini_api_key', null);
  v_model  text := public.sys_ai_cfg('gemini_model', 'gemini-flash-latest');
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
  delete from public.sys_ai_sends where sent_at < now() - interval '15 minutes';   -- jobs nobody waited for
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
        jsonb_build_object('inline_data', jsonb_build_object('mime_type', p_mime, 'data', regexp_replace(p_data, '\s', '', 'g')))))));
  v_req := public.sys_ai_post(v_model, v_body, true);
  insert into public.sys_ai_jobs (email, kind, hint, model, request_id, bytes) values (v_me, p_kind, v_hint, v_model, v_req, length(p_data))
  returning id into v_id;
  insert into public.sys_ai_sends (job_id, contents, models) values (v_id, v_body, array[v_model]);
  return json_build_object('job', v_id, 'left_today', v_lim_u - v_used - 1);
end;
$$;
revoke execute on function public.sys_ai_start(text, text, text, text) from public, anon;
grant execute on function public.sys_ai_start(text, text, text, text) to authenticated;
-- photo / voice capture (124), same checks, new sender
create or replace function public.sys_ai_capture(p_mode text, p_target text, p_files jsonb)
returns json language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me     text := public.sys_my_email();
  v_key    text := public.sys_ai_cfg('gemini_api_key', null);
  v_model  text := public.sys_ai_cfg('gemini_model', 'gemini-flash-latest');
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
  delete from public.sys_ai_sends where sent_at < now() - interval '15 minutes';   -- jobs nobody waited for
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
        jsonb_build_array(jsonb_build_object('text', public.sys_ai_prompt2(p_mode, p_target, v_allow, v_ctx))) || v_parts)));
  v_req := public.sys_ai_post(v_model, v_body, true);
  insert into public.sys_ai_jobs (email, kind, hint, model, request_id, bytes) values (v_me, p_mode, p_target, v_model, v_req, v_bytes)
  returning id into v_id;
  insert into public.sys_ai_sends (job_id, contents, models) values (v_id, v_body, array[v_model]);
  return json_build_object('job', v_id, 'left_today', v_lim_u - v_used - 1);
end;
$$;
revoke execute on function public.sys_ai_capture(text, text, jsonb) from public, anon;
grant execute on function public.sys_ai_capture(text, text, jsonb) to authenticated;
-- the page asks every ~1.5s. pending -> done | error. A timeout moves to the fallback model once; a 400 about thinking is re-sent without it.
create or replace function public.sys_ai_result(p_job uuid)
returns json language plpgsql volatile security definer set search_path = '' as $$
declare
  j       public.sys_ai_jobs;
  s       public.sys_ai_sends;
  r       record;
  v_txt   text;
  v_res   jsonb;
  v_err   text;
  v_msg   text;
  v_late  boolean := false;
  v_wait  int := coalesce(nullif(public.sys_ai_cfg('ai_timeout_ms', '30000'), '')::int, 30000) / 1000 + 15;
  v_fb    text := public.sys_ai_cfg('gemini_fallback_model', 'gemini-flash-lite-latest');
  v_next  text;
  v_think boolean;
  v_req   bigint;
begin
  select * into j from public.sys_ai_jobs x where x.id = p_job and x.email = public.sys_my_email() for update;
  if not found then raise exception 'not allowed'; end if;
  if j.status <> 'pending' then return json_build_object('status', j.status, 'result', j.result, 'error', j.error, 'kind', j.kind, 'model', j.model); end if;
  select * into s from public.sys_ai_sends x where x.job_id = j.id;
  begin
    execute 'select status_code, content, timed_out, error_msg from net._http_response where id = $1' into r using j.request_id;
  exception when others then r := null;
  end;
  if r is null or (r.status_code is null and not coalesce(r.timed_out, false) and r.error_msg is null) then
    -- no answer yet: pg_net gives up at 30s, so 45s of silence counts as a timeout too
    if coalesce(s.sent_at, j.created_at) > now() - make_interval(secs => v_wait) then
      return json_build_object('status', 'pending', 'kind', j.kind, 'model', j.model, 'attempt', coalesce(s.attempt, 1));
    end if;
    v_late := true; v_err := 'network: no answer in ' || v_wait || 's';
  elsif coalesce(r.timed_out, false) or r.error_msg is not null then
    v_late := true; v_err := 'network: ' || coalesce(r.error_msg, 'timeout');
  elsif r.status_code <> 200 then
    begin v_msg := coalesce(r.content::jsonb #>> '{error,message}', left(r.content, 300));
    exception when others then v_msg := left(coalesce(r.content, ''), 300); end;
    v_err := 'gemini ' || r.status_code || ': ' || coalesce(v_msg, '');
    if r.status_code = 400 and s.job_id is not null and s.thinking and v_msg ~* 'think' then
      v_next := j.model; v_think := false;   -- this model doesn't take our thinkingConfig: same model, without it
    end if;
  else
    begin
      -- every text part of the first answer (thinking parts are skipped), then strip ```json fences if the model added them
      select string_agg(p ->> 'text', '' order by o) into v_txt
        from jsonb_array_elements(r.content::jsonb #> '{candidates,0,content,parts}') with ordinality as t(p, o)
       where p ? 'text' and coalesce((p ->> 'thought')::boolean, false) = false;
      v_txt := btrim(regexp_replace(regexp_replace(coalesce(v_txt, ''), '^\s*```(json)?', ''), '```\s*$', ''));
      v_res := v_txt::jsonb;
      if jsonb_typeof(v_res) <> 'object' then raise exception 'not an object'; end if;
    exception when others then
      v_err := 'unreadable answer';
      begin v_err := v_err || coalesce(' (' || (r.content::jsonb #>> '{candidates,0,finishReason}') || ')', '');
      exception when others then null; end;
    end;
  end if;
  -- slow model -> the fallback model, once
  if v_late and s.job_id is not null and v_fb ~ '^[A-Za-z0-9._-]+$' and not (v_fb = any(s.models)) then
    v_next := v_fb; v_think := s.thinking;
  end if;
  if v_next is not null and s.attempt < 3 then
    begin
      v_req := public.sys_ai_post(v_next, s.contents, v_think);
    exception when others then v_req := null;
    end;
    if v_req is not null then
      update public.sys_ai_sends set models = models || v_next, thinking = v_think, attempt = attempt + 1, sent_at = now() where job_id = j.id;
      update public.sys_ai_jobs set request_id = v_req, model = v_next where id = j.id;
      return json_build_object('status', 'pending', 'kind', j.kind, 'model', v_next, 'attempt', s.attempt + 1,
        'note', case when v_late then 'retry_fallback' else 'retry_no_thinking' end);
    end if;
  end if;
  delete from public.sys_ai_sends where job_id = j.id;
  if v_err is not null then
    if s.job_id is not null then v_err := v_err || ' [' || array_to_string(s.models, ' → ') || ']'; end if;
    update public.sys_ai_jobs set status = 'error', error = left(v_err, 500), finished_at = now() where id = j.id;
    return json_build_object('status', 'error', 'error', left(v_err, 500), 'kind', j.kind, 'model', j.model);
  end if;
  update public.sys_ai_jobs set status = 'done', result = v_res, finished_at = now() where id = j.id;
  return json_build_object('status', 'done', 'result', v_res, 'kind', j.kind, 'model', j.model);
end;
$$;
revoke execute on function public.sys_ai_result(uuid) from public, anon;
grant execute on function public.sys_ai_result(uuid) to authenticated;
