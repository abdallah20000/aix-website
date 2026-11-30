-- =====================================================================================
-- 117 — «نظام الشركة» (AIX) — العملاء وعروض الأسعار جوه السيستم (موديول sales)
-- لم يُنفّذ — عبدالله يضغط Run بنفسه | NOT RUN YET — Abdallah presses Run himself.
--
-- المشروع: Supabase بتاع AIX  (ref: xenrnhgxwhujyvtpwmsk)
-- SQL Editor: https://supabase.com/dashboard/project/xenrnhgxwhujyvtpwmsk/sql/new
-- الترتيب: بعد 114 ← 115 ← 116. الصق الملف كله، Run. آمن لو اتشغّل مرتين (create or replace، transaction واحدة).
--
-- الفكرة: مفيش نسخ داتا. السيستم بيقرا ويكتب في نفس جداول الـ CRM القديم (leads, follow_ups, quotations,
--   quotation_items, products, interactions, tasks, installations, app_settings, team_members) عن طريق دوال sys_crm_*
--   (security definer). الـ CRM القديم (crm.html) يفضل شغال زي ما هو على نفس الداتا.
--
-- مفيش ALTER / DROP / DELETE لأي جدول أو عمود أو policy أو داتا موجودة. مفيش جدول جديد.
--   الاستثناء الوحيد وقت الشغل (مش وقت الـ Run): تعديل عرض سعر «مسودة» بيبدّل بنوده (زي replace_quotation_items
--   في الـ CRM القديم بالظبط)، والبنود القديمة بتتكتب في sys_audit قبل ما تتبدّل.
--
-- مين يشوف إيه (موديول sales في sys_permissions، شركة aix):
--   الأدمن (sys_admins)       = كل العملاء وكل العروض، يوزّع العملاء، يوافق على الخصم
--   sales = view               = يشوف عملاءه وعروضه بس (قراية)
--   sales = edit               = + يضيف/يعدّل عملاءه، يسجّل متابعة، يعمل ويعدّل عروض أسعار (مسودة)، يطلّع PDF
--   sales = approve            = + يشوف العروض اللي مستنية موافقة خصم ويوافق/يرفض (الخصم اللي فوق 20%)
--   «عملاءه» = leads.created_by = إيميله، أو leads.assigned_to = إيميله أو اسمه في team_members.
--   «عروضه»  = quotations.created_by = إيميله، أو العرض على عميل من عملاءه.
--   العملاء القديمة اللي ملهاش صاحب يتعرف (created_by فاضي وassigned_to مش متربط بإيميل) = «مش متوزّع» — للأدمن بس.
-- قواعد العروض (نفس الـ CRM القديم، ومتطبّقة هنا على السيرفر):
--   سعر البند من الكتالوج ثابت، والخصم 0/10/20/30/40 بس — إلا لو الأدمن فتح app_settings.free_price / free_discount.
--   خصم إجمالي فوق 20% محتاج موافقة (أدمن أو sales=approve) قبل ما يتبعت. العرض اللي اتبعت ما يتعدّلش إلا من الأدمن.
--   قاعدة عبدالله: البيعة ما تتحسبش من غير عميل + عرض سعر — العميل ما يتقفلش «اتقفل ✓» (won) غير لو عنده عرض «اتقبل».
-- كل تغيير بيتكتب في sys_audit (action = crm.*)، وبيظهر في «مين عمل إيه» في شاشة الأدمن.
-- كمان: sys_apply_template (قوالب صلاحيات بضغطة)، sys_pending_signups (حسابات جديدة لسه من غير صلاحية)،
--   sys_crm_ownership (كام عميل/عرض لكل شخص + كام مش متوزّع).
--
-- UNDO (يدوي بس — بيمسح الدوال الجديدة بس، مفيش داتا):
--   drop function if exists public.sys_crm_owner_email(text), public.sys_crm_level(), public.sys_crm_lead_visible(text, text),
--     public.sys_crm_digits(text), public.sys_crm_me(), public.sys_crm_people(), public.sys_crm_leads(text, text, text),
--     public.sys_crm_lead_get(text), public.sys_crm_lead_save(text, jsonb), public.sys_crm_follow_up(text, text, text, date),
--     public.sys_crm_assign(text[], text), public.sys_crm_quotes(text, text), public.sys_crm_quote_get(text),
--     public.sys_crm_products(), public.sys_crm_quote_save(text, text, jsonb, jsonb), public.sys_crm_quote_discount(text, text, text),
--     public.sys_crm_quote_set_status(text, text), public.sys_crm_my_old_tasks(), public.sys_crm_ownership(),
--     public.sys_apply_template(text, text, text), public.sys_pending_signups();
--   (sys_activity_list يرجع لنسخة 115 لو شغّلت 115 تاني.)
-- =====================================================================================

begin;

-- ---------- internal helpers ----------
-- text from the old CRM (an email, or a team member's name like «هاجر») -> lower email, or null when it can't be tied to one person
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
  return null;
end;
$$;
revoke execute on function public.sys_crm_owner_email(text) from public, anon, authenticated;

-- my level in sales for aix: 0 none, 1 view, 2 edit, 3 approve; admins = 9
create or replace function public.sys_crm_level()
returns int language plpgsql stable security definer set search_path = '' as $$
declare v_me text := public.sys_my_email();
begin
  if v_me = '' then return 0; end if;
  if public.sys_is_admin() then return 9; end if;
  if not exists (select 1 from public.sys_companies c where c.id = 'aix' and c.active) then return 0; end if;
  return coalesce((select public.sys_rank(p.level) from public.sys_permissions p
                    where p.company = 'aix' and p.email = v_me and p.module = 'sales'), 0);
end;
$$;
revoke execute on function public.sys_crm_level() from public, anon, authenticated;

-- is this lead mine (created by me, or assigned to my email / my name)? admins: always
create or replace function public.sys_crm_lead_visible(p_created_by text, p_assigned_to text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.sys_is_admin()
      or (public.sys_my_email() <> '' and (
            lower(btrim(coalesce(p_created_by, ''))) = public.sys_my_email()
         or public.sys_crm_owner_email(p_assigned_to) = public.sys_my_email()));
$$;
revoke execute on function public.sys_crm_lead_visible(text, text) from public, anon, authenticated;

create or replace function public.sys_crm_digits(p text)
returns text language sql immutable set search_path = '' as $$
  select right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 10);
$$;
revoke execute on function public.sys_crm_digits(text) from public, anon, authenticated;

-- ---------- me / people ----------
create or replace function public.sys_crm_me()
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_lv int := public.sys_crm_level();
  v_fp boolean := false;
  v_fd boolean := false;
begin
  if v_lv = 0 then raise exception 'not allowed'; end if;
  begin
    select coalesce(s.free_price, false), coalesce(s.free_discount, false) into v_fp, v_fd from public.app_settings s where s.id = 1;
  exception when others then v_fp := false; v_fd := false;
  end;
  return json_build_object('level', v_lv, 'is_admin', v_lv = 9, 'free_price', coalesce(v_fp, false) or v_lv = 9,
                           'free_discount', coalesce(v_fd, false) or v_lv = 9);
end;
$$;
revoke execute on function public.sys_crm_me() from public, anon;
grant execute on function public.sys_crm_me() to authenticated;

-- who a lead can be given to (admin screen «توزيع»): admins + anyone with sales on aix
create or replace function public.sys_crm_people()
returns table (email text, name text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if public.sys_crm_level() = 0 then raise exception 'not allowed'; end if;
  return query
    select x.e, public.sys_name_of(x.e) from (
      select a.email as e from public.sys_admins a
      union select p.email from public.sys_permissions p where p.company = 'aix' and p.module = 'sales'
    ) x order by 2;
end;
$$;
revoke execute on function public.sys_crm_people() from public, anon;
grant execute on function public.sys_crm_people() to authenticated;

-- ---------- leads ----------
-- p_scope: 'mine' (default) | 'all' (admin) | 'unassigned' (admin). Returns {counts:{status:n}, total, rows:[...]} (max 500 rows)
create or replace function public.sys_crm_leads(p_q text default null, p_status text default null, p_scope text default 'mine')
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_lv    int := public.sys_crm_level();
  v_me    text := public.sys_my_email();
  v_q     text := nullif(btrim(coalesce(p_q, '')), '');
  v_scope text := coalesce(nullif(p_scope, ''), 'mine');
  v_out   json;
begin
  if v_lv = 0 then raise exception 'not allowed'; end if;
  if v_lv < 9 then v_scope := 'mine'; end if;
  with base as (
    select l.*, public.sys_crm_owner_email(l.assigned_to::text) as own_assigned,
           nullif(lower(btrim(coalesce(l.created_by::text, ''))), '') as own_created
      from public.leads l
  ), scoped as (
    select b.* from base b
     where case v_scope
             when 'all' then true
             when 'unassigned' then b.own_assigned is null and b.own_created is null
             else (b.own_created = v_me or b.own_assigned = v_me)
           end
  ), filtered as (
    select s.* from scoped s
     where (v_q is null or s.name::text ilike '%' || v_q || '%' or coalesce(s.area::text, '') ilike '%' || v_q || '%'
            or (public.sys_crm_digits(v_q) <> '' and public.sys_crm_digits(s.phone::text) like '%' || public.sys_crm_digits(v_q) || '%'))
  )
  select json_build_object(
    'scope', v_scope,
    'total', (select count(*) from filtered),
    'counts', coalesce((select json_object_agg(c.st, c.n) from (select f.status::text as st, count(*) as n from filtered f group by 1) c), '{}'::json),
    'rows', coalesce((select json_agg(r.j order by r.created_at desc) from (
        select f.created_at,
               (to_jsonb(f) - 'own_assigned' - 'own_created') || jsonb_build_object(
                 'id', f.id::text,
                 'owner_email', coalesce(f.own_assigned, f.own_created),
                 'owner_name', case when coalesce(f.own_assigned, f.own_created) is null then null
                                    else public.sys_name_of(coalesce(f.own_assigned, f.own_created)) end,
                 'unassigned', f.own_assigned is null and f.own_created is null,
                 'quote_count', (select count(*) from public.quotations q where q.lead_id::text = f.id::text),
                 'accepted_total', (select sum(q.total) from public.quotations q where q.lead_id::text = f.id::text and q.status = 'accepted'),
                 'last_follow_up_at', (select max(u.created_at) from public.follow_ups u where u.lead_id::text = f.id::text)
               ) as j
          from filtered f
         where p_status is null or p_status = '' or f.status::text = p_status
         order by f.created_at desc
         limit 500) r), '[]'::json)
  ) into v_out;
  return v_out;
end;
$$;
revoke execute on function public.sys_crm_leads(text, text, text) from public, anon;
grant execute on function public.sys_crm_leads(text, text, text) to authenticated;

-- one lead with everything around it
create or replace function public.sys_crm_lead_get(p_id text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_lv   int := public.sys_crm_level();
  v_lead jsonb;
  v_ok   boolean;
  v_ph   text;
  v_inst json := '[]'::json;
  v_int  json := '[]'::json;
  v_tsk  json := '[]'::json;
begin
  if v_lv = 0 then raise exception 'not allowed'; end if;
  select to_jsonb(l), public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text), public.sys_crm_digits(l.phone::text)
    into v_lead, v_ok, v_ph from public.leads l where l.id::text = p_id;
  if v_lead is null then raise exception 'lead not found'; end if;
  if not v_ok then raise exception 'not allowed'; end if;
  v_lead := v_lead || jsonb_build_object('id', p_id,
    'owner_email', coalesce(public.sys_crm_owner_email(v_lead ->> 'assigned_to'), nullif(lower(btrim(coalesce(v_lead ->> 'created_by', ''))), '')));
  v_lead := v_lead || jsonb_build_object('owner_name', case when v_lead ->> 'owner_email' is null then null else public.sys_name_of(v_lead ->> 'owner_email') end);
  -- the old CRM's task screen logs calls in «interactions»; installs are matched by phone (installations has no lead link)
  begin
    select coalesce(json_agg(to_jsonb(i) order by i.created_at desc), '[]'::json) into v_int
      from public.interactions i where i.lead_id::text = p_id;
  exception when undefined_table or undefined_column then v_int := '[]'::json;
  end;
  begin
    select coalesce(json_agg(to_jsonb(t) || jsonb_build_object('id', t.id::text) order by t.due_at nulls last), '[]'::json) into v_tsk
      from public.tasks t where t.lead_id::text = p_id and t.status = 'open';
  exception when undefined_table or undefined_column then v_tsk := '[]'::json;
  end;
  if v_ph <> '' then
    begin
      select coalesce(json_agg(json_build_object('id', s.id::text, 'customer_name', s.customer_name, 'area', s.area,
               'technician', s.technician, 'scheduled_date', s.scheduled_date, 'scheduled_time', s.scheduled_time,
               'status', s.status, 'notes', s.notes) order by s.scheduled_date desc nulls last), '[]'::json) into v_inst
        from public.installations s where public.sys_crm_digits(s.phone::text) = v_ph;
    exception when undefined_table or undefined_column then v_inst := '[]'::json;
    end;
  end if;
  return json_build_object(
    'lead', v_lead,
    'can_edit', v_lv >= 2,
    'follow_ups', coalesce((select json_agg(json_build_object('note', u.note, 'done_by', u.done_by,
                    'done_by_name', public.sys_name_of(u.done_by::text), 'created_at', u.created_at) order by u.created_at desc)
                    from public.follow_ups u where u.lead_id::text = p_id), '[]'::json),
    'interactions', v_int,
    'tasks', v_tsk,
    'installations', v_inst,
    'quotations', coalesce((select json_agg(json_build_object('id', q.id::text, 'quote_number', q.quote_number, 'quote_date', q.quote_date,
                    'total', q.total, 'status', q.status, 'discount_status', q.discount_status, 'created_by', q.created_by)
                    order by q.created_at desc) from public.quotations q where q.lead_id::text = p_id), '[]'::json)
  );
end;
$$;
revoke execute on function public.sys_crm_lead_get(text) from public, anon;
grant execute on function public.sys_crm_lead_get(text) to authenticated;

-- add (p_id null) or edit a lead. p_data keys: name, phone, area, source, client_type, status, budget, next_follow_up, notes,
-- assigned_to (admin only). Returns the lead id. Refuses a phone that is already a lead.
create or replace function public.sys_crm_lead_save(p_id text, p_data jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_lv   int := public.sys_crm_level();
  v_me   text := public.sys_my_email();
  v_d    jsonb := coalesce(p_data, '{}'::jsonb);
  r      public.leads%rowtype;
  v_old  jsonb;
  v_id   public.leads.id%type;
  v_dup  text;
  v_ok   boolean;
  v_to   text;
begin
  if v_lv < 2 then raise exception 'not allowed'; end if;
  -- clean the text fields; empty -> null
  select jsonb_object_agg(k, case when jsonb_typeof(v) = 'string' and btrim(v #>> '{}') = '' then 'null'::jsonb
                                  when jsonb_typeof(v) = 'string' then to_jsonb(btrim(v #>> '{}')) else v end)
    into v_d from jsonb_each(v_d) as e(k, v)
   where k in ('name','phone','area','source','client_type','status','budget','next_follow_up','notes','assigned_to');
  v_d := coalesce(v_d, '{}'::jsonb);
  if v_d ? 'status' and (v_d ->> 'status') is not null
     and (v_d ->> 'status') not in ('new','contacted','visit_scheduled','site_visit','quotation_sent','negotiation','won','lost') then
    raise exception 'bad status';
  end if;
  if v_d ? 'source' and (v_d ->> 'source') is not null
     and (v_d ->> 'source') not in ('instagram','facebook','whatsapp','referral','field_visit','website','dealer','other') then
    raise exception 'bad source';
  end if;
  if v_d ? 'client_type' and (v_d ->> 'client_type') is not null and (v_d ->> 'client_type') not in ('end_customer','dealer') then
    raise exception 'bad client type';
  end if;
  if v_d ? 'assigned_to' then
    if v_lv < 9 then v_d := v_d - 'assigned_to';
    elsif (v_d ->> 'assigned_to') is not null then
      v_to := lower(v_d ->> 'assigned_to');
      if position('@' in v_to) = 0 then raise exception 'bad email'; end if;
      v_d := v_d || jsonb_build_object('assigned_to', v_to);
    end if;
  end if;
  r := jsonb_populate_record(null::public.leads, v_d);

  if p_id is null or p_id = '' then
    if coalesce(btrim(r.name::text), '') = '' then raise exception 'name required'; end if;
    if length(public.sys_crm_digits(r.phone::text)) < 8 then raise exception 'phone required'; end if;
    select l.name::text into v_dup from public.leads l
     where public.sys_crm_digits(l.phone::text) = public.sys_crm_digits(r.phone::text) limit 1;
    if v_dup is not null then raise exception 'duplicate phone: %', v_dup; end if;
    if coalesce(r.status::text, 'new') = 'won' then raise exception 'won needs an accepted quotation'; end if;
    insert into public.leads (name, phone, area, source, client_type, status, budget, assigned_to, next_follow_up, notes, created_by)
    values (r.name, r.phone, r.area, coalesce(r.source, 'other'), coalesce(r.client_type, 'end_customer'), coalesce(r.status, 'new'),
            r.budget, coalesce(case when v_lv = 9 then r.assigned_to end, v_me), r.next_follow_up, r.notes, v_me)
    returning id into v_id;
    perform public.sys_log('crm.lead.create', 'aix', v_id::text,
      jsonb_build_object('summary', 'عميل جديد «' || r.name || '»', 'name', r.name));
    return v_id::text;
  end if;

  select to_jsonb(l), public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text) into v_old, v_ok
    from public.leads l where l.id::text = p_id for update;
  if v_old is null then raise exception 'lead not found'; end if;
  if not v_ok then raise exception 'not allowed'; end if;
  if v_d ? 'name' and coalesce(btrim(r.name::text), '') = '' then raise exception 'name required'; end if;
  if v_d ? 'phone' and length(public.sys_crm_digits(r.phone::text)) < 8 then raise exception 'phone required'; end if;
  if v_d ? 'phone' and public.sys_crm_digits(r.phone::text) <> public.sys_crm_digits(v_old ->> 'phone') then
    select l.name::text into v_dup from public.leads l
     where public.sys_crm_digits(l.phone::text) = public.sys_crm_digits(r.phone::text) and l.id::text <> p_id limit 1;
    if v_dup is not null then raise exception 'duplicate phone: %', v_dup; end if;
  end if;
  if v_d ->> 'status' = 'won' and coalesce(v_old ->> 'status', '') <> 'won'
     and not exists (select 1 from public.quotations q where q.lead_id::text = p_id and q.status = 'accepted') then
    raise exception 'won needs an accepted quotation';
  end if;
  update public.leads l set
    name           = case when v_d ? 'name' then r.name else l.name end,
    phone          = case when v_d ? 'phone' then r.phone else l.phone end,
    area           = case when v_d ? 'area' then r.area else l.area end,
    source         = case when v_d ? 'source' then coalesce(r.source, l.source) else l.source end,
    client_type    = case when v_d ? 'client_type' then coalesce(r.client_type, l.client_type) else l.client_type end,
    status         = case when v_d ? 'status' then coalesce(r.status, l.status) else l.status end,
    budget         = case when v_d ? 'budget' then r.budget else l.budget end,
    assigned_to    = case when v_d ? 'assigned_to' then r.assigned_to else l.assigned_to end,
    next_follow_up = case when v_d ? 'next_follow_up' then r.next_follow_up else l.next_follow_up end,
    notes          = case when v_d ? 'notes' then r.notes else l.notes end
   where l.id::text = p_id;
  perform public.sys_log('crm.lead.update', 'aix', p_id,
    jsonb_build_object('summary', 'تعديل عميل «' || coalesce(r.name::text, v_old ->> 'name') || '»',
                       'before', v_old, 'changes', v_d));
  return p_id;
end;
$$;
revoke execute on function public.sys_crm_lead_save(text, jsonb) from public, anon;
grant execute on function public.sys_crm_lead_save(text, jsonb) to authenticated;

-- a follow-up note (+ optional new status / next follow-up date), same as the old CRM's follow-up box
create or replace function public.sys_crm_follow_up(p_lead text, p_note text, p_status text default null, p_next date default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_lv   int := public.sys_crm_level();
  v_me   text := public.sys_my_email();
  v_name text;
  v_ok   boolean;
  v_st   text;
begin
  if v_lv < 2 then raise exception 'not allowed'; end if;
  if length(btrim(coalesce(p_note, ''))) < 2 then raise exception 'note required'; end if;
  select l.name::text, public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text), l.status::text
    into v_name, v_ok, v_st from public.leads l where l.id::text = p_lead;
  if v_name is null then raise exception 'lead not found'; end if;
  if not v_ok then raise exception 'not allowed'; end if;
  if nullif(p_status, '') is not null then
    if p_status not in ('new','contacted','visit_scheduled','site_visit','quotation_sent','negotiation','won','lost') then
      raise exception 'bad status';
    end if;
    if p_status = 'won' and v_st is distinct from 'won'
       and not exists (select 1 from public.quotations q where q.lead_id::text = p_lead and q.status = 'accepted') then
      raise exception 'won needs an accepted quotation';
    end if;
  end if;
  insert into public.follow_ups (lead_id, note, done_by)
  select l.id, btrim(p_note), v_me from public.leads l where l.id::text = p_lead;
  if nullif(p_status, '') is not null or p_next is not null then
    update public.leads l set status = coalesce(nullif(p_status, ''), l.status), next_follow_up = coalesce(p_next, l.next_follow_up)
     where l.id::text = p_lead;
  end if;
  perform public.sys_log('crm.followup', 'aix', p_lead,
    jsonb_build_object('summary', 'متابعة على «' || v_name || '»', 'note', btrim(p_note), 'status', nullif(p_status, ''), 'next', p_next));
end;
$$;
revoke execute on function public.sys_crm_follow_up(text, text, text, date) from public, anon;
grant execute on function public.sys_crm_follow_up(text, text, text, date) to authenticated;

-- admin: give leads to a person (assigned_to := email). p_email null = take the person off (back to «مش متوزّع» if nobody created it)
create or replace function public.sys_crm_assign(p_ids text[], p_email text)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_to text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_n  int;
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  if v_to is not null and position('@' in v_to) = 0 then raise exception 'bad email'; end if;
  perform public.sys_log('crm.assign', 'aix', v_to,
    jsonb_build_object('summary', 'توزيع ' || coalesce(array_length(p_ids, 1), 0) || ' عميل على ' || coalesce(v_to, 'محدش'),
                       'before', (select jsonb_agg(jsonb_build_object('id', l.id::text, 'assigned_to', l.assigned_to))
                                    from public.leads l where l.id::text = any(p_ids))));
  update public.leads l set assigned_to = v_to where l.id::text = any(coalesce(p_ids, '{}'));
  get diagnostics v_n = row_count;
  if v_to is not null and v_n > 0 then
    perform public.sys_notify('aix', array[v_to], public.sys_my_email(), 'crm.assign', 'عملاء جداد ليك — AIX',
      v_n || ' عميل اتوزّعوا عليك', jsonb_build_object('route', 'clients'));
  end if;
  return v_n;
end;
$$;
revoke execute on function public.sys_crm_assign(text[], text) from public, anon;
grant execute on function public.sys_crm_assign(text[], text) to authenticated;

-- ---------- quotations ----------
create or replace function public.sys_crm_quotes(p_q text default null, p_status text default null)
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_lv int := public.sys_crm_level();
  v_me text := public.sys_my_email();
  v_q  text := nullif(btrim(coalesce(p_q, '')), '');
begin
  if v_lv = 0 then raise exception 'not allowed'; end if;
  return coalesce((select json_agg(x.j order by x.created_at desc) from (
    select q.created_at, json_build_object('id', q.id::text, 'quote_number', q.quote_number, 'quote_date', q.quote_date,
             'client_name', q.client_name, 'lead_id', q.lead_id::text, 'lead_name', l.name, 'total', q.total, 'status', q.status,
             'discount_status', q.discount_status, 'created_by', q.created_by, 'created_by_name', public.sys_name_of(q.created_by::text)) as j
      from public.quotations q left join public.leads l on l.id::text = q.lead_id::text
     where (v_lv = 9 or lower(coalesce(q.created_by::text, '')) = v_me
            or (v_lv >= 3 and q.discount_status::text = 'pending')
            or (l.id is not null and public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text)))
       and (p_status is null or p_status = '' or q.status::text = p_status
            or (p_status = 'disc_pending' and q.discount_status::text = 'pending'))
       and (v_q is null or coalesce(q.quote_number::text, '') ilike '%' || v_q || '%' or coalesce(q.client_name::text, '') ilike '%' || v_q || '%'
            or coalesce(l.name::text, '') ilike '%' || v_q || '%')
     order by q.created_at desc limit 500) x), '[]'::json);
end;
$$;
revoke execute on function public.sys_crm_quotes(text, text) from public, anon;
grant execute on function public.sys_crm_quotes(text, text) to authenticated;

create or replace function public.sys_crm_quote_get(p_id text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_lv int := public.sys_crm_level();
  v_me text := public.sys_my_email();
  v_q  jsonb;
  v_l  record;
begin
  if v_lv = 0 then raise exception 'not allowed'; end if;
  select to_jsonb(q) into v_q from public.quotations q where q.id::text = p_id;
  if v_q is null then raise exception 'quotation not found'; end if;
  select l.id::text as id, l.name::text as name, l.phone::text as phone, l.client_type::text as client_type,
         public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text) as ok
    into v_l from public.leads l where l.id::text = v_q ->> 'lead_id';
  if not (v_lv = 9 or lower(coalesce(v_q ->> 'created_by', '')) = v_me or coalesce(v_l.ok, false)
          or (v_lv >= 3 and v_q ->> 'discount_status' = 'pending')) then raise exception 'not allowed'; end if;
  return json_build_object(
    'quote', v_q || jsonb_build_object('id', p_id, 'lead_id', v_q ->> 'lead_id'),
    'lead', case when v_l.id is null then null else json_build_object('id', v_l.id, 'name', v_l.name, 'phone', v_l.phone, 'client_type', v_l.client_type) end,
    'items', coalesce((select json_agg(json_build_object('product_id', i.product_id::text, 'name', i.name, 'description', i.description,
               'room', i.room, 'qty', i.qty, 'unit_price', i.unit_price, 'discount_pct', i.discount_pct,
               'image_url', p.image_url) order by i.sort_order)
               from public.quotation_items i left join public.products p on p.id::text = i.product_id::text
              where i.quotation_id::text = p_id), '[]'::json),
    'can_edit', v_lv = 9 or (v_lv >= 2 and v_q ->> 'status' = 'draft'),
    'can_review', v_lv >= 3
  );
end;
$$;
revoke execute on function public.sys_crm_quote_get(text) from public, anon;
grant execute on function public.sys_crm_quote_get(text) to authenticated;

-- the catalog for the quote picker: only the columns the old CRM shows sales (no cost / supplier)
create or replace function public.sys_crm_products()
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if public.sys_crm_level() < 1 then raise exception 'not allowed'; end if;
  return coalesce((select json_agg(json_build_object('id', p.id::text, 'code', p.code, 'name', p.name, 'description', p.description,
           'category', p.category, 'brand', p.brand, 'end_user_price', p.end_user_price, 'dealer_price', p.dealer_price,
           'image_url', p.image_url) order by p.category, p.name)
      from public.products p where coalesce(p.active, true)), '[]'::json);
end;
$$;
revoke execute on function public.sys_crm_products() from public, anon;
grant execute on function public.sys_crm_products() to authenticated;

-- add (p_id null, p_lead required) or edit a quotation with its lines. Prices / discounts / totals are checked and
-- worked out here (the page can't send its own total). p_head keys: client_name, client_type, quote_date, valid_until,
-- notes, terms, install_pct, discount_pct, status (admin only: any; others: draft).
-- p_items: [{product_id, name, description, room, qty, unit_price, discount_pct}]
create or replace function public.sys_crm_quote_save(p_id text, p_lead text, p_head jsonb, p_items jsonb)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_lv     int := public.sys_crm_level();
  v_me     text := public.sys_my_email();
  v_admin  boolean := public.sys_crm_level() = 9;
  v_fp     boolean := false;
  v_fd     boolean := false;
  v_h      jsonb := coalesce(p_head, '{}'::jsonb);
  v_old    jsonb;
  v_lead   record;
  v_type   text;
  v_items  jsonb := '[]'::jsonb;
  it       jsonb;
  v_p      record;
  v_price  numeric;
  v_qty    numeric;
  v_dp     numeric;
  v_gross  numeric := 0;
  v_sub    numeric := 0;
  v_ipct   numeric;
  v_inst   numeric;
  v_tdp    numeric;
  v_disc   numeric;
  v_total  numeric;
  v_need   boolean;
  v_dstat  text;
  v_status text;
  v_qid    public.quotations.id%type;
  v_num    text;
  n        int := 0;
  hr       public.quotations%rowtype;
begin
  if v_lv < 2 then raise exception 'not allowed'; end if;
  begin
    select coalesce(s.free_price, false), coalesce(s.free_discount, false) into v_fp, v_fd from public.app_settings s where s.id = 1;
  exception when others then v_fp := false; v_fd := false;
  end;
  v_fp := coalesce(v_fp, false) or v_admin; v_fd := coalesce(v_fd, false) or v_admin;

  if p_id is not null and p_id <> '' then
    select to_jsonb(q) into v_old from public.quotations q where q.id::text = p_id for update;
    if v_old is null then raise exception 'quotation not found'; end if;
    p_lead := v_old ->> 'lead_id';
    if not v_admin and v_old ->> 'status' <> 'draft' then raise exception 'quote is locked'; end if;
  end if;
  select l.id::text as id, l.name::text as name, l.client_type::text as client_type,
         public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text) as ok
    into v_lead from public.leads l where l.id::text = p_lead;
  if v_lead.id is null then raise exception 'a quotation needs a client'; end if;
  if not (v_lead.ok or (v_old is not null and lower(coalesce(v_old ->> 'created_by', '')) = v_me)) then raise exception 'not allowed'; end if;

  v_type := coalesce(nullif(v_h ->> 'client_type', ''), case when v_lead.client_type = 'dealer' then 'dealer' else 'end_customer' end);
  if v_type not in ('end_customer','dealer') then raise exception 'bad client type'; end if;
  v_status := coalesce(nullif(v_h ->> 'status', ''), v_old ->> 'status', 'draft');
  if v_status not in ('draft','sent','accepted','rejected') then raise exception 'bad status'; end if;
  if not v_admin then v_status := 'draft'; end if;

  if jsonb_typeof(coalesce(p_items, 'null'::jsonb)) <> 'array' then raise exception 'add at least one line'; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    if coalesce(btrim(it ->> 'name'), '') = '' then continue; end if;
    v_qty := nullif(it ->> 'qty', '')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'qty must be more than zero'; end if;
    v_dp := least(greatest(coalesce(nullif(it ->> 'discount_pct', '')::numeric, 0), 0), 100);
    if not v_fd and v_dp not in (0, 10, 20, 30, 40) then raise exception 'discount not allowed'; end if;
    v_price := greatest(coalesce(nullif(it ->> 'unit_price', '')::numeric, 0), 0);
    if nullif(it ->> 'product_id', '') is not null then
      select p.end_user_price::numeric as eu, p.dealer_price::numeric as dl into v_p
        from public.products p where p.id::text = it ->> 'product_id';
      if not found then raise exception 'product not found'; end if;
      if not v_fp then v_price := coalesce(case when v_type = 'dealer' then coalesce(v_p.dl, v_p.eu) else v_p.eu end, 0); end if;
    end if;
    v_gross := v_gross + v_qty * v_price;
    v_sub := round(v_sub + v_qty * v_price * (1 - v_dp / 100), 2);
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'product_id', nullif(it ->> 'product_id', ''), 'name', btrim(it ->> 'name'), 'description', nullif(btrim(coalesce(it ->> 'description', '')), ''),
      'room', nullif(btrim(coalesce(it ->> 'room', '')), ''), 'qty', v_qty, 'unit_price', v_price, 'discount_pct', v_dp, 'sort_order', n));
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'add at least one line'; end if;

  v_ipct := least(greatest(coalesce(nullif(v_h ->> 'install_pct', '')::numeric, 0), 0), 100);
  v_tdp  := least(greatest(coalesce(nullif(v_h ->> 'discount_pct', '')::numeric, 0), 0), 100);
  if not v_fd and v_tdp not in (0, 10, 20, 30, 40) then raise exception 'discount not allowed'; end if;
  v_inst  := round(v_sub * v_ipct / 100);
  v_disc  := round((v_sub + v_inst) * v_tdp / 100);
  v_total := round(v_sub + v_inst - v_disc, 2);
  -- same rule as the old CRM: approval only when the overall discount (lines + whole quote) is above 20%
  v_need := case when v_gross <= 0 then v_tdp > 20 else 1 - v_sub * (1 - v_tdp / 100) / v_gross > 0.2001 end;
  v_dstat := case
    when not v_need then 'none'
    when v_admin then coalesce(v_old ->> 'discount_status', 'none')
    when v_old ->> 'discount_status' = 'approved' and (v_old ->> 'total')::numeric = v_total
         and (v_old ->> 'discount_amount')::numeric = v_disc and (v_old ->> 'subtotal')::numeric = v_sub then 'approved'
    when v_old ->> 'discount_status' = 'pending' and (v_old ->> 'total')::numeric = v_total then 'pending'
    else 'none' end;

  hr := jsonb_populate_record(null::public.quotations, jsonb_build_object(
    'client_name', coalesce(nullif(btrim(coalesce(v_h ->> 'client_name', '')), ''), v_lead.name),
    'client_type', v_type, 'quote_date', coalesce(nullif(v_h ->> 'quote_date', ''), to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD')),
    'valid_until', nullif(v_h ->> 'valid_until', ''), 'status', v_status,
    'subtotal', v_sub, 'install_pct', v_ipct, 'install_amount', v_inst, 'discount_pct', v_tdp, 'discount_amount', v_disc, 'total', v_total,
    'notes', nullif(btrim(coalesce(v_h ->> 'notes', '')), ''), 'terms', nullif(btrim(coalesce(v_h ->> 'terms', '')), '')));

  if v_old is null then
    insert into public.quotations (lead_id, client_name, client_type, quote_date, valid_until, status, subtotal, install_pct,
                                   install_amount, discount_pct, discount_amount, total, notes, terms, created_by)
    select l.id, hr.client_name, hr.client_type, hr.quote_date, hr.valid_until, hr.status, hr.subtotal, hr.install_pct,
           hr.install_amount, hr.discount_pct, hr.discount_amount, hr.total, hr.notes, hr.terms, v_me
      from public.leads l where l.id::text = p_lead
    returning id into v_qid;
  else
    update public.quotations q set client_name = hr.client_name, client_type = hr.client_type, quote_date = hr.quote_date,
           valid_until = hr.valid_until, status = hr.status, subtotal = hr.subtotal, install_pct = hr.install_pct,
           install_amount = hr.install_amount, discount_pct = hr.discount_pct, discount_amount = hr.discount_amount,
           total = hr.total, notes = hr.notes, terms = hr.terms
     where q.id::text = p_id returning q.id into v_qid;
    -- keep the old lines in the audit before they are replaced (the old CRM's replace_quotation_items does the same swap)
    perform public.sys_log('crm.quote.lines_replaced', 'aix', p_id, jsonb_build_object('summary', 'بنود العرض القديمة',
      'old_lines', (select jsonb_agg(to_jsonb(i)) from public.quotation_items i where i.quotation_id::text = p_id)));
    delete from public.quotation_items i where i.quotation_id = v_qid;
  end if;
  insert into public.quotation_items (quotation_id, product_id, name, description, room, qty, unit_price, discount_pct, sort_order)
  select v_qid, x.product_id, x.name, x.description, x.room, x.qty, x.unit_price, x.discount_pct, x.sort_order
    from jsonb_populate_recordset(null::public.quotation_items, v_items) x;
  update public.quotations q set discount_status = v_dstat where q.id = v_qid and q.discount_status is distinct from v_dstat;
  select q.quote_number::text, q.discount_status::text into v_num, v_dstat from public.quotations q where q.id = v_qid;
  perform public.sys_log(case when v_old is null then 'crm.quote.create' else 'crm.quote.update' end, 'aix', v_qid::text,
    jsonb_build_object('summary', case when v_old is null then 'عرض سعر جديد ' else 'تعديل عرض سعر ' end || coalesce(v_num, '')
                                  || ' لـ «' || v_lead.name || '» — ' || v_total || ' ج',
                       'total', v_total, 'lead', p_lead, 'before', v_old));
  return json_build_object('id', v_qid::text, 'quote_number', v_num, 'total', v_total, 'subtotal', v_sub,
                            'install_amount', v_inst, 'discount_amount', v_disc, 'discount_status', v_dstat, 'needs_approval', v_need);
end;
$$;
revoke execute on function public.sys_crm_quote_save(text, text, jsonb, jsonb) from public, anon;
grant execute on function public.sys_crm_quote_save(text, text, jsonb, jsonb) to authenticated;

-- discount approval: p_action 'request' (owner, edit) | 'approve' / 'reject' (admin or sales=approve)
create or replace function public.sys_crm_quote_discount(p_id text, p_action text, p_note text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_lv  int := public.sys_crm_level();
  v_me  text := public.sys_my_email();
  v_q   record;
  v_ok  boolean;
begin
  select q.id::text as id, q.quote_number::text as num, q.created_by::text as created_by, q.status::text as status,
         q.discount_status::text as dstat,
         l.created_by::text as lc, l.assigned_to::text as la, l.name::text as lname
    into v_q from public.quotations q left join public.leads l on l.id::text = q.lead_id::text where q.id::text = p_id;
  if v_q.id is null then raise exception 'quotation not found'; end if;
  v_ok := v_lv = 9 or lower(coalesce(v_q.created_by, '')) = v_me or public.sys_crm_lead_visible(v_q.lc, v_q.la)
          or (v_lv >= 3 and v_q.dstat = 'pending' and p_action in ('approve','reject'));
  if not v_ok or v_lv < 2 then raise exception 'not allowed'; end if;
  if p_action = 'request' then
    update public.quotations q set discount_status = 'pending', discount_requested_by = v_me, discount_requested_at = now(), discount_note = null
     where q.id::text = p_id;
    perform public.sys_notify('aix', public.sys_recipients('aix', 'sales', 'approve'), v_me, 'crm.discount', 'خصم مستني موافقتك — AIX',
      public.sys_name_of(v_me) || ' طالب موافقة على خصم في العرض ' || coalesce(v_q.num, '') || ' («' || coalesce(v_q.lname, '') || '»)',
      jsonb_build_object('route', 'quote/' || p_id));
  elsif p_action in ('approve','reject') then
    if v_lv < 3 then raise exception 'not allowed'; end if;
    if p_action = 'reject' and length(btrim(coalesce(p_note, ''))) = 0 then raise exception 'reason required'; end if;
    update public.quotations q set discount_status = case when p_action = 'approve' then 'approved' else 'rejected' end,
           discount_note = nullif(btrim(coalesce(p_note, '')), '')
     where q.id::text = p_id;
    perform public.sys_notify('aix', array[lower(coalesce(v_q.created_by, ''))], v_me, 'crm.discount',
      case when p_action = 'approve' then 'الخصم اتوافق عليه' else 'الخصم اترفض' end,
      'العرض ' || coalesce(v_q.num, '') || coalesce(' — ' || nullif(btrim(coalesce(p_note, '')), ''), ''), jsonb_build_object('route', 'quote/' || p_id));
  else
    raise exception 'bad action';
  end if;
  perform public.sys_log('crm.quote.discount', 'aix', p_id, jsonb_build_object('summary',
    case p_action when 'request' then 'طلب موافقة خصم' when 'approve' then 'موافقة على خصم' else 'رفض خصم' end || ' — العرض ' || coalesce(v_q.num, ''),
    'note', p_note));
  return case p_action when 'request' then 'pending' when 'approve' then 'approved' else 'rejected' end;
end;
$$;
revoke execute on function public.sys_crm_quote_discount(text, text, text) from public, anon;
grant execute on function public.sys_crm_quote_discount(text, text, text) to authenticated;

-- status: 'sent' when the PDF goes out (refused while a discount above 20% is not approved), 'accepted' / 'rejected' by the owner
create or replace function public.sys_crm_quote_set_status(p_id text, p_status text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_lv  int := public.sys_crm_level();
  v_me  text := public.sys_my_email();
  v_q   jsonb;
  v_l   record;
  v_gross numeric;
  v_need boolean;
begin
  if v_lv < 2 then raise exception 'not allowed'; end if;
  if p_status not in ('sent','accepted','rejected','draft') then raise exception 'bad status'; end if;
  select to_jsonb(q) into v_q from public.quotations q where q.id::text = p_id for update;
  if v_q is null then raise exception 'quotation not found'; end if;
  select l.name::text as name, public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text) as ok
    into v_l from public.leads l where l.id::text = v_q ->> 'lead_id';
  if not (v_lv = 9 or lower(coalesce(v_q ->> 'created_by', '')) = v_me or coalesce(v_l.ok, false)) then raise exception 'not allowed'; end if;
  if p_status = 'draft' and v_lv < 9 then raise exception 'not allowed'; end if;
  if p_status = v_q ->> 'status' then return p_status; end if;
  if p_status = 'sent' and v_lv < 9 then
    select coalesce(sum(i.qty * i.unit_price), 0) into v_gross from public.quotation_items i where i.quotation_id::text = p_id;
    v_need := case when v_gross <= 0 then (v_q ->> 'discount_pct')::numeric > 20
                   else 1 - (v_q ->> 'subtotal')::numeric * (1 - coalesce((v_q ->> 'discount_pct')::numeric, 0) / 100) / v_gross > 0.2001 end;
    if v_need and coalesce(v_q ->> 'discount_status', '') <> 'approved' then raise exception 'discount needs approval'; end if;
  end if;
  update public.quotations q set status = p_status where q.id::text = p_id;
  perform public.sys_log('crm.quote.status', 'aix', p_id, jsonb_build_object('summary',
    'العرض ' || coalesce(v_q ->> 'quote_number', '') || ' بقى ' ||
    case p_status when 'sent' then 'اتبعت' when 'accepted' then 'اتقبل' when 'rejected' then 'اترفض' else 'مسودة' end
    || ' («' || coalesce(v_l.name, '') || '»)', 'from', v_q ->> 'status', 'to', p_status));
  return p_status;
end;
$$;
revoke execute on function public.sys_crm_quote_set_status(text, text) from public, anon;
grant execute on function public.sys_crm_quote_set_status(text, text) to authenticated;

-- open tasks from the old CRM (public.tasks) that are on me — read only (they are closed from the old CRM for now)
create or replace function public.sys_crm_my_old_tasks()
returns json language plpgsql stable security definer set search_path = '' as $$
declare v_out json := '[]'::json;
begin
  if public.sys_crm_level() = 0 then raise exception 'not allowed'; end if;
  begin
    select coalesce(json_agg(json_build_object('id', t.id::text, 'lead_id', t.lead_id::text, 'lead_name', l.name, 'type', t.type,
             'title', t.title, 'due_at', t.due_at) order by t.due_at nulls last), '[]'::json) into v_out
      from public.tasks t left join public.leads l on l.id::text = t.lead_id::text
     where t.status = 'open' and public.sys_crm_owner_email(t.assigned_to::text) = public.sys_my_email();
  exception when undefined_table or undefined_column then v_out := '[]'::json;
  end;
  return v_out;
end;
$$;
revoke execute on function public.sys_crm_my_old_tasks() from public, anon;
grant execute on function public.sys_crm_my_old_tasks() to authenticated;

-- admin: whose is what — per email: leads, quotations, follow-ups, open old tasks; plus the «مش متوزّع» line (email null)
create or replace function public.sys_crm_ownership()
returns table (email text, name text, leads bigint, quotations bigint, follow_ups bigint, open_tasks bigint, has_account boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  return query
  with lo as (
    select coalesce(public.sys_crm_owner_email(l.assigned_to::text), nullif(lower(btrim(coalesce(l.created_by::text, ''))), '')) as e
      from public.leads l
  ), qo as (
    select coalesce(nullif(lower(btrim(coalesce(q.created_by::text, ''))), ''),
                    public.sys_crm_owner_email(l.assigned_to::text), nullif(lower(btrim(coalesce(l.created_by::text, ''))), '')) as e
      from public.quotations q left join public.leads l on l.id::text = q.lead_id::text
  ), fo as (
    select nullif(lower(btrim(coalesce(u.done_by::text, ''))), '') as e from public.follow_ups u
  ), tko as (
    select public.sys_crm_owner_email(t.assigned_to::text) as e from public.tasks t where t.status = 'open'
  ), al as (
    select e from lo union select e from qo union select e from fo union select e from tko
  )
  select a.e, case when a.e is null then 'مش متوزّع' else public.sys_name_of(a.e) end,
         (select count(*) from lo where lo.e is not distinct from a.e),
         (select count(*) from qo where qo.e is not distinct from a.e),
         (select count(*) from fo where fo.e is not distinct from a.e),
         (select count(*) from tko where tko.e is not distinct from a.e),
         case when a.e is null then null else exists (select 1 from auth.users u where lower(u.email) = a.e) end
    from (select distinct e from al) a
   order by a.e nulls last;
end;
$$;
revoke execute on function public.sys_crm_ownership() from public, anon;
grant execute on function public.sys_crm_ownership() to authenticated;

-- ---------- admin: permission templates + new sign-ups ----------
-- p_template: sales = sales edit + tasks edit | tech = tasks edit + inventory view | ops = every module edit
-- applies exactly the template on that company (modules outside the template are taken off)
create or replace function public.sys_apply_template(p_company text, p_email text, p_template text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_e   text := lower(btrim(coalesce(p_email, '')));
  v_set jsonb;
  m     text;
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  if v_e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'bad email'; end if;
  if not exists (select 1 from public.sys_companies c where c.id = p_company and c.active) then raise exception 'bad company'; end if;
  v_set := case p_template
    when 'sales' then '{"sales":"edit","tasks":"edit"}'::jsonb
    when 'tech'  then '{"tasks":"edit","inventory":"view"}'::jsonb
    when 'ops'   then '{"users":"edit","tasks":"edit","inventory":"edit","sales":"edit","purchasing":"edit","accounts":"edit","projects":"edit","hr":"edit","reports":"edit"}'::jsonb
    else null end;
  if v_set is null then raise exception 'bad template'; end if;
  foreach m in array array['users','tasks','inventory','sales','purchasing','accounts','projects','hr','reports'] loop
    if v_set ? m then
      insert into public.sys_permissions (company, email, module, level, granted_by)
      values (p_company, v_e, m, v_set ->> m, public.sys_my_email())
      on conflict (company, email, module) do update set level = excluded.level, granted_by = excluded.granted_by, granted_at = now();
    else
      delete from public.sys_permissions p where p.company = p_company and p.email = v_e and p.module = m;
    end if;
  end loop;
  perform public.sys_log('permission.template', p_company, v_e, jsonb_build_object('template', p_template, 'set', v_set));
end;
$$;
revoke execute on function public.sys_apply_template(text, text, text) from public, anon;
grant execute on function public.sys_apply_template(text, text, text) to authenticated;

-- accounts that signed up but have no permission yet (so Abdallah can give them a template in one tap)
create or replace function public.sys_pending_signups()
returns table (email text, name text, created_at timestamptz, confirmed boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  return query
    select lower(u.email::text), public.sys_name_of(lower(u.email::text)), u.created_at, u.email_confirmed_at is not null
      from auth.users u
     where u.email is not null
       and not exists (select 1 from public.sys_permissions p where p.email = lower(u.email::text))
       and not exists (select 1 from public.sys_admins a where a.email = lower(u.email::text))
     order by u.created_at desc limit 50;
end;
$$;
revoke execute on function public.sys_pending_signups() from public, anon;
grant execute on function public.sys_pending_signups() to authenticated;

-- ---------- «مين عمل إيه»: same as 115 + the CRM and template lines ----------
create or replace function public.sys_activity_list(p_limit int default 100)
returns table (at timestamptz, actor text, company text, module text, action text, summary text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_me    text := public.sys_my_email();
  v_admin boolean;
begin
  if v_me = '' then raise exception 'not signed in'; end if;
  v_admin := public.sys_is_admin();
  return query
    with base as (
      select a.id, a.at, a.actor, a.company, a.action, a.target, a.details,
             case when a.action in ('admin.set','permission.set','permission.template') then 'users'
                  when a.action like 'task.%' then 'tasks'
                  when a.action like 'crm.%' then 'sales'
                  else 'inventory' end as module
        from public.sys_audit a
       where a.action <> 'crm.quote.lines_replaced'
    ), vis as (
      select b.* from base b
       where v_admin
          or (b.module = 'inventory' and b.company is not null and public.sys_can(b.company, 'inventory', 'view'))
          or (b.module = 'tasks' and b.company is not null and public.sys_can(b.company, 'tasks', 'approve'))
          or (b.module = 'sales' and b.actor = v_me)
          or (b.module = 'users' and b.target = v_me)
       order by b.at desc, b.id desc
       limit greatest(1, least(coalesce(p_limit, 100), 1000))
    )
    select v.at, v.actor, v.company, v.module, v.action,
           case
             when v.action = 'admin.set' then v.target || case when (v.details ->> 'on')::boolean then ' بقى مدير' else ' اتشال من المديرين' end
             when v.action = 'permission.set' then v.target || ': ' || coalesce(v.details ->> 'module', '')
                  || case when v.details ->> 'level' is null then ' — اتشالت الصلاحية' else ' — ' || (v.details ->> 'level') end
             when v.action = 'permission.template' then v.target || ': قالب «' ||
                  case v.details ->> 'template' when 'sales' then 'مبيعات' when 'tech' then 'فني' when 'ops' then 'مدير تشغيل' else coalesce(v.details ->> 'template', '') end || '»'
             when v.action = 'stock.in'  then 'وارد ' || (v.details ->> 'qty') || ' من «' || coalesce(it.name, '؟') || '»'
             when v.action = 'stock.out' then 'صادر ' || (v.details ->> 'qty') || ' من «' || coalesce(it.name, '؟') || '»'
             when v.action = 'stock.transfer' then 'تحويل ' || (v.details ->> 'qty') || ' من «' || coalesce(it.name, '؟') || '»'
             when v.action = 'item.save' then case when (v.details ->> 'created')::boolean then 'صنف جديد «' else 'تعديل صنف «' end || coalesce(v.details ->> 'name', '') || '»'
             when v.action = 'warehouse.save' then case when (v.details ->> 'created')::boolean then 'مخزن جديد «' else 'تعديل مخزن «' end || coalesce(v.details ->> 'name', '') || '»'
             when v.action = 'count.start' then 'فتح جرد'
             when v.action = 'count.post' then 'رحّل جرد (' || coalesce(v.details ->> 'adjusted', '0') || ' تسوية من ' || coalesce(v.details ->> 'lines', '0') || ' سطر)'
             when v.action = 'legacy.import' then 'استيراد المخزون القديم (' || coalesce(v.details ->> 'imported', '0') || ' صنف)'
             when v.action like 'task.%' then coalesce(v.details ->> 'summary', v.action) || ' — «' || coalesce(v.details ->> 'title', '') || '»'
             when v.action like 'crm.%' then coalesce(v.details ->> 'summary', v.action)
             else v.action
           end
      from vis v
      left join public.sys_items it on it.id::text = v.target and v.action like 'stock.%'
     order by v.at desc, v.id desc;
end;
$$;
revoke execute on function public.sys_activity_list(int) from public, anon;
grant execute on function public.sys_activity_list(int) to authenticated;

commit;

-- ---------------------------------------------------------------------------------------
-- تقرير «مين صاحب إيه» (للقراية بس — مفيش تعديل). من جوه السيستم: شاشة الأدمن ← «مين صاحب إيه» (sys_crm_ownership).
-- أو في الـ SQL editor بعد الـ Run:
--   with lo as (select coalesce(public.sys_crm_owner_email(l.assigned_to::text), nullif(lower(btrim(coalesce(l.created_by::text,''))),'')) e
--                 from public.leads l),
--        qo as (select coalesce(nullif(lower(btrim(coalesce(q.created_by::text,''))),''), public.sys_crm_owner_email(l.assigned_to::text),
--                               nullif(lower(btrim(coalesce(l.created_by::text,''))),'')) e
--                 from public.quotations q left join public.leads l on l.id::text = q.lead_id::text)
--   select coalesce(a.e, 'مش متوزّع') as owner,
--          (select count(*) from lo where lo.e is not distinct from a.e) as leads,
--          (select count(*) from qo where qo.e is not distinct from a.e) as quotations
--     from (select e from lo union select e from qo) a order by 2 desc;
