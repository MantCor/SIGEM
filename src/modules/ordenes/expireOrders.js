/** Marca como vencidas las órdenes que pasaron su plazo. */
import { getCacheItem } from "@/core/data";
import { runPool } from "@/shared/runPool";
import { toInt } from "@/shared/toInt";
import { isAssigned, isOrderExpired } from "./expiration";
import { CACHE_ORDERS_KEY } from "./orderCache";
import { changeOrder, changeOrders } from "./orderWrites";

const markExpired = (order) => ({ info: { ...(order.info || {}), status: 4 } });
const expiringCodes = new Set();

/**
 * Marca como vencidas (4) las órdenes asignadas que pasaron su plazo. Las
 * devuelve ya marcadas y lo guarda en segundo plano.
 */
export function expireOverdueOrders(orders) {
  const now = new Date();
  const overdue = orders.filter((order) => {
    const status = toInt(order?.info?.status) ?? 0;
    return (status === 0 || status === 1) && isAssigned(order) && isOrderExpired(order, now);
  });
  if (!overdue.length) return orders;

  const toSave = overdue.filter((order) => !expiringCodes.has(toInt(order.code)));
  toSave.forEach((order) => expiringCodes.add(toInt(order.code)));
  runPool(toSave, 6, async (order) => {
    try {
      await changeOrder(order.code, markExpired, {
        existingOrder: order,
        skipNotify: true,
      });
    } catch (err) {
      console.warn(`[SIGEM] No se pudo marcar vencida la orden ${order.code}:`, err);
    } finally {
      expiringCodes.delete(toInt(order.code));
    }
  });

  const codes = new Set(overdue.map((order) => order.code));
  return orders.map((order) =>
    codes.has(order.code) ? { ...order, ...markExpired(order) } : order,
  );
}

/** Marca como vencidas las órdenes indicadas que sigan pendientes o en progreso. */
export async function markOrdersExpired(orderCodes) {
  const wanted = new Set((Array.isArray(orderCodes) ? orderCodes : []).map(toInt));
  const local = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  const codes = local
    .filter((o) => wanted.has(toInt(o.code)) && [0, 1].includes(toInt(o.info?.status)))
    .map((o) => toInt(o.code));
  if (!codes.length) return { expiredMarked: 0, restored: 0 };
  const { successful } = await changeOrders(codes, markExpired, {
    reason: "orders-expired",
  });
  return { expiredMarked: successful.length, restored: 0 };
}
