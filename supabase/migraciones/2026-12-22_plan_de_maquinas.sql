-- SIGEM: máquinas con mantención por día, con el historial de sus cambios, el
-- área y las máquinas de cada persona, y quién puede asignar, anular y mover las
-- órdenes.
--
-- OJO: al aplicarlo, los supervisores y mantenedores de Autónomo no verán pautas
-- hasta que el administrador les ponga sus máquinas en Usuarios.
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

-- Área, máquinas asociadas y vínculo de cada persona. En Producción limitan lo
-- que ve; en Mantenimiento las máquinas son solo una referencia.
alter table public.usuarios add column if not exists area text;
alter table public.usuarios add column if not exists machines text[];
alter table public.usuarios add column if not exists vinculo text;

alter table public.usuarios drop constraint if exists usuarios_area_check;
alter table public.usuarios add constraint usuarios_area_check
  check (area in ('mantenimiento', 'produccion'));
alter table public.usuarios drop constraint if exists usuarios_vinculo_check;
alter table public.usuarios add constraint usuarios_vinculo_check
  check (vinculo in ('planta', 'externo'));

-- Máquina de una orden según su "N Unidad". Es la misma regla de getMachineKey()
-- en la página: una línea (FL) cuenta como la máquina que nombra.
create or replace function public.sigem_maquina_orden(p_info jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  with unidad as (
    select coalesce(nullif(p_info ->> 'N Unidad', ''), p_info ->> 'Unidad', '') as texto
  ),
  partes as (
    select u.texto, r.m[1] as codigo, coalesce(r.m[2], '') as detalle
    from unidad u
    cross join lateral (
      select regexp_match(u.texto, '^\w+\s([\w-]+)(?:\s-\s(.+))?$') as m
    ) r
  ),
  maquinas (orden, clave, nombre) as (
    values (1, 'KBA', 'KBA'), (2, 'COR', 'CORRUGADORA'), (3, 'ISW', 'ISOWA'), (4, 'ET', 'ETERNA'),
      (5, 'LAM', 'LAMINADORA'), (6, 'NT', 'MARTIN'), (7, 'W1', 'WARD')
  )
  select case
    when p.codigo is null then coalesce((
      select q.clave from maquinas q
      where strpos(upper(p.texto), q.nombre) > 0 or strpos(upper(p.texto), q.clave) = 1
      order by q.orden limit 1
    ), 'OTRAS')
    when p.codigo = 'FL' then coalesce((
      select q.clave from maquinas q
      where strpos(p.detalle, q.nombre) > 0 or p.detalle ~ ('\m' || q.clave || '\M')
      order by q.orden limit 1
    ), 'FL')
    else p.codigo
  end
  from partes p
$$;

-- Máquinas a las que se limita una persona: ninguna si es de Producción y le
-- faltan, y nulo si no tiene límite. Es la misma regla de getMachineLimit() en la
-- página: las pautas de Autónomo (especialidad 3) las hace Producción.
create or replace function public.sigem_maquinas_de(p_id text)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when u.role::text in ('supervisor', 'mantenedor')
      and (u.speciality::text = '3' or u.area = 'produccion')
      then coalesce(u.machines, '{}'::text[])
  end
  from public.usuarios u
  where u.id::text = p_id
  limit 1
$$;

create or replace function public.sigem_maquinas_propias()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select public.sigem_maquinas_de(auth.uid()::text)
$$;

revoke all on function public.sigem_maquina_orden(jsonb) from public, anon;
revoke all on function public.sigem_maquinas_de(text) from public, anon, authenticated;
revoke all on function public.sigem_maquinas_propias() from public, anon;
grant execute on function public.sigem_maquina_orden(jsonb) to authenticated;
grant execute on function public.sigem_maquinas_propias() to authenticated;

-- Es restrictiva: se suma a los permisos que ya tenga la tabla, no da ninguno.
-- Solo actúa si la tabla orders tiene activada la seguridad por filas (RLS).
drop policy if exists sigem_produccion_sus_maquinas on public.orders;
create policy sigem_produccion_sus_maquinas on public.orders
  as restrictive for all to authenticated
  using (
    (select public.sigem_maquinas_propias()) is null
    or public.sigem_maquina_orden(info::jsonb) = any ((select public.sigem_maquinas_propias())::text[])
  );

-- Órdenes. Asignar una pauta es solo del supervisor de su especialidad, y a
-- alguien de esa especialidad; en Producción, además, de esa máquina. Anular,
-- reactivar, cambiar el día de una pauta ya asignada o sacarla del plan es solo
-- del administrador: los demás dejan una solicitud en info.solicitud. No alcanza
-- a los procesos del servidor, que no tienen usuario.
create or replace function public.sigem_orden_proteger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dia_antes text := coalesce(old.info ->> 'Fecha_Asignada', '');
  v_dia_ahora text := coalesce(new.info ->> 'Fecha_Asignada', '');
  v_persona_antes text := coalesce(old.info ->> 'asignado_a_code', '');
  v_persona_ahora text := coalesce(new.info ->> 'asignado_a_code', '');
  v_maquina text;
begin
  if auth.uid() is null then
    return new;
  end if;
  v_maquina := public.sigem_maquina_orden(new.info::jsonb);
  if v_persona_ahora <> '' and v_persona_ahora <> v_persona_antes and (
    coalesce(public.sigem_vista(), '') <> 'supervisor'
    or not exists (
      select 1
      from public.usuarios s
      join public.usuarios m on m.speciality::text = s.speciality::text
      where s.id::text = auth.uid()::text
        and m.code::text = v_persona_ahora
        and s.speciality::text = new.info ->> 'Especialidad_id'
        -- Nulo es que no tiene límite.
        and coalesce(v_maquina = any (public.sigem_maquinas_de(s.id::text)), true)
        and coalesce(v_maquina = any (public.sigem_maquinas_de(m.id::text)), true)
    )
  ) then
    raise exception 'Las pautas las asigna el supervisor de su especialidad, a su equipo.' using errcode = '42501';
  end if;
  if public.sigem_es_admin() then
    return new;
  end if;
  if (coalesce(old.info ->> 'status', '') = '3') <> (coalesce(new.info ->> 'status', '') = '3') then
    raise exception 'Solo el administrador puede anular o reactivar una orden.' using errcode = '42501';
  end if;
  if v_persona_antes <> '' and v_dia_antes <> '' and v_dia_ahora <> v_dia_antes then
    raise exception 'Solo el administrador puede cambiar el día de una pauta.' using errcode = '42501';
  end if;
  if v_persona_antes <> '' and v_persona_ahora = '' then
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
