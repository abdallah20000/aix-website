-- 111 — AIX partners dashboard (لوحة الشركا) at aixegypt.com/dashboard/
-- AIX Supabase project (xenrnhgxwhujyvtpwmsk) ONLY. Do not run it in any other project.
-- NOT RUN YET. Abdallah approves first, then it is run once by hand in the AIX project's SQL editor.
-- Safe to re-run: every object is created with "if not exists" / "or replace", every policy is dropped
-- (if it exists) before it is created, and the CRM foreign keys are added only if missing.
--
-- Same system as the reviewed partners dashboard, with every security fix kept. All objects are new and
-- prefixed aixd_; nothing existing in the AIX project (leads, quotations, tasks, team_members, has_role,
-- decide, ...) is changed or dropped. Every dashboard table has a `company` column, fixed to 'aix'.
--
--   aixd_access_requests  one row per sign-up made FROM THIS DASHBOARD (signup metadata app = 'aix-dashboard').
--                         Sign-ups of any other app in the project (home.html customers, the CRM, ...) are
--                         ignored, and the trigger can never block a sign-up. pending/approved/revoked.
--   aixd_memberships      who may use the dashboard, with which role, and which areas a staff member sees.
--                         A new auth user has NO row here, so every policy below returns nothing for them:
--                         they only see «حسابك مستني موافقة». Only an owner adds/updates memberships.
--   aixd_areas            each area and its owner. Only the company owner (مالك) moves an area.
--   aixd_area_history     who moved an area to whom (written by the functions only).
--   aixd_jobs             «بطاقة تسليم» per job: بضاعة ← فنيين ← تركيب ← تحصيل. A job opens with every step
--                         pending and nothing paid; each step is changed only by that step's owner (aixd_set_job_step).
--   aixd_tasks            tasks under an area, with an assignee. The assignee only marks it done (aixd_complete_task).
--   aixd_approvals        things waiting for the area owner's approval. Nobody but the owner approves his own request.
--   aixd_comments         comments by any member who can see the thing.
--   aixd_crm()            READ-ONLY live view of the AIX CRM tables (leads + last follow-up, quotations,
--                         inventory_items, installations). SECURITY INVOKER: it reads with the caller's own
--                         rights, so the CRM's own role policies apply. Missing tables are skipped (to_regclass).
--
-- Roles: owner (مالك: everything + manages access and who owns which area), admin (أدمن: sees everything,
-- edits/approves only in areas he owns), staff (موظف: sees only the areas in see_areas or that he owns).
-- Editing and approving in an area = only its owner. Everyone else who can see it can only comment.
-- Owner: عبدالله (seeded below). Ayman (partner, admin) and anyone else sign up from the page and Abdallah
-- approves them in «طلبات الدخول». No invites are sent and no one else's email is stored here.
-- Before inviting anyone: Supabase Auth → "Confirm email" and "Secure email change" ON (identity = JWT email).

begin;

-- ---------- helpers ----------
create or replace function public.aixd_me()
returns text language sql stable security definer set search_path = '' as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''));
$$;
revoke execute on function public.aixd_me() from public, anon;
grant execute on function public.aixd_me() to authenticated;

-- ---------- access requests (sign-ups from this dashboard land here) ----------
create table if not exists public.aixd_access_requests (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  company    text not null default 'aix' check (company = 'aix'),
  email      text not null,
  full_name  text,
  created_at timestamptz not null default now(),
  status     text not null default 'pending' check (status in ('pending','approved','revoked')),
  decided_by text,
  decided_at timestamptz
);
alter table public.aixd_access_requests add column if not exists company text not null default 'aix'
  check (company = 'aix');
create index if not exists aixd_access_requests_company_idx on public.aixd_access_requests (company, status, created_at);
alter table public.aixd_access_requests enable row level security;

-- Runs on every insert into auth.users (all apps in the project), so it must never block a sign-up:
-- it ignores anything not signed up from this dashboard, ignores email-less users, and swallows any error.
create or replace function public.aixd_on_signup()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_company text;
begin
  begin
    if new.email is null or btrim(new.email) = '' then return new; end if;
    if coalesce(new.raw_user_meta_data ->> 'app', '') <> 'aix-dashboard' then return new; end if;
    v_company := 'aix';   -- this project serves one company; the metadata's company is never trusted
    insert into public.aixd_access_requests (user_id, company, email, full_name)
    values (new.id, v_company, lower(btrim(new.email)),
            left(nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''), 120))
    on conflict (user_id) do nothing;
  exception when others then
    raise warning 'aixd_on_signup skipped: %', sqlerrm;   -- never block auth
  end;
  return new;
end $$;
revoke execute on function public.aixd_on_signup() from public, anon, authenticated;
drop trigger if exists aixd_on_signup on auth.users;
create trigger aixd_on_signup after insert on auth.users for each row execute function public.aixd_on_signup();

-- ---------- memberships ----------
create table if not exists public.aixd_memberships (
  company    text not null check (company = 'aix'),
  email      text not null check (email = lower(email)),
  role       text not null check (role in ('owner','admin','staff')),
  see_areas  text[] not null default '{}',
  display_name text,
  created_at timestamptz not null default now(),
  created_by text,
  primary key (company, email)
);
alter table public.aixd_memberships enable row level security;

create or replace function public.aixd_role(p_company text)
returns text language sql stable security definer set search_path = '' as $$
  select m.role from public.aixd_memberships m where m.company = p_company and m.email = public.aixd_me();
$$;
revoke execute on function public.aixd_role(text) from public, anon;
grant execute on function public.aixd_role(text) to authenticated;

create or replace function public.aixd_member(p_company text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.aixd_role(p_company) is not null;
$$;
revoke execute on function public.aixd_member(text) from public, anon;
grant execute on function public.aixd_member(text) to authenticated;

create or replace function public.aixd_is_owner(p_company text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(public.aixd_role(p_company) = 'owner', false);
$$;
revoke execute on function public.aixd_is_owner(text) from public, anon;
grant execute on function public.aixd_is_owner(text) to authenticated;

-- members read their own company's member list; only an owner of that company adds or changes it,
-- and never his own row (so he cannot demote himself and lock the company out).
-- Removing a member goes only through aixd_revoke_member(), which also hands his areas back.
drop policy if exists "members read members" on public.aixd_memberships;
create policy "members read members" on public.aixd_memberships for select to authenticated
  using ((select public.aixd_member(company)));
drop policy if exists "owner adds members" on public.aixd_memberships;
create policy "owner adds members" on public.aixd_memberships for insert to authenticated
  with check ((select public.aixd_is_owner(company)));
drop policy if exists "owner updates members" on public.aixd_memberships;
create policy "owner updates members" on public.aixd_memberships for update to authenticated
  using ((select public.aixd_is_owner(company)) and email <> (select public.aixd_me()))
  with check ((select public.aixd_is_owner(company)) and email <> (select public.aixd_me()));
drop policy if exists "owner removes members" on public.aixd_memberships;

-- requests: the person sees his own; the owner of that company sees and decides his company's requests
drop policy if exists "see own request" on public.aixd_access_requests;
create policy "see own request" on public.aixd_access_requests for select to authenticated
  using (user_id = (select auth.uid()) or (select public.aixd_is_owner(company)));
drop policy if exists "owner decides requests" on public.aixd_access_requests;
create policy "owner decides requests" on public.aixd_access_requests for update to authenticated
  using ((select public.aixd_is_owner(company))) with check ((select public.aixd_is_owner(company)));

-- ---------- areas and owners ----------
create table if not exists public.aixd_areas (
  company     text not null check (company = 'aix'),
  key         text not null check (key ~ '^[a-z_]{2,30}$'),
  name        text not null,
  sort_order  int not null default 0,
  owner_email text not null check (owner_email = lower(owner_email)),
  updated_at  timestamptz not null default now(),
  updated_by  text,
  primary key (company, key)
);
alter table public.aixd_areas enable row level security;

create or replace function public.aixd_owns(p_company text, p_area text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.aixd_member(p_company) and exists (
    select 1 from public.aixd_areas a where a.company = p_company and a.key = p_area and a.owner_email = public.aixd_me());
$$;
revoke execute on function public.aixd_owns(text, text) from public, anon;
grant execute on function public.aixd_owns(text, text) to authenticated;

create or replace function public.aixd_can_see(p_company text, p_area text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    public.aixd_role(p_company) in ('owner','admin')
    or exists (select 1 from public.aixd_memberships m where m.company = p_company and m.email = public.aixd_me() and p_area = any(m.see_areas))
    or public.aixd_owns(p_company, p_area), false);
$$;
revoke execute on function public.aixd_can_see(text, text) from public, anon;
grant execute on function public.aixd_can_see(text, text) to authenticated;

drop policy if exists "members read visible areas" on public.aixd_areas;
create policy "members read visible areas" on public.aixd_areas for select to authenticated
  using ((select public.aixd_can_see(company, key)));
drop policy if exists "owner adds areas" on public.aixd_areas;
create policy "owner adds areas" on public.aixd_areas for insert to authenticated
  with check ((select public.aixd_is_owner(company)));
-- owner changes go through aixd_set_area_owner()

create table if not exists public.aixd_area_history (
  id         uuid primary key default gen_random_uuid(),
  company    text not null,
  area_key   text not null,
  from_email text,
  to_email   text not null,
  changed_by text not null,
  changed_at timestamptz not null default now(),
  foreign key (company, area_key) references public.aixd_areas(company, key)
);
alter table public.aixd_area_history enable row level security;
drop policy if exists "members read area history" on public.aixd_area_history;
create policy "members read area history" on public.aixd_area_history for select to authenticated
  using ((select public.aixd_can_see(company, area_key)));

-- only a company owner (مالك) moves an area, and only to a member of that company.
-- Area owners and the owner of 'responsibilities' cannot (area ownership decides edit/approve rights).
create or replace function public.aixd_set_area_owner(p_company text, p_area text, p_owner text)
returns public.aixd_areas language plpgsql security definer set search_path = '' as $$
declare a public.aixd_areas; v_owner text := lower(trim(p_owner));
begin
  if not public.aixd_is_owner(p_company) then
    raise exception 'only a company owner can hand an area over' using errcode = '42501';
  end if;
  select * into a from public.aixd_areas where company = p_company and key = p_area for update;
  if not found then raise exception 'no such area'; end if;
  if not exists (select 1 from public.aixd_memberships m where m.company = p_company and m.email = v_owner) then
    raise exception 'new owner must be a member of this company';
  end if;
  if v_owner = a.owner_email then return a; end if;
  insert into public.aixd_area_history (company, area_key, from_email, to_email, changed_by)
    values (p_company, a.key, a.owner_email, v_owner, public.aixd_me());
  update public.aixd_areas set owner_email = v_owner, updated_at = now(), updated_by = public.aixd_me()
    where company = p_company and key = a.key returning * into a;
  return a;
end $$;
revoke execute on function public.aixd_set_area_owner(text, text, text) from public, anon;
grant execute on function public.aixd_set_area_owner(text, text, text) to authenticated;

-- revoking a member hands his areas back to the company owner who revokes
create or replace function public.aixd_revoke_member(p_company text, p_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare v text := lower(trim(p_email));
begin
  if not public.aixd_is_owner(p_company) then raise exception 'only an owner revokes' using errcode = '42501'; end if;
  if v = public.aixd_me() then raise exception 'cannot revoke yourself'; end if;
  insert into public.aixd_area_history (company, area_key, from_email, to_email, changed_by)
    select company, key, owner_email, public.aixd_me(), public.aixd_me() from public.aixd_areas where company = p_company and owner_email = v;
  update public.aixd_areas set owner_email = public.aixd_me(), updated_at = now(), updated_by = public.aixd_me()
    where company = p_company and owner_email = v;
  delete from public.aixd_memberships where company = p_company and email = v;
  update public.aixd_access_requests set status = 'revoked', decided_by = public.aixd_me(), decided_at = now()
    where company = p_company and email = v;
end $$;
revoke execute on function public.aixd_revoke_member(text, text) from public, anon;
grant execute on function public.aixd_revoke_member(text, text) to authenticated;

-- ---------- handover card (بطاقة تسليم) ----------
create table if not exists public.aixd_jobs (
  id              uuid primary key default gen_random_uuid(),
  company         text not null check (company = 'aix'),
  created_at      timestamptz not null default now(),
  lead_id         uuid,   -- FK to public.leads(id) added below only if that table exists with a uuid id
  quotation_id    uuid,   -- same for public.quotations(id)
  installation_id uuid,   -- same for public.installations(id)
  customer_name   text not null check (length(trim(customer_name)) between 2 and 120),
  area_text       text,
  goods_status    text not null default 'pending' check (goods_status    in ('pending','in_progress','done','blocked')),
  techs_status    text not null default 'pending' check (techs_status    in ('pending','in_progress','done','blocked')),
  install_status  text not null default 'pending' check (install_status  in ('pending','in_progress','done','blocked')),
  collect_status  text not null default 'pending' check (collect_status  in ('pending','in_progress','done','blocked')),
  amount_total    numeric check (amount_total is null or amount_total >= 0),
  amount_paid     numeric not null default 0 check (amount_paid >= 0),
  notes           text,
  created_by      text default public.aixd_me(),
  updated_at      timestamptz not null default now(),
  updated_by      text
);
do $fk$
declare r record;
begin
  for r in select * from (values ('lead_id','leads','aixd_jobs_lead_fk'), ('quotation_id','quotations','aixd_jobs_quotation_fk'),
                                 ('installation_id','installations','aixd_jobs_installation_fk')) v(col, tbl, con) loop
    if to_regclass('public.' || r.tbl) is not null
       and exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = r.tbl
                   and c.column_name = 'id' and c.data_type = 'uuid')
       and not exists (select 1 from pg_constraint where conname = r.con) then
      execute format('alter table public.aixd_jobs add constraint %I foreign key (%I) references public.%I(id) on delete set null',
                     r.con, r.col, r.tbl);
    end if;
  end loop;
end $fk$;
create index if not exists aixd_jobs_company_idx on public.aixd_jobs (company, created_at desc);
alter table public.aixd_jobs enable row level security;
drop policy if exists "members read jobs" on public.aixd_jobs;
create policy "members read jobs" on public.aixd_jobs for select to authenticated
  using ((select public.aixd_can_see(company, 'delivery')));
-- the delivery owner opens a job; it always starts with every step pending and nothing paid.
-- No update/delete policy: steps change only through aixd_set_job_step(), each by its own step owner.
drop policy if exists "delivery owner opens jobs" on public.aixd_jobs;
create policy "delivery owner opens jobs" on public.aixd_jobs for insert to authenticated
  with check ((select public.aixd_owns(company, 'delivery'))
    and goods_status = 'pending' and techs_status = 'pending' and install_status = 'pending' and collect_status = 'pending'
    and amount_paid = 0 and created_by = (select public.aixd_me()) and updated_by is null);

-- each step belongs to an area: goods → 'goods', techs → 'technicians', install → 'installs', collect → 'collection'
create or replace function public.aixd_set_job_step(p_job uuid, p_step text, p_status text, p_paid numeric default null)
returns public.aixd_jobs language plpgsql security definer set search_path = '' as $$
declare j public.aixd_jobs;
        v_area text := case p_step when 'goods' then 'goods' when 'techs' then 'technicians'
                                   when 'install' then 'installs' when 'collect' then 'collection' end;
begin
  if v_area is null then raise exception 'bad step'; end if;
  if p_status is null or p_status not in ('pending','in_progress','done','blocked') then raise exception 'bad status'; end if;
  select * into j from public.aixd_jobs where id = p_job for update;
  if not found then raise exception 'no such job'; end if;
  if not public.aixd_owns(j.company, v_area) then raise exception 'only the owner of this step can change it' using errcode = '42501'; end if;
  if p_paid is not null and (p_step <> 'collect' or p_paid < 0) then raise exception 'paid amount only on collection'; end if;
  update public.aixd_jobs set
    goods_status   = case when p_step = 'goods'   then p_status else goods_status end,
    techs_status   = case when p_step = 'techs'   then p_status else techs_status end,
    install_status = case when p_step = 'install' then p_status else install_status end,
    collect_status = case when p_step = 'collect' then p_status else collect_status end,
    amount_paid    = coalesce(p_paid, amount_paid),
    updated_at = now(), updated_by = public.aixd_me()
  where id = p_job returning * into j;
  return j;
end $$;
revoke execute on function public.aixd_set_job_step(uuid, text, text, numeric) from public, anon;
grant execute on function public.aixd_set_job_step(uuid, text, text, numeric) to authenticated;

-- ---------- tasks ----------
create table if not exists public.aixd_tasks (
  id             uuid primary key default gen_random_uuid(),
  company        text not null check (company = 'aix'),
  created_at     timestamptz not null default now(),
  area_key       text not null,
  title          text not null check (length(trim(title)) between 2 and 200),
  assignee_email text not null check (assignee_email = lower(assignee_email)),
  due_date       date,
  status         text not null default 'open' check (status in ('open','done')),
  created_by     text default public.aixd_me(),
  done_at        timestamptz,
  foreign key (company, area_key) references public.aixd_areas(company, key)
);
create index if not exists aixd_tasks_assignee_idx on public.aixd_tasks (company, assignee_email, status);
alter table public.aixd_tasks enable row level security;
drop policy if exists "members read tasks" on public.aixd_tasks;
create policy "members read tasks" on public.aixd_tasks for select to authenticated
  using ((select public.aixd_can_see(company, area_key)) or ((select public.aixd_member(company)) and assignee_email = (select public.aixd_me())));
-- the area owner adds a task for a member of the same company
drop policy if exists "area owner adds tasks" on public.aixd_tasks;
create policy "area owner adds tasks" on public.aixd_tasks for insert to authenticated
  with check ((select public.aixd_owns(company, area_key))
    and created_by = (select public.aixd_me())
    and exists (select 1 from public.aixd_memberships m where m.company = aixd_tasks.company and m.email = aixd_tasks.assignee_email));
-- only the area owner edits a task (and it stays in an area he owns); the assignee uses aixd_complete_task()
drop policy if exists "area owner or assignee updates tasks" on public.aixd_tasks;
drop policy if exists "area owner updates tasks" on public.aixd_tasks;
create policy "area owner updates tasks" on public.aixd_tasks for update to authenticated
  using ((select public.aixd_owns(company, area_key)))
  with check ((select public.aixd_owns(company, area_key)));

-- the assignee (or the area owner) marks a task done; nothing else on the task changes
create or replace function public.aixd_complete_task(p_id uuid)
returns public.aixd_tasks language plpgsql security definer set search_path = '' as $$
declare t public.aixd_tasks;
begin
  select * into t from public.aixd_tasks where id = p_id for update;
  if not found then raise exception 'no such task'; end if;
  if not public.aixd_member(t.company)
     or not (t.assignee_email = public.aixd_me() or public.aixd_owns(t.company, t.area_key)) then
    raise exception 'only the assignee or the area owner completes a task' using errcode = '42501';
  end if;
  update public.aixd_tasks set status = 'done', done_at = coalesce(done_at, now())
  where id = p_id returning * into t;
  return t;
end $$;
revoke execute on function public.aixd_complete_task(uuid) from public, anon;
grant execute on function public.aixd_complete_task(uuid) to authenticated;

-- ---------- approvals ----------
create table if not exists public.aixd_approvals (
  id            uuid primary key default gen_random_uuid(),
  company       text not null check (company = 'aix'),
  created_at    timestamptz not null default now(),
  area_key      text not null,
  title         text not null check (length(trim(title)) between 2 and 200),
  details       text,
  amount        numeric,
  ref_table     text check (ref_table in ('leads','quotations','installations','aixd_jobs')),
  ref_id        uuid,
  status        text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by  text default public.aixd_me(),
  decided_by    text,
  decided_at    timestamptz,
  decision_note text,
  foreign key (company, area_key) references public.aixd_areas(company, key)
);
create index if not exists aixd_approvals_status_idx on public.aixd_approvals (company, status, created_at desc);
alter table public.aixd_approvals enable row level security;
drop policy if exists "members read approvals" on public.aixd_approvals;
create policy "members read approvals" on public.aixd_approvals for select to authenticated
  using ((select public.aixd_can_see(company, area_key)));
-- a request is always filed under the caller's own name and starts undecided
drop policy if exists "members request approvals" on public.aixd_approvals;
create policy "members request approvals" on public.aixd_approvals for insert to authenticated
  with check ((select public.aixd_can_see(company, area_key)) and status = 'pending'
    and requested_by = (select public.aixd_me())
    and decided_by is null and decided_at is null and decision_note is null);

-- only the area owner decides, and never on his own request (a company owner may)
create or replace function public.aixd_decide(p_id uuid, p_approve boolean, p_note text default null)
returns public.aixd_approvals language plpgsql security definer set search_path = '' as $$
declare r public.aixd_approvals;
begin
  select * into r from public.aixd_approvals where id = p_id for update;
  if not found then raise exception 'no such approval'; end if;
  if not public.aixd_owns(r.company, r.area_key) then raise exception 'only the area owner approves' using errcode = '42501'; end if;
  if r.requested_by = public.aixd_me() and not public.aixd_is_owner(r.company) then
    raise exception 'you cannot decide your own request' using errcode = '42501';
  end if;
  if r.status <> 'pending' then raise exception 'already decided'; end if;
  update public.aixd_approvals set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = public.aixd_me(), decided_at = now(), decision_note = nullif(trim(p_note), '')
  where id = p_id returning * into r;
  return r;
end $$;
revoke execute on function public.aixd_decide(uuid, boolean, text) from public, anon;
grant execute on function public.aixd_decide(uuid, boolean, text) to authenticated;

-- ---------- comments ----------
create table if not exists public.aixd_comments (
  id           uuid primary key default gen_random_uuid(),
  company      text not null check (company = 'aix'),
  created_at   timestamptz not null default now(),
  area_key     text not null,
  target_type  text not null check (target_type in ('area','job','task','approval','lead')),
  target_id    text not null,
  body         text not null check (length(trim(body)) between 1 and 2000),
  author_email text not null default public.aixd_me()
);
create index if not exists aixd_comments_target_idx on public.aixd_comments (company, target_type, target_id, created_at);
alter table public.aixd_comments enable row level security;
drop policy if exists "members read comments" on public.aixd_comments;
create policy "members read comments" on public.aixd_comments for select to authenticated
  using ((select public.aixd_can_see(company, area_key)));
drop policy if exists "members write own comments" on public.aixd_comments;
create policy "members write own comments" on public.aixd_comments for insert to authenticated
  with check ((select public.aixd_can_see(company, area_key)) and author_email = (select public.aixd_me()));
-- no update/delete: comments stay as written

-- defence in depth: the API's anon role gets nothing on the dashboard tables (RLS already blocks it)
revoke all on public.aixd_access_requests, public.aixd_memberships, public.aixd_areas, public.aixd_area_history,
              public.aixd_jobs, public.aixd_tasks, public.aixd_approvals, public.aixd_comments from anon;

-- ---------- what this account may do (the page asks this first) ----------
create or replace function public.aixd_my_access(p_company text)
returns json language sql stable security definer set search_path = '' as $$
  select json_build_object('role', m.role, 'see_areas', m.see_areas, 'display_name', m.display_name)
  from public.aixd_memberships m where m.company = p_company and m.email = public.aixd_me();
$$;
revoke execute on function public.aixd_my_access(text) from public, anon;
grant execute on function public.aixd_my_access(text) to authenticated;

-- ---------- owner approves / denies a sign-up (his own company's requests only) ----------
create or replace function public.aixd_grant_access(p_company text, p_user text, p_role text, p_see text[] default '{}', p_own text[] default '{}')
returns void language plpgsql security definer set search_path = '' as $$
declare v text := lower(trim(p_user)); r public.aixd_access_requests; k text;
begin
  if not public.aixd_is_owner(p_company) then raise exception 'only an owner grants access' using errcode = '42501'; end if;
  if p_role is null or p_role not in ('admin','staff') then raise exception 'bad role'; end if;
  if v = public.aixd_me() then raise exception 'cannot change your own access'; end if;
  select * into r from public.aixd_access_requests where email = v and company = p_company;
  if not found then raise exception 'no sign-up for this email'; end if;
  if exists (select 1 from unnest(coalesce(p_see, '{}'::text[])) as s(see_key)
             where not exists (select 1 from public.aixd_areas a where a.company = p_company and a.key = s.see_key)) then
    raise exception 'unknown area in see list';
  end if;
  insert into public.aixd_memberships (company, email, role, see_areas, display_name, created_by)
  values (p_company, v, p_role, case when p_role = 'staff' then coalesce(p_see, '{}') else '{}' end, r.full_name, public.aixd_me())
  on conflict (company, email) do update set role = excluded.role, see_areas = excluded.see_areas;
  foreach k in array coalesce(p_own, '{}') loop
    perform public.aixd_set_area_owner(p_company, k, v);
  end loop;
  update public.aixd_access_requests set status = 'approved', decided_by = public.aixd_me(), decided_at = now()
    where email = v and company = p_company;
end $$;
revoke execute on function public.aixd_grant_access(text, text, text, text[], text[]) from public, anon;
grant execute on function public.aixd_grant_access(text, text, text, text[], text[]) to authenticated;

-- (defensive) a one-argument deny_request never belongs here; the company-scoped one below is the only one
drop function if exists public.aixd_deny_request(text);
create or replace function public.aixd_deny_request(p_company text, p_user text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.aixd_is_owner(p_company) then raise exception 'only an owner decides' using errcode = '42501'; end if;
  update public.aixd_access_requests set status = 'revoked', decided_by = public.aixd_me(), decided_at = now()
  where company = p_company and email = lower(trim(p_user)) and status = 'pending';
end $$;
revoke execute on function public.aixd_deny_request(text, text) from public, anon;
grant execute on function public.aixd_deny_request(text, text) to authenticated;

-- (defensive) requests are scoped to aixd_is_owner(company); no any-company owner helper exists
drop function if exists public.aixd_is_any_owner();

-- ---------- live CRM data, read-only ----------
-- SECURITY INVOKER: every AIX CRM table is read with the caller's own rights, so the CRM's own RLS policies
-- (has_role per table, as crm.html / inventory.html / installs.html rely on) still apply. On top of that, each
-- block is returned only if the caller can see that dashboard area AND holds the matching CRM role.
-- The AIX project serves one company, so there is no company filter / my_company() here (none was confirmed).
-- Every CRM table and has_role() is checked with to_regclass / to_regprocedure first: a missing one returns
-- null for that block instead of an error. Columns used are the ones the AIX pages themselves read/write:
--   leads(id, created_at, name, phone, area, source, status, assigned_to, next_follow_up)
--   follow_ups(lead_id, note, created_at)
--   quotations(id, quote_number, client_name, quote_date, total, status, created_by, delete_requested_at)
--   inventory_items(id, name, unit, quantity, min_qty)
--   installations(id, customer_name, area, scheduled_date, technician, status)
-- Phones show only the last 3 digits; follow-up notes are shortened and hidden from staff; people are
-- shown by the name part of their email, not the full address.
create or replace function public.aixd_crm(p_company text)
returns json language plpgsql stable security invoker set search_path = '' as $$
declare
  v_full boolean;
  v_roles boolean := to_regprocedure('public.has_role(text[])') is not null;
  v_leads json; v_quotes json; v_stock json; v_installs json;
begin
  if not public.aixd_member(p_company) then raise exception 'not allowed' using errcode = '42501'; end if;
  v_full := public.aixd_role(p_company) in ('owner','admin');
  if not v_roles then
    return json_build_object('leads', null, 'quotes', null, 'stock', null, 'installs', null);
  end if;

  if to_regclass('public.leads') is not null and public.aixd_can_see(p_company, 'sales')
     and public.has_role(array['admin','crm']) then
    if to_regclass('public.follow_ups') is not null then
      select coalesce(json_agg(x order by x.created_at desc), '[]'::json) into v_leads from (
        select l.id, l.created_at, l.name, '•••••' || right(l.phone::text, 3) as phone, l.area, l.source,
               l.status, split_part(l.assigned_to::text, '@', 1) as assigned_to, l.next_follow_up,
               case when v_full then left(f.note, 140) end as last_note, f.created_at as last_at
        from public.leads l
        left join lateral (select fu.note, fu.created_at from public.follow_ups fu where fu.lead_id = l.id
                           order by fu.created_at desc limit 1) f on true
        where coalesce(l.status, '') <> 'lost' and l.created_at > now() - interval '180 days'
        limit 500) x;
    else
      select coalesce(json_agg(x order by x.created_at desc), '[]'::json) into v_leads from (
        select l.id, l.created_at, l.name, '•••••' || right(l.phone::text, 3) as phone, l.area, l.source,
               l.status, split_part(l.assigned_to::text, '@', 1) as assigned_to, l.next_follow_up,
               null::text as last_note, null::timestamptz as last_at
        from public.leads l
        where coalesce(l.status, '') <> 'lost' and l.created_at > now() - interval '180 days'
        limit 500) x;
    end if;
  end if;

  if to_regclass('public.quotations') is not null and public.aixd_can_see(p_company, 'pricing')
     and public.has_role(array['admin','crm']) then
    select coalesce(json_agg(x order by x.quote_date desc), '[]'::json) into v_quotes from (
      select q.id, q.quote_number, q.client_name, q.quote_date, q.total, q.status,
             split_part(q.created_by::text, '@', 1) as created_by, q.delete_requested_at
      from public.quotations q
      where q.quote_date > current_date - 120
      limit 300) x;
  end if;

  if to_regclass('public.inventory_items') is not null and public.aixd_can_see(p_company, 'goods')
     and public.has_role(array['admin','inventory','installs']) then
    select coalesce(json_agg(x order by x.name), '[]'::json) into v_stock from (
      select i.id, i.name, i.unit, i.quantity, i.min_qty from public.inventory_items i limit 1000) x;
  end if;

  if to_regclass('public.installations') is not null and public.aixd_can_see(p_company, 'installs')
     and public.has_role(array['admin','installs']) then
    select coalesce(json_agg(x order by x.scheduled_date), '[]'::json) into v_installs from (
      select n.id, n.customer_name, n.area, n.scheduled_date, n.technician, n.status
      from public.installations n where n.status in ('pending','in_progress') limit 500) x;
  end if;

  return json_build_object('leads', v_leads, 'quotes', v_quotes, 'stock', v_stock, 'installs', v_installs);
end $$;
revoke execute on function public.aixd_crm(text) from public, anon;
grant execute on function public.aixd_crm(text) to authenticated;

-- ---------- first owner and areas ----------
-- Abdallah is the owner and owns every area. Ayman (partner, admin) and others sign up from the page and
-- Abdallah approves them from «طلبات الدخول», then hands them areas. No one else's email is stored here.
insert into public.aixd_memberships (company, email, role, display_name, created_by) values
  ('aix', 'abdallahsad35@gmail.com', 'owner', 'عبدالله', 'migration-111-aix')
on conflict (company, email) do nothing;

insert into public.aixd_areas (company, key, name, sort_order, owner_email)
select 'aix', a.key, a.name, a.sort_order, 'abdallahsad35@gmail.com'
from (values
  ('responsibilities', 'توزيع المسؤوليات', 0),
  ('sales',            'المبيعات وفريق البنات', 10),
  ('pricing',          'الأسعار وعروض السعر', 20),
  ('delivery',         'التسليم (فتح بطاقة شغلانة)', 30),
  ('goods',            'المخزن والبضاعة', 40),
  ('technicians',      'الفنيين', 50),
  ('installs',         'التركيب والتسليم للعميل', 60),
  ('collection',       'الكاش والتحصيل', 70),
  ('marketing',        'التسويق والإعلانات', 80)
) as a(key, name, sort_order)
on conflict (company, key) do nothing;

commit;
