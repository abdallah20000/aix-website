-- =====================================================================================
-- 125 — «نظام الشركة» (AIX) — الاستيراد + تكلفة الأصناف + كارت الفلوس الكامل
-- لم يُنفّذ — الـ CEO يضغط Run بنفسه | NOT RUN YET.
--
-- المشروع: Supabase بتاع AIX  (ref: xenrnhgxwhujyvtpwmsk)
-- SQL Editor: https://supabase.com/dashboard/project/xenrnhgxwhujyvtpwmsk/sql/new
-- الترتيب: بعد 124. الصق الملف كله، Run. آمن لو اتشغّل مرتين (transaction واحدة).
--
-- مين يشوف: «الاستيراد» والتكلفة وكارت الفلوس = الأدمن + قايمة finance_viewers (sys_import_can). الباقي ما بيشوفش أسعار تكلفة خالص.
--
-- (1) الاستيراد — جداول جديدة:
--   sys_imports          المورد الأجنبي، العملة، تاريخ الطلب، المرحلة (اتطلب / اتدفع جزء / اتشحن / جمارك / وصل / اتستلم / اتلغى)،
--                        شحن المورد (بالعملة)، شحن مصر + جمارك + مصاريف تانية (بالمصري)، المخزن اللي اتستلم فيه
--   sys_import_lines     البنود: الاسم، الكمية، السعر بالعملة، ربط اختياري بصنف مخزن
--   sys_import_payments  الدفعات: المبلغ بالعملة + اللي اتدفع فعلاً بالمصري (اختياري) ← سعر الصرف الفعلي = المصري / العملة
--   الحسابات (من sys_import_get): الإجمالي بالعملة = البنود + شحن المورد؛ المدفوع والمتبقي بالعملة؛ سعر الصرف = متوسط الدفعات اللي
--   ليها مصري؛ التكلفة الواصلة بالمصري = الإجمالي بالعملة × سعر الصرف + شحن مصر + الجمارك + المصاريف؛ تكلفة القطعة الواصلة
--   = نصيب البند من القيمة. لو مفيش ولا دفعة ليها مصري: سعر الصرف = مش موجود والتكلفة الواصلة بتبان «مش موجود».
--   «استلام للمخزن»: كل البنود بتدخل المخزن مرة واحدة (sys_stock_move، ref import:IM-0001)؛ البند المش مربوط بيعمل صنف جديد بالاسم؛
--   وتكلفة الصنف بتبقى متوسط مرجّح (القديم × رصيده + الواصل × الكمية) لو سعر الصرف معروف.
-- (2) sys_items.unit_cost (عمود جديد في جدول sys_ بتاع 114): التكلفة بالمصري. بيتملي مرة واحدة من public.inventory_items.unit_cost
--   بالاسم (قراية بس من الجدول القديم): نفس الاسم، أو «(2)» ← «(2nd row)»، «ADDVISION indoor/outdoor» ← «ADDVISION»،
--   «LWF2 wifi» ← «LWF2». الصنف اللي ماتلاقاش ليه تكلفة بيفضل فاضي (مش موجود). sys_items_list ما بيرجّعش التكلفة؛ بتتقري من
--   sys_item_costs / sys_item_cost_set للمسموح بس.
-- (3) sys_money_overview(): كارت الفلوس: الكاش (حسابات sys_balances — من غير الصف اليدوي «قيمة المخزون (بالتكلفة)» اللي بيتساب
--   في الجدول زي ما هو ومش بيتحسب) + قيمة المخزون الحيّة (الرصيد × التكلفة) + بضاعة في الطريق (استيراد مش متستلم) −
--   للموردين علينا (متبقي الاستيراد + متبقي المشتريات المحلية) = التوتال.
-- (4) seed: فاتورة الصين 30-11-2026 (CN-2026-11-30): 8 بنود = 6029 RMB + شحن 320 = 6349 RMB، مدفوع 5000 RMB.
--   المصري واسم المورد = مش موجود (فاضيين). بتتضاف مرة واحدة بس.
--
-- مفيش ALTER / DROP لأي جدول قديم (inventory_items بيتقرا بس). ALTER واحد على sys_items (عمود جديد).
--
-- UNDO (يدوي بس):
--   drop function if exists public.sys_import_can(), public.sys_imports_list(text), public.sys_import_get(uuid), public.sys_import_calc(uuid),
--     public.sys_import_save(uuid, jsonb, jsonb), public.sys_import_pay(uuid, numeric, numeric, date, text), public.sys_import_stage(uuid, text),
--     public.sys_import_receive(uuid, uuid), public.sys_item_costs(text), public.sys_item_cost_set(uuid, numeric), public.sys_money_overview();
--   drop table if exists public.sys_import_payments, public.sys_import_lines, public.sys_imports; drop sequence if exists public.sys_import_no_seq;
--   alter table public.sys_items drop column if exists unit_cost;
-- =====================================================================================

begin;

-- =====================================================================================
-- 1) tables
-- =====================================================================================
alter table public.sys_items add column if not exists unit_cost numeric check (unit_cost is null or unit_cost >= 0);

create sequence if not exists public.sys_import_no_seq;
create table if not exists public.sys_imports (
  id               uuid primary key default gen_random_uuid(),
  company          text not null default 'aix' references public.sys_companies(id),
  number           text not null unique,
  ref              text unique,                                   -- رقم الفاتورة / المرجع (اختياري)
  supplier_name    text,                                          -- null = مش موجود
  currency         text not null default 'RMB' check (currency ~ '^[A-Z]{3}$'),
  order_date       date not null default (now() at time zone 'Africa/Cairo')::date,
  stage            text not null default 'ordered' check (stage in ('ordered','partly_paid','shipped','customs','arrived','received','cancelled')),
  supplier_shipping numeric not null default 0 check (supplier_shipping >= 0),   -- بالعملة
  egypt_shipping   numeric not null default 0 check (egypt_shipping >= 0),       -- بالمصري
  customs          numeric not null default 0 check (customs >= 0),              -- بالمصري
  other_costs      numeric not null default 0 check (other_costs >= 0),          -- بالمصري
  notes            text,
  warehouse_id     uuid references public.sys_warehouses(id),
  received_at      timestamptz,
  received_by      text,
  created_by       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create table if not exists public.sys_import_lines (
  id          uuid primary key default gen_random_uuid(),
  import_id   uuid not null references public.sys_imports(id) on delete cascade,
  item_id     uuid references public.sys_items(id),
  name        text not null check (btrim(name) <> ''),
  qty         numeric not null check (qty > 0),
  unit_price  numeric not null default 0 check (unit_price >= 0),   -- بالعملة
  sort_order  int not null default 0
);
create index if not exists sys_import_lines_import_idx on public.sys_import_lines (import_id);
create table if not exists public.sys_import_payments (
  id          uuid primary key default gen_random_uuid(),
  import_id   uuid not null references public.sys_imports(id),
  amount_fx   numeric not null check (amount_fx <> 0),            -- بالعملة (سالب = تصحيح)
  amount_egp  numeric check (amount_egp is null or amount_egp >= 0),  -- اللي اتدفع فعلاً بالمصري (null = مش موجود)
  paid_on     date not null default (now() at time zone 'Africa/Cairo')::date,
  note        text,
  by_email    text,
  created_at  timestamptz not null default now()
);
create index if not exists sys_import_payments_import_idx on public.sys_import_payments (import_id);
alter table public.sys_imports         enable row level security;
alter table public.sys_import_lines    enable row level security;
alter table public.sys_import_payments enable row level security;
revoke all on public.sys_imports, public.sys_import_lines, public.sys_import_payments from anon, authenticated;
revoke all on sequence public.sys_import_no_seq from anon, authenticated;

create or replace function public.sys_import_can()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.sys_is_admin() or public.sys_finance_can();
$$;
revoke execute on function public.sys_import_can() from public, anon, authenticated;

-- =====================================================================================
-- 2) the numbers of one import (shared by the list, the screen, the money card and the receive)
-- =====================================================================================
create or replace function public.sys_import_calc(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_i     public.sys_imports;
  v_goods numeric; v_total numeric; v_paid numeric; v_fx_known numeric; v_egp_known numeric; v_rate numeric; v_landed numeric;
begin
  select * into v_i from public.sys_imports i where i.id = p_id;
  if not found then return null; end if;
  select coalesce(sum(l.qty * l.unit_price), 0) into v_goods from public.sys_import_lines l where l.import_id = p_id;
  v_total := v_goods + v_i.supplier_shipping;
  select coalesce(sum(p.amount_fx), 0), coalesce(sum(p.amount_fx) filter (where p.amount_egp is not null), 0),
         coalesce(sum(p.amount_egp) filter (where p.amount_egp is not null), 0)
    into v_paid, v_fx_known, v_egp_known from public.sys_import_payments p where p.import_id = p_id;
  v_rate := case when v_fx_known > 0 then round(v_egp_known / v_fx_known, 4) end;
  v_landed := case when v_rate is not null then round(v_total * v_rate + v_i.egypt_shipping + v_i.customs + v_i.other_costs, 2) end;
  return jsonb_build_object('goods_fx', v_goods, 'total_fx', v_total, 'paid_fx', v_paid, 'due_fx', v_total - v_paid,
    'paid_egp', v_egp_known, 'rate', v_rate, 'egypt_costs', v_i.egypt_shipping + v_i.customs + v_i.other_costs,
    'landed_egp', v_landed, 'due_egp', case when v_rate is not null then round((v_total - v_paid) * v_rate, 2) end,
    'total_egp', case when v_rate is not null then round(v_total * v_rate, 2) end);
end;
$$;
revoke execute on function public.sys_import_calc(uuid) from public, anon, authenticated;

create or replace function public.sys_imports_list(p_filter text default null)
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.sys_import_can() then raise exception 'not allowed'; end if;
  return coalesce((select json_agg(x.j order by x.d desc, x.c desc) from (
    select i.order_date as d, i.created_at as c, to_jsonb(i) - 'created_by' || public.sys_import_calc(i.id)
             || jsonb_build_object('lines', (select count(*) from public.sys_import_lines l where l.import_id = i.id)) as j
      from public.sys_imports i
     where case coalesce(nullif(p_filter, ''), 'open') when 'all' then true when 'received' then i.stage = 'received'
             when 'cancelled' then i.stage = 'cancelled' else i.stage not in ('received','cancelled') end) x), '[]'::json);
end;
$$;
revoke execute on function public.sys_imports_list(text) from public, anon;
grant execute on function public.sys_imports_list(text) to authenticated;

create or replace function public.sys_import_get(p_id uuid)
returns json language plpgsql stable security definer set search_path = '' as $$
declare v_i public.sys_imports; v_c jsonb;
begin
  if not public.sys_import_can() then raise exception 'not allowed'; end if;
  select * into v_i from public.sys_imports i where i.id = p_id;
  if not found then raise exception 'import not found'; end if;
  v_c := public.sys_import_calc(p_id);
  return json_build_object('import', to_jsonb(v_i) || v_c || jsonb_build_object('created_by_name', public.sys_name_of(v_i.created_by),
             'warehouse_name', (select w.name from public.sys_warehouses w where w.id = v_i.warehouse_id)),
    'lines', coalesce((select json_agg(json_build_object('id', l.id, 'item_id', l.item_id, 'item_name', it.name, 'name', l.name, 'qty', l.qty,
               'unit_price', l.unit_price, 'line_fx', l.qty * l.unit_price,
               -- landed cost of one piece: this line's share of the goods value × (everything paid to bring it, in EGP) / qty
               'landed_unit_egp', case when (v_c ->> 'landed_egp') is not null and (v_c ->> 'goods_fx')::numeric > 0
                 then round(l.qty * l.unit_price / (v_c ->> 'goods_fx')::numeric * (v_c ->> 'landed_egp')::numeric / l.qty, 2) end) order by l.sort_order)
             from public.sys_import_lines l left join public.sys_items it on it.id = l.item_id where l.import_id = p_id), '[]'::json),
    'payments', coalesce((select json_agg(json_build_object('id', p.id, 'amount_fx', p.amount_fx, 'amount_egp', p.amount_egp,
               'rate', case when p.amount_egp is not null and p.amount_fx > 0 then round(p.amount_egp / p.amount_fx, 4) end,
               'paid_on', p.paid_on, 'note', p.note, 'by_name', public.sys_name_of(p.by_email)) order by p.paid_on, p.created_at)
             from public.sys_import_payments p where p.import_id = p_id), '[]'::json),
    'items', coalesce((select json_agg(json_build_object('id', it.id, 'name', it.name) order by it.name)
             from public.sys_items it where it.company = v_i.company and it.active), '[]'::json));
end;
$$;
revoke execute on function public.sys_import_get(uuid) from public, anon;
grant execute on function public.sys_import_get(uuid) to authenticated;

-- add (p_id null) or edit. p_head: supplier_name, currency, order_date, ref, supplier_shipping, egypt_shipping, customs, other_costs, notes
-- p_lines: [{name, qty, unit_price, item_id|null}] — after «اتستلم» the lines are locked (the stock already moved).
create or replace function public.sys_import_save(p_id uuid, p_head jsonb, p_lines jsonb)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_h   jsonb := coalesce(p_head, '{}'::jsonb);
  v_old public.sys_imports;
  v_id  uuid;
  v_num text;
  it    jsonb;
  n     int := 0;
  v_item uuid;
  num   text;
begin
  if not public.sys_import_can() then raise exception 'not allowed'; end if;
  foreach num in array array['supplier_shipping','egypt_shipping','customs','other_costs'] loop
    if coalesce(nullif(v_h ->> num, '')::numeric, 0) < 0 then raise exception 'amount must be zero or more'; end if;
  end loop;
  if p_id is not null then
    select * into v_old from public.sys_imports i where i.id = p_id for update;
    if not found then raise exception 'import not found'; end if;
    if v_old.stage = 'cancelled' then raise exception 'import is cancelled'; end if;
  end if;
  -- the lines are checked before a number is taken (a refused save leaves no gap in the numbers)
  if p_id is null or p_lines is not null then
    if jsonb_typeof(coalesce(p_lines, 'null'::jsonb)) <> 'array'
       or not exists (select 1 from jsonb_array_elements(p_lines) x where coalesce(btrim(x ->> 'name'), '') <> '') then
      if p_id is null or v_old.received_at is null then raise exception 'add at least one line'; end if;
    end if;
  end if;
  if p_id is null then
    v_num := 'IM-' || to_char(nextval('public.sys_import_no_seq'), 'FM0000');
    insert into public.sys_imports (number, ref, supplier_name, currency, order_date, supplier_shipping, egypt_shipping, customs, other_costs, notes, created_by)
    values (v_num, nullif(btrim(coalesce(v_h ->> 'ref', '')), ''), nullif(btrim(coalesce(v_h ->> 'supplier_name', '')), ''),
            upper(coalesce(nullif(btrim(coalesce(v_h ->> 'currency', '')), ''), 'RMB')),
            coalesce(nullif(v_h ->> 'order_date', '')::date, (now() at time zone 'Africa/Cairo')::date),
            coalesce(nullif(v_h ->> 'supplier_shipping', '')::numeric, 0), coalesce(nullif(v_h ->> 'egypt_shipping', '')::numeric, 0),
            coalesce(nullif(v_h ->> 'customs', '')::numeric, 0), coalesce(nullif(v_h ->> 'other_costs', '')::numeric, 0),
            nullif(btrim(coalesce(v_h ->> 'notes', '')), ''), public.sys_my_email())
    returning id into v_id;
  else
    v_id := p_id; v_num := v_old.number;
    update public.sys_imports i set
      ref = case when v_h ? 'ref' then nullif(btrim(coalesce(v_h ->> 'ref', '')), '') else i.ref end,
      supplier_name = case when v_h ? 'supplier_name' then nullif(btrim(coalesce(v_h ->> 'supplier_name', '')), '') else i.supplier_name end,
      currency = case when v_h ? 'currency' and v_old.received_at is null then upper(coalesce(nullif(btrim(coalesce(v_h ->> 'currency', '')), ''), i.currency)) else i.currency end,
      order_date = coalesce(nullif(v_h ->> 'order_date', '')::date, i.order_date),
      supplier_shipping = case when v_h ? 'supplier_shipping' then coalesce(nullif(v_h ->> 'supplier_shipping', '')::numeric, 0) else i.supplier_shipping end,
      egypt_shipping = case when v_h ? 'egypt_shipping' then coalesce(nullif(v_h ->> 'egypt_shipping', '')::numeric, 0) else i.egypt_shipping end,
      customs = case when v_h ? 'customs' then coalesce(nullif(v_h ->> 'customs', '')::numeric, 0) else i.customs end,
      other_costs = case when v_h ? 'other_costs' then coalesce(nullif(v_h ->> 'other_costs', '')::numeric, 0) else i.other_costs end,
      notes = case when v_h ? 'notes' then nullif(btrim(coalesce(v_h ->> 'notes', '')), '') else i.notes end,
      updated_at = now()
     where i.id = p_id;
  end if;
  if p_lines is not null and (v_old.received_at is null) then
    if jsonb_typeof(p_lines) <> 'array' then raise exception 'add at least one line'; end if;
    delete from public.sys_import_lines l where l.import_id = v_id;
    for it in select value from jsonb_array_elements(p_lines) loop
      if coalesce(btrim(it ->> 'name'), '') = '' then continue; end if;
      if coalesce(nullif(it ->> 'qty', '')::numeric, 0) <= 0 then raise exception 'qty must be more than zero'; end if;
      if coalesce(nullif(it ->> 'unit_price', '')::numeric, 0) < 0 then raise exception 'price must be zero or more'; end if;
      v_item := nullif(it ->> 'item_id', '')::uuid;
      if v_item is not null and not exists (select 1 from public.sys_items s where s.id = v_item and s.company = 'aix') then raise exception 'item not found in this company'; end if;
      insert into public.sys_import_lines (import_id, item_id, name, qty, unit_price, sort_order)
      values (v_id, v_item, btrim(it ->> 'name'), (it ->> 'qty')::numeric, coalesce(nullif(it ->> 'unit_price', '')::numeric, 0), n);
      n := n + 1;
    end loop;
    if n = 0 then raise exception 'add at least one line'; end if;
  end if;
  perform public.sys_log(case when p_id is null then 'import.create' else 'import.update' end, 'aix', v_id::text, jsonb_build_object(
    'summary', case when p_id is null then 'استيراد جديد ' else 'تعديل استيراد ' end || v_num || coalesce(' من «' || nullif(btrim(coalesce(v_h ->> 'supplier_name', '')), '') || '»', '')));
  return json_build_object('id', v_id, 'number', v_num);
end;
$$;
revoke execute on function public.sys_import_save(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.sys_import_save(uuid, jsonb, jsonb) to authenticated;

-- a payment: in the currency, plus what it really cost in EGP when known (that gives the real exchange rate)
create or replace function public.sys_import_pay(p_id uuid, p_amount_fx numeric, p_amount_egp numeric default null, p_date date default null, p_note text default null)
returns json language plpgsql security definer set search_path = '' as $$
declare v_i public.sys_imports; v_c jsonb;
begin
  if not public.sys_import_can() then raise exception 'not allowed'; end if;
  select * into v_i from public.sys_imports i where i.id = p_id for update;
  if not found then raise exception 'import not found'; end if;
  if v_i.stage = 'cancelled' then raise exception 'import is cancelled'; end if;
  if p_amount_fx is null or p_amount_fx = 0 then raise exception 'amount required'; end if;
  if p_amount_egp is not null and p_amount_egp < 0 then raise exception 'amount must be zero or more'; end if;
  v_c := public.sys_import_calc(p_id);
  if (v_c ->> 'paid_fx')::numeric + p_amount_fx > (v_c ->> 'total_fx')::numeric then raise exception 'more than what is left: %', trim_scale((v_c ->> 'due_fx')::numeric); end if;
  if (v_c ->> 'paid_fx')::numeric + p_amount_fx < 0 then raise exception 'paid is more than total'; end if;
  insert into public.sys_import_payments (import_id, amount_fx, amount_egp, paid_on, note, by_email)
  values (p_id, p_amount_fx, p_amount_egp, coalesce(p_date, (now() at time zone 'Africa/Cairo')::date), nullif(btrim(coalesce(p_note, '')), ''), public.sys_my_email());
  if v_i.stage = 'ordered' then update public.sys_imports set stage = 'partly_paid', updated_at = now() where id = p_id; end if;
  perform public.sys_log('import.pay', 'aix', p_id::text, jsonb_build_object('summary', 'دفعة ' || trim_scale(p_amount_fx)::text || ' ' || v_i.currency
    || coalesce(' (' || trim_scale(p_amount_egp)::text || ' ج)', '') || ' على ' || v_i.number));
  return public.sys_import_calc(p_id)::json;
end;
$$;
revoke execute on function public.sys_import_pay(uuid, numeric, numeric, date, text) from public, anon;
grant execute on function public.sys_import_pay(uuid, numeric, numeric, date, text) to authenticated;

create or replace function public.sys_import_stage(p_id uuid, p_stage text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_i public.sys_imports;
begin
  if not public.sys_import_can() then raise exception 'not allowed'; end if;
  if p_stage is null or p_stage not in ('ordered','partly_paid','shipped','customs','arrived','cancelled') then raise exception 'bad stage'; end if;
  select * into v_i from public.sys_imports i where i.id = p_id for update;
  if not found then raise exception 'import not found'; end if;
  if v_i.stage = 'received' then raise exception 'already received'; end if;
  update public.sys_imports set stage = p_stage, updated_at = now() where id = p_id;
  perform public.sys_log('import.stage', 'aix', p_id::text, jsonb_build_object('summary', v_i.number || ': ' ||
    case p_stage when 'ordered' then 'اتطلب' when 'partly_paid' then 'اتدفع جزء' when 'shipped' then 'اتشحن' when 'customs' then 'في الجمارك'
                 when 'arrived' then 'وصل' else 'اتلغى' end, 'from', v_i.stage));
  return p_stage;
end;
$$;
revoke execute on function public.sys_import_stage(uuid, text) from public, anon;
grant execute on function public.sys_import_stage(uuid, text) to authenticated;

-- «استلام للمخزن»: once; unlinked lines become new stock items; unit cost = weighted average when the landed cost is known
create or replace function public.sys_import_receive(p_id uuid, p_warehouse uuid default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_i    public.sys_imports;
  v_wh   uuid;
  v_c    jsonb;
  r      record;
  v_item uuid;
  v_unit numeric;
  v_have numeric;
  v_n    int := 0;
begin
  if not public.sys_import_can() then raise exception 'not allowed'; end if;
  select * into v_i from public.sys_imports i where i.id = p_id for update;
  if not found then raise exception 'import not found'; end if;
  if v_i.stage = 'cancelled' then raise exception 'import is cancelled'; end if;
  if v_i.received_at is not null then raise exception 'already received'; end if;
  v_wh := public.sys_wh_pick(v_i.company, p_warehouse);
  v_c := public.sys_import_calc(p_id);
  for r in select l.* from public.sys_import_lines l where l.import_id = p_id order by l.sort_order loop
    v_item := r.item_id;
    if v_item is null then
      select s.id into v_item from public.sys_items s where s.company = v_i.company and s.active and lower(btrim(s.name)) = lower(btrim(r.name)) limit 1;
      if v_item is null then
        insert into public.sys_items (company, name, category) values (v_i.company, btrim(r.name), 'استيراد') returning id into v_item;
      end if;
      update public.sys_import_lines set item_id = v_item where id = r.id;
    end if;
    v_unit := case when (v_c ->> 'landed_egp') is not null and (v_c ->> 'goods_fx')::numeric > 0
                   then round(r.qty * r.unit_price / (v_c ->> 'goods_fx')::numeric * (v_c ->> 'landed_egp')::numeric / r.qty, 2) end;
    if v_unit is not null then
      select coalesce(sum(s.qty), 0) into v_have from public.sys_stock s where s.item_id = v_item;
      update public.sys_items s set unit_cost = case when s.unit_cost is null or v_have <= 0 then v_unit
                                                    else round((s.unit_cost * v_have + v_unit * r.qty) / (v_have + r.qty), 2) end
       where s.id = v_item;
    end if;
    perform public.sys_stock_move(v_i.company, v_item, v_wh, 'in', r.qty, 'import:' || v_i.number, 'استيراد ' || coalesce(v_i.supplier_name, ''), false);
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'add at least one line'; end if;
  update public.sys_imports set stage = 'received', received_at = now(), received_by = public.sys_my_email(), warehouse_id = v_wh, updated_at = now() where id = p_id;
  perform public.sys_log('import.receive', v_i.company, p_id::text, jsonb_build_object('summary', 'استلام ' || v_i.number || ' في المخزن — ' || v_n || ' صنف'
    || case when (v_c ->> 'landed_egp') is null then ' (التكلفة الواصلة مش موجودة: سعر الصرف مش معروف)' else '' end));
  return json_build_object('items', v_n, 'warehouse_id', v_wh, 'costed', (v_c ->> 'landed_egp') is not null);
end;
$$;
revoke execute on function public.sys_import_receive(uuid, uuid) from public, anon;
grant execute on function public.sys_import_receive(uuid, uuid) to authenticated;

-- =====================================================================================
-- 3) item cost (allowed people only)
-- =====================================================================================
create or replace function public.sys_item_costs(p_company text default 'aix')
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.sys_import_can() then raise exception 'not allowed'; end if;
  return coalesce((select json_object_agg(i.id, i.unit_cost) from public.sys_items i where i.company = p_company and i.active), '{}'::json);
end;
$$;
revoke execute on function public.sys_item_costs(text) from public, anon;
grant execute on function public.sys_item_costs(text) to authenticated;

create or replace function public.sys_item_cost_set(p_item uuid, p_cost numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old numeric; v_name text;
begin
  if not public.sys_import_can() then raise exception 'not allowed'; end if;
  if p_cost is not null and p_cost < 0 then raise exception 'price must be zero or more'; end if;
  select i.unit_cost, i.name into v_old, v_name from public.sys_items i where i.id = p_item for update;
  if v_name is null then raise exception 'item not found'; end if;
  update public.sys_items set unit_cost = p_cost, updated_at = now() where id = p_item;
  perform public.sys_log('item.cost', 'aix', p_item::text, jsonb_build_object('summary', 'تكلفة «' || v_name || '» اتعدّلت', 'before', v_old, 'after', p_cost));
end;
$$;
revoke execute on function public.sys_item_cost_set(uuid, numeric) from public, anon;
grant execute on function public.sys_item_cost_set(uuid, numeric) to authenticated;

-- fill unit_cost once from the old inventory (read only). Matching: same name; «(2)» ← «(2nd row)»; «ADDVISION indoor/outdoor» ← «ADDVISION»;
-- «LWF2 wifi» ← «LWF2». Names compared without case / extra spaces. Items that already have a cost are not touched.
do $$
declare v_n int := 0;
begin
  if not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'inventory_items' and c.column_name = 'unit_cost') then
    raise notice 'sys 125: public.inventory_items.unit_cost not found — item costs stay empty';
    return;
  end if;
  execute $q$
    with old as (
      select lower(regexp_replace(btrim(ii.name::text), '\s+', ' ', 'g')) as k, max(ii.unit_cost::numeric) as cost
        from public.inventory_items ii where ii.unit_cost is not null and ii.unit_cost::numeric >= 0 group by 1
    ), cand as (
      select s.id, lower(regexp_replace(btrim(s.name), '\s+', ' ', 'g')) as k from public.sys_items s where s.company = 'aix' and s.unit_cost is null
    ), keys as (
      select c.id, c.k as k1,
             replace(c.k, '(2)', '(2nd row)') as k2,
             btrim(regexp_replace(c.k, '\s+(indoor|outdoor)$', '')) as k3,
             btrim(regexp_replace(c.k, '\s+wifi$', '')) as k4
        from cand c
    )
    update public.sys_items s set unit_cost = m.cost
      from (select k.id, coalesce((select o.cost from old o where o.k = k.k1),
                                  (select o.cost from old o where o.k = k.k2 and k.k1 like '%(2)%'),
                                  (select o.cost from old o where o.k = k.k3 and k.k1 like '%addvision%'),
                                  (select o.cost from old o where o.k = k.k4 and k.k1 like '%lwf2%')) as cost
              from keys k) m
     where s.id = m.id and m.cost is not null
  $q$;
  get diagnostics v_n = row_count;
  raise notice 'sys 125: unit cost filled for % items from inventory_items', v_n;
end $$;

-- =====================================================================================
-- 4) the money card
-- =====================================================================================
create or replace function public.sys_money_overview()
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_manual text := 'قيمة المخزون (بالتكلفة)';
  v_cash numeric; v_stock numeric; v_nocost int; v_items int;
  v_transit numeric := 0; v_due_imp numeric := 0; v_unknown jsonb := '[]'::jsonb; v_due_local numeric; c jsonb; r record;
begin
  if not public.sys_finance_can() then raise exception 'not allowed'; end if;
  select coalesce(sum(b.amount), 0) into v_cash from public.sys_balances b where b.account <> v_manual;
  select coalesce(sum(t.q * i.unit_cost) filter (where i.unit_cost is not null), 0), count(*) filter (where i.unit_cost is null and t.q > 0), count(*) filter (where t.q > 0)
    into v_stock, v_nocost, v_items
    from public.sys_items i cross join lateral (select coalesce(sum(s.qty), 0) as q from public.sys_stock s where s.item_id = i.id) t where i.active;
  for r in select i.id, i.number, i.currency from public.sys_imports i where i.stage not in ('received','cancelled') loop
    c := public.sys_import_calc(r.id);
    if (c ->> 'rate') is null then
      v_unknown := v_unknown || jsonb_build_array(jsonb_build_object('number', r.number, 'currency', r.currency, 'total_fx', c -> 'total_fx', 'due_fx', c -> 'due_fx', 'paid_fx', c -> 'paid_fx'));
    else
      v_transit := v_transit + (c ->> 'landed_egp')::numeric;
      v_due_imp := v_due_imp + (c ->> 'due_egp')::numeric;
    end if;
  end loop;
  select coalesce(sum(p.total - p.paid), 0) into v_due_local from public.sys_purchases p where p.status = 'open';
  return json_build_object(
    'cash', v_cash, 'stock_value', v_stock, 'stock_items', v_items, 'stock_items_no_cost', v_nocost,
    'transit_egp', v_transit, 'due_imports_egp', v_due_imp, 'due_local_egp', v_due_local, 'unknown_rate', v_unknown,
    'total', v_cash + v_stock + v_transit - v_due_imp - v_due_local,
    'manual_stock_row', (select b.amount from public.sys_balances b where b.account = v_manual));
end;
$$;
revoke execute on function public.sys_money_overview() from public, anon;
grant execute on function public.sys_money_overview() to authenticated;

-- «مين عمل إيه»: import.* and item.cost lines stay with the admins / finance viewers (the feed of 118 shows them to admins only)

-- =====================================================================================
-- 5) seed: the China invoice of 30-11-2026 (once)
-- =====================================================================================
do $$
declare v_id uuid; v_num text; v_by text := 'abdallahsad35@gmail.com';
begin
  if exists (select 1 from public.sys_imports i where i.ref = 'CN-2026-11-30') then return; end if;
  v_num := 'IM-' || to_char(nextval('public.sys_import_no_seq'), 'FM0000');
  insert into public.sys_imports (number, ref, supplier_name, currency, order_date, stage, supplier_shipping, notes, created_by)
  values (v_num, 'CN-2026-11-30', null, 'RMB', '2026-11-30', 'partly_paid', 320,
          'فاتورة الصين 30-11-2026. اسم المورد والمبلغ بالمصري = مش موجود (لسه).', v_by)
  returning id into v_id;
  insert into public.sys_import_lines (import_id, name, qty, unit_price, sort_order) values
    (v_id, '120-US Zigbee 3G أسود', 20, 48, 0), (v_id, '120-US Zigbee 3G أبيض', 20, 48, 1),
    (v_id, '120-US Zigbee 4G أسود', 10, 52, 2), (v_id, '120-US Zigbee 4G أبيض', 10, 52, 3),
    (v_id, 'EU 1G', 12, 51, 4), (v_id, 'EU 2G', 10, 54, 5), (v_id, 'EU 3G', 15, 57, 6), (v_id, 'EU Curtain', 18, 59, 7);
  insert into public.sys_import_payments (import_id, amount_fx, amount_egp, paid_on, note, by_email)
  values (v_id, 5000, null, '2026-11-30', 'مدفوع 5000 RMB — المبلغ بالمصري مش موجود', v_by);
end $$;

commit;
