/**
 * ADMIN. Cambia el día de una pauta ya asignada, o la saca de la planificación.
 * A quién se le asigna lo decide el supervisor.
 */
import { useState } from "react";
import { parseChileDateString, formatChileISODate, formatChileDate } from "@/shared/timezone";
import Modal, { ModalFooter, ModalError } from "@/shared/Modal";
import { Field, inputClass, buttonClass, primaryButtonClass } from "@/shared/form";
import { getOrderExpirationDetails } from "@/modules/ordenes";
import { planOrders, releaseOrders } from "./planOrders";

const getPlannedDate = (order) =>
  parseChileDateString(order.info?.Fecha_Asignada || order.info?.fecha_asignacion);

export default function ChangePlanDialog({ order, user, onClose, onDone }) {
  const info = order.info || {};
  const today = formatChileISODate();
  const plannedDate = getPlannedDate(order);
  const plannedISO = plannedDate ? formatChileISODate(plannedDate) : "";
  const isOverdue = Number(info.status) === 4;
  const hasStarted = (order.tasks?.data || []).some((t) => Number(t?.status) > 0);

  const [date, setDate] = useState(plannedISO > today ? plannedISO : today);
  const [reason, setReason] = useState("");
  const [confirmingRelease, setConfirmingRelease] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const dueDate = getOrderExpirationDetails(order)?.dueDate;
  const isAfterDue = dueDate && parseChileDateString(date) > dueDate;
  const hasChanges = isOverdue || date !== plannedISO;

  const run = async (action, message) => {
    setBusy(true);
    setError("");
    try {
      const { failed } = await action();
      if (failed.length) throw failed[0].error;
      onDone(message);
    } catch (err) {
      setError(err?.message || "No se pudo guardar el cambio.");
      setBusy(false);
    }
  };

  const handleSave = () =>
    run(
      () => planOrders([order.code], { date, reason: reason.trim(), by: user }),
      `La orden ${order.code} quedó para el ${formatChileDate(date)}.`,
    );

  const handleRelease = () =>
    run(
      () => releaseOrders([order.code], { reason: reason.trim(), by: user }),
      `La orden ${order.code} salió de la planificación y volvió a la lista por asignar.`,
    );

  return (
    <Modal
      size="md"
      title={`Cambiar el día de la orden ${order.code}`}
      description={info.Descripcion}
      busy={busy}
      onClose={onClose}
      onSubmit={handleSave}
    >
      <div>
        <p className="text-sm">
          Ahora: {plannedDate ? formatChileDate(plannedDate) : "sin fecha"}, con{" "}
          {info.asignado_a_name || "nadie"}.
          {dueDate ? ` Vence el ${formatChileDate(dueDate)}.` : ""}
        </p>

        <div className="mt-4">
          <Field label="Nuevo día">
            <input
              type="date"
              className={inputClass}
              value={date}
              min={today}
              onChange={(event) => setDate(event.target.value)}
              disabled={busy}
              required
            />
          </Field>
        </div>
        <div className="mt-3">
          <Field label="Motivo (opcional)">
            <input
              type="text"
              className={inputClass}
              value={reason}
              maxLength={200}
              placeholder="Ej.: falta repuesto, máquina en producción"
              onChange={(event) => setReason(event.target.value)}
              disabled={busy}
            />
          </Field>
        </div>

        {hasStarted ? (
          <p className="mt-3 rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
            Esta orden ya tiene trabajo registrado. Las tareas terminadas se conservan.
          </p>
        ) : null}
        {isAfterDue ? (
          <p className="mt-3 rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
            La fecha es posterior al vencimiento. El plazo para hacerla correrá desde el
            día elegido.
          </p>
        ) : null}

        {confirmingRelease ? (
          <div className="mt-3 rounded-lg border border-bad p-3">
            <p className="text-sm">
              La orden quedará sin fecha ni responsable, y el supervisor la podrá
              asignar otra vez.
            </p>
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className={buttonClass}
                onClick={() => setConfirmingRelease(false)}
                disabled={busy}
              >
                No quitar
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleRelease}
                disabled={busy}
              >
                {busy ? "Quitando…" : "Sí, quitar"}
              </button>
            </div>
          </div>
        ) : (
          <ModalFooter>
            <button
              type="button"
              className="btn btn-ghost mr-auto px-2 text-bad-ink"
              onClick={() => setConfirmingRelease(true)}
              disabled={busy}
            >
              Quitar de la planificación
            </button>
              <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>
                Cancelar
              </button>
              <button
                type="submit"
                className={primaryButtonClass}
                disabled={busy || !hasChanges}
              >
                {busy ? "Guardando…" : "Guardar cambio"}
              </button>
          </ModalFooter>
        )}
        <ModalError>{error}</ModalError>
      </div>
    </Modal>
  );
}
