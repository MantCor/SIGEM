-- SIGEM: máquinas con mantención por día, con el historial de sus cambios.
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
-- un supervisor para quitar ese bloqueo y su respuesta: no cambian la máquina.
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

create or replace function public.sigem_maquina_bloqueada(p_fecha date, p_maquina text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select p.estado = 'sin'
    from public.plan_maquinas p
    where p.fecha = p_fecha
      and p.maquina = p_maquina
      and p.estado in ('con', 'sin', 'quitada')
    order by p.id desc
    limit 1
  ), false)
$$;

revoke all on function public.sigem_maquina_bloqueada(date, text) from public, anon;
grant execute on function public.sigem_maquina_bloqueada(date, text) to authenticated;

alter table public.plan_maquinas enable row level security;

drop policy if exists plan_maquinas_leer on public.plan_maquinas;
create policy plan_maquinas_leer on public.plan_maquinas
  for select to authenticated using (true);

drop policy if exists plan_maquinas_agregar on public.plan_maquinas;
-- Un supervisor puede bloquear una máquina, pero quitar el bloqueo solo lo puede
-- pedir: responde el administrador.
create policy plan_maquinas_agregar on public.plan_maquinas
  for insert to authenticated
  with check (
    public.sigem_es_admin()
    or (
      public.sigem_vista() = 'supervisor'
      and case estado
        when 'sin' then true
        when 'solicitada' then public.sigem_maquina_bloqueada(fecha, maquina)
        when 'rechazada' then false
        else not public.sigem_maquina_bloqueada(fecha, maquina)
      end
    )
  );

revoke all on public.plan_maquinas from anon, authenticated;
grant select, insert on public.plan_maquinas to authenticated;

commit;

-- La API de Supabase vuelve a leer las tablas y funciones.
notify pgrst, 'reload schema';
