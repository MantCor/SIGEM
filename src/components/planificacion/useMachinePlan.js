import { useCallback, useEffect, useMemo, useState } from "react";
import { listMachinePlan } from "@/utils/APIdb";
import { cellKey } from "@/utils/maintenancePlan";

const EMPTY = { available: true, offline: false, changes: [], error: "", period: null };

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
      if (active && mine === turn) setResult({ ...next, period });
    };
    refresh();
    window.addEventListener("machine-plan:changed", refresh);
    window.addEventListener("online", refresh);
    return () => {
      active = false;
      window.removeEventListener("machine-plan:changed", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [load, period]);

  // Vale el último cambio de cada día y máquina.
  return useMemo(
    () => ({
      ...result,
      // Hasta que llega la respuesta no se sabe qué está bloqueado esos días.
      loading: result.period !== period,
      states: new Map(result.changes.map((row) => [cellKey(row.fecha, row.maquina), row.estado])),
    }),
    [result, period],
  );
}
