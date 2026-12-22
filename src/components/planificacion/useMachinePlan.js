import { useCallback, useEffect, useMemo, useState } from "react";
import { listMachinePlan } from "@/utils/APIdb";
import { cellKey } from "@/utils/maintenancePlan";

/** Máquinas con mantención del período y todos sus cambios. */
export function useMachinePlan({ from, to }) {
  const [result, setResult] = useState({ available: true, offline: false, changes: [], error: "" });

  const load = useCallback(async () => {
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
  }, [from, to]);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const next = await load();
      if (active) setResult(next);
    };
    refresh();
    window.addEventListener("machine-plan:changed", refresh);
    window.addEventListener("online", refresh);
    return () => {
      active = false;
      window.removeEventListener("machine-plan:changed", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [load]);

  // Vale el último cambio de cada día y máquina.
  return useMemo(
    () => ({
      ...result,
      states: new Map(result.changes.map((row) => [cellKey(row.fecha, row.maquina), row.estado])),
    }),
    [result],
  );
}
