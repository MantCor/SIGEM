/** Planificación de pautas: máquinas con mantención, pautas y trabajos extra. */
import { useState } from "react";
import ExtraWorkDialog from "./ExtraWorkDialog";
import MachineBoard from "./MachineBoard";
import NoMaintenanceDialog from "./NoMaintenanceDialog";
import PautasPlanner from "./PautasPlanner";

export default function PlanningView({
  days,
  machines,
  orders,
  maintainers,
  plan,
  fixedSpeciality,
  user,
  onDone,
}) {
  const [noMaintenance, setNoMaintenance] = useState(null);
  const [extraDate, setExtraDate] = useState(null);

  return (
    <div className="min-w-0 space-y-3">
      <MachineBoard
        key={days.join()}
        days={days}
        machines={machines}
        orders={orders}
        plan={plan}
        user={user}
        onNoMaintenance={setNoMaintenance}
        onDone={onDone}
      />
      <PautasPlanner
        days={days}
        machines={machines}
        orders={orders}
        maintainers={maintainers}
        plan={plan}
        fixedSpeciality={fixedSpeciality}
        user={user}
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
