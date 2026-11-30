-- =====================================================================================
-- 121 — «نظام الشركة» (AIX) — نشاط الفريق + «المهام اللي بعتها» + «اتشافت» (✓✓)
-- لم يُنفّذ — الـ CEO يضغط Run بنفسه | NOT RUN YET.
--
-- المشروع: Supabase بتاع AIX  (ref: xenrnhgxwhujyvtpwmsk)
-- SQL Editor: https://supabase.com/dashboard/project/xenrnhgxwhujyvtpwmsk/sql/new
-- الترتيب: بعد 120. الصق الملف كله، Run. آمن لو اتشغّل مرتين (transaction واحدة).
--
-- (1) sys_tasks.seen_at (عمود جديد في جدول sys_ بتاع 116 — مش جدول قديم): أول مرة المسؤول يفتح المهمة.
--     بيتسجّل من sys_task_get لما اللي فاتح هو الـ assignee. sys_task_get بقت ترجّع seen_at كمان.
--     (إشعار «المهمة خلصت» للي بعتها موجود من 116 — sys_trg_task — ومش محتاج تغيير.)
-- (2) sys_tasks_overview(): للصفحة الرئيسية —
--     sent      = المهام اللي أنا بعتها لحد تاني (المفتوحة + اللي اتقفلت آخر 7 أيام): كام، اتشاف، شغال، خلص، متأخر/واقف، والقايمة
--     team      = (أدمن بس) كل مهام الفريق: مين بعت لمين، الحالة، اتشافت ولا لأ
--     to_approve= المهام اللي مستنية موافقتي (أنا اللي بعتها، أو أدمن، أو tasks=approve في الشركة)
-- (3) نشاط الفريق (أدمن بس): sys_team_activity(p_range) = كارت لكل موظف (عدد المتابعات، العملاء الجداد، العروض،
--     المهام اللي اتقفلت، حركات المخزن — النهارده / الأسبوع / الشهر) + آخر 5 حاجات عملها؛ و sys_person_activity(p_email, p_range)
--     = كل نشاطه. المصادر: sys_audit + follow_ups + interactions + leads + quotations + sys_moves + tasks (القديمة). قراية بس.
--     حركات الرصيد الافتتاحي (STOCK30-11-2026) والاستيراد القديم مش بتتحسب.
-- (4) sys_stock_overview(p_company): كارت المخزن في الرئيسية (inventory = view): الأصناف والقطع، التوزيع بالفئة، أكتر 10 رصيد، آخر الحركات.
--
-- مفيش ALTER / DROP لأي جدول قديم. مفيش أي داتا بتتكتب وقت الـ Run.
--
-- UNDO (يدوي بس):
--   drop function if exists public.sys_tasks_overview(), public.sys_team_activity(text), public.sys_person_activity(text, text),
--     public.sys_person_feed(text, timestamptz, int), public.sys_range_start(text),
--     public.sys_stock_overview(text);
--   (sys_task_get ترجع لنسختها لو شغّلت 116 تاني، وبعدها: alter table public.sys_tasks drop column if exists seen_at;)
-- =====================================================================================

begin;

alter table public.sys_tasks add column if not exists seen_at timestamptz;

-- ---------- (1) «اتشافت» ----------
-- same as 116 + seen_at; no longer «stable»: the first open by the assignee writes seen_at
create or replace function public.sys_task_get(p_id uuid)
returns json language plpgsql volatile security definer set search_path = '' as $$
declare
  v_role text := public.sys_task_role(p_id);
  v_me   text := public.sys_my_email();
  v_out  json;
begin
  if v_role is null then raise exception 'not allowed'; end if;
  update public.sys_tasks t set seen_at = now() where t.id = p_id and t.assignee = v_me and t.seen_at is null;
  select json_build_object(
           'id', t.id, 'company', t.company, 'company_name', public.sys_company_label(t.company),
           'title', t.title, 'details', t.details,
           'assignee', t.assignee, 'assignee_name', public.sys_name_of(t.assignee),
           'assigned_by', t.assigned_by, 'assigned_by_name', public.sys_name_of(t.assigned_by),
           'due_at', t.due_at, 'priority', t.priority, 'important', t.important, 'status', t.status,
           'blocked_reason', t.blocked_reason, 'proof_photo', t.proof_photo,
           'done_by', t.done_by, 'done_at', t.done_at, 'approved_by', t.approved_by, 'approved_at', t.approved_at,
           'created_at', t.created_at, 'updated_at', t.updated_at, 'my_role', v_role, 'seen_at', t.seen_at,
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

-- ---------- (2) المهام في الرئيسية ----------
create or replace function public.sys_tasks_overview()
returns json language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me    text := public.sys_my_email();
  v_admin boolean;
  v_sent  json;
  v_team  json;
  v_appr  json;
begin
  if v_me = '' then raise exception 'not signed in'; end if;
  v_admin := public.sys_is_admin();
  perform public.sys_tasks_scan_overdue();

  with base as (
    select t.*, c.name as company_name,
           (t.status in ('new','doing','blocked') and t.due_at is not null and t.due_at < now()) as late
      from public.sys_tasks t join public.sys_companies c on c.id = t.company and c.active
     where t.status not in ('done','cancelled') or coalesce(t.done_at, t.updated_at) > now() - interval '7 days'
  ), rowj as (
    select b.*, json_build_object('id', b.id, 'title', b.title, 'company_name', b.company_name,
             'assignee', b.assignee, 'assignee_name', public.sys_name_of(b.assignee),
             'assigned_by', b.assigned_by, 'assigned_by_name', public.sys_name_of(b.assigned_by),
             'status', b.status, 'due_at', b.due_at, 'overdue', b.late, 'seen_at', b.seen_at, 'done_at', b.done_at,
             'important', b.important, 'blocked_reason', b.blocked_reason, 'updated_at', b.updated_at) as j,
           -- problems first, then the open ones by due date, then the closed ones
           case when b.status = 'review' then 0 when b.late or b.status = 'blocked' then 1 when b.status in ('new','doing') then 2 else 3 end as rk
      from base b
  )
  select
    (select json_build_object(
       'total', count(*), 'seen', count(*) filter (where seen_at is not null),
       'unseen', count(*) filter (where seen_at is null and status in ('new','doing','blocked')),
       'doing', count(*) filter (where status = 'doing'), 'done', count(*) filter (where status = 'done'),
       'review', count(*) filter (where status = 'review'), 'late', count(*) filter (where late),
       'blocked', count(*) filter (where status = 'blocked'),
       'rows', coalesce((select json_agg(x.j order by x.rk, x.due_at nulls last, x.created_at desc) from (select * from rowj r2
                          where r2.assigned_by = v_me and r2.assignee <> v_me order by r2.rk, r2.due_at nulls last limit 60) x), '[]'::json))
       from rowj r where r.assigned_by = v_me and r.assignee <> v_me),
    case when v_admin then (select json_build_object(
       'total', count(*), 'open', count(*) filter (where status in ('new','doing','blocked','review')),
       'unseen', count(*) filter (where seen_at is null and status in ('new','doing','blocked') and assignee <> assigned_by),
       'late', count(*) filter (where late), 'blocked', count(*) filter (where status = 'blocked'),
       'done', count(*) filter (where status = 'done'),
       'rows', coalesce((select json_agg(x.j order by x.rk, x.due_at nulls last, x.created_at desc) from (select * from rowj r2
                          order by r2.rk, r2.due_at nulls last limit 80) x), '[]'::json))
       from rowj r) end,
    coalesce((select json_agg(r.j order by r.updated_at) from rowj r
               where r.status = 'review' and (r.assigned_by = v_me or v_admin or public.sys_can(r.company, 'tasks', 'approve'))), '[]'::json)
    into v_sent, v_team, v_appr;
  return json_build_object('sent', v_sent, 'team', v_team, 'to_approve', v_appr, 'is_admin', v_admin);
end;
$$;
revoke execute on function public.sys_tasks_overview() from public, anon;
grant execute on function public.sys_tasks_overview() to authenticated;

-- ---------- (3) نشاط الفريق ----------
create or replace function public.sys_range_start(p_range text)
returns timestamptz language sql stable set search_path = '' as $$
  select case coalesce(p_range, 'today')
    when 'week'  then ((now() at time zone 'Africa/Cairo')::date - 6)::timestamp at time zone 'Africa/Cairo'
    when 'month' then ((now() at time zone 'Africa/Cairo')::date - 29)::timestamp at time zone 'Africa/Cairo'
    else ((now() at time zone 'Africa/Cairo')::date)::timestamp at time zone 'Africa/Cairo' end;
$$;
revoke execute on function public.sys_range_start(text) from public, anon, authenticated;

-- one person's actions since p_since, newest first (p_limit null = all). kind: followup | lead | quote | task_done | move | other
-- Every source is read on its own, so a missing old column only drops that source (it never breaks the feed).
create or replace function public.sys_person_feed(p_email text, p_since timestamptz, p_limit int default null)
returns table (at timestamptz, kind text, summary text, route text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_e   text := lower(btrim(coalesce(p_email, '')));
  v_all jsonb := '[]'::jsonb;
  v_p   jsonb;
begin
  if v_e = '' then return; end if;
  -- system actions (the ones that also live in a table below are skipped here, so nothing is counted twice)
  begin
    select coalesce(jsonb_agg(jsonb_build_object('at', a.at,
             'kind', case when a.action = 'task.status' and a.details ->> 'to' in ('done','review') then 'task_done'
                          when a.action like 'sale.%' or a.action like 'crm.%' then 'sales' else split_part(a.action, '.', 1) end,
             'summary', case when a.action like 'task.%' then coalesce(a.details ->> 'summary', a.action) || ' — «' || coalesce(a.details ->> 'title', '') || '»'
                             else coalesce(a.details ->> 'summary', a.action) end,
             'route', case when a.action like 'task.%' then 'task/' || a.target when a.action like 'crm.lead.%' then 'lead/' || a.target
                           when a.action like 'crm.quote.%' then 'quote/' || a.target when a.action like 'sale.%' then 'sale/' || a.target
                           when a.action like 'purchase.%' then 'purchase/' || a.target when a.action like 'inst.%' then 'install/' || a.target end)), '[]'::jsonb)
      into v_p from public.sys_audit a
     where lower(a.actor) = v_e and a.at >= p_since
       and a.action not in ('crm.followup','crm.lead.create','crm.quote.create','crm.quote.lines_replaced','crm.interaction','legacy.import')
       and a.action not like 'stock.%' and a.action not like 'crm.task.%';
    v_all := v_all || v_p;
  exception when others then null;
  end;
  begin   -- follow-ups (old CRM + system); the old CRM sometimes wrote a name instead of an email
    select coalesce(jsonb_agg(jsonb_build_object('at', u.created_at, 'kind', 'followup',
             'summary', 'متابعة على «' || coalesce(l.name::text, '') || '»: ' || left(coalesce(u.note::text, ''), 90), 'route', 'lead/' || u.lead_id::text)), '[]'::jsonb)
      into v_p from public.follow_ups u left join public.leads l on l.id::text = u.lead_id::text
     where u.created_at >= p_since and public.sys_crm_owner_email(u.done_by::text) = v_e;
    v_all := v_all || v_p;
  exception when others then null;
  end;
  begin   -- calls / visits logged by the old CRM's task form
    select coalesce(jsonb_agg(jsonb_build_object('at', i.created_at, 'kind', 'followup',
             'summary', case i.channel::text when 'call' then 'مكالمة' when 'whatsapp' then 'واتساب' when 'visit' then 'زيارة' when 'email' then 'إيميل' else 'تواصل' end
                        || ' مع «' || coalesce(l.name::text, '') || '»'
                        || coalesce(' — ' || case i.outcome::text when 'interested' then 'مهتم' when 'wants_visit' then 'عايز معاينة' when 'thinking' then 'بيفكر'
                             when 'not_interested' then 'مش مهتم' when 'not_now' then 'مش دلوقتي' when 'no_answer' then 'مردش' end, ''),
             'route', 'lead/' || i.lead_id::text)), '[]'::jsonb)
      into v_p from public.interactions i left join public.leads l on l.id::text = i.lead_id::text
     where i.created_at >= p_since and public.sys_crm_owner_email(i.done_by::text) = v_e;
    v_all := v_all || v_p;
  exception when others then null;
  end;
  begin
    select coalesce(jsonb_agg(jsonb_build_object('at', l.created_at, 'kind', 'lead', 'summary', 'عميل جديد «' || l.name::text || '»', 'route', 'lead/' || l.id::text)), '[]'::jsonb)
      into v_p from public.leads l where l.created_at >= p_since and public.sys_crm_owner_email(l.created_by::text) = v_e;
    v_all := v_all || v_p;
  exception when others then null;
  end;
  begin
    select coalesce(jsonb_agg(jsonb_build_object('at', q.created_at, 'kind', 'quote',
             'summary', 'عرض سعر ' || coalesce(q.quote_number::text, '') || ' لـ «' || coalesce(q.client_name::text, '') || '» — '
                        || coalesce(trim_scale(q.total::numeric)::text, '0') || ' ج', 'route', 'quote/' || q.id::text)), '[]'::jsonb)
      into v_p from public.quotations q where q.created_at >= p_since and lower(btrim(coalesce(q.created_by::text, ''))) = v_e;
    v_all := v_all || v_p;
  exception when others then null;
  end;
  begin
    select coalesce(jsonb_agg(jsonb_build_object('at', m.at, 'kind', 'move',
             'summary', case m.kind when 'in' then 'وارد ' when 'out' then 'صادر ' when 'adjust' then 'تسوية جرد ' when 'transfer_in' then 'تحويل وارد ' else 'تحويل ' end
                        || trim_scale(abs(m.qty))::text || ' «' || coalesce(i.name, '') || '»'
                        || coalesce(' — ' || case split_part(m.ref, ':', 1) when 'purchase' then 'شراء ' || split_part(m.ref, ':', 2)
                             when 'sale' then 'بيعة ' || split_part(m.ref, ':', 2) when 'install' then 'تركيب' when 'count' then 'جرد' end, ''),
             'route', null)), '[]'::jsonb)
      into v_p from public.sys_moves m join public.sys_items i on i.id = m.item_id
     where m.at >= p_since and lower(m.by_email) = v_e and coalesce(m.ref, '') not in ('STOCK30-11-2026','legacy-import')
       and m.kind <> 'transfer_in';   -- a transfer is one action (two rows)
    v_all := v_all || v_p;
  exception when others then null;
  end;
  begin   -- the old CRM's client tasks, closed
    select coalesce(jsonb_agg(jsonb_build_object('at', t.done_at, 'kind', 'task_done',
             'summary', 'قفل مهمة عميل «' || coalesce(t.title::text, '') || '»', 'route', case when t.lead_id is null then null else 'lead/' || t.lead_id::text end)), '[]'::jsonb)
      into v_p from public.tasks t
     where t.status::text <> 'open' and t.done_at >= p_since and public.sys_crm_owner_email(t.done_by::text) = v_e;
    v_all := v_all || v_p;
  exception when others then null;
  end;
  return query
    select (x ->> 'at')::timestamptz, x ->> 'kind', x ->> 'summary', x ->> 'route'
      from jsonb_array_elements(v_all) x
     order by (x ->> 'at')::timestamptz desc
     limit p_limit;
end;
$$;
revoke execute on function public.sys_person_feed(text, timestamptz, int) from public, anon, authenticated;

-- p_range: today | week | month. One card per person who works in the system (admins, anyone with a permission, the old team list).
create or replace function public.sys_team_activity(p_range text default 'today')
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_since timestamptz := public.sys_range_start(p_range);
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  return json_build_object('range', coalesce(p_range, 'today'), 'since', v_since, 'people', coalesce((
    select json_agg(p.j order by p.total desc, p.last_at desc nulls last, p.name) from (
      select x.e, public.sys_name_of(x.e) as name, c.total, l.last_at,
             json_build_object('email', x.e, 'name', public.sys_name_of(x.e), 'counts', c.j, 'total', c.total,
               'last_at', l.last_at, 'last', l.items) as j
        from (select a.email as e from public.sys_admins a
              union select pm.email from public.sys_permissions pm
              union select lower(btrim(t.email::text)) from public.team_members t where coalesce(btrim(t.email::text), '') like '%@%') x
        cross join lateral (
          select count(*) as total, json_build_object(
                   'followup', count(*) filter (where f.kind = 'followup'), 'lead', count(*) filter (where f.kind = 'lead'),
                   'quote', count(*) filter (where f.kind = 'quote'), 'task_done', count(*) filter (where f.kind = 'task_done'),
                   'move', count(*) filter (where f.kind = 'move'), 'total', count(*)) as j
            from public.sys_person_feed(x.e, v_since, null) f) c
        cross join lateral (
          select max(f.at) as last_at, coalesce(json_agg(json_build_object('at', f.at, 'kind', f.kind, 'summary', f.summary, 'route', f.route) order by f.at desc), '[]'::json) as items
            from public.sys_person_feed(x.e, now() - interval '60 days', 5) f) l
    ) p), '[]'::json));
end;
$$;
revoke execute on function public.sys_team_activity(text) from public, anon;
grant execute on function public.sys_team_activity(text) to authenticated;

create or replace function public.sys_person_activity(p_email text, p_range text default 'week')
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_e     text := lower(btrim(coalesce(p_email, '')));
  v_since timestamptz := public.sys_range_start(p_range);
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  return json_build_object('email', v_e, 'name', public.sys_name_of(v_e), 'range', coalesce(p_range, 'week'), 'since', v_since,
    'counts', (select json_build_object('followup', count(*) filter (where f.kind = 'followup'), 'lead', count(*) filter (where f.kind = 'lead'),
                 'quote', count(*) filter (where f.kind = 'quote'), 'task_done', count(*) filter (where f.kind = 'task_done'),
                 'move', count(*) filter (where f.kind = 'move'), 'total', count(*)) from public.sys_person_feed(v_e, v_since, null) f),
    'items', coalesce((select json_agg(json_build_object('at', f.at, 'kind', f.kind, 'summary', f.summary, 'route', f.route) order by f.at desc)
                        from public.sys_person_feed(v_e, v_since, 400) f), '[]'::json));
end;
$$;
revoke execute on function public.sys_person_activity(text, text) from public, anon;
grant execute on function public.sys_person_activity(text, text) to authenticated;

-- ---------- (4) كارت المخزن في الرئيسية ----------
-- inventory = view (admins: always). Opening-stock moves are not shown in «آخر الحركات».
create or replace function public.sys_stock_overview(p_company text default 'aix')
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.sys_can(p_company, 'inventory', 'view') then raise exception 'not allowed'; end if;
  return (with s as (
      select i.id, i.name, i.unit, coalesce(nullif(btrim(i.category), ''), 'أخرى') as cat, i.min_qty,
             (select coalesce(sum(st.qty), 0) from public.sys_stock st where st.item_id = i.id) as qty
        from public.sys_items i where i.company = p_company and i.active
    )
    select json_build_object(
      'company', p_company,
      'items', (select count(*) from s), 'qty', (select coalesce(sum(qty), 0) from s),
      'zero', (select count(*) from s where qty = 0),
      'low', (select count(*) from s where min_qty is not null and qty <= min_qty),
      'by_category', coalesce((select json_agg(json_build_object('category', c.cat, 'items', c.n, 'qty', c.q) order by c.q desc, c.cat)
                                from (select cat, count(*) as n, sum(qty) as q from s group by cat) c), '[]'::json),
      'top', coalesce((select json_agg(json_build_object('id', t.id, 'name', t.name, 'qty', t.qty, 'unit', t.unit) order by t.qty desc, t.name)
                        from (select * from s where qty > 0 order by qty desc, name limit 10) t), '[]'::json),
      'moves', coalesce((select json_agg(json_build_object('at', m.at, 'kind', m.kind, 'qty', m.qty, 'item_id', m.item_id, 'item', i.name,
                          'ref', m.ref, 'note', m.note, 'by_name', public.sys_name_of(m.by_email)) order by m.at desc)
                          from (select * from public.sys_moves m where m.company = p_company and coalesce(m.ref, '') not in ('STOCK30-11-2026','legacy-import')
                                   and m.kind <> 'transfer_in' order by m.at desc limit 8) m
                          join public.sys_items i on i.id = m.item_id), '[]'::json)));
end;
$$;
revoke execute on function public.sys_stock_overview(text) from public, anon;
grant execute on function public.sys_stock_overview(text) to authenticated;

commit;
