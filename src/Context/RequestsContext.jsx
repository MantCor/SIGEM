/**
 * Solicitudes que esperan al administrador: anular o mover pautas y anular o
 * desbloquear máquinas. Solo las consulta él, que es quien las responde.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/Context/AuthContext";
import { listRequests, watchMachinePlan } from "@/utils/APIdb";
import { getMachineStates } from "@/utils/maintenancePlan";

const EMPTY = { requests: [], changes: [] };
const RequestsContext = createContext({
  requests: [],
  plan: { changes: [], states: new Map() },
  refresh: () => {},
});

export const useRequests = () => useContext(RequestsContext);

export function RequestsProvider({ children }) {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [result, setResult] = useState(EMPTY);

  const turn = useRef(0);

  const refresh = useCallback(async () => {
    if (!isAdmin) return;
    const mine = ++turn.current;
    try {
      const next = await listRequests();
      if (mine === turn.current) setResult(next);
    } catch (err) {
      // Se conserva lo último que se supo.
      console.warn("No se pudieron leer las solicitudes", err);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return undefined;
    refresh();
    const stop = watchMachinePlan(refresh);
    window.addEventListener("orders:changed", refresh);
    return () => {
      turn.current += 1; // Una respuesta que venga en camino ya no cuenta
      stop();
      window.removeEventListener("orders:changed", refresh);
      setResult(EMPTY);
    };
  }, [isAdmin, refresh]);

  const value = useMemo(
    () => ({
      requests: result.requests,
      plan: { changes: result.changes, states: getMachineStates(result.changes) },
      refresh,
    }),
    [result, refresh],
  );

  return <RequestsContext value={value}>{children}</RequestsContext>;
}
