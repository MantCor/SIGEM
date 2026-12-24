# SIGEM

Órdenes de mantención de la planta: el administrador define el plan, cada supervisor
reparte las pautas de su especialidad y cada mantenedor las hace desde el teléfono,
con o sin conexión.

React 19 · Vite · Tailwind · Supabase (PostgreSQL)

## Empezar

Necesitas Node 26 y pnpm 12.

```bash
pnpm install
pnpm dev
```

Crea antes un archivo `.env.local` (no se sube al repositorio):

```
VITE_SUPABASE_URL=<dirección del servidor>
VITE_SUPABASE_ANON_KEY=<clave pública>
```

| Comando | Qué hace |
| --- | --- |
| `pnpm dev` | Abre SIGEM en `http://localhost:5173/SIGEM/` |
| `pnpm test` | Ejecuta todas las pruebas, con un PostgreSQL en memoria |
| `pnpm lint` | Revisa el código |
| `pnpm build` | Compila en `dist/` |

## Cómo está organizado

Una sola página y una sola base de datos, separadas por dentro en partes con límites
claros. Cada parte usa solo a las que están más abajo:

```
src/
  apps/       Lo que abre cada persona: administracion, metricas, supervision, mantencion
  modules/    Lo que comparten varias aplicaciones: ordenes, planificacion, revision, indicadores
  core/       La base: sesión, personas, máquinas, acceso a datos y marco de la página
  shared/     Piezas sin conocimiento del negocio: ventanas, fechas, formularios
supabase/     Cambios de la base de datos y plantilla para aplicaciones nuevas
tests/        Pruebas
```

- [Arquitectura](docs/arquitectura.md): las reglas, por qué son así y qué las vigila.
- [Agregar o quitar una aplicación](docs/agregar-una-aplicacion.md), paso a paso.

## Base de datos

Los archivos de `supabase/migraciones/` se aplican en orden, por la fecha de su nombre,
en Supabase Studio > SQL Editor. Cada uno explica al comienzo qué cambia. Respalda antes.
