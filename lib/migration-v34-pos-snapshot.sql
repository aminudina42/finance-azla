-- Read balances, cycle boundaries and history at the same PostgreSQL snapshot.
-- A scalar JSON result keeps the active cycle complete even beyond the REST row limit.
create or replace function public.read_pos_snapshot()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'pos', coalesce((select jsonb_agg(p order by p.order_index, p.id)
      from public.pos p where p.keluarga_id=f.id), '[]'::jsonb),
    'cycles', coalesce((select jsonb_agg(c order by c.start_date desc,c.created_at desc)
      from public.cycles c where c.keluarga_id=f.id), '[]'::jsonb),
    'transactions', coalesce((select jsonb_agg(t order by t.created_at desc,t.id)
      from public.transactions t where t.keluarga_id=f.id), '[]'::jsonb)
  ) from (select public.get_my_keluarga_id() as id) f;
$$;
revoke all on function public.read_pos_snapshot() from public,anon;
grant execute on function public.read_pos_snapshot() to authenticated;
