import { useCallback, useEffect, useState } from "react";
import { listUsers } from "@/utils/APIdb";
import { getActiveMaintainers } from "@/utils/assignableOrders";

/** Mantenedores activos de la especialidad de quien supervisa. */
export function useMaintainers(speciality) {
  const [maintainers, setMaintainers] = useState([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const users = await listUsers();
      setMaintainers(getActiveMaintainers(Array.isArray(users) ? users : [], speciality));
      setError("");
    } catch (err) {
      setError(err?.message || "No se pudo cargar la lista de mantenedores.");
    }
  }, [speciality]);

  useEffect(() => {
    load();
    window.addEventListener("users:changed", load);
    return () => window.removeEventListener("users:changed", load);
  }, [load]);

  return { maintainers, error, reload: load };
}
