# Agregar o quitar una aplicación

Una aplicación es una carpeta en `src/apps/` y una línea en `src/apps/index.js`. El
encabezado, la entrada, las direcciones y los permisos de la página salen de su ficha.

El ejemplo agrega **Turnos**.

## 1. La ficha

`src/apps/turnos/index.jsx`

```jsx
import { lazy } from "react";

export default {
  id: "turnos",
  path: "/turnos",
  title: "Turnos",
  roles: ["admin", "supervisor"],
  card: {
    description: "Quién trabaja cada día.",
    items: [{ text: "Calendario" }],
    accent: "text-sky-700 bg-sky-50",
    icon: "M5 5h14v15H5zM8 3v4M16 3v4M5 10h14",
  },
  tabs: [
    {
      id: "calendario",
      label: "Calendario",
      title: "Turnos del mes",
      Screen: lazy(() => import("./ShiftCalendar")),
    },
  ],
};
```

`card` es su tarjeta en la entrada, que ve quien tiene más de una aplicación. `lazy` hace
que la pantalla se descargue recién al abrirla.

Si hace falta, la ficha también acepta:

| Campo | Para qué |
| --- | --- |
| `tabs[].roles` | Pestaña que solo ven algunos de los roles de la aplicación |
| `tabs[].Badge` | Aviso junto al nombre, como la cantidad de solicitudes |
| `tabs[].Gate` | Componente que decide si la pestaña se muestra |
| `routes` | Páginas interiores: `[{ path: "dia/:fecha", Screen }]` |
| `Provider` | Datos que comparten sus pantallas y el encabezado |
| `Frame` | Marco común a sus pestañas |
| `ExitGuard` | Pregunta antes de cerrar la sesión |
| `movedTabs` | Pestañas que cambiaron de lugar, para que sirvan los enlaces antiguos |

## 2. La pantalla

`src/apps/turnos/ShiftCalendar.jsx`

```jsx
import { useEffect, useState } from "react";
import { getMachineLabel } from "@/core/machines";
import { Empty } from "@/shared/Empty";
import { listShifts } from "./shifts";

export default function ShiftCalendar() {
  const [shifts, setShifts] = useState([]);
  useEffect(() => {
    listShifts().then(setShifts);
  }, []);

  if (!shifts.length) return <Empty title="Todavía no hay turnos" />;
  return (
    <ul className="card m-4 space-y-2">
      {shifts.map(({ id, fecha, maquina, detalle }) => (
        <li key={id}>
          {fecha} · {getMachineLabel(maquina)} · {detalle}
        </li>
      ))}
    </ul>
  );
}
```

## 3. La lista

`src/apps/index.js`

```js
import turnos from "./turnos";

export default [administracion, metricas, supervision, mantencion, turnos];
```

## 4. Sus datos

Copia `supabase/plantillas/aplicacion_nueva.sql` a `supabase/migraciones/`, cambia
`ejemplo` por `turnos` y ajusta las columnas y los permisos. Las tablas empiezan con el
nombre de la aplicación.

`src/apps/turnos/shifts.js`

```js
import { fetchAllInChunks, supabase } from "@/core/data";

export const listShifts = () =>
  fetchAllInChunks((from, to) =>
    supabase.from("turnos_registros").select("*").order("fecha").range(from, to),
  );
```

Para lo que ya existe, pídeselo a su dueño: `listUsers()` de `@/core/people`,
`listOrders()` o `changeOrder()` de `@/modules/ordenes`. No consultes esas tablas
directamente: así todas las aplicaciones respetan las mismas reglas.

Si sus cambios deben poder hacerse sin conexión, registra cómo se envían:

```js
registerMutations({ "guardar-turno": async (shift) => { /* enviar a Supabase */ } });
```

y usa `enqueueMutation("guardar-turno", shift)` cuando no haya red.

## 5. Comprobar

```bash
pnpm lint
pnpm test
```

Las pruebas de `tests/estructura` revisan la ficha, los límites y los permisos de las
tablas nuevas sin que haya que agregarles nada. Escribe aparte las de tu aplicación.

Aplica la migración en Supabase, con respaldo, antes de publicar la página.

## Quitar una aplicación

1. Saca su línea de `src/apps/index.js`.
2. Borra su carpeta y las pruebas que la nombran.
3. Si un módulo de `src/modules/` quedó sin uso, bórralo también.

Sus tablas quedan en la base de datos hasta que se decida borrarlas.
