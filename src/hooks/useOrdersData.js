import { useCallback, useEffect, useMemo, useState } from "react";
import { isOrderExpired, listUsers } from "@/utils/APIdb";
import { buildOrderRow } from "@/utils/orderMetrics";

/** Carga órdenes y usuarios una sola vez y los entrega como filas simples. */
export function useOrdersData(loadOrders) {
  const [orders, setOrders] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [orderList, userList] = await Promise.all([loadOrders(), listUsers()]);
      setOrders(Array.isArray(orderList) ? orderList : []);
      setUsers(Array.isArray(userList) ? userList : []);
      setUpdatedAt(new Date());
    } catch (err) {
      console.error("[Métricas] Error al cargar órdenes:", err);
      setError("No se pudieron cargar las órdenes. Revisa la conexión y vuelve a intentar.");
    } finally {
      setLoading(false);
    }
  }, [loadOrders]);

  useEffect(() => {
    reload();
    window.addEventListener("orders:changed", reload);
    window.addEventListener("users:changed", reload);
    return () => {
      window.removeEventListener("orders:changed", reload);
      window.removeEventListener("users:changed", reload);
    };
  }, [reload]);

  const rows = useMemo(() => {
    const usersByCode = new Map(users.map((u) => [Number(u.code), u]));
    return orders.map((order) =>
      buildOrderRow(order, { usersByCode, isExpired: isOrderExpired }),
    );
  }, [orders, users]);

  return { rows, users, loading, error, updatedAt, reload };
}
