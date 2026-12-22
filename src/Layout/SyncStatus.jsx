/** Avisa si hay cambios que no han llegado al servidor o que este rechazó. */
import { useCallback, useEffect, useState } from "react";
import {
  discardRejectedChanges,
  flushOfflineQueue,
  getSyncStatus,
  retryRejectedChanges,
} from "@/utils/APIdb";

const describe = ({ payload, reason }) =>
  `${payload?.code ? `${payload.updates && !payload.updates.info ? "Usuario" : "Orden"} ${payload.code}: ` : ""}${reason}`;

export default function SyncStatus() {
  const [status, setStatus] = useState(getSyncStatus);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const refresh = () => setStatus(getSyncStatus());
    window.addEventListener("sync:changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("sync:changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const run = useCallback(async (action) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  }, []);

  const { pending, rejected } = status;
  if (!pending && !rejected.length) return null;

  return (
    <div
      role="status"
      className={`shrink-0 border-b px-4 py-2 text-sm ${
        rejected.length
          ? "border-rose-200 bg-rose-50 text-rose-900"
          : "border-amber-200 bg-amber-50 text-amber-900"
      }`}
    >
      {rejected.length ? (
        <div>
          <p className="font-semibold">
            {rejected.length === 1
              ? "Un cambio no se guardó en el servidor."
              : `${rejected.length} cambios no se guardaron en el servidor.`}
          </p>
          <ul className="max-h-24 overflow-y-auto">
            {rejected.map((item) => (
              <li key={`${item.timestamp}-${item.payload?.code}`}>{describe(item)}</li>
            ))}
          </ul>
          <div className="mt-1 flex gap-4">
            <button
              type="button"
              className="cursor-pointer font-semibold underline disabled:opacity-50"
              disabled={busy}
              onClick={() => run(retryRejectedChanges)}
            >
              Reintentar
            </button>
            <button
              type="button"
              className="cursor-pointer font-semibold underline disabled:opacity-50"
              disabled={busy}
              onClick={discardRejectedChanges}
            >
              Descartar
            </button>
          </div>
        </div>
      ) : null}
      {pending ? (
        <p className="flex flex-wrap gap-x-4">
          <span>
            {pending === 1
              ? "Hay un cambio guardado en este equipo que aún no se envía."
              : `Hay ${pending} cambios guardados en este equipo que aún no se envían.`}
          </span>
          <button
            type="button"
            className="cursor-pointer font-semibold underline disabled:opacity-50"
            disabled={busy}
            onClick={() => run(flushOfflineQueue)}
          >
            {busy ? "Enviando…" : "Enviar ahora"}
          </button>
        </p>
      ) : null}
    </div>
  );
}
