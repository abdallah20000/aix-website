-- 129: a client can be added with a WhatsApp username instead of a mobile number (Abdullah, Dec 2 2026).
-- leads.wa_user (lowercase, no @). A lead needs a mobile (8+ digits) OR a WhatsApp username (3+ chars).
-- One transaction. Adds one nullable column; no existing row changes.
begin;
alter table public.leads add column if not exists wa_user text;
create unique index if not exists leads_wa_user_uq on public.leads (lower(wa_user)) where wa_user is not null and wa_user <> '';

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
   where k in ('name','phone','wa_user','area','source','client_type','status','budget','next_follow_up','notes','assigned_to');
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
  -- WhatsApp username: drop a leading @ and spaces
  if v_d ? 'wa_user' and (v_d ->> 'wa_user') is not null then
    v_d := v_d || jsonb_build_object('wa_user', nullif(regexp_replace(lower(v_d ->> 'wa_user'), '^@+|\s+', '', 'g'), ''));
  end if;
  if v_d ? 'phone' and (v_d ->> 'phone') is null then v_d := v_d || jsonb_build_object('phone', ''); end if;
  r := jsonb_populate_record(null::public.leads, v_d);

  if p_id is null or p_id = '' then
    if coalesce(btrim(r.name::text), '') = '' then raise exception 'name required'; end if;
    -- a mobile (8+ digits) OR a WhatsApp username (3+ chars)
    if length(public.sys_crm_digits(coalesce(r.phone, '')::text)) < 8 and length(coalesce(r.wa_user, '')) < 3 then raise exception 'phone required'; end if;
    if length(public.sys_crm_digits(coalesce(r.phone, '')::text)) >= 8 then
      select l.name::text into v_dup from public.leads l
       where public.sys_crm_digits(l.phone::text) = public.sys_crm_digits(r.phone::text) limit 1;
      if v_dup is not null then raise exception 'duplicate phone: %', v_dup; end if;
    end if;
    if length(coalesce(r.wa_user, '')) >= 3 then
      select l.name::text into v_dup from public.leads l where lower(l.wa_user) = r.wa_user limit 1;
      if v_dup is not null then raise exception 'duplicate phone: %', v_dup; end if;
    end if;
    if coalesce(r.status::text, 'new') = 'won' then raise exception 'won needs an accepted quotation'; end if;
    insert into public.leads (name, phone, wa_user, area, source, client_type, status, budget, assigned_to, next_follow_up, notes, created_by)
    values (r.name, coalesce(r.phone, ''), r.wa_user, r.area, coalesce(r.source, 'other'), coalesce(r.client_type, 'end_customer'), coalesce(r.status, 'new'),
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
  if (v_d ? 'phone' or v_d ? 'wa_user')
     and length(public.sys_crm_digits(case when v_d ? 'phone' then coalesce(r.phone, '') else coalesce(v_old ->> 'phone', '') end)) < 8
     and length(case when v_d ? 'wa_user' then coalesce(r.wa_user, '') else coalesce(v_old ->> 'wa_user', '') end) < 3 then
    raise exception 'phone required';
  end if;
  if v_d ? 'wa_user' and length(coalesce(r.wa_user, '')) >= 3 and r.wa_user is distinct from lower(v_old ->> 'wa_user') then
    select l.name::text into v_dup from public.leads l where lower(l.wa_user) = r.wa_user and l.id::text <> p_id limit 1;
    if v_dup is not null then raise exception 'duplicate phone: %', v_dup; end if;
  end if;
  if v_d ? 'phone' and length(public.sys_crm_digits(coalesce(r.phone, ''))) >= 8
     and public.sys_crm_digits(r.phone::text) <> public.sys_crm_digits(v_old ->> 'phone') then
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
    phone          = case when v_d ? 'phone' then coalesce(r.phone, '') else l.phone end,
    wa_user        = case when v_d ? 'wa_user' then r.wa_user else l.wa_user end,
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
  select l.id::text as id, l.name::text as name, l.phone::text as phone, l.wa_user::text as wa_user, l.client_type::text as client_type,
         public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text) as ok
    into v_l from public.leads l where l.id::text = v_q ->> 'lead_id';
  if not (v_lv = 9 or lower(coalesce(v_q ->> 'created_by', '')) = v_me or coalesce(v_l.ok, false)
          or (v_lv >= 3 and v_q ->> 'discount_status' = 'pending')) then raise exception 'not allowed'; end if;
  return json_build_object(
    'quote', v_q || jsonb_build_object('id', p_id, 'lead_id', v_q ->> 'lead_id'),
    'lead', case when v_l.id is null then null else json_build_object('id', v_l.id, 'name', v_l.name, 'phone', v_l.phone, 'wa_user', v_l.wa_user, 'client_type', v_l.client_type) end,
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
commit;
