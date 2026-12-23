/** Planificación: qué máquinas tienen mantención cada día y sus pautas. */
import { useMemo, useState } from "react";
import ChangeMachineDialog from "./ChangeMachineDialog";
import MachineBoard from "./MachineBoard";
import NoMaintenanceDialog from "./NoMaintenanceDialog";
import PautasPlanner from "./PautasPlanner";
import RangeCalendar, { DateRangeField } from "./RangeCalendar";
import UnlockDialog from "./UnlockDialog";
import { useUnlockRequests } from "@/Context/UnlockRequestsContext";
import { cellKey, countPlanned, splitCellKey } from "@/utils/maintenancePlan";
import { formatChileISODate } from "@/utils/timezone";

export default function PlanningView({
  range,
  onRangeChange,
  days,
  machines,
  orders,
  maintainers,
  plan,
  machineMarks,
  storageKey,
  fixedSpeciality,
  user,
  onDone,
}) {
  // Casillas elegidas para anular; null cuando no se está anulando.
  const [blocking, setBlocking] = useState(null);
  const [confirmingBlock, setConfirmingBlock] = useState(false);
  const { requests, plan: requestsPlan } = useUnlockRequests();
  const [unlocking, setUnlocking] = useState(null);
  const [changing, setChanging] = useState(null);

  // Al mirar otros días se termina de anular: quedarían casillas elegidas sin verse.
  const period = `${days[0]}|${days.at(-1)}`;
  const [blockingPeriod, setBlockingPeriod] = useState(period);
  if (blockingPeriod !== period) {
    setBlockingPeriod(period);
    setBlocking(null);
  }

  const planned = useMemo(() => countPlanned(orders), [orders]);
  // El calendario cuenta lo mismo que suma cada columna de la tabla.
  const dayCounts = useMemo(() => {
    const counts = new Map();
    for (const [key, count] of planned) {
      const { fecha } = splitCellKey(key);
      counts.set(fecha, (counts.get(fecha) || 0) + count);
    }
    return counts;
  }, [planned]);
  /** Cómo está una máquina un día. Lo usan la tabla y la lista de pautas. */
  const getCell = (day, machine) => {
    const key = cellKey(day, machine);
    const count = planned.get(key) || 0;
    const mark = machineMarks.marks.get(key);
    const saved = plan.states.get(key);
    const locked = mark === undefined && saved === "sin";
    // Con pautas planificadas la máquina se detiene, aunque nadie la haya marcado.
    const on = !locked && (count > 0 || (mark ?? saved === "con"));
    return { key, count, locked, requested: locked && plan.requests.pending.has(key), on };
  };

  // Días de hoy en adelante en que cada máquina tiene mantención: ahí van sus
  // pautas. Sin la tabla de máquinas no hay marcas, así que valen todos.
  const today = formatChileISODate();
  const openDays = days.filter((day) => day >= today);
  const machineDays = new Map(
    machines
      .map((machine) => [machine, openDays.filter((day) => !plan.available || getCell(day, machine).on)])
      .filter(([, list]) => list.length),
  );
  // Si un supervisor ya pidió quitar esa anulación, se le responde.
  const request = unlocking && requests.find(({ keys }) => keys.includes(cellKey(unlocking.day, unlocking.machine)));

  const calendarProps = { value: range, onChange: onRangeChange, counts: dayCounts };

  return (
    <div className="min-w-0">
      <h1 className="sr-only">Planificar pautas</h1>
      <MachineBoard
        calendar={
          <>
            <div className="hidden lg:block">
              <RangeCalendar {...calendarProps} />
            </div>
            <div className="lg:hidden">
              <DateRangeField {...calendarProps} />
            </div>
          </>
        }
        days={days}
        machines={machines}
        getCell={getCell}
        plan={plan}
        machineMarks={machineMarks}
        storageKey={storageKey}
        isAdmin={user?.role === "admin"}
        blocking={blocking}
        onBlockingChange={setBlocking}
        onBlock={() => setConfirmingBlock(true)}
        onUnlock={setUnlocking}
        onChange={setChanging}
      />
      <div className="mt-12 border-t border-line-strong pt-8">
        <PautasPlanner
          openDays={openDays}
          machineDays={machineDays}
          orders={orders}
          maintainers={maintainers}
          plan={plan}
          fixedSpeciality={fixedSpeciality}
          storageKey={storageKey}
          user={user}
          onDone={onDone}
        />
      </div>
      {confirmingBlock ? (
        <NoMaintenanceDialog
          cells={blocking}
          orders={orders}
          canSavePlan={plan.available && !plan.offline}
          onlySpeciality={Boolean(fixedSpeciality)}
          user={user}
          onClose={() => setConfirmingBlock(false)}
          onDone={(message) => {
            setConfirmingBlock(false);
            setBlocking(null);
            onDone(message);
          }}
        />
      ) : null}
      {unlocking ? (
        <UnlockDialog
          cell={request ? undefined : unlocking}
          request={request}
          days={days}
          machines={machines}
          orders={orders}
          plan={request ? requestsPlan : plan}
          user={user}
          onClose={() => setUnlocking(null)}
          onDone={(message) => {
            setUnlocking(null);
            onDone(message);
          }}
        />
      ) : null}
      {changing ? (
        <ChangeMachineDialog
          cell={changing}
          days={days}
          machines={machines}
          orders={orders}
          maintainers={maintainers}
          plan={plan}
          user={user}
          onClose={() => setChanging(null)}
          onDone={(message) => {
            setChanging(null);
            onDone(message);
          }}
        />
      ) : null}
    </div>
  );
}
