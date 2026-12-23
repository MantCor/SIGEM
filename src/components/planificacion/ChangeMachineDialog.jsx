/**
 * Cambia la mantención de una máquina en un día: por otra máquina, a otro día,
 * o la quita. Las pautas son de cada máquina, así que al cambiar de máquina las
 * de la primera salen del día y se eligen las de la nueva.
 */
import { useState } from "react";
import Modal, { ModalError, ModalFooter } from "@/components/Modal";
import { Field, inputClass } from "@/components/metricas/controls";
import { getOrderExpirationDetails, planOrders, releaseOrders, saveMachinePlan } from "@/utils/APIdb";
import { formatDayNumeric, formatISO } from "@/utils/dateRange";
import {
  cellKey,
  getEstimatedHours,
  getFrequency,
  getMachineKey,
  getMachineLabel,
  getPlannedISO,
  getSpecialityId,
  getStatus,
  getTitle,
  hasStarted,
  isAssignedOrder,
  isBlocked,
  sumHours,
} from "@/utils/maintenancePlan";
import { getSpeciality } from "@/utils/specialities";
import { formatChileISODate } from "@/utils/timezone";

const MODES = [
  ["machine", "Otra máquina"],
  ["day", "Otro día"],
  ["remove", "Quitar"],
];
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const formatOption = (day) => formatISO(day, { weekday: "long", day: "numeric", month: "short" });

export default function ChangeMachineDialog({ cell, days, machines, orders, maintainers, plan, user, onClose, onDone }) {
  const { day, machine } = cell;
  const label = getMachineLabel(machine);
  const today = formatChileISODate();

  const [mode, setMode] = useState("machine");
  const [target, setTarget] = useState("");
  const [newDay, setNewDay] = useState("");
  const [oldDay, setOldDay] = useState(""); // "" = vuelven a la lista
  const [selected, setSelected] = useState(() => new Set());
  const [people, setPeople] = useState({});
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

  const candidates = orders
    .filter((order) => getMachineKey(order) === target && getStatus(order) === 0 && !isAssignedOrder(order))
    .map((order) => ({ order, due: getOrderExpirationDetails(order)?.dueDate ?? null }))
    .sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || a.order.code - b.order.code);
  const chosen = candidates.filter(({ order }) => selected.has(order.code)).map(({ order }) => order);

  // Por defecto las hace quien iba a trabajar en la primera máquina.
  const specialities = [...new Set(chosen.map(getSpecialityId))];
  const getPeople = (speciality) => maintainers.filter((m) => Number(m.speciality) === speciality);
  const getPerson = (speciality) => {
    const code =
      people[speciality] ??
      movable.find((order) => getSpecialityId(order) === speciality)?.info.asignado_a_code;
    return getPeople(speciality).find((m) => String(m.code) === String(code));
  };

  const targetBlocked = target && targetDay && isBlocked(plan, targetDay, target);
  const ready =
    mode === "machine"
      ? Boolean(target && targetDay && !targetBlocked && specialities.every(getPerson))
      : mode === "day"
        ? Boolean(movable.length && otherDays.includes(newDay))
        : movable.length > 0;

  const chooseTarget = (key) => {
    setTarget(key);
    setSelected(new Set());
  };
  const toggle = (code) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(code)) next.add(code);
      return next;
    });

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
        for (const speciality of specialities) {
          check(
            await planOrders(codes(chosen.filter((order) => getSpecialityId(order) === speciality)), {
              maintainer: getPerson(speciality),
              date: targetDay,
              reason: into,
              by: user,
            }),
          );
        }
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
        onDone(
          `${targetLabel} reemplaza a ${label}. Quedó para el ${formatDayNumeric(targetDay)} con ${plural(chosen.length, "pauta", "pautas")}.`,
        );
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
        `${label} salió del ${formatDayNumeric(day)}. ${plural(oldCodes.length, "pauta volvió", "pautas volvieron")} a la lista por planificar.`,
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
          ? `Tiene ${plural(movable.length, "pauta planificada", "pautas planificadas")} (${sumHours(movable)} h).`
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
              <select className={inputClass} value={target} onChange={(e) => chooseTarget(e.target.value)} disabled={busy}>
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
                <option value="">Vuelven a la lista por planificar</option>
                {otherDays.map((d) => (
                  <option key={d} value={d}>
                    Se hacen el {formatOption(d)}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}

          {target ? (
            candidates.length ? (
              <fieldset disabled={busy}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <legend className="contents text-sm font-semibold">
                    Pautas de {getMachineLabel(target)} para ese día
                  </legend>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() =>
                      setSelected(
                        new Set(chosen.length === candidates.length ? [] : candidates.map(({ order }) => order.code)),
                      )
                    }
                  >
                    {chosen.length === candidates.length ? "Ninguna" : `Elegir las ${candidates.length}`}
                  </button>
                </div>
                <ul className="mt-1 max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line">
                  {candidates.map(({ order, due }) => {
                    const speciality = getSpeciality(getSpecialityId(order));
                    return (
                      <li key={order.code}>
                        <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm hover:bg-hover">
                          <input
                            type="checkbox"
                            className="mt-0.5 size-5 shrink-0"
                            checked={selected.has(order.code)}
                            onChange={() => toggle(order.code)}
                          />
                          <span className="min-w-0">
                            <span className="font-semibold tabular-nums">{order.code}</span> {getTitle(order)}
                            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
                              {speciality ? <span className={`tag border ${speciality.badge}`}>{speciality.name}</span> : null}
                              {getFrequency(order) ? <span>Cada {getFrequency(order)} días</span> : null}
                              <span>{getEstimatedHours(order)} h</span>
                              {due ? <span>Vence el {formatDayNumeric(formatChileISODate(due))}</span> : null}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            ) : (
              <p className="rounded-lg bg-sunken p-3 text-sm text-ink-2">
                {getMachineLabel(target)} no tiene pautas pendientes. Quedará marcada y podrás planificarle
                pautas o un trabajo extra después.
              </p>
            )
          ) : null}
          {specialities.length ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {specialities.map((speciality) => (
                <Field
                  key={speciality}
                  label={`Quién las hace${specialities.length > 1 ? ` (${getSpeciality(speciality)?.name ?? "otra"})` : ""}`}
                >
                  <select
                    className={inputClass}
                    value={getPerson(speciality)?.code ?? ""}
                    onChange={(e) => setPeople((prev) => ({ ...prev, [speciality]: e.target.value }))}
                    disabled={busy}
                  >
                    <option value="">Elegir persona</option>
                    {getPeople(speciality).map((m) => (
                      <option key={m.code} value={m.code}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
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
          Las pautas quedan sin fecha ni responsable y vuelven a la lista por planificar.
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
