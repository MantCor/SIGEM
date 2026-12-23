/** Barras que comparten Órdenes (administración) y Revisión (supervisores). */

const ordersText = (count) => `${count} ${count === 1 ? "orden" : "órdenes"}`;

/** Estados de las órdenes. `tabs`: { id, label, count, pending }. */
export function StatusTabs({ tabs, value, onChange }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Estado de las órdenes">
      {tabs.map(({ id, label, count, pending }) => (
        <button key={id} type="button" className="chip" aria-pressed={value === id} onClick={() => onChange(id)}>
          {label} <span className="tabular-nums">{count}</span>
          {pending ? <span className="font-normal"> · {pending} sin revisar</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Resultado de una acción. Se queda hasta cerrarlo. */
export function ReviewMessage({ message, onClose }) {
  if (!message) return null;
  const good = message.type === "success";
  return (
    <div
      role={good ? "status" : "alert"}
      className={`flex items-start justify-between gap-3 rounded-lg p-3 text-sm ${
        good ? "bg-ok-soft text-ok-ink" : "bg-warn-soft text-warn-ink"
      }`}
    >
      <p className="min-w-0 py-1">{message.text}</p>
      <button type="button" className="btn btn-sm" onClick={onClose}>
        Cerrar
      </button>
    </div>
  );
}

/**
 * Qué órdenes se ven y cuáles entran al lote.
 * `filter` es opcional: { value, onChange, without, with }.
 */
export function ReviewToolbar({ filter, total, selected, onSelectWithout, onSelectAll, onClear, actionLabel, onAction }) {
  return (
    <div className="card space-y-3">
      {filter ? (
        <div className="max-w-full overflow-x-auto">
          <div className="segmented" role="group" aria-label="Comentarios">
            {[
              ["all", `Todas (${filter.without + filter.with})`],
              ["no_comments", `Sin comentarios (${filter.without})`],
              ["has_comments", `Con comentarios (${filter.with})`],
            ].map(([id, label]) => (
              <button key={id} type="button" aria-pressed={filter.value === id} onClick={() => filter.onChange(id)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {filter ? (
            <button type="button" className="btn btn-sm" disabled={!filter.without} onClick={onSelectWithout}>
              Marcar las sin comentarios
            </button>
          ) : null}
          <button type="button" className="btn btn-sm" disabled={!total} onClick={onSelectAll}>
            Marcar todas ({total})
          </button>
          {selected ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={onClear}>
              Desmarcar
            </button>
          ) : null}
        </div>
        <button type="button" className="btn btn-primary max-sm:w-full" disabled={!selected} onClick={onAction}>
          {selected ? `${actionLabel} ${ordersText(selected)}` : `${actionLabel} las marcadas`}
        </button>
      </div>
    </div>
  );
}
