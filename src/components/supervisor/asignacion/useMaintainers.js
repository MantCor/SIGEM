import { useCallback, useEffect, useState } from "react";
import { listUsers } from "@/utils/APIdb";
import { getActiveMaintainers } from "@/utils/assignableOrders";
import { isInTeam } from "@/utils/people";

/** Mantenedores activos del equipo de quien supervisa. */
export function useMaintainers(user) {
  const [maintainers, setMaintainers] = useState([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const users = await listUsers();
      setMaintainers(
        getActiveMaintainers(Array.isArray(users) ? users : [], user.speciality).filter((person) =>
          isInTeam(person, user),
        ),
      );
      setError("");
    } catch (err) {
      setError(err?.message || "No se pudo cargar la lista de mantenedores.");
    }
  }, [user]);

  useEffect(() => {
    load();
    window.addEventListener("users:changed", load);
    return () => window.removeEventListener("users:changed", load);
  }, [load]);

  return { maintainers, error, reload: load };
}
