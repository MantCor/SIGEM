/** Planificación de pautas: máquinas con mantención, pautas y trabajos extra. */
import { useState } from "react";
import ChangeMachineDialog from "./ChangeMachineDialog";
import ExtraWorkDialog from "./ExtraWorkDialog";
import MachineBoard from "./MachineBoard";
import NoMaintenanceDialog from "./NoMaintenanceDialog";
import PautasPlanner from "./PautasPlanner";
import UnlockDialog from "./UnlockDialog";

export default function PlanningView({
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
  const [extraDate, setExtraDate] = useState(null);
  const [unlocking, setUnlocking] = useState(null);
  const [changing, setChanging] = useState(null);

  // Al mirar otros días se termina de anular: quedarían casillas elegidas sin verse.
  const period = `${days[0]}|${days.at(-1)}`;
  const [blockingPeriod, setBlockingPeriod] = useState(period);
  if (blockingPeriod !== period) {
    setBlockingPeriod(period);
    setBlocking(null);
  }

  return (
    <div className="min-w-0 space-y-3">
      <MachineBoard
        days={days}
        machines={machines}
        orders={orders}
        plan={plan}
        machineMarks={machineMarks}
        storageKey={storageKey}
        blocking={blocking}
        onBlockingChange={setBlocking}
        onBlock={() => setConfirmingBlock(true)}
        onUnlock={setUnlocking}
        onChange={setChanging}
      />
      <PautasPlanner
        days={days}
        machines={machines}
        orders={orders}
        maintainers={maintainers}
        plan={plan}
        fixedSpeciality={fixedSpeciality}
        storageKey={storageKey}
        user={user}
        onUnlock={setUnlocking}
        onNewExtra={setExtraDate}
        onDone={onDone}
      />
      {confirmingBlock ? (
        <NoMaintenanceDialog
          cells={blocking}
          machines={machines}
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
          cell={unlocking}
          days={days}
          machines={machines}
          orders={orders}
          plan={plan}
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
      {extraDate !== null ? (
        <ExtraWorkDialog
          orders={orders}
          maintainers={maintainers}
          initialDate={extraDate}
          fixedSpeciality={fixedSpeciality}
          user={user}
          onClose={() => setExtraDate(null)}
          onDone={(message) => {
            setExtraDate(null);
            onDone(message);
          }}
        />
      ) : null}
    </div>
  );
}
