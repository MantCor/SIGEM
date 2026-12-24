/** Órdenes guardadas en el equipo, con lo que esta persona hizo y aún no se envía. */
import { toInt } from "@/shared/toInt";
import { getCacheItem, setCacheItem, getOfflineQueue } from "@/core/data";
import { canReadMachine } from "@/core/people";
import { applyOrderPatch } from "./orderPatch";
import { getMachineKey } from "./orderInfo";

export const CACHE_ORDERS_KEY = "sigem_cache_orders";

// Las lecturas y escrituras de la caché van de a una: varias a la vez se pisan.
let cacheTurn = Promise.resolve();

export function updateOrdersCache(change) {
  const run = cacheTurn.then(async () => {
    const current = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    await setCacheItem(CACHE_ORDERS_KEY, change(current));
  });
  cacheTurn = run.catch((err) =>
    console.warn("[SIGEM] No se pudo actualizar la caché local:", err),
  );
  return cacheTurn;
}

// Muchas consultas traen solo algunas columnas: se completan con lo guardado.
export const mergeOrdersIntoCache = (rows) =>
  updateOrdersCache((current) => {
    const byCode = new Map(current.map((o) => [toInt(o.code), o]));
    rows.forEach((row) => {
      const code = toInt(row.code);
      byCode.set(code, { ...byCode.get(code), ...row });
    });
    return Array.from(byCode.values());
  });

export const getPendingPatches = (code) =>
  getOfflineQueue()
    .filter((m) => m.type === "patch-order" && m.payload.code === code)
    .map((m) => m.payload.patch);

// Muestra lo que esta persona ya hizo aunque todavía no se haya enviado.
export const withPendingChanges = (rows) => {
  const patches = new Map();
  getOfflineQueue().forEach(({ type, payload }) => {
    if (type !== "patch-order") return;
    patches.set(payload.code, [...(patches.get(payload.code) || []), payload.patch]);
  });
  if (!patches.size) return rows;
  return rows.map((row) =>
    (patches.get(toInt(row.code)) || []).reduce(applyOrderPatch, row),
  );
};

// En Producción cada persona ve solo las pautas de sus máquinas.
export const isVisible = (order) => canReadMachine(getMachineKey(order));

export const readCachedOrders = async (matches = () => true) =>
  ((await getCacheItem(CACHE_ORDERS_KEY)) || []).filter((order) => isVisible(order) && matches(order));
