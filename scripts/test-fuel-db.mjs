// Run from repo root with @electric-sql/pglite installed, or point PGLITE_ROOT at its npm prefix.
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

import { readFileSync } from "node:fs"

const { PGlite } = await import(process.env.PGLITE_ROOT
  ? pathToFileURL(createRequire(resolve(process.env.PGLITE_ROOT, "package.json")).resolve("@electric-sql/pglite")).href
  : "@electric-sql/pglite")
const pg=new PGlite()
const id="'00000000-0000-0000-0000-000000000001'::uuid"
const migration=readFileSync('lib/migration-v38-fuel-cycles.sql','utf8')
try{
await pg.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth; create function auth.uid() returns uuid language sql as $$ select ${id} $$;
create function public.get_my_keluarga_id() returns uuid language sql as $$ select ${id} $$;
create table keluarga(id uuid primary key);
create table members(id uuid primary key, keluarga_id uuid,display_name text,status_keluarga text);
create table vehicles(id uuid primary key,keluarga_id uuid,last_odometer int,archived_at date,plate_number text);
create table vehicle_services(vehicle_id uuid,odometer_km int);
create table pos(id uuid primary key,keluarga_id uuid,current_balance bigint,name text,icon text);
create table transactions(id uuid primary key default gen_random_uuid(),amount bigint,type text,pos_id uuid,pos_name text,pos_icon text,user_id uuid,user_name text,user_role text,description text,keluarga_id uuid,created_at timestamptz);
insert into keluarga values(auth.uid());
insert into members values(auth.uid(),auth.uid(),'X','suami');
insert into vehicles values(auth.uid(),auth.uid(),0,null,'A');
insert into pos values(auth.uid(),auth.uid(),100000,'P','a');
${readFileSync('lib/migration-v13-kendaraan-bbm.sql','utf8').match(/CREATE TABLE IF NOT EXISTS public.vehicle_fuel_logs[^;]+;/)[0]}
`)
await pg.exec(migration); await pg.exec(migration)
await pg.exec(`
grant usage on schema auth to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
alter table vehicle_fuel_logs enable row level security;
create policy family_only on vehicle_fuel_logs using (keluarga_id=public.get_my_keluarga_id())
  with check (keluarga_id=public.get_my_keluarga_id());
insert into vehicles values(gen_random_uuid(),gen_random_uuid(),0,null,'OTHER');
set role authenticated;
`)
await assert.rejects(pg.exec("select record_vehicle_fuel_tx(id,current_date,1,'B',100,1,100,auth.uid(),auth.uid(),'X','suami') from vehicles where plate_number='OTHER'"), /Kendaraan tidak ditemukan/)
const scalar = async (sql) => Object.values((await pg.query(sql)).rows[0])[0]
const balance = () => scalar("select current_balance::int from pos")
const latest = () => scalar("select efficiency_km_l::float from get_vehicle_fuel_logs(auth.uid()) limit 1")
for (const [km, liters, full] of [[10000,30,true],[10100,5,false],[10200,10,false],[10350,5,false],[10500,20,true]]) {
  const result = await scalar(`select record_vehicle_fuel_tx(auth.uid(),current_date,${km},'B',100,${liters},1000,auth.uid(),auth.uid(),'X','suami',null,${full},false)`)
  assert.equal(result.efficiency_km_l, km===10500 ? 12.5 : null)
}
assert.equal(await balance(),95000)
await pg.exec("update vehicle_fuel_logs set finance_transaction_id=null where odometer_km=10200")
await pg.exec("select update_vehicle_fuel_tx(id,current_date,10200,'B',100,10,1100,auth.uid(),null,false,true) from vehicle_fuel_logs where odometer_km=10200")
assert.equal(await balance(),94900)
assert.equal(await latest(),null)
await pg.exec("update vehicle_fuel_logs set finance_pos_id=null where odometer_km=10200")
await pg.exec("select delete_vehicle_fuel_tx(id) from vehicle_fuel_logs where odometer_km=10200")
assert.equal(await latest(),16.67)
assert.equal(await balance(),96000)
await pg.exec("insert into vehicle_fuel_logs(keluarga_id,vehicle_id,odometer_km,fuel_type,fuel_liters,total_cost) values(auth.uid(),auth.uid(),10350,'Wisata',5,5000)")
assert.equal(await latest(),null)
await pg.exec("select update_vehicle_fuel_tx(id,current_date,10400,'B',100,10,1100,null,null,false,false) from vehicle_fuel_logs where fuel_type='Wisata'")
assert.equal(await balance(),96000)
assert.equal(await latest(),12.5)
console.log("Fuel cycle SQL checks passed")
} finally {
  await pg.close()
}
