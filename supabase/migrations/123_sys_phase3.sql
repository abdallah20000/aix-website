-- =====================================================================================
-- 123 — «نظام الشركة» (AIX) — المرحلة 3: داشبورد أنظم + متبقي قفل الـ CRM + «اربط بحساب قديم»
-- لم يُنفّذ — الـ CEO يضغط Run بنفسه | NOT RUN YET.
--
-- المشروع: Supabase بتاع AIX  (ref: xenrnhgxwhujyvtpwmsk)
-- SQL Editor: https://supabase.com/dashboard/project/xenrnhgxwhujyvtpwmsk/sql/new
-- الترتيب: بعد 122 (122_sys_ai_capture — المرحلة 4)، أو بعد 121 لو المرحلة 4 لسه ما اتدمجتش. الصق الملف كله، Run. آمن لو اتشغّل مرتين (transaction واحدة).
--
-- جدول جديد واحد: sys_names (اسم لكل إيميل — عشان السيستم يضيف/يعدّل أسامي الفريق من غير ما يضيف صفوف في team_members).
-- مفيش ALTER / DROP لأي جدول قديم. مفيش أي insert داتا (غير صف الأودِت وقت الاستخدام).
--
-- (1) sys_dash(p_who): أرقام الداشبورد الجديد. الأدمن يقدر يبعت إيميل موظف ويشوف أرقامه هو؛ غير الأدمن دايماً أرقامه هو بس.
--     (sys_dashboard بتاعة 119 لسه موجودة زي ما هي — مش مستخدمة في الواجهة الجديدة.)
-- (2) متبقي قفل الـ CRM — كله على نفس الجداول القديمة:
--     * مهام العملاء التلقائية (public.tasks): sys_crm_tasks (قايمة) + sys_crm_task_done (قفل بنموذج المكالمة/المعاينة).
--       القفل بينده دالة الـ CRM القديمة complete_task زي ما هي — هي اللي بتغيّر حالة العميل وبتعمل المهمة الجاية.
--       منطق complete_task نفسه = مش موجود في الريبو، فمفيش حاجة منه اتكتبت هنا من جديد.
--     * sys_crm_task_close: قفل يدوي للأنواع اللي مالهاش نموذج (معاينة، تجهيز عرض، تحصيل، تحديد تركيب) — بيقفل المهمة بس
--       (status/done_at/done_by) ومش بيعمل مهمة جاية. الصف القديم بيتكتب في sys_audit.
--     * sys_crm_interaction: تسجيل مكالمة/معاينة على عميل من غير مهمة (صف في interactions + بيانات التأهيل على العميل).
--     * القرارات المعلّقة: sys_decisions_list + sys_decide (بينده دالة الـ CRM القديمة decide زي ما هي).
--     * إعدادات الأسعار (app_settings: سعر حر / خصم حر): sys_price_settings_get / sys_price_settings_set — أدمن بس.
--     * أسامي الفريق: sys_team_save (يكتب في sys_names، ويحدّث team_members.name لو الإيميل موجود هناك). sys_name_of و
--       sys_crm_owner_email بقوا يقروا sys_names كمان.
--     (الجرد والتحويل وسجل الحركات: دوالهم موجودة من 114 — المرحلة دي ضافت الشاشات بس.)
-- (3) «اربط بحساب قديم»: sys_relink_candidates + sys_relink — أدمن بس. بينقل للإيميل الجديد:
--     team_members.email، leads.created_by، leads.assigned_to (لو مكتوب بالإيميل)، quotations.created_by، tasks.assigned_to (المفتوحة).
--     سجل المتابعات والمكالمات القديم (done_by) ما بيتلمسش — الاسم بيفضل ظاهر عليه عن طريق sys_names.
--     كل id اتغيّر + الإيميل القديم بيتكتبوا في sys_audit (action = identity.relink) عشان يترجّع بالإيد لو لزم.
--
-- أرقام مش معروفة: أنواع أعمدة public.tasks / interactions / decisions الفعلية = مش موجود (الدوال بتتعامل بالنص ومن غير افتراض نوع).
--
-- UNDO (يدوي بس):
--   drop function if exists public.sys_dash(text), public.sys_crm_tasks(text), public.sys_crm_task_done(text, jsonb),
--     public.sys_crm_task_close(text, text), public.sys_crm_interaction(text, jsonb), public.sys_decisions_list(),
--     public.sys_decide(text, text, text), public.sys_price_settings_get(), public.sys_price_settings_set(boolean, boolean),
--     public.sys_team_save(text, text), public.sys_relink_candidates(), public.sys_relink(text, text, text);
--   (sys_name_of و sys_crm_owner_email يرجعوا لنسختهم لو شغّلت 114 و117 تاني، وبعدها: drop table if exists public.sys_names;)
-- =====================================================================================

begin;

-- =====================================================================================
-- 1) أسامي الفريق
-- =====================================================================================
create table if not exists public.sys_names (
  email      text primary key check (email = lower(email)),
  name       text not null check (btrim(name) <> ''),
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.sys_names enable row level security;
revoke all on public.sys_names from anon, authenticated;

-- display name: the system's own list first, then the old team list, then the first part of the email
create or replace function public.sys_name_of(p_email text)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select n.name from public.sys_names n where n.email = lower(btrim(p_email))),
    (select nullif(btrim(t.name::text), '') from public.team_members t
      where lower(btrim(t.email::text)) = lower(btrim(p_email)) limit 1),
    split_part(coalesce(p_email, ''), '@', 1));
$$;
revoke execute on function public.sys_name_of(text) from public, anon, authenticated;

-- same as 117, plus: a name that is not in team_members is looked up in sys_names
create or replace function public.sys_crm_owner_email(p_who text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v text := btrim(coalesce(p_who, ''));
  v_e text;
  v_n int;
begin
  if v = '' then return null; end if;
  if position('@' in v) > 0 then return lower(v); end if;
  select min(lower(btrim(t.email::text))), count(distinct lower(btrim(t.email::text))) into v_e, v_n
    from public.team_members t where btrim(t.name::text) = v and coalesce(btrim(t.email::text), '') <> '';
  if v_n = 1 then return v_e; end if;
  if v_n = 0 then
    select min(n.email), count(*) into v_e, v_n from public.sys_names n where btrim(n.name) = v;
    if v_n = 1 then return v_e; end if;
  end if;
  return null;
end;
$$;
revoke execute on function public.sys_crm_owner_email(text) from public, anon, authenticated;

create or replace function public.sys_team_save(p_email text, p_name text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_e    text := lower(btrim(coalesce(p_email, '')));
  v_name text := btrim(coalesce(p_name, ''));
  v_old  text;
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  if v_e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'bad email'; end if;
  if v_name = '' or length(v_name) > 80 then raise exception 'name required'; end if;
  v_old := public.sys_name_of(v_e);
  insert into public.sys_names (email, name, updated_by) values (v_e, v_name, public.sys_my_email())
  on conflict (email) do update set name = excluded.name, updated_by = excluded.updated_by, updated_at = now();
  update public.team_members t set name = v_name where lower(btrim(t.email::text)) = v_e;
  perform public.sys_log('team.name', null, v_e, jsonb_build_object('summary', v_e || ': الاسم بقى «' || v_name || '»', 'before', v_old));
end;
$$;
revoke execute on function public.sys_team_save(text, text) from public, anon;
grant execute on function public.sys_team_save(text, text) to authenticated;

-- =====================================================================================
-- 2) «اربط بحساب قديم»
-- =====================================================================================
create or replace function public.sys_relink_candidates()
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  return coalesce((select json_agg(x.j order by x.acc, x.nm) from (
    select btrim(t.name::text) as nm, exists (select 1 from auth.users u where lower(u.email) = lower(btrim(t.email::text))) as acc,
           json_build_object('name', btrim(t.name::text), 'email', nullif(lower(btrim(coalesce(t.email::text, ''))), ''),
             'has_account', exists (select 1 from auth.users u where lower(u.email) = lower(btrim(t.email::text))),
             'leads', (select count(*) from public.leads l
                        where (coalesce(btrim(t.email::text), '') <> '' and (lower(btrim(coalesce(l.created_by::text, ''))) = lower(btrim(t.email::text))
                               or lower(btrim(coalesce(l.assigned_to::text, ''))) = lower(btrim(t.email::text))))
                           or btrim(coalesce(l.assigned_to::text, '')) = btrim(t.name::text)),
             'quotations', (select count(*) from public.quotations q where coalesce(btrim(t.email::text), '') <> ''
                             and lower(btrim(coalesce(q.created_by::text, ''))) = lower(btrim(t.email::text)))) as j
      from public.team_members t where coalesce(btrim(t.name::text), '') <> '') x), '[]'::json);
end;
$$;
revoke execute on function public.sys_relink_candidates() from public, anon;
grant execute on function public.sys_relink_candidates() to authenticated;

-- p_name + p_old_email pick exactly one row of team_members (p_old_email null/'' = the row has no email)
create or replace function public.sys_relink(p_new_email text, p_name text, p_old_email text default null)
returns json language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_new  text := lower(btrim(coalesce(p_new_email, '')));
  v_old  text := lower(btrim(coalesce(p_old_email, '')));
  v_name text := btrim(coalesce(p_name, ''));
  v_n    int;
  v_other text;
  v_lc   text[] := '{}';
  v_la   text[] := '{}';
  v_q    text[] := '{}';
  v_t    text[] := '{}';
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  if v_new !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'bad email'; end if;
  if not exists (select 1 from auth.users u where lower(u.email) = v_new) then raise exception 'no account with this email'; end if;
  if v_old = v_new then raise exception 'already linked'; end if;
  select count(*) into v_n from public.team_members t
   where btrim(t.name::text) = v_name and lower(btrim(coalesce(t.email::text, ''))) = v_old;
  if v_n <> 1 then raise exception 'team member not found'; end if;
  select btrim(t.name::text) into v_other from public.team_members t where lower(btrim(coalesce(t.email::text, ''))) = v_new limit 1;
  if v_other is not null then raise exception 'email already linked: %', v_other; end if;

  if v_old <> '' then
    with u as (update public.leads l set created_by = v_new where lower(btrim(coalesce(l.created_by::text, ''))) = v_old returning l.id::text)
      select coalesce(array_agg(id), '{}') into v_lc from u;
    with u as (update public.leads l set assigned_to = v_new where lower(btrim(coalesce(l.assigned_to::text, ''))) = v_old returning l.id::text)
      select coalesce(array_agg(id), '{}') into v_la from u;
    with u as (update public.quotations q set created_by = v_new where lower(btrim(coalesce(q.created_by::text, ''))) = v_old returning q.id::text)
      select coalesce(array_agg(id), '{}') into v_q from u;
    with u as (update public.tasks t set assigned_to = v_new where t.status::text = 'open' and lower(btrim(coalesce(t.assigned_to::text, ''))) = v_old returning t.id::text)
      select coalesce(array_agg(id), '{}') into v_t from u;
    -- the old email keeps showing the person's name on old follow-ups / calls (those rows are not touched)
    insert into public.sys_names (email, name, updated_by) values (v_old, v_name, public.sys_my_email()) on conflict (email) do nothing;
  end if;
  update public.team_members t set email = v_new
   where btrim(t.name::text) = v_name and lower(btrim(coalesce(t.email::text, ''))) = v_old;

  v_n := (select count(distinct x) from unnest(v_lc || v_la) x);   -- a lead can match on both columns: count it once
  perform public.sys_log('identity.relink', null, v_new, jsonb_build_object(
    'summary', v_new || ' اتربط بحساب «' || v_name || '» القديم' || case when v_old <> '' then ' (' || v_old || ')' else '' end
               || ' — ' || v_n || ' عميل، ' || cardinality(v_q) || ' عرض، ' || cardinality(v_t) || ' مهمة',
    'name', v_name, 'old_email', nullif(v_old, ''), 'new_email', v_new,
    'leads_created_by', to_jsonb(v_lc), 'leads_assigned_to', to_jsonb(v_la), 'quotations_created_by', to_jsonb(v_q), 'tasks_assigned_to', to_jsonb(v_t)));
  perform public.sys_notify('aix', array[v_new], public.sys_my_email(), 'identity.relink', 'داتاك القديمة اتربطت بحسابك — AIX',
    'عملاءك وعروضك القديمة بقت ظاهرة عندك', jsonb_build_object('route', 'clients'));
  return json_build_object('name', v_name, 'leads', v_n, 'quotations', cardinality(v_q), 'tasks', cardinality(v_t));
end;
$$;
revoke execute on function public.sys_relink(text, text, text) from public, anon;
grant execute on function public.sys_relink(text, text, text) to authenticated;

-- =====================================================================================
-- 3) مهام العملاء التلقائية (public.tasks) + نموذج المكالمة/المعاينة
-- =====================================================================================
-- p_who: null = mine | (admin) 'all' or an email
create or replace function public.sys_crm_tasks(p_who text default null)
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_lv  int := public.sys_crm_level();
  v_me  text := public.sys_my_email();
  v_who text := nullif(lower(btrim(coalesce(p_who, ''))), '');
begin
  if v_lv = 0 then raise exception 'not allowed'; end if;
  if v_lv < 9 then v_who := null; end if;
  return coalesce((select json_agg(x.j order by x.due nulls last) from (
    select t.due_at as due, json_build_object('id', t.id::text, 'type', t.type, 'title', t.title, 'instructions', to_jsonb(t) ->> 'instructions',
             'due_at', t.due_at, 'assigned_to', public.sys_crm_owner_email(t.assigned_to::text),
             'assigned_name', coalesce(public.sys_name_of(public.sys_crm_owner_email(t.assigned_to::text)), t.assigned_to::text),
             'mine', public.sys_crm_owner_email(t.assigned_to::text) = v_me,
             'lead', case when l.id is null then null else json_build_object('id', l.id::text, 'name', l.name, 'phone', l.phone,
                       'area', l.area, 'status', l.status, 'unit_type', to_jsonb(l) -> 'unit_type', 'unit_stage', to_jsonb(l) -> 'unit_stage',
                       'needs', to_jsonb(l) -> 'needs', 'budget_band', to_jsonb(l) -> 'budget_band') end) as j
      from public.tasks t left join public.leads l on l.id::text = t.lead_id::text
     where t.status::text = 'open'
       and case when v_who = 'all' then true else public.sys_crm_owner_email(t.assigned_to::text) = coalesce(v_who, v_me) end
     order by t.due_at nulls last limit 500) x), '[]'::json);
end;
$$;
revoke execute on function public.sys_crm_tasks(text) from public, anon;
grant execute on function public.sys_crm_tasks(text) to authenticated;

-- close a task with the call / visit form. The old CRM's complete_task does the work (lead status, next task, interaction row).
-- p: {channel, outcome, note, next_at, lost_reason, area, unit_type, unit_stage, budget_band, needs[]}
create or replace function public.sys_crm_task_done(p_task text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_lv  int := public.sys_crm_level();
  v_t   record;
  v_res jsonb;
begin
  if v_lv < 2 then raise exception 'not allowed'; end if;
  select t.title::text as title, t.status::text as status, public.sys_crm_owner_email(t.assigned_to::text) as owner, t.lead_id::text as lead
    into v_t from public.tasks t where t.id::text = p_task;
  if not found then raise exception 'task not found'; end if;
  if v_t.status <> 'open' then raise exception 'task is closed'; end if;
  if not (v_lv = 9 or v_t.owner = public.sys_my_email()) then raise exception 'not allowed'; end if;
  if coalesce(p ->> 'channel', '') = '' or coalesce(p ->> 'outcome', '') = '' then raise exception 'channel and outcome required'; end if;
  if length(btrim(coalesce(p ->> 'note', ''))) < 3 then raise exception 'note required'; end if;
  begin
    execute format('select to_jsonb(public.complete_task(p_task => %L, p => %L))', p_task, p::text) into v_res;
  exception when others then
    raise exception 'old crm refused: %', sqlerrm;
  end;
  perform public.sys_log('crm.task.done', 'aix', p_task, jsonb_build_object(
    'summary', 'قفل مهمة «' || coalesce(v_t.title, '') || '»', 'lead', v_t.lead, 'form', p, 'result', v_res));
  return v_res;
end;
$$;
revoke execute on function public.sys_crm_task_done(text, jsonb) from public, anon;
grant execute on function public.sys_crm_task_done(text, jsonb) to authenticated;

-- manual close for the types that have no form (do_visit, prepare_quote, collect_payment, schedule_install); admins: any type.
-- Only closes the task (status / done_at / done_by). It does NOT create a next task.
create or replace function public.sys_crm_task_close(p_task text, p_note text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_lv  int := public.sys_crm_level();
  v_me  text := public.sys_my_email();
  v_old jsonb;
begin
  if v_lv < 2 then raise exception 'not allowed'; end if;
  select to_jsonb(t) into v_old from public.tasks t where t.id::text = p_task for update;
  if v_old is null then raise exception 'task not found'; end if;
  if v_old ->> 'status' <> 'open' then raise exception 'task is closed'; end if;
  if not (v_lv = 9 or public.sys_crm_owner_email(v_old ->> 'assigned_to') = v_me) then raise exception 'not allowed'; end if;
  if v_lv < 9 and (v_old ->> 'type') in ('first_call','follow_up','schedule_visit','quote_follow_up') then raise exception 'use the call form'; end if;
  if length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'note required'; end if;
  update public.tasks t set status = 'done', done_at = now(), done_by = v_me where t.id::text = p_task;
  perform public.sys_log('crm.task.close', 'aix', p_task, jsonb_build_object(
    'summary', 'قفل يدوي لمهمة «' || coalesce(v_old ->> 'title', '') || '» — ' || btrim(p_note), 'before', v_old, 'note', btrim(p_note)));
end;
$$;
revoke execute on function public.sys_crm_task_close(text, text) from public, anon;
grant execute on function public.sys_crm_task_close(text, text) to authenticated;

-- a call / visit on a client with no task behind it: one row in interactions + what we learned about the client.
-- Only columns that really exist in the old tables are written. The client's status is not changed here.
create or replace function public.sys_crm_interaction(p_lead text, p jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_lv   int := public.sys_crm_level();
  v_me   text := public.sys_my_email();
  v_l    record;
  v_row  jsonb;
  v_cols text;
  k      text;
  v_next text := nullif(p ->> 'next_at', '');
begin
  if v_lv < 2 then raise exception 'not allowed'; end if;
  select l.name::text as name, public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text) as ok
    into v_l from public.leads l where l.id::text = p_lead;
  if not found then raise exception 'lead not found'; end if;
  if not v_l.ok then raise exception 'not allowed'; end if;
  if coalesce(p ->> 'channel', '') not in ('call','whatsapp','visit','email') then raise exception 'channel and outcome required'; end if;
  if coalesce(p ->> 'outcome', '') not in ('interested','wants_visit','thinking','not_interested','not_now','no_answer') then raise exception 'channel and outcome required'; end if;
  if length(btrim(coalesce(p ->> 'note', ''))) < 3 then raise exception 'note required'; end if;

  v_row := jsonb_build_object('lead_id', p_lead, 'channel', p ->> 'channel', 'outcome', p ->> 'outcome', 'note', btrim(p ->> 'note'),
                              'next_at', v_next, 'done_by', v_me, 'lost_reason', nullif(p ->> 'lost_reason', ''));
  select string_agg(quote_ident(c.column_name), ', ') into v_cols from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'interactions'
     and c.column_name in ('lead_id','channel','outcome','note','next_at','done_by','lost_reason') and (v_row ->> c.column_name) is not null;
  execute format('insert into public.interactions (%s) select %s from jsonb_populate_record(null::public.interactions, $1)', v_cols, v_cols) using v_row;

  -- what we learned about the client (only keys that were sent, only columns the leads table has)
  for k in select c.column_name::text from information_schema.columns c
            where c.table_schema = 'public' and c.table_name = 'leads'
              and c.column_name in ('area','unit_type','unit_stage','budget_band','needs','lost_reason')
              and p ? c.column_name and jsonb_typeof(p -> c.column_name) <> 'null' and (p ->> c.column_name) not in ('', '[]')
  loop
    execute format('update public.leads l set %1$I = (jsonb_populate_record(null::public.leads, $1)).%1$I where l.id::text = $2', k)
      using jsonb_build_object(k, p -> k), p_lead;
  end loop;
  if v_next is not null then
    update public.leads l set next_follow_up = (v_next::timestamptz at time zone 'Africa/Cairo')::date where l.id::text = p_lead;
  end if;
  perform public.sys_log('crm.interaction', 'aix', p_lead, jsonb_build_object(
    'summary', case p ->> 'channel' when 'call' then 'مكالمة' when 'whatsapp' then 'واتساب' when 'visit' then 'زيارة' else 'إيميل' end
               || ' مع «' || coalesce(v_l.name, '') || '»', 'form', p));
end;
$$;
revoke execute on function public.sys_crm_interaction(text, jsonb) from public, anon;
grant execute on function public.sys_crm_interaction(text, jsonb) to authenticated;

-- =====================================================================================
-- 4) القرارات المعلّقة + إعدادات الأسعار (أدمن)
-- =====================================================================================
create or replace function public.sys_decisions_list()
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  return coalesce((select json_agg(to_jsonb(d) || jsonb_build_object('id', d.id::text) order by d.created_at)
                     from public.decisions d where d.status::text = 'pending'), '[]'::json);
end;
$$;
revoke execute on function public.sys_decisions_list() from public, anon;
grant execute on function public.sys_decisions_list() to authenticated;

create or replace function public.sys_decide(p_id text, p_choice text, p_comment text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_title text;
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  select d.title::text into v_title from public.decisions d where d.id::text = p_id and d.status::text = 'pending';
  if not found then raise exception 'decision not found'; end if;
  if coalesce(p_choice, '') = '' then raise exception 'choice required'; end if;
  begin
    execute format('select public.decide(p_decision => %L, p_choice => %L, p_comment => %L)', p_id, p_choice, nullif(btrim(coalesce(p_comment, '')), ''));
  exception when others then
    raise exception 'old crm refused: %', sqlerrm;
  end;
  perform public.sys_log('crm.decision', 'aix', p_id, jsonb_build_object(
    'summary', 'قرار «' || coalesce(v_title, '') || '»: ' || split_part(p_choice, '|', 1), 'choice', p_choice, 'comment', p_comment));
end;
$$;
revoke execute on function public.sys_decide(text, text, text) from public, anon;
grant execute on function public.sys_decide(text, text, text) to authenticated;

create or replace function public.sys_price_settings_get()
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  return (select json_build_object('free_price', coalesce(s.free_price, false), 'free_discount', coalesce(s.free_discount, false))
            from public.app_settings s where s.id = 1);
end;
$$;
revoke execute on function public.sys_price_settings_get() from public, anon;
grant execute on function public.sys_price_settings_get() to authenticated;

-- null = leave that switch as it is
create or replace function public.sys_price_settings_set(p_free_price boolean default null, p_free_discount boolean default null)
returns json language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_old jsonb;
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  select jsonb_build_object('free_price', s.free_price, 'free_discount', s.free_discount) into v_old from public.app_settings s where s.id = 1 for update;
  if v_old is null then raise exception 'settings row not found'; end if;
  update public.app_settings s set free_price = coalesce(p_free_price, s.free_price), free_discount = coalesce(p_free_discount, s.free_discount),
         updated_at = now() where s.id = 1;
  perform public.sys_log('crm.settings', 'aix', 'app_settings', jsonb_build_object(
    'summary', 'إعدادات الأسعار: ' || concat_ws('، ',
        case when p_free_price is not null then 'السعر الحر ' || case when p_free_price then 'اتفتح' else 'اتقفل' end end,
        case when p_free_discount is not null then 'الخصم الحر ' || case when p_free_discount then 'اتفتح' else 'اتقفل' end end),
    'before', v_old));
  return public.sys_price_settings_get();
end;
$$;
revoke execute on function public.sys_price_settings_set(boolean, boolean) from public, anon;
grant execute on function public.sys_price_settings_set(boolean, boolean) to authenticated;

-- =====================================================================================
-- 5) الداشبورد الجديد
-- =====================================================================================
-- p_who (admin only): an email = that person's numbers; null = everything. Others always get their own numbers.
-- A section is null when the caller has no permission for it. No account balances here (they have their own function).
create or replace function public.sys_dash(p_who text default null)
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_me    text := public.sys_my_email();
  v_admin boolean;
  v_who   text := nullif(lower(btrim(coalesce(p_who, ''))), '');
  v_eff   text;
  v_all   boolean;
  v_sales int;
  v_inst  int;
  v_today text := to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD');
  v_month text := to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM');
  v_s json; v_i json; v_p json; v_st json; v_t json;
  v_dec   int;
  v_pcos  text[]; v_icos text[]; v_tcos text[];
  v_people json;
begin
  if v_me = '' then raise exception 'not signed in'; end if;
  v_admin := public.sys_is_admin();
  if not v_admin then v_who := null; end if;
  v_eff := coalesce(v_who, v_me);
  v_all := v_admin and v_who is null;
  v_sales := public.sys_crm_level();
  v_inst  := public.sys_lvl('aix', 'installs');
  select coalesce(array_agg(c.id) filter (where public.sys_can(c.id, 'purchasing', 'view')), '{}'),
         coalesce(array_agg(c.id) filter (where public.sys_can(c.id, 'inventory', 'view')), '{}'),
         coalesce(array_agg(c.id) filter (where public.sys_can(c.id, 'tasks', 'view')), '{}')
    into v_pcos, v_icos, v_tcos from public.sys_companies c where c.active;

  if v_sales > 0 then
    with ld as (
      select l.id::text as id, l.status::text as st, l.next_follow_up::text as nf,
             (public.sys_crm_owner_email(l.assigned_to::text) is null and nullif(btrim(coalesce(l.created_by::text, '')), '') is null) as orphan,
             (lower(btrim(coalesce(l.created_by::text, ''))) = v_eff or public.sys_crm_owner_email(l.assigned_to::text) = v_eff) as mine
        from public.leads l
    ), my as (select * from ld where v_all or mine),
    q as (
      select q.id::text as id, q.status::text as st, coalesce(q.total, 0)::numeric as total
        from public.quotations q
       where v_all or lower(coalesce(q.created_by::text, '')) = v_eff or q.lead_id::text in (select id from ld where mine)
    ), o as (
      select o.id, o.total, o.paid, o.created_at from public.sys_sales_orders o
       where o.status <> 'cancelled'
         and (v_all or (v_sales >= 3 and v_who is null) or lower(coalesce(o.created_by, '')) = v_eff or o.lead_id in (select id from ld where mine))
    ), ct as (
      select t.due_at from public.tasks t
       where t.status::text = 'open' and (v_all or public.sys_crm_owner_email(t.assigned_to::text) = v_eff)
    )
    select json_build_object(
      'clients', (select count(*) from my), 'clients_open', (select count(*) from my where st not in ('won','lost')),
      'won', (select count(*) from my where st = 'won'),
      'fu_today', (select count(*) from my where st not in ('won','lost') and nf = v_today),
      'fu_late', (select count(*) from my where st not in ('won','lost') and nf < v_today),
      'unassigned', case when v_all then (select count(*) from ld where orphan) else null end,
      'crm_tasks', (select count(*) from ct),
      'crm_tasks_late', (select count(*) from ct where due_at < now()),
      'crm_tasks_today', (select count(*) from ct where due_at >= now() and to_char(due_at at time zone 'Africa/Cairo', 'YYYY-MM-DD') = v_today),
      'quotes_open', (select count(*) from q where st in ('draft','sent')),
      'quotes_value', (select coalesce(sum(total), 0) from q where st in ('draft','sent')),
      'quotes_sent', (select count(*) from q where st = 'sent'), 'quotes_draft', (select count(*) from q where st = 'draft'),
      'accepted_no_sale', (select count(*) from q where st = 'accepted' and not exists (select 1 from public.sys_sales_orders x where x.quotation_id = q.id)),
      'discount_pending', case when v_sales >= 3 and v_who is null
                               then (select count(*) from public.quotations x where x.discount_status::text = 'pending' and x.status::text = 'draft') else null end,
      'sales', (select count(*) from o), 'sales_total', (select coalesce(sum(total), 0) from o), 'paid', (select coalesce(sum(paid), 0) from o),
      'due', (select coalesce(sum(total - paid), 0) from o), 'due_count', (select count(*) from o where total > paid),
      'month_sales', (select coalesce(sum(total), 0) from o where to_char(o.created_at at time zone 'Africa/Cairo', 'YYYY-MM') = v_month),
      'month_collected', (select coalesce(sum(p.amount), 0) from public.sys_sales_payments p join o on o.id = p.order_id where to_char(p.paid_on, 'YYYY-MM') = v_month)
    ) into v_s;
  end if;

  if v_inst > 0 then
    select json_build_object(
      'pending', count(*) filter (where i.status::text = 'pending'), 'in_progress', count(*) filter (where i.status::text = 'in_progress'),
      'today', count(*) filter (where i.status::text <> 'cancelled' and i.scheduled_date::text = v_today),
      'late', count(*) filter (where i.status::text in ('pending','in_progress') and i.scheduled_date::text < v_today),
      'no_technician', count(*) filter (where i.status::text in ('pending','in_progress') and coalesce(btrim(i.technician::text), '') = ''))
      into v_i from public.installations i
     where v_who is null or public.sys_crm_owner_email(i.technician::text) = v_who or lower(coalesce(i.created_by::text, '')) = v_who;
  end if;

  if array_length(v_pcos, 1) > 0 then
    select json_build_object(
      'not_received', count(*) filter (where p.received_at is null), 'due', coalesce(sum(p.total - p.paid), 0),
      'due_count', count(*) filter (where p.total > p.paid),
      'month_total', coalesce(sum(p.total) filter (where to_char(p.purchase_date, 'YYYY-MM') = v_month), 0))
      into v_p from public.sys_purchases p
     where p.status = 'open' and p.company = any(v_pcos) and (v_who is null or p.created_by = v_who);
  end if;

  if array_length(v_icos, 1) > 0 then
    with s as (
      select i.name, i.unit, i.min_qty, (select coalesce(sum(st.qty), 0) from public.sys_stock st where st.item_id = i.id) as qty
        from public.sys_items i where i.active and i.company = any(v_icos)
    )
    select json_build_object(
      'items', (select count(*) from s), 'qty', (select coalesce(sum(qty), 0) from s), 'zero', (select count(*) from s where qty = 0),
      'low', (select count(*) from s where min_qty is not null and qty <= min_qty),
      'low_list', coalesce((select json_agg(json_build_object('name', x.name, 'qty', x.qty, 'min_qty', x.min_qty, 'unit', x.unit))
                   from (select * from s where min_qty is not null and qty <= min_qty order by qty, name limit 6) x), '[]'::json),
      'counts_open', (select count(*) from public.sys_counts c where c.status = 'draft' and c.company = any(v_icos))) into v_st;
  end if;

  if array_length(v_tcos, 1) > 0 then
    select json_build_object(
      'open', count(*) filter (where t.assignee = v_eff and t.status in ('new','doing','blocked')),
      'late', count(*) filter (where t.assignee = v_eff and t.status in ('new','doing','blocked') and t.due_at < now()),
      'today', count(*) filter (where t.assignee = v_eff and t.status in ('new','doing','blocked') and t.due_at >= now()
                                and to_char(t.due_at at time zone 'Africa/Cairo', 'YYYY-MM-DD') = v_today),
      'blocked', count(*) filter (where t.assignee = v_eff and t.status = 'blocked'),
      'to_approve', count(*) filter (where t.assigned_by = v_eff and t.status = 'review'),
      'team_late', case when v_all then count(*) filter (where t.status in ('new','doing','blocked') and t.due_at < now()) else null end)
      into v_t from public.sys_tasks t where t.company = any(v_tcos);
  end if;

  if v_all then
    begin
      select count(*) into v_dec from public.decisions d where d.status::text = 'pending';
    exception when others then v_dec := null;
    end;
  end if;
  if v_admin then
    select coalesce(json_agg(json_build_object('email', x.e, 'name', public.sys_name_of(x.e)) order by public.sys_name_of(x.e)), '[]'::json) into v_people
      from (select a.email as e from public.sys_admins a union select p.email from public.sys_permissions p) x;
  end if;

  return json_build_object('name', public.sys_name_of(v_me), 'is_admin', v_admin, 'today', v_today,
    'who', v_who, 'who_name', case when v_who is null then null else public.sys_name_of(v_who) end, 'people', v_people,
    'finance', public.sys_finance_can(),
    'sales', v_s, 'installs', v_i, 'purchases', v_p, 'stock', v_st, 'tasks', v_t, 'decisions', v_dec);
end;
$$;
revoke execute on function public.sys_dash(text) from public, anon;
grant execute on function public.sys_dash(text) to authenticated;

commit;
