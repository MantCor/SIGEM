/**
 * Pautas sin planificar de las máquinas marcadas en la tabla. Cada una solo se
 * puede poner en un día en que su máquina tiene mantención.
 */
import { useMemo, useState } from "react";
import MultiSelect from "@/components/MultiSelect";
import { Field, inputClass } from "@/components/metricas/controls";
import {
  cancelOrders,
  getOrderExpirationDetails,
  isOrderExpired,
  planOrders,
  saveMachinePlan,
} from "@/utils/APIdb";
import { formatDayNumeric, formatDayShort, formatISO, isWeekend } from "@/utils/dateRange";
import {
  cellKey,
  getEstimatedHours,
  getFrequency,
  getMachineKey,
  getMachineLabel,
  getSpecialityId,
  getStatus,
  getTitle,
  isAssignedOrder,
  isExtra,
  sumHours,
} from "@/utils/maintenancePlan";
import { getOrderUnidad, matchesSearchTerm } from "@/utils/orderFilters";
import { getSpeciality, useSpecialities } from "@/utils/specialities";
import { formatChileISODate } from "@/utils/timezone";
import { useSessionState } from "@/utils/useSessionState";

const PAGE = 50;
const FIELD_LABEL = "text-xs font-medium text-ink-2";
const CANCEL_REASONS = ["FALTA REPUESTO", "NO MANTENCION", "OTRO"];

export default function PautasPlanner({
  openDays,
  machineDays,
  orders,
  maintainers,
  plan,
  fixedSpeciality,
  storageKey,
  user,
  onDone,
}) {
  const specialities = useSpecialities();

  const [machine, setMachine] = useState("");
  const [speciality, setSpeciality] = useState(String(fixedSpeciality ?? ""));
  const [units, setUnits] = useState([]);
  const [frequencies, setFrequencies] = useState([]);
  const [search, setSearch] = useState("");
  // La selección se conserva al cambiar de días, de sección o de pantalla.
  const [selectedCodes, setSelectedCodes] = useSessionState(`${storageKey}_pautas`, [], Array.isArray);
  const selected = useMemo(() => new Set(selectedCodes), [selectedCodes]);
  const setSelected = (change) => setSelectedCodes((prev) => [...change(new Set(prev))]);
  const [limit, setLimit] = useState(PAGE);
  const [date, setDate] = useState("");
  const [person, setPerson] = useState("");
  const [extra, setExtra] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState(CANCEL_REASONS[0]);
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const pending = useMemo(
    () =>
      orders
        .filter((order) => getStatus(order) === 0 && !isAssignedOrder(order))
        .map((order) => ({
          order,
          machine: getMachineKey(order),
          due: getOrderExpirationDetails(order)?.dueDate ?? null,
        }))
        .sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || a.order.code - b.order.code),
    [orders],
  );
  // Juntas por máquina y, dentro de cada una, primero las que vencen antes.
  const inPlan = [...machineDays.keys()].flatMap((key) => pending.filter((item) => item.machine === key));
  const outOfPlan = pending.length - inPlan.length;

  const machineFilter = machineDays.has(machine) ? machine : "";
  const matches = ({ order, machine: key }, except) =>
    (!machineFilter || key === machineFilter) &&
    (!speciality || String(getSpecialityId(order)) === speciality) &&
    (except === "unit" || !units.length || units.includes(getOrderUnidad(order))) &&
    (except === "frequency" || !frequencies.length || frequencies.includes(String(getFrequency(order)))) &&
    matchesSearchTerm(order, search);
  const visible = inPlan.filter((item) => matches(item));
  const shown = visible.slice(0, limit);
  const groups = [...new Set(shown.map((item) => item.machine))].map((key) => ({
    key,
    items: shown.filter((item) => item.machine === key),
  }));
  const countBy = (except, getValue) => {
    const counts = new Map();
    for (const item of inPlan) {
      const value = matches(item, except) && getValue(item.order);
      if (value) counts.set(value, (counts.get(value) || 0) + 1);
    }
    return [...counts];
  };
  const unitOptions = countBy("unit", getOrderUnidad)
    .map(([value, count]) => ({ value, label: value, count }))
    .sort((a, b) => a.label.localeCompare(b.label, "es"));
  const frequencyLabel = (value) => (Number(value) === 1 ? "Cada día" : `Cada ${value} días`);
  const frequencyOptions = countBy("frequency", getFrequency)
    .sort(([a], [b]) => a - b)
    .map(([value, count]) => ({ value: String(value), label: frequencyLabel(value), count }));

  // Lo elegido no se pierde al filtrar, pero sí si otra persona ya lo planificó.
  const chosen = inPlan.filter(({ order }) => selected.has(order.code)).map(({ order }) => order);
  const hidden = chosen.length - visible.filter(({ order }) => selected.has(order.code)).length;
  const allVisible =
    visible.length > 0 && visible.every(({ order }) => selected.has(order.code));
  const chosenSpecialities = [...new Set(chosen.map(getSpecialityId))];
  const people =
    chosenSpecialities.length === 1
      ? maintainers.filter((m) => Number(m.speciality) === chosenSpecialities[0])
      : [];
  const maintainer = people.find((m) => String(m.code) === person);
  // Solo los días en que todas las máquinas elegidas tienen mantención.
  const chosenMachines = [...new Set(chosen.map(getMachineKey))];
  const dates = openDays.filter((day) => chosenMachines.every((key) => machineDays.get(key).includes(day)));
  const chosenDate = dates.includes(date) ? date : dates[0] ?? "";

  const toggle = (code) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(code)) next.add(code);
      return next;
    });
  const toggleAll = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const { order } of visible) {
        if (allVisible) next.delete(order.code);
        else next.add(order.code);
      }
      return next;
    });

  const run = async (action) => {
    const codes = chosen.map((order) => order.code);
    setBusy(true);
    setError("");
    try {
      onDone(await action());
      setSelected((prev) => {
        codes.forEach((code) => prev.delete(code));
        return prev;
      });
      setCancelling(false);
      setDetail("");
    } catch (err) {
      setError(err?.message || "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  };
  const check = ({ failed }) => {
    if (failed.length) {
      throw new Error(
        `${failed.length} de ${chosen.length} no se guardaron: ${failed[0].error?.message}`,
      );
    }
  };
  const emptyText = plan.loading
    ? "Cargando…"
    : !openDays.length
      ? "Los días elegidos ya pasaron. Elige en el calendario hoy o un día posterior."
      : !pending.length
        ? "No quedan pautas por planificar. Las nuevas aparecen al cargar el PDF de órdenes."
        : !machineDays.size
          ? "Marca arriba, en la tabla, una máquina con mantención y aquí aparecerán sus pautas."
          : !inPlan.length
            ? "Las máquinas marcadas no tienen pautas pendientes."
            : "No hay pautas con estos filtros.";
  const countText = (count) => `${count} ${count === 1 ? "pauta" : "pautas"}`;

  const planSelected = () =>
    run(async () => {
      check(
        await planOrders(
          chosen.map((order) => order.code),
          { maintainer, date: chosenDate, by: user, extra },
        ),
      );
      // Planificar una pauta implica que la máquina tiene mantención ese día.
      const unmarked = chosenMachines.filter(
        (key) => plan.states.get(cellKey(chosenDate, key)) !== "con",
      );
      if (plan.available && !plan.offline) {
        await saveMachinePlan(
          unmarked.map((maquina) => ({ fecha: chosenDate, maquina, estado: "con" })),
          { reason: "Se planificaron pautas", by: user },
        );
      }
      return `${countText(chosen.length)} para el ${formatDayNumeric(chosenDate)} con ${maintainer.name}.`;
    });

  const cancelSelected = () =>
    run(async () => {
      check(
        await cancelOrders(
          chosen.map((order) => order.code),
          { reason, detail: detail.trim(), by: user },
        ),
      );
      return `${countText(chosen.length)} ${chosen.length === 1 ? "anulada" : "anuladas"}.`;
    });

  return (
    <section aria-labelledby="planner-title">
      <h2 id="planner-title" className="text-xl font-bold">
        Pautas por planificar
      </h2>
      <p className="muted">
        Son las pautas de las máquinas marcadas arriba. Cada una se puede poner en los días en que su máquina
        tiene mantención.
      </p>

      <div className="card mt-4 p-0">
        <div className="grid grid-cols-2 gap-3 p-4 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none">
          <Field label="Máquina">
            <select
              className={inputClass}
              value={machineFilter}
              onChange={(e) => {
                setMachine(e.target.value);
                setUnits([]);
              }}
            >
              <option value="">Todas las marcadas</option>
              {[...machineDays.keys()].map((key) => (
                <option key={key} value={key}>
                  {getMachineLabel(key)}
                </option>
              ))}
            </select>
          </Field>
          <MultiSelect label="Unidad" labelClass={FIELD_LABEL} values={units} options={unitOptions} onChange={setUnits} />
          <MultiSelect
            label="Frecuencia"
            labelClass={FIELD_LABEL}
            values={frequencies}
            options={frequencyOptions}
            onChange={setFrequencies}
          />
          {fixedSpeciality ? null : (
            <Field label="Especialidad">
              <select className={inputClass} value={speciality} onChange={(e) => setSpeciality(e.target.value)}>
                <option value="">Todas</option>
                {specialities.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <div className={fixedSpeciality ? "" : "col-span-2 lg:col-span-1"}>
            <Field label="Buscar">
              <input
                type="search"
                className={inputClass}
                placeholder="N° o descripción"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </Field>
          </div>
        </div>

        {visible.length === 0 ? (
          <p className="border-t border-line p-8 text-center text-sm text-ink-2">{emptyText}</p>
        ) : (
          <>
            <label className="flex min-h-10 cursor-pointer items-center gap-3 border-t border-line px-4 text-sm font-medium">
              <input type="checkbox" className="size-5" checked={allVisible} onChange={toggleAll} />
              {allVisible ? "Quitar" : "Elegir"} las {visible.length} de la lista
            </label>
            {groups.map(({ key, items }) => (
              <section key={key} aria-label={getMachineLabel(key)}>
                <h3 className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line-strong bg-sunken px-4 py-2 text-sm font-bold">
                  {getMachineLabel(key)}
                  <span className="flex flex-wrap gap-1">
                    {machineDays.get(key).map((day) => (
                      <span key={day} className={`tag ${isWeekend(day) ? "bg-weekend text-weekend-ink" : "bg-accent-soft text-accent-ink"}`}>
                        {formatDayShort(day)}
                      </span>
                    ))}
                  </span>
                </h3>
                <ul className="divide-y divide-line border-t border-line">
                  {items.map(({ order, due }) => {
                    const spec = getSpeciality(getSpecialityId(order));
                    const expired = isOrderExpired(order);
                    const tasks = order.tasks?.data || [];
                    return (
                      <li key={order.code} className={selected.has(order.code) ? "bg-accent-soft" : ""}>
                        <label className="flex cursor-pointer items-start gap-3 px-4 pt-3 pb-1">
                          <input
                            type="checkbox"
                            className="mt-0.5 size-5 shrink-0"
                            checked={selected.has(order.code)}
                            onChange={() => toggle(order.code)}
                          />
                          <span className="min-w-0 flex-1 text-sm">
                            <span className="font-semibold tabular-nums">{order.code}</span> {getTitle(order)}
                            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
                              {spec ? <span className={`tag border ${spec.badge}`}>{spec.name}</span> : null}
                              {isExtra(order) ? <span className="tag bg-accent-soft text-accent-ink">Extra</span> : null}
                              <span>{getOrderUnidad(order)}</span>
                              {getFrequency(order) ? <span>Cada {getFrequency(order)} días</span> : null}
                              <span>{getEstimatedHours(order)} h</span>
                              {due ? (
                                <span className={expired ? "font-semibold text-bad-ink" : ""}>
                                  {expired ? "Venció" : "Vence"} el {formatDayNumeric(formatChileISODate(due))}
                                </span>
                              ) : null}
                            </span>
                          </span>
                        </label>
                        {tasks.length ? (
                          <details className="pr-4 pb-2 pl-12 text-sm">
                            <summary className="inline-block min-h-8 cursor-pointer py-1 text-xs font-semibold text-accent-ink">
                              Ver {tasks.length} {tasks.length === 1 ? "tarea" : "tareas"}
                            </summary>
                            <ol className="list-decimal space-y-1 pb-1 pl-5 text-ink-2">
                              {tasks.map((task, index) => (
                                <li key={index}>{task.Descripcion}</li>
                              ))}
                            </ol>
                          </details>
                        ) : (
                          <div className="pb-2" />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            {visible.length > limit ? (
              <div className="border-t border-line p-3 text-center">
                <button type="button" className="btn" onClick={() => setLimit((n) => n + PAGE)}>
                  Mostrar más ({visible.length - limit} restantes)
                </button>
              </div>
            ) : null}
          </>
        )}

        {outOfPlan && !plan.loading ? (
          <p className="border-t border-line px-4 py-3 text-sm text-ink-2">
            {outOfPlan === 1 ? "Otra pauta es de una máquina" : `Otras ${outOfPlan} pautas son de máquinas`} sin mantención
            estos días. Para {outOfPlan === 1 ? "verla" : "verlas"}, marca {outOfPlan === 1 ? "su máquina" : "sus máquinas"} arriba.
          </p>
        ) : null}

        {chosen.length ? (
          <div className="sticky bottom-0 z-20 space-y-3 rounded-b-xl border-t border-line-strong bg-surface p-4 shadow-lg">
            <p className="text-sm font-semibold" role="status">
              {countText(chosen.length)} · {sumHours(chosen)} h estimadas
              {hidden ? ` · ${hidden} fuera del filtro` : ""}
            </p>
            {cancelling ? (
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-full sm:w-52">
                  <Field label="Motivo de la anulación">
                    <select className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy}>
                      {CANCEL_REASONS.map((text) => (
                        <option key={text} value={text}>
                          {text.charAt(0) + text.slice(1).toLowerCase().replace("mantencion", "mantención")}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <div className="min-w-48 flex-1">
                  <Field label={reason === "OTRO" ? "Detalle" : "Detalle (opcional)"}>
                    <input type="text" className={inputClass} maxLength={200} value={detail} onChange={(e) => setDetail(e.target.value)} disabled={busy} />
                  </Field>
                </div>
                <button type="button" className="btn" onClick={() => setCancelling(false)} disabled={busy}>
                  Volver
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={cancelSelected}
                  disabled={busy || (reason === "OTRO" && !detail.trim())}
                >
                  {busy ? "Anulando…" : `Anular ${countText(chosen.length)}`}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 items-end gap-3 lg:flex">
                <div className="lg:w-44">
                  <Field label="Fecha">
                    <select className={inputClass} value={chosenDate} onChange={(e) => setDate(e.target.value)} disabled={busy || !dates.length}>
                      {dates.length ? null : <option value="">Sin días en común</option>}
                      {dates.map((day) => (
                        <option key={day} value={day}>
                          {formatISO(day, { weekday: "long", day: "numeric", month: "short" })}
                          {isWeekend(day) ? " (horario especial)" : ""}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <div className="lg:w-56">
                  <Field label="Quién las hace">
                    <select
                      className={inputClass}
                      value={maintainer ? person : ""}
                      onChange={(e) => setPerson(e.target.value)}
                      disabled={busy || chosenSpecialities.length !== 1}
                    >
                      <option value="">
                        {chosenSpecialities.length > 1 ? "Varias especialidades" : "Elegir persona"}
                      </option>
                      {people.map((m) => (
                        <option key={m.code} value={m.code}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <div role="group" aria-label="Tipo de trabajo" className="segmented col-span-2 *:flex-1">
                  <button type="button" aria-pressed={!extra} onClick={() => setExtra(false)}>
                    Programado
                  </button>
                  <button type="button" aria-pressed={extra} onClick={() => setExtra(true)}>
                    Extra
                  </button>
                </div>
                <button type="button" className="btn text-bad-ink lg:ml-auto" onClick={() => setCancelling(true)} disabled={busy}>
                  Anular
                </button>
                <button type="button" className="btn btn-primary" onClick={planSelected} disabled={busy || plan.loading || !maintainer || !chosenDate}>
                  {busy ? "Guardando…" : "Planificar"}
                </button>
              </div>
            )}
            {!dates.length && !cancelling ? (
              <p className="text-sm text-warn-ink">
                {chosenMachines.map(getMachineLabel).join(", ")} no comparten ningún día con mantención. Planifícalas por
                separado o márcales un mismo día en la tabla.
              </p>
            ) : null}
            {chosenSpecialities.length > 1 && !cancelling ? (
              <p className="text-sm text-warn-ink">Para planificar, elige pautas de una sola especialidad.</p>
            ) : null}
            {error ? (
              <p role="alert" className="rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
                {error}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
