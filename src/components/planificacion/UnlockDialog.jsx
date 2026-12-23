/** Quita el bloqueo por no mantención de una casilla y reactiva sus pautas. */
import { useState } from "react";
import Modal, { ModalError, ModalFooter } from "@/components/Modal";
import { restoreOrder, saveMachinePlan } from "@/utils/APIdb";
import { formatDayNumeric, formatISO } from "@/utils/dateRange";
import {
  cellKey,
  findCancelled,
  getMachineKey,
  getMachineLabel,
  getPlanISO,
  getPlannedISO,
  getTitle,
  isBlocked,
  splitCellKey,
} from "@/utils/maintenancePlan";
import { formatChileDate, formatChileISODate } from "@/utils/timezone";

const REASON = "Se quitó la anulación";

export default function UnlockDialog({ cell, days, machines, orders, plan, user, onClose, onDone }) {
  const { day, machine } = cell;
  const label = getMachineLabel(machine);
  const dayText = formatISO(day, { weekday: "long", day: "numeric", month: "long" });

  const [scope, setScope] = useState("one");
  const [excluded, setExcluded] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const key = cellKey(day, machine);
  const sameMachine = days.filter((d) => isBlocked(plan, d, machine)).map((d) => cellKey(d, machine));
  const sameDay = machines.filter((m) => isBlocked(plan, day, m)).map((m) => cellKey(day, m));
  const scopes = [
    { id: "one", label: `Solo ${label} el ${dayText}`, keys: [key] },
    { id: "machine", label: `${label}, sus ${sameMachine.length} días bloqueados`, keys: sameMachine },
    { id: "day", label: `Las ${sameDay.length} máquinas bloqueadas el ${dayText}`, keys: sameDay },
  ].filter(({ id, keys }) => id === "one" || keys.length > 1);
  const { keys } = scopes.find(({ id }) => id === scope) ?? scopes[0];

  const block = plan.changes.findLast(
    (row) => row.fecha === day && row.maquina === machine && row.estado === "sin",
  );
  const cancelled = findCancelled(orders, new Set(keys));
  const toRestore = cancelled.filter((order) => !excluded.has(order.code));
  const isPast = keys.some((k) => splitCellKey(k).fecha < formatChileISODate());

  const save = async () => {
    setBusy(true);
    setError("");
    // Se fija ahora: al reactivar, las órdenes se vuelven a cargar y cambian.
    const targets = [...keys];
    const withOrders = new Set(
      toRestore.filter(getPlannedISO).map((order) => cellKey(getPlanISO(order), getMachineKey(order))),
    );
    const count = toRestore.length;
    try {
      let failed = 0;
      let firstError = "";
      for (const order of toRestore) {
        try {
          await restoreOrder(order.code, { reason: REASON, by: user });
        } catch (err) {
          failed += 1;
          firstError ||= err?.message;
        }
      }
      if (failed) {
        throw new Error(
          `${failed} de ${count} ${count === 1 ? "pauta no se reactivó" : "pautas no se reactivaron"}: ${firstError}`,
        );
      }
      // La máquina vuelve a como estaba antes de bloquearla.
      await saveMachinePlan(
        targets.map((k) => {
          const { fecha, maquina } = splitCellKey(k);
          const before = plan.changes.findLast(
            (row) => row.fecha === fecha && row.maquina === maquina && row.estado !== "sin",
          );
          const on = before?.estado === "con" || withOrders.has(k);
          return { fecha, maquina, estado: on ? "con" : "quitada" };
        }),
        { reason: REASON, by: user },
      );
      onDone(
        `${targets.length === 1 ? `${label} quedó disponible el ${formatDayNumeric(day)}` : `${targets.length} casillas quedaron disponibles`}${
          count ? `, con ${count} ${count === 1 ? "pauta reactivada" : "pautas reactivadas"}` : ""
        }.`,
      );
    } catch (err) {
      setError(err?.message || "No se pudo quitar la anulación.");
      setBusy(false);
    }
  };

  return (
    <Modal
      size="md"
      title="Máquina bloqueada por no mantención"
      description={`${label}, ${dayText}`}
      busy={busy}
      onClose={onClose}
      onSubmit={save}
    >
      {block ? (
        <p className="text-sm text-ink-2">
          La anuló {block.por_name || "alguien sin registrar"}
          {block.created_at
            ? ` el ${formatChileDate(new Date(block.created_at), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`
            : ""}
          {block.motivo ? `: ${block.motivo}` : ""}
        </p>
      ) : null}
      <p className="font-semibold">¿Deseas quitar la anulación?</p>

      {scopes.length > 1 ? (
        <fieldset disabled={busy} className="space-y-1">
          <legend className="sr-only">Qué desbloquear</legend>
          {scopes.map(({ id, label: text }) => (
            <label key={id} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm hover:bg-hover">
              <input
                type="radio"
                name="unlock-scope"
                className="size-5 shrink-0"
                checked={scope === id}
                onChange={() => setScope(id)}
              />
              {text}
            </label>
          ))}
        </fieldset>
      ) : null}

      {cancelled.length ? (
        <fieldset disabled={busy}>
          <legend className="text-sm font-semibold">Pautas que se vuelven a activar</legend>
          <ul className="mt-2 max-h-56 divide-y divide-line overflow-y-auto rounded-lg border border-line">
            {cancelled.map((order) => (
              <li key={order.code}>
                <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm hover:bg-hover">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-5 shrink-0"
                    checked={!excluded.has(order.code)}
                    onChange={() =>
                      setExcluded((prev) => {
                        const next = new Set(prev);
                        if (!next.delete(order.code)) next.add(order.code);
                        return next;
                      })
                    }
                  />
                  <span className="min-w-0">
                    <span className="font-semibold tabular-nums">{order.code}</span> {getTitle(order)}
                    <span className="block text-xs text-ink-2">
                      {getPlannedISO(order)
                        ? `${formatDayNumeric(getPlannedISO(order))} con ${order.info.asignado_a_name || "sin nombre"}`
                        : "Vuelve a la lista por planificar"}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : (
        <p className="muted">No hay pautas anuladas que reactivar. Solo se desbloquea la casilla.</p>
      )}
      {isPast && toRestore.length ? (
        <p className="rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
          Hay días que ya pasaron: después de reactivar esas pautas, cámbiales la fecha.
        </p>
      ) : null}
      <ModalError>{error}</ModalError>
      <ModalFooter>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Dejar bloqueada
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Quitando…" : "Quitar anulación"}
        </button>
      </ModalFooter>
    </Modal>
  );
}
