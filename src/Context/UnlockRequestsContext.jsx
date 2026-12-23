/**
 * Solicitudes de los supervisores para quitar una anulación por no mantención.
 * Solo las consulta el administrador, que es quien las responde.
 */
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/Context/AuthContext";
import { listUnlockRequests, watchMachinePlan } from "@/utils/APIdb";
import { getMachineStates } from "@/utils/maintenancePlan";

const EMPTY = { requests: [], changes: [] };
const UnlockRequestsContext = createContext({ requests: [], plan: { changes: [], states: new Map() } });

export const useUnlockRequests = () => useContext(UnlockRequestsContext);

export function UnlockRequestsProvider({ children }) {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [result, setResult] = useState(EMPTY);

  useEffect(() => {
    if (!isAdmin) return undefined;
    let active = true;
    let turn = 0;
    const refresh = async () => {
      const mine = ++turn;
      try {
        const next = await listUnlockRequests();
        if (active && mine === turn) setResult(next);
      } catch (err) {
        // Se conserva lo último que se supo.
        console.warn("No se pudieron leer las solicitudes", err);
      }
    };
    refresh();
    const stop = watchMachinePlan(refresh);
    return () => {
      active = false;
      stop();
      setResult(EMPTY);
    };
  }, [isAdmin]);

  const value = useMemo(
    () => ({
      requests: result.requests,
      plan: { changes: result.changes, states: getMachineStates(result.changes) },
    }),
    [result],
  );

  return <UnlockRequestsContext value={value}>{children}</UnlockRequestsContext>;
}
