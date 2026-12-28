-- v37: first payday must be strictly later than the first work day.
begin;
create function public.art_first_pay_month(started date, payday integer)
returns date language sql immutable strict set search_path='' as $$
  select case when started < least(first_day + payday - 1, next_month - 1)
    then first_day else next_month end
  from (select date_trunc('month',started::timestamp)::date first_day,
    (date_trunc('month',started::timestamp)+interval '1 month')::date next_month) m;
$$;
revoke all on function public.art_first_pay_month(date,integer) from public,anon,authenticated;

-- Reuse the unpaid first charge. Never move paid history or merge two periods.
with first_bills as (
  select c.id, public.art_first_pay_month(p.start_date,p.pay_day) as first_month,p.pay_day
  from public.art_profiles p join public.art_charges c on c.profile_id=p.id
  where c.kind='salary' and c.payment_id is null and c.due_date=p.start_date
    and c.period=to_char(p.start_date,'YYYY-MM') and p.end_date is null
    and not exists(select 1 from public.art_charges x
      where x.profile_id=p.id and x.kind='salary' and x.id<>c.id)
)
update public.art_charges c set period=to_char(b.first_month,'YYYY-MM'),
  due_date=least(b.first_month+b.pay_day-1,(b.first_month+interval '1 month - 1 day')::date)
from first_bills b where c.id=b.id and c.payment_id is null;

create or replace function public.art_action(p_family uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.members%rowtype;
  worker public.art_profiles%rowtype;
  payment public.art_payments%rowtype;
  tz constant text := 'Asia/Jakarta';
  today date := (now() at time zone tz)::date;
  monday date := date_trunc('week',today::timestamp)::date + 7;
  month_start date := date_trunc('month',today::timestamp)::date;
  bill_month date;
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
  schedule public.art_terms%rowtype;
  previous public.art_terms%rowtype;
  attendance_status text := coalesce(p_data->>'status','present');
  reduction bigint := 0;
  salary_count integer;
  salary_amount bigint;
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
                 public.art_first_pay_month(p.start_date,p.pay_day)::timestamp),
        least(today,p.end_date)::timestamp,interval '1 month') m
      where p.keluarga_id=p_family
      on conflict do nothing;
  end if;

  -- Fill missing scheduled days once, including when only the home page opens.
  if p_action in ('load','reminders','profile') then
    with generated as (
      insert into public.art_attendance(profile_id,date,note,created_by,automatic)
      select p.id,d.day::date,'',actor.id,true
      from public.art_profiles p
      cross join lateral generate_series((p.auto_through+1)::timestamp,
        least(p.end_date,today)::timestamp,interval '1 day') d(day)
      join lateral (select * from public.art_terms h where h.profile_id=p.id
        and h.date<=d.day::date order by h.date desc limit 1) t on true
      where p.keluarga_id=p_family and t.auto_attend and extract(isodow from d.day)::int=any(t.work_days)
      on conflict(profile_id,date) do nothing returning id,profile_id,date
    )
    insert into public.art_charges(profile_id,attendance_id,kind,period,due_date,amount)
    select g.profile_id,g.id,'meal',to_char(g.date,'YYYY-MM'),
      (date_trunc('month',g.date::timestamp)+interval '1 month - 1 day')::date,t.meal
    from generated g join lateral (select * from public.art_terms h where h.profile_id=g.profile_id
      and h.date<=g.date order by h.date desc limit 1) t on true
    where t.meal_enabled and t.meal>0;
    update public.art_profiles set auto_through=least(end_date,today)
      where keluarga_id=p_family and auto_through<least(end_date,today);
  end if;

  if p_action in ('load','reminders') then
    select jsonb_build_object(
      'profiles',coalesce(jsonb_agg(to_jsonb(p)||(to_jsonb(t)-'date'-'profile_id')||jsonb_build_object(
         'target',t.target,'meal',t.meal,'next_target',n.target,
         'terms',(select jsonb_agg(to_jsonb(h) order by h.date)
                  from public.art_terms h where h.profile_id=p.id)) order by p.name,p.id),'[]'::jsonb),
      'charges',coalesce((select jsonb_agg(c order by c.due_date,c.id)
         from public.art_charges c join public.art_profiles w on w.id=c.profile_id
         where w.keluarga_id=p_family and c.period<=to_char(today,'YYYY-MM') and (p_action='load' or c.payment_id is null)),'[]'::jsonb)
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
    schedule.work_type := coalesce(p_data->>'work_type','flexible');
    schedule.work_days := array(select distinct value::integer from jsonb_array_elements_text(p_data->'work_days') order by 1);
    schedule.auto_attend := coalesce((p_data->>'auto_attend')::boolean,false);
    schedule.meal_enabled := coalesce((p_data->>'meal_enabled')::boolean,true);
    schedule.start_time := nullif(p_data->>'start_time','')::time;
    schedule.end_time := nullif(p_data->>'end_time','')::time;
    if schedule.work_type<>'flexible' then
      requested_target := cardinality(schedule.work_days);
      if requested_target=0 then raise exception 'Pilih minimal satu hari kerja'; end if;
    end if;
    if not schedule.meal_enabled then meal_amount := 0; end if;
    if p_data->>'id' is null then
      insert into public.art_profiles(keluarga_id,name,start_date,salary,pay_day,immediate)
        values(p_family,btrim(p_data->>'name'),(p_data->>'start_date')::date,
          (p_data->>'salary')::bigint,(p_data->>'pay_day')::integer,
          coalesce((p_data->>'immediate')::boolean,false)) returning * into worker;
      if worker.start_date not between date '1900-01-01' and today then
        raise exception 'Tanggal mulai tidak valid';
      end if;
      insert into public.art_terms(profile_id,date,target,meal) values(worker.id,worker.start_date,requested_target,meal_amount);
      if worker.start_date<today then
        insert into public.art_terms(profile_id,date,target,meal) values(worker.id,today,requested_target,meal_amount);
      end if;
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
      select * into strict previous from public.art_terms where profile_id=worker.id
        and date<=today order by date desc limit 1;
      if previous.work_type<>'flexible' and not (p_data ? 'work_type') then
        raise exception 'Muat ulang aplikasi untuk mengubah jadwal';
      end if;
      old_target := case when previous.work_type='flexible' and schedule.work_type='flexible'
        then previous.target else requested_target end;
      delete from public.art_terms where profile_id=worker.id and date in (today,monday);
      insert into public.art_terms(profile_id,date,target,meal) values(worker.id,today,old_target,meal_amount);
      if requested_target is distinct from old_target then
        insert into public.art_terms(profile_id,date,target,meal,meal_enabled)
          values(worker.id,monday,requested_target,meal_amount,schedule.meal_enabled);
      end if;
      bill_month := greatest(month_start,public.art_first_pay_month(worker.start_date,worker.pay_day));
      update public.art_charges c set amount=worker.salary,
        period=to_char(bill_month,'YYYY-MM'),
        due_date=least(bill_month+worker.pay_day-1,(bill_month+interval '1 month - 1 day')::date)
        where c.profile_id=worker.id and c.kind='salary' and c.payment_id is null
          and c.period>=to_char(today,'YYYY-MM')
          and not exists(select 1 from public.art_charges other where other.profile_id=c.profile_id
            and other.kind='salary' and other.period=to_char(bill_month,'YYYY-MM') and other.id<>c.id);
    end if;
    update public.art_terms set work_type=schedule.work_type,work_days=schedule.work_days,
      start_time=schedule.start_time,end_time=schedule.end_time,auto_attend=schedule.auto_attend,
      meal_enabled=schedule.meal_enabled
      where profile_id=worker.id and (date=today or p_data->>'id' is null);
    update public.art_profiles set auto_through=case when schedule.auto_attend
      then coalesce(auto_through,today-1) else null end where id=worker.id;
    return jsonb_build_object('id',worker.id);
  elsif p_action='attend' then
    day_worked := (p_data->>'date')::date;
    select * into strict worker from public.art_profiles where keluarga_id=p_family
      and id=(p_data->>'profile_id')::uuid;
    if day_worked is null or day_worked not between worker.start_date and least(worker.end_date,today) then
      raise exception 'Tanggal di luar masa kerja';
    end if;
    if p_data->>'id' is not null then
      delete from public.art_attendance a where a.id=(p_data->>'id')::uuid and a.profile_id=worker.id
        and a.date=day_worked and not exists(select 1 from public.art_charges c
          where c.attendance_id=a.id and c.payment_id is not null);
      if not found then raise exception 'Absen berubah atau sudah dibayar. Periksa Riwayat.'; end if;
    end if;
    select * into strict schedule from public.art_terms where profile_id=worker.id
      and date<=day_worked order by date desc limit 1;
    insert into public.art_attendance(profile_id,date,note,created_by,status)
      values(worker.id,day_worked,coalesce(p_data->>'note',''),actor.id,attendance_status)
      on conflict(profile_id,date) do nothing returning id into attendance_key;
    if not found then raise exception 'Kehadiran pada tanggal ini sudah tercatat'; end if;
    meal_amount := (p_data->>'meal')::bigint;
    if attendance_status not in ('present','overtime') then return '{}'::jsonb; end if;
    if not schedule.meal_enabled then meal_amount:=0; end if;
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
    update public.art_charges set payment_id=null,deduction=0 where payment_id=payment.id;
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
  if p_action='pay' then
    reduction := coalesce((p_data->>'deduction')::bigint,0);
    select count(*),max(amount) into salary_count,salary_amount from public.art_charges
      where id=any(selected_ids) and kind='salary' and profile_id=worker.id;
    if reduction<0 or (reduction>0 and (salary_count<>1 or reduction>=salary_amount)) then
      raise exception 'Pilih satu gaji dan masukkan potongan lebih kecil dari gaji';
    end if;
    total_amount := total_amount-reduction;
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
  insert into public.art_payments(profile_id,transaction_id,amount,charge_ids,paid_date,paid_by,deduction)
    values(worker.id,expense_id,total_amount,selected_ids,paid,actor.id,reduction) returning * into payment;
  update public.art_charges set payment_id=payment.id,deduction=case when kind='salary' then reduction else 0 end where id=any(selected_ids) and profile_id=worker.id;
  return jsonb_build_object('id',payment.id);
end;
$$;
revoke all on function public.art_action(uuid,text,jsonb) from public,anon;
grant execute on function public.art_action(uuid,text,jsonb) to authenticated;
commit;
