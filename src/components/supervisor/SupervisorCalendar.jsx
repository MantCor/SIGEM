/**
 * Supervisor: ve en el calendario las mantenciones que definió el administrador
 * y reparte las pautas de cada día entre su equipo.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/Context/AuthContext";
import UnlockDialog from "@/components/planificacion/UnlockDialog";
import { useMachinePlan } from "@/components/planificacion/useMachinePlan";
import { listMachinePlan, listOrdersCalendar } from "@/utils/APIdb";
import { addExpiration, getWorkloads } from "@/utils/assignableOrders";
import { formatISO, getMonthDays } from "@/utils/dateRange";
import {
  cellKey,
  countPlanned,
  getMachineKey,
  getMachineLabel,
  getMachineStates,
  getPlannedISO,
  getStatus,
  isAssignedOrder,
  listMachineKeys,
  splitCellKey,
} from "@/utils/maintenancePlan";
import { formatChileISODate } from "@/utils/timezone";
import { useSessionState } from "@/utils/useSessionState";
import ChangeRequestDialog from "./asignacion/ChangeRequestDialog";
import DayPautas from "./asignacion/DayPautas";
import MonthPlan from "./asignacion/MonthPlan";
import { Empty, LoadError, MaintainerList, Notice } from "./asignacion/pieces";
import { useMaintainers } from "./asignacion/useMaintainers";

const NONE = { on: [], blocked: [] };
const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value ?? "");

export default function SupervisorCalendar() {
  const { user } = useAuth();
  const speciality = parseInt(user?.speciality, 10) || null;
  const today = formatChileISODate();
  const [day, setDay] = useSessionState(`sigem_calendario_${user?.code ?? ""}`, today, isDay);
  const [mode, setMode] = useState("free");
  const [person, setPerson] = useState("");
  const [notice, setNotice] = useState("");
  const [asking, setAsking] = useState(null);
  const [unlocking, setUnlocking] = useState(null);
  const [orders, setOrders] = useState(null);
  const [loadError, setLoadError] = useState("");
  const { maintainers, error: peopleError, reload: reloadPeople } = useMaintainers(speciality);

  const month = day.slice(0, 7);
  const monthDays = useMemo(() => getMonthDays(month), [month]);
  const plan = useMachinePlan({ from: monthDays[0], to: monthDays.at(-1) });

  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const next = addExpiration(await listOrdersCalendar(speciality));
      if (mine !== turn.current) return;
      setOrders(next);
      setLoadError("");
    } catch (err) {
      if (mine === turn.current) setLoadError(err?.message || "No se pudieron cargar las pautas.");
    }
  }, [speciality]);
  useEffect(() => {
    const whenVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    load();
    window.addEventListener("orders:changed", load);
    document.addEventListener("visibilitychange", whenVisible);
    return () => {
      window.removeEventListener("orders:changed", load);
      document.removeEventListener("visibilitychange", whenVisible);
    };
  }, [load]);

  // Si el administrador cambió algo del mes, también pueden cambiar las pautas.
  const lastChange = plan.changes.at(-1)?.id;
  const seen = useRef(null);
  useEffect(() => {
    if (plan.loading) return;
    const before = seen.current;
    seen.current = { month, lastChange };
    if (before?.month === month && before.lastChange !== lastChange) load();
  }, [plan.loading, month, lastChange, load]);

  const all = useMemo(() => orders ?? [], [orders]);
  const planned = useMemo(() => countPlanned(all), [all]);
  const pending = useMemo(() => all.filter((order) => getStatus(order) === 0 && !isAssignedOrder(order)), [all]);

  // Con pautas ya asignadas la máquina se detiene, aunque nadie la haya marcado.
  const isOn = (states, key) => states.get(key) !== "sin" && (states.get(key) === "con" || planned.has(key));
  const byDay = useMemo(() => {
    const result = new Map();
    const order = listMachineKeys(all);
    for (const key of new Set([...plan.states.keys(), ...planned.keys()])) {
      const { fecha, maquina } = splitCellKey(key);
      const blocked = plan.states.get(key) === "sin";
      if (!blocked && plan.states.get(key) !== "con" && !planned.has(key)) continue;
      const entry = result.get(fecha) ?? { on: [], blocked: [] };
      entry[blocked ? "blocked" : "on"].push(maquina);
      result.set(fecha, entry);
    }
    const sort = (list) => list.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    result.forEach((entry) => Object.values(entry).forEach(sort));
    return result;
  }, [all, plan.states, planned]);

  const isPast = day < today;
  const { on, blocked } = byDay.get(day) ?? NONE;
  // Sin la tabla de máquinas en el servidor no hay plan que respetar.
  const free = isPast ? [] : pending.filter((order) => !plan.available || on.includes(getMachineKey(order)));
  const inDay = all.filter((order) => getStatus(order) !== 3 && getPlannedISO(order) === day);
  const taken = inDay.filter((order) => getStatus(order) !== 2);
  const done = inDay.length - taken.length;
  const people = getWorkloads(maintainers, taken).sort((a, b) => a.hours - b.hours || a.name.localeCompare(b.name, "es"));
  const describeMachine = (machine) => {
    const countOf = (list) => list.filter((order) => getMachineKey(order) === machine).length;
    const [toAssign, assigned, total] = [free, taken, inDay].map(countOf);
    const finished = total - assigned;
    return (
      [
        toAssign ? `${toAssign} por asignar` : null,
        assigned ? `${assigned} ${assigned === 1 ? "asignada" : "asignadas"}` : null,
        finished ? `${finished} ${finished === 1 ? "terminada" : "terminadas"}` : null,
      ]
        .filter(Boolean)
        .join(", ") || "sin pautas de tu especialidad"
    );
  };

  // El administrador pudo quitar o anular la máquina con esta pantalla abierta.
  const checkDay = async (chosen) => {
    const latest = await listMachinePlan({ from: day, to: day });
    if (latest.offline) throw new Error("Sin conexión no se puede asignar.");
    if (!latest.available) return;
    const states = getMachineStates(latest.changes);
    const gone = [...new Set(chosen.map(getMachineKey))].filter((machine) => !isOn(states, cellKey(day, machine)));
    if (!gone.length) return;
    window.dispatchEvent(new Event("machine-plan:changed"));
    throw new Error(`${gone.map(getMachineLabel).join(", ")} ya no tiene mantención ese día.`);
  };

  const dayTitle = useRef(null);
  // Lo recién guardado se ve al instante, sin esperar a que se vuelva a leer.
  const showChanges = (message, changed = []) => {
    const saved = new Map(changed.filter(Boolean).map((order) => [Number(order.code), order]));
    setOrders((prev) => prev?.map((order) => ({ ...order, ...saved.get(Number(order.code)) })) ?? prev);
    setNotice(message);
  };

  const pickDay = (next, isTap) => {
    setDay(next);
    setNotice("");
    // En el teléfono las pautas quedan debajo del calendario.
    if (isTap && !window.matchMedia("(min-width: 64rem)").matches) {
      dayTitle.current?.scrollIntoView({ block: "start" });
    }
  };
  const finish = (message) => {
    setAsking(null);
    setUnlocking(null);
    setNotice(message);
  };

  if (!speciality) {
    return (
      <Empty title="Tu cuenta no tiene especialidad">Pídele al administrador que te asigne una para ver tus pautas.</Empty>
    );
  }

  const loading = plan.loading || !orders;
  const summary = [
    `${free.length} por asignar`,
    `${taken.length} ${taken.length === 1 ? "asignada" : "asignadas"}`,
    done ? `${done} ${done === 1 ? "terminada" : "terminadas"}` : null,
  ].filter(Boolean);
  const emptyText =
    mode === "taken"
      ? "Todavía no hay pautas asignadas este día"
      : isPast
        ? "Este día ya pasó"
        : on.length
          ? "No quedan pautas por asignar"
          : "El administrador no definió mantenciones para este día";

  return (
    <div className="grid items-start gap-4 p-1 lg:grid-cols-[25rem_minmax(0,1fr)] sm:p-3">
      <div className="min-w-0 space-y-4">
        <MonthPlan day={day} onPick={pickDay} getMachines={(iso) => byDay.get(iso) ?? NONE} loading={loading} />
        <div className="card hidden lg:block">
          <MaintainerList
            title="Tu equipo este día"
            people={people}
            getMark={(code) => (String(code) === person ? "Elegido" : "")}
            onPick={({ code }) => setPerson(String(code) === person ? "" : String(code))}
            empty="No hay mantenedores activos en tu especialidad."
          />
        </div>
      </div>

      <div className="min-w-0 space-y-3">
        <div ref={dayTitle} className="scroll-mt-2">
          <h1 className="inline-block text-xl font-bold first-letter:uppercase">
            {formatISO(day, { weekday: "long", day: "numeric", month: "long" })}
          </h1>
          <p className="muted">{loading ? "Cargando…" : summary.join(" · ")}</p>
        </div>
        <Notice success={notice} onClose={() => setNotice("")} />
        {loadError ? <LoadError message={loadError} onRetry={load} /> : null}
        {peopleError ? <LoadError message={peopleError} onRetry={reloadPeople} /> : null}
        {plan.error ? <LoadError message={plan.error} onRetry={() => window.dispatchEvent(new Event("machine-plan:changed"))} /> : null}
        {plan.offline ? (
          <p className="rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
            Sin conexión no se ven las mantenciones que definió el administrador.
          </p>
        ) : null}
        {!plan.available ? (
          <p className="rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
            El servidor todavía no guarda el plan de máquinas, así que se muestran todas las pautas pendientes.
          </p>
        ) : null}

        {!loading && (on.length || blocked.length) ? (
          <ul className="card divide-y divide-line p-0 text-sm" aria-label="Máquinas de este día">
            {[...on, ...blocked].map((machine) => {
              const key = cellKey(day, machine);
              const isBlocked = blocked.includes(machine);
              const asked = plan.requests.pending.get(key);
              const rejected = plan.requests.rejected.get(key);
              return (
                <li key={machine} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2">
                  <p className="min-w-0 flex-1 basis-52">
                    <strong>{getMachineLabel(machine)}</strong>{" "}
                    {isBlocked ? (
                      <span className="text-bad-ink">anulada por no mantención</span>
                    ) : (
                      <span className="text-ink-2">{describeMachine(machine)}</span>
                    )}
                    {asked ? (
                      <span className="block text-warn-ink">
                        {asked.por_name || "Alguien"} pidió {isBlocked ? "quitar la anulación" : "que no haya mantención"}.
                        Falta que el administrador responda.
                      </span>
                    ) : rejected ? (
                      <span className="block text-bad-ink">
                        El administrador rechazó la solicitud{rejected.motivo ? `: ${rejected.motivo}` : "."}
                      </span>
                    ) : null}
                  </p>
                  {isPast || asked || !plan.available || plan.offline ? null : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={`${getMachineLabel(machine)}: ${isBlocked ? "pedir que se quite la anulación" : "pedir que no haya mantención"}`}
                      onClick={() => (isBlocked ? setUnlocking : setAsking)({ day, machine })}
                    >
                      {isBlocked ? "Pedir quitarla" : "Pedir anular"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}

        {loading ? null : (
          <>
            <div className="segmented w-full *:flex-1 sm:w-auto" role="group" aria-label="Qué pautas ver">
              <button type="button" aria-pressed={mode === "free"} onClick={() => setMode("free")}>
                Por asignar ({free.length})
              </button>
              <button type="button" aria-pressed={mode === "taken"} onClick={() => setMode("taken")}>
                Asignadas ({taken.length})
              </button>
            </div>
            <DayPautas
              key={`${day}-${mode}`}
              mode={mode}
              day={day}
              orders={mode === "free" ? free : taken}
              people={people}
              person={person}
              onPersonChange={setPerson}
              checkDay={checkDay}
              emptyText={emptyText}
              user={user}
              onDone={showChanges}
            />
          </>
        )}
      </div>

      {asking ? (
        <ChangeRequestDialog cell={asking} user={user} onClose={() => setAsking(null)} onDone={finish} />
      ) : null}
      {unlocking ? (
        <UnlockDialog
          cell={unlocking}
          days={monthDays}
          machines={blocked}
          orders={all}
          plan={plan}
          user={user}
          onClose={() => setUnlocking(null)}
          onDone={finish}
        />
      ) : null}
    </div>
  );
}
