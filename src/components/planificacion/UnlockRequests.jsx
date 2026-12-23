/** Aviso al administrador con las solicitudes para quitar anulaciones. */
import { useState } from "react";
import { useUnlockRequests } from "@/Context/UnlockRequestsContext";
import { formatDayShort } from "@/utils/dateRange";
import { getMachineLabel, groupCells } from "@/utils/maintenancePlan";
import UnlockDialog from "./UnlockDialog";

export default function UnlockRequests({ orders, user, onDone }) {
  const { requests, plan } = useUnlockRequests();
  const [reviewing, setReviewing] = useState(null);

  return (
    <>
      {requests.length ? (
        <section className="rounded-xl border border-warn bg-warn-soft p-4 text-warn-ink" aria-labelledby="requests-title">
          <h2 id="requests-title" className="font-bold">
            {requests.length === 1
              ? "1 solicitud para quitar una anulación"
              : `${requests.length} solicitudes para quitar anulaciones`}
          </h2>
          <ul className="mt-2 space-y-2">
            {requests.map((request) => (
              <li key={request.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <p className="min-w-0 flex-1 basis-60">
                  <strong>
                    {groupCells(request.keys)
                      .map(({ machine, days }) => `${getMachineLabel(machine)}: ${days.map(formatDayShort).join(", ")}`)
                      .join(" · ")}
                  </strong>
                  <span className="block break-words">
                    {request.by || "Alguien sin registrar"}: {request.reason || "sin motivo"}
                  </span>
                </p>
                <button type="button" className="btn btn-sm" onClick={() => setReviewing(request)}>
                  Revisar
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {reviewing ? (
        <UnlockDialog
          request={reviewing}
          orders={orders}
          plan={plan}
          user={user}
          onClose={() => setReviewing(null)}
          onDone={(message) => {
            setReviewing(null);
            onDone(message);
          }}
        />
      ) : null}
    </>
  );
}
