/**
 * Cambia la mantención de una máquina en un día: por otra máquina, a otro día,
 * o la quita. Las pautas son de cada máquina, así que al cambiar de máquina las
 * de la primera salen del día. Las de la nueva las asignan los supervisores.
 */
import { useState } from "react";
import { formatISO, formatDayNumeric } from "@/shared/dateRange";
import { formatChileISODate } from "@/shared/timezone";
import Modal, { ModalError, ModalFooter } from "@/shared/Modal";
import { Field, inputClass } from "@/shared/form";
import { getMachineLabel } from "@/core/machines";
import { getPlannedISO, getMachineKey, getStatus, hasStarted, sumHours } from "@/modules/ordenes";
import { isBlocked, cellKey } from "./maintenancePlan";
import { planOrders, releaseOrders } from "./planOrders";
import { saveMachinePlan } from "./machinePlan";

const MODES = [
  ["machine", "Otra máquina"],
  ["day", "Otro día"],
  ["remove", "Quitar"],
];
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const formatOption = (day) => formatISO(day, { weekday: "long", day: "numeric", month: "short" });

export default function ChangeMachineDialog({ cell, days, machines, orders, plan, user, onClose, onDone }) {
  const { day, machine } = cell;
  const label = getMachineLabel(machine);
  const today = formatChileISODate();

  const [mode, setMode] = useState("machine");
  const [target, setTarget] = useState("");
  const [newDay, setNewDay] = useState("");
  const [oldDay, setOldDay] = useState(""); // "" = quedan por asignar
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const inCell = orders.filter(
    (order) => getPlannedISO(order) === day && getMachineKey(order) === machine && getStatus(order) !== 3,
  );
  const movable = inCell.filter((order) => getStatus(order) !== 2 && !hasStarted(order));
  const fixed = inCell.length - movable.length;

  const openDays = days.filter((d) => d >= today);
  const otherDays = openDays.filter((d) => d !== day && !isBlocked(plan, d, machine));
  // Si el día ya pasó, la otra máquina entra en el primero disponible.
  const targetDay = openDays.includes(newDay) ? newDay : openDays.includes(day) ? day : openDays[0] ?? "";

  const targetBlocked = target && targetDay && isBlocked(plan, targetDay, target);
  const ready =
    mode === "machine"
      ? Boolean(target && targetDay && !targetBlocked)
      : mode === "day"
        ? Boolean(movable.length && otherDays.includes(newDay))
        : movable.length > 0;

  const check = ({ failed }) => {
    if (failed.length) {
      throw new Error(
        `${plural(failed.length, "pauta no se guardó", "pautas no se guardaron")}: ${failed[0].error?.message}`,
      );
    }
  };
  const codes = (list) => list.map((order) => order.code);
  const withReason = (text) => [text, reason.trim()].filter(Boolean).join(": ");

  const save = async () => {
    if (!ready) return;
    setBusy(true);
    setError("");
    const targetLabel = getMachineLabel(target);
    const oldCodes = codes(movable);
    // Lo ya empezado se queda en su día, y con eso la máquina también.
    const leaves = fixed === 0 ? [{ fecha: day, maquina: machine, estado: "quitada" }] : [];
    const enters = (fecha, maquina, motivo) =>
      plan.states.get(cellKey(fecha, maquina)) === "con" ? [] : [{ fecha, maquina, estado: "con", motivo }];
    try {
      if (mode === "machine") {
        const out = withReason(`Cambiada por ${targetLabel}`);
        const into = withReason(`En lugar de ${label}`);
        if (oldCodes.length) {
          check(
            oldDay
              ? await planOrders(oldCodes, { date: oldDay, reason: out, by: user })
              : await releaseOrders(oldCodes, { reason: out, by: user }),
          );
        }
        await saveMachinePlan(
          [
            ...leaves.map((row) => ({ ...row, motivo: out })),
            ...enters(targetDay, target, into),
            ...(oldDay && oldCodes.length ? enters(oldDay, machine, out) : []),
          ],
          { by: user },
        );
        onDone(`${targetLabel} reemplaza a ${label}. Quedó para el ${formatDayNumeric(targetDay)}.`);
        return;
      }
      if (mode === "day") {
        const text = withReason(`Movida del ${formatDayNumeric(day)} al ${formatDayNumeric(newDay)}`);
        check(await planOrders(oldCodes, { date: newDay, reason: text, by: user }));
        await saveMachinePlan(
          [...leaves.map((row) => ({ ...row, motivo: text })), ...enters(newDay, machine, text)],
          { by: user },
        );
        onDone(`${label} pasó del ${formatDayNumeric(day)} al ${formatDayNumeric(newDay)}.`);
        return;
      }
      const text = withReason("Mantención quitada");
      check(await releaseOrders(oldCodes, { reason: text, by: user }));
      await saveMachinePlan(leaves.map((row) => ({ ...row, motivo: text })), { by: user });
      onDone(
        `${label} salió del ${formatDayNumeric(day)}. ${plural(oldCodes.length, "pauta quedó", "pautas quedaron")} por asignar.`,
      );
    } catch (err) {
      setError(err?.message || "No se pudo guardar el cambio.");
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Cambiar la mantención de ${label}`}
      description={formatISO(day, { weekday: "long", day: "numeric", month: "long" })}
      busy={busy}
      onClose={onClose}
      onSubmit={save}
    >
      <p className="text-sm">
        {movable.length
          ? `Tiene ${plural(movable.length, "pauta asignada", "pautas asignadas")} (${sumHours(movable)} h).`
          : "No tiene pautas que se puedan mover."}
        {fixed
          ? ` ${plural(fixed, "orden ya empezada o terminada se queda en este día.", "órdenes ya empezadas o terminadas se quedan en este día.")}`
          : ""}
      </p>
      <fieldset disabled={busy}>
        <legend className="mb-1.5 text-sm font-semibold">Cambiar por</legend>
        <div className="segmented w-full *:flex-1 sm:w-auto">
          {MODES.map(([id, text]) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              onClick={() => {
                setMode(id);
                setError("");
              }}
            >
              {text}
            </button>
          ))}
        </div>
      </fieldset>

      {mode === "machine" ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Máquina nueva">
              <select className={inputClass} value={target} onChange={(e) => setTarget(e.target.value)} disabled={busy}>
                <option value="">Elegir máquina</option>
                {machines
                  .filter((key) => key !== machine)
                  .map((key) => {
                    const blocked = targetDay && isBlocked(plan, targetDay, key);
                    return (
                      <option key={key} value={key} disabled={Boolean(blocked)}>
                        {getMachineLabel(key)}
                        {blocked ? " (bloqueada ese día)" : ""}
                      </option>
                    );
                  })}
              </select>
            </Field>
            <Field label="Día">
              <select className={inputClass} value={targetDay} onChange={(e) => setNewDay(e.target.value)} disabled={busy || !openDays.length}>
                {openDays.length ? null : <option value="">Sin días disponibles</option>}
                {openDays.map((d) => (
                  <option key={d} value={d}>
                    {formatOption(d)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {targetBlocked ? (
            <p className="rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
              {getMachineLabel(target)} está bloqueada ese día por no mantención. Elige otro día o quita antes
              la anulación.
            </p>
          ) : null}
          {movable.length ? (
            <Field label={`Las pautas de ${label}`}>
              <select className={inputClass} value={oldDay} onChange={(e) => setOldDay(e.target.value)} disabled={busy}>
                <option value="">Quedan por asignar</option>
                {otherDays.map((d) => (
                  <option key={d} value={d}>
                    Se hacen el {formatOption(d)}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}

          {target ? (
            <p className="muted">
              Los supervisores asignarán las pautas de {getMachineLabel(target)} a su equipo.
            </p>
          ) : null}
        </>
      ) : null}

      {mode === "day" ? (
        <>
          <Field label="Día nuevo">
            <select
              className={inputClass}
              value={otherDays.includes(newDay) ? newDay : ""}
              onChange={(e) => setNewDay(e.target.value)}
              disabled={busy || !otherDays.length}
            >
              <option value="">{otherDays.length ? "Elegir día" : "Sin días disponibles"}</option>
              {otherDays.map((d) => (
                <option key={d} value={d}>
                  {formatOption(d)}
                </option>
              ))}
            </select>
          </Field>
          <p className="muted">
            Las pautas conservan a la persona que las hace. Para otra semana, amplía antes los días en el
            calendario.
          </p>
        </>
      ) : null}
      {mode === "remove" && movable.length ? (
        <p className="text-sm">
          Las pautas quedan sin fecha ni responsable, y el supervisor las vuelve a asignar.
        </p>
      ) : null}

      <Field label="Motivo (opcional)">
        <input
          type="text"
          className={inputClass}
          maxLength={120}
          placeholder="Ej.: producción necesita la máquina"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          disabled={busy}
        />
      </Field>
      <ModalError>{error}</ModalError>
      <ModalFooter>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Volver
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || !ready}>
          {busy ? "Guardando…" : mode === "machine" ? "Cambiar máquina" : mode === "day" ? "Cambiar día" : "Quitar del día"}
        </button>
      </ModalFooter>
    </Modal>
  );
}
