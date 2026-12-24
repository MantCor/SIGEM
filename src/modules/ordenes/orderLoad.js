/** Carga, revisión y borrado de órdenes completas (PDF, respaldos y limpieza). */
import { toInt } from "@/shared/toInt";
import { nowISO } from "@/shared/timezone";
import {
  supabase,
  getCacheItem,
  getOfflineQueue,
  flushOfflineQueue,
  bulkUpsertInChunks,
  isTransientError,
  toRejection,
  enqueueMutation,
} from "@/core/data";
import { getPdfCode } from "@/core/people";
import { CACHE_ORDERS_KEY, mergeOrdersIntoCache, updateOrdersCache } from "./orderCache";
import { calculateOrderStatus } from "./orderPatch";
import { notifyOrdersChanged } from "./ordersChanged";
import { getStatus, hasAssignment } from "./orderInfo";
import { fetchOrders, fetchOrdersOrStored } from "./orderQueries";
import { changeOrders, deleteOrdersIfUnassigned } from "./orderWrites";

const fetchOrdersWithoutSpeciality = () =>
  fetchOrders((table) => table.select("code, info").is("info->>Especialidad_id", null));

/** Órdenes que nadie ve porque su especialidad no se reconoció, por código. */
export async function listOrdersWithoutSpeciality() {
  const groups = new Map();
  for (const { info } of await fetchOrdersWithoutSpeciality()) {
    const code = getPdfCode(info?.Especialidad);
    if (!code) continue;
    const group = groups.get(code) ?? { code, text: info.Especialidad, count: 0 };
    group.count += 1;
    groups.set(code, group);
  }
  return [...groups.values()].sort((x, y) => y.count - x.count);
}

/** Entrega a una especialidad las órdenes con su código que estaban sin ninguna. */
export async function claimOrdersForSpeciality({ id, code }) {
  const codes = (await fetchOrdersWithoutSpeciality())
    .filter(({ info }) => getPdfCode(info?.Especialidad) === code)
    .map((order) => order.code);
  const { successful } = await changeOrders(
    codes,
    (order) => ({ info: { ...(order.info || {}), Especialidad_id: id }, tasks: order.tasks }),
    { reason: "speciality-saved" },
  );
  return successful.length;
}

/**
 * Obtiene los códigos de órdenes que ya existen en la base de datos
 * (revisando caché local, cola offline y Supabase).
 * @param {Array<number|string>} codes - Lista de códigos a verificar
 * @returns {Promise<Array<number>>} Lista de códigos que ya existen
 */
export async function getExistingOrderCodes(codes = []) {
  const numericCodes = Array.from(
    new Set((codes || []).map((c) => toInt(c)).filter(Boolean)),
  );
  if (!numericCodes.length) return [];

  const existing = new Set();

  // 1. Revisar caché local en IndexedDB
  try {
    const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    const localCodes = new Set(
      localOrders.map((o) => toInt(o.code)).filter(Boolean),
    );
    for (const code of numericCodes) {
      if (localCodes.has(code)) {
        existing.add(code);
      }
    }
  } catch (err) {
    console.warn("[SIGEM] Error leyendo caché local para órdenes existentes:", err);
  }

  // 2. Revisar mutaciones pendientes en cola offline
  try {
    const queue = getOfflineQueue();
    for (const item of queue) {
      if (item?.payload?.code) {
        const c = toInt(item.payload.code);
        if (c && numericCodes.includes(c)) existing.add(c);
      }
      if (Array.isArray(item?.payload)) {
        for (const r of item.payload) {
          const c = toInt(r?.code);
          if (c && numericCodes.includes(c)) existing.add(c);
        }
      }
    }
  } catch (err) {
    console.warn("[SIGEM] Error revisando cola offline:", err);
  }

  // 3. Consultar a Supabase (si estamos online)
  if (navigator.onLine) {
    try {
      await flushOfflineQueue();
      const CHUNK_SIZE = 200;
      for (let i = 0; i < numericCodes.length; i += CHUNK_SIZE) {
        const chunk = numericCodes.slice(i, i + CHUNK_SIZE);
        const { data, error } = await supabase
          .from("orders")
          .select("code")
          .in("code", chunk);

        if (error) {
          console.warn(
            "[SIGEM] Error consultando Supabase para órdenes existentes:",
            error,
          );
        } else if (Array.isArray(data)) {
          data.forEach((row) => {
            const c = toInt(row.code);
            if (c) existing.add(c);
          });
        }
      }
    } catch (err) {
      console.warn(
        "[SIGEM] Falló consulta de red para órdenes existentes:",
        err,
      );
    }
  }

  return Array.from(existing);
}

/**
 * Carga órdenes completas (por ejemplo, desde un PDF). Para cambiar una orden
 * que ya existe se usa changeOrder, que no pisa lo que hicieron otros.
 */
export async function bulkUpsertOrders(orders) {
  if (!Array.isArray(orders)) return 0;

  const recordsToUpsert = orders
    .map((o) => {
      const code = toInt(o.code || o?.info?.["Numero orden"]);
      if (!code) return null;

      const normalized = { ...o, code };
      if (normalized.tasks?.data) {
        normalized.info = {
          ...(normalized.info || {}),
          status: calculateOrderStatus(normalized.tasks.data),
        };
      }
      return {
        code: normalized.code,
        info: normalized.info || {},
        tasks: normalized.tasks || { data: [] },
        protocolos: o.protocolos || normalized.protocolos || [],
        updated_at: nowISO(),
      };
    })
    .filter(Boolean);

  if (!recordsToUpsert.length) return 0;

  let saved = false;
  if (navigator.onLine) {
    try {
      await bulkUpsertInChunks("orders", recordsToUpsert, { onConflict: "code" });
      saved = true;
    } catch (err) {
      if (!isTransientError(err)) throw toRejection(err);
    }
  }
  if (!saved) enqueueMutation("bulk-upsert", recordsToUpsert);

  await mergeOrdersIntoCache(recordsToUpsert);
  notifyOrdersChanged("bulk-upsert");
  return recordsToUpsert.length;
}

/** Vuelve a cargar las órdenes de un respaldo. */
export async function restoreOrders(orders) {
  if (!orders.length) return;
  if (navigator.onLine) {
    await bulkUpsertInChunks(
      "orders",
      orders.map((order) => ({
        code: toInt(order.code),
        info: order.info || {},
        tasks: order.tasks || { data: [] },
        protocolos: order.protocolos || [],
        updated_at: nowISO(),
      })),
      { onConflict: "code" },
    );
  } else {
    enqueueMutation("bulk-upsert", orders);
  }
  await mergeOrdersIntoCache(orders);
}

/** ADMIN: órdenes pendientes que nadie tiene asignadas. */
export async function listUnassignedOrders() {
  const orders = await fetchOrdersOrStored((table) =>
    table.select("*").filter("info->>status", "eq", "0"),
  );
  return orders.filter((order) => getStatus(order) === 0 && !hasAssignment(order));
}

/**
 * ADMIN: Elimina permanentemente todas las órdenes sin asignar (estado 0 sin mantenedor).
 *
 * @param {Object} [_executorUser] - Usuario que ejecuta la acción
 * @returns {Promise<{ count: number, deletedCodes: Array<number> }>}
 */
export async function deleteUnassignedOrders(_executorUser = null) {
  const unassignedOrders = await listUnassignedOrders();

  if (!unassignedOrders.length) {
    return { count: 0, deletedCodes: [] };
  }

  const codesToDelete = unassignedOrders
    .map((o) => toInt(o.code))
    .filter(Boolean);

  if (!codesToDelete.length) {
    return { count: 0, deletedCodes: [] };
  }

  const codesSet = new Set(codesToDelete);
  let deleted = false;
  if (navigator.onLine) {
    try {
      await deleteOrdersIfUnassigned(codesToDelete);
      deleted = true;
    } catch (err) {
      if (!isTransientError(err)) throw toRejection(err);
    }
  }
  if (!deleted) enqueueMutation("bulk-delete-orders", codesToDelete);
  await updateOrdersCache((current) =>
    current.filter((o) => !codesSet.has(toInt(o.code))),
  );

  notifyOrdersChanged("orders-deleted");

  return {
    count: codesToDelete.length,
    deletedCodes: codesToDelete,
  };
}
