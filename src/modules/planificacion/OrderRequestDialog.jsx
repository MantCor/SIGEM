/** ADMIN: responde la solicitud de anular unas pautas o cambiarles el día. */
import { useState } from "react";
import { formatChileISODate } from "@/shared/timezone";
import { formatDayNumeric } from "@/shared/dateRange";
import Modal, { ModalError, ModalFooter } from "@/shared/Modal";
import { getMachineLabel } from "@/core/machines";
import { getMachineKey, getTitle, getPlannedISO, hasStarted } from "@/modules/ordenes";
import { planOrders, cancelOrders } from "./planOrders";
import { listMachinePlan, saveMachinePlan } from "./machinePlan";
import { getMachineStates, cellKey } from "./maintenancePlan";
import { rejectOrderRequests } from "./requests";

const countText = (count) => `${count} ${count === 1 ? "pauta" : "pautas"}`;

export default function OrderRequestDialog({ request, user, onClose, onDone }) {
  const moving = request.kind === "mover";
  const today = formatChileISODate();
  // Si algunas fallan, quedan solo esas para reintentar.
  const [orders, setOrders] = useState(request.orders);
  const [date, setDate] = useState(request.date ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const codes = orders.map((order) => order.code);
  const requestAt = request.at;
  const asker = request.by || "alguien sin registrar";

  const run = async (action, message) => {
    setBusy(true);
    setError("");
    try {
      const { failed } = await action();
      if (!failed.length) return onDone(message);
      const left = new Set(failed.map(({ code }) => code));
      setOrders(orders.filter((order) => left.has(Number(order.code))));
      setError(`${countText(failed.length)} sin cambiar: ${failed[0].error.message}`);
    } catch (err) {
      setError(err?.message || "No se pudo guardar la respuesta.");
    }
    setBusy(false);
  };

  const answer = note.trim();
  const move = async () => {
    const result = await planOrders(codes, {
      date,
      reason: [`Lo pidió ${asker}: ${request.detail}`, answer].filter(Boolean).join(". "),
      by: user,
      requestAt,
    });
    // Mover una pauta implica que su máquina tiene mantención ese día.
    const plan = await listMachinePlan({ from: date, to: date });
    if (plan.available && !plan.offline) {
      const states = getMachineStates(plan.changes);
      const machines = [...new Set(result.successful.map(getMachineKey))];
      await saveMachinePlan(
        machines
          .filter((machine) => !["con", "sin"].includes(states.get(cellKey(date, machine))))
          .map((maquina) => ({ fecha: date, maquina, estado: "con" })),
        { reason: "Se movieron pautas", by: user },
      );
    }
    return result;
  };

  const approve = () =>
    moving
      ? run(move, `${countText(codes.length)} para el ${formatDayNumeric(date)}.`)
      : run(
          () =>
            cancelOrders(codes, {
              reason: request.reason || "OTRO",
              detail: [`${request.detail} (lo pidió ${asker})`, answer].filter(Boolean).join(". "),
              by: user,
              requestAt,
            }),
          `${countText(codes.length)} ${codes.length === 1 ? "anulada" : "anuladas"}.`,
        );
  const reject = () =>
    run(
      () => rejectOrderRequests(codes, { note: answer, by: user, requestAt }),
      "Solicitud rechazada. No cambió nada.",
    );

  return (
    <Modal
      size="md"
      title={moving ? `Solicitud para mover ${countText(orders.length)}` : `Solicitud para anular ${countText(orders.length)}`}
      busy={busy}
      onClose={onClose}
      onSubmit={approve}
    >
      <p className="rounded-lg bg-sunken p-3 text-sm break-words">
        <strong>{request.by || "Alguien sin registrar"}</strong>:{" "}
        {[moving ? null : request.reason, request.detail].filter(Boolean).join(". ") || "sin motivo"}
      </p>
      <ul className="max-h-56 divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm" tabIndex={0} aria-label="Pautas de la solicitud">
        {orders.map((order) => (
          <li key={order.code} className="px-3 py-2">
            <span className="font-semibold tabular-nums">{order.code}</span> {getTitle(order)}
            <span className="block text-xs text-ink-2">
              {[
                getMachineLabel(getMachineKey(order)),
                getPlannedISO(order)
                  ? `${formatDayNumeric(getPlannedISO(order))} con ${order.info.asignado_a_name || "sin nombre"}`
                  : "Sin asignar",
                hasStarted(order) ? "Ya empezada" : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </li>
        ))}
      </ul>
      {moving ? (
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Nuevo día</span>
          <input
            type="date"
            className="input min-h-10 w-full"
            value={date}
            min={today}
            required
            disabled={busy}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
      ) : null}
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Respuesta (opcional)</span>
        <input
          type="text"
          className="input min-h-10 w-full py-1"
          maxLength={150}
          value={note}
          disabled={busy}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <ModalError>{error}</ModalError>
      <ModalFooter>
        <button type="button" className="btn" onClick={reject} disabled={busy}>
          Rechazar
        </button>
        <button type="submit" className={`btn ${moving ? "btn-primary" : "btn-danger"}`} disabled={busy}>
          {busy ? "Guardando…" : moving ? "Aprobar y mover" : `Anular ${countText(orders.length)}`}
        </button>
      </ModalFooter>
    </Modal>
  );
}
