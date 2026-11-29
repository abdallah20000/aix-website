-- =====================================================================================
-- 116 — «نظام الشركة» (AIX) — موديول المهام (رقم 2 بقرار عبدالله، أ-17/أ-18)
-- لم يُنفّذ — عبدالله يضغط Run بنفسه | NOT RUN YET — Abdallah presses Run himself.
--
-- المشروع: Supabase بتاع AIX  (ref: xenrnhgxwhujyvtpwmsk)
-- SQL Editor: https://supabase.com/dashboard/project/xenrnhgxwhujyvtpwmsk/sql/new
-- الترتيب: 114 ← 115 ← 116. لازم 114 و115 يكونوا اتشغّلوا الأول.
--
-- ماذا ينشئ (كله جديد وكله sys_):
--   sys_tasks          المهمة: عنوان، تفاصيل، الشركة، المسؤول، اللي ادّاها، الميعاد، الأولوية، مهمة مهمة (محتاجة موافقة)،
--                      الحالة، سبب الوقوف، صورة إثبات (صورة مضغوطة data:image من الموبايل)
--   sys_task_comments  التعليقات وسجل الحالة لكل مهمة
-- الحالات: new جديدة | doing شغال | blocked واقفة (+سبب) | review مستنية موافقة | done خلصت | cancelled اتراجعت
--   المهمة «المهمة» (important) لو حد غير اللي ادّاها قفلها بتروح review، وما تبقاش done غير بموافقة اللي ادّاها
--   (أو أدمن، أو اللي عنده tasks=approve في الشركة).
-- الصلاحيات (موديول tasks في sys_permissions):
--   view    = يشوف مهامه (عليه أو هو اللي ادّاها)، يغيّر حالتها، يعلّق، يضيف مهمة لنفسه
--   edit    = + يدي مهام لأي حد في الشركة
--   approve = + لوحة المدير (كل مهام الشركة) + يوافق ويتراجع عن أي مهمة
--   الأدمن (عبدالله، وأيمن لما إيميله يتضاف) = كل حاجة في كل الشركات
-- إشعارات (sys_notify من 115، وPush لو اتظبط): مهمة جديدة للمسؤول، خلصت/مستنية موافقة/واقفة للي ادّاها،
--   اتوافق/اترفض/اتراجعت للمسؤول، تعليق للطرف التاني، واتأخرت للاتنين (مرة واحدة لكل مهمة).
--   التأخير بيتفحص كل ما حد يفتح «شغلي النهارده» أو لوحة المدير. ولو عايز فحص كل ربع ساعة: آخر الملف (pg_cron، اختياري).
-- مفيش حاجة موجودة بتتغيّر: جدول public.tasks بتاع الـ CRM ما بيتلمسش. آمن لو اتشغّل مرتين (transaction واحدة).
--
-- UNDO (يدوي بس):
--   drop trigger if exists sys_notify_task_ins on public.sys_tasks; drop trigger if exists sys_notify_task_upd on public.sys_tasks;
--   drop trigger if exists sys_notify_task_comment on public.sys_task_comments;
--   drop function if exists public.sys_tasks_scan_overdue(), public.sys_task_people(text), public.sys_my_tasks(text),
--     public.sys_tasks_board(text), public.sys_task_get(uuid), public.sys_task_save(uuid, text, text, text, text, timestamptz, text, boolean),
--     public.sys_task_set_status(uuid, text, text), public.sys_task_approve(uuid, boolean, text), public.sys_task_comment(uuid, text),
--     public.sys_task_set_proof(uuid, text), public.sys_task_role(uuid), public.sys_task_rows(text, boolean),
--     public.sys_status_label(text), public.sys_trg_task(), public.sys_trg_task_comment();
--   drop table if exists public.sys_task_comments, public.sys_tasks;
-- =====================================================================================

begin;

-- ---------- tables ----------
create table if not exists public.sys_tasks (
  id                  uuid primary key default gen_random_uuid(),
  company             text not null references public.sys_companies(id),
  title               text not null check (btrim(title) <> '' and length(title) <= 200),
  details             text check (details is null or length(details) <= 4000),
  assignee            text not null check (assignee = lower(assignee)),
  assigned_by         text not null check (assigned_by = lower(assigned_by)),
  due_at              timestamptz,
  priority            text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  important           boolean not null default false,
  status              text not null default 'new' check (status in ('new','doing','blocked','review','done','cancelled')),
  blocked_reason      text,
  proof_photo         text check (proof_photo is null or (proof_photo like 'data:image/%' and length(proof_photo) <= 1500000)),
  done_by             text,
  done_at             timestamptz,
  approved_by         text,
  approved_at         timestamptz,
  overdue_notified_at timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (status <> 'blocked' or coalesce(btrim(blocked_reason), '') <> '')
);
create index if not exists sys_tasks_assignee_idx on public.sys_tasks (assignee, status, due_at);
create index if not exists sys_tasks_assigned_by_idx on public.sys_tasks (assigned_by, status);
create index if not exists sys_tasks_company_idx on public.sys_tasks (company, status, due_at);

create table if not exists public.sys_task_comments (
  id       uuid primary key default gen_random_uuid(),
  task_id  uuid not null references public.sys_tasks(id) on delete cascade,
  at       timestamptz not null default now(),
  by_email text,
  kind     text not null default 'comment' check (kind in ('comment','status','approval')),
  body     text not null check (btrim(body) <> '' and length(body) <= 2000)
);
create index if not exists sys_task_comments_task_idx on public.sys_task_comments (task_id, at);

alter table public.sys_tasks         enable row level security;
alter table public.sys_task_comments enable row level security;
revoke all on public.sys_tasks, public.sys_task_comments from anon, authenticated;

-- ---------- internal helpers ----------
create or replace function public.sys_status_label(p_status text)
returns text language sql immutable set search_path = '' as $$
  select case p_status when 'new' then 'جديدة' when 'doing' then 'شغال' when 'blocked' then 'واقفة'
                       when 'review' then 'مستنية موافقة' when 'done' then 'خلصت' when 'cancelled' then 'اتراجعت'
                       else coalesce(p_status, '') end;
$$;
revoke execute on function public.sys_status_label(text) from public, anon, authenticated;

-- my role on a task: 'manager' (assigner / admin / tasks-approve on the company), 'assignee', or null
create or replace function public.sys_task_role(p_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_me text := public.sys_my_email();
  t    record;
begin
  select s.company, s.assignee, s.assigned_by into t from public.sys_tasks s where s.id = p_id;
  if not found or v_me = '' then return null; end if;
  if t.assigned_by = v_me or public.sys_is_admin() or public.sys_can(t.company, 'tasks', 'approve') then return 'manager'; end if;
  if t.assignee = v_me then return 'assignee'; end if;
  return null;
end;
$$;
revoke execute on function public.sys_task_role(uuid) from public, anon, authenticated;

-- overdue: notify assignee + assigner once per task. Called from the list functions (and optionally pg_cron).
create or replace function public.sys_tasks_scan_overdue()
returns int language plpgsql security definer set search_path = '' as $$
declare
  r   record;
  v_n int := 0;
begin
  for r in
    update public.sys_tasks t set overdue_notified_at = now()
     where t.status in ('new','doing','blocked') and t.due_at is not null and t.due_at < now()
       and t.overdue_notified_at is null
    returning t.id, t.company, t.title, t.assignee, t.assigned_by, t.due_at
  loop
    perform public.sys_notify(r.company, array[r.assignee, r.assigned_by], null, 'task.overdue',
      'مهمة متأخرة — ' || public.sys_company_label(r.company),
      '«' || r.title || '» على ' || public.sys_name_of(r.assignee) || ' — ميعادها كان '
        || to_char(r.due_at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI'),
      jsonb_build_object('task', r.id));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function public.sys_tasks_scan_overdue() from public, anon, authenticated;

-- shared row shape for «شغلي النهارده» and the manager board
create or replace function public.sys_task_rows(p_company text, p_board boolean)
returns table (id uuid, company text, company_name text, title text, details text, assignee text, assignee_name text,
               assigned_by text, assigned_by_name text, due_at timestamptz, priority text, important boolean,
               status text, blocked_reason text, has_proof boolean, overdue boolean, comments int,
               mine boolean, can_manage boolean, created_at timestamptz, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_me    text := public.sys_my_email();
  v_admin boolean := public.sys_is_admin();
begin
  return query
    select t.id, t.company, c.name, t.title, t.details, t.assignee, public.sys_name_of(t.assignee),
           t.assigned_by, public.sys_name_of(t.assigned_by), t.due_at, t.priority, t.important,
           t.status, t.blocked_reason, t.proof_photo is not null,
           (t.status in ('new','doing','blocked') and t.due_at is not null and t.due_at < now()),
           (select count(*)::int from public.sys_task_comments k where k.task_id = t.id and k.kind = 'comment'),
           t.assignee = v_me,
           (t.assigned_by = v_me or v_admin or public.sys_can(t.company, 'tasks', 'approve')),
           t.created_at, t.updated_at
      from public.sys_tasks t join public.sys_companies c on c.id = t.company and c.active
     where (p_company is null or t.company = p_company)
       and (
         (p_board and (v_admin or public.sys_can(t.company, 'tasks', 'approve')))
         or (not p_board and (t.assignee = v_me or t.assigned_by = v_me) and public.sys_can(t.company, 'tasks', 'view'))
       )
       and (t.status not in ('done','cancelled')
            or coalesce(t.done_at, t.updated_at) > now() - case when p_board then interval '7 days' else interval '1 day' end)
     order by (t.status in ('done','cancelled')), t.due_at nulls last, t.created_at;
end;
$$;
revoke execute on function public.sys_task_rows(text, boolean) from public, anon, authenticated;

-- ---------- client RPCs ----------
-- people a task can go to in a company: admins + anyone with any permission there
create or replace function public.sys_task_people(p_company text)
returns table (email text, name text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.sys_can(p_company, 'tasks', 'view') then raise exception 'not allowed'; end if;
  return query
    select x.e, public.sys_name_of(x.e) from (
      select a.email as e from public.sys_admins a
      union select p.email from public.sys_permissions p where p.company = p_company
    ) x order by 2;
end;
$$;
revoke execute on function public.sys_task_people(text) from public, anon;
grant execute on function public.sys_task_people(text) to authenticated;

-- «شغلي النهارده»: tasks on me or given by me (open + closed in the last day). p_company null = all my companies.
create or replace function public.sys_my_tasks(p_company text default null)
returns table (id uuid, company text, company_name text, title text, details text, assignee text, assignee_name text,
               assigned_by text, assigned_by_name text, due_at timestamptz, priority text, important boolean,
               status text, blocked_reason text, has_proof boolean, overdue boolean, comments int,
               mine boolean, can_manage boolean, created_at timestamptz, updated_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if public.sys_my_email() = '' then raise exception 'not signed in'; end if;
  perform public.sys_tasks_scan_overdue();
  return query select * from public.sys_task_rows(p_company, false);
end;
$$;
revoke execute on function public.sys_my_tasks(text) from public, anon;
grant execute on function public.sys_my_tasks(text) to authenticated;

-- manager board: every task of the companies where I am admin / tasks-approve (open + closed in the last 7 days)
create or replace function public.sys_tasks_board(p_company text default null)
returns table (id uuid, company text, company_name text, title text, details text, assignee text, assignee_name text,
               assigned_by text, assigned_by_name text, due_at timestamptz, priority text, important boolean,
               status text, blocked_reason text, has_proof boolean, overdue boolean, comments int,
               mine boolean, can_manage boolean, created_at timestamptz, updated_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_company is null then
    if not public.sys_is_admin() and not exists (
      select 1 from public.sys_permissions p where p.email = public.sys_my_email() and p.module = 'tasks' and p.level = 'approve')
    then raise exception 'not allowed'; end if;
  elsif not public.sys_can(p_company, 'tasks', 'approve') then
    raise exception 'not allowed';
  end if;
  perform public.sys_tasks_scan_overdue();
  return query select * from public.sys_task_rows(p_company, true);
end;
$$;
revoke execute on function public.sys_tasks_board(text) from public, anon;
grant execute on function public.sys_tasks_board(text) to authenticated;

create or replace function public.sys_task_get(p_id uuid)
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := public.sys_task_role(p_id);
  v_out  json;
begin
  if v_role is null then raise exception 'not allowed'; end if;
  select json_build_object(
           'id', t.id, 'company', t.company, 'company_name', public.sys_company_label(t.company),
           'title', t.title, 'details', t.details,
           'assignee', t.assignee, 'assignee_name', public.sys_name_of(t.assignee),
           'assigned_by', t.assigned_by, 'assigned_by_name', public.sys_name_of(t.assigned_by),
           'due_at', t.due_at, 'priority', t.priority, 'important', t.important, 'status', t.status,
           'blocked_reason', t.blocked_reason, 'proof_photo', t.proof_photo,
           'done_by', t.done_by, 'done_at', t.done_at, 'approved_by', t.approved_by, 'approved_at', t.approved_at,
           'created_at', t.created_at, 'updated_at', t.updated_at, 'my_role', v_role,
           'overdue', (t.status in ('new','doing','blocked') and t.due_at is not null and t.due_at < now()),
           'comments', coalesce((select json_agg(json_build_object('id', k.id, 'at', k.at, 'by', k.by_email,
                                   'by_name', public.sys_name_of(k.by_email), 'kind', k.kind, 'body', k.body) order by k.at)
                                   from public.sys_task_comments k where k.task_id = t.id), '[]'::json))
    into v_out from public.sys_tasks t where t.id = p_id;
  return v_out;
end;
$$;
revoke execute on function public.sys_task_get(uuid) from public, anon;
grant execute on function public.sys_task_get(uuid) to authenticated;

-- create (p_id null) or edit. Create: tasks>=view for myself, tasks>=edit for someone else. Edit: manager only.
create or replace function public.sys_task_save(p_id uuid, p_company text, p_title text, p_details text, p_assignee text,
                                                p_due_at timestamptz, p_priority text default 'normal', p_important boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_me       text := public.sys_my_email();
  v_assignee text := lower(btrim(coalesce(p_assignee, '')));
  v_title    text := btrim(coalesce(p_title, ''));
  v_id       uuid;
  v_old      record;
begin
  if v_me = '' then raise exception 'not signed in'; end if;
  if v_title = '' then raise exception 'title required'; end if;
  if v_assignee = '' then v_assignee := v_me; end if;
  if coalesce(p_priority, 'normal') not in ('low','normal','high','urgent') then raise exception 'bad priority'; end if;
  if not public.sys_can(p_company, 'tasks', 'view') then raise exception 'not allowed'; end if;
  if v_assignee <> v_me and not public.sys_can(p_company, 'tasks', 'edit') then
    raise exception 'not allowed to assign to others';
  end if;
  if not exists (select 1 from public.sys_admins a where a.email = v_assignee)
     and not exists (select 1 from public.sys_permissions p where p.company = p_company and p.email = v_assignee) then
    raise exception 'assignee is not in this company';
  end if;

  if p_id is null then
    insert into public.sys_tasks (company, title, details, assignee, assigned_by, due_at, priority, important)
    values (p_company, v_title, nullif(btrim(coalesce(p_details, '')), ''), v_assignee, v_me, p_due_at,
            coalesce(p_priority, 'normal'), coalesce(p_important, false))
    returning id into v_id;
    perform public.sys_log('task.create', p_company, v_id::text,
      jsonb_build_object('title', v_title, 'assignee', v_assignee, 'summary', 'مهمة جديدة لـ ' || public.sys_name_of(v_assignee)));
  else
    select * into v_old from public.sys_tasks t where t.id = p_id for update;
    if not found then raise exception 'task not found'; end if;
    if public.sys_task_role(p_id) is distinct from 'manager' then raise exception 'not allowed'; end if;
    if v_old.company <> p_company then raise exception 'company cannot change'; end if;
    if v_old.status in ('done','cancelled') then raise exception 'task is closed'; end if;
    update public.sys_tasks
       set title = v_title, details = nullif(btrim(coalesce(p_details, '')), ''), assignee = v_assignee,
           due_at = p_due_at, priority = coalesce(p_priority, 'normal'), important = coalesce(p_important, false),
           overdue_notified_at = case when p_due_at is distinct from v_old.due_at then null else overdue_notified_at end,
           updated_at = now()
     where id = p_id returning id into v_id;
    perform public.sys_log('task.edit', p_company, v_id::text,
      jsonb_build_object('title', v_title, 'assignee', v_assignee, 'summary', 'تعديل مهمة'));
  end if;
  return v_id;
end;
$$;
revoke execute on function public.sys_task_save(uuid, text, text, text, text, timestamptz, text, boolean) from public, anon;
grant execute on function public.sys_task_save(uuid, text, text, text, text, timestamptz, text, boolean) to authenticated;

-- one tap: doing / blocked (+reason) / done / cancelled (manager) / new (reopen, manager). Returns the resulting status.
create or replace function public.sys_task_set_status(p_id uuid, p_status text, p_reason text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_me     text := public.sys_my_email();
  v_role   text := public.sys_task_role(p_id);
  t        record;
  v_new    text := p_status;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_role is null then raise exception 'not allowed'; end if;
  if p_status is null or p_status not in ('new','doing','blocked','done','cancelled') then raise exception 'bad status'; end if;
  select * into t from public.sys_tasks s where s.id = p_id for update;
  if p_status = 'blocked' and v_reason is null then raise exception 'reason required'; end if;
  if p_status in ('cancelled','new') and v_role <> 'manager' then raise exception 'only the assigner can do this'; end if;
  if t.status in ('done','cancelled') and v_role <> 'manager' then raise exception 'task is closed'; end if;
  if t.status = 'review' and p_status = 'done' then raise exception 'waiting for approval: use approve'; end if;
  -- important task closed by someone other than its assigner -> review (needs approval)
  if p_status = 'done' and t.important and t.assigned_by <> v_me then v_new := 'review'; end if;

  update public.sys_tasks
     set status = v_new,
         blocked_reason = case when v_new = 'blocked' then v_reason else null end,
         done_by = case when v_new in ('done','review') then v_me when v_new in ('new','doing','blocked') then null else done_by end,
         done_at = case when v_new in ('done','review') then now() when v_new in ('new','doing','blocked') then null else done_at end,
         approved_by = case when v_new = 'done' and t.important then v_me else null end,
         approved_at = case when v_new = 'done' and t.important then now() else null end,
         updated_at = now()
   where id = p_id;
  insert into public.sys_task_comments (task_id, by_email, kind, body)
  values (p_id, v_me, 'status', public.sys_status_label(t.status) || ' ← ' || public.sys_status_label(v_new)
                                 || coalesce(' — ' || v_reason, ''));
  perform public.sys_log('task.status', t.company, p_id::text,
    jsonb_build_object('title', t.title, 'from', t.status, 'to', v_new, 'reason', v_reason,
                       'summary', 'الحالة بقت ' || public.sys_status_label(v_new)));
  return v_new;
end;
$$;
revoke execute on function public.sys_task_set_status(uuid, text, text) from public, anon;
grant execute on function public.sys_task_set_status(uuid, text, text) to authenticated;

-- approve / reject an important task waiting in review. Reject needs a note and sends it back to «شغال».
create or replace function public.sys_task_approve(p_id uuid, p_ok boolean, p_note text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_me   text := public.sys_my_email();
  t      record;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if public.sys_task_role(p_id) is distinct from 'manager' then raise exception 'not allowed'; end if;
  if p_ok is null then raise exception 'bad flag'; end if;
  select * into t from public.sys_tasks s where s.id = p_id for update;
  if t.status <> 'review' then raise exception 'task is not waiting for approval'; end if;
  if not p_ok and v_note is null then raise exception 'reason required'; end if;
  if p_ok then
    update public.sys_tasks set status = 'done', approved_by = v_me, approved_at = now(), updated_at = now() where id = p_id;
  else
    update public.sys_tasks set status = 'doing', done_by = null, done_at = null, updated_at = now() where id = p_id;
  end if;
  insert into public.sys_task_comments (task_id, by_email, kind, body)
  values (p_id, v_me, 'approval', case when p_ok then 'اتوافق عليها' else 'اترفضت' end || coalesce(' — ' || v_note, ''));
  perform public.sys_log('task.approve', t.company, p_id::text,
    jsonb_build_object('title', t.title, 'ok', p_ok, 'note', v_note,
                       'summary', case when p_ok then 'موافقة على مهمة' else 'رفض مهمة' end));
  return case when p_ok then 'done' else 'doing' end;
end;
$$;
revoke execute on function public.sys_task_approve(uuid, boolean, text) from public, anon;
grant execute on function public.sys_task_approve(uuid, boolean, text) to authenticated;

create or replace function public.sys_task_comment(p_id uuid, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id   uuid;
  v_body text := btrim(coalesce(p_body, ''));
begin
  if public.sys_task_role(p_id) is null then raise exception 'not allowed'; end if;
  if v_body = '' then raise exception 'empty comment'; end if;
  insert into public.sys_task_comments (task_id, by_email, kind, body)
  values (p_id, public.sys_my_email(), 'comment', left(v_body, 2000)) returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.sys_task_comment(uuid, text) from public, anon;
grant execute on function public.sys_task_comment(uuid, text) to authenticated;

-- proof photo: a compressed data:image/... string from the phone (max ~1.5 MB of text). null removes it.
create or replace function public.sys_task_set_proof(p_id uuid, p_photo text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  t record;
begin
  if public.sys_task_role(p_id) is null then raise exception 'not allowed'; end if;
  if p_photo is not null and (p_photo not like 'data:image/%' or length(p_photo) > 1500000) then raise exception 'bad photo'; end if;
  select s.company, s.title into t from public.sys_tasks s where s.id = p_id;
  update public.sys_tasks set proof_photo = p_photo, updated_at = now() where id = p_id;
  insert into public.sys_task_comments (task_id, by_email, kind, body)
  values (p_id, public.sys_my_email(), 'status', case when p_photo is null then 'شال صورة الإثبات' else 'رفع صورة إثبات' end);
  perform public.sys_log('task.proof', t.company, p_id::text,
    jsonb_build_object('title', t.title, 'summary', case when p_photo is null then 'شال صورة الإثبات' else 'صورة إثبات' end));
end;
$$;
revoke execute on function public.sys_task_set_proof(uuid, text) from public, anon;
grant execute on function public.sys_task_set_proof(uuid, text) to authenticated;

-- ---------- notification triggers ----------
create or replace function public.sys_trg_task()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_me    text := public.sys_my_email();
  v_label text := public.sys_company_label(new.company);
  v_due   text := case when new.due_at is null then 'من غير ميعاد'
                       else 'الميعاد ' || to_char(new.due_at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') end;
  v_ref   jsonb := jsonb_build_object('task', new.id);
begin
  if tg_op = 'INSERT' then
    perform public.sys_notify(new.company, array[new.assignee], new.assigned_by, 'task.assigned',
      'مهمة جديدة — ' || v_label,
      public.sys_name_of(new.assigned_by) || ' ادّاك: «' || new.title || '» — ' || v_due, v_ref);
    return null;
  end if;

  if new.assignee is distinct from old.assignee then
    perform public.sys_notify(new.company, array[new.assignee], v_me, 'task.assigned',
      'مهمة جديدة — ' || v_label,
      public.sys_name_of(coalesce(nullif(v_me, ''), new.assigned_by)) || ' ادّاك: «' || new.title || '» — ' || v_due, v_ref);
  end if;

  if new.status is distinct from old.status then
    if new.status = 'done' and old.status = 'review' then
      perform public.sys_notify(new.company, array[new.assignee], v_me, 'task.approved',
        'اتوافق على مهمتك — ' || v_label, '«' || new.title || '» اتقفلت بموافقة ' || public.sys_name_of(v_me), v_ref);
    elsif new.status = 'doing' and old.status = 'review' then
      perform public.sys_notify(new.company, array[new.assignee], v_me, 'task.rejected',
        'مهمة رجعتلك — ' || v_label, '«' || new.title || '» اترفضت ورجعت «شغال» — شوف التعليق', v_ref);
    elsif new.status = 'done' then
      perform public.sys_notify(new.company, array[new.assigned_by, new.assignee], v_me, 'task.done',
        'مهمة خلصت — ' || v_label, public.sys_name_of(v_me) || ' خلّص «' || new.title || '»', v_ref);
    elsif new.status = 'review' then
      perform public.sys_notify(new.company, array[new.assigned_by], v_me, 'task.review',
        'مهمة مستنية موافقتك — ' || v_label, public.sys_name_of(v_me) || ' خلّص «' || new.title || '» ومستني موافقتك', v_ref);
    elsif new.status = 'blocked' then
      perform public.sys_notify(new.company, array[new.assigned_by], v_me, 'task.blocked',
        'مهمة واقفة — ' || v_label,
        '«' || new.title || '» واقفة عند ' || public.sys_name_of(new.assignee) || ': ' || coalesce(new.blocked_reason, ''), v_ref);
    elsif new.status = 'cancelled' then
      perform public.sys_notify(new.company, array[new.assignee], v_me, 'task.cancelled',
        'مهمة اتراجعت — ' || v_label, '«' || new.title || '» اتلغت بواسطة ' || public.sys_name_of(v_me), v_ref);
    end if;
  end if;
  return null;
end;
$$;
revoke execute on function public.sys_trg_task() from public, anon, authenticated;

create or replace function public.sys_trg_task_comment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  t record;
begin
  if new.kind <> 'comment' then return null; end if;
  select s.company, s.title, s.assignee, s.assigned_by into t from public.sys_tasks s where s.id = new.task_id;
  perform public.sys_notify(t.company, array[t.assignee, t.assigned_by], new.by_email, 'task.comment',
    'تعليق على مهمة — ' || public.sys_company_label(t.company),
    public.sys_name_of(new.by_email) || ' على «' || t.title || '»: ' || left(new.body, 140),
    jsonb_build_object('task', new.task_id));
  return null;
end;
$$;
revoke execute on function public.sys_trg_task_comment() from public, anon, authenticated;

drop trigger if exists sys_notify_task_ins on public.sys_tasks;
create trigger sys_notify_task_ins after insert on public.sys_tasks
  for each row execute function public.sys_trg_task();
drop trigger if exists sys_notify_task_upd on public.sys_tasks;
create trigger sys_notify_task_upd after update on public.sys_tasks
  for each row when (old.status is distinct from new.status or old.assignee is distinct from new.assignee)
  execute function public.sys_trg_task();
drop trigger if exists sys_notify_task_comment on public.sys_task_comments;
create trigger sys_notify_task_comment after insert on public.sys_task_comments
  for each row execute function public.sys_trg_task_comment();

commit;

-- ---------------------------------------------------------------------------------------
-- اختياري (عبدالله بس، بعد الـ Run): فحص التأخير كل ربع ساعة حتى لو محدش فاتح التطبيق.
-- محتاج extension pg_cron (Dashboard ← Database ← Extensions ← pg_cron)، وبعدين:
--   select cron.schedule('sys-tasks-overdue', '*/15 * * * *', $$select public.sys_tasks_scan_overdue()$$);
-- من غيره: التأخير بيتفحص كل ما حد يفتح «شغلي النهارده» أو لوحة المدير.
