/**
 * Checklist del mantenedor. Cada checklist cubre las pautas que ya completó y
 * que todavía no tienen una; las que complete después van en la siguiente.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/Context/AuthContext";
import { listChecklistWork } from "@/utils/APIdb";

const EMPTY = { userCode: null, open: [], completed: [] };
const ChecklistContext = createContext({ ...EMPTY, ready: false, isVisible: false });

export const useChecklistWork = () => useContext(ChecklistContext);

export function ChecklistProvider({ children }) {
  const { user } = useAuth();
  const userCode = user?.role === "mantenedor" ? Number(user.code) || null : null;
  const [work, setWork] = useState(EMPTY);

  const load = useCallback(async () => {
    try {
      return { userCode, ...(await listChecklistWork(userCode)) };
    } catch (err) {
      console.error("No se pudo leer qué pautas faltan en la checklist", err);
      return null;
    }
  }, [userCode]);

  useEffect(() => {
    if (!userCode) return undefined;
    let active = true;
    let turn = 0;
    const refresh = async () => {
      const mine = ++turn;
      const next = await load();
      // Si falla se conserva lo último que se supo.
      if (active && next && mine === turn) setWork(next);
    };
    refresh();
    window.addEventListener("orders:changed", refresh);
    window.addEventListener("online", refresh);
    return () => {
      active = false;
      window.removeEventListener("orders:changed", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [userCode, load]);

  const value = useMemo(() => {
    const ready = userCode !== null && work.userCode === userCode;
    const current = ready ? work : EMPTY;
    return {
      ready,
      open: current.open,
      completed: current.completed,
      // Sin pautas no hay nada que revisar, así que no se muestra.
      isVisible: current.open.length + current.completed.length > 0,
    };
  }, [work, userCode]);

  return <ChecklistContext value={value}>{children}</ChecklistContext>;
}
