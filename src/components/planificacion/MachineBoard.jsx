/**
 * Máquinas con mantención, por día. Tocar una casilla la marca y se guarda sola.
 * Si ya tiene pautas se abre para cambiarlas, y si está bloqueada, para quitar
 * la anulación.
 */
import { useMemo } from "react";
import { formatDayNumeric, formatDayShort, isWeekend } from "@/utils/dateRange";
import { cellKey, getMachineKey, getMachineLabel, getPlannedISO, getStatus } from "@/utils/maintenancePlan";

const STATUS_TEXT = {
  pending: "Guardando…",
  saving: "Guardando…",
  saved: "Cambios guardados",
};

function Lock() {
  return (
    <svg aria-hidden="true" className="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

function Check() {
  return (
    <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="m5 13 4 4L19 7" />
    </svg>
  );
}

export default function MachineBoard({ days, machines, orders, plan, machineMarks, onNoMaintenance, onUnlock, onChange }) {
  const { marks, status, error, mark, save, discard, hasUnsaved } = machineMarks;

  const planned = useMemo(() => {
    const counts = new Map();
    for (const order of orders) {
      const day = getPlannedISO(order);
      if (!day || getStatus(order) === 3) continue;
      const key = cellKey(day, getMachineKey(order));
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
  }, [orders]);

  const getCell = (day, machine) => {
    const key = cellKey(day, machine);
    const count = planned.get(key) || 0;
    const saved = plan.states.get(key);
    const locked = !marks.has(key) && saved === "sin";
    // Con pautas planificadas la máquina se detiene, aunque nadie la haya marcado.
    const on = !locked && (count > 0 || (marks.get(key) ?? saved === "con"));
    return { key, count, locked, on };
  };

  const canEdit = plan.available && !plan.offline && !plan.loading;
  const hasWeekend = days.some(isWeekend);

  return (
    <section className="card p-0" aria-labelledby="machine-board-title">
      <div className="flex flex-wrap items-start justify-between gap-3 p-4">
        <div className="min-w-0 flex-1 basis-72">
          <h2 id="machine-board-title" className="text-base font-bold">
            Máquinas con mantención
          </h2>
          <p className="muted">
            Toca una casilla para marcarla; se guarda sola. Si ya tiene pautas, se abre para cambiar la
            máquina o el día.
          </p>
        </div>
        <button type="button" className="btn" onClick={() => onNoMaintenance({ days, machines: [] })}>
          Anular por no mantención
        </button>
      </div>

      {!plan.available ? (
        <p className="mx-4 mb-4 rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
          Para guardar las máquinas falta aplicar en el servidor la actualización de base de datos
          «plan_de_maquinas». Planificar y anular pautas funciona igual.
        </p>
      ) : null}
      {plan.offline ? (
        <p className="mx-4 mb-4 rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
          Sin conexión no se pueden ver ni cambiar las máquinas de estos días.
        </p>
      ) : null}
      {plan.error ? (
        <p role="alert" className="mx-4 mb-4 rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
          {plan.error}
        </p>
      ) : null}

      <div className="overflow-x-auto border-t border-line" aria-busy={plan.loading}>
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 border-b border-line bg-surface px-4 py-2 text-left font-medium text-ink-2">
                Máquina
              </th>
              {days.map((day) => (
                <th
                  key={day}
                  scope="col"
                  className={`border-b border-line px-1 py-2 whitespace-nowrap ${
                    isWeekend(day) ? "bg-weekend font-bold text-weekend-ink" : "font-medium"
                  }`}
                >
                  {formatDayShort(day)}
                </th>
              ))}
              <th scope="col" className="border-b border-line px-3 py-2">
                <span className="sr-only">Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {machines.map((machine) => {
              const cells = days.map((day) => getCell(day, machine));
              const open = cells.filter((cell) => !cell.locked);
              const allOn = open.length > 0 && open.every((cell) => cell.on);
              // Desmarcar no toca los días con pautas: esos se cambian uno a uno.
              const target = allOn ? open.filter((cell) => !cell.count) : open.filter((cell) => !cell.on);
              return (
                <tr key={machine}>
                  <th scope="row" className="sticky left-0 z-10 border-b border-line bg-surface px-4 py-1 text-left font-semibold whitespace-nowrap">
                    {getMachineLabel(machine)}
                  </th>
                  {days.map((day, index) => {
                    const { key, count, locked, on } = cells[index];
                    const name = `${getMachineLabel(machine)}, ${formatDayNumeric(day)}`;
                    const opens = locked || (on && count > 0);
                    return (
                      <td key={day} className={`border-b border-line p-1 ${isWeekend(day) ? "bg-weekend" : ""}`}>
                        <button
                          type="button"
                          aria-pressed={locked ? undefined : on}
                          aria-haspopup={opens ? "dialog" : undefined}
                          aria-label={
                            locked
                              ? `${name}: bloqueada por no mantención. Quitar la anulación`
                              : `${name}: ${on ? "con mantención" : "sin marcar"}, ${count} planificadas${opens ? ". Cambiar" : ""}`
                          }
                          title={locked ? "Bloqueada por no mantención. Toca para quitar la anulación" : opens ? "Cambiar la máquina o el día" : undefined}
                          disabled={!canEdit}
                          onClick={() => {
                            if (locked) onUnlock({ day, machine });
                            else if (opens) onChange({ day, machine });
                            else mark([key], !on);
                          }}
                          className={`flex h-11 w-full min-w-15 cursor-pointer items-center justify-center rounded-md border text-sm font-semibold tabular-nums disabled:cursor-not-allowed ${
                            locked
                              ? "flex-col border-dashed border-bad bg-bad-soft text-xs leading-tight text-bad-ink hover:border-solid"
                              : on
                                ? "gap-1 border-transparent bg-accent text-white hover:bg-accent-hover"
                                : "gap-1 border-line bg-surface text-ink-2 hover:bg-hover"
                          }`}
                        >
                          {locked ? <Lock /> : on ? <Check /> : null}
                          {locked ? "Anulada" : count || ""}
                        </button>
                      </td>
                    );
                  })}
                  <td className="border-b border-line px-3 py-1 whitespace-nowrap">
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      disabled={!canEdit || !target.length}
                      title={allOn && !target.length ? "Todos los días tienen pautas: cámbialos uno a uno" : undefined}
                      onClick={() => mark(target.map((cell) => cell.key), !allOn)}
                    >
                      {allOn ? "Desmarcar" : "Marcar todo"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost text-bad-ink"
                      aria-label={`Anular ${getMachineLabel(machine)} por no mantención`}
                      onClick={() => onNoMaintenance({ days, machines: [machine] })}
                    >
                      Anular
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="sticky left-0 z-10 bg-surface px-4 py-1 text-left font-normal text-ink-2">
                Todas
              </th>
              {days.map((day) => (
                <td key={day} className={`p-1 ${isWeekend(day) ? "bg-weekend" : ""}`}>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost w-full px-1 text-bad-ink"
                    aria-label={`Anular el ${formatDayNumeric(day)} por no mantención`}
                    onClick={() => onNoMaintenance({ days: [day], machines })}
                  >
                    Anular
                  </button>
                </td>
              ))}
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-3 text-xs text-ink-2">
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-3 rounded-sm bg-accent" /> Con mantención y sus pautas
        </span>
        <span className="flex items-center gap-1.5 text-bad-ink">
          <Lock /> Bloqueada por no mantención
        </span>
        {hasWeekend ? (
          <span className="flex items-center gap-1.5 text-weekend-ink">
            <span aria-hidden="true" className="size-3 rounded-sm border border-weekend-ink bg-weekend" /> Sábado y
            domingo: horario especial
          </span>
        ) : null}
        <span role="status" className="ml-auto font-medium">
          {plan.loading ? "Cargando…" : (STATUS_TEXT[status] ?? "")}
        </span>
      </div>
      {error ? (
        <div role="alert" className="mx-4 mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
          <p className="min-w-0">{error}</p>
          {hasUnsaved ? (
            <div className="flex gap-2">
              <button type="button" className="btn btn-sm" onClick={discard}>
                Descartar
              </button>
              <button type="button" className="btn btn-sm" onClick={save}>
                Reintentar
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-sm" onClick={discard}>
              Cerrar
            </button>
          )}
        </div>
      ) : null}
    </section>
  );
}
