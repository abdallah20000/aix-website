-- =====================================================================================
-- 119 — «نظام الشركة» (AIX) — الداشبورد + كارت الفلوس + مخزن واحد لكل حاجة
-- لم يُنفّذ — الـ CEO يضغط Run بنفسه | NOT RUN YET.
--
-- المشروع: Supabase بتاع AIX  (ref: xenrnhgxwhujyvtpwmsk)
-- SQL Editor: https://supabase.com/dashboard/project/xenrnhgxwhujyvtpwmsk/sql/new
-- الترتيب: بعد 118. الصق الملف كله، Run. آمن لو اتشغّل مرتين (transaction واحدة).
--   (لو 118 اتشغّل تاني لأي سبب بعد كده، شغّل 119 بعده — عشان 5 دوال هنا نسخة أحدث من اللي في 118.)
--
-- (1) المخزن — باب واحد: كل حركة (شراء، تركيب، بيعة، وارد/صادر يدوي) بتعدّي من sys_stock_move، وهي نفس منطق sys_move
--     بالظبط (قفل الصف، الرصيد ما ينزلش تحت صفر، سطر في sys_moves). sys_move نفسها بقت: فحص الصلاحية + sys_stock_move.
--     * الرصيد الافتتاحي (STOCK30-11-2026، 121 صنف، 402 قطعة، «المخزن الرئيسي») موجود ومش بيتضاف هنا تاني. الملف ده ما فيهوش أي insert أصناف.
--     * التركيبات: البنود بقت تتخصم من مخزن السيستم (جدول جديد sys_inst_parts، ref الحركة install:<id>).
--       بنود التركيبات القديمة (installation_items من المخزن القديم) بتفضل ظاهرة وتترجّع بدالة الـ CRM القديمة زي ما هي.
--     * البيعة: «صرف من المخزن» (جدول جديد sys_sale_deliveries، ref الحركة sale:<رقم البيعة>) + ترجيع.
--     * المشتريات: الاستلام زي 118 بس بيعدّي من نفس الباب.
--     المخزن اللي بيتخصم/يتزوّد منه لو ما اتحددش: المخزن الوحيد للشركة، ولو أكتر من واحد يبقى «المخزن الرئيسي».
-- (2) sys_dashboard(): أرقام الصفحة الرئيسية — كل قسم بيرجع بس لو صلاحيتك تسمح بيه، وبحدود اللي تشوفه
--     (الأدمن: كل العملاء والعروض؛ المبيعات: عملاءه وعروضه وبيعاته بس؛ المهام: مهامك إنت).
-- (3) الفلوس: sys_balances (الحساب، المتبقي، بتاريخ إيه، المصدر، مين كتبه) + sys_balance_log (كل تعديل).
--     المسموح لهم: sys_config مفتاح finance_viewers (إيميلات مفصولة بفاصلة). القراية والكتابة من دوال security definer
--     بتشيّك القايمة دي — الأدمن اللي مش في القايمة ما يشوفش حاجة، وأرقام الفلوس ما بتتكتبش في sys_audit خالص.
--     القايمة بتبدأ بـ abdallahsad35@gmail.com. إيميل أيمن = مش موجود — عبدالله يضيفه من الكارت نفسه («مين يشوف»).
--     الحسابات المبدئية: «حسابات عبدالله» و«حسابات AIX» من غير أرقام (المتبقي = null) — الـ CEO هو اللي يكتب الأرقام.
--
-- مفيش ALTER / DROP لأي جدول قديم. جداول جديدة: sys_inst_parts, sys_sale_deliveries, sys_balances, sys_balance_log.
-- دوال sys_ اتحدّثت (create or replace): sys_move, sys_purchase_receive, sys_trg_move, sys_inst_get, sys_sale_get.
--
-- UNDO (يدوي بس):
--   drop function if exists public.sys_dashboard(), public.sys_finance_can(), public.sys_balances_get(),
--     public.sys_balance_save(uuid, text, numeric, date, text), public.sys_finance_viewer_set(text, boolean),
--     public.sys_inst_part_take(text, uuid, numeric, uuid), public.sys_inst_part_return(uuid),
--     public.sys_sale_deliver(uuid, jsonb, uuid), public.sys_sale_deliver_return(uuid), public.sys_wh_pick(text, uuid);
--   drop table if exists public.sys_balance_log, public.sys_balances, public.sys_sale_deliveries, public.sys_inst_parts;
--   delete from public.sys_config where key = 'finance_viewers';
--   (sys_move / sys_purchase_receive / sys_trg_move / sys_inst_get / sys_sale_get ترجع لنسختها لو شغّلت 114 و118 تاني؛ sys_stock_move تتمسح بعدهم.)
-- =====================================================================================

begin;

-- =====================================================================================
-- 1) المخزن: باب واحد
-- =====================================================================================
-- the one place stock changes (same body as 114's sys_move, without the permission check: callers check their own)
create or replace function public.sys_stock_move(p_company text, p_item uuid, p_warehouse uuid, p_kind text, p_qty numeric,
                                                 p_ref text default null, p_note text default null, p_log boolean default true)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_before numeric;
  v_after  numeric;
  v_me     text := public.sys_my_email();
begin
  if p_kind is null or p_kind not in ('in','out') then raise exception 'kind must be in or out'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'qty must be > 0'; end if;
  if not exists (select 1 from public.sys_items i where i.id = p_item and i.company = p_company and i.active) then
    raise exception 'item not found in this company';
  end if;
  if not exists (select 1 from public.sys_warehouses w where w.id = p_warehouse and w.company = p_company and w.active) then
    raise exception 'warehouse not found in this company';
  end if;
  insert into public.sys_stock (item_id, warehouse_id, qty) values (p_item, p_warehouse, 0) on conflict do nothing;
  select s.qty into v_before from public.sys_stock s
   where s.item_id = p_item and s.warehouse_id = p_warehouse for update;
  v_after := case when p_kind = 'in' then v_before + p_qty else v_before - p_qty end;
  if v_after < 0 then raise exception 'insufficient stock: have %, need %', v_before, p_qty; end if;
  update public.sys_stock set qty = v_after where item_id = p_item and warehouse_id = p_warehouse;
  insert into public.sys_moves (company, item_id, warehouse_id, kind, qty, qty_before, qty_after, ref, note, by_email)
  values (p_company, p_item, p_warehouse, p_kind, p_qty, v_before, v_after, p_ref, p_note, v_me);
  if coalesce(p_log, true) then
    perform public.sys_log('stock.' || p_kind, p_company, p_item::text,
      jsonb_build_object('warehouse', p_warehouse, 'qty', p_qty, 'before', v_before, 'after', v_after, 'ref', p_ref));
  end if;
  return json_build_object('qty_before', v_before, 'qty_after', v_after);
end;
$$;
revoke execute on function public.sys_stock_move(text, uuid, uuid, text, numeric, text, text, boolean) from public, anon, authenticated;

-- manual in / out (inventory = edit): the permission check, then the same door
create or replace function public.sys_move(p_company text, p_item uuid, p_warehouse uuid, p_kind text, p_qty numeric,
                                           p_ref text default null, p_note text default null)
returns json language plpgsql security definer set search_path = '' as $$
begin
  if not public.sys_can(p_company, 'inventory', 'edit') then raise exception 'not allowed'; end if;
  return public.sys_stock_move(p_company, p_item, p_warehouse, p_kind, p_qty, p_ref, p_note, true);
end;
$$;
revoke execute on function public.sys_move(text, uuid, uuid, text, numeric, text, text) from public, anon;
grant execute on function public.sys_move(text, uuid, uuid, text, numeric, text, text) to authenticated;

-- which warehouse: the one given (checked), else the company's only one, else «المخزن الرئيسي»; none at all -> it is created
create or replace function public.sys_wh_pick(p_company text, p_warehouse uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_wh uuid;
  v_n  int;
begin
  if p_warehouse is not null then
    select w.id into v_wh from public.sys_warehouses w where w.id = p_warehouse and w.company = p_company and w.active;
    if v_wh is null then raise exception 'warehouse not found in this company'; end if;
    return v_wh;
  end if;
  select count(*) into v_n from public.sys_warehouses w where w.company = p_company and w.active;
  if v_n = 1 then
    select w.id into v_wh from public.sys_warehouses w where w.company = p_company and w.active;
  elsif v_n > 1 then
    select w.id into v_wh from public.sys_warehouses w where w.company = p_company and w.active and w.name = 'المخزن الرئيسي';
    if v_wh is null then raise exception 'choose a warehouse'; end if;
  else
    insert into public.sys_warehouses (company, name) values (p_company, 'المخزن الرئيسي')
    on conflict (company, name) do update set active = true returning id into v_wh;
    perform public.sys_log('warehouse.save', p_company, v_wh::text, jsonb_build_object('name', 'المخزن الرئيسي', 'created', true));
  end if;
  return v_wh;
end;
$$;
revoke execute on function public.sys_wh_pick(text, uuid) from public, anon, authenticated;

-- same as 118, through the one door
create or replace function public.sys_purchase_receive(p_id uuid, p_warehouse uuid default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_p      public.sys_purchases;
  v_me     text := public.sys_my_email();
  v_wh     uuid;
  v_whname text;
  v_sname  text;
  r        record;
  v_n      int := 0;
begin
  select * into v_p from public.sys_purchases p where p.id = p_id for update;
  if not found then raise exception 'purchase not found'; end if;
  if public.sys_lvl(v_p.company, 'purchasing') < 2 then raise exception 'not allowed'; end if;
  if v_p.status <> 'open' then raise exception 'purchase is cancelled'; end if;
  if v_p.received_at is not null then raise exception 'already received'; end if;
  if p_warehouse is null and (select count(*) from public.sys_warehouses w where w.company = v_p.company and w.active) > 1 then
    raise exception 'choose a warehouse';
  end if;
  v_wh := public.sys_wh_pick(v_p.company, p_warehouse);
  select w.name into v_whname from public.sys_warehouses w where w.id = v_wh;
  select s.name into v_sname from public.sys_suppliers s where s.id = v_p.supplier_id;
  for r in select l.item_id, sum(l.qty) as qty from public.sys_purchase_lines l where l.purchase_id = p_id group by l.item_id order by l.item_id loop
    perform public.sys_stock_move(v_p.company, r.item_id, v_wh, 'in', r.qty, 'purchase:' || v_p.number, 'شراء من ' || coalesce(v_sname, ''), false);
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'add at least one line'; end if;
  update public.sys_purchases set received_at = now(), received_by = v_me, warehouse_id = v_wh, updated_at = now() where id = p_id;
  perform public.sys_log('purchase.receive', v_p.company, p_id::text, jsonb_build_object(
    'summary', 'استلام ' || v_p.number || ' من «' || coalesce(v_sname, '') || '» — ' || v_n || ' صنف دخلوا «' || v_whname || '»',
    'warehouse', v_wh, 'items', v_n));
  perform public.sys_notify(v_p.company, public.sys_recipients(v_p.company, 'inventory', 'view'), v_me, 'purchase.receive',
    'وارد مخزن (شراء) — ' || public.sys_company_label(v_p.company),
    public.sys_name_of(v_me) || ' استلم ' || v_p.number || ' من «' || coalesce(v_sname, '') || '»: ' || v_n || ' صنف دخلوا «' || v_whname || '»',
    jsonb_build_object('route', 'purchase/' || p_id::text));
  return json_build_object('received', true, 'warehouse_id', v_wh, 'warehouse_name', v_whname, 'items', v_n);
end;
$$;
revoke execute on function public.sys_purchase_receive(uuid, uuid) from public, anon;
grant execute on function public.sys_purchase_receive(uuid, uuid) to authenticated;

-- same as 118, except: purchase / sale moves send ONE notification from their own function; the low-stock alert always runs
create or replace function public.sys_trg_move()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_item   record;
  v_wh     text;
  v_rec    text[];
  v_total  numeric;
  v_delta  numeric;
  v_label  text := public.sys_company_label(new.company);
  v_quiet  boolean := coalesce(new.ref like 'purchase:%' or new.ref like 'sale:%', false);
begin
  if new.ref = 'legacy-import' then return new; end if;   -- bulk import: no notification storm
  if new.kind not in ('in','out','adjust') then return new; end if;
  select i.name, i.unit, i.min_qty into v_item from public.sys_items i where i.id = new.item_id;
  select w.name into v_wh from public.sys_warehouses w where w.id = new.warehouse_id;
  v_rec := public.sys_recipients(new.company, 'inventory', 'view');

  if new.kind in ('in','out') and not v_quiet then
    perform public.sys_notify(new.company, v_rec, new.by_email, 'stock.' || new.kind,
      case new.kind when 'in' then 'وارد مخزن — ' else 'صادر مخزن — ' end || v_label,
      public.sys_name_of(new.by_email) || (case new.kind when 'in' then ' سجّل وارد ' else ' سجّل صادر ' end)
        || trim_scale(new.qty)::text || ' ' || coalesce(v_item.unit, '')
        || ' من «' || coalesce(v_item.name, '') || '» — ' || coalesce(v_wh, '')
        || coalesce(' — ' || nullif(new.note, ''), '')
        || ' (الرصيد ' || trim_scale(new.qty_after)::text || ')',
      jsonb_build_object('move', new.id, 'item', new.item_id, 'warehouse', new.warehouse_id, 'qty', new.qty));
  end if;

  if v_item.min_qty is not null then
    select coalesce(sum(s.qty), 0) into v_total from public.sys_stock s where s.item_id = new.item_id;
    v_delta := case new.kind when 'in' then new.qty when 'out' then -new.qty else new.qty end;
    if v_total <= v_item.min_qty and (v_total - v_delta) > v_item.min_qty then
      perform public.sys_notify(new.company, v_rec, null, 'stock.low',
        'نقص مخزون — ' || v_label,
        '«' || coalesce(v_item.name, '') || '» نزل لـ ' || trim_scale(v_total)::text
          || ' ' || coalesce(v_item.unit, '') || ' (الحد الأدنى ' || trim_scale(v_item.min_qty)::text || ')',
        jsonb_build_object('item', new.item_id, 'total', v_total, 'min_qty', v_item.min_qty));
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.sys_trg_move() from public, anon, authenticated;

-- ---------- installations: parts from the system stock ----------
create table if not exists public.sys_inst_parts (
  id              uuid primary key default gen_random_uuid(),
  installation_id text not null,                       -- public.installations.id (as text)
  item_id         uuid not null references public.sys_items(id),
  warehouse_id    uuid not null references public.sys_warehouses(id),
  qty             numeric not null check (qty > 0),
  taken_by        text,
  taken_at        timestamptz not null default now(),
  returned_by     text,
  returned_at     timestamptz                          -- null = still out on the job
);
create index if not exists sys_inst_parts_inst_idx on public.sys_inst_parts (installation_id);
alter table public.sys_inst_parts enable row level security;
revoke all on public.sys_inst_parts from anon, authenticated;

create or replace function public.sys_inst_part_take(p_inst text, p_item uuid, p_qty numeric, p_warehouse uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_item text;
  v_wh   uuid;
  v_id   uuid;
begin
  if public.sys_lvl('aix', 'installs') < 2 then raise exception 'not allowed'; end if;
  select i.customer_name::text into v_name from public.installations i where i.id::text = p_inst;
  if not found then raise exception 'installation not found'; end if;
  select i.name into v_item from public.sys_items i where i.id = p_item and i.company = 'aix';
  v_wh := public.sys_wh_pick('aix', p_warehouse);
  perform public.sys_stock_move('aix', p_item, v_wh, 'out', p_qty, 'install:' || p_inst, 'تركيب «' || coalesce(v_name, '') || '»', false);
  insert into public.sys_inst_parts (installation_id, item_id, warehouse_id, qty, taken_by)
  values (p_inst, p_item, v_wh, p_qty, public.sys_my_email()) returning id into v_id;
  perform public.sys_log('inst.item.take', 'aix', p_inst, jsonb_build_object(
    'summary', 'خرج ' || trim_scale(p_qty)::text || ' «' || coalesce(v_item, '') || '» لتركيب «' || coalesce(v_name, '') || '»', 'item', p_item, 'qty', p_qty, 'part', v_id));
  return v_id;
end;
$$;
revoke execute on function public.sys_inst_part_take(text, uuid, numeric, uuid) from public, anon;
grant execute on function public.sys_inst_part_take(text, uuid, numeric, uuid) to authenticated;

create or replace function public.sys_inst_part_return(p_part uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_p    public.sys_inst_parts;
  v_name text;
begin
  if public.sys_lvl('aix', 'installs') < 2 then raise exception 'not allowed'; end if;
  select * into v_p from public.sys_inst_parts p where p.id = p_part for update;
  if not found then raise exception 'line not found'; end if;
  if v_p.returned_at is not null then raise exception 'already returned'; end if;
  select i.customer_name::text into v_name from public.installations i where i.id::text = v_p.installation_id;
  perform public.sys_stock_move('aix', v_p.item_id, v_p.warehouse_id, 'in', v_p.qty, 'install:' || v_p.installation_id,
    'مرتجع من تركيب «' || coalesce(v_name, '') || '»', false);
  update public.sys_inst_parts set returned_at = now(), returned_by = public.sys_my_email() where id = p_part;
  perform public.sys_log('inst.item.return', 'aix', v_p.installation_id, jsonb_build_object(
    'summary', 'رجع ' || trim_scale(v_p.qty)::text || ' «' || coalesce((select i.name from public.sys_items i where i.id = v_p.item_id), '')
               || '» من تركيب «' || coalesce(v_name, '') || '» للمخزن', 'part', p_part));
end;
$$;
revoke execute on function public.sys_inst_part_return(uuid) from public, anon;
grant execute on function public.sys_inst_part_return(uuid) to authenticated;

-- same as 118 + 'parts' (system stock, still out) and 'stock' is now the system stock of aix; 'items' = the old CRM lines
create or replace function public.sys_inst_get(p_id text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_lv int := public.sys_lvl('aix', 'installs');
  v_i  jsonb;
begin
  if v_lv = 0 then raise exception 'not allowed'; end if;
  select to_jsonb(i) || jsonb_build_object('id', i.id::text) into v_i from public.installations i where i.id::text = p_id;
  if v_i is null then raise exception 'installation not found'; end if;
  return json_build_object(
    'installation', v_i,
    'can_edit', v_lv >= 2,
    'is_admin', v_lv = 9,
    'parts', coalesce((select json_agg(json_build_object('id', p.id, 'item_id', p.item_id, 'qty', p.qty, 'created_at', p.taken_at,
                 'name', i.name, 'unit', i.unit, 'by_name', public.sys_name_of(p.taken_by)) order by p.taken_at)
               from public.sys_inst_parts p join public.sys_items i on i.id = p.item_id
              where p.installation_id = p_id and p.returned_at is null), '[]'::json),
    'items', coalesce((select json_agg(json_build_object('id', l.id::text, 'item_id', l.item_id::text, 'qty', l.qty,
                 'created_at', l.created_at, 'name', s.name, 'unit', s.unit) order by l.created_at)
               from public.installation_items l left join public.inventory_items s on s.id::text = l.item_id::text
              where l.installation_id::text = p_id), '[]'::json),
    'photos', coalesce((select json_agg(json_build_object('id', p.id::text, 'kind', p.kind, 'path', p.path,
                 'uploaded_by', p.uploaded_by, 'created_at', p.created_at) order by p.created_at)
               from public.installation_photos p where p.installation_id::text = p_id), '[]'::json),
    'stock', case when v_lv >= 2 then coalesce((select json_agg(json_build_object('id', i.id, 'name', i.name, 'unit', i.unit, 'category', i.category,
                 'quantity', (select coalesce(sum(s.qty), 0) from public.sys_stock s where s.item_id = i.id)) order by i.name)
               from public.sys_items i where i.company = 'aix' and i.active), '[]'::json) else '[]'::json end,
    'technicians', coalesce((select json_agg(x.t order by x.t) from (
                 select distinct btrim(i.technician::text) as t from public.installations i where coalesce(btrim(i.technician::text), '') <> ''
                 union select btrim(t.name::text) from public.team_members t where coalesce(btrim(t.name::text), '') <> '') x), '[]'::json)
  );
end;
$$;
revoke execute on function public.sys_inst_get(text) from public, anon;
grant execute on function public.sys_inst_get(text) to authenticated;

-- ---------- sales: hand the goods over from the system stock ----------
create table if not exists public.sys_sale_deliveries (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references public.sys_sales_orders(id),
  item_id      uuid not null references public.sys_items(id),
  warehouse_id uuid not null references public.sys_warehouses(id),
  qty          numeric not null check (qty > 0),
  by_email     text,
  created_at   timestamptz not null default now(),
  returned_by  text,
  returned_at  timestamptz
);
create index if not exists sys_sale_deliveries_order_idx on public.sys_sale_deliveries (order_id);
alter table public.sys_sale_deliveries enable row level security;
revoke all on public.sys_sale_deliveries from anon, authenticated;

-- p_lines: [{item_id, qty}] — all of them go out or none (one transaction). One notification for the whole hand-over.
create or replace function public.sys_sale_deliver(p_id uuid, p_lines jsonb, p_warehouse uuid default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_o  public.sys_sales_orders;
  v_me text := public.sys_my_email();
  v_wh uuid;
  r    record;
  v_n  int := 0;
  v_q  numeric := 0;
begin
  if public.sys_crm_level() < 2 then raise exception 'not allowed'; end if;
  select * into v_o from public.sys_sales_orders o where o.id = p_id for update;
  if not found then raise exception 'sale not found'; end if;
  if not public.sys_sale_can_see(v_o.created_by, v_o.lead_id) then raise exception 'not allowed'; end if;
  if v_o.status = 'cancelled' then raise exception 'sale is cancelled'; end if;
  if jsonb_typeof(coalesce(p_lines, 'null'::jsonb)) <> 'array' then raise exception 'add at least one line'; end if;
  v_wh := public.sys_wh_pick(v_o.company, p_warehouse);
  for r in select (x ->> 'item_id')::uuid as item_id, sum(nullif(x ->> 'qty', '')::numeric) as qty
             from jsonb_array_elements(p_lines) x where nullif(x ->> 'item_id', '') is not null group by 1 order by 1 loop
    if r.qty is null or r.qty <= 0 then raise exception 'qty must be more than zero'; end if;
    perform public.sys_stock_move(v_o.company, r.item_id, v_wh, 'out', r.qty, 'sale:' || v_o.number, 'بيعة «' || coalesce(v_o.client_name, '') || '»', false);
    insert into public.sys_sale_deliveries (order_id, item_id, warehouse_id, qty, by_email) values (p_id, r.item_id, v_wh, r.qty, v_me);
    v_n := v_n + 1; v_q := v_q + r.qty;
  end loop;
  if v_n = 0 then raise exception 'add at least one line'; end if;
  perform public.sys_log('sale.deliver', 'aix', p_id::text, jsonb_build_object(
    'summary', 'صرف ' || trim_scale(v_q)::text || ' قطعة (' || v_n || ' صنف) من المخزن على ' || v_o.number || ' («' || coalesce(v_o.client_name, '') || '»)', 'items', v_n, 'qty', v_q));
  perform public.sys_notify(v_o.company, public.sys_recipients(v_o.company, 'inventory', 'view'), v_me, 'sale.deliver',
    'صادر مخزن (بيعة) — ' || public.sys_company_label(v_o.company),
    public.sys_name_of(v_me) || ' صرف ' || trim_scale(v_q)::text || ' قطعة (' || v_n || ' صنف) على ' || v_o.number || ' — «' || coalesce(v_o.client_name, '') || '»',
    jsonb_build_object('route', 'sale/' || p_id::text));
  return json_build_object('items', v_n, 'qty', v_q);
end;
$$;
revoke execute on function public.sys_sale_deliver(uuid, jsonb, uuid) from public, anon;
grant execute on function public.sys_sale_deliver(uuid, jsonb, uuid) to authenticated;

create or replace function public.sys_sale_deliver_return(p_delivery uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_d public.sys_sale_deliveries;
  v_o public.sys_sales_orders;
begin
  if public.sys_crm_level() < 2 then raise exception 'not allowed'; end if;
  select * into v_d from public.sys_sale_deliveries d where d.id = p_delivery for update;
  if not found then raise exception 'line not found'; end if;
  if v_d.returned_at is not null then raise exception 'already returned'; end if;
  select * into v_o from public.sys_sales_orders o where o.id = v_d.order_id;
  if not public.sys_sale_can_see(v_o.created_by, v_o.lead_id) then raise exception 'not allowed'; end if;
  perform public.sys_stock_move(v_o.company, v_d.item_id, v_d.warehouse_id, 'in', v_d.qty, 'sale:' || v_o.number,
    'مرتجع من بيعة «' || coalesce(v_o.client_name, '') || '»', false);
  update public.sys_sale_deliveries set returned_at = now(), returned_by = public.sys_my_email() where id = p_delivery;
  perform public.sys_log('sale.deliver.return', 'aix', v_o.id::text, jsonb_build_object(
    'summary', 'رجع ' || trim_scale(v_d.qty)::text || ' «' || coalesce((select i.name from public.sys_items i where i.id = v_d.item_id), '')
               || '» من ' || v_o.number || ' للمخزن', 'delivery', p_delivery));
end;
$$;
revoke execute on function public.sys_sale_deliver_return(uuid) from public, anon;
grant execute on function public.sys_sale_deliver_return(uuid) to authenticated;

-- same as 118 + deliveries and the stock list for the hand-over sheet
create or replace function public.sys_sale_get(p_id uuid)
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_o    public.sys_sales_orders;
  v_lv   int := public.sys_crm_level();
  v_inst json := '[]'::json;
begin
  select * into v_o from public.sys_sales_orders o where o.id = p_id;
  if not found then raise exception 'sale not found'; end if;
  if not public.sys_sale_can_see(v_o.created_by, v_o.lead_id) then raise exception 'not allowed'; end if;
  if public.sys_crm_digits(v_o.client_phone) <> '' then
    select coalesce(json_agg(json_build_object('id', s.id::text, 'customer_name', s.customer_name, 'technician', s.technician,
             'scheduled_date', s.scheduled_date, 'status', s.status) order by s.scheduled_date desc nulls last), '[]'::json) into v_inst
      from public.installations s where public.sys_crm_digits(s.phone::text) = public.sys_crm_digits(v_o.client_phone);
  end if;
  return json_build_object(
    'order', to_jsonb(v_o) || jsonb_build_object('due', v_o.total - v_o.paid, 'created_by_name', public.sys_name_of(v_o.created_by)),
    'payments', coalesce((select json_agg(json_build_object('id', p.id, 'amount', p.amount, 'method', p.method, 'paid_on', p.paid_on,
                  'note', p.note, 'by_name', public.sys_name_of(p.by_email), 'created_at', p.created_at) order by p.created_at)
                  from public.sys_sales_payments p where p.order_id = p_id), '[]'::json),
    'deliveries', coalesce((select json_agg(json_build_object('id', d.id, 'item_id', d.item_id, 'name', i.name, 'unit', i.unit, 'qty', d.qty,
                  'by_name', public.sys_name_of(d.by_email), 'created_at', d.created_at) order by d.created_at)
                  from public.sys_sale_deliveries d join public.sys_items i on i.id = d.item_id
                 where d.order_id = p_id and d.returned_at is null), '[]'::json),
    'stock', case when v_lv >= 2 and v_o.status <> 'cancelled' then coalesce((select json_agg(json_build_object('id', i.id, 'name', i.name,
                  'unit', i.unit, 'category', i.category, 'product_id', i.product_id,
                  'quantity', (select coalesce(sum(s.qty), 0) from public.sys_stock s where s.item_id = i.id)) order by i.name)
                  from public.sys_items i where i.company = v_o.company and i.active), '[]'::json) else '[]'::json end,
    'installations', v_inst,
    'can_pay', v_lv >= 2 and v_o.status = 'open',
    'can_deliver', v_lv >= 2 and v_o.status <> 'cancelled',
    'can_fix', v_lv = 9 and v_o.status <> 'cancelled',
    'can_cancel', v_lv = 9 and v_o.status <> 'cancelled',
    'can_install', public.sys_lvl('aix', 'installs') >= 2);
end;
$$;
revoke execute on function public.sys_sale_get(uuid) from public, anon;
grant execute on function public.sys_sale_get(uuid) to authenticated;

-- =====================================================================================
-- 2) الفلوس — للمسموح لهم بس (sys_config.finance_viewers)، مش لكل أدمن
-- =====================================================================================
create table if not exists public.sys_balances (
  id         uuid primary key default gen_random_uuid(),
  account    text not null unique check (btrim(account) <> ''),   -- الحساب
  amount     numeric,                                             -- المتبقي (null = لسه ما اتكتبش)
  as_of      date,                                                -- بتاريخ إيه
  source     text,                                                -- المصدر (مثلاً: واتساب أيمن)
  updated_by text,                                                -- مين كتبه
  updated_at timestamptz,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists public.sys_balance_log (
  id         bigint generated always as identity primary key,
  balance_id uuid not null references public.sys_balances(id),
  account    text not null,
  amount     numeric,
  as_of      date,
  source     text,
  by_email   text,
  at         timestamptz not null default now()
);
create index if not exists sys_balance_log_at_idx on public.sys_balance_log (at desc);
alter table public.sys_balances    enable row level security;
alter table public.sys_balance_log enable row level security;
revoke all on public.sys_balances, public.sys_balance_log from anon, authenticated;

-- the two starting accounts, with NO numbers (the CEO writes them)
insert into public.sys_balances (account, sort_order) values ('حسابات عبدالله', 1), ('حسابات AIX', 2) on conflict (account) do nothing;
-- who may see the money card. Ayman's email: مش موجود — Abdallah adds it from the card. A second Run never resets this list.
insert into public.sys_config (key, value) values ('finance_viewers', 'abdallahsad35@gmail.com') on conflict (key) do nothing;

create or replace function public.sys_finance_can()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.sys_my_email() <> '' and exists (
    select 1 from public.sys_config c, unnest(string_to_array(c.value, ',')) as e
     where c.key = 'finance_viewers' and lower(btrim(e)) = public.sys_my_email());
$$;
revoke execute on function public.sys_finance_can() from public, anon, authenticated;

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
                  from public.sys_balance_log l order by l.at desc, l.id desc limit 12) h), '[]'::json));
end;
$$;
revoke execute on function public.sys_balances_get() from public, anon;
grant execute on function public.sys_balances_get() to authenticated;

-- set what is left in an account (p_id) or add an account (p_id null + p_account). Every change is kept in sys_balance_log.
create or replace function public.sys_balance_save(p_id uuid, p_account text, p_amount numeric, p_as_of date default null, p_source text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id   uuid;
  v_name text := nullif(btrim(coalesce(p_account, '')), '');
  v_me   text := public.sys_my_email();
  v_day  date := coalesce(p_as_of, (now() at time zone 'Africa/Cairo')::date);
  v_src  text := nullif(btrim(coalesce(p_source, '')), '');
begin
  if not public.sys_finance_can() then raise exception 'not allowed'; end if;
  if p_amount is null then raise exception 'amount required'; end if;
  if p_id is null then
    if v_name is null then raise exception 'name required'; end if;
    if exists (select 1 from public.sys_balances b where lower(btrim(b.account)) = lower(v_name)) then raise exception 'account exists'; end if;
    insert into public.sys_balances (account, amount, as_of, source, updated_by, updated_at, sort_order)
    values (v_name, p_amount, v_day, v_src, v_me, now(), (select coalesce(max(b.sort_order), 0) + 1 from public.sys_balances b))
    returning id into v_id;
  else
    update public.sys_balances b set account = coalesce(v_name, b.account), amount = p_amount, as_of = v_day, source = v_src,
           updated_by = v_me, updated_at = now()
     where b.id = p_id returning b.id, b.account into v_id, v_name;
    if v_id is null then raise exception 'account not found'; end if;
  end if;
  insert into public.sys_balance_log (balance_id, account, amount, as_of, source, by_email) values (v_id, v_name, p_amount, v_day, v_src, v_me);
  return v_id;
end;
$$;
revoke execute on function public.sys_balance_save(uuid, text, numeric, date, text) from public, anon;
grant execute on function public.sys_balance_save(uuid, text, numeric, date, text) to authenticated;

-- only someone already on the list can add / remove a viewer; nobody can take themselves off (the list can't end up empty)
create or replace function public.sys_finance_viewer_set(p_email text, p_on boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_e    text := lower(btrim(coalesce(p_email, '')));
  v_list text[];
begin
  if not public.sys_finance_can() then raise exception 'not allowed'; end if;
  if v_e !~ '^[^@\s,]+@[^@\s,]+\.[^@\s,]+$' then raise exception 'bad email'; end if;
  if p_on is null then raise exception 'bad flag'; end if;
  select coalesce(array_agg(distinct lower(btrim(e))) filter (where btrim(e) <> ''), '{}') into v_list
    from public.sys_config c, unnest(string_to_array(c.value, ',')) as e where c.key = 'finance_viewers';
  if p_on then
    if not v_e = any(v_list) then v_list := v_list || v_e; end if;
  else
    if v_e = public.sys_my_email() then raise exception 'cannot remove yourself'; end if;
    v_list := array_remove(v_list, v_e);
  end if;
  update public.sys_config set value = array_to_string(v_list, ',') where key = 'finance_viewers';
  perform public.sys_log('finance.viewer', null, v_e, jsonb_build_object(
    'summary', v_e || case when p_on then ' بقى يشوف كارت الفلوس' else ' اتشال من كارت الفلوس' end, 'on', p_on));
  return array_to_string(v_list, ',');
end;
$$;
revoke execute on function public.sys_finance_viewer_set(text, boolean) from public, anon;
grant execute on function public.sys_finance_viewer_set(text, boolean) to authenticated;

-- =====================================================================================
-- 3) الداشبورد — كل قسم = null لو مالكش صلاحيته. مفيش أرقام فلوس الحسابات هنا (ليها دالتها)، بس علامة finance.
-- =====================================================================================
create or replace function public.sys_dashboard()
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_me    text := public.sys_my_email();
  v_admin boolean;
  v_sales int;
  v_inst  int;
  v_today text := to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD');
  v_month text := to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM');
  v_clients json; v_quotes json; v_sale json; v_installs json; v_purch json; v_stock json; v_tasks json;
  v_pcos  text[]; v_icos text[]; v_tcos text[];
begin
  if v_me = '' then raise exception 'not signed in'; end if;
  v_admin := public.sys_is_admin();
  v_sales := public.sys_crm_level();
  v_inst  := public.sys_lvl('aix', 'installs');
  select coalesce(array_agg(c.id) filter (where public.sys_can(c.id, 'purchasing', 'view')), '{}'),
         coalesce(array_agg(c.id) filter (where public.sys_can(c.id, 'inventory', 'view')), '{}'),
         coalesce(array_agg(c.id) filter (where public.sys_can(c.id, 'tasks', 'view')), '{}')
    into v_pcos, v_icos, v_tcos from public.sys_companies c where c.active;

  if v_sales > 0 then
    with mine as (
      select l.status::text as st, l.next_follow_up::text as nf,
             public.sys_crm_owner_email(l.assigned_to::text) is null and nullif(btrim(coalesce(l.created_by::text, '')), '') is null as orphan
        from public.leads l where public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text)
    )
    select json_build_object(
      'total', count(*), 'open', count(*) filter (where st not in ('won','lost')),
      'won', count(*) filter (where st = 'won'),
      'followups_today', count(*) filter (where st not in ('won','lost') and nf = v_today),
      'followups_late', count(*) filter (where st not in ('won','lost') and nf < v_today),
      'unassigned', case when v_admin then count(*) filter (where orphan) else null end) into v_clients from mine;

    with q as (
      select q.id::text as id, q.status::text as st, coalesce(q.total, 0)::numeric as total, q.discount_status::text as ds
        from public.quotations q left join public.leads l on l.id::text = q.lead_id::text
       where v_admin or lower(coalesce(q.created_by::text, '')) = v_me
          or (l.id is not null and public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text))
    )
    select json_build_object(
      'open', count(*) filter (where st in ('draft','sent')), 'open_value', coalesce(sum(total) filter (where st in ('draft','sent')), 0),
      'sent', count(*) filter (where st = 'sent'), 'draft', count(*) filter (where st = 'draft'),
      'accepted_no_sale', count(*) filter (where st = 'accepted' and not exists (select 1 from public.sys_sales_orders o where o.quotation_id = q.id)),
      'discount_pending', case when v_sales >= 3 then (select count(*) from public.quotations x where x.discount_status::text = 'pending' and x.status::text = 'draft') else null end)
      into v_quotes from q;

    with o as (select o.* from public.sys_sales_orders o where o.status <> 'cancelled' and public.sys_sale_can_see(o.created_by, o.lead_id))
    select json_build_object(
      'count', (select count(*) from o), 'total', (select coalesce(sum(total), 0) from o), 'paid', (select coalesce(sum(paid), 0) from o),
      'due', (select coalesce(sum(total - paid), 0) from o), 'due_count', (select count(*) from o where total > paid),
      'month_sales', (select coalesce(sum(total), 0) from o where to_char(o.created_at at time zone 'Africa/Cairo', 'YYYY-MM') = v_month),
      'month_collected', (select coalesce(sum(p.amount), 0) from public.sys_sales_payments p join o on o.id = p.order_id
                           where to_char(p.paid_on, 'YYYY-MM') = v_month)) into v_sale;
  end if;

  if v_inst > 0 then
    select json_build_object(
      'pending', count(*) filter (where i.status::text = 'pending'), 'in_progress', count(*) filter (where i.status::text = 'in_progress'),
      'today', count(*) filter (where i.status::text <> 'cancelled' and i.scheduled_date::text = v_today),
      'late', count(*) filter (where i.status::text in ('pending','in_progress') and i.scheduled_date::text < v_today),
      'no_technician', count(*) filter (where i.status::text in ('pending','in_progress') and coalesce(btrim(i.technician::text), '') = ''))
      into v_installs from public.installations i;
  end if;

  if array_length(v_pcos, 1) > 0 then
    select json_build_object(
      'not_received', count(*) filter (where p.received_at is null), 'due', coalesce(sum(p.total - p.paid), 0),
      'due_count', count(*) filter (where p.total > p.paid),
      'month_total', coalesce(sum(p.total) filter (where to_char(p.purchase_date, 'YYYY-MM') = v_month), 0))
      into v_purch from public.sys_purchases p where p.status = 'open' and p.company = any(v_pcos);
  end if;

  if array_length(v_icos, 1) > 0 then
    with s as (
      select i.name, i.unit, i.min_qty, (select coalesce(sum(st.qty), 0) from public.sys_stock st where st.item_id = i.id) as qty
        from public.sys_items i where i.active and i.company = any(v_icos)
    )
    select json_build_object(
      'items', (select count(*) from s), 'qty', (select coalesce(sum(qty), 0) from s),
      'zero', (select count(*) from s where qty = 0),
      'low', (select count(*) from s where min_qty is not null and qty <= min_qty),
      'low_list', coalesce((select json_agg(json_build_object('name', x.name, 'qty', x.qty, 'min_qty', x.min_qty, 'unit', x.unit))
                   from (select * from s where min_qty is not null and qty <= min_qty order by qty, name limit 6) x), '[]'::json)) into v_stock;
  end if;

  if array_length(v_tcos, 1) > 0 then
    select json_build_object(
      'open', count(*) filter (where t.assignee = v_me and t.status in ('new','doing','blocked')),
      'late', count(*) filter (where t.assignee = v_me and t.status in ('new','doing','blocked') and t.due_at < now()),
      'today', count(*) filter (where t.assignee = v_me and t.status in ('new','doing','blocked') and t.due_at >= now()
                                and to_char(t.due_at at time zone 'Africa/Cairo', 'YYYY-MM-DD') = v_today),
      'blocked', count(*) filter (where t.assignee = v_me and t.status = 'blocked'),
      'to_approve', count(*) filter (where t.assigned_by = v_me and t.status = 'review'),
      'team_late', case when v_admin then count(*) filter (where t.status in ('new','doing','blocked') and t.due_at < now()) else null end)
      into v_tasks from public.sys_tasks t where t.company = any(v_tcos);
  end if;

  return json_build_object('name', public.sys_name_of(v_me), 'is_admin', v_admin, 'today', v_today, 'finance', public.sys_finance_can(),
    'clients', v_clients, 'quotes', v_quotes, 'sales', v_sale, 'installs', v_installs, 'purchases', v_purch, 'stock', v_stock, 'tasks', v_tasks);
end;
$$;
revoke execute on function public.sys_dashboard() from public, anon;
grant execute on function public.sys_dashboard() to authenticated;

commit;
