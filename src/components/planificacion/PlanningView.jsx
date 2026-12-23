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
  const [noMaintenance, setNoMaintenance] = useState(null);
  const [extraDate, setExtraDate] = useState(null);
  const [unlocking, setUnlocking] = useState(null);
  const [changing, setChanging] = useState(null);

  return (
    <div className="min-w-0 space-y-3">
      <MachineBoard
        days={days}
        machines={machines}
        orders={orders}
        plan={plan}
        machineMarks={machineMarks}
        onNoMaintenance={setNoMaintenance}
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
      {noMaintenance ? (
        <NoMaintenanceDialog
          days={days}
          machines={machines}
          initial={noMaintenance}
          orders={orders}
          canSavePlan={plan.available && !plan.offline}
          onlySpeciality={Boolean(fixedSpeciality)}
          user={user}
          onClose={() => setNoMaintenance(null)}
          onDone={(message) => {
            setNoMaintenance(null);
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
