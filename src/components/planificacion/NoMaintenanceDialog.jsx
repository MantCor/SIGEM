/**
 * Anula por no mantención uno o más días y máquinas. Propone qué pautas anular
 * y la persona decide cada una.
 */
import { useMemo, useState } from "react";
import Modal, { ModalError, ModalFooter } from "@/components/Modal";
import { cancelOrders, releaseOrders, saveMachinePlan } from "@/utils/APIdb";
import { formatDayNumeric, formatDayShort, isWeekend } from "@/utils/dateRange";
import {
  NO_MAINTENANCE,
  findAffected,
  getFrequency,
  getMachineKey,
  getMachineLabel,
  getPlanISO,
  getPlannedISO,
  getSpecialityId,
  getStatus,
  getTitle,
  isExtra,
  shouldCancel,
} from "@/utils/maintenancePlan";
import { getSpeciality } from "@/utils/specialities";

const toggleIn = (set, value) => {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
};
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

export default function NoMaintenanceDialog({
  days,
  machines,
  initial,
  orders,
  canSavePlan,
  onlySpeciality,
  user,
  onClose,
  onDone,
}) {
  const [chosenDays, setChosenDays] = useState(() => new Set(initial.days));
  const [chosenMachines, setChosenMachines] = useState(() => new Set(initial.machines));
  // Solo lo que la persona cambió a mano; el resto sigue la propuesta.
  const [choices, setChoices] = useState({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const affected = useMemo(
    () => findAffected(orders, { days: chosenDays, machines: chosenMachines }),
    [orders, chosenDays, chosenMachines],
  );
  const willCancel = (order) => choices[order.code] ?? shouldCancel(order);
  const toCancel = affected.open.filter(willCancel);
  const toRelease = affected.open.filter(
    (order) => !willCancel(order) && getPlannedISO(order) && getStatus(order) === 0,
  );
  const hasScope = chosenDays.size > 0 && chosenMachines.size > 0;
  const allMachines = machines.every((key) => chosenMachines.has(key));

  const setAll = (value) =>
    setChoices(Object.fromEntries(affected.open.map((order) => [order.code, value])));

  const save = async () => {
    setBusy(true);
    setError("");
    const detail = reason.trim();
    const codes = (list) => list.map((order) => order.code);
    try {
      const results = [
        await cancelOrders(codes(toCancel), { reason: NO_MAINTENANCE, detail, by: user }),
        await releaseOrders(codes(toRelease), {
          reason: ["Sin mantención ese día", detail].filter(Boolean).join(": "),
          by: user,
        }),
      ];
      const failed = results.flatMap((result) => result.failed);
      if (failed.length) {
        throw new Error(
          `No se pudieron cambiar ${plural(failed.length, "orden", "órdenes")}: ${failed[0].error?.message}`,
        );
      }
      if (canSavePlan) {
        await saveMachinePlan(
          [...chosenDays].flatMap((fecha) =>
            [...chosenMachines].map((maquina) => ({ fecha, maquina, estado: "sin" })),
          ),
          { reason: detail, by: user },
        );
      }
      onDone(
        [
          canSavePlan ? "Bloqueado por no mantención" : "",
          toCancel.length ? plural(toCancel.length, "pauta anulada", "pautas anuladas") : "",
          toRelease.length
            ? plural(toRelease.length, "pauta devuelta a la lista", "pautas devueltas a la lista")
            : "",
        ]
          .filter(Boolean)
          .join(". ") + ".",
      );
    } catch (err) {
      setError(err?.message || "No se pudo guardar el cambio.");
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Anular por no mantención"
      description="Elige los días y las máquinas que no tendrán mantención y revisa qué pautas se anulan."
      busy={busy}
      onClose={onClose}
      onSubmit={save}
    >
      <fieldset disabled={busy}>
        <legend className="mb-1.5 text-sm font-semibold">Días</legend>
        <div className="flex flex-wrap gap-1.5">
          {days.map((day) => (
            <button
              key={day}
              type="button"
              className={`chip ${isWeekend(day) ? "chip-weekend" : ""}`}
              aria-pressed={chosenDays.has(day)}
              onClick={() => setChosenDays((prev) => toggleIn(prev, day))}
            >
              {formatDayShort(day)}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={busy}>
        <legend className="mb-1.5 text-sm font-semibold">Máquinas</legend>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            className="chip"
            aria-pressed={allMachines}
            onClick={() => setChosenMachines(new Set(allMachines ? [] : machines))}
          >
            Todas
          </button>
          {machines.map((key) => (
            <button
              key={key}
              type="button"
              className="chip"
              aria-pressed={chosenMachines.has(key)}
              onClick={() => setChosenMachines((prev) => toggleIn(prev, key))}
            >
              {getMachineLabel(key)}
            </button>
          ))}
        </div>
      </fieldset>

      {!hasScope ? (
        <p className="rounded-lg bg-sunken p-4 text-center text-sm text-ink-2">
          Elige al menos un día y una máquina.
        </p>
      ) : (
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold">
              Pautas de esos días ({affected.open.length})
            </h3>
            {affected.open.length ? (
              <div className="flex gap-1">
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAll(true)} disabled={busy}>
                  Marcar todas
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAll(false)} disabled={busy}>
                  Ninguna
                </button>
              </div>
            ) : null}
          </div>
          <p className="muted">
            Vienen marcadas las de 7 y 14 días de eléctricos y mecánicos, y todas las autónomas.
          </p>
          {affected.open.length ? (
            <ul className="mt-2 max-h-72 divide-y divide-line overflow-y-auto rounded-lg border border-line">
              {affected.open.map((order) => {
                const speciality = getSpeciality(getSpecialityId(order));
                const frequency = getFrequency(order);
                const planned = getPlannedISO(order);
                return (
                  <li key={order.code}>
                    <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-hover">
                      <input
                        type="checkbox"
                        className="mt-0.5 size-5 shrink-0"
                        checked={willCancel(order)}
                        disabled={busy}
                        onChange={(event) =>
                          setChoices((prev) => ({ ...prev, [order.code]: event.target.checked }))
                        }
                      />
                      <span className="min-w-0 flex-1 text-sm">
                        <span className="font-semibold tabular-nums">{order.code}</span>{" "}
                        {getTitle(order)}
                        <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
                          {speciality ? (
                            <span className={`tag border ${speciality.badge}`}>{speciality.name}</span>
                          ) : null}
                          {isExtra(order) ? (
                            <span className="tag bg-accent-soft text-accent-ink">Extra</span>
                          ) : null}
                          <span>{frequency ? `Cada ${frequency} días` : "Sin frecuencia"}</span>
                          <span>{getMachineLabel(getMachineKey(order))}</span>
                          <span>
                            {planned
                              ? `${formatDayNumeric(planned)}, ${order.info.asignado_a_name || "sin nombre"}`
                              : `Sin planificar, inicia el ${formatDayNumeric(getPlanISO(order))}`}
                          </span>
                          {getStatus(order) === 4 ? <span className="text-bad-ink">Vencida</span> : null}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {toRelease.length ? (
            <p className="mt-2 rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
              {plural(toRelease.length, "pauta sin marcar saldrá", "pautas sin marcar saldrán")} de ese
              día y {toRelease.length === 1 ? "volverá" : "volverán"} a la lista por planificar.
            </p>
          ) : null}
          {affected.started ? (
            <p className="muted mt-2">
              {plural(affected.started, "orden ya empezada no se toca.", "órdenes ya empezadas no se tocan.")}
            </p>
          ) : null}
          {onlySpeciality ? (
            <p className="muted mt-2">
              Solo ves las pautas de tu especialidad. Las demás no se anulan con esta acción.
            </p>
          ) : null}
        </div>
      )}

      <label className="block">
        <span className="mb-1 block text-xs font-medium text-ink-2">Detalle (opcional)</span>
        <input
          type="text"
          className="input min-h-10 w-full py-1 text-sm"
          maxLength={200}
          placeholder="Ej.: máquina en producción toda la semana"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          disabled={busy}
        />
      </label>
      <ModalError>{error}</ModalError>
      <ModalFooter>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Volver
        </button>
        <button
          type="submit"
          className="btn btn-danger"
          disabled={busy || !hasScope || (!affected.open.length && !canSavePlan)}
        >
          {busy
            ? "Guardando…"
            : toCancel.length
              ? `Anular ${plural(toCancel.length, "pauta", "pautas")}`
              : "Dejar sin mantención"}
        </button>
      </ModalFooter>
    </Modal>
  );
}
