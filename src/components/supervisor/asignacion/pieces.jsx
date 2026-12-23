/** Partes que comparten Asignar y Reasignar. */
import { hoursText, ordersText } from "@/utils/assignableOrders";
import { useSpecialities } from "@/utils/specialities";

/** Para quien supervisa sin tener una especialidad propia. */
export function SpecialityPicker({ value, onChange, disabled }) {
  const specialities = useSpecialities();
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">Especialidad</span>
      <select
        className="input min-h-10 w-full"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
      >
        {specialities.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function LoadError({ message, onRetry }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
      <p className="min-w-0">{message}</p>
      <button type="button" className="btn btn-sm" onClick={onRetry}>
        Reintentar
      </button>
    </div>
  );
}

/** Aviso del resultado: se queda hasta cerrarlo o hacer otra cosa. */
export function Notice({ error, success, onClose }) {
  if (!error && !success) return null;
  return (
    <div className="space-y-2">
      {success ? (
        <div role="status" className="flex items-start justify-between gap-2 rounded-lg bg-ok-soft p-3 text-sm text-ok-ink">
          <p className="min-w-0 py-1">{success}</p>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Cerrar
          </button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Empty({ title, children }) {
  return (
    <div className="card px-4 py-10 text-center text-sm">
      <p className="text-base font-semibold">{title}</p>
      {children ? <div className="mx-auto mt-1 max-w-md text-ink-2">{children}</div> : null}
    </div>
  );
}

export function Pager({ page, pages, onChange }) {
  if (pages <= 1) return null;
  return (
    <nav className="flex items-center justify-center gap-3 text-sm" aria-label="Páginas de órdenes">
      <button type="button" className="btn" disabled={page === 0} onClick={() => onChange(page - 1)}>
        Anterior
      </button>
      <span className="tabular-nums">
        {page + 1} de {pages}
      </span>
      <button type="button" className="btn" disabled={page >= pages - 1} onClick={() => onChange(page + 1)}>
        Siguiente
      </button>
    </nav>
  );
}

/** Botones para marcar muchas órdenes de una vez. */
export function SelectionButtons({ list }) {
  const { allCodes, pageCodes, urgentCodes, selected, select } = list;
  const has = (codes) => codes.every((code) => selected.includes(code));
  const add = (codes) => select([...new Set([...selected, ...codes])]);
  return (
    <div className="flex flex-wrap gap-1">
      {selected.length ? (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => select([])}>
          Desmarcar
        </button>
      ) : null}
      {urgentCodes.length && urgentCodes.length < allCodes.length && !has(urgentCodes) ? (
        <button type="button" className="btn btn-sm" onClick={() => add(urgentCodes)}>
          Marcar urgentes ({urgentCodes.length})
        </button>
      ) : null}
      {allCodes.length > pageCodes.length && !has(pageCodes) ? (
        <button type="button" className="btn btn-sm" onClick={() => add(pageCodes)}>
          Marcar esta página
        </button>
      ) : null}
      {has(allCodes) ? null : (
        <button type="button" className="btn btn-sm" onClick={() => add(allCodes)}>
          Marcar todas ({allCodes.length})
        </button>
      )}
    </div>
  );
}

// Horas asignadas a una persona. La barra se llena con una jornada de 8 horas.
const WORKDAY = 8;
const getLoad = (hours) => {
  if (hours > 12) return { label: "Carga alta", tag: "bg-bad-soft text-bad-ink", bar: "bg-bad" };
  if (hours > 5) return { label: "Carga media", tag: "bg-warn-soft text-warn-ink", bar: "bg-warn" };
  if (hours > 0) return { label: "Carga baja", tag: "bg-accent-soft text-accent-ink", bar: "bg-accent-ink" };
  return { label: "Disponible", tag: "bg-ok-soft text-ok-ink", bar: "bg-ok" };
};

/**
 * Carga de cada mantenedor. Al pulsar a alguien se elige.
 * `people`: { code, name, count, hours, overdue, nearDue }
 */
export function MaintainerList({ people, scope, getMark, onPick, empty, children }) {
  const count = people.reduce((sum, person) => sum + person.count, 0);
  const hours = people.reduce((sum, person) => sum + person.hours, 0);
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Carga de trabajo</h2>
          <p className="muted">
            {ordersText(count)}, {hoursText(hours)}
            {scope ? ` en ${scope}` : ""}
          </p>
        </div>
        {children}
      </div>
      {people.length ? (
        <ul className="space-y-1.5">
          {people.map((person) => {
            const mark = getMark(person.code);
            const load = getLoad(person.hours);
            return (
              <li key={person.code}>
                <button
                  type="button"
                  aria-pressed={Boolean(mark)}
                  onClick={() => onPick(person)}
                  className={`w-full cursor-pointer rounded-lg border p-2.5 text-left text-sm transition-colors ${
                    mark ? "border-accent-ink bg-accent-soft" : "border-line bg-surface hover:bg-hover"
                  }`}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0 font-semibold break-words">
                      {person.name}
                      {mark ? <span className="font-normal text-accent-ink"> · {mark}</span> : null}
                    </span>
                    <span className={`tag ${load.tag}`}>{load.label}</span>
                  </span>
                  <span className="mt-0.5 block text-ink-2">
                    {ordersText(person.count)} · {hoursText(person.hours)}
                    {person.overdue ? (
                      <span className="text-bad-ink">
                        {" "}
                        · {person.overdue} {person.overdue === 1 ? "vencida" : "vencidas"}
                      </span>
                    ) : null}
                    {person.nearDue ? <span className="text-warn-ink"> · {person.nearDue} por vencer</span> : null}
                  </span>
                  <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-hover" aria-hidden="true">
                    <span
                      className={`block h-full rounded-full ${load.bar}`}
                      style={{ width: `${Math.min(100, (person.hours / WORKDAY) * 100)}%` }}
                    />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rounded-lg bg-sunken p-3 text-sm text-ink-2">{empty}</p>
      )}
    </section>
  );
}

/** En el teléfono, la acción queda abajo y a la vista mientras se marcan órdenes. */
export function SelectionBar({ count, children }) {
  if (!count) return null;
  return (
    <div className="sticky bottom-0 z-10 -mx-1 flex items-center justify-between gap-3 border-t border-line bg-surface p-3 text-sm lg:hidden">
      <span className="font-medium">
        {count} {count === 1 ? "marcada" : "marcadas"}
      </span>
      {children}
    </div>
  );
}
