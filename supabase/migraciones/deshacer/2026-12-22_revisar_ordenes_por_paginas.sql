-- Quita lo que agregó 2026-12-22_revisar_ordenes_por_paginas.sql.
--
-- No borra ninguna orden. La app detecta que falta y vuelve a la carga completa
-- de siempre, así que se puede ejecutar con SIGEM en uso.

begin;

drop function if exists public.abrir_ordenes_revision(text[], jsonb, boolean, integer);
drop function if exists public.codigos_ordenes_revision(text, jsonb);
drop function if exists public.listar_ordenes_revision(text, jsonb, bigint, integer);
drop function if exists public.sigem_cumple_filtros(jsonb, text, text, date, text, text);
drop view if exists public.ordenes_revision;
drop function if exists public.sigem_nombre_asignado(jsonb);
drop function if exists public.sigem_tiene_comentarios(jsonb, jsonb, jsonb, jsonb);
drop function if exists public.sigem_tareas_con_observacion(jsonb);
drop function if exists public.sigem_tareas_terminadas(jsonb);
drop function if exists public.sigem_firma_admin(jsonb);
drop function if exists public.sigem_checklist_completo(jsonb);
drop function if exists public.sigem_checklist_vacio(jsonb);
drop function if exists public.sigem_fecha(text);
drop function if exists public.sigem_tiene_texto(jsonb);

commit;

notify pgrst, 'reload schema';
