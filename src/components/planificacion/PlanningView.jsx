/**
 * ADMIN. Qué máquinas tienen mantención cada día. Las pautas de esas máquinas
 * las asigna a su equipo el supervisor de cada especialidad.
 */
import { useMemo, useState } from "react";
import ChangeMachineDialog from "./ChangeMachineDialog";
import MachineBoard from "./MachineBoard";
import NoMaintenanceDialog from "./NoMaintenanceDialog";
import RangeCalendar, { DateRangeField } from "./RangeCalendar";
import UnlockDialog from "./UnlockDialog";
import { useRequests } from "@/Context/RequestsContext";
import { cellKey, countPlanned, splitCellKey } from "@/utils/maintenancePlan";

export default function PlanningView({
  range,
  onRangeChange,
  days,
  machines,
  orders,
  plan,
  machineMarks,
  storageKey,
  user,
  onDone,
}) {
  // Casillas elegidas para anular; null cuando no se está anulando.
  const [blocking, setBlocking] = useState(null);
  const [confirmingBlock, setConfirmingBlock] = useState(false);
  const { requests, plan: requestsPlan } = useRequests();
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
  /** Cómo está una máquina un día. */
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

  // Si un supervisor ya pidió quitar esa anulación, se le responde.
  const request =
    unlocking &&
    requests.find(({ kind, keys }) => kind === "unlock" && keys.includes(cellKey(unlocking.day, unlocking.machine)));

  const calendarProps = { value: range, onChange: onRangeChange, counts: dayCounts };

  return (
    <div className="min-w-0">
      <h1 className="sr-only">Definir mantenciones</h1>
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
        blocking={blocking}
        onBlockingChange={setBlocking}
        onBlock={() => setConfirmingBlock(true)}
        onUnlock={setUnlocking}
        onChange={setChanging}
      />
      {confirmingBlock ? (
        <NoMaintenanceDialog
          cells={blocking}
          orders={orders}
          canSavePlan={plan.available && !plan.offline}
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
