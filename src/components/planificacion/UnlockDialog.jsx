/**
 * Quita el bloqueo por no mantención y reactiva sus pautas. Solo lo hace el
 * administrador: un supervisor lo pide aquí mismo y el administrador responde.
 */
import { useState } from "react";
import Modal, { ModalError, ModalFooter } from "@/components/Modal";
import { listMachinePlan, restoreOrder, saveMachinePlan } from "@/utils/APIdb";
import { formatDayNumeric, formatDayShort, formatISO } from "@/utils/dateRange";
import {
  cellKey,
  findCancelled,
  getMachineKey,
  getMachineLabel,
  getMachineRequests,
  getMachineStates,
  getPlanISO,
  getPlannedISO,
  getTitle,
  groupCells,
  isBlocked,
  splitCellKey,
} from "@/utils/maintenancePlan";
import { formatChileDate, formatChileISODate } from "@/utils/timezone";

const REASON = "Se quitó la anulación";

const formatMoment = (value) =>
  value
    ? ` el ${formatChileDate(new Date(value), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`
    : "";

/**
 * Con `cell` se abre una casilla bloqueada de la tabla; con `request`, la
 * solicitud de un supervisor.
 */
export default function UnlockDialog({ cell, request, days = [], machines = [], orders, plan, user, onClose, onDone }) {
  const isAdmin = user?.role === "admin";
  const { day, machine } = cell ?? {};
  const today = formatChileISODate();

  const [scope, setScope] = useState("one");
  const [excluded, setExcluded] = useState(() => new Set());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const key = cell ? cellKey(day, machine) : null;
  const label = cell ? getMachineLabel(machine) : "";
  const dayText = cell ? formatISO(day, { weekday: "long", day: "numeric", month: "long" }) : "";
  const pending = isAdmin ? null : plan.requests.pending.get(key);
  const rejected = isAdmin || !cell ? null : plan.requests.rejected.get(key);
  // Lo que un supervisor ya pidió, o ya pasó, no se vuelve a pedir.
  const canInclude = (d, m) =>
    isBlocked(plan, d, m) && (isAdmin || (d >= today && !plan.requests.pending.has(cellKey(d, m))));
  const canAsk = !isAdmin && !pending && day >= today;

  const sameMachine = days.filter((d) => canInclude(d, machine)).map((d) => cellKey(d, machine));
  const sameDay = machines.filter((m) => canInclude(day, m)).map((m) => cellKey(day, m));
  const scopes = [
    { id: "one", label: `Solo ${label} el ${dayText}`, keys: [key] },
    { id: "machine", label: `${label}, sus ${sameMachine.length} días bloqueados`, keys: sameMachine },
    { id: "day", label: `Las ${sameDay.length} máquinas bloqueadas el ${dayText}`, keys: sameDay },
  ].filter(({ id, keys }) => id === "one" || keys.length > 1);
  const keys = request?.keys ?? (scopes.find(({ id }) => id === scope) ?? scopes[0]).keys;
  const dates = keys.map((k) => splitCellKey(k).fecha).sort();

  const block = plan.changes.findLast((row) => cellKey(row.fecha, row.maquina) === (key ?? keys[0]) && row.estado === "sin");
  const cancelled = isAdmin ? findCancelled(orders, new Set(keys)) : [];
  const toRestore = cancelled.filter((order) => !excluded.has(order.code));

  const run = async (action) => {
    setBusy(true);
    setError("");
    try {
      onDone(await action());
    } catch (err) {
      setError(err?.message || "No se pudo guardar.");
      setBusy(false);
    }
  };

  // Otra persona pudo responder, pedir o desbloquear mientras esto estaba abierto.
  const checkTargets = async () => {
    const { changes } = await listMachinePlan({ from: dates[0], to: dates.at(-1) });
    const states = getMachineStates(changes);
    const asked = getMachineRequests(changes).pending;
    const isOpen = (k) => states.get(k) === "sin" && (isAdmin ? !request || asked.has(k) : !asked.has(k));
    if (!keys.every(isOpen)) {
      window.dispatchEvent(new Event("machine-plan:changed"));
      throw new Error(
        request
          ? "Otra persona ya respondió esta solicitud. Cierra la ventana para ver cómo quedó."
          : "Otra persona cambió esta anulación recién. Cierra la ventana para ver cómo quedó.",
      );
    }
  };
  const saveAll = (estado) =>
    saveMachinePlan(
      keys.map((k) => ({ ...splitCellKey(k), estado })),
      { reason: note.trim(), by: user },
    );

  const ask = () =>
    run(async () => {
      await checkTargets();
      await saveAll("solicitada");
      return "Solicitud enviada. La anulación sigue hasta que el administrador la apruebe.";
    });
  const reject = () =>
    run(async () => {
      await checkTargets();
      await saveAll("rechazada");
      return "Solicitud rechazada. La anulación se mantiene.";
    });

  const unlock = () =>
    run(async () => {
      await checkTargets();
      // Se fija ahora: al reactivar, las órdenes se vuelven a cargar y cambian.
      const withOrders = new Set(
        toRestore.filter(getPlannedISO).map((order) => cellKey(getPlanISO(order), getMachineKey(order))),
      );
      const count = toRestore.length;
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
        keys.map((k) => {
          const { fecha, maquina } = splitCellKey(k);
          const before = plan.changes.findLast(
            (row) => row.fecha === fecha && row.maquina === maquina && ["con", "quitada"].includes(row.estado),
          );
          const on = before?.estado === "con" || withOrders.has(k);
          return { fecha, maquina, estado: on ? "con" : "quitada" };
        }),
        { reason: [REASON, note.trim()].filter(Boolean).join(": "), by: user, unlock: true },
      );
      const [first] = groupCells(keys);
      return `${
        keys.length === 1
          ? `${getMachineLabel(first.machine)} quedó disponible el ${formatDayNumeric(first.days[0])}`
          : `${keys.length} casillas quedaron disponibles`
      }${count ? `, con ${count} ${count === 1 ? "pauta reactivada" : "pautas reactivadas"}` : ""}.`;
    });

  const canSubmit = isAdmin || canAsk;

  return (
    <Modal
      size="md"
      title={request ? "Solicitud para quitar la anulación" : "Máquina bloqueada por no mantención"}
      description={request ? undefined : `${label}, ${dayText}`}
      busy={busy}
      onClose={onClose}
      onSubmit={canSubmit ? (isAdmin ? unlock : ask) : undefined}
    >
      {request ? (
        <div className="space-y-1 rounded-lg bg-sunken p-3 text-sm">
          <ul className="max-h-32 overflow-y-auto">
            {groupCells(keys).map((group) => (
              <li key={group.machine}>
                <strong>{getMachineLabel(group.machine)}</strong>: {group.days.map(formatDayShort).join(", ")}
              </li>
            ))}
          </ul>
          <p className="break-words">
            {request.by || "Alguien sin registrar"} lo pidió{formatMoment(request.at)}: {request.reason || "sin motivo"}
          </p>
        </div>
      ) : null}
      {block ? (
        <p className="text-sm text-ink-2">
          La anuló {block.por_name || "alguien sin registrar"}
          {formatMoment(block.created_at)}
          {block.motivo ? `: ${block.motivo}` : ""}
        </p>
      ) : null}
      {pending ? (
        <p className="rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
          {pending.por_name || "Alguien"} ya pidió quitar la anulación{formatMoment(pending.created_at)}. Falta que el
          administrador responda.
        </p>
      ) : null}
      {rejected ? (
        <p className="rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
          {rejected.por_name || "El administrador"} rechazó la solicitud{formatMoment(rejected.created_at)}
          {rejected.motivo ? `: ${rejected.motivo}` : ""}
        </p>
      ) : null}
      {!isAdmin && !pending ? (
        <p className={canAsk ? "font-semibold" : "text-sm"}>
          {canAsk ? "Solo el administrador puede quitar la anulación. ¿Quieres pedírselo?" : "Este día ya pasó."}
        </p>
      ) : null}
      {isAdmin && !request ? <p className="font-semibold">¿Deseas quitar la anulación?</p> : null}

      {!request && canSubmit && scopes.length > 1 ? (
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

      {isAdmin && cancelled.length ? (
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
      ) : null}
      {isAdmin && !cancelled.length ? (
        <p className="muted">No hay pautas anuladas que reactivar. Solo se desbloquea la casilla.</p>
      ) : null}
      {dates[0] < today && toRestore.length ? (
        <p className="rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
          Hay días que ya pasaron: después de reactivar esas pautas, cámbiales la fecha.
        </p>
      ) : null}
      {request || canAsk ? (
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{request ? "Respuesta (opcional)" : "Motivo"}</span>
          <input
            type="text"
            className="input min-h-10 w-full py-1 text-sm"
            maxLength={150}
            required={canAsk}
            placeholder={request ? undefined : "Ej.: producción liberó la máquina"}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            disabled={busy}
          />
        </label>
      ) : null}
      <ModalError>{error}</ModalError>
      <ModalFooter>
        {request ? (
          <button type="button" className="btn text-bad-ink" onClick={reject} disabled={busy}>
            Rechazar
          </button>
        ) : (
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            {isAdmin ? "Dejar bloqueada" : canAsk ? "Volver" : "Cerrar"}
          </button>
        )}
        {canSubmit ? (
          <button type="submit" className="btn btn-primary" disabled={busy || (canAsk && !note.trim())}>
            {busy ? "Guardando…" : isAdmin ? "Quitar anulación" : "Pedir al administrador"}
          </button>
        ) : null}
      </ModalFooter>
    </Modal>
  );
}
