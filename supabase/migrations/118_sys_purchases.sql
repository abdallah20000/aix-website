-- =====================================================================================
-- 118 — «نظام الشركة» (AIX) — المرحلة 2: المشتريات + البيعة والتحصيل + التركيبات + المنتجات
-- لم يُنفّذ — الـ CEO يضغط Run بنفسه | NOT RUN YET.
--
-- المشروع: Supabase بتاع AIX  (ref: xenrnhgxwhujyvtpwmsk)
-- SQL Editor: https://supabase.com/dashboard/project/xenrnhgxwhujyvtpwmsk/sql/new
-- الترتيب: بعد 114 ← 115 ← 116 ← 117. الصق الملف كله، Run. آمن لو اتشغّل مرتين (transaction واحدة).
--
-- جداول جديدة (كلها sys_، RLS مفعّل من غير policy، والدخول من دوال sys_* بس):
--   sys_suppliers        الموردين
--   sys_purchases        فاتورة الشراء: المورد، التاريخ، الشحن، الإجمالي، اتدفع كام، اتستلم ولا لأ (وفي أنهي مخزن)
--   sys_purchase_lines   بنود الشراء (كل بند مربوط بصنف في sys_items)
--   sys_sales_orders     البيعة: بتتعمل من عرض سعر «اتقبل» بس (بيعة واحدة لكل عرض)
--   sys_sales_payments   التحصيل: كل دفعة لوحدها (المبلغ، الطريقة، التاريخ)
--
-- الجداول القديمة: مفيش ALTER / DROP لأي جدول أو عمود أو policy قديمة. السيستم بيقرا ويكتب فيها زي الـ CRM القديم بالظبط:
--   installations / installation_photos  إضافة وتعديل تركيب وصوره (دوال sys_inst_*)
--   installation_items                   البنود: بتتخصم من المخزن القديم inventory_items بنفس دوال الـ CRM القديم
--                                        (install_take_item / install_return_item) — مفيش منطق جديد للخصم.
--   products                             الأدمن بس يضيف/يعدّل منتج وسعره (sys_product_save)، والقديم بيتكتب في sys_audit قبل التعديل.
--   leads                                لما عرض يتحوّل لبيعة، العميل بيبقى «اتقفل ✓» (won) — نفس قاعدة 117.
--
-- تغييرات على حاجات sys_ اللي اتعملت قبل كده (مش جداول قديمة):
--   * موديول صلاحيات جديد «installs» (التركيبات): بيتوسّع الـ check بتاع sys_permissions.module (من غير لمس أي صف).
--   * sys_valid_module, sys_me, sys_apply_template, sys_activity_list, sys_trg_move: نفس الدوال + الموديول الجديد.
--     قالب «فني» بقى: المهام يعدّل + المخزون يشوف + التركيبات يعدّل. قالب «مدير تشغيل» بقى فيه التركيبات يعدّل.
--     (اللي واخد قالب قبل كده ما بيتغيّرش لوحده — الأدمن يدوس القالب تاني أو يدّيه «التركيبات» من الجدول.)
--   * policies جديدة (أسماؤها sys_*) على storage.objects عشان اللي معاه صلاحية في السيستم يرفع صور التركيبات
--     (bucket: install-photos) والأدمن يرفع صور المنتجات (bucket: product-images). الـ policies القديمة زي ما هي.
--
-- الصلاحيات (sys_permissions، شركة aix للتركيبات والبيعات):
--   installs   view = يشوف التركيبات | edit = يضيف ويعدّل تركيب، البنود، الصور، الحالة، الفني
--   purchasing view = يشوف المشتريات والموردين | edit = يسجّل شراء، يستلم (يزوّد المخزن)، يسجّل دفعة | approve = + يلغي
--   sales      edit = يحوّل عرضه المقبول لبيعة ويحصّل | approve = يشوف كل البيعات | الأدمن = كل حاجة + يلغي بيعة
--   المنتجات وأسعارها: الأدمن بس.
--
-- أرقام مش معروفة: عدد المخازن في sys_warehouses = مش موجود (لو مفيش مخزن، أول استلام بيعمل «المخزن الرئيسي»).
--
-- UNDO (يدوي بس — بيمسح الجديد وداتاه بس):
--   drop function if exists public.sys_lvl(text, text), public.sys_inst_list(text, text), public.sys_inst_get(text),
--     public.sys_inst_save(text, jsonb), public.sys_inst_item_take(text, text, numeric), public.sys_inst_item_return(text, text),
--     public.sys_inst_photo_add(text, text, text), public.sys_inst_photo_delete(text), public.sys_products_admin(),
--     public.sys_product_save(text, jsonb), public.sys_purchase_refs(text), public.sys_supplier_save(text, uuid, text, text, text),
--     public.sys_suppliers_list(text), public.sys_purchases_list(text, text, text), public.sys_purchase_get(uuid),
--     public.sys_purchase_save(uuid, text, jsonb, jsonb), public.sys_purchase_pay(uuid, numeric, text),
--     public.sys_purchase_receive(uuid, uuid), public.sys_purchase_cancel(uuid, text), public.sys_sale_can_see(text, text),
--     public.sys_sale_candidates(), public.sys_sale_of_quote(text), public.sys_sale_from_quote(text, text),
--     public.sys_sales_list(text, text), public.sys_sale_get(uuid), public.sys_sale_pay(uuid, numeric, text, date, text),
--     public.sys_sale_cancel(uuid, text);
--   drop table if exists public.sys_sales_payments, public.sys_sales_orders, public.sys_purchase_lines, public.sys_purchases, public.sys_suppliers;
--   drop sequence if exists public.sys_purchase_no_seq, public.sys_sale_no_seq;
--   (الدوال الخمسة المعدّلة ترجع لنسختها لو شغّلت 114/115/117 تاني.)
-- =====================================================================================

begin;

-- =====================================================================================
-- 0) موديول «installs»
-- =====================================================================================
do $$
declare c record;
begin
  for c in select con.conname from pg_catalog.pg_constraint con
            where con.conrelid = 'public.sys_permissions'::regclass and con.contype = 'c'
              and pg_catalog.pg_get_constraintdef(con.oid) like '%purchasing%'
              and pg_catalog.pg_get_constraintdef(con.oid) not like '%installs%'
  loop
    execute format('alter table public.sys_permissions drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_catalog.pg_constraint con
                  where con.conrelid = 'public.sys_permissions'::regclass and con.contype = 'c'
                    and pg_catalog.pg_get_constraintdef(con.oid) like '%installs%') then
    alter table public.sys_permissions add constraint sys_permissions_module_check
      check (module in ('users','tasks','inventory','sales','purchasing','accounts','projects','hr','reports','installs'));
  end if;
end $$;

create or replace function public.sys_valid_module(p_module text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_module in ('users','tasks','inventory','sales','purchasing','accounts','projects','hr','reports','installs'), false);
$$;
revoke execute on function public.sys_valid_module(text) from public, anon, authenticated;

-- same as 114 + 'installs' in the admin's list
create or replace function public.sys_me()
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_me    text := public.sys_my_email();
  v_admin boolean;
  v_comps json;
  v_perms jsonb;
begin
  if v_me = '' then raise exception 'not signed in'; end if;
  v_admin := public.sys_is_admin();
  if v_admin then
    select coalesce(json_agg(json_build_object('id', c.id, 'name', c.name) order by c.is_main desc, c.name), '[]'::json)
      into v_comps from public.sys_companies c where c.active;
    select coalesce(jsonb_object_agg(c.id, (select jsonb_object_agg(m, 'approve')
             from unnest(array['users','tasks','inventory','sales','purchasing','accounts','projects','hr','reports','installs']) as m)), '{}'::jsonb)
      into v_perms from public.sys_companies c where c.active;
  else
    select coalesce(json_agg(json_build_object('id', c.id, 'name', c.name) order by c.is_main desc, c.name), '[]'::json)
      into v_comps from public.sys_companies c
     where c.active and exists (select 1 from public.sys_permissions p where p.company = c.id and p.email = v_me);
    select coalesce(jsonb_object_agg(x.company, x.m), '{}'::jsonb) into v_perms
      from (select p.company, jsonb_object_agg(p.module, p.level) as m
              from public.sys_permissions p join public.sys_companies c on c.id = p.company and c.active
             where p.email = v_me group by p.company) x;
  end if;
  return json_build_object('email', v_me, 'name', public.sys_name_of(v_me), 'is_admin', v_admin,
                           'companies', v_comps, 'perms', v_perms);
end;
$$;
revoke execute on function public.sys_me() from public, anon;
grant execute on function public.sys_me() to authenticated;

-- same as 117 + installs (tech: installs edit, ops: installs edit)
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
    when 'tech'  then '{"tasks":"edit","inventory":"view","installs":"edit"}'::jsonb
    when 'ops'   then '{"users":"edit","tasks":"edit","inventory":"edit","sales":"edit","purchasing":"edit","accounts":"edit","projects":"edit","hr":"edit","reports":"edit","installs":"edit"}'::jsonb
    else null end;
  if v_set is null then raise exception 'bad template'; end if;
  foreach m in array array['users','tasks','inventory','sales','purchasing','accounts','projects','hr','reports','installs'] loop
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

-- my level in a module: 0 none, 1 view, 2 edit, 3 approve; admins = 9
create or replace function public.sys_lvl(p_company text, p_module text)
returns int language plpgsql stable security definer set search_path = '' as $$
declare v_me text := public.sys_my_email();
begin
  if v_me = '' then return 0; end if;
  if not exists (select 1 from public.sys_companies c where c.id = p_company and c.active) then return 0; end if;
  if public.sys_is_admin() then return 9; end if;
  return coalesce((select public.sys_rank(p.level) from public.sys_permissions p
                    where p.company = p_company and p.email = v_me and p.module = p_module), 0);
end;
$$;
revoke execute on function public.sys_lvl(text, text) from public, anon, authenticated;

-- =====================================================================================
-- 1) tables
-- =====================================================================================
create table if not exists public.sys_suppliers (
  id         uuid primary key default gen_random_uuid(),
  company    text not null references public.sys_companies(id),
  name       text not null check (btrim(name) <> ''),
  phone      text,
  notes      text,
  active     boolean not null default true,
  created_by text,
  created_at timestamptz not null default now()
);
create unique index if not exists sys_suppliers_company_name_key on public.sys_suppliers (company, lower(btrim(name)));

create sequence if not exists public.sys_purchase_no_seq;
create table if not exists public.sys_purchases (
  id            uuid primary key default gen_random_uuid(),
  company       text not null references public.sys_companies(id),
  number        text not null unique,
  supplier_id   uuid not null references public.sys_suppliers(id),
  purchase_date date not null default (now() at time zone 'Africa/Cairo')::date,
  invoice_ref   text,                                   -- رقم فاتورة المورد (اختياري)
  subtotal      numeric not null default 0 check (subtotal >= 0),
  shipping      numeric not null default 0 check (shipping >= 0),
  total         numeric not null default 0 check (total >= 0),
  paid          numeric not null default 0 check (paid >= 0),
  status        text not null default 'open' check (status in ('open','cancelled')),
  cancel_reason text,
  received_at   timestamptz,                            -- null = لسه ما اتستلمش
  received_by   text,
  warehouse_id  uuid references public.sys_warehouses(id),
  notes         text,
  created_by    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (paid <= total)
);
create index if not exists sys_purchases_company_idx on public.sys_purchases (company, purchase_date desc);
create index if not exists sys_purchases_supplier_idx on public.sys_purchases (supplier_id);

create table if not exists public.sys_purchase_lines (
  id          uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.sys_purchases(id) on delete cascade,
  item_id     uuid not null references public.sys_items(id),
  name        text not null,
  qty         numeric not null check (qty > 0),
  unit_price  numeric not null default 0 check (unit_price >= 0),
  line_total  numeric not null default 0,
  sort_order  int not null default 0
);
create index if not exists sys_purchase_lines_purchase_idx on public.sys_purchase_lines (purchase_id);
create index if not exists sys_purchase_lines_item_idx on public.sys_purchase_lines (item_id);

create sequence if not exists public.sys_sale_no_seq;
create table if not exists public.sys_sales_orders (
  id            uuid primary key default gen_random_uuid(),
  company       text not null default 'aix' references public.sys_companies(id),
  number        text not null unique,
  quotation_id  text not null unique,                   -- public.quotations.id (as text): one sale per quotation
  quote_number  text,
  lead_id       text,                                   -- public.leads.id (as text)
  client_name   text,
  client_phone  text,
  items         jsonb not null default '[]'::jsonb,     -- snapshot of the quotation lines on the day of the sale
  total         numeric not null check (total >= 0),
  paid          numeric not null default 0 check (paid >= 0),
  status        text not null default 'open' check (status in ('open','paid','cancelled')),
  cancel_reason text,
  notes         text,
  created_by    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (paid <= total)
);
create index if not exists sys_sales_orders_created_idx on public.sys_sales_orders (created_at desc);
create index if not exists sys_sales_orders_lead_idx on public.sys_sales_orders (lead_id);

create table if not exists public.sys_sales_payments (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references public.sys_sales_orders(id),
  amount     numeric not null check (amount <> 0),      -- سالب = تصحيح (الأدمن بس)
  method     text not null default 'cash' check (method in ('cash','transfer','instapay','wallet','cheque','other')),
  paid_on    date not null default (now() at time zone 'Africa/Cairo')::date,
  note       text,
  by_email   text,
  created_at timestamptz not null default now()
);
create index if not exists sys_sales_payments_order_idx on public.sys_sales_payments (order_id, created_at);

alter table public.sys_suppliers      enable row level security;
alter table public.sys_purchases      enable row level security;
alter table public.sys_purchase_lines enable row level security;
alter table public.sys_sales_orders   enable row level security;
alter table public.sys_sales_payments enable row level security;
revoke all on public.sys_suppliers, public.sys_purchases, public.sys_purchase_lines, public.sys_sales_orders, public.sys_sales_payments
  from anon, authenticated;
revoke all on sequence public.sys_purchase_no_seq, public.sys_sale_no_seq from anon, authenticated;

-- =====================================================================================
-- 2) التركيبات — on the old tables (installations, installation_items, installation_photos), nothing altered
-- =====================================================================================
-- p_status: null/'' = all | 'today' | pending | in_progress | done | cancelled
create or replace function public.sys_inst_list(p_q text default null, p_status text default null)
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_lv    int := public.sys_lvl('aix', 'installs');
  v_q     text := nullif(btrim(coalesce(p_q, '')), '');
  v_st    text := nullif(btrim(coalesce(p_status, '')), '');
  v_today text := to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD');
  v_out   json;
begin
  if v_lv = 0 then raise exception 'not allowed'; end if;
  with f as (
    select i.* from public.installations i
     where v_q is null
        or coalesce(i.customer_name::text, '') ilike '%' || v_q || '%' or coalesce(i.area::text, '') ilike '%' || v_q || '%'
        or coalesce(i.address::text, '') ilike '%' || v_q || '%' or coalesce(i.technician::text, '') ilike '%' || v_q || '%'
        or (length(regexp_replace(v_q, '\D', '', 'g')) >= 3
            and regexp_replace(coalesce(i.phone::text, ''), '\D', '', 'g') like '%' || regexp_replace(v_q, '\D', '', 'g') || '%')
  )
  select json_build_object(
    'today', v_today, 'can_edit', v_lv >= 2,
    'total', (select count(*) from f),
    'today_count', (select count(*) from f where f.scheduled_date::text = v_today and f.status::text <> 'cancelled'),
    'counts', coalesce((select json_object_agg(c.st, c.n) from (select f.status::text as st, count(*) as n from f group by 1) c), '{}'::json),
    'technicians', coalesce((select json_agg(x.t order by x.t) from (
        select distinct btrim(i.technician::text) as t from public.installations i where coalesce(btrim(i.technician::text), '') <> ''
        union select btrim(t.name::text) from public.team_members t where coalesce(btrim(t.name::text), '') <> '') x), '[]'::json),
    'rows', coalesce((select json_agg(r.j order by r.sd nulls last, r.ca desc) from (
        select f.scheduled_date::text as sd, f.created_at as ca,
               to_jsonb(f) || jsonb_build_object('id', f.id::text,
                 'items', (select count(*) from public.installation_items l where l.installation_id::text = f.id::text),
                 'photos', (select count(*) from public.installation_photos p where p.installation_id::text = f.id::text)) as j
          from f
         where v_st is null or (v_st = 'today' and f.scheduled_date::text = v_today and f.status::text <> 'cancelled') or f.status::text = v_st
         order by f.scheduled_date nulls last, f.created_at desc
         limit 500) r), '[]'::json)
  ) into v_out;
  return v_out;
end;
$$;
revoke execute on function public.sys_inst_list(text, text) from public, anon;
grant execute on function public.sys_inst_list(text, text) to authenticated;

-- one installation + its parts + photos (+ the old stock list for the parts picker, and names for the technician box)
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
    'items', coalesce((select json_agg(json_build_object('id', l.id::text, 'item_id', l.item_id::text, 'qty', l.qty,
                 'created_at', l.created_at, 'name', s.name, 'unit', s.unit) order by l.created_at)
               from public.installation_items l left join public.inventory_items s on s.id::text = l.item_id::text
              where l.installation_id::text = p_id), '[]'::json),
    'photos', coalesce((select json_agg(json_build_object('id', p.id::text, 'kind', p.kind, 'path', p.path,
                 'uploaded_by', p.uploaded_by, 'created_at', p.created_at) order by p.created_at)
               from public.installation_photos p where p.installation_id::text = p_id), '[]'::json),
    'stock', case when v_lv >= 2 then coalesce((select json_agg(json_build_object('id', s.id::text, 'name', s.name,
                 'unit', s.unit, 'quantity', s.quantity) order by s.name) from public.inventory_items s), '[]'::json) else '[]'::json end,
    'technicians', coalesce((select json_agg(x.t order by x.t) from (
                 select distinct btrim(i.technician::text) as t from public.installations i where coalesce(btrim(i.technician::text), '') <> ''
                 union select btrim(t.name::text) from public.team_members t where coalesce(btrim(t.name::text), '') <> '') x), '[]'::json)
  );
end;
$$;
revoke execute on function public.sys_inst_get(text) from public, anon;
grant execute on function public.sys_inst_get(text) to authenticated;

-- add (p_id null) or edit an installation. p_data keys: customer_name, phone, area, address, technician,
-- scheduled_date, scheduled_time, status (pending|in_progress|done|cancelled), notes. Only the keys sent are changed.
create or replace function public.sys_inst_save(p_id text, p_data jsonb)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_lv   int := public.sys_lvl('aix', 'installs');
  v_me   text := public.sys_my_email();
  v_d    jsonb;
  r      public.installations%rowtype;
  v_old  jsonb;
  v_id   public.installations.id%type;
  v_idt  text;
  v_name text;
  v_tech text;
  v_st   text;
begin
  if v_lv < 2 then raise exception 'not allowed'; end if;
  select jsonb_object_agg(k, case when jsonb_typeof(v) = 'string' and btrim(v #>> '{}') = '' then 'null'::jsonb
                                  when jsonb_typeof(v) = 'string' then to_jsonb(btrim(v #>> '{}')) else v end)
    into v_d from jsonb_each(coalesce(p_data, '{}'::jsonb)) as e(k, v)
   where k in ('customer_name','phone','area','address','technician','scheduled_date','scheduled_time','status','notes');
  v_d := coalesce(v_d, '{}'::jsonb);
  if v_d ? 'status' and (v_d ->> 'status') is not null and (v_d ->> 'status') not in ('pending','in_progress','done','cancelled') then
    raise exception 'bad status';
  end if;
  r := jsonb_populate_record(null::public.installations, v_d);

  if p_id is null or p_id = '' then
    if coalesce(btrim(r.customer_name::text), '') = '' then raise exception 'name required'; end if;
    insert into public.installations (customer_name, phone, area, address, technician, scheduled_date, scheduled_time, status, notes, created_by, updated_at)
    values (r.customer_name, r.phone, r.area, r.address, r.technician, r.scheduled_date, r.scheduled_time,
            coalesce(r.status, 'pending'), r.notes, v_me, now())
    returning id into v_id;
    v_idt := v_id::text; v_name := r.customer_name::text; v_tech := r.technician::text; v_st := coalesce(r.status::text, 'pending');
    perform public.sys_log('inst.create', 'aix', v_idt, jsonb_build_object('summary', 'تركيب جديد «' || v_name || '»'));
  else
    select to_jsonb(i) into v_old from public.installations i where i.id::text = p_id for update;
    if v_old is null then raise exception 'installation not found'; end if;
    if v_d ? 'customer_name' and coalesce(btrim(r.customer_name::text), '') = '' then raise exception 'name required'; end if;
    update public.installations i set
      customer_name  = case when v_d ? 'customer_name' then r.customer_name else i.customer_name end,
      phone          = case when v_d ? 'phone' then r.phone else i.phone end,
      area           = case when v_d ? 'area' then r.area else i.area end,
      address        = case when v_d ? 'address' then r.address else i.address end,
      technician     = case when v_d ? 'technician' then r.technician else i.technician end,
      scheduled_date = case when v_d ? 'scheduled_date' then r.scheduled_date else i.scheduled_date end,
      scheduled_time = case when v_d ? 'scheduled_time' then r.scheduled_time else i.scheduled_time end,
      status         = case when v_d ? 'status' then coalesce(r.status, i.status) else i.status end,
      notes          = case when v_d ? 'notes' then r.notes else i.notes end,
      updated_at     = now()
     where i.id::text = p_id;
    v_idt := p_id;
    select i.customer_name::text, i.technician::text, i.status::text into v_name, v_tech, v_st from public.installations i where i.id::text = p_id;
    perform public.sys_log('inst.update', 'aix', v_idt, jsonb_build_object(
      'summary', 'تعديل تركيب «' || coalesce(v_name, '') || '»'
                 || case when v_st is distinct from (v_old ->> 'status') then ' — الحالة: ' ||
                      case v_st when 'pending' then 'مستني' when 'in_progress' then 'شغالين فيها' when 'done' then 'خلصت' else 'اتلغت' end else '' end,
      'before', v_old, 'changes', v_d));
  end if;

  -- tell the technician (when the name is one person in team_members with an email) and, when done, the installs managers
  if coalesce(v_tech, '') <> '' and (v_old is null or v_tech is distinct from (v_old ->> 'technician')) then
    perform public.sys_notify('aix', array[public.sys_crm_owner_email(v_tech)], v_me, 'inst.assign', 'تركيب عليك — AIX',
      '«' || coalesce(v_name, '') || '»' || coalesce(' — ' || (select i.scheduled_date::text from public.installations i where i.id::text = v_idt), ''),
      jsonb_build_object('route', 'install/' || v_idt));
  end if;
  if v_st = 'done' and (v_old is null or (v_old ->> 'status') is distinct from 'done') then
    perform public.sys_notify('aix', public.sys_recipients('aix', 'installs', 'approve'), v_me, 'inst.done', 'تركيب خلص — AIX',
      public.sys_name_of(v_me) || ' قفل تركيب «' || coalesce(v_name, '') || '»', jsonb_build_object('route', 'install/' || v_idt));
  end if;
  return v_idt;
end;
$$;
revoke execute on function public.sys_inst_save(text, jsonb) from public, anon;
grant execute on function public.sys_inst_save(text, jsonb) to authenticated;

-- parts: the stock logic stays in the old CRM's own functions (install_take_item / install_return_item), called as-is
create or replace function public.sys_inst_item_take(p_inst text, p_item text, p_qty numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_name text;
  v_item text;
begin
  if public.sys_lvl('aix', 'installs') < 2 then raise exception 'not allowed'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'qty must be more than zero'; end if;
  select i.customer_name::text into v_name from public.installations i where i.id::text = p_inst;
  if not found then raise exception 'installation not found'; end if;
  select s.name::text into v_item from public.inventory_items s where s.id::text = p_item;
  if not found then raise exception 'item not found'; end if;
  begin
    execute format('select public.install_take_item(p_installation => %L, p_item => %L, p_qty => %L)', p_inst, p_item, p_qty::text);
  exception when others then
    if sqlerrm ilike '%not enough%' then raise exception 'not enough stock'; end if;
    raise exception 'old stock function refused: %', sqlerrm;
  end;
  perform public.sys_log('inst.item.take', 'aix', p_inst, jsonb_build_object(
    'summary', 'خرج ' || trim_scale(p_qty)::text || ' «' || coalesce(v_item, '') || '» لتركيب «' || coalesce(v_name, '') || '»', 'item', p_item, 'qty', p_qty));
end;
$$;
revoke execute on function public.sys_inst_item_take(text, text, numeric) from public, anon;
grant execute on function public.sys_inst_item_take(text, text, numeric) to authenticated;

create or replace function public.sys_inst_item_return(p_inst text, p_line text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_l record;
begin
  if public.sys_lvl('aix', 'installs') < 2 then raise exception 'not allowed'; end if;
  select l.qty::numeric as qty, s.name::text as name, i.customer_name::text as cust into v_l
    from public.installation_items l
    join public.installations i on i.id::text = l.installation_id::text
    left join public.inventory_items s on s.id::text = l.item_id::text
   where l.id::text = p_line and l.installation_id::text = p_inst;
  if not found then raise exception 'line not found'; end if;
  begin
    execute format('select public.install_return_item(p_line => %L)', p_line);
  exception when others then
    raise exception 'old stock function refused: %', sqlerrm;
  end;
  perform public.sys_log('inst.item.return', 'aix', p_inst, jsonb_build_object(
    'summary', 'رجع ' || trim_scale(v_l.qty)::text || ' «' || coalesce(v_l.name, '') || '» من تركيب «' || coalesce(v_l.cust, '') || '» للمخزن', 'line', p_line));
end;
$$;
revoke execute on function public.sys_inst_item_return(text, text) from public, anon;
grant execute on function public.sys_inst_item_return(text, text) to authenticated;

-- photos: the file goes to the storage bucket «install-photos» from the page (same as the old CRM); the row is written here
create or replace function public.sys_inst_photo_add(p_inst text, p_kind text, p_path text)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id   text;
  v_name text;
begin
  if public.sys_lvl('aix', 'installs') < 2 then raise exception 'not allowed'; end if;
  if p_kind is null or p_kind not in ('before','after') then raise exception 'bad kind'; end if;
  if coalesce(p_path, '') = '' or position(p_inst || '/' in p_path) <> 1 or p_path like '%..%' then raise exception 'bad path'; end if;
  insert into public.installation_photos (installation_id, kind, path, uploaded_by)
  select i.id, p_kind, p_path, public.sys_my_email() from public.installations i where i.id::text = p_inst
  returning id::text into v_id;
  if v_id is null then raise exception 'installation not found'; end if;
  select i.customer_name::text into v_name from public.installations i where i.id::text = p_inst;
  perform public.sys_log('inst.photo.add', 'aix', p_inst, jsonb_build_object(
    'summary', 'صورة ' || case p_kind when 'before' then 'قبل' else 'بعد' end || ' لتركيب «' || coalesce(v_name, '') || '»', 'path', p_path));
  return v_id;
end;
$$;
revoke execute on function public.sys_inst_photo_add(text, text, text) from public, anon;
grant execute on function public.sys_inst_photo_add(text, text, text) to authenticated;

-- only the person who uploaded the photo, or an admin. Returns the storage path (the page removes the file).
create or replace function public.sys_inst_photo_delete(p_id text)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_p record;
begin
  if public.sys_lvl('aix', 'installs') < 2 then raise exception 'not allowed'; end if;
  select p.path::text as path, p.kind::text as kind, p.installation_id::text as inst, lower(coalesce(p.uploaded_by::text, '')) as by_email
    into v_p from public.installation_photos p where p.id::text = p_id;
  if not found then raise exception 'photo not found'; end if;
  if not (public.sys_is_admin() or v_p.by_email = public.sys_my_email()) then raise exception 'not allowed'; end if;
  perform public.sys_log('inst.photo.delete', 'aix', v_p.inst, jsonb_build_object('summary', 'مسح صورة تركيب', 'path', v_p.path, 'kind', v_p.kind, 'uploaded_by', v_p.by_email));
  delete from public.installation_photos p where p.id::text = p_id;
  return v_p.path;
end;
$$;
revoke execute on function public.sys_inst_photo_delete(text) from public, anon;
grant execute on function public.sys_inst_photo_delete(text) to authenticated;

-- =====================================================================================
-- 3) المنتجات وأسعارها — الأدمن بس (public.products, nothing altered)
-- =====================================================================================
create or replace function public.sys_products_admin()
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  return coalesce((select json_agg(json_build_object('id', p.id::text, 'code', p.code, 'name', p.name, 'description', p.description,
           'category', p.category, 'brand', p.brand, 'end_user_price', p.end_user_price, 'dealer_price', p.dealer_price,
           'image_url', p.image_url, 'active', coalesce(p.active, true)) order by p.category, p.name)
      from public.products p), '[]'::json);
end;
$$;
revoke execute on function public.sys_products_admin() from public, anon;
grant execute on function public.sys_products_admin() to authenticated;

-- add (p_id null) or edit a product. p_data keys: code, name, description, category, brand, end_user_price, dealer_price,
-- active, image_url. Only the keys sent are changed; the row before the change is kept in sys_audit.
create or replace function public.sys_product_save(p_id text, p_data jsonb)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_d   jsonb;
  r     public.products%rowtype;
  v_old jsonb;
  v_id  text;
  v_sum text;
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  select jsonb_object_agg(k, case when jsonb_typeof(v) = 'string' and btrim(v #>> '{}') = '' then 'null'::jsonb
                                  when jsonb_typeof(v) = 'string' then to_jsonb(btrim(v #>> '{}')) else v end)
    into v_d from jsonb_each(coalesce(p_data, '{}'::jsonb)) as e(k, v)
   where k in ('code','name','description','category','brand','end_user_price','dealer_price','active','image_url');
  v_d := coalesce(v_d, '{}'::jsonb);
  r := jsonb_populate_record(null::public.products, v_d);
  if r.end_user_price < 0 or r.dealer_price < 0 then raise exception 'price must be zero or more'; end if;

  if p_id is null or p_id = '' then
    if coalesce(btrim(r.name::text), '') = '' then raise exception 'name required'; end if;
    insert into public.products (code, name, description, category, brand, end_user_price, dealer_price, active, image_url)
    values (r.code, r.name, r.description, coalesce(r.category, 'Other'), r.brand, r.end_user_price, r.dealer_price, coalesce(r.active, true), r.image_url)
    returning id::text into v_id;
    perform public.sys_log('crm.product.create', 'aix', v_id, jsonb_build_object(
      'summary', 'منتج جديد «' || r.name || '»' || coalesce(' — ' || trim_scale(r.end_user_price::numeric)::text || ' ج', ''), 'data', v_d));
    return v_id;
  end if;

  select to_jsonb(p) into v_old from public.products p where p.id::text = p_id for update;
  if v_old is null then raise exception 'product not found'; end if;
  if v_d ? 'name' and coalesce(btrim(r.name::text), '') = '' then raise exception 'name required'; end if;
  update public.products p set
    code           = case when v_d ? 'code' then r.code else p.code end,
    name           = case when v_d ? 'name' then r.name else p.name end,
    description    = case when v_d ? 'description' then r.description else p.description end,
    category       = case when v_d ? 'category' then coalesce(r.category, p.category) else p.category end,
    brand          = case when v_d ? 'brand' then r.brand else p.brand end,
    end_user_price = case when v_d ? 'end_user_price' then r.end_user_price else p.end_user_price end,
    dealer_price   = case when v_d ? 'dealer_price' then r.dealer_price else p.dealer_price end,
    active         = case when v_d ? 'active' then coalesce(r.active, p.active) else p.active end,
    image_url      = case when v_d ? 'image_url' then r.image_url else p.image_url end
   where p.id::text = p_id;
  v_sum := 'تعديل منتج «' || coalesce(r.name::text, v_old ->> 'name') || '»'
    || case when v_d ? 'end_user_price' and (v_old ->> 'end_user_price')::numeric is distinct from r.end_user_price::numeric
            then ' — سعر العميل: ' || coalesce(trim_scale((v_old ->> 'end_user_price')::numeric)::text, '—') || ' ← ' || coalesce(trim_scale(r.end_user_price::numeric)::text, '—') else '' end
    || case when v_d ? 'dealer_price' and (v_old ->> 'dealer_price')::numeric is distinct from r.dealer_price::numeric
            then ' — سعر الديلر: ' || coalesce(trim_scale((v_old ->> 'dealer_price')::numeric)::text, '—') || ' ← ' || coalesce(trim_scale(r.dealer_price::numeric)::text, '—') else '' end
    || case when v_d ? 'active' and r.active is not null and (v_old ->> 'active')::boolean is distinct from r.active
            then case when r.active then ' — اتفعّل' else ' — اتوقّف' end else '' end;
  perform public.sys_log('crm.product.update', 'aix', p_id, jsonb_build_object('summary', v_sum, 'before', v_old, 'changes', v_d));
  return p_id;
end;
$$;
revoke execute on function public.sys_product_save(text, jsonb) from public, anon;
grant execute on function public.sys_product_save(text, jsonb) to authenticated;

-- =====================================================================================
-- 4) المشتريات
-- =====================================================================================
-- what the purchase form needs: suppliers, stock items, warehouses
create or replace function public.sys_purchase_refs(p_company text)
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if public.sys_lvl(p_company, 'purchasing') = 0 then raise exception 'not allowed'; end if;
  return json_build_object(
    'suppliers', coalesce((select json_agg(json_build_object('id', s.id, 'name', s.name, 'phone', s.phone) order by s.name)
                   from public.sys_suppliers s where s.company = p_company and s.active), '[]'::json),
    'items', coalesce((select json_agg(json_build_object('id', i.id, 'code', i.code, 'name', i.name, 'unit', i.unit,
                   'qty', (select coalesce(sum(st.qty), 0) from public.sys_stock st where st.item_id = i.id),
                   'last_price', (select l.unit_price from public.sys_purchase_lines l join public.sys_purchases p on p.id = l.purchase_id
                                   where l.item_id = i.id and p.status <> 'cancelled' order by p.purchase_date desc, p.created_at desc limit 1))
                   order by i.name) from public.sys_items i where i.company = p_company and i.active), '[]'::json),
    'warehouses', coalesce((select json_agg(json_build_object('id', w.id, 'name', w.name) order by w.name)
                   from public.sys_warehouses w where w.company = p_company and w.active), '[]'::json));
end;
$$;
revoke execute on function public.sys_purchase_refs(text) from public, anon;
grant execute on function public.sys_purchase_refs(text) to authenticated;

create or replace function public.sys_supplier_save(p_company text, p_id uuid, p_name text, p_phone text default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id   uuid;
  v_name text := btrim(coalesce(p_name, ''));
begin
  if public.sys_lvl(p_company, 'purchasing') < 2 then raise exception 'not allowed'; end if;
  if v_name = '' then raise exception 'name required'; end if;
  if exists (select 1 from public.sys_suppliers s where s.company = p_company and lower(btrim(s.name)) = lower(v_name) and s.id is distinct from p_id) then
    raise exception 'supplier exists';
  end if;
  if p_id is null then
    insert into public.sys_suppliers (company, name, phone, notes, created_by)
    values (p_company, v_name, nullif(btrim(coalesce(p_phone, '')), ''), nullif(btrim(coalesce(p_notes, '')), ''), public.sys_my_email())
    returning id into v_id;
  else
    update public.sys_suppliers set name = v_name, phone = nullif(btrim(coalesce(p_phone, '')), ''), notes = nullif(btrim(coalesce(p_notes, '')), '')
     where id = p_id and company = p_company returning id into v_id;
    if v_id is null then raise exception 'supplier not found'; end if;
  end if;
  perform public.sys_log('supplier.save', p_company, v_id::text,
    jsonb_build_object('summary', case when p_id is null then 'مورد جديد «' else 'تعديل مورد «' end || v_name || '»', 'phone', p_phone));
  return v_id;
end;
$$;
revoke execute on function public.sys_supplier_save(text, uuid, text, text, text) from public, anon;
grant execute on function public.sys_supplier_save(text, uuid, text, text, text) to authenticated;

create or replace function public.sys_suppliers_list(p_company text)
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if public.sys_lvl(p_company, 'purchasing') = 0 then raise exception 'not allowed'; end if;
  return coalesce((select json_agg(json_build_object('id', s.id, 'name', s.name, 'phone', s.phone, 'notes', s.notes,
      'purchases', (select count(*) from public.sys_purchases p where p.supplier_id = s.id and p.status <> 'cancelled'),
      'total', (select coalesce(sum(p.total), 0) from public.sys_purchases p where p.supplier_id = s.id and p.status <> 'cancelled'),
      'due', (select coalesce(sum(p.total - p.paid), 0) from public.sys_purchases p where p.supplier_id = s.id and p.status <> 'cancelled'))
      order by s.name) from public.sys_suppliers s where s.company = p_company and s.active), '[]'::json);
end;
$$;
revoke execute on function public.sys_suppliers_list(text) from public, anon;
grant execute on function public.sys_suppliers_list(text) to authenticated;

-- p_filter: null/'' = everything not cancelled | 'due' (لسه عليه فلوس) | 'not_received' | 'cancelled'
create or replace function public.sys_purchases_list(p_company text, p_q text default null, p_filter text default null)
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_q   text := nullif(btrim(coalesce(p_q, '')), '');
  v_f   text := coalesce(nullif(btrim(coalesce(p_filter, '')), ''), 'all');
  v_out json;
begin
  if public.sys_lvl(p_company, 'purchasing') = 0 then raise exception 'not allowed'; end if;
  with f as (
    select p.*, s.name as supplier_name
      from public.sys_purchases p join public.sys_suppliers s on s.id = p.supplier_id
     where p.company = p_company
       and (v_q is null or p.number ilike '%' || v_q || '%' or s.name ilike '%' || v_q || '%' or coalesce(p.invoice_ref, '') ilike '%' || v_q || '%')
  ), live as (select * from f where f.status <> 'cancelled')
  select json_build_object(
    'can_edit', public.sys_lvl(p_company, 'purchasing') >= 2,
    'totals', json_build_object(
      'count', (select count(*) from live), 'total', (select coalesce(sum(total), 0) from live),
      'paid', (select coalesce(sum(paid), 0) from live), 'due', (select coalesce(sum(total - paid), 0) from live),
      'not_received', (select count(*) from live where received_at is null)),
    'rows', coalesce((select json_agg(json_build_object('id', f.id, 'number', f.number, 'supplier_name', f.supplier_name,
               'purchase_date', f.purchase_date, 'total', f.total, 'paid', f.paid, 'due', f.total - f.paid, 'status', f.status,
               'received', f.received_at is not null,
               'lines', (select count(*) from public.sys_purchase_lines l where l.purchase_id = f.id))
               order by f.purchase_date desc, f.created_at desc)
             from f where case v_f when 'cancelled' then f.status = 'cancelled'
                                   when 'due' then f.status <> 'cancelled' and f.total > f.paid
                                   when 'not_received' then f.status <> 'cancelled' and f.received_at is null
                                   else f.status <> 'cancelled' end), '[]'::json)
  ) into v_out;
  return v_out;
end;
$$;
revoke execute on function public.sys_purchases_list(text, text, text) from public, anon;
grant execute on function public.sys_purchases_list(text, text, text) to authenticated;

create or replace function public.sys_purchase_get(p_id uuid)
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_p  public.sys_purchases;
  v_lv int;
begin
  select * into v_p from public.sys_purchases p where p.id = p_id;
  if not found then raise exception 'purchase not found'; end if;
  v_lv := public.sys_lvl(v_p.company, 'purchasing');
  if v_lv = 0 then raise exception 'not allowed'; end if;
  return json_build_object(
    'purchase', to_jsonb(v_p) || jsonb_build_object(
      'supplier_name', (select s.name from public.sys_suppliers s where s.id = v_p.supplier_id),
      'supplier_phone', (select s.phone from public.sys_suppliers s where s.id = v_p.supplier_id),
      'warehouse_name', (select w.name from public.sys_warehouses w where w.id = v_p.warehouse_id),
      'due', v_p.total - v_p.paid, 'received', v_p.received_at is not null,
      'created_by_name', public.sys_name_of(v_p.created_by), 'received_by_name', public.sys_name_of(v_p.received_by)),
    'lines', coalesce((select json_agg(json_build_object('item_id', l.item_id, 'name', l.name, 'unit', i.unit, 'qty', l.qty,
               'unit_price', l.unit_price, 'line_total', l.line_total) order by l.sort_order)
               from public.sys_purchase_lines l join public.sys_items i on i.id = l.item_id where l.purchase_id = p_id), '[]'::json),
    'payments', coalesce((select json_agg(json_build_object('at', a.at, 'by', public.sys_name_of(a.actor), 'amount', a.details -> 'amount',
               'note', a.details ->> 'note') order by a.at)
               from public.sys_audit a where a.action = 'purchase.pay' and a.target = p_id::text), '[]'::json),
    'can_edit', v_lv >= 2 and v_p.status = 'open',
    'can_edit_lines', v_lv >= 2 and v_p.status = 'open' and v_p.received_at is null,
    'can_cancel', v_p.status = 'open' and v_p.received_at is null and v_p.paid = 0
                  and (v_lv >= 3 or (v_lv >= 2 and v_p.created_by = public.sys_my_email())));
end;
$$;
revoke execute on function public.sys_purchase_get(uuid) from public, anon;
grant execute on function public.sys_purchase_get(uuid) to authenticated;

-- add (p_id null) or edit a purchase. Totals are worked out here.
-- p_head: supplier_id | supplier_name (a new supplier is created by name), purchase_date, invoice_ref, shipping, notes,
--         paid (only when adding: what was paid on the spot)
-- p_lines: [{item_id | name (+unit): a new stock item is created by name, qty, unit_price}]
-- After «اتستلم» the lines are locked (the stock already moved); notes / invoice_ref / shipping can still be edited.
create or replace function public.sys_purchase_save(p_id uuid, p_company text, p_head jsonb, p_lines jsonb)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_me    text := public.sys_my_email();
  v_h     jsonb := coalesce(p_head, '{}'::jsonb);
  v_old   public.sys_purchases;
  v_co    text := p_company;
  v_sup   uuid;
  v_sname text;
  v_ship  numeric;
  v_paid  numeric;
  v_sub   numeric := 0;
  v_total numeric;
  v_id    uuid;
  v_num   text;
  v_lines jsonb := '[]'::jsonb;
  it      jsonb;
  v_item  uuid;
  v_iname text;
  v_qty   numeric;
  v_price numeric;
  n       int := 0;
  v_locked boolean := false;
begin
  if p_id is not null then
    select * into v_old from public.sys_purchases p where p.id = p_id for update;
    if not found then raise exception 'purchase not found'; end if;
    v_co := v_old.company;
    if v_old.status <> 'open' then raise exception 'purchase is cancelled'; end if;
    v_locked := v_old.received_at is not null;
  end if;
  if public.sys_lvl(v_co, 'purchasing') < 2 then raise exception 'not allowed'; end if;

  -- supplier
  v_sup := nullif(v_h ->> 'supplier_id', '')::uuid;
  if v_sup is not null then
    select s.name into v_sname from public.sys_suppliers s where s.id = v_sup and s.company = v_co;
    if v_sname is null then raise exception 'supplier not found'; end if;
  else
    v_sname := btrim(coalesce(v_h ->> 'supplier_name', ''));
    if v_sname = '' then
      if p_id is null then raise exception 'supplier required'; end if;
      v_sup := v_old.supplier_id;
      select s.name into v_sname from public.sys_suppliers s where s.id = v_sup;
    else
      select s.id into v_sup from public.sys_suppliers s where s.company = v_co and lower(btrim(s.name)) = lower(v_sname);
      if v_sup is null then
        insert into public.sys_suppliers (company, name, phone, created_by)
        values (v_co, v_sname, nullif(btrim(coalesce(v_h ->> 'supplier_phone', '')), ''), v_me) returning id into v_sup;
        perform public.sys_log('supplier.save', v_co, v_sup::text, jsonb_build_object('summary', 'مورد جديد «' || v_sname || '»'));
      end if;
    end if;
  end if;

  -- lines
  if v_locked then
    select coalesce(sum(l.line_total), 0) into v_sub from public.sys_purchase_lines l where l.purchase_id = p_id;
  else
    if jsonb_typeof(coalesce(p_lines, 'null'::jsonb)) <> 'array' then raise exception 'add at least one line'; end if;
    for it in select value from jsonb_array_elements(p_lines) loop
      v_item := nullif(it ->> 'item_id', '')::uuid;
      v_iname := btrim(coalesce(it ->> 'name', ''));
      if v_item is null and v_iname = '' then continue; end if;
      v_qty := nullif(it ->> 'qty', '')::numeric;
      if v_qty is null or v_qty <= 0 then raise exception 'qty must be more than zero'; end if;
      v_price := coalesce(nullif(it ->> 'unit_price', '')::numeric, 0);
      if v_price < 0 then raise exception 'price must be zero or more'; end if;
      if v_item is not null then
        select i.name into v_iname from public.sys_items i where i.id = v_item and i.company = v_co and i.active;
        if v_iname is null then raise exception 'item not found in this company'; end if;
      else
        select i.id, i.name into v_item, v_iname from public.sys_items i
         where i.company = v_co and i.active and lower(btrim(i.name)) = lower(v_iname) order by i.created_at limit 1;
        if v_item is null then
          v_iname := btrim(it ->> 'name');
          insert into public.sys_items (company, name, unit)
          values (v_co, v_iname, coalesce(nullif(btrim(coalesce(it ->> 'unit', '')), ''), 'قطعة')) returning id into v_item;
          perform public.sys_log('item.save', v_co, v_item::text, jsonb_build_object('name', v_iname, 'created', true, 'from', 'purchase'));
        end if;
      end if;
      v_sub := v_sub + round(v_qty * v_price, 2);
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('item_id', v_item, 'name', v_iname, 'qty', v_qty,
        'unit_price', v_price, 'line_total', round(v_qty * v_price, 2), 'sort_order', n));
      n := n + 1;
    end loop;
    if n = 0 then raise exception 'add at least one line'; end if;
  end if;

  v_ship := coalesce(nullif(v_h ->> 'shipping', '')::numeric, case when p_id is null then 0 else v_old.shipping end);
  if v_ship < 0 then raise exception 'shipping must be zero or more'; end if;
  v_total := v_sub + v_ship;
  v_paid := case when p_id is null then coalesce(nullif(v_h ->> 'paid', '')::numeric, 0) else v_old.paid end;
  if v_paid < 0 or v_paid > v_total then raise exception 'paid is more than total'; end if;

  if p_id is null then
    v_num := 'PO-' || to_char(nextval('public.sys_purchase_no_seq'), 'FM0000');
    insert into public.sys_purchases (company, number, supplier_id, purchase_date, invoice_ref, subtotal, shipping, total, paid, notes, created_by)
    values (v_co, v_num, v_sup, coalesce(nullif(v_h ->> 'purchase_date', '')::date, (now() at time zone 'Africa/Cairo')::date),
            nullif(btrim(coalesce(v_h ->> 'invoice_ref', '')), ''), v_sub, v_ship, v_total, v_paid,
            nullif(btrim(coalesce(v_h ->> 'notes', '')), ''), v_me)
    returning id into v_id;
    if v_paid > 0 then
      perform public.sys_log('purchase.pay', v_co, v_id::text, jsonb_build_object(
        'summary', 'دفعة ' || trim_scale(v_paid)::text || ' ج لـ «' || v_sname || '» على ' || v_num, 'amount', v_paid, 'note', 'عند الشراء'));
    end if;
  else
    v_id := p_id; v_num := v_old.number;
    update public.sys_purchases p set
      supplier_id   = case when v_locked then p.supplier_id else v_sup end,
      purchase_date = coalesce(nullif(v_h ->> 'purchase_date', '')::date, p.purchase_date),
      invoice_ref   = case when v_h ? 'invoice_ref' then nullif(btrim(coalesce(v_h ->> 'invoice_ref', '')), '') else p.invoice_ref end,
      notes         = case when v_h ? 'notes' then nullif(btrim(coalesce(v_h ->> 'notes', '')), '') else p.notes end,
      subtotal = v_sub, shipping = v_ship, total = v_total, updated_at = now()
     where p.id = p_id;
    if not v_locked then delete from public.sys_purchase_lines l where l.purchase_id = p_id; end if;
  end if;
  if not v_locked then
    insert into public.sys_purchase_lines (purchase_id, item_id, name, qty, unit_price, line_total, sort_order)
    select v_id, x.item_id, x.name, x.qty, x.unit_price, x.line_total, x.sort_order
      from jsonb_to_recordset(v_lines) as x(item_id uuid, name text, qty numeric, unit_price numeric, line_total numeric, sort_order int);
  end if;
  perform public.sys_log(case when p_id is null then 'purchase.create' else 'purchase.update' end, v_co, v_id::text, jsonb_build_object(
    'summary', case when p_id is null then 'شراء جديد ' else 'تعديل شراء ' end || v_num || ' من «' || v_sname || '» — ' || trim_scale(v_total)::text || ' ج',
    'total', v_total, 'before', case when p_id is null then null else to_jsonb(v_old) end));
  return json_build_object('id', v_id, 'number', v_num, 'subtotal', v_sub, 'shipping', v_ship, 'total', v_total, 'paid', v_paid);
end;
$$;
revoke execute on function public.sys_purchase_save(uuid, text, jsonb, jsonb) from public, anon;
grant execute on function public.sys_purchase_save(uuid, text, jsonb, jsonb) to authenticated;

-- «اتدفع كام»: adds p_amount to what was paid (negative = correction). Never below 0 or above the total.
create or replace function public.sys_purchase_pay(p_id uuid, p_amount numeric, p_note text default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_p   public.sys_purchases;
  v_new numeric;
begin
  select * into v_p from public.sys_purchases p where p.id = p_id for update;
  if not found then raise exception 'purchase not found'; end if;
  if public.sys_lvl(v_p.company, 'purchasing') < 2 then raise exception 'not allowed'; end if;
  if v_p.status <> 'open' then raise exception 'purchase is cancelled'; end if;
  if p_amount is null or p_amount = 0 then raise exception 'amount required'; end if;
  v_new := v_p.paid + p_amount;
  if v_new < 0 or v_new > v_p.total then raise exception 'paid is more than total'; end if;
  update public.sys_purchases set paid = v_new, updated_at = now() where id = p_id;
  perform public.sys_log('purchase.pay', v_p.company, p_id::text, jsonb_build_object(
    'summary', case when p_amount > 0 then 'دفعة ' else 'تصحيح دفعة ' end || trim_scale(p_amount)::text || ' ج لـ «'
               || coalesce((select s.name from public.sys_suppliers s where s.id = v_p.supplier_id), '') || '» على ' || v_p.number
               || ' (الباقي ' || trim_scale(v_p.total - v_new)::text || ')',
    'amount', p_amount, 'note', nullif(btrim(coalesce(p_note, '')), '')));
  return json_build_object('paid', v_new, 'due', v_p.total - v_new);
end;
$$;
revoke execute on function public.sys_purchase_pay(uuid, numeric, text) from public, anon;
grant execute on function public.sys_purchase_pay(uuid, numeric, text) to authenticated;

-- «اتستلم»: every line goes into the warehouse (sys_stock + one 'in' move per item, ref purchase:<number>). Once only.
-- p_warehouse null: the company's only warehouse; with no warehouse at all «المخزن الرئيسي» is created.
create or replace function public.sys_purchase_receive(p_id uuid, p_warehouse uuid default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_p      public.sys_purchases;
  v_me     text := public.sys_my_email();
  v_wh     uuid := p_warehouse;
  v_whname text;
  v_sname  text;
  r        record;
  v_before numeric;
  v_n      int := 0;
begin
  select * into v_p from public.sys_purchases p where p.id = p_id for update;
  if not found then raise exception 'purchase not found'; end if;
  if public.sys_lvl(v_p.company, 'purchasing') < 2 then raise exception 'not allowed'; end if;
  if v_p.status <> 'open' then raise exception 'purchase is cancelled'; end if;
  if v_p.received_at is not null then raise exception 'already received'; end if;
  if v_wh is null then
    if (select count(*) from public.sys_warehouses w where w.company = v_p.company and w.active) > 1 then raise exception 'choose a warehouse'; end if;
    select w.id into v_wh from public.sys_warehouses w where w.company = v_p.company and w.active;
    if v_wh is null then
      insert into public.sys_warehouses (company, name) values (v_p.company, 'المخزن الرئيسي')
      on conflict (company, name) do update set active = true returning id into v_wh;
      perform public.sys_log('warehouse.save', v_p.company, v_wh::text, jsonb_build_object('name', 'المخزن الرئيسي', 'created', true));
    end if;
  end if;
  select w.name into v_whname from public.sys_warehouses w where w.id = v_wh and w.company = v_p.company and w.active;
  if v_whname is null then raise exception 'warehouse not found in this company'; end if;
  select s.name into v_sname from public.sys_suppliers s where s.id = v_p.supplier_id;

  for r in select l.item_id, sum(l.qty) as qty from public.sys_purchase_lines l where l.purchase_id = p_id group by l.item_id order by l.item_id loop
    insert into public.sys_stock (item_id, warehouse_id, qty) values (r.item_id, v_wh, 0) on conflict do nothing;
    select s.qty into v_before from public.sys_stock s where s.item_id = r.item_id and s.warehouse_id = v_wh for update;
    update public.sys_stock set qty = v_before + r.qty where item_id = r.item_id and warehouse_id = v_wh;
    insert into public.sys_moves (company, item_id, warehouse_id, kind, qty, qty_before, qty_after, ref, note, by_email)
    values (v_p.company, r.item_id, v_wh, 'in', r.qty, v_before, v_before + r.qty, 'purchase:' || v_p.number, 'شراء من ' || coalesce(v_sname, ''), v_me);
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

-- cancel: only before receiving and with nothing paid (purchasing=approve / admin, or the person who entered it)
create or replace function public.sys_purchase_cancel(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_p  public.sys_purchases;
  v_lv int;
begin
  select * into v_p from public.sys_purchases p where p.id = p_id for update;
  if not found then raise exception 'purchase not found'; end if;
  v_lv := public.sys_lvl(v_p.company, 'purchasing');
  if not (v_lv >= 3 or (v_lv >= 2 and v_p.created_by = public.sys_my_email())) then raise exception 'not allowed'; end if;
  if v_p.status <> 'open' then raise exception 'purchase is cancelled'; end if;
  if v_p.received_at is not null then raise exception 'already received'; end if;
  if v_p.paid <> 0 then raise exception 'purchase has payments'; end if;
  if length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'reason required'; end if;
  update public.sys_purchases set status = 'cancelled', cancel_reason = btrim(p_reason), updated_at = now() where id = p_id;
  perform public.sys_log('purchase.cancel', v_p.company, p_id::text, jsonb_build_object('summary', 'إلغاء شراء ' || v_p.number || ' — ' || btrim(p_reason)));
end;
$$;
revoke execute on function public.sys_purchase_cancel(uuid, text) from public, anon;
grant execute on function public.sys_purchase_cancel(uuid, text) to authenticated;

-- =====================================================================================
-- 5) البيعة والتحصيل (شركة aix — على عروض الأسعار القديمة)
-- =====================================================================================
-- can I see this sale? admin / sales=approve: all. Others: I made it, or it is on one of my clients.
create or replace function public.sys_sale_can_see(p_created_by text, p_lead text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_lv int := public.sys_crm_level();
begin
  if v_lv = 0 then return false; end if;
  if v_lv >= 3 then return true; end if;
  if lower(coalesce(p_created_by, '')) = public.sys_my_email() then return true; end if;
  return coalesce((select public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text) from public.leads l where l.id::text = p_lead), false);
end;
$$;
revoke execute on function public.sys_sale_can_see(text, text) from public, anon, authenticated;

-- accepted quotations (that I can see) with no sale yet — the list behind «+ بيعة»
create or replace function public.sys_sale_candidates()
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_lv int := public.sys_crm_level();
  v_me text := public.sys_my_email();
begin
  if v_lv < 2 then raise exception 'not allowed'; end if;
  return coalesce((select json_agg(json_build_object('id', q.id::text, 'quote_number', q.quote_number, 'quote_date', q.quote_date,
             'client_name', coalesce(l.name::text, q.client_name::text), 'total', q.total) order by q.created_at desc)
      from public.quotations q left join public.leads l on l.id::text = q.lead_id::text
     where q.status::text = 'accepted'
       and not exists (select 1 from public.sys_sales_orders o where o.quotation_id = q.id::text)
       and (v_lv >= 3 or lower(coalesce(q.created_by::text, '')) = v_me
            or (l.id is not null and public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text)))), '[]'::json);
end;
$$;
revoke execute on function public.sys_sale_candidates() from public, anon;
grant execute on function public.sys_sale_candidates() to authenticated;

-- the sale of a quotation (for the button on the quotation screen); null when there is none
create or replace function public.sys_sale_of_quote(p_quote text)
returns json language plpgsql stable security definer set search_path = '' as $$
begin
  if public.sys_crm_level() = 0 then raise exception 'not allowed'; end if;
  return (select json_build_object('id', o.id, 'number', o.number, 'status', o.status, 'total', o.total, 'paid', o.paid)
            from public.sys_sales_orders o
           where o.quotation_id = p_quote and public.sys_sale_can_see(o.created_by, o.lead_id));
end;
$$;
revoke execute on function public.sys_sale_of_quote(text) from public, anon;
grant execute on function public.sys_sale_of_quote(text) to authenticated;

-- «حوّل لبيعة»: only an accepted quotation, one sale per quotation (a second call returns the same sale).
-- The total is the quotation's total. The client becomes «اتقفل ✓» (won).
create or replace function public.sys_sale_from_quote(p_quote text, p_notes text default null)
returns json language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_lv   int := public.sys_crm_level();
  v_me   text := public.sys_my_email();
  v_q    jsonb;
  v_l    record;
  v_o    public.sys_sales_orders;
  v_id   uuid;
  v_num  text;
begin
  if v_lv < 2 then raise exception 'not allowed'; end if;
  select to_jsonb(q) into v_q from public.quotations q where q.id::text = p_quote for update;
  if v_q is null then raise exception 'quotation not found'; end if;
  select l.id::text as id, l.name::text as name, l.phone::text as phone, l.status::text as status,
         public.sys_crm_lead_visible(l.created_by::text, l.assigned_to::text) as ok
    into v_l from public.leads l where l.id::text = v_q ->> 'lead_id';
  if not (v_lv >= 3 or lower(coalesce(v_q ->> 'created_by', '')) = v_me or coalesce(v_l.ok, false)) then raise exception 'not allowed'; end if;
  select * into v_o from public.sys_sales_orders o where o.quotation_id = p_quote;
  if found then return json_build_object('id', v_o.id, 'number', v_o.number, 'created', false); end if;
  if v_q ->> 'status' is distinct from 'accepted' then raise exception 'quotation is not accepted'; end if;
  if v_l.id is null then raise exception 'a quotation needs a client'; end if;

  v_num := 'SO-' || to_char(nextval('public.sys_sale_no_seq'), 'FM0000');
  insert into public.sys_sales_orders (company, number, quotation_id, quote_number, lead_id, client_name, client_phone, items, total, notes, created_by)
  values ('aix', v_num, p_quote, v_q ->> 'quote_number', v_l.id, coalesce(v_l.name, v_q ->> 'client_name'), v_l.phone,
          coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'room', i.room, 'qty', i.qty, 'unit_price', i.unit_price,
                      'discount_pct', i.discount_pct) order by i.sort_order) from public.quotation_items i where i.quotation_id::text = p_quote), '[]'::jsonb),
          coalesce((v_q ->> 'total')::numeric, 0), nullif(btrim(coalesce(p_notes, '')), ''), v_me)
  returning id into v_id;
  if v_l.status is distinct from 'won' then
    update public.leads l set status = 'won' where l.id::text = v_l.id;
  end if;
  perform public.sys_log('sale.create', 'aix', v_id::text, jsonb_build_object(
    'summary', 'بيعة ' || v_num || ' لـ «' || coalesce(v_l.name, '') || '» من العرض ' || coalesce(v_q ->> 'quote_number', '') || ' — '
               || trim_scale(coalesce((v_q ->> 'total')::numeric, 0))::text || ' ج',
    'quotation', p_quote, 'lead', v_l.id, 'lead_status_before', v_l.status));
  perform public.sys_notify('aix', public.sys_recipients('aix', 'sales', 'approve'), v_me, 'sale.create', 'بيعة جديدة — AIX',
    public.sys_name_of(v_me) || ' سجّل بيعة ' || v_num || ' لـ «' || coalesce(v_l.name, '') || '» — ' || trim_scale(coalesce((v_q ->> 'total')::numeric, 0))::text || ' ج',
    jsonb_build_object('route', 'sale/' || v_id::text));
  return json_build_object('id', v_id, 'number', v_num, 'created', true);
end;
$$;
revoke execute on function public.sys_sale_from_quote(text, text) from public, anon;
grant execute on function public.sys_sale_from_quote(text, text) to authenticated;

-- p_filter: null/'' = everything not cancelled | 'due' (لسه عليه تحصيل) | 'paid' | 'cancelled'
create or replace function public.sys_sales_list(p_q text default null, p_filter text default null)
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  v_q   text := nullif(btrim(coalesce(p_q, '')), '');
  v_f   text := coalesce(nullif(btrim(coalesce(p_filter, '')), ''), 'all');
  v_out json;
begin
  if public.sys_crm_level() = 0 then raise exception 'not allowed'; end if;
  with f as (
    select o.* from public.sys_sales_orders o
     where public.sys_sale_can_see(o.created_by, o.lead_id)
       and (v_q is null or o.number ilike '%' || v_q || '%' or coalesce(o.client_name, '') ilike '%' || v_q || '%'
            or coalesce(o.quote_number, '') ilike '%' || v_q || '%'
            or (length(regexp_replace(v_q, '\D', '', 'g')) >= 3
                and regexp_replace(coalesce(o.client_phone, ''), '\D', '', 'g') like '%' || regexp_replace(v_q, '\D', '', 'g') || '%'))
  ), live as (select * from f where f.status <> 'cancelled')
  select json_build_object(
    'totals', json_build_object('count', (select count(*) from live), 'total', (select coalesce(sum(total), 0) from live),
                                'paid', (select coalesce(sum(paid), 0) from live), 'due', (select coalesce(sum(total - paid), 0) from live)),
    'rows', coalesce((select json_agg(json_build_object('id', f.id, 'number', f.number, 'quote_number', f.quote_number,
               'client_name', f.client_name, 'total', f.total, 'paid', f.paid, 'due', f.total - f.paid, 'status', f.status,
               'created_at', f.created_at, 'created_by_name', public.sys_name_of(f.created_by)) order by f.created_at desc)
             from f where case v_f when 'cancelled' then f.status = 'cancelled'
                                   when 'due' then f.status = 'open' and f.total > f.paid
                                   when 'paid' then f.status = 'paid'
                                   else f.status <> 'cancelled' end), '[]'::json)
  ) into v_out;
  return v_out;
end;
$$;
revoke execute on function public.sys_sales_list(text, text) from public, anon;
grant execute on function public.sys_sales_list(text, text) to authenticated;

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
    'installations', v_inst,
    'can_pay', v_lv >= 2 and v_o.status = 'open',
    'can_fix', v_lv = 9 and v_o.status <> 'cancelled',
    'can_cancel', v_lv = 9 and v_o.status <> 'cancelled',
    'can_install', public.sys_lvl('aix', 'installs') >= 2);
end;
$$;
revoke execute on function public.sys_sale_get(uuid) from public, anon;
grant execute on function public.sys_sale_get(uuid) to authenticated;

-- «التحصيل»: one payment. Never more than what is left. A negative amount is a correction (admin only).
create or replace function public.sys_sale_pay(p_id uuid, p_amount numeric, p_method text default 'cash', p_date date default null, p_note text default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  v_o   public.sys_sales_orders;
  v_lv  int := public.sys_crm_level();
  v_me  text := public.sys_my_email();
  v_new numeric;
  v_st  text;
  v_m   text := coalesce(nullif(btrim(coalesce(p_method, '')), ''), 'cash');
begin
  if v_lv < 2 then raise exception 'not allowed'; end if;
  select * into v_o from public.sys_sales_orders o where o.id = p_id for update;
  if not found then raise exception 'sale not found'; end if;
  if not public.sys_sale_can_see(v_o.created_by, v_o.lead_id) then raise exception 'not allowed'; end if;
  if v_o.status = 'cancelled' then raise exception 'sale is cancelled'; end if;
  if p_amount is null or p_amount = 0 then raise exception 'amount required'; end if;
  if p_amount < 0 and v_lv < 9 then raise exception 'not allowed'; end if;
  if v_m not in ('cash','transfer','instapay','wallet','cheque','other') then raise exception 'bad method'; end if;
  v_new := v_o.paid + p_amount;
  if v_new > v_o.total then raise exception 'more than what is left: %', trim_scale(v_o.total - v_o.paid); end if;
  if v_new < 0 then raise exception 'paid is more than total'; end if;
  v_st := case when v_new >= v_o.total and v_o.total > 0 then 'paid' else 'open' end;
  insert into public.sys_sales_payments (order_id, amount, method, paid_on, note, by_email)
  values (p_id, p_amount, v_m, coalesce(p_date, (now() at time zone 'Africa/Cairo')::date), nullif(btrim(coalesce(p_note, '')), ''), v_me);
  update public.sys_sales_orders set paid = v_new, status = v_st, updated_at = now() where id = p_id;
  perform public.sys_log('sale.pay', 'aix', p_id::text, jsonb_build_object(
    'summary', case when p_amount > 0 then 'تحصيل ' else 'تصحيح تحصيل ' end || trim_scale(p_amount)::text || ' ج من «' || coalesce(v_o.client_name, '')
               || '» على ' || v_o.number || ' (الباقي ' || trim_scale(v_o.total - v_new)::text || ')', 'amount', p_amount, 'method', v_m));
  perform public.sys_notify('aix', public.sys_recipients('aix', 'sales', 'approve') || array[lower(coalesce(v_o.created_by, ''))], v_me, 'sale.pay',
    case when v_st = 'paid' then 'بيعة اتحصّلت بالكامل — AIX' else 'تحصيل — AIX' end,
    public.sys_name_of(v_me) || ' حصّل ' || trim_scale(p_amount)::text || ' ج من «' || coalesce(v_o.client_name, '') || '» (' || v_o.number
      || ') — الباقي ' || trim_scale(v_o.total - v_new)::text, jsonb_build_object('route', 'sale/' || p_id::text));
  return json_build_object('paid', v_new, 'due', v_o.total - v_new, 'status', v_st);
end;
$$;
revoke execute on function public.sys_sale_pay(uuid, numeric, text, date, text) from public, anon;
grant execute on function public.sys_sale_pay(uuid, numeric, text, date, text) to authenticated;

-- admin only. The payments stay recorded (nothing is deleted); the quotation and the client are not touched.
create or replace function public.sys_sale_cancel(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sys_sales_orders;
begin
  if not public.sys_is_admin() then raise exception 'not allowed'; end if;
  select * into v_o from public.sys_sales_orders o where o.id = p_id for update;
  if not found then raise exception 'sale not found'; end if;
  if v_o.status = 'cancelled' then raise exception 'sale is cancelled'; end if;
  if length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'reason required'; end if;
  update public.sys_sales_orders set status = 'cancelled', cancel_reason = btrim(p_reason), updated_at = now() where id = p_id;
  perform public.sys_log('sale.cancel', 'aix', p_id::text, jsonb_build_object(
    'summary', 'إلغاء بيعة ' || v_o.number || ' («' || coalesce(v_o.client_name, '') || '») — ' || btrim(p_reason), 'paid', v_o.paid));
end;
$$;
revoke execute on function public.sys_sale_cancel(uuid, text) from public, anon;
grant execute on function public.sys_sale_cancel(uuid, text) to authenticated;

-- =====================================================================================
-- 6) the two shared functions that must know the new actions
-- =====================================================================================
-- same as 115, except: a purchase receive sends ONE notification (from sys_purchase_receive), not one per item
create or replace function public.sys_trg_move()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_item   record;
  v_wh     text;
  v_rec    text[];
  v_total  numeric;
  v_delta  numeric;
  v_label  text := public.sys_company_label(new.company);
begin
  if new.ref = 'legacy-import' or new.ref like 'purchase:%' then return new; end if;
  if new.kind not in ('in','out','adjust') then return new; end if;
  select i.name, i.unit, i.min_qty into v_item from public.sys_items i where i.id = new.item_id;
  select w.name into v_wh from public.sys_warehouses w where w.id = new.warehouse_id;
  v_rec := public.sys_recipients(new.company, 'inventory', 'view');

  if new.kind in ('in','out') then
    perform public.sys_notify(new.company, v_rec, new.by_email, 'stock.' || new.kind,
      case new.kind when 'in' then 'وارد مخزن — ' else 'صادر مخزن — ' end || v_label,
      public.sys_name_of(new.by_email) || (case new.kind when 'in' then ' سجّل وارد ' else ' سجّل صادر ' end)
        || trim_scale(new.qty)::text || ' ' || coalesce(v_item.unit, '')
        || ' من «' || coalesce(v_item.name, '') || '» — ' || coalesce(v_wh, '')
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

-- «مين عمل إيه»: same as 117 + purchases, sales, installations, products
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
                  when a.action like 'crm.%' or a.action like 'sale.%' then 'sales'
                  when a.action like 'purchase.%' or a.action like 'supplier.%' then 'purchasing'
                  when a.action like 'inst.%' then 'installs'
                  else 'inventory' end as module
        from public.sys_audit a
       where a.action <> 'crm.quote.lines_replaced'
    ), vis as (
      select b.* from base b
       where v_admin
          or (b.module = 'inventory' and b.company is not null and public.sys_can(b.company, 'inventory', 'view'))
          or (b.module = 'tasks' and b.company is not null and public.sys_can(b.company, 'tasks', 'approve'))
          or (b.module = 'purchasing' and b.company is not null and public.sys_can(b.company, 'purchasing', 'view'))
          or (b.module = 'installs' and public.sys_can('aix', 'installs', 'view'))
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
             else coalesce(v.details ->> 'summary', v.action)
           end
      from vis v
      left join public.sys_items it on it.id::text = v.target and v.action like 'stock.%'
     order by v.at desc, v.id desc;
end;
$$;
revoke execute on function public.sys_activity_list(int) from public, anon;
grant execute on function public.sys_activity_list(int) to authenticated;

-- =====================================================================================
-- 7) storage: extra policies (names sys_*) so system users can upload — the old policies are not touched.
--    If this block is refused (rights on storage.objects), the rest of the file still runs and a NOTICE says so.
-- =====================================================================================
do $$
begin
  if to_regclass('storage.objects') is null then
    raise notice 'sys 118: storage.objects not found — photo policies skipped';
    return;
  end if;
  begin
    drop policy if exists sys_install_photos_read on storage.objects;
    drop policy if exists sys_install_photos_add on storage.objects;
    drop policy if exists sys_install_photos_remove on storage.objects;
    drop policy if exists sys_product_images_read on storage.objects;
    drop policy if exists sys_product_images_add on storage.objects;
    drop policy if exists sys_product_images_change on storage.objects;
    create policy sys_install_photos_read on storage.objects for select to authenticated
      using (bucket_id = 'install-photos' and public.sys_can('aix', 'installs', 'view'));
    create policy sys_install_photos_add on storage.objects for insert to authenticated
      with check (bucket_id = 'install-photos' and public.sys_can('aix', 'installs', 'edit'));
    create policy sys_install_photos_remove on storage.objects for delete to authenticated
      using (bucket_id = 'install-photos' and public.sys_can('aix', 'installs', 'edit'));
    create policy sys_product_images_read on storage.objects for select to authenticated
      using (bucket_id = 'product-images' and public.sys_is_admin());
    create policy sys_product_images_add on storage.objects for insert to authenticated
      with check (bucket_id = 'product-images' and public.sys_is_admin());
    create policy sys_product_images_change on storage.objects for update to authenticated
      using (bucket_id = 'product-images' and public.sys_is_admin())
      with check (bucket_id = 'product-images' and public.sys_is_admin());
  exception when others then
    raise notice 'sys 118: storage policies were not created (%) — photo upload will follow the old policies only', sqlerrm;
  end;
end $$;

commit;
