import { useCallback, useEffect, useMemo, useState } from "react";
import { listMachinePlan, watchMachinePlan } from "@/utils/APIdb";
import { getMachineRequests, getMachineStates } from "@/utils/maintenancePlan";

const EMPTY = { available: true, offline: false, changes: [], error: "", period: null };

// Cada cambio es una fila nueva: si la última es la misma, no cambió nada.
const isSame = (a, b) =>
  a.period === b.period &&
  a.available === b.available &&
  a.offline === b.offline &&
  a.error === b.error &&
  a.changes.length === b.changes.length &&
  a.changes.at(-1)?.id === b.changes.at(-1)?.id;

/** Máquinas con mantención del período y todos sus cambios. */
export function useMachinePlan({ from, to }) {
  const [result, setResult] = useState(EMPTY);
  const period = from && to ? `${from}|${to}` : "";

  const load = useCallback(async () => {
    if (!period) return EMPTY;
    try {
      const next = await listMachinePlan({ from, to });
      return { offline: false, error: "", ...next };
    } catch (err) {
      return {
        available: true,
        offline: false,
        changes: [],
        error: `No se pudieron leer las máquinas: ${err?.message}`,
      };
    }
  }, [period, from, to]);

  useEffect(() => {
    let active = true;
    let turn = 0;
    const refresh = async () => {
      const mine = ++turn;
      const next = await load();
      // Solo vale la última consulta: una lenta no pisa a una más nueva.
      if (!active || mine !== turn) return;
      setResult((prev) => {
        // Si una consulta falla se conserva lo último que se supo de esos días.
        const known = next.error && prev.period === period ? { ...prev, error: next.error } : { ...next, period };
        return isSame(prev, known) ? prev : known;
      });
    };
    refresh();
    const stop = watchMachinePlan(refresh);
    return () => {
      active = false;
      stop();
    };
  }, [load, period]);

  return useMemo(
    () => ({
      ...result,
      // Hasta que llega la respuesta no se sabe qué está bloqueado esos días.
      loading: result.period !== period,
      states: getMachineStates(result.changes),
      requests: getMachineRequests(result.changes),
    }),
    [result, period],
  );
}
