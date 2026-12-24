/** Historial del plan: cambios de máquinas y de órdenes de los días elegidos. */
import { useState, useMemo } from "react";
import { formatChileDate } from "@/shared/timezone";
import { formatDayNumeric } from "@/shared/dateRange";
import { getMachineLabel } from "@/core/machines";
import { getTitle } from "@/modules/ordenes";
import { cellKey, listOrderChanges } from "./maintenancePlan";
import { restoreOrder } from "./planOrders";

const PAGE = 50;
const MACHINE_ACTIONS = {
  con: "Con mantención",
  sin: "Sin mantención",
  quitada: "Mantención desmarcada",
};
// Lo que se pidió depende de cómo estaba la máquina en ese momento.
const REQUEST_ACTIONS = {
  solicitada: { sin: "Pidió quitar la anulación", con: "Pidió anular por no mantención" },
  rechazada: { sin: "Solicitud rechazada, sigue anulada", con: "Solicitud rechazada, sigue con mantención" },
};
const FILTERS = { all: "Todo", orders: "Órdenes", machines: "Máquinas" };

const formatMoment = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Sin fecha"
    : formatChileDate(date, {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
};

export default function PlanHistory({ orders, plan, user, onDone }) {
  const [filter, setFilter] = useState("all");
  const [limit, setLimit] = useState(PAGE);
  const [busyCode, setBusyCode] = useState(null);
  const [error, setError] = useState("");

  const changes = useMemo(() => {
    // Los cambios guardados juntos se muestran en una sola línea.
    const groups = new Map();
    const states = new Map();
    for (const row of plan.changes) {
      const cell = cellKey(row.fecha, row.maquina);
      if (MACHINE_ACTIONS[row.estado]) states.set(cell, row.estado);
      const label =
        MACHINE_ACTIONS[row.estado] ??
        REQUEST_ACTIONS[row.estado]?.[states.get(cell) === "sin" ? "sin" : "con"];
      const at = row.created_at || "";
      const key = [at, label, row.motivo, row.por_code, row.maquina].join("|");
      const group = groups.get(key) ?? { ...row, id: `m-${row.id}`, label, at, days: [], isMachine: true };
      group.days.push(row.fecha);
      groups.set(key, group);
    }
    return [...groups.values(), ...listOrderChanges(orders)].sort(
      (a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0),
    );
  }, [orders, plan.changes]);

  const visible = changes.filter(
    (change) => filter === "all" || (filter === "machines") === Boolean(change.isMachine),
  );

  const restore = async (order) => {
    setBusyCode(order.code);
    setError("");
    try {
      await restoreOrder(order.code, { by: user });
      onDone(`La orden ${order.code} volvió a estar activa.`);
    } catch (err) {
      setError(err?.message || "No se pudo reactivar la orden.");
    } finally {
      setBusyCode(null);
    }
  };

  return (
    <section className="card p-0" aria-labelledby="history-title">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 id="history-title" className="text-base font-bold">
            Historial de cambios
          </h2>
          <p className="muted">Quién planificó, movió o anuló algo en los días elegidos.</p>
        </div>
        <div className="segmented">
          {Object.entries(FILTERS).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {error ? (
        <p role="alert" className="mx-4 mb-4 rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
          {error}
        </p>
      ) : null}
      {visible.length === 0 ? (
        <p className="border-t border-line p-8 text-center text-sm text-ink-2">
          No hay cambios registrados para estos días.
        </p>
      ) : (
        <ol className="divide-y divide-line border-t border-line">
          {visible.slice(0, limit).map((change) => (
            <li key={change.id} className="grid gap-x-5 gap-y-1 px-4 py-3 text-sm sm:grid-cols-[11rem_minmax(0,1fr)_auto]">
              <p className="text-ink-2 tabular-nums">
                {formatMoment(change.at)}
                <span className="block">
                  {(change.isMachine ? change.por_name : change.by) || "Sin registro de autor"}
                </span>
              </p>
              <div className="min-w-0">
                {change.isMachine ? (
                  <p>
                    <strong>{change.label}</strong>: {getMachineLabel(change.maquina)},{" "}
                    {change.days.sort().map(formatDayNumeric).join(", ")}
                  </p>
                ) : (
                  <p>
                    <strong>{change.action}</strong>
                    {change.extra && change.action === "Planificada" ? " como trabajo extra" : ""}: orden{" "}
                    <span className="tabular-nums">{change.order.code}</span> {getTitle(change.order)}
                    {change.isRelease ? null : (
                      <span className="text-ink-2">
                        {change.date ? `, ${formatDayNumeric(change.date)}` : ""}
                        {change.person ? ` con ${change.person}` : ", sin responsable"}
                      </span>
                    )}
                  </p>
                )}
                {change.isMachine ? (
                  change.motivo ? <p className="text-ink-2">Motivo: {change.motivo}</p> : null
                ) : change.reason ? (
                  <p className="text-ink-2">
                    Motivo: {change.reason.replace("NO MANTENCION", "No mantención")}
                  </p>
                ) : null}
              </div>
              {change.isLastCancel && user?.role === "admin" ? (
                <button
                  type="button"
                  className="btn btn-sm self-start text-sm"
                  disabled={busyCode !== null}
                  aria-label={`Reactivar la orden ${change.order.code}`}
                  onClick={() => restore(change.order)}
                >
                  {busyCode === change.order.code ? "Reactivando…" : "Reactivar"}
                </button>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {visible.length > limit ? (
        <div className="border-t border-line p-3 text-center">
          <button type="button" className="btn" onClick={() => setLimit((n) => n + PAGE)}>
            Mostrar más ({visible.length - limit} restantes)
          </button>
        </div>
      ) : null}
    </section>
  );
}
