# Arquitectura

SIGEM es un **monolito modular**: se instala y se publica como una sola página, con una
sola base de datos, pero por dentro cada parte tiene su carpeta, su puerta de entrada y
sus límites.

Se eligió así porque las aplicaciones que vienen comparten personas, máquinas y órdenes.
Separarlas en servicios obligaría a copiar esos datos y a mantener varios servidores. Si
algún día una necesita vivir aparte, ya está en su carpeta y se puede sacar.

## Las capas

```mermaid
flowchart TD
  pagina[App.jsx] --> apps
  pagina --> shell[core/shell: marco de la página]
  subgraph apps [apps: lo que abre cada persona]
    administracion
    metricas
    supervision
    mantencion
  end
  subgraph modules [modules: lo que comparten varias aplicaciones]
    planificacion --> ordenes
    revision --> ordenes
    indicadores --> ordenes
  end
  subgraph core [core: la base]
    session --> people
    people --> data
    machines
  end
  apps --> modules
  modules --> core
  shell --> session
```

| Carpeta | De qué se ocupa |
| --- | --- |
| `core/data` | Conexión con Supabase, datos guardados en el equipo y cola de cambios sin conexión |
| `core/machines` | Máquinas y servicios de la planta |
| `core/people` | Personas, roles y especialidades, y qué puede ver cada quien |
| `core/session` | Inicio de sesión |
| `core/shell` | Encabezado, entrada, direcciones y tema. No conoce a ninguna aplicación |
| `modules/ordenes` | Leer, cambiar, cargar y vencer órdenes |
| `modules/planificacion` | Días con mantención de cada máquina, planificar pautas y solicitudes |
| `modules/revision` | Checklist y aprobaciones |
| `modules/indicadores` | Cálculos y gráficos |

## Las reglas

Las comprueba `tests/estructura/limites.test.js` en cada `pnpm test`. Si alguien cruza un
límite, la prueba falla y dice qué archivo fue.

1. **Se depende solo hacia abajo**: aplicaciones → módulos → núcleo → compartido, sin
   círculos.
2. **Una aplicación no usa a otra.** Lo que necesitan dos va a un módulo. Por eso se puede
   quitar cualquiera.
3. **A una carpeta se entra por su puerta.** Desde fuera solo se importa:
   - `index.js`: lo que ofrece;
   - `ui.js`: componentes grandes, para usarlos solo desde pantallas;
   - `rules.js`: reglas que no necesitan servidor ni pantalla.
4. **Cada tabla tiene un dueño.** Solo él la lee y la escribe; los demás se lo piden.
5. **Al entrar no se descarga ninguna pantalla**, ni los generadores de PDF.

## Datos

| Tabla | Dueño |
| --- | --- |
| `usuarios`, `roles`, `especialidades` | `core/people` |
| `orders` | `modules/ordenes` |
| `plan_maquinas` | `modules/planificacion` |
| `<aplicacion>_…` | la aplicación que la creó |

La seguridad está en el servidor, no en la página: que una pestaña no aparezca es una
comodidad. Lo que protege son los permisos por fila de PostgreSQL (RLS), que usan las
funciones `sigem_vista()`, `sigem_es_admin()` y `sigem_maquinas_propias()`.
`tests/estructura/base-de-datos.test.js` revisa que ninguna tabla nueva quede abierta.

### Sin conexión

Cada módulo registra con `registerMutations()` cómo se envían sus cambios. Si no hay red,
`enqueueMutation()` los guarda en el equipo y `core/data` los envía en orden al volver. Lo
que el servidor rechaza queda a la vista, con el motivo; nunca se descarta en silencio.

Un módulo avisa a los demás con eventos (`orders:changed`, `users:changed`,
`machine-plan:changed`), así no tienen que conocerse.

## Patrones que se usan, y para qué

- **Ficha de aplicación** (`apps/*/index.jsx`): el marco lee una lista y arma direcciones,
  pestañas y tarjetas. Agregar una aplicación no obliga a tocar el marco.
- **Puerta de entrada** (`index.js`): se puede reordenar una carpeta por dentro sin romper
  a quien la usa.
- **Registro de cambios sin conexión**: la cola no conoce las órdenes ni a las personas.
- **Avisos por eventos**: quien cambia algo no necesita saber a quién le importa.

No hay más capas que esas. Si una pieza nueva no resuelve un problema de hoy, no va.

## Pruebas

| Carpeta | Qué comprueba |
| --- | --- |
| `tests/comportamiento` | Qué responde y qué pide al servidor cada operación, por rol, con y sin conexión. Los resultados se grabaron antes de separar los módulos: si cambian, cambió cómo funciona SIGEM |
| `tests/estructura` | Límites, fichas, cola sin conexión y permisos de la base de datos |
| `tests/comparar` | En un navegador: compara dos versiones pantalla por pantalla, y los casos borde de la descarga. Se ejecutan a mano; cada archivo explica cómo |
| `tests/estres` | Tiempos con muchas órdenes y varias personas. También a mano |
