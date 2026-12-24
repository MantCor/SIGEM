/** Aviso al administrador con las solicitudes que esperan su respuesta. */
import { useState, useEffect } from "react";
import { formatDayShort, formatDayNumeric } from "@/shared/dateRange";
import { getMachineLabel } from "@/core/machines";
import { getMachineKey } from "@/modules/ordenes";
import { groupCells } from "./maintenancePlan";
import { useRequests } from "./RequestsContext";
import UnlockDialog from "./UnlockDialog";
import NoMaintenanceDialog from "./NoMaintenanceDialog";
import OrderRequestDialog from "./OrderRequestDialog";

const describe = (request) => {
  if (request.keys) {
    const cells = groupCells(request.keys)
      .map(({ machine, days }) => `${getMachineLabel(machine)}, ${days.map(formatDayShort).join(", ")}`)
      .join(" · ");
    return `${request.kind === "unlock" ? "Quitar la anulación" : "Anular por no mantención"}: ${cells}`;
  }
  const { orders } = request;
  const what = orders.length === 1 ? `la pauta ${orders[0].code}` : `${orders.length} pautas`;
  const machines = [...new Set(orders.map(getMachineKey))].map(getMachineLabel).join(", ");
  return request.kind === "mover"
    ? `Mover ${what} al ${formatDayNumeric(request.date)}: ${machines}`
    : `Anular ${what}: ${machines}`;
};

export default function RequestsPanel({ orders, user, onDone }) {
  const { requests, plan, refresh } = useRequests();
  const [reviewing, setReviewing] = useState(null);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const close = () => setReviewing(null);
  const finish = (message) => {
    close();
    onDone(message);
  };
  const dialog = { request: reviewing, user, onClose: close, onDone: finish };

  return (
    <>
      {requests.length ? (
        <section className="rounded-xl border border-warn bg-warn-soft p-4 text-warn-ink" aria-labelledby="requests-title">
          <h2 id="requests-title" className="font-bold">
            {requests.length === 1 ? "1 solicitud por responder" : `${requests.length} solicitudes por responder`}
          </h2>
          <ul className="mt-2 max-h-72 space-y-2 overflow-y-auto" tabIndex={requests.length > 4 ? 0 : undefined}>
            {requests.map((request) => (
              <li key={request.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <p className="min-w-0 flex-1 basis-60">
                  <strong>{describe(request)}</strong>
                  <span className="block break-words">
                    {request.by || "Alguien sin registrar"}: {request.detail || request.reason || "sin motivo"}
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
      {!reviewing ? null : reviewing.kind === "unlock" ? (
        <UnlockDialog {...dialog} orders={orders} plan={plan} />
      ) : reviewing.kind === "block" ? (
        <NoMaintenanceDialog {...dialog} cells={new Set(reviewing.keys)} orders={orders} canSavePlan />
      ) : (
        <OrderRequestDialog {...dialog} />
      )}
    </>
  );
}
