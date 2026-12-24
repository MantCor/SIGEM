/**
 * Solicitud de un supervisor al administrador: anular pautas, cambiarles el día
 * o, con `cell`, dejar una máquina sin mantención ese día.
 */
import { useState } from "react";
import Modal, { ModalError, ModalFooter } from "@/shared/Modal";
import { formatISO } from "@/shared/dateRange";
import { formatChileISODate } from "@/shared/timezone";
import { getMachineLabel } from "@/core/machines";
import { getPlannedISO } from "@/modules/ordenes";
import {
  assertMachineCells,
  cellKey,
  saveMachinePlan,
  requestOrderChange,
} from "@/modules/planificacion";

const REASONS = {
  "NO MANTENCION": "No habrá mantención",
  "FALTA REPUESTO": "Falta repuesto",
  OTRO: "Otro",
};
const SENT = "Solicitud enviada. Nada cambia hasta que el administrador la apruebe.";
const countText = (count) => `${count} ${count === 1 ? "pauta" : "pautas"}`;

export default function ChangeRequestDialog({ cell, orders = [], user, onClose, onDone }) {
  // Una pauta sin asignar no tiene día que cambiar: se elige otro en el calendario.
  const canMove = !cell && orders.every(getPlannedISO);
  const [type, setType] = useState("anular");
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState("");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const moving = canMove && type === "mover";
  const ready = Boolean(detail.trim() && (cell || (moving ? date : reason)));

  const send = async () => {
    if (!ready) return;
    setBusy(true);
    setError("");
    let changed = [];
    try {
      if (cell) {
        await assertMachineCells([cellKey(cell.day, cell.machine)], { blocked: false, asked: false });
        await saveMachinePlan([{ fecha: cell.day, maquina: cell.machine, estado: "solicitada" }], {
          reason: detail.trim(),
          by: user,
        });
      } else {
        if (moving && orders.every((order) => getPlannedISO(order) === date)) {
          throw new Error("Ya están planificadas para ese día. Elige otro.");
        }
        const { successful, failed } = await requestOrderChange(
          orders.map((order) => order.code),
          moving ? { type, date, detail, by: user } : { type: "anular", reason, detail, by: user },
        );
        changed = successful;
        if (failed.length) {
          throw new Error(
            `${successful.length ? `Se pidió para ${countText(successful.length)}. ` : ""}No se pudo para ${countText(failed.length)}: ${failed[0].error.message}`,
          );
        }
      }
      onDone(SENT, changed);
    } catch (err) {
      setError(err?.message || "No se pudo enviar la solicitud.");
      setBusy(false);
    }
  };

  return (
    <Modal
      size="md"
      title={cell ? `${getMachineLabel(cell.machine)}: pedir que no haya mantención` : `Pedir un cambio para ${countText(orders.length)}`}
      description={
        cell
          ? `${formatISO(cell.day, { weekday: "long", day: "numeric", month: "long" })}. Si se aprueba, la máquina queda anulada ese día.`
          : "Lo decide el administrador. Mientras tanto, nada cambia."
      }
      busy={busy}
      onClose={onClose}
      onSubmit={send}
    >
      {canMove ? (
        <div className="segmented w-full" role="group" aria-label="Qué quieres pedir">
          <button type="button" className="flex-1" aria-pressed={!moving} disabled={busy} onClick={() => setType("anular")}>
            Anular
          </button>
          <button type="button" className="flex-1" aria-pressed={moving} disabled={busy} onClick={() => setType("mover")}>
            Cambiar de día
          </button>
        </div>
      ) : null}
      {cell ? null : moving ? (
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Nuevo día</span>
          <input
            type="date"
            className="input min-h-10 w-full"
            value={date}
            min={formatChileISODate()}
            required
            disabled={busy}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
      ) : (
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Motivo</span>
          <select className="input min-h-10 w-full" value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)}>
            <option value="">Elegir…</option>
            {Object.entries(REASONS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="block text-sm">
        <span className="mb-1 block font-medium">{cell ? "Motivo" : "Explica por qué"}</span>
        <textarea
          className="input w-full"
          rows={3}
          maxLength={200}
          value={detail}
          disabled={busy}
          placeholder={cell ? "Ej.: la máquina estará en producción" : "Lo leerá el administrador"}
          onChange={(event) => setDetail(event.target.value)}
        />
      </label>
      <ModalError>{error}</ModalError>
      <ModalFooter>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Volver
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || !ready}>
          {busy ? "Enviando…" : "Enviar solicitud"}
        </button>
      </ModalFooter>
    </Modal>
  );
}
