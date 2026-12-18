-- One transaction per store mutation. No trigger: fuel and travel RPCs already apply their own deltas.
create or replace function public.mutate_pos(p_request jsonb, p_timezone text)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  family uuid := public.get_my_keluarga_id();
  op text := p_request->>'action';
  pid uuid := (p_request->>'pos_id')::uuid;
  tid uuid := (p_request->>'transaction_id')::uuid;
  did uuid := (p_request->>'debt_id')::uuid;
  tx public.transactions%rowtype;
  payment public.debt_payments%rowtype;
  bucket public.pos%rowtype;
  cyc public.cycles%rowtype;
  has_older boolean;
  boundary timestamptz;
  covered bigint;
  delta bigint;
  installment integer;
begin
  if family is null or auth.uid() is null then raise exception 'Sesi tidak valid'; end if;
  select * into cyc from public.cycles where keluarga_id=family
    order by is_active desc nulls last, start_date desc, created_at desc limit 1;
  has_older := exists(select 1 from public.cycles where keluarga_id=family and id<>cyc.id);
  boundary := case when has_older and (cyc.created_at at time zone p_timezone)::date=cyc.start_date
    then cyc.created_at else cyc.start_date::timestamp at time zone p_timezone end;

  if op='sync' then
    if cyc.id is null or (not has_older and exists(
      select 1 from public.app_settings where keluarga_id=family and key='first_setup_mode' and value in ('now','wait')
    )) then return; end if;
    -- Lock before taking the transaction snapshot. Never sum a paginated client list.
    for bucket in select * from public.pos where keluarga_id=family and (pid is null or id=pid)
      and not coalesce(is_goal,false) and name<>'Tabungan' order by id for update
    loop
      select coalesce(sum(case when t.type='income' then t.amount
        else -greatest(0,t.amount-greatest(0,t.saku_withdraw_amount)) end),0)
      into delta from public.transactions t where t.keluarga_id=family and t.pos_id=bucket.id
        and case when t.cycle_id is not null then t.cycle_id=cyc.id
          when (t.created_at at time zone 'UTC')::time=time '00:00'
            then (t.created_at at time zone 'UTC')::date>=cyc.start_date
          else t.created_at>=boundary end;
      update public.pos set current_balance=monthly_target+delta where id=bucket.id and keluarga_id=family;
      if not found then raise exception 'Gagal sinkronisasi pos'; end if;
    end loop;
    return;
  end if;

  if op='add' then
    select * into strict bucket from public.pos where id=pid and keluarga_id=family for update;
    tx.amount := (p_request->>'amount')::bigint;
    tx.type := p_request->>'type';
    tx.saku_id := (p_request->>'saku_id')::uuid;
    covered := coalesce((p_request->>'saku_withdraw_amount')::bigint,0);
    if coalesce(tx.amount,0)<=0 or coalesce(tx.type,'') not in ('expense','income')
      or covered not between 0 and tx.amount or (covered>0)<>(tx.saku_id is not null)
      or (tx.type='income' and (covered>0 or did is not null)) or (did is not null and covered>0)
    then raise exception 'Nominal transaksi tidak valid'; end if;

    insert into public.transactions(keluarga_id,pos_id,pos_name,pos_icon,amount,type,user_id,user_name,
      user_role,description,created_at,saku_id,saku_withdraw_amount)
    values(family,pid,bucket.name,bucket.icon,tx.amount,tx.type,auth.uid(),p_request->>'user_name',
      p_request->>'user_role',p_request->>'description',coalesce((p_request->>'created_at')::timestamptz,now()),
      tx.saku_id,nullif(covered,0)) returning * into tx;

    if covered>0 then
      update public.children set balance=balance-covered
        where id=tx.saku_id and keluarga_id=family and balance>=covered;
      if not found then raise exception 'Saldo Saku tidak cukup'; end if;
      insert into public.child_transactions(keluarga_id,child_id,type,amount,description,icon,ref_transaction_id)
        values(family,tx.saku_id,'withdraw_for_pos',covered,'Pinjam untuk Pos '||bucket.name,'🏧',tx.id);
    end if;
    if did is not null then
      update public.debts set remaining_amount=greatest(0,remaining_amount-tx.amount),paid_months=coalesce(paid_months,0)+1
        where id=did and keluarga_id=family returning paid_months into strict installment;
      insert into public.debt_payments(keluarga_id,debt_id,pos_id,transaction_id,payment_number,amount,payment_date,notes,created_by)
        values(family,did,pid,tx.id,installment,tx.amount,tx.created_at,nullif(p_request->>'notes',''),auth.uid());
    end if;
  elsif op in ('delete','rollback_payment') then
    if op='rollback_payment' then
      select transaction_id into strict tid from public.debt_payments
        where id=(p_request->>'payment_id')::uuid and keluarga_id=family;
    end if;
    if tid is not null then
      select * into strict tx from public.transactions where id=tid and keluarga_id=family for update;
    elsif op='delete' then raise exception 'Transaksi tidak ditemukan';
    end if;

    -- A detached payment has no expense to refund a second time.
    delete from public.debt_payments where keluarga_id=family and
      (case when op='rollback_payment' then id=(p_request->>'payment_id')::uuid else transaction_id=tid end)
      returning * into payment;
    if found then
      update public.debts set remaining_amount=remaining_amount+payment.amount,paid_months=greatest(0,paid_months-1)
        where id=payment.debt_id and keluarga_id=family;
      if not found then raise exception 'Hutang tidak ditemukan'; end if;
    elsif op='rollback_payment' then raise exception 'Pembayaran tidak ditemukan';
    end if;
    if tid is null then return; end if;
    if tx.pos_id is not null then
      select * into strict bucket from public.pos where id=tx.pos_id and keluarga_id=family for update;
    end if;
    covered := case when tx.type='income' then 0 else least(tx.amount,greatest(0,tx.saku_withdraw_amount)) end;
    if tx.saku_id is not null and covered>0 then
      update public.children set balance=balance+covered where id=tx.saku_id and keluarga_id=family;
      if not found then raise exception 'Saku tidak ditemukan'; end if;
      delete from public.child_transactions where ref_transaction_id=tid and keluarga_id=family;
    end if;
    delete from public.vehicle_fuel_logs where finance_transaction_id=tid and keluarga_id=family;
    delete from public.transactions where id=tid and keluarga_id=family;
    if not found then raise exception 'Gagal menghapus transaksi'; end if;
  else raise exception 'Aksi tidak valid';
  end if;

  if bucket.id is not null and (bucket.is_goal or bucket.name='Tabungan' or cyc.id is null or
    case when tx.cycle_id is not null then tx.cycle_id=cyc.id
      when (tx.created_at at time zone 'UTC')::time=time '00:00'
        then (tx.created_at at time zone 'UTC')::date>=cyc.start_date
      else tx.created_at>=boundary end) then
    delta := case when tx.type='income' then tx.amount else covered-tx.amount end;
    if op<>'add' then delta := -delta; end if;
    update public.pos set current_balance=current_balance+delta where id=bucket.id and keluarga_id=family;
    if not found then raise exception 'Gagal memperbarui saldo pos'; end if;
  end if;
end;
$$;
revoke all on function public.mutate_pos(jsonb,text) from public,anon;
grant execute on function public.mutate_pos(jsonb,text) to authenticated;
