-- SIGEM: roles y especialidades propios, y cambio de contraseña por un administrador.
--
-- Cómo aplicarla: respaldar la base de datos y pegar este archivo completo en
-- Supabase Studio > SQL Editor (usuario postgres). Se puede ejecutar más de una
-- vez. Si algo falla no queda nada a medias: todo va en una transacción.

begin;

-- 1. Permisos ---------------------------------------------------------------

-- SECURITY DEFINER para que las políticas puedan leer usuarios sin depender de
-- las políticas de esa misma tabla.
create or replace function public.sigem_vista()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select u.role::text
  from public.usuarios u
  where u.id::text = auth.uid()::text
    and u.state is true
  limit 1
$$;

create or replace function public.sigem_es_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.sigem_vista() = 'admin', false)
$$;

revoke all on function public.sigem_vista() from public, anon;
revoke all on function public.sigem_es_admin() from public, anon;
grant execute on function public.sigem_vista() to authenticated;
grant execute on function public.sigem_es_admin() to authenticated;

-- Dos nombres con la misma clave son el mismo: no cuentan mayúsculas, tildes,
-- signos ni el plural. Es la misma regla de getNameKey() en la página.
create or replace function public.sigem_clave_nombre(p_nombre text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
    btrim(regexp_replace(
      translate(
        lower(translate(p_nombre, 'ÁÉÍÓÚÀÈÌÒÙÄËÏÖÜÂÊÎÔÛÑÇ', 'AEIOUAEIOUAEIOUAEIOUNC')),
        'áéíóúàèìòùäëïöüâêîôûñç', 'aeiouaeiouaeiouaeiounc'
      ),
      '[^a-z0-9]+', ' ', 'g'
    )),
    '([a-z]{3})(es|s|e)(?= |$)', '\1', 'g'
  )
$$;

-- 2. Roles propios ----------------------------------------------------------

create table if not exists public.roles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 40),
  view text not null check (view in ('admin', 'supervisor', 'mantenedor', 'metricas')),
  created_at timestamptz not null default now()
);

-- Si esto falla, ya hay dos roles con el mismo nombre: cambia uno y repite.
drop index if exists public.roles_name_unico;
create unique index if not exists roles_nombre_unico
  on public.roles (public.sigem_clave_nombre(name));
alter table public.roles drop constraint if exists roles_nombre_libre;
alter table public.roles add constraint roles_nombre_libre
  check (public.sigem_clave_nombre(name) not in
    ('', 'administrador', 'supervisor', 'mantenedor'));

alter table public.usuarios
  add column if not exists role_id uuid references public.roles (id) on delete restrict;

alter table public.roles enable row level security;

drop policy if exists roles_leer on public.roles;
create policy roles_leer on public.roles
  for select to authenticated using (true);

drop policy if exists roles_administrar on public.roles;
create policy roles_administrar on public.roles
  for all to authenticated
  using (public.sigem_es_admin())
  with check (public.sigem_es_admin());

revoke all on public.roles from anon;
grant select, insert, update, delete on public.roles to authenticated;

-- usuarios.role sigue siendo lo que revisan la página y los permisos: aquí se
-- mantiene siempre igual a la vista del rol propio.
create or replace function public.sigem_usuario_copiar_vista()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role_id is not null then
    select r.view into strict new.role from public.roles r where r.id = new.role_id;
  end if;
  return new;
end
$$;

drop trigger if exists sigem_usuario_copiar_vista on public.usuarios;
create trigger sigem_usuario_copiar_vista
  before insert or update of role, role_id on public.usuarios
  for each row execute function public.sigem_usuario_copiar_vista();

create or replace function public.sigem_rol_propagar_vista()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.usuarios set role = new.view where role_id = new.id;
  return null;
end
$$;

drop trigger if exists sigem_rol_propagar_vista on public.roles;
create trigger sigem_rol_propagar_vista
  after update of view on public.roles
  for each row execute function public.sigem_rol_propagar_vista();

revoke all on function public.sigem_usuario_copiar_vista() from public, anon, authenticated;
revoke all on function public.sigem_rol_propagar_vista() from public, anon, authenticated;

-- 3. Vista "Solo métricas y PDF" --------------------------------------------

-- Si la columna role solo acepta los tres valores de siempre, se agrega el nuevo.
do $$
declare
  c record;
begin
  if (
    select t.typtype
    from pg_attribute a
    join pg_type t on t.oid = a.atttypid
    where a.attrelid = 'public.usuarios'::regclass and a.attname = 'role'
  ) = 'e' then
    raise exception
      'usuarios.role es un enum. Ejecuta antes, por separado: alter type <tipo> add value ''metricas'';';
  end if;

  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.usuarios'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%mantenedor%'
      and pg_get_constraintdef(oid) not like '%metricas%'
  loop
    execute format('alter table public.usuarios drop constraint %I', c.conname);
    execute format(
      'alter table public.usuarios add constraint %I check (role in (''admin'', ''supervisor'', ''mantenedor'', ''metricas''))',
      c.conname
    );
  end loop;
end
$$;

-- Esta vista solo lee. Las políticas no tienen efecto si la tabla no usa RLS.
drop policy if exists sigem_metricas_leer on public.orders;
create policy sigem_metricas_leer on public.orders
  for select to authenticated using (public.sigem_vista() = 'metricas');

drop policy if exists sigem_metricas_leer on public.usuarios;
create policy sigem_metricas_leer on public.usuarios
  for select to authenticated using (public.sigem_vista() = 'metricas');

-- 4. Cambio de contraseña ---------------------------------------------------

-- Quien tiene una contraseña temporal crea la suya al entrar. A las personas que
-- ya existen no se les pide; las que se agreguen después parten con una temporal.
alter table public.usuarios add column if not exists clave_temporal boolean not null default false;
alter table public.usuarios alter column clave_temporal set default true;

-- La página no puede cambiar la contraseña de otra persona con su clave
-- pública. Esta función lo hace en el servidor y solo para administradores.
create extension if not exists pgcrypto with schema extensions;

create or replace function public.cambiar_clave_usuario(p_codigo integer, p_clave text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id text;
begin
  if not public.sigem_es_admin() then
    raise exception 'Solo un administrador puede cambiar contraseñas.' using errcode = '42501';
  end if;
  if length(coalesce(p_clave, '')) < 6 then
    raise exception 'La contraseña debe tener al menos 6 caracteres.' using errcode = '22023';
  end if;

  select u.id::text into v_id from public.usuarios u where u.code = p_codigo;

  update auth.users
  set encrypted_password = extensions.crypt(p_clave, extensions.gen_salt('bf')),
      updated_at = now()
  where id::text = v_id;
  if not found then
    raise exception 'El usuario % no tiene una cuenta para iniciar sesión.', p_codigo
      using errcode = 'P0002';
  end if;

  -- Si la puso otra persona, es temporal.
  update public.usuarios
  set clave_temporal = (id::text <> auth.uid()::text)
  where code = p_codigo;

  -- Cierra las sesiones abiertas con la contraseña anterior.
  delete from auth.sessions where user_id::text = v_id;
end
$$;

revoke all on function public.cambiar_clave_usuario(integer, text) from public, anon;
grant execute on function public.cambiar_clave_usuario(integer, text) to authenticated;

-- Primer ingreso: cambia la contraseña temporal y quita la marca en un solo paso.
create or replace function public.crear_clave_propia(p_clave text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id text := auth.uid()::text;
begin
  if length(coalesce(p_clave, '')) < 8 or p_clave !~ '[[:alpha:]]' or p_clave !~ '[0-9]' then
    raise exception 'Usa al menos 8 caracteres, con una letra y un número.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.usuarios u
    where u.id::text = v_id and u.clave_temporal and u.state is true
  ) then
    raise exception 'Ya creaste tu contraseña. Sal y vuelve a entrar con ella.' using errcode = '22023';
  end if;
  if exists (
    select 1 from auth.users a
    where a.id::text = v_id
      and a.encrypted_password = extensions.crypt(p_clave, a.encrypted_password)
  ) then
    raise exception 'Elige una contraseña distinta de la temporal.' using errcode = '22023';
  end if;

  update auth.users
  set encrypted_password = extensions.crypt(p_clave, extensions.gen_salt('bf')),
      updated_at = now()
  where id::text = v_id;
  if not found then
    raise exception 'Tu usuario no tiene una cuenta para iniciar sesión.' using errcode = '22023';
  end if;
  update public.usuarios set clave_temporal = false where id::text = v_id;

  -- Cierra las demás sesiones abiertas con la temporal; esta sigue.
  delete from auth.sessions
  where user_id::text = v_id and id::text <> (auth.jwt() ->> 'session_id');
end
$$;

revoke all on function public.crear_clave_propia(text) from public, anon;
grant execute on function public.crear_clave_propia(text) to authenticated;

-- 5. Especialidades propias --------------------------------------------------

-- 1 Eléctrico, 2 Mecánico y 3 Autónomo vienen en la página; aquí van las demás.
-- `code` es la primera palabra de la especialidad en el PDF de órdenes (por
-- ejemplo ELP) y sirve para reconocer sus órdenes.
create table if not exists public.especialidades (
  id integer primary key check (id > 3),
  name text not null check (length(btrim(name)) between 1 and 40),
  code text check (code ~ '^[A-Z0-9]{2,10}$' and code not in ('ELP', 'MEP', 'AUT')),
  created_at timestamptz not null default now()
);

drop index if exists public.especialidades_name_unico;
create unique index if not exists especialidades_nombre_unico
  on public.especialidades (public.sigem_clave_nombre(name));
alter table public.especialidades drop constraint if exists especialidades_nombre_libre;
alter table public.especialidades add constraint especialidades_nombre_libre
  check (public.sigem_clave_nombre(name) not in
    ('', 'electrico', 'mecanico', 'autonomo'));
create unique index if not exists especialidades_code_unico
  on public.especialidades (code);

create or replace function public.sigem_especialidad_numerar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.id is null then
    select greatest(coalesce(max(e.id), 3), 3) + 1 into new.id from public.especialidades e;
  end if;
  return new;
end
$$;

drop trigger if exists sigem_especialidad_numerar on public.especialidades;
create trigger sigem_especialidad_numerar
  before insert on public.especialidades
  for each row execute function public.sigem_especialidad_numerar();

create or replace function public.sigem_especialidad_en_uso()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.usuarios u where u.speciality::text = old.id::text)
    or exists (select 1 from public.orders o where o.info ->> 'Especialidad_id' = old.id::text)
  then
    raise exception 'La especialidad está en uso.' using errcode = '23503';
  end if;
  return old;
end
$$;

drop trigger if exists sigem_especialidad_en_uso on public.especialidades;
create trigger sigem_especialidad_en_uso
  before delete on public.especialidades
  for each row execute function public.sigem_especialidad_en_uso();

revoke all on function public.sigem_especialidad_numerar() from public, anon, authenticated;
revoke all on function public.sigem_especialidad_en_uso() from public, anon, authenticated;

-- Si usuarios.speciality solo acepta 1, 2 y 3, se quita ese límite.
do $$
declare
  c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    join pg_attribute a on a.attrelid = con.conrelid and a.attname = 'speciality'
    where con.conrelid = 'public.usuarios'::regclass
      and con.contype = 'c'
      and con.conkey = array[a.attnum]
  loop
    execute format('alter table public.usuarios drop constraint %I', c.conname);
  end loop;
end
$$;

alter table public.especialidades enable row level security;

-- La lista de mantenedores del login muestra la especialidad antes de entrar.
drop policy if exists especialidades_leer on public.especialidades;
create policy especialidades_leer on public.especialidades
  for select to anon, authenticated using (true);

drop policy if exists especialidades_administrar on public.especialidades;
create policy especialidades_administrar on public.especialidades
  for all to authenticated
  using (public.sigem_es_admin())
  with check (public.sigem_es_admin());

revoke all on public.especialidades from anon;
grant select on public.especialidades to anon;
grant select, insert, update, delete on public.especialidades to authenticated;

commit;

-- La API de Supabase vuelve a leer las tablas y funciones.
notify pgrst, 'reload schema';
