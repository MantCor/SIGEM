/** Lista de pautas sin planificar: se eligen y se les pone fecha y persona. */
import { useMemo, useState } from "react";
import { Field, inputClass } from "@/components/metricas/controls";
import {
  cancelOrders,
  getOrderExpirationDetails,
  isOrderExpired,
  planOrders,
  saveMachinePlan,
} from "@/utils/APIdb";
import { formatDayNumeric, formatISO, isWeekend } from "@/utils/dateRange";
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
  isBlocked,
  isExtra,
  sumHours,
} from "@/utils/maintenancePlan";
import { getOrderUnidad, matchesSearchTerm } from "@/utils/orderFilters";
import { getSpeciality, useSpecialities } from "@/utils/specialities";
import { formatChileISODate } from "@/utils/timezone";
import { useSessionState } from "@/utils/useSessionState";

const PAGE = 50;
const MARKED = "marked";
const CANCEL_REASONS = ["FALTA REPUESTO", "NO MANTENCION", "OTRO"];

export default function PautasPlanner({
  days,
  machines,
  orders,
  maintainers,
  plan,
  fixedSpeciality,
  storageKey,
  user,
  onUnlock,
  onNewExtra,
  onDone,
}) {
  const specialities = useSpecialities();
  const today = formatChileISODate();
  const openDays = days.filter((day) => day >= today);

  const [machine, setMachine] = useState("");
  const [speciality, setSpeciality] = useState(String(fixedSpeciality ?? ""));
  const [frequency, setFrequency] = useState("");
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

  const chosenDate = openDays.includes(date) ? date : openDays[0] ?? "";
  const markedMachines = useMemo(
    () =>
      new Set(
        machines.filter((key) => days.some((day) => plan.states.get(cellKey(day, key)) === "con")),
      ),
    [machines, days, plan],
  );
  // Si ya se marcaron máquinas, se parte por ellas.
  const machineFilter = machine || (markedMachines.size ? MARKED : "all");

  const pending = useMemo(
    () =>
      orders
        .filter((order) => getStatus(order) === 0 && !isAssignedOrder(order))
        .map((order) => ({ order, due: getOrderExpirationDetails(order)?.dueDate ?? null }))
        .sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || a.order.code - b.order.code),
    [orders],
  );
  const frequencies = useMemo(
    () => [...new Set(pending.map(({ order }) => getFrequency(order)).filter(Boolean))].sort((a, b) => a - b),
    [pending],
  );
  const visible = pending.filter(({ order }) => {
    const key = getMachineKey(order);
    return (
      (machineFilter === "all" ||
        (machineFilter === MARKED ? markedMachines.has(key) : key === machineFilter)) &&
      (!speciality || String(getSpecialityId(order)) === speciality) &&
      (!frequency || String(getFrequency(order)) === frequency) &&
      matchesSearchTerm(order, search)
    );
  });

  // Lo elegido no se pierde al filtrar, pero sí si otra persona ya lo planificó.
  const chosen = pending.filter(({ order }) => selected.has(order.code)).map(({ order }) => order);
  const hidden = chosen.length - visible.filter(({ order }) => selected.has(order.code)).length;
  const allVisible =
    visible.length > 0 && visible.every(({ order }) => selected.has(order.code));
  const chosenSpecialities = [...new Set(chosen.map(getSpecialityId))];
  const people =
    chosenSpecialities.length === 1
      ? maintainers.filter((m) => Number(m.speciality) === chosenSpecialities[0])
      : [];
  const maintainer = people.find((m) => String(m.code) === person);
  const blockedMachines = [...new Set(chosen.map(getMachineKey))].filter((key) =>
    isBlocked(plan, chosenDate, key),
  );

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
    setBusy(true);
    setError("");
    try {
      onDone(await action());
      setSelectedCodes([]);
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
      const unmarked = [...new Set(chosen.map(getMachineKey))].filter(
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h2 id="planner-title" className="text-xl font-bold">
            Pautas por planificar
          </h2>
          <p className="muted">
            Es un trabajo aparte: elige pautas de la lista y asígnales una persona y uno de los días
            del calendario.
          </p>
        </div>
        <button type="button" className="btn" onClick={() => onNewExtra(chosenDate)}>
          Nuevo trabajo extra
        </button>
      </div>

      <div className="card mt-4 p-0">
        <div className="grid grid-cols-2 gap-3 p-4 lg:grid-cols-4">
          <Field label="Máquina">
            <select className={inputClass} value={machineFilter} onChange={(e) => setMachine(e.target.value)}>
              <option value="all">Todas</option>
              {markedMachines.size ? <option value={MARKED}>Con mantención estos días</option> : null}
              {machines.map((key) => (
                <option key={key} value={key}>
                  {getMachineLabel(key)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Especialidad">
            <select
              className={inputClass}
              value={speciality}
              disabled={Boolean(fixedSpeciality)}
              onChange={(e) => setSpeciality(e.target.value)}
            >
              <option value="">Todas</option>
              {specialities.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Frecuencia">
            <select className={inputClass} value={frequency} onChange={(e) => setFrequency(e.target.value)}>
              <option value="">Todas</option>
              {frequencies.map((n) => (
                <option key={n} value={n}>
                  Cada {n} días
                </option>
              ))}
            </select>
          </Field>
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

        {visible.length === 0 ? (
          <p className="border-t border-line p-8 text-center text-sm text-ink-2">
            {pending.length
              ? "No hay pautas con estos filtros."
              : "No quedan pautas por planificar. Las nuevas aparecen al cargar el PDF de órdenes."}
          </p>
        ) : (
          <>
            <label className="flex min-h-10 cursor-pointer items-center gap-3 border-t border-line px-4 text-sm font-medium">
              <input type="checkbox" className="size-5" checked={allVisible} onChange={toggleAll} />
              {allVisible ? "Quitar" : "Elegir"} las {visible.length} de la lista
            </label>
            <ul className="divide-y divide-line border-t border-line">
              {visible.slice(0, limit).map(({ order, due }) => {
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
            {visible.length > limit ? (
              <div className="border-t border-line p-3 text-center">
                <button type="button" className="btn" onClick={() => setLimit((n) => n + PAGE)}>
                  Mostrar más ({visible.length - limit} restantes)
                </button>
              </div>
            ) : null}
          </>
        )}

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
                    <select className={inputClass} value={chosenDate} onChange={(e) => setDate(e.target.value)} disabled={busy || !openDays.length}>
                      {openDays.length ? null : <option value="">Sin días disponibles</option>}
                      {openDays.map((day) => (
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
                <button type="button" className="btn btn-primary" onClick={planSelected} disabled={busy || !maintainer || !chosenDate || blockedMachines.length > 0}>
                  {busy ? "Guardando…" : "Planificar"}
                </button>
              </div>
            )}
            {!openDays.length && !cancelling ? (
              <p className="text-sm text-warn-ink">
                El período elegido ya pasó. Elige en el calendario uno que incluya hoy o más adelante.
              </p>
            ) : null}
            {chosenSpecialities.length > 1 && !cancelling ? (
              <p className="text-sm text-warn-ink">Para planificar, elige pautas de una sola especialidad.</p>
            ) : null}
            {blockedMachines.length && !cancelling ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
                <p>
                  {blockedMachines.map(getMachineLabel).join(", ")}{" "}
                  {blockedMachines.length === 1 ? "está bloqueada" : "están bloqueadas"} por no mantención ese
                  día. Elige otra fecha o quita la anulación.
                </p>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onUnlock({ day: chosenDate, machine: blockedMachines[0] })}
                >
                  Quitar anulación{blockedMachines.length > 1 ? ` de ${getMachineLabel(blockedMachines[0])}` : ""}
                </button>
              </div>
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
