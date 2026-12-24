-- SIGEM: Revisar Órdenes por páginas.
--
-- Hoy la pantalla baja todas las órdenes cerradas para mostrar unas pocas. Con
-- esto pide 50 a la vez y el servidor entrega los contadores ya calculados.
--
-- Solo agrega una vista y funciones de lectura: no cambia tablas, datos, índices
-- ni permisos existentes. La vista y las funciones se ejecutan con los permisos
-- de quien consulta, así que nadie ve órdenes que hoy no pueda ver.
--
-- Cómo aplicarla: pegar este archivo completo en Supabase Studio > SQL Editor
-- (usuario postgres). Se puede ejecutar más de una vez. Para quitarla:
-- deshacer/2026-12-22_revisar_ordenes_por_paginas.sql
--
-- Las reglas son las mismas de src/modules/revision/orderReview.js y ordenes/orderFilters.js. Si
-- cambian allá hay que cambiarlas aquí: lo comprueba tests/revision-paridad.test.js.

begin;

-- 1. Reglas -------------------------------------------------------------------

create or replace function public.sigem_tiene_texto(p_valor jsonb)
returns boolean
language sql
immutable
as $$
  select coalesce(jsonb_typeof(p_valor) = 'string' and p_valor #>> '{}' ~ '\S', false)
$$;

-- Acepta AAAA-MM-DD (con o sin hora) y DD/MM/AA. Una fecha ilegible queda vacía.
create or replace function public.sigem_fecha(p_texto text)
returns date
language plpgsql
immutable
as $$
declare
  partes text[] := regexp_match(p_texto, '^\s*(\d{4})[-/](\d{1,2})[-/](\d{1,2})');
  anio integer;
begin
  if partes is not null then
    anio := partes[1]::integer;
  else
    partes := regexp_match(p_texto, '^\s*(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})');
    if partes is null then
      return null;
    end if;
    partes := array[partes[3], partes[2], partes[1]];
    anio := partes[1]::integer;
    if anio < 100 then
      anio := anio + 2000;
    end if;
  end if;
  if anio < 1 then
    return null;
  end if;
  -- Se suma en vez de armar la fecha: un 31/02 pasa al 3 de marzo, como en la app.
  return (make_date(anio, 1, 1) + make_interval(months => partes[2]::integer - 1))::date
    + (partes[3]::integer - 1);
end
$$;

create or replace function public.sigem_checklist_vacio(p_checklist jsonb)
returns boolean
language plpgsql
immutable
as $$
declare
  contenido text;
begin
  case coalesce(jsonb_typeof(p_checklist), 'null')
    when 'null', 'array' then
      return true;
    when 'object' then
      return not p_checklist ? 'answers' or p_checklist -> 'answers' = '[]';
    when 'string' then
      contenido := btrim(p_checklist #>> '{}');
      if contenido = '' then
        return true;
      end if;
      if not pg_input_is_valid(contenido, 'jsonb') then
        return false;
      end if;
      return case jsonb_typeof(contenido::jsonb)
        when 'array' then true
        when 'object' then
          coalesce(jsonb_typeof(contenido::jsonb -> 'answers'), '') <> 'array'
          or contenido::jsonb -> 'answers' = '[]'
        else false
      end;
    else
      return false;
  end case;
end
$$;

create or replace function public.sigem_checklist_completo(p_checklist jsonb)
returns boolean
language sql
immutable
as $$
  select coalesce(jsonb_typeof(p_checklist -> 'answers') = 'array', false)
    and p_checklist -> 'answers' <> '[]'
    and not exists (
      select 1
      from jsonb_array_elements(p_checklist -> 'answers') as respuesta
      where not public.sigem_tiene_texto(respuesta -> 'estado')
    )
$$;

create or replace function public.sigem_firma_admin(p_checklist jsonb)
returns boolean
language sql
immutable
as $$
  select public.sigem_tiene_texto(
    case
      when coalesce(p_checklist -> 'admin', 'null') in ('null', 'false', '0', '""')
        then p_checklist -> 'administrador'
      else p_checklist -> 'admin'
    end -> 'firma'
  )
$$;

create or replace function public.sigem_tareas_terminadas(p_tareas jsonb)
returns boolean
language sql
immutable
as $$
  select coalesce(jsonb_typeof(p_tareas -> 'data') = 'array', false)
    and p_tareas -> 'data' <> '[]'
    and not exists (
      select 1
      from jsonb_array_elements(p_tareas -> 'data') as tarea
      where tarea ->> 'status' is distinct from '2'
    )
$$;

-- Tareas con observación del mantenedor, con su posición en la orden.
create or replace function public.sigem_tareas_con_observacion(p_tareas jsonb)
returns jsonb
language sql
immutable
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'indice', t.posicion - 1,
        'Descripcion', t.tarea -> 'Descripcion',
        'obs_assigned_to', t.tarea -> 'obs_assigned_to'
      )
      order by t.posicion
    ),
    '[]'
  )
  from jsonb_array_elements(
    case when jsonb_typeof(p_tareas -> 'data') = 'array' then p_tareas -> 'data' else '[]' end
  ) with ordinality as t (tarea, posicion)
  where public.sigem_tiene_texto(t.tarea -> 'obs_assigned_to')
$$;

create or replace function public.sigem_tiene_comentarios(
  p_checklist jsonb,
  p_observaciones jsonb,
  p_obs_anulada jsonb,
  p_tareas jsonb
)
returns boolean
language sql
immutable
as $$
  select public.sigem_tiene_texto(p_observaciones)
    or public.sigem_tiene_texto(p_checklist -> 'otrasObservaciones')
    or coalesce(p_checklist -> 'admin' -> 'observaciones', 'null')
      not in ('null', 'false', '0', '""')
    or case coalesce(jsonb_typeof(p_obs_anulada), 'null')
      when 'null' then false
      when 'string' then public.sigem_tiene_texto(p_obs_anulada)
      when 'array' then
        jsonb_array_length(p_obs_anulada) > 1 or coalesce(p_obs_anulada ->> 0, '') <> ''
      else p_obs_anulada not in ('false', '0')
    end
    or exists (
      select 1
      from jsonb_array_elements(
        case
          when jsonb_typeof(p_checklist -> 'answers') = 'array' then p_checklist -> 'answers'
          else '[]'
        end
      ) as respuesta
      where public.sigem_tiene_texto(respuesta -> 'obs')
        or upper(respuesta ->> 'estado') = 'NO'
    )
    or public.sigem_tareas_con_observacion(p_tareas) <> '[]'
$$;

-- Nombre de la última asignación; si no hay historial, el de la orden.
create or replace function public.sigem_nombre_asignado(p_info jsonb)
returns text
language sql
immutable
as $$
  select coalesce(
    nullif(ultima ->> 'asignado_a_name', ''),
    case
      when ultima ->> 'asignado_a_name' is null
        and ultima ->> 'asignado_a_code' ~ '^\d+$'
        and ultima ->> 'asignado_a_code' !~ '^0+$'
        then 'Mantenedor #' || (ultima ->> 'asignado_a_code')
    end,
    p_info ->> 'asignado_a_name'
  )
  from (
    select case
      when jsonb_typeof(p_info -> 'historial_asignaciones') = 'array'
        and p_info -> 'historial_asignaciones' <> '[]'
        then p_info -> 'historial_asignaciones' -> -1
      when jsonb_typeof(p_info -> 'asignaciones') = 'array'
        and p_info -> 'asignaciones' <> '[]'
        then p_info -> 'asignaciones' -> -1
      else p_info
    end as ultima
  ) as asignacion
$$;

-- 2. Resumen de cada orden cerrada ----------------------------------------------

-- `secciones` dice en qué pestañas aparece la orden.
create or replace view public.ordenes_revision
with (security_invoker = true)
as
select
  o.code,
  case i.status
    when '3' then array['annulled:' || revision.estado]
    when '4' then array['expired:' || revision.estado]
    else array_remove(
      array[
        case
          when firmas.supervisor and firmas.admin then 'approved'
          when not public.sigem_checklist_completo(i."checkListDict") then null
          when not public.sigem_tareas_terminadas(o.tasks::jsonb) then null
          when not firmas.supervisor then 'awaiting_supervisor'
          when public.sigem_tiene_comentarios(
            i."checkListDict", i.observaciones, i.obs_anulada, o.tasks::jsonb
          ) then 'pending:has_comments'
          else 'pending:no_comments'
        end,
        case
          when public.sigem_checklist_vacio(i."checkListDict")
            and fechas.ejecucion is distinct from
              ((now() at time zone 'America/Santiago')::date)::text
            then 'no_checklist:' || revision.estado
        end
      ],
      null
    )
  end as secciones,
  coalesce(nullif(i."N Unidad", ''), nullif(i."Unidad", '')) as unidad,
  i."Especialidad_id" as especialidad,
  fechas.inicial as fecha_inicial,
  fechas.ejecucion as fecha_ejecucion,
  lower(concat_ws(
    E'\n',
    o.code::text,
    coalesce(nullif(i."N Unidad", ''), i."Unidad"),
    coalesce(nullif(i."Descripcion", ''), i.descripcion),
    public.sigem_nombre_asignado(o.info),
    i."Kit de Tareas"
  )) as texto,
  (
    select jsonb_object_agg(campo.key, campo.value)
    from jsonb_each(o.info) as campo
    where campo.key = any (array[
      'status', 'Descripcion', 'N Unidad', 'Unidad', 'Maquina', 'Especialidad_id',
      'Kit de Tareas', 'asignado_a_code', 'asignado_a_name',
      'F inicial', 'F_inicial', 'Fecha Inicio', 'fecha_inicio', 'fecha_fin',
      'Frec. Dias', 'FrecDias', 'frecuencia',
      'checkListDict', 'revision_admin', 'observaciones', 'obs_anulada', 'motivo_anulacion'
    ])
  ) as info,
  public.sigem_tareas_con_observacion(o.tasks::jsonb) as tareas_con_observacion
from public.orders as o
-- Lee info una sola vez: descomprimirlo por cada campo es lo más caro.
cross join lateral jsonb_to_record(o.info) as i (
  status text,
  "checkListDict" jsonb,
  revision_admin jsonb,
  observaciones jsonb,
  obs_anulada jsonb,
  "N Unidad" text,
  "Unidad" text,
  "Especialidad_id" text,
  "Descripcion" text,
  descripcion text,
  "Kit de Tareas" text,
  "F inicial" text,
  "F_inicial" text,
  "Fecha Inicio" text,
  fecha_inicio text,
  fecha_fin text,
  "F Real Ejecucion" text,
  "F_Real_Ejecucion" text,
  "Fecha Real Ejecucion" text,
  "Fecha_Fin" text,
  "F Real" text
)
cross join lateral (
  select
    public.sigem_tiene_texto(i."checkListDict" -> 'supervisor' -> 'firma') as supervisor,
    public.sigem_firma_admin(i."checkListDict") as admin
) as firmas
cross join lateral (
  select case
    when firmas.admin or public.sigem_tiene_texto(i.revision_admin -> 'firma') then 'reviewed'
    else 'pending'
  end as estado
) as revision
cross join lateral (
  select coalesce(
    nullif(i.fecha_fin, ''), nullif(i."F Real Ejecucion", ''), nullif(i."F_Real_Ejecucion", ''),
    nullif(i."Fecha Real Ejecucion", ''), nullif(i."Fecha_Fin", ''), nullif(i."F Real", '')
  ) as texto
) as fin
cross join lateral (
  select
    public.sigem_fecha(
      coalesce(i."F inicial", i."F_inicial", i."Fecha Inicio", i.fecha_inicio)
    ) as inicial,
    case
      when fin.texto ~ '^\d{4}-\d{2}-\d{2}' then left(fin.texto, 10)
      else public.sigem_fecha(fin.texto)::text
    end as ejecucion
) as fechas
where o.info ->> 'status' in ('2', '3', '4')
  and jsonb_typeof(o.info) = 'object';

-- 3. Consultas de la pantalla -----------------------------------------------------

-- Filtros: unidades (lista), especialidad, semana, fecha (AAAA-MM-DD) y texto.
-- La app traduce máquina y servicio a unidades: así esa regla está en un solo lugar.
create or replace function public.sigem_cumple_filtros(
  p_filtros jsonb,
  p_unidad text,
  p_especialidad text,
  p_fecha_inicial date,
  p_fecha_ejecucion text,
  p_texto text
)
returns boolean
language sql
immutable
as $$
  select coalesce(
    (p_filtros -> 'unidades' is null or p_filtros -> 'unidades' ? p_unidad)
    and (p_filtros -> 'especialidad' is null or p_especialidad = p_filtros ->> 'especialidad')
    and (
      p_filtros -> 'semana' is null
      or extract(week from p_fecha_inicial) = (p_filtros ->> 'semana')::integer
    )
    and (p_filtros -> 'fecha' is null or p_fecha_ejecucion = p_filtros ->> 'fecha')
    and (p_filtros -> 'texto' is null or position(lower(p_filtros ->> 'texto') in p_texto) > 0),
    false
  )
$$;

-- Todo lo que la pantalla necesita al abrir, en un solo recorrido de la tabla:
-- cuántas órdenes hay por sección, la primera página de las secciones pedidas y,
-- si se piden, las semanas y unidades para llenar los filtros.
create or replace function public.abrir_ordenes_revision(
  p_secciones text[],
  p_filtros jsonb default '{}',
  p_opciones boolean default false,
  p_limite integer default 50
)
returns jsonb
language sql
stable
as $$
  with resumen as materialized (
    select
      r.code,
      r.secciones,
      case when p_opciones then r.unidad end as unidad,
      case when p_opciones then r.fecha_inicial end as fecha_inicial,
      public.sigem_cumple_filtros(
        p_filtros, r.unidad, r.especialidad, r.fecha_inicial, r.fecha_ejecucion, r.texto
      ) as visible
    from public.ordenes_revision as r
  ),
  visibles as (
    select r.code, seccion
    from resumen as r
    cross join lateral unnest(r.secciones) as seccion
    where r.visible
  ),
  primeras as materialized (
    select numeradas.code, numeradas.seccion
    from (
      select v.*, row_number() over (partition by v.seccion order by v.code) as posicion
      from visibles as v
      where v.seccion = any (p_secciones)
    ) as numeradas
    where numeradas.posicion <= least(greatest(p_limite, 1), 200)
  )
  select jsonb_build_object(
    'counts', (
      select coalesce(jsonb_object_agg(c.seccion, c.total), '{}')
      from (select v.seccion, count(*) as total from visibles as v group by v.seccion) as c
    ),
    'pages', (
      select coalesce(jsonb_object_agg(p.seccion, p.ordenes), '{}')
      from (
        select
          primeras.seccion,
          jsonb_agg(
            jsonb_build_object(
              'code', orden.code,
              'info', orden.info,
              'tareas_con_observacion', orden.tareas_con_observacion
            )
            order by orden.code
          ) as ordenes
        from primeras
        cross join lateral (
          select v.code, v.info, v.tareas_con_observacion
          from public.ordenes_revision as v
          where v.code = primeras.code
          offset 0
        ) as orden
        group by primeras.seccion
      ) as p
    ),
    'options', case when p_opciones then jsonb_build_object(
      'weeks', (
        select coalesce(jsonb_agg(to_jsonb(s) order by s.year desc, s.week desc), '[]')
        from (
          select
            extract(isoyear from r.fecha_inicial)::integer as year,
            extract(week from r.fecha_inicial)::integer as week,
            count(*) as count
          from resumen as r
          where r.fecha_inicial is not null
          group by 1, 2
        ) as s
      ),
      'units', (
        select coalesce(jsonb_agg(to_jsonb(u) order by u.total desc, u.unit), '[]')
        from (
          select r.unidad as unit, count(*) as total
          from resumen as r
          where r.unidad is not null
          group by r.unidad
        ) as u
      )
    ) end
  )
$$;

-- "Las siguientes 50 después de este código": aunque una orden salga de la lista
-- mientras se revisa, no se salta ni se repite ninguna.
-- Sin enable_sort recorre las órdenes por código y se detiene al juntar la página,
-- en vez de calcular y ordenar todas.
create or replace function public.listar_ordenes_revision(
  p_seccion text,
  p_filtros jsonb default '{}',
  p_despues_de bigint default 0,
  p_limite integer default 50
)
returns table (code bigint, info jsonb, tareas_con_observacion jsonb)
language sql
stable
set enable_sort = off
as $$
  select r.code, r.info, r.tareas_con_observacion
  from public.ordenes_revision as r
  where r.code > p_despues_de
    and p_seccion = any (r.secciones)
    and public.sigem_cumple_filtros(
      p_filtros, r.unidad, r.especialidad, r.fecha_inicial, r.fecha_ejecucion, r.texto
    )
  order by r.code
  limit least(greatest(p_limite, 1), 200)
$$;

-- Para "Seleccionar todas": los códigos que cumplen el filtro, sin bajar las órdenes.
create or replace function public.codigos_ordenes_revision(
  p_seccion text,
  p_filtros jsonb default '{}'
)
returns bigint[]
language sql
stable
as $$
  select coalesce(array_agg(r.code order by r.code), '{}')
  from public.ordenes_revision as r
  where p_seccion = any (r.secciones)
    and public.sigem_cumple_filtros(
      p_filtros, r.unidad, r.especialidad, r.fecha_inicial, r.fecha_ejecucion, r.texto
    )
$$;

-- 4. Permisos -----------------------------------------------------------------------

revoke all on public.ordenes_revision from public, anon, authenticated;
grant select on public.ordenes_revision to authenticated;

do $$
declare
  f regprocedure;
begin
  foreach f in array array[
    'public.sigem_tiene_texto(jsonb)',
    'public.sigem_fecha(text)',
    'public.sigem_checklist_vacio(jsonb)',
    'public.sigem_checklist_completo(jsonb)',
    'public.sigem_firma_admin(jsonb)',
    'public.sigem_tareas_terminadas(jsonb)',
    'public.sigem_tareas_con_observacion(jsonb)',
    'public.sigem_tiene_comentarios(jsonb, jsonb, jsonb, jsonb)',
    'public.sigem_nombre_asignado(jsonb)',
    'public.sigem_cumple_filtros(jsonb, text, text, date, text, text)',
    'public.abrir_ordenes_revision(text[], jsonb, boolean, integer)',
    'public.listar_ordenes_revision(text, jsonb, bigint, integer)',
    'public.codigos_ordenes_revision(text, jsonb)'
  ]::regprocedure[]
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;

commit;

-- La API de Supabase vuelve a leer las tablas y funciones.
notify pgrst, 'reload schema';
