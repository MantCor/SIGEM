-- SIGEM: máquinas con mantención por día, con el historial de sus cambios, y
-- qué puede cambiar solo el administrador.
--
-- Aplicar después de 2026-12-22_roles_claves_y_especialidades.sql, que crea la
-- función sigem_vista(). Se pega completo en Supabase Studio > SQL Editor
-- (usuario postgres). Se puede ejecutar más de una vez.

begin;

-- Cada cambio es una fila nueva y ninguna se modifica ni se borra: vale la
-- última de cada día y máquina, y las anteriores son el historial.
create table if not exists public.plan_maquinas (
  id bigint generated always as identity primary key,
  fecha date not null,
  maquina text not null check (length(btrim(maquina)) between 1 and 40),
  estado text not null,
  motivo text check (length(motivo) <= 200),
  por_code integer,
  por_name text,
  created_at timestamptz not null default now()
);

-- 'sin' bloquea la máquina ese día. 'solicitada' y 'rechazada' son el pedido de
-- un supervisor (bloquearla, o quitar el bloqueo si ya lo está) y su respuesta:
-- no cambian la máquina.
alter table public.plan_maquinas drop constraint if exists plan_maquinas_estado_check;
alter table public.plan_maquinas add constraint plan_maquinas_estado_check
  check (estado in ('con', 'sin', 'quitada', 'solicitada', 'rechazada'));

create index if not exists plan_maquinas_fecha on public.plan_maquinas (fecha);

-- Quién hizo el cambio lo pone el servidor, no la página.
create or replace function public.sigem_plan_maquinas_autor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select u.code, u.name into new.por_code, new.por_name
  from public.usuarios u
  where u.id::text = auth.uid()::text
  limit 1;
  new.created_at := now();
  return new;
end
$$;

drop trigger if exists sigem_plan_maquinas_autor on public.plan_maquinas;
create trigger sigem_plan_maquinas_autor
  before insert on public.plan_maquinas
  for each row execute function public.sigem_plan_maquinas_autor();

revoke all on function public.sigem_plan_maquinas_autor() from public, anon, authenticated;

alter table public.plan_maquinas enable row level security;

drop policy if exists plan_maquinas_leer on public.plan_maquinas;
create policy plan_maquinas_leer on public.plan_maquinas
  for select to authenticated using (true);

drop policy if exists plan_maquinas_agregar on public.plan_maquinas;
-- El plan lo define el administrador. Un supervisor solo puede pedir cambios.
create policy plan_maquinas_agregar on public.plan_maquinas
  for insert to authenticated
  with check (
    public.sigem_es_admin()
    or (
      public.sigem_vista() = 'supervisor'
      and estado = 'solicitada'
      and fecha >= (now() at time zone 'America/Santiago')::date
    )
  );

-- Una versión anterior de este archivo creaba esta función; ya no se usa.
drop function if exists public.sigem_maquina_bloqueada(date, text);

revoke all on public.plan_maquinas from anon, authenticated;
grant select, insert on public.plan_maquinas to authenticated;

-- Órdenes: anular, reactivar, cambiar el día de una pauta ya asignada o sacarla
-- del plan es solo del administrador. Los demás dejan una solicitud en
-- info.solicitud. No alcanza a los procesos del servidor, que no tienen usuario.
create or replace function public.sigem_orden_proteger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dia_antes text := coalesce(old.info ->> 'Fecha_Asignada', '');
  v_dia_ahora text := coalesce(new.info ->> 'Fecha_Asignada', '');
  v_asignada boolean := coalesce(old.info ->> 'asignado_a_code', '') <> '';
begin
  if auth.uid() is null or public.sigem_es_admin() then
    return new;
  end if;
  if (coalesce(old.info ->> 'status', '') = '3') <> (coalesce(new.info ->> 'status', '') = '3') then
    raise exception 'Solo el administrador puede anular o reactivar una orden.' using errcode = '42501';
  end if;
  if v_asignada and v_dia_antes <> '' and v_dia_ahora <> v_dia_antes then
    raise exception 'Solo el administrador puede cambiar el día de una pauta.' using errcode = '42501';
  end if;
  if v_asignada and coalesce(new.info ->> 'asignado_a_code', '') = '' then
    raise exception 'Solo el administrador puede sacar una pauta de la planificación.' using errcode = '42501';
  end if;
  return new;
end
$$;

drop trigger if exists sigem_orden_proteger on public.orders;
create trigger sigem_orden_proteger
  before update of info on public.orders
  for each row execute function public.sigem_orden_proteger();

revoke all on function public.sigem_orden_proteger() from public, anon, authenticated;

commit;

-- La API de Supabase vuelve a leer las tablas y funciones.
notify pgrst, 'reload schema';
