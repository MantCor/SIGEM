/** Consultas de órdenes de cada pantalla. */
import { toInt } from "@/shared/toInt";
import {
  flushOfflineQueue,
  fetchAllInChunks,
  supabase,
  isTransientError,
  toRejection,
  getCacheItem,
} from "@/core/data";
import {
  withPendingChanges,
  updateOrdersCache,
  mergeOrdersIntoCache,
  isVisible,
  readCachedOrders,
  CACHE_ORDERS_KEY,
} from "./orderCache";
import { expireOverdueOrders } from "./expireOrders";
import { getStatus, hasAssignment } from "./orderInfo";

export const hasSpeciality = (sid) => (order) =>
  toInt(
    order?.info?.Especialidad_id ?? order?.info?.especialidad_id ?? order?.speciality,
  ) === sid;

export const hasStatus = (...statuses) => (order) =>
  statuses.includes(toInt(order?.info?.status) ?? 0);

/** Lee del servidor todas las que cumplen la consulta, aunque pasen de 1.000. */
export const fetchOrders = (buildQuery) =>
  fetchAllInChunks((from, to) =>
    buildQuery(supabase.from("orders")).order("code", { ascending: true }).range(from, to),
  );

/**
 * Consulta órdenes enviando antes lo pendiente. Sin conexión responde con la
 * caché, filtrada igual que la consulta (`matches`).
 * `replaceCache` solo se usa cuando la consulta trae todas las órdenes completas.
 */
export async function queryOrders(buildQuery, { matches, replaceCache = false }) {
  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      const rows = withPendingChanges(await fetchOrders(buildQuery));
      if (replaceCache) await updateOrdersCache(() => rows);
      else await mergeOrdersIntoCache(rows);
      return rows.filter(isVisible);
    } catch (err) {
      if (!isTransientError(err)) throw toRejection(err);
      console.warn("[SIGEM] Sin conexión: se usan las órdenes guardadas.", err);
    }
  }
  return readCachedOrders(matches);
}

/** Igual que fetchOrders, pero si el servidor no responde usa todo lo guardado en el equipo. */
export async function fetchOrdersOrStored(buildQuery) {
  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      return await fetchOrders(buildQuery);
    } catch (err) {
      console.warn("[SIGEM] Falló la consulta de órdenes, se usa la caché:", err);
    }
  }
  return (await getCacheItem(CACHE_ORDERS_KEY)) || [];
}

/** ADMIN: todas las órdenes. */
export async function listOrders() {
  return expireOverdueOrders(
    await queryOrders((table) => table.select("*"), { replaceCache: true }),
  );
}

/** SUPERVISOR: todas las órdenes de su especialidad, sin el detalle de tareas. */
export async function listOrdersSupervisor(specialityId) {
  const sid = toInt(specialityId);
  if (!Number.isFinite(sid)) return [];
  return expireOverdueOrders(
    await queryOrders(
      (table) =>
        table
          .select("code,info,updated_at")
          .filter("info->>Especialidad_id", "eq", String(sid)),
      { matches: hasSpeciality(sid) },
    ),
  );
}

/** PLANIFICADO: órdenes de una especialidad o de todas, con o sin responsable. */
export async function listOrdersPlanificado(specialityId = null) {
  const sid = toInt(specialityId ?? "");
  const bySpeciality = Number.isFinite(sid);

  return expireOverdueOrders(
    await queryOrders(
      (table) => {
        const query = table.select("code,info,tasks,updated_at");
        return bySpeciality
          ? query.filter("info->>Especialidad_id", "eq", String(sid))
          : query;
      },
      { matches: (order) => !bySpeciality || hasSpeciality(sid)(order) },
    ),
  );
}

/** ADMIN: órdenes terminadas, anuladas o vencidas. */
export async function listOrdersReview() {
  return queryOrders(
    (table) =>
      table
        .select("code,info,tasks,updated_at")
        .in("info->>status", ["2", "3", "4"]),
    { matches: hasStatus(2, 3, 4) },
  );
}

/** Órdenes completas a partir de sus códigos, por ejemplo para firmar un lote. */
export async function getOrdersByCodes(codes, chunkSize = 200) {
  const orders = [];
  for (let i = 0; i < codes.length; i += chunkSize) {
    const chunk = codes.slice(i, i + chunkSize);
    const wanted = new Set(chunk.map(toInt));
    orders.push(
      ...(await queryOrders((table) => table.select("*").in("code", chunk), {
        matches: (order) => wanted.has(toInt(order.code)),
      })),
    );
  }
  return orders;
}

/**
 * SUPERVISOR: Trae única y exclusivamente las órdenes de su especialidad
 */
function sortByProximoVenc(list) {
  const parseDate = (str) => {
    if (!str || typeof str !== "string") return Infinity; // Nulos o inválidos al final
    const parts = str.split("/").map(Number);
    if (parts.length !== 3) return Infinity;

    const [day, month, year] = parts;
    // 2000 + year convierte '26' en 2026; month es 0-indexed en JS
    return new Date(2000 + year, month - 1, day).getTime();
  };

  return [...list].sort((a, b) => {
    const timeA = parseDate(a.info?.["Proximo Venc."]);
    const timeB = parseDate(b.info?.["Proximo Venc."]);
    return timeA - timeB;
  });
}

// Órdenes de una especialidad, primero las que vencen antes.
async function fetchBySpeciality(specialityId, { select = "*", narrow, matches }) {
  const sid = toInt(specialityId);
  if (!Number.isFinite(sid)) return [];
  return sortByProximoVenc(
    await queryOrders(
      (table) =>
        narrow(
          table
            .select(select)
            .filter("info->>Especialidad_id", "eq", String(sid)),
        ),
      { matches: (order) => hasSpeciality(sid)(order) && matches(order) },
    ),
  );
}

export const fetchOrdersBySpecialityReview = (specialityId) =>
  fetchBySpeciality(specialityId, {
    select: "code,info,tasks,updated_at",
    narrow: (query) => query.in("info->>status", ["2", "3", "4"]),
    matches: hasStatus(2, 3, 4),
  });

/**
 * SUPERVISOR: lo que muestra su calendario. Las abiertas y vencidas vienen
 * completas; de las terminadas basta saber de qué máquina y día son.
 */
export async function listOrdersCalendar(specialityId) {
  const [open, done] = await Promise.all([
    fetchBySpeciality(specialityId, {
      narrow: (query) => query.in("info->>status", ["0", "1", "4"]),
      matches: hasStatus(0, 1, 4),
    }),
    fetchBySpeciality(specialityId, {
      select: "code,info,updated_at",
      narrow: (query) => query.filter("info->>status", "eq", "2"),
      matches: hasStatus(2),
    }),
  ]);
  return [...expireOverdueOrders(open), ...done];
}

/** MANTENEDOR: sus órdenes pendientes y en progreso. */
export async function fetchOrdersByAssignedUser(userCode) {
  const uid = toInt(userCode);
  if (!uid) return [];
  return expireOverdueOrders(
    await queryOrders(
      (table) =>
        table
          .select("*")
          .contains("info", { asignado_a_code: uid })
          .in("info->>status", ["0", "1"]),
      {
        matches: (order) =>
          hasStatus(0, 1)(order) &&
          toInt(order?.info?.asignado_a_code ?? order?.info?.["Asignado a Code"]) === uid,
      },
    ),
  );
}

/** ADMIN: órdenes abiertas que alguien tiene asignadas o en progreso. */
export async function listAssignedOrdersState01() {
  const orders = await fetchOrdersOrStored((table) =>
    table.select("*").in("info->>status", ["0", "1"]),
  );
  return orders.filter(
    (order) => (getStatus(order) === 0 && hasAssignment(order)) || getStatus(order) === 1,
  );
}
