-- Plantilla: tablas de una aplicación nueva en la base de datos compartida.
--
-- 1. Copiar este archivo a supabase/migraciones/AAAA-MM-DD_<aplicacion>.sql.
-- 2. Cambiar "ejemplo" por el nombre de la aplicación, en minúsculas: así cada
--    tabla dice de quién es (turnos_dias, bodega_repuestos…).
-- 3. Ajustar las columnas y decidir quién puede leer, agregar, cambiar y borrar.
-- 4. Ejecutar "pnpm test": tests/estructura/base-de-datos.test.js revisa que
--    ninguna tabla quede abierta.
--
-- Lo compartido no se copia. Una aplicación lee a las personas de usuarios, las
-- máquinas por su código y las órdenes de orders, con los permisos que esas tablas
-- ya tienen. Para cambiarlas usa el módulo dueño en la página: core/people u ordenes.

begin;

create table if not exists public.ejemplo_registros (
  id bigint generated always as identity primary key,
  fecha date not null,
  maquina text not null check (length(btrim(maquina)) between 1 and 40),
  detalle text not null check (length(btrim(detalle)) between 1 and 500),
  por_code integer,
  por_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Un índice por cada filtro habitual de la página.
create index if not exists ejemplo_registros_fecha on public.ejemplo_registros (fecha);

-- Quién y cuándo lo pone el servidor: lo que mande la página no cuenta.
create or replace function public.ejemplo_autor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    new.por_code := old.por_code;
    new.por_name := old.por_name;
    new.created_at := old.created_at;
    return new;
  end if;
  new.created_at := now();
  select u.code, u.name into new.por_code, new.por_name
  from public.usuarios u
  where u.id::text = auth.uid()::text
  limit 1;
  return new;
end
$$;

revoke all on function public.ejemplo_autor() from public, anon, authenticated;

drop trigger if exists ejemplo_autor on public.ejemplo_registros;
create trigger ejemplo_autor
  before insert or update on public.ejemplo_registros
  for each row execute function public.ejemplo_autor();

-- Permisos. Se parte sin ninguno y se da solo lo necesario:
--   sigem_vista()             'admin', 'supervisor', 'mantenedor' o 'metricas';
--                             nulo si la cuenta está desactivada.
--   sigem_es_admin()          verdadero solo para el administrador.
--   sigem_maquinas_propias()  las máquinas de quien es de Producción, o nulo si
--                             no tiene límite.
revoke all on public.ejemplo_registros from anon, authenticated;
grant select, insert, update, delete on public.ejemplo_registros to authenticated;

alter table public.ejemplo_registros enable row level security;

-- Leen todos los que tienen cuenta; Producción, solo lo de sus máquinas.
drop policy if exists ejemplo_registros_leer on public.ejemplo_registros;
create policy ejemplo_registros_leer on public.ejemplo_registros
  for select to authenticated
  using (
    (select public.sigem_vista()) is not null
    and (
      (select public.sigem_maquinas_propias()) is null
      or maquina = any ((select public.sigem_maquinas_propias())::text[])
    )
  );

-- Agrega un supervisor, en máquinas que puede ver, o el administrador.
drop policy if exists ejemplo_registros_agregar on public.ejemplo_registros;
create policy ejemplo_registros_agregar on public.ejemplo_registros
  for insert to authenticated
  with check (
    (select public.sigem_vista()) in ('admin', 'supervisor')
    and (
      (select public.sigem_maquinas_propias()) is null
      or maquina = any ((select public.sigem_maquinas_propias())::text[])
    )
  );

-- Cambia y borra solo el administrador.
drop policy if exists ejemplo_registros_cambiar on public.ejemplo_registros;
create policy ejemplo_registros_cambiar on public.ejemplo_registros
  for update to authenticated
  using ((select public.sigem_es_admin()))
  with check ((select public.sigem_es_admin()));

drop policy if exists ejemplo_registros_borrar on public.ejemplo_registros;
create policy ejemplo_registros_borrar on public.ejemplo_registros
  for delete to authenticated
  using ((select public.sigem_es_admin()));

commit;
