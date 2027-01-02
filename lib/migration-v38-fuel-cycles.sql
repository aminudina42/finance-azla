-- Requires v16 (family RLS), v24 and v29. Unknown historical fills never anchor a cycle.
begin;
alter table public.vehicle_fuel_logs
  add column if not exists is_full_tank boolean,
  add column if not exists missed_fill boolean not null default false;
alter table public.vehicle_fuel_logs alter column efficiency_km_l type numeric(14,2);
create index if not exists fuel_cycle_order on public.vehicle_fuel_logs
  (vehicle_id, odometer_km, log_date, created_at, id);

create or replace function public.get_vehicle_fuel_logs(p_vehicle_id uuid)
returns setof public.vehicle_fuel_logs language sql stable security invoker set search_path = '' as $$
  select * from public.vehicle_fuel_logs
  where vehicle_id=p_vehicle_id and keluarga_id=public.get_my_keluarga_id()
  order by odometer_km desc, log_date desc, created_at desc, id desc;
$$;

-- Distances remain per fill. Only the closing full tank stores the cycle's km/L.
create or replace function public.recalculate_vehicle_fuel_logs(p_vehicle_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  family uuid := public.get_my_keluarga_id();
  item record;
  prev_km int;
  anchor_km int;
  liters numeric := 0;
  distance int;
  efficiency numeric;
begin
  perform 1 from public.vehicles where id=p_vehicle_id and keluarga_id=family for update;
  if not found then raise exception 'Kendaraan tidak ditemukan'; end if;
  for item in select * from public.vehicle_fuel_logs
    where vehicle_id=p_vehicle_id and keluarga_id=family
    order by odometer_km, log_date, created_at, id
  loop
    distance := nullif(item.odometer_km - prev_km, 0);
    efficiency := null;
    if distance is null or item.missed_fill or item.fuel_liters <= 0 then
      anchor_km := null;
      liters := 0;
    end if;
    if anchor_km is not null then
      liters := liters + item.fuel_liters;
      if item.is_full_tank and item.odometer_km > anchor_km and liters > 0 then
        efficiency := round((item.odometer_km-anchor_km)/liters, 2);
      end if;
    end if;
    if item.is_full_tank then
      anchor_km := item.odometer_km;
      liters := 0;
    end if;
    if item.distance_km is distinct from distance or item.efficiency_km_l is distinct from efficiency then
      update public.vehicle_fuel_logs set distance_km=distance, efficiency_km_l=efficiency where id=item.id;
    end if;
    prev_km := item.odometer_km;
  end loop;
  update public.vehicles set last_odometer=greatest(coalesce(prev_km,0),
    (select max(odometer_km) from public.vehicle_services where vehicle_id=p_vehicle_id))
  where id=p_vehicle_id and keluarga_id=family;
end;
$$;

-- Covers direct writes from Wisata and deletes from POS. Derived fields do not retrigger.
create or replace function public.refresh_fuel_cycles()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op <> 'INSERT' and (tg_op='DELETE' or old.vehicle_id<>new.vehicle_id)
      and exists(select 1 from public.vehicles where id=old.vehicle_id) then
    perform public.recalculate_vehicle_fuel_logs(old.vehicle_id);
  end if;
  if tg_op <> 'DELETE' then
    if new.keluarga_id is distinct from public.get_my_keluarga_id() then
      raise exception 'Keluarga tidak sesuai';
    end if;
    perform public.recalculate_vehicle_fuel_logs(new.vehicle_id);
  end if;
  return null;
end;
$$;
drop trigger if exists fuel_cycles_changed on public.vehicle_fuel_logs;
create trigger fuel_cycles_changed after insert or delete or update of
  vehicle_id, log_date, odometer_km, fuel_liters, is_full_tank, missed_fill
on public.vehicle_fuel_logs for each row execute function public.refresh_fuel_cycles();

-- Clear obsolete ratios on rows that cannot close a cycle. Safe on rerun.
update public.vehicle_fuel_logs set efficiency_km_l=null
where is_full_tank is not true and efficiency_km_l is not null;

drop function if exists public.record_vehicle_fuel_tx(uuid,date,int,text,bigint,numeric,bigint,uuid,uuid,text,text,text);
create or replace function public.record_vehicle_fuel_tx(
  p_vehicle_id uuid, p_log_date date, p_odometer_km int, p_fuel_type text,
  p_cost_per_liter bigint, p_fuel_liters numeric, p_total_cost bigint, p_finance_pos_id uuid,
  p_user_id uuid, p_user_name text, p_user_role text, p_notes text default null,
  p_is_full_tank boolean default false, p_missed_fill boolean default false
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  family uuid := public.get_my_keluarga_id();
  actor public.members%rowtype;
  car public.vehicles%rowtype;
  bucket public.pos%rowtype;
  tx_id uuid;
  entry public.vehicle_fuel_logs%rowtype;
begin
  select * into actor from public.members where id=auth.uid() and keluarga_id=family;
  if not found then raise exception 'Sesi tidak valid'; end if;
  if p_odometer_km < 0 or round(p_fuel_liters,2)<=0 or p_total_cost<=0 then
    raise exception 'Kilometer, volume atau nominal tidak valid';
  end if;
  select * into car from public.vehicles where id=p_vehicle_id and keluarga_id=family and archived_at is null for update;
  if not found then raise exception 'Kendaraan tidak ditemukan'; end if;
  if (car.last_odometer>0 and p_odometer_km<=car.last_odometer)
    or exists(select 1 from public.vehicle_fuel_logs where vehicle_id=car.id and odometer_km>=p_odometer_km)
  then raise exception 'Kilometer harus lebih besar dari catatan terakhir'; end if;
  select * into bucket from public.pos where id=p_finance_pos_id and keluarga_id=family for update;
  if not found then raise exception 'Pos tidak ditemukan'; end if;

  insert into public.transactions(amount,type,pos_id,pos_name,pos_icon,user_id,user_name,user_role,description,keluarga_id,created_at)
  values(p_total_cost,'expense',bucket.id,bucket.name,bucket.icon,actor.id,coalesce(actor.display_name,'User'),coalesce(actor.status_keluarga,'suami'),
    concat('Isi BBM ',car.plate_number,' (',p_fuel_type,' ',p_fuel_liters,'L)', ' - ' || nullif(trim(p_notes),'')),
    family,p_log_date::timestamptz) returning id into tx_id;
  update public.pos set current_balance=current_balance-p_total_cost where id=bucket.id;
  insert into public.vehicle_fuel_logs(vehicle_id,finance_pos_id,finance_transaction_id,log_date,odometer_km,
    fuel_type,cost_per_liter,fuel_liters,total_cost,notes,keluarga_id,is_full_tank,missed_fill)
  values(car.id,bucket.id,tx_id,p_log_date,p_odometer_km,p_fuel_type,p_cost_per_liter,p_fuel_liters,
    p_total_cost,p_notes,family,p_is_full_tank,p_missed_fill) returning id into entry.id;
  select * into entry from public.vehicle_fuel_logs where id=entry.id;
  return jsonb_build_object('success',true,'fuel_log_id',entry.id,'transaction_id',tx_id,
    'distance_km',entry.distance_km,'efficiency_km_l',entry.efficiency_km_l,
    'new_odometer',p_odometer_km,'pos_balance_deducted',p_total_cost);
end;
$$;

drop function if exists public.update_vehicle_fuel_tx(uuid,date,int,text,bigint,numeric,bigint,uuid,text);
create or replace function public.update_vehicle_fuel_tx(
  p_fuel_log_id uuid, p_log_date date, p_odometer_km int, p_fuel_type text,
  p_cost_per_liter bigint, p_fuel_liters numeric, p_total_cost bigint, p_finance_pos_id uuid,
  p_notes text default null, p_is_full_tank boolean default null, p_missed_fill boolean default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  family uuid := public.get_my_keluarga_id();
  entry public.vehicle_fuel_logs%rowtype;
  bucket public.pos%rowtype;
  tx public.transactions%rowtype;
  actor public.members%rowtype;
  label text;
  candidate_ids uuid[];
begin
  select * into actor from public.members where id=auth.uid() and keluarga_id=family;
  if not found then raise exception 'Sesi tidak valid'; end if;
  select * into entry from public.vehicle_fuel_logs where id=p_fuel_log_id and keluarga_id=family for update;
  if not found then raise exception 'Catatan tidak ditemukan'; end if;
  perform 1 from public.vehicles where id=entry.vehicle_id and keluarga_id=family for update;
  if not found then raise exception 'Kendaraan tidak ditemukan'; end if;
  if p_odometer_km<0 or round(p_fuel_liters,2)<=0 or p_total_cost<=0 or exists(
    select 1 from public.vehicle_fuel_logs where vehicle_id=entry.vehicle_id and id<>entry.id and odometer_km=p_odometer_km
  ) then raise exception 'Kilometer sudah tercatat atau data BBM tidak valid'; end if;
  label := concat('Isi BBM ',p_fuel_type,' ',p_fuel_liters,'L @ ',p_odometer_km,' km', ' - ' || nullif(trim(p_notes),''));

  -- Use the linked transaction's actual POS and amount, including v16 rows missing finance_pos_id.
  if entry.finance_transaction_id is null and entry.finance_pos_id is not null then
    -- v29 recovery: never charge a second time or pick an arbitrary expense.
    select array_agg(t.id) into candidate_ids from public.transactions t
    where t.keluarga_id=family and t.pos_id=entry.finance_pos_id and t.type='expense'
      and t.amount=entry.total_cost and t.description ilike '%BBM%'
      and (t.created_at at time zone 'Asia/Jakarta')::date=entry.log_date
      and not exists(select 1 from public.vehicle_fuel_logs l where l.finance_transaction_id=t.id);
    if cardinality(candidate_ids) is distinct from 1 then
      raise exception 'Transaksi BBM lama tidak dapat dicocokkan secara unik. Periksa riwayat POS.';
    end if;
    entry.finance_transaction_id := candidate_ids[1];
  end if;
  if entry.finance_transaction_id is not null then
    select * into tx from public.transactions where id=entry.finance_transaction_id and keluarga_id=family and type='expense' for update;
    if not found then raise exception 'Transaksi BBM tidak ditemukan'; end if;
  end if;
  if tx.id is not null and p_finance_pos_id is null then
    raise exception 'Pilih pos pengeluaran';
  end if;
  perform 1 from public.pos where keluarga_id=family and id in (tx.pos_id,p_finance_pos_id) order by id for update;
  if p_finance_pos_id is not null then
    select * into bucket from public.pos where id=p_finance_pos_id and keluarga_id=family;
    if not found then raise exception 'Pos tidak ditemukan'; end if;
  end if;
  if tx.id is not null then
    update public.pos set current_balance=current_balance+tx.amount where id=tx.pos_id and keluarga_id=family;
    update public.transactions set pos_id=bucket.id,pos_name=coalesce(bucket.name,'Pos'),
      pos_icon=coalesce(bucket.icon,'⛽'),amount=p_total_cost,description=label where id=tx.id;
  elsif bucket.id is not null then
    insert into public.transactions(amount,type,pos_id,pos_name,pos_icon,user_id,user_name,user_role,description,keluarga_id,created_at)
    values(p_total_cost,'expense',bucket.id,bucket.name,bucket.icon,actor.id,coalesce(actor.display_name,'User'),coalesce(actor.status_keluarga,'suami'),
      label,family,p_log_date::timestamptz) returning id into tx.id;
  end if;
  if bucket.id is not null then
    update public.pos set current_balance=current_balance-p_total_cost where id=bucket.id;
  end if;
  update public.vehicle_fuel_logs set log_date=p_log_date,odometer_km=p_odometer_km,
    fuel_type=p_fuel_type,cost_per_liter=p_cost_per_liter,fuel_liters=p_fuel_liters,total_cost=p_total_cost,
    finance_pos_id=bucket.id,finance_transaction_id=tx.id,notes=p_notes,
    is_full_tank=case when p_missed_fill is null then entry.is_full_tank else p_is_full_tank end,
    missed_fill=coalesce(p_missed_fill,entry.missed_fill)
  where id=entry.id;
  return jsonb_build_object('success',true,'transaction_id',tx.id,'pos_id',bucket.id);
end;
$$;

-- v16 omitted finance_pos_id on the fuel log. Refund the actual linked expense.
create or replace function public.delete_vehicle_fuel_tx(p_fuel_log_id uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  family uuid := public.get_my_keluarga_id();
  entry public.vehicle_fuel_logs%rowtype;
  tx public.transactions%rowtype;
begin
  select * into entry from public.vehicle_fuel_logs where id=p_fuel_log_id and keluarga_id=family for update;
  if not found or auth.uid() is null then raise exception 'Catatan tidak ditemukan'; end if;
  if entry.finance_transaction_id is not null then
    select * into tx from public.transactions where id=entry.finance_transaction_id and keluarga_id=family and type='expense' for update;
    if not found then raise exception 'Transaksi BBM tidak ditemukan'; end if;
    update public.pos set current_balance=current_balance+tx.amount where id=tx.pos_id and keluarga_id=family;
  end if;
  delete from public.vehicle_fuel_logs where id=entry.id;
  if tx.id is not null then delete from public.transactions where id=tx.id; end if;
  return jsonb_build_object('success',true);
end;
$$;

revoke execute on function public.record_vehicle_fuel_tx, public.update_vehicle_fuel_tx,
  public.delete_vehicle_fuel_tx, public.recalculate_vehicle_fuel_logs, public.get_vehicle_fuel_logs from public,anon;
grant execute on function public.record_vehicle_fuel_tx, public.update_vehicle_fuel_tx,
  public.delete_vehicle_fuel_tx, public.recalculate_vehicle_fuel_logs, public.get_vehicle_fuel_logs to authenticated,service_role;
commit;
