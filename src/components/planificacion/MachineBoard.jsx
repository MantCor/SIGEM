/**
 * Máquinas con mantención, por día. Se marcan o desmarcan varias casillas y se
 * guardan juntas; el servidor conserva cada cambio como historial.
 */
import { useMemo, useState } from "react";
import { saveMachinePlan } from "@/utils/APIdb";
import { formatDayNumeric, formatDayShort } from "@/utils/dateRange";
import { cellKey, getMachineKey, getMachineLabel, getPlannedISO, getStatus } from "@/utils/maintenancePlan";

export default function MachineBoard({ days, machines, orders, plan, user, onNoMaintenance, onDone }) {
  const [draft, setDraft] = useState({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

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

  const isOn = (key) => draft[key] ?? plan.states.get(key) === "con";
  const pending = Object.keys(draft).filter(
    (key) => days.includes(key.split("|")[0]) && draft[key] !== (plan.states.get(key) === "con"),
  );
  const leftWithOrders = pending.filter((key) => !draft[key] && planned.get(key));

  const setCells = (keys, value) =>
    setDraft((prev) => ({ ...prev, ...Object.fromEntries(keys.map((key) => [key, value])) }));

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await saveMachinePlan(
        pending.map((key) => {
          const [fecha, maquina] = key.split("|");
          return { fecha, maquina, estado: draft[key] ? "con" : "quitada" };
        }),
        { reason: reason.trim(), by: user },
      );
      setDraft({});
      setReason("");
      onDone(
        pending.length === 1 ? "Se guardó 1 cambio." : `Se guardaron ${pending.length} cambios.`,
      );
    } catch (err) {
      setError(err?.message || "No se pudieron guardar las máquinas.");
    } finally {
      setBusy(false);
    }
  };

  const canEdit = plan.available && !plan.offline;

  return (
    <section className="card p-0" aria-labelledby="machine-board-title">
      <div className="flex flex-wrap items-start justify-between gap-3 p-4">
        <div className="min-w-0 flex-1 basis-72">
          <h2 id="machine-board-title" className="text-base font-bold">
            Máquinas con mantención
          </h2>
          <p className="muted">
            Marca los días en que cada máquina se detiene para mantención. El número indica las pautas
            ya planificadas.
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

      <div className="overflow-x-auto border-t border-line">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 border-b border-line bg-surface px-4 py-2 text-left font-medium text-ink-2">
                Máquina
              </th>
              {days.map((day) => (
                <th key={day} scope="col" className="border-b border-line px-1 py-2 font-medium whitespace-nowrap">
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
              const keys = days.map((day) => cellKey(day, machine));
              const allOn = keys.every(isOn);
              return (
                <tr key={machine}>
                  <th scope="row" className="sticky left-0 z-10 border-b border-line bg-surface px-4 py-1 text-left font-semibold whitespace-nowrap">
                    {getMachineLabel(machine)}
                  </th>
                  {days.map((day) => {
                    const key = cellKey(day, machine);
                    const on = isOn(key);
                    const cancelled = !on && !(key in draft) && plan.states.get(key) === "sin";
                    const count = planned.get(key) || 0;
                    const state = on ? "con mantención" : cancelled ? "sin mantención" : "sin marcar";
                    return (
                      <td key={day} className="border-b border-line p-1">
                        <button
                          type="button"
                          aria-pressed={on}
                          aria-label={`${getMachineLabel(machine)}, ${formatDayNumeric(day)}: ${state}, ${count} planificadas`}
                          disabled={!canEdit || busy}
                          onClick={() => setCells([key], !on)}
                          className={`flex h-10 w-full min-w-14 cursor-pointer items-center justify-center gap-1 rounded-md border text-sm font-semibold tabular-nums disabled:cursor-not-allowed ${
                            on
                              ? "border-transparent bg-accent text-white"
                              : cancelled
                                ? "border-line bg-hover text-xs font-medium text-ink-2"
                                : "border-line text-ink-2 hover:bg-hover"
                          }`}
                        >
                          {on ? (
                            <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                              <path d="m5 13 4 4L19 7" />
                            </svg>
                          ) : null}
                          {cancelled ? "Anulada" : count || ""}
                        </button>
                      </td>
                    );
                  })}
                  <td className="border-b border-line px-3 py-1 whitespace-nowrap">
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      disabled={!canEdit || busy}
                      onClick={() => setCells(keys, !allOn)}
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
                <td key={day} className="p-1">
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

      {pending.length ? (
        <div className="flex flex-wrap items-center gap-2 p-4">
          <p className="text-sm font-semibold" role="status">
            {pending.length} {pending.length === 1 ? "cambio" : "cambios"} sin guardar
          </p>
          <input
            type="text"
            className="input min-h-10 min-w-48 flex-1 py-1 text-sm"
            aria-label="Motivo del cambio (opcional)"
            placeholder="Motivo del cambio (opcional)"
            maxLength={200}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            disabled={busy}
          />
          <button type="button" className="btn" onClick={() => setDraft({})} disabled={busy}>
            Descartar
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? "Guardando…" : "Guardar máquinas"}
          </button>
          {leftWithOrders.length ? (
            <p className="basis-full text-sm text-warn-ink">
              Vas a desmarcar días con pautas planificadas. Seguirán planificadas: para anularlas usa
              «Anular».
            </p>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mx-4 mb-4 rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
          {error}
        </p>
      ) : null}
    </section>
  );
}
