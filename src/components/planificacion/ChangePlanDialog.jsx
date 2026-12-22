/**
 * Cambia una orden que ya está planificada: otra fecha, otra persona, o
 * sacarla de la planificación.
 */
import { useMemo, useState } from "react";
import Modal, { ModalError, ModalFooter } from "@/components/Modal";
import { getOrderExpirationDetails, planOrders, releaseOrders } from "@/utils/APIdb";
import { formatChileDate, formatChileISODate, parseChileDateString } from "@/utils/timezone";
import {
  Field,
  buttonClass,
  inputClass,
  primaryButtonClass,
} from "@/components/metricas/controls";

const getPlannedDate = (order) =>
  parseChileDateString(order.info?.Fecha_Asignada || order.info?.fecha_asignacion);

export default function ChangePlanDialog({ order, maintainers, user, onClose, onDone }) {
  const info = order.info || {};
  const today = formatChileISODate();
  const plannedDate = getPlannedDate(order);
  const plannedISO = plannedDate ? formatChileISODate(plannedDate) : "";
  const isOverdue = Number(info.status) === 4;
  const hasStarted = (order.tasks?.data || []).some((t) => Number(t?.status) > 0);

  const [date, setDate] = useState(plannedISO > today ? plannedISO : today);
  const [maintainerCode, setMaintainerCode] = useState(String(info.asignado_a_code ?? ""));
  const [reason, setReason] = useState("");
  const [confirmingRelease, setConfirmingRelease] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Solo personas de la especialidad de la orden.
  const options = useMemo(() => {
    const speciality = String(info.Especialidad_id ?? "");
    return maintainers
      .filter((m) => !speciality || String(m.speciality ?? "") === speciality)
      .sort((a, b) => String(a.name).localeCompare(String(b.name), "es"));
  }, [maintainers, info.Especialidad_id]);

  const selected = options.find((m) => String(m.code) === maintainerCode);
  const dueDate = getOrderExpirationDetails(order)?.dueDate;
  const isAfterDue = dueDate && parseChileDateString(date) > dueDate;
  const hasChanges =
    isOverdue ||
    date !== plannedISO ||
    maintainerCode !== String(info.asignado_a_code ?? "");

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

  const handleSave = () => {
    if (!selected) {
      setError("Elige quién la va a hacer.");
      return;
    }
    return run(
      () =>
        planOrders([order.code], {
          maintainer: selected,
          date,
          reason: reason.trim(),
          by: user,
        }),
      `Orden ${order.code} planificada para el ${formatChileDate(date)} con ${selected.name}.`,
    );
  };

  const handleRelease = () =>
    run(
      () => releaseOrders([order.code], { reason: reason.trim(), by: user }),
      `La orden ${order.code} salió de la planificación y volvió a la lista por asignar.`,
    );

  return (
    <Modal
      size="md"
      title={`Cambiar planificación de la orden ${order.code}`}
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

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Nueva fecha">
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
          <Field label="Quién la hace">
            <select
              className={inputClass}
              value={selected ? maintainerCode : ""}
              onChange={(event) => setMaintainerCode(event.target.value)}
              disabled={busy}
              required
            >
              <option value="">Elegir persona</option>
              {options.map((m) => (
                <option key={m.code} value={m.code}>
                  {m.name}
                </option>
              ))}
            </select>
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
              La orden quedará sin fecha ni responsable y volverá a la lista de
              Planificar.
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
