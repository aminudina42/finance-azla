-- Apply after v33. All writes, including salary catch-up, go through art_action.
-- Revoke RPC access to suspend writes during recovery. Retain payment history
-- and reconcile its transaction links before rolling back any ledger changes.
begin;

create table public.art_profiles (
  id uuid primary key default gen_random_uuid(),
  keluarga_id uuid not null references public.keluarga on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 100),
  start_date date not null,
  end_date date check (end_date >= start_date),
  salary bigint not null check (salary between 1 and 999999999999),
  pay_day integer not null check (pay_day between 1 and 31),
  immediate boolean not null,
  unique (keluarga_id,id)
);

create table public.art_terms (
  profile_id uuid not null references public.art_profiles on delete cascade,
  date date not null,
  target integer not null check (target between 1 and 7),
  meal bigint not null check (meal between 0 and 999999999999),
  primary key (profile_id,date)
);

create table public.art_attendance (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.art_profiles on delete cascade,
  date date not null,
  note text not null check (length(note)<=1000),
  created_by uuid not null,
  unique (profile_id,date),
  unique (profile_id,id)
);

create table public.art_payments (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.art_profiles on delete cascade,
  transaction_id uuid unique references public.transactions(id),
  amount bigint not null check (amount>0),
  charge_ids uuid[] not null,
  paid_date date not null,
  paid_by uuid not null,
  cancelled boolean not null default false,
  cancelled_by uuid,
  cancelled_at timestamptz,
  check (cancelled = (transaction_id is null)),
  unique (profile_id,id)
);

create table public.art_charges (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.art_profiles on delete cascade,
  attendance_id uuid,
  kind text not null check (kind in ('salary','meal','extra')),
  period text not null,
  due_date date not null,
  amount bigint not null check (amount>0),
  payment_id uuid,
  check ((kind='salary') = (attendance_id is null)),
  foreign key (profile_id,attendance_id) references public.art_attendance(profile_id,id) on delete cascade,
  foreign key (profile_id,payment_id) references public.art_payments(profile_id,id),
  unique (attendance_id,kind)
);
create unique index art_monthly_salary on public.art_charges(profile_id,period) where kind='salary';
create index art_due on public.art_charges(profile_id,due_date) where payment_id is null;
create index art_paid on public.art_charges(payment_id) where payment_id is not null;

create table public.art_requests (
  keluarga_id uuid not null references public.keluarga on delete cascade,
  request_key text not null check (length(request_key) between 1 and 128),
  payload jsonb not null,
  primary key (keluarga_id,request_key)
);

-- Deny direct REST access. The RPC verifies membership before any read or write.
alter table public.art_profiles enable row level security;
alter table public.art_terms enable row level security;
alter table public.art_attendance enable row level security;
alter table public.art_payments enable row level security;
alter table public.art_charges enable row level security;
alter table public.art_requests enable row level security;
revoke all on public.art_profiles, public.art_terms, public.art_attendance,
  public.art_payments, public.art_charges, public.art_requests from public, anon, authenticated;

-- The payment FK blocks direct deletion. Also prevent edits to its financial fields.
create function public.guard_art_expense() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.art_payments where transaction_id=old.id) then
    raise exception 'Batalkan pembayaran melalui Manajemen ART terlebih dahulu';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.guard_art_expense() from public, anon, authenticated;
create trigger guard_art_expense before update of amount,pos_id,type,keluarga_id,created_at,saku_id,saku_withdraw_amount
  on public.transactions for each row execute function public.guard_art_expense();
create trigger guard_art_delete before delete on public.transactions
  for each row when (pg_trigger_depth() = 0) execute function public.guard_art_expense();

create function public.art_action(p_family uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.members%rowtype;
  worker public.art_profiles%rowtype;
  payment public.art_payments%rowtype;
  tz constant text := 'Asia/Jakarta';
  today date := (now() at time zone tz)::date;
  monday date := date_trunc('week',today::timestamp)::date + 7;
  month_start date := date_trunc('month',today::timestamp)::date;
  month_end date := (month_start + interval '1 month - 1 day')::date;
  day_worked date;
  paid date;
  old_target integer;
  requested_target integer;
  meal_amount bigint;
  extra_amount bigint;
  attendance_key uuid;
  charge_key uuid;
  selected_ids uuid[] := '{}';
  total_amount bigint := 0;
  selected_count integer;
  expense_id uuid;
  marker text;
  detail text;
  fingerprint jsonb;
  response jsonb;
begin
  select * into actor from public.members where id=auth.uid() and keluarga_id=p_family
    and status_keluarga in ('suami','istri') for share;
  if not found then raise exception 'Akses keluarga tidak valid' using errcode='42501'; end if;
  -- Serialize catch-up, changes and payments for this household, even across devices.
  perform pg_advisory_xact_lock(hashtextextended('art:'||p_family::text,0));

  if p_action in ('pay','attend') then
    fingerprint := jsonb_build_array(actor.id,p_action,p_data);
    insert into public.art_requests values (p_family,p_data->>'key',fingerprint)
      on conflict do nothing;
    if not found then
      if exists(select 1 from public.art_requests where keluarga_id=p_family
                and request_key=p_data->>'key' and payload=fingerprint) then
        return '{}'::jsonb;
      end if;
      raise exception 'Kunci permintaan sudah dipakai';
    end if;
  end if;

  -- Generate missing months before editing terms, preserving past salaries.
  if p_action in ('load','reminders','profile') then
    insert into public.art_charges(profile_id,kind,period,due_date,amount)
      select p.id,'salary',to_char(m,'YYYY-MM'),
        greatest(p.start_date,least(m::date+p.pay_day-1,(m+interval '1 month - 1 day')::date)),p.salary
      from public.art_profiles p
      cross join lateral generate_series(
        coalesce((select max(to_date(c.period,'YYYY-MM'))+interval '1 month'
                  from public.art_charges c where c.profile_id=p.id and c.kind='salary'),
                 date_trunc('month',p.start_date::timestamp)),
        least(today,p.end_date)::timestamp,interval '1 month') m
      where p.keluarga_id=p_family
      on conflict do nothing;
  end if;

  if p_action in ('load','reminders') then
    select jsonb_build_object(
      'profiles',coalesce(jsonb_agg(to_jsonb(p)||jsonb_build_object(
         'target',t.target,'meal',t.meal,'next_target',n.target,
         'terms',(select jsonb_agg(to_jsonb(h) order by h.date)
                  from public.art_terms h where h.profile_id=p.id)) order by p.name,p.id),'[]'::jsonb),
      'charges',coalesce((select jsonb_agg(c order by c.due_date,c.id)
         from public.art_charges c join public.art_profiles w on w.id=c.profile_id
         where w.keluarga_id=p_family and (p_action='load' or c.payment_id is null)),'[]'::jsonb)
    ) into response from public.art_profiles p
    join lateral (select * from public.art_terms h where h.profile_id=p.id
      and h.date<=today order by h.date desc limit 1) t on true
    left join public.art_terms n on n.profile_id=p.id and n.date=monday
    where p.keluarga_id=p_family;
    if p_action='reminders' then return response; end if;
    return response||jsonb_build_object(
      'attendance',coalesce((select jsonb_agg(a order by a.date desc)
        from public.art_attendance a join public.art_profiles p on p.id=a.profile_id
        where p.keluarga_id=p_family),'[]'::jsonb),
      'payments',coalesce((select jsonb_agg(b order by b.paid_date desc)
        from public.art_payments b join public.art_profiles p on p.id=b.profile_id
        where p.keluarga_id=p_family),'[]'::jsonb));
  elsif p_action='profile' then
    requested_target := (p_data->>'target')::integer;
    meal_amount := (p_data->>'meal')::bigint;
    if p_data->>'id' is null then
      insert into public.art_profiles(keluarga_id,name,start_date,salary,pay_day,immediate)
        values(p_family,btrim(p_data->>'name'),(p_data->>'start_date')::date,
          (p_data->>'salary')::bigint,(p_data->>'pay_day')::integer,
          coalesce((p_data->>'immediate')::boolean,false)) returning * into worker;
      if worker.start_date not between date '1900-01-01' and today then
        raise exception 'Tanggal mulai tidak valid';
      end if;
      insert into public.art_terms values(worker.id,worker.start_date,requested_target,meal_amount);
    else
      select * into strict worker from public.art_profiles
        where keluarga_id=p_family and id=(p_data->>'id')::uuid;
      if worker.start_date<>(p_data->>'start_date')::date or worker.end_date is not null then
        raise exception 'Tanggal mulai dan profil nonaktif tidak dapat diubah';
      end if;
      update public.art_profiles set name=btrim(p_data->>'name'),salary=(p_data->>'salary')::bigint,
        pay_day=(p_data->>'pay_day')::integer, immediate=(p_data->>'immediate')::boolean,
        end_date=(p_data->>'end_date')::date where id=worker.id returning * into worker;
      if worker.end_date is not null and worker.end_date<>today then
        raise exception 'Penonaktifan berlaku hari ini';
      end if;
      select target into strict old_target from public.art_terms where profile_id=worker.id
        and date<=today order by date desc limit 1;
      insert into public.art_terms values(worker.id,today,old_target,meal_amount)
        on conflict(profile_id,date) do update set meal=excluded.meal;
      delete from public.art_terms where profile_id=worker.id and date=monday;
      if requested_target is distinct from old_target then
        insert into public.art_terms values(worker.id,monday,requested_target,meal_amount);
      end if;
      update public.art_charges set amount=worker.salary,
        due_date=greatest(worker.start_date,least(month_start+worker.pay_day-1,month_end))
        where profile_id=worker.id and kind='salary' and payment_id is null
          and period=to_char(today,'YYYY-MM');
    end if;
    return jsonb_build_object('id',worker.id);
  elsif p_action='attend' then
    day_worked := (p_data->>'date')::date;
    select * into strict worker from public.art_profiles where keluarga_id=p_family
      and id=(p_data->>'profile_id')::uuid;
    if day_worked is null or day_worked not between worker.start_date and least(worker.end_date,today) then
      raise exception 'Tanggal di luar masa kerja';
    end if;
    insert into public.art_attendance(profile_id,date,note,created_by)
      values(worker.id,day_worked,coalesce(p_data->>'note',''),actor.id)
      on conflict(profile_id,date) do nothing returning id into attendance_key;
    if not found then raise exception 'Kehadiran pada tanggal ini sudah tercatat'; end if;
    meal_amount := (p_data->>'meal')::bigint;
    extra_amount := coalesce((p_data->>'extra')::bigint,0);
    if meal_amount is null or meal_amount not between 0 and 999999999999
       or extra_amount not between 0 and 999999999999 then raise exception 'Nominal tidak valid'; end if;
    for detail in select unnest(array['meal','extra']) loop
      if (case when detail='meal' then meal_amount else extra_amount end)>0 then
        insert into public.art_charges(profile_id,attendance_id,kind,period,due_date,amount)
          values(worker.id,attendance_key,detail,to_char(day_worked,'YYYY-MM'),
            (date_trunc('month',day_worked::timestamp)+interval '1 month - 1 day')::date,
            case when detail='meal' then meal_amount else extra_amount end) returning id into charge_key;
        if (p_data->>('pay_'||detail))::boolean then
          selected_ids := array_append(selected_ids,charge_key);
        end if;
      end if;
    end loop;
    if cardinality(selected_ids)=0 then return '{}'::jsonb; end if;
  elsif p_action='pay' then
    selected_ids := array(select value::uuid from jsonb_array_elements_text(p_data->'ids'));
  elsif p_action='cancel' then
    select b.* into strict payment from public.art_payments b
      join public.art_profiles p on p.id=b.profile_id
      where p.keluarga_id=p_family and b.id=(p_data->>'id')::uuid;
    if payment.cancelled then return '{}'::jsonb; end if;
    update public.art_charges set payment_id=null where payment_id=payment.id;
    update public.art_payments set cancelled=true,cancelled_by=actor.id,
      cancelled_at=now(),transaction_id=null where id=payment.id;
    perform public.mutate_pos(jsonb_build_object('action','delete','transaction_id',payment.transaction_id),tz);
    return '{}'::jsonb;
  elsif p_action='remove' then
    delete from public.art_attendance a using public.art_profiles p
      where p.id=a.profile_id and p.keluarga_id=p_family and a.id=(p_data->>'id')::uuid
        and not exists(select 1 from public.art_charges c where c.attendance_id=a.id and c.payment_id is not null);
    if not found then raise exception 'Absen tidak ditemukan atau masih memiliki pembayaran'; end if;
    return '{}'::jsonb;
  else
    raise exception 'Aksi ART tidak valid';
  end if;

  -- Both immediate and batch payments settle whole components from a single profile.
  paid := (p_data->>'paid_date')::date;
  if paid is null or paid>today or cardinality(selected_ids)=0 then
    raise exception 'Pilih tagihan dan tanggal pembayaran yang valid';
  end if;
  select p.* into strict worker from public.art_profiles p
    join public.art_charges c on c.profile_id=p.id
    where p.keluarga_id=p_family and c.id=selected_ids[1];
  select count(*),sum(c.amount),string_agg(distinct case c.kind when 'meal' then 'Uang makan'
    when 'salary' then 'Gaji' else 'Upah tambahan' end,', ')
    into selected_count,total_amount,detail
    from public.art_charges c left join public.art_attendance a on a.id=c.attendance_id
    where c.profile_id=worker.id and c.id=any(selected_ids) and c.payment_id is null
      and paid>=coalesce(a.date,greatest(worker.start_date,to_date(c.period,'YYYY-MM')));
  if selected_count<>cardinality(selected_ids) or
    (p_action='pay' and total_amount is distinct from (p_data->>'total')::bigint) then
    raise exception 'Periksa tanggal, status dan nominal tagihan terbaru';
  end if;
  -- v33 returns void. Correlate by a fresh server marker inside this transaction
  -- so no temporary description is committed and no balance logic is duplicated.
  marker := 'ART-'||gen_random_uuid()::text;
  perform public.mutate_pos(jsonb_build_object('action','add','type','expense',
    'pos_id',p_data->>'pos_id','amount',total_amount,'description',marker,
    'user_name',actor.display_name,'user_role',actor.status_keluarga,
    'created_at',case when paid=today then now() else (paid+time '12:00') at time zone tz end),tz);
  update public.transactions set description=detail||' ART - '||worker.name
    where keluarga_id=p_family and description=marker returning id into strict expense_id;
  insert into public.art_payments(profile_id,transaction_id,amount,charge_ids,paid_date,paid_by)
    values(worker.id,expense_id,total_amount,selected_ids,paid,actor.id) returning * into payment;
  update public.art_charges set payment_id=payment.id where id=any(selected_ids) and profile_id=worker.id;
  return jsonb_build_object('id',payment.id);
end;
$$;
revoke all on function public.art_action(uuid,text,jsonb) from public,anon;
grant execute on function public.art_action(uuid,text,jsonb) to authenticated;
commit;
