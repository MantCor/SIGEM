/** Anula una o varias órdenes, con motivo y comentario obligatorios. */
import { useState } from "react";
import Modal, { ModalError, ModalFooter } from "@/components/Modal";
import { cancelOrders } from "@/utils/APIdb";

const REASONS = ["NO MANTENCION", "FALTA REPUESTO", "OTRO"];
const REASON_LABELS = {
  "NO MANTENCION": "No hubo mantención",
  "FALTA REPUESTO": "Falta repuesto",
  OTRO: "Otro",
};

const ordersText = (count) => `${count} ${count === 1 ? "orden" : "órdenes"}`;

export default function CancelOrdersModal({ codes, user, onClose, onDone }) {
  // Si algunas fallan, quedan solo esas para reintentar.
  const [pending, setPending] = useState(codes);
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const many = pending.length > 1;

  const submit = async () => {
    const detail = comment.trim();
    if (!reason) return setError("Elige un motivo.");
    if (!detail) return setError("Escribe un comentario: queda en el historial de la orden.");
    setBusy(true);
    setError("");
    try {
      const { successful, failed } = await cancelOrders(pending, { reason, detail, by: user });
      if (failed.length) {
        setPending(failed.map(({ code }) => Number(code)));
        setError(
          `${successful.length ? `Se anularon ${successful.length}. ` : ""}No se ${failed.length === 1 ? "pudo" : "pudieron"} anular ${ordersText(failed.length)}: ${failed[0].error.message}`,
        );
        setBusy(false);
        if (successful.length) onDone(successful.length, false);
        return;
      }
      onDone(successful.length, true);
    } catch (err) {
      setError(err?.message || "No se pudo anular. Intenta otra vez.");
      setBusy(false);
    }
  };

  return (
    <Modal
      title={many ? `Anular ${ordersText(pending.length)}` : `Anular la orden ${pending[0]}`}
      description="Deja de estar por hacer. Se conserva en Anuladas con el motivo."
      size="md"
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
    >
      {many ? (
        <p className="max-h-24 overflow-y-auto rounded-lg bg-sunken p-3 text-sm break-words tabular-nums">
          {pending.join(", ")}
        </p>
      ) : null}
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Motivo</span>
        <select
          data-autofocus
          className="input min-h-10 w-full"
          value={reason}
          disabled={busy}
          onChange={(event) => setReason(event.target.value)}
        >
          <option value="">Elegir…</option>
          {REASONS.map((value) => (
            <option key={value} value={value}>
              {REASON_LABELS[value]}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Comentario</span>
        <textarea
          className="input w-full"
          rows={3}
          value={comment}
          disabled={busy}
          placeholder="Qué pasó"
          onChange={(event) => setComment(event.target.value)}
        />
      </label>
      <ModalError>{error}</ModalError>
      <ModalFooter>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Volver
        </button>
        <button type="submit" className="btn btn-danger" disabled={busy}>
          {busy ? "Anulando…" : many ? `Anular ${pending.length}` : "Anular orden"}
        </button>
      </ModalFooter>
    </Modal>
  );
}
