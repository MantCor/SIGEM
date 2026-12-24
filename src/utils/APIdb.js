/**
 * @file APIdb.js
 * @description Servidor-Bridge wrapper para Supabase con soporte híbrido Offline/Online,
 * gestión de colas de mutación, autenticación aislada y evaluador de expiración.
 */
import { getPdfCode, getSpecialities, setCustomSpecialities } from "./specialities";
import { cleanName, getNameKey } from "@/utils/names";
import { BUILT_IN_ROLES, VIEWS } from "@/utils/views";
import {
  getMachineKey,
  getMachineLabel,
  getMachineRequests,
  getMachineStates,
  getPlannedISO,
  isBlocked,
  splitCellKey,
} from "@/utils/maintenancePlan";
import { canSeeMachine, isInTeam } from "@/utils/people";
import { isOrderChecklistEmpty } from "@/utils/orderFilters";
import { supabase } from "@/utils/supabase";
import { createClient } from "@supabase/supabase-js";
import {
  applyOrderPatch,
  calculateOrderStatus,
  createOrderPatch,
  isEmptyPatch,
} from "@/utils/orderPatch";
import {
  CHILE_TIME_ZONE,
  addChileDays,
  formatChileISODate,
  getTimeZoneOffsetMinutes,
  parseChileDateString,
  startOfChileDay,
} from "@/utils/timezone";

// --- CONSTANTES Y MOTOR DE ALMACENAMIENTO INDEXEDDB ---

const DB_NAME = "SIGEM_DB";
const DB_VERSION = 1;
const STORE_NAME = "cache_store";

const OFFLINE_QUEUE_KEY = "sigem_offline_mutations";
const CACHE_ORDERS_KEY = "sigem_cache_orders";
const CACHE_USERS_KEY = "sigem_cache_users";
const CACHE_ROLES_KEY = "sigem_cache_roles";
const REJECTED_KEY = "sigem_rejected_changes";

// Instancia singleton de la base de datos IndexedDB
let idbInstance = null;

function openIndexedDB() {
  if (idbInstance) return Promise.resolve(idbInstance);
  if (typeof window === "undefined" || !window.indexedDB) {
    return Promise.reject(new Error("IndexedDB no disponible en este entorno"));
  }

  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };

    request.onsuccess = (event) => {
      idbInstance = event.target.result;
      idbInstance.onclose = () => {
        idbInstance = null;
      };
      resolve(idbInstance);
    };

    request.onerror = (event) => {
      reject(event.target.error);
    };
  });
}

/**
 * Obtiene un elemento desde la caché de IndexedDB con fallback y migración desde LocalStorage
 */
export async function getCacheItem(key, defaultValue = null) {
  try {
    const db = await openIndexedDB();
    const value = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    if (value !== undefined && value !== null) {
      return value;
    }

    // Migración transparente: si aún no está en IndexedDB, intentar leer de LocalStorage
    if (typeof localStorage !== "undefined") {
      const localRaw = localStorage.getItem(key);
      if (localRaw) {
        try {
          const parsed = JSON.parse(localRaw);
          // Persistir en IndexedDB en segundo plano
          setCacheItem(key, parsed).catch(() => { });
          return parsed;
        } catch {
          return localRaw;
        }
      }
    }
    return defaultValue;
  } catch (err) {
    console.warn(`[APIdb:IndexedDB] Error al leer clave '${key}', usando fallback LocalStorage:`, err);
    if (typeof localStorage !== "undefined") {
      try {
        const localRaw = localStorage.getItem(key);
        return localRaw ? JSON.parse(localRaw) : defaultValue;
      } catch {
        return defaultValue;
      }
    }
    return defaultValue;
  }
}

/**
 * Guarda un elemento en la caché de IndexedDB (con fallback a LocalStorage si falla)
 */
export async function setCacheItem(key, value) {
  try {
    const db = await openIndexedDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const request = store.put(value, key);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn(`[APIdb:IndexedDB] Error al escribir clave '${key}', guardando en fallback:`, err);
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch (lsErr) {
        console.error(`[APIdb] Fallback LocalStorage también falló para '${key}':`, lsErr);
      }
    }
  }
}

/**
 * Elimina un elemento de la caché de IndexedDB y de LocalStorage
 */
export async function removeCacheItem(key) {
  try {
    const db = await openIndexedDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const request = store.delete(key);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn(`[APIdb:IndexedDB] Error al eliminar clave '${key}':`, err);
  }
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(key);
    } catch { }
  }
}

/**
 * Limpia todo el store de caché en IndexedDB
 */
export async function clearAllCache() {
  try {
    const db = await openIndexedDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const request = store.clear();
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.warn("[APIdb:IndexedDB] Error al limpiar la caché:", err);
  }
}

// Migración de datos heredados desde LocalStorage hacia IndexedDB
async function migrateLocalStorageToIndexedDB() {
  if (typeof localStorage === "undefined") return;
  const keysToMigrate = [
    CACHE_ORDERS_KEY,
    CACHE_USERS_KEY,
  ];
  for (const key of keysToMigrate) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const idbVal = await getCacheItem(key);
        if (!idbVal) {
          const parsed = JSON.parse(raw);
          await setCacheItem(key, parsed);
        }
      }
    } catch {
      // ignore
    }
  }
}

if (typeof window !== "undefined") {
  migrateLocalStorageToIndexedDB().catch(() => { });
}

// Variable de bloqueo (mutex) para evitar procesos de sincronización concurrentes
let activeFlushPromise = null;

function getOfflineQueue() {
  try {
    return JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY)) || [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(queue) {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  } catch (err) {
    console.warn("[APIdb] Falló guardado de cola offline en LocalStorage:", err);
  }
}

const readRejected = () => {
  try {
    return JSON.parse(localStorage.getItem(REJECTED_KEY)) || [];
  } catch {
    return [];
  }
};

const notifySyncChanged = () => {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("sync:changed"));
  }
};

/** Cambios que todavía no llegan al servidor y cambios que el servidor rechazó. */
export function getSyncStatus() {
  return { pending: getOfflineQueue().length, rejected: readRejected() };
}

export function discardRejectedChanges() {
  localStorage.removeItem(REJECTED_KEY);
  notifySyncChanged();
}

/** Devuelve los cambios rechazados a la cola y vuelve a intentar enviarlos. */
export async function retryRejectedChanges() {
  const rejected = readRejected();
  localStorage.removeItem(REJECTED_KEY);
  saveOfflineQueue([
    ...getOfflineQueue(),
    ...rejected.map(({ type, payload, timestamp }) => ({ type, payload, timestamp })),
  ]);
  await flushOfflineQueue();
  notifySyncChanged();
}

// Guarda una acción fallida para reintentarla cuando vuelva el internet
function enqueueMutation(type, payload) {
  const queue = getOfflineQueue();
  queue.push({ type, payload, timestamp: Date.now() });
  saveOfflineQueue(queue);
  notifySyncChanged();
  console.warn(
    `[Offline Mode] Conexión perdida. Acción '${type}' encolada localmente.`,
  );
}

const throwIfError = (response) => {
  if (!response?.error) return response?.data;
  const error = new Error(response.error.message || "Error del servidor.");
  error.status = response.status;
  error.code = response.error.code;
  throw error;
};

// Solo tiene sentido reintentar lo que falló por la conexión o por el servidor.
// Un rechazo (permisos, datos inválidos) va a fallar siempre igual.
const isTransientError = (error) => {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  const status = Number(error?.status) || 0;
  if (status) return status >= 500 || [401, 408, 429].includes(status);
  return /fetch|network|load failed|timeout|abort/i.test(error?.message || "");
};

export const describeRejection = (error) => {
  if (error?.status === 403 || error?.code === "42501") {
    return "El servidor no permite que tu usuario haga este cambio.";
  }
  if (Number(error?.status) === 401) {
    return "Tu sesión venció. Sal, vuelve a entrar e intenta de nuevo.";
  }
  if (isTransientError(error)) {
    return "El servidor no respondió. Revisa la conexión e intenta de nuevo.";
  }
  return `El servidor rechazó el cambio: ${error?.message || "motivo desconocido"}`;
};

const toRejection = (error) =>
  Object.assign(new Error(describeRejection(error)), {
    status: error?.status,
    code: error?.code,
  });

// Las versiones anteriores dejaban en la cola la orden completa. Se respeta lo
// que hoy tenga el servidor sobre la asignación y las anulaciones.
const LEGACY_SERVER_KEYS = [
  "asignado_a_code",
  "asignado_a_name",
  "asignado_por_code",
  "asignado_por_name",
  "Fecha_Asignada",
  "fecha_asignacion",
  "historial_asignaciones",
  "asignaciones",
];

async function applyLegacyOrderUpdate({ code, updates }) {
  const server = await fetchOrderRow(code);
  if (!server) return;
  const next = { ...updates };
  if (next.info) {
    next.info = { ...next.info };
    LEGACY_SERVER_KEYS.forEach((key) => {
      if (server.info?.[key] === undefined) delete next.info[key];
      else next.info[key] = server.info[key];
    });
    if (Number(server.info?.status) === 3) next.info.status = 3;
  }
  throwIfError(await supabase.from("orders").update(next).eq("code", code));
}

// Entre que se pidió borrar y ahora, alguien pudo planificar una de estas órdenes.
async function deleteOrdersIfUnassigned(codes, chunkSize = 200) {
  for (let i = 0; i < codes.length; i += chunkSize) {
    throwIfError(
      await supabase
        .from("orders")
        .delete()
        .in("code", codes.slice(i, i + chunkSize))
        .is("info->>asignado_a_code", null),
    );
  }
}

async function runMutation({ type, payload }) {
  switch (type) {
    case "patch-order":
      return writeOrderPatch(payload.code, payload.patch);
    case "update-order":
      return applyLegacyOrderUpdate(payload);
    case "bulk-upsert":
      return bulkUpsertInChunks("orders", payload, { onConflict: "code" });
    case "bulk-delete-orders":
      return deleteOrdersIfUnassigned(payload);
    case "update-user":
      return throwIfError(
        await supabase
          .from("usuarios")
          .update(payload.updates)
          .eq("code", payload.code),
      );
    default:
      return undefined;
  }
}

// Procesa la cola acumulada cuando el navegador vuelve a estar online (Flush-Before-Fetch)
export async function flushOfflineQueue() {
  if (!navigator.onLine) return;

  if (activeFlushPromise) {
    return activeFlushPromise;
  }

  activeFlushPromise = (async () => {
    if (getOfflineQueue().length === 0) return;

    let sent = 0;
    // Se saca de a uno para no perder lo que se encole mientras tanto.
    for (;;) {
      const [mutation] = getOfflineQueue();
      if (!mutation) break;
      try {
        await runMutation(mutation);
        sent += 1;
      } catch (err) {
        if (isTransientError(err)) {
          console.warn("[Offline Sync] Sin conexión, se reintentará.", err);
          break;
        }
        console.error(`[Offline Sync] Cambio rechazado (${mutation.type}):`, err);
        localStorage.setItem(
          REJECTED_KEY,
          JSON.stringify([
            ...readRejected(),
            { ...mutation, reason: describeRejection(err) },
          ]),
        );
      }
      saveOfflineQueue(getOfflineQueue().slice(1));
    }

    notifySyncChanged();
    if (sent > 0 && getOfflineQueue().length === 0) {
      notifyOrdersChanged("offline-synced");
    }
  })();

  try {
    await activeFlushPromise;
  } finally {
    activeFlushPromise = null;
  }
}

// --- ESCRITURA DE ÓRDENES ---

async function fetchOrderRow(code) {
  return throwIfError(
    await supabase.from("orders").select("*").eq("code", code).maybeSingle(),
  );
}

const WRITE_ATTEMPTS = 4;

/**
 * Aplica un cambio parcial sobre la versión actual del servidor. El filtro por
 * updated_at evita pisar lo que otra persona haya guardado entre la lectura y
 * la escritura: si no coincide, se vuelve a leer y se aplica otra vez.
 */
async function writeOrderPatch(code, patch, knownOrder = null) {
  for (let attempt = 1; attempt <= WRITE_ATTEMPTS; attempt += 1) {
    const current =
      attempt === 1 && knownOrder?.updated_at
        ? knownOrder
        : await fetchOrderRow(code);
    if (!current) {
      throw Object.assign(new Error(`La orden ${code} ya no existe.`), {
        status: 404,
      });
    }

    const next = applyOrderPatch(current, patch);
    const updates = { info: next.info, updated_at: nowISO() };
    if (Object.keys(patch.tasks).length) updates.tasks = next.tasks;

    let query = supabase.from("orders").update(updates).eq("code", code);
    if (current.updated_at && attempt < WRITE_ATTEMPTS) {
      query = query.eq("updated_at", current.updated_at);
    }
    const rows = throwIfError(await query.select());
    if (rows?.length) return rows[0];
  }
  throw Object.assign(new Error("El servidor no guardó el cambio."), {
    status: 403,
  });
}

// Las lecturas y escrituras de la caché van de a una: varias a la vez se pisan.
let cacheTurn = Promise.resolve();

function updateOrdersCache(change) {
  const run = cacheTurn.then(async () => {
    const current = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    await setCacheItem(CACHE_ORDERS_KEY, change(current));
  });
  cacheTurn = run.catch((err) =>
    console.warn("[APIdb] No se pudo actualizar la caché local:", err),
  );
  return cacheTurn;
}

// Muchas consultas traen solo algunas columnas: se completan con lo guardado.
const mergeOrdersIntoCache = (rows) =>
  updateOrdersCache((current) => {
    const byCode = new Map(current.map((o) => [toInt(o.code), o]));
    rows.forEach((row) => {
      const code = toInt(row.code);
      byCode.set(code, { ...byCode.get(code), ...row });
    });
    return Array.from(byCode.values());
  });

const getPendingPatches = (code) =>
  getOfflineQueue()
    .filter((m) => m.type === "patch-order" && m.payload.code === code)
    .map((m) => m.payload.patch);

// Muestra lo que esta persona ya hizo aunque todavía no se haya enviado.
const withPendingChanges = (rows) => {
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

/**
 * Cambia una orden. `change` recibe la orden actual y devuelve los bloques
 * info/tasks como deben quedar; solo se envía lo que cambió.
 */
export async function changeOrder(
  orderCode,
  change,
  {
    reason = "orders-updated",
    existingOrder = null,
    skipCache = false,
    skipNotify = false,
  } = {},
) {
  const code = toInt(orderCode);
  if (navigator.onLine && getPendingPatches(code).length) {
    await flushOfflineQueue();
  }

  const order =
    existingOrder && toInt(existingOrder.code) === code
      ? existingOrder
      : await getOrderByCode(code);
  if (!order) throw new Error("Orden no encontrada.");

  const patch = createOrderPatch(order, change(order));
  if (isEmptyPatch(patch)) return order;

  const mustQueue = !navigator.onLine || getPendingPatches(code).length > 0;
  let saved = null;
  if (!mustQueue) {
    try {
      saved = await writeOrderPatch(code, patch, order);
    } catch (err) {
      if (!isTransientError(err)) throw toRejection(err);
    }
  }
  if (!saved) {
    enqueueMutation("patch-order", { code, patch });
    saved = applyOrderPatch(order, patch);
  }

  if (!skipCache) await mergeOrdersIntoCache([saved]);
  if (!skipNotify) notifyOrdersChanged(reason);
  return saved;
}

/** Cambia varias órdenes y avisa una sola vez. No se detiene si una falla. */
export async function changeOrders(items, change, { reason, concurrency = 6 } = {}) {
  const successful = [];
  const failed = [];
  await runPool(items, concurrency, async (item) => {
    try {
      successful.push(
        await changeOrder(item, change, { skipCache: true, skipNotify: true }),
      );
    } catch (error) {
      failed.push({ code: toInt(item), error });
    }
  });
  if (successful.length) {
    await mergeOrdersIntoCache(successful);
    notifyOrdersChanged(reason);
  }
  return { successful, failed };
}

async function runPool(items, concurrency, task) {
  let index = 0;
  const worker = async () => {
    while (index < items.length) {
      const item = items[index];
      index += 1;
      await task(item);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, worker),
  );
}

// Escuchadores nativos del navegador para detectar cambios de conectividad
if (typeof window !== "undefined") {
  window.addEventListener("online", flushOfflineQueue);
  window.addEventListener("load", () => {
    if (navigator.onLine) flushOfflineQueue();
  });
}

// Variables internas de compatibilidad PWA y Persistent Storage
let persistentStorageStatus = {
  supported: true,
  persisted: true,
  reason: "indexeddb-persisted",
};

export function getPersistentStorageStatus() {
  return { ...persistentStorageStatus };
}

export async function ensurePersistentStorage() {
  if (
    typeof navigator !== "undefined" &&
    navigator.storage &&
    typeof navigator.storage.persist === "function"
  ) {
    try {
      const isPersisted = await navigator.storage.persisted();
      if (isPersisted) {
        persistentStorageStatus = {
          supported: true,
          persisted: true,
          reason: "already-persisted",
        };
      } else {
        const granted = await navigator.storage.persist();
        persistentStorageStatus = {
          supported: true,
          persisted: granted,
          reason: granted ? "granted" : "denied",
        };
      }
    } catch (err) {
      persistentStorageStatus = {
        supported: true,
        persisted: false,
        reason: err.message || "persist-error",
      };
    }
  } else {
    persistentStorageStatus = {
      supported: false,
      persisted: false,
      reason: "storage-api-unsupported",
    };
  }
  return { ...persistentStorageStatus };
}

export async function initAPIDB() {
  try {
    await openIndexedDB();
    await migrateLocalStorageToIndexedDB();
    return true;
  } catch (err) {
    console.warn("[APIdb] Error inicializando IndexedDB:", err);
    return false;
  }
}

// --- UTILITARIOS DE FORMATO Y TIEMPO ---

const toInt = (v) => {
  const n = parseInt(String(v).trim(), 10);
  return Number.isFinite(n) ? n : undefined;
};

const padNumber = (value, size = 2) => String(value ?? "").padStart(size, "0");

const sanitizeLegacyOffsetString = (value) => {
  if (typeof value !== "string") return value;
  if (!/[+-]\d{2}:[0-9]+\./.test(value)) return value;
  return value.replace(
    /([+-]\d{2}):([0-9]+)(\.[0-9]+)/g,
    (_, hourPart, minutePart, fractional) => {
      const minutesFloat = Number(`${minutePart}${fractional}`);
      const normalizedMinutes = Number.isFinite(minutesFloat)
        ? Math.max(0, Math.min(59, Math.trunc(minutesFloat)))
        : Math.max(0, Math.min(59, Number.parseInt(minutePart, 10) || 0));
      return `${hourPart}:${padNumber(normalizedMinutes, 2)}`;
    },
  );
};

const formatChileDateTimeISO = (value = new Date()) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date?.getTime?.())) return "";
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: CHILE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(date);
  const map = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  const rawOffsetMinutes = getTimeZoneOffsetMinutes(CHILE_TIME_ZONE, date) || 0;
  const roundedOffsetMinutes = Number.isFinite(rawOffsetMinutes)
    ? Math.round(rawOffsetMinutes)
    : 0;
  const sign = roundedOffsetMinutes >= 0 ? "+" : "-";
  const absMinutes = Math.abs(roundedOffsetMinutes);
  const offset = `${sign}${padNumber(Math.floor(absMinutes / 60), 2)}:${padNumber(absMinutes % 60, 2)}`;
  const millis = padNumber(date.getMilliseconds(), 3);
  return `${map.year || "0000"}-${map.month || "01"}-${map.day || "01"}T${map.hour || "00"}:${map.minute || "00"}:${map.second || "00"}.${millis}${offset}`;
};

const nowISO = () => formatChileDateTimeISO();

const parseFlexibleDate = (value) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === "number" && Number.isFinite(value)) {
    const dateFromNumber = new Date(value);
    if (!Number.isNaN(dateFromNumber.getTime())) return dateFromNumber;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) {
      const sanitized = sanitizeLegacyOffsetString(trimmed);
      const attempts = [trimmed];
      if (sanitized !== trimmed) attempts.push(sanitized);
      for (const candidate of attempts) {
        const parsed = new Date(candidate);
        if (!Number.isNaN(parsed.getTime())) return parsed;
      }
    }
  }
  const maybeDate = parseChileDateString(
    typeof value === "string" ? sanitizeLegacyOffsetString(value) : value,
  );
  if (maybeDate && !Number.isNaN(maybeDate.getTime())) return maybeDate;
  return null;
};

const toISOOrNow = (value) => {
  const parsed = parseFlexibleDate(value);
  return parsed ? formatChileDateTimeISO(parsed) : nowISO();
};

// --- VENCIMIENTO ---

// Días después del vencimiento en que la orden todavía se puede hacer.
const GRACE_DAYS = 3;

const computeExpirationInfo = (orderInfo) => {
  if (!orderInfo) return null;
  const startRaw = orderInfo["F inicial"] ?? orderInfo["F_inicial"];
  const frequencyRaw = orderInfo["Frec. Dias"] ?? orderInfo["FrecDias"];
  const startDateRaw = parseChileDateString(startRaw);
  const frequencyDays = toInt(frequencyRaw);
  if (!startDateRaw || !Number.isFinite(frequencyDays)) return null;

  const startDate = startOfChileDay(startDateRaw);
  if (!startDate) return null;

  const dueDate = addChileDays(startDate, frequencyDays);
  if (!dueDate) return null;

  // Si se planificó a propósito para más adelante, el plazo corre desde ese día:
  // de lo contrario vencería antes de la fecha elegida.
  const plannedDate = parseChileDateString(orderInfo.fecha_planificada);
  const baseDate = plannedDate > dueDate ? plannedDate : dueDate;
  const expirationDate = addChileDays(baseDate, GRACE_DAYS);

  return expirationDate
    ? { startDate, frequencyDays, dueDate, expirationDate }
    : null;
};

export function getOrderExpirationDetails(order) {
  return computeExpirationInfo(order?.info || null);
}

export function isOrderExpired(order, referenceDate = new Date()) {
  const currentStatus = toInt(order?.info?.status);
  // Las órdenes completadas (2) o anuladas (3) nunca expiran
  if (currentStatus === 2 || currentStatus === 3) return false;

  const info = computeExpirationInfo(order?.info || null);
  if (!info) return false;

  const reference = startOfChileDay(referenceDate);
  return reference ? reference > info.expirationDate : false;
}

const isAssigned = (order) => {
  const code = order?.info?.asignado_a_code ?? order?.info?.["Asignado a Code"];
  return Number(code) > 0;
};

const markExpired = (order) => ({ info: { ...(order.info || {}), status: 4 } });
const expiringCodes = new Set();

/**
 * Marca como vencidas (4) las órdenes asignadas que pasaron su plazo. Las
 * devuelve ya marcadas y lo guarda en segundo plano.
 */
function expireOverdueOrders(orders) {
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
      console.warn(`[APIdb] No se pudo marcar vencida la orden ${order.code}:`, err);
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

// --- EMISORES DE EVENTOS GLOBALES ---

function notifyUsersChanged(reason = "users-updated") {
  try {
    window.dispatchEvent(
      new CustomEvent("users:changed", { detail: { reason, ts: Date.now() } }),
    );
  } catch { }
}

function notifyOrdersChanged(reason = "orders-updated") {
  try {
    window.dispatchEvent(
      new CustomEvent("orders:changed", { detail: { reason, ts: Date.now() } }),
    );
  } catch { }
}

// --- UTILITARIOS DE CHUNKING Y RANGOS (SUPERAR LÍMITE DE 1000 REGISTROS DE SUPABASE) ---

export const SUPABASE_CHUNK_SIZE = 1000;

/**
 * Ejecuta consultas paginadas usando .range(from, to) para obtener la totalidad
 * de los datos sin verse truncado por el límite por defecto de 1000 filas de Supabase/PostgREST.
 *
 * @param {Function} queryBuilderFn Función que recibe (from, to) y retorna la promesa del query de Supabase
 * @param {number} [chunkSize=SUPABASE_CHUNK_SIZE] Tamaño de cada bloque de filas
 * @returns {Promise<Array>} Array con todos los registros consolidados
 */
export async function fetchAllInChunks(queryBuilderFn, chunkSize = SUPABASE_CHUNK_SIZE) {
  const allResults = [];
  let from = 0;
  let hasMore = true;

  while (hasMore) {
    const to = from + chunkSize - 1;
    const data = throwIfError(await queryBuilderFn(from, to));
    if (!data || data.length === 0) {
      break;
    }
    allResults.push(...data);
    if (data.length < chunkSize) {
      hasMore = false;
    } else {
      from += chunkSize;
    }
  }

  return allResults;
}

/**
 * Inserta o actualiza registros por lotes (chunks) para evitar superar límites
 * de tamaño de payload o timeouts en Supabase.
 */
export async function bulkUpsertInChunks(tableName, records, options = {}, chunkSize = 500) {
  if (!Array.isArray(records) || records.length === 0) return;
  for (let i = 0; i < records.length; i += chunkSize) {
    const chunk = records.slice(i, i + chunkSize);
    throwIfError(await supabase.from(tableName).upsert(chunk, options));
  }
}

/**
 * Elimina registros por lotes (chunks) en Supabase para evitar límites de URL o timeouts.
 */
export async function bulkDeleteInChunks(tableName, column, values, chunkSize = 500) {
  if (!Array.isArray(values) || values.length === 0) return;
  for (let i = 0; i < values.length; i += chunkSize) {
    const chunk = values.slice(i, i + chunkSize);
    throwIfError(await supabase.from(tableName).delete().in(column, chunk));
  }
}

// --- CRUD DE USUARIOS (Híbrido & Multi-Capa) ---

export async function listUsers() {
  if (!navigator.onLine) {
    const cached = (await getCacheItem(CACHE_USERS_KEY)) || [];
    return cached.map((u) => ({ ...u, active: u.state }));
  }

  try {
    const data = await fetchAllInChunks((from, to) =>
      supabase
        .from("usuarios")
        .select("*")
        .order("code", { ascending: true })
        .range(from, to),
    );
    await setCacheItem(CACHE_USERS_KEY, data);
    return data.map((u) => ({ ...u, active: u.state }));
  } catch (err) {
    console.warn("[Offline Mode] Usando base de usuarios local en caché.", err);
    const cached = (await getCacheItem(CACHE_USERS_KEY)) || [];
    return cached.map((u) => ({ ...u, active: u.state }));
  }
}

export async function listActiveMaintainers() {
  if (!navigator.onLine) {
    const cached = (await getCacheItem(CACHE_USERS_KEY)) || [];
    return cached
      .filter((u) => u.role === "mantenedor" && (u.active ?? u.state) !== false)
      .map((u) => ({
        code: u.code,
        name: u.name,
        speciality: u.speciality,
      }));
  }

  try {
    const { data, error } = await supabase
      .from("usuarios")
      .select("code, name, speciality, role, state")
      .eq("role", "mantenedor")
      .eq("state", true)
      .order("name", { ascending: true });

    if (error) throw error;
    return (data || []).map((u) => ({
      code: u.code,
      name: u.name,
      speciality: u.speciality,
    }));
  } catch (err) {
    console.warn("[listActiveMaintainers] Error o modo offline, usando caché:", err);
    const cached = (await getCacheItem(CACHE_USERS_KEY)) || [];
    return cached
      .filter((u) => u.role === "mantenedor" && (u.active ?? u.state) !== false)
      .map((u) => ({
        code: u.code,
        name: u.name,
        speciality: u.speciality,
      }));
  }
}

export async function getUser(code) {
  const numericCode = toInt(code);
  if (!navigator.onLine) {
    const cached = (await getCacheItem(CACHE_USERS_KEY)) || [];
    const user = cached.find((u) => toInt(u.code) === numericCode);
    return user ? { ...user, active: user.state } : null;
  }

  try {
    const { data, error } = await supabase
      .from("usuarios")
      .select("*")
      .eq("code", numericCode)
      .maybeSingle();
    if (error) throw error;
    return data ? { ...data, active: data.state } : null;
  } catch {
    const cached = (await getCacheItem(CACHE_USERS_KEY)) || [];
    const user = cached.find((u) => toInt(u.code) === numericCode);
    return user ? { ...user, active: user.state } : null;
  }
}

function getSupabaseSessionFallback() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.includes("auth-token") || key.includes("supabase.auth"))) {
        const data = JSON.parse(localStorage.getItem(key));
        const user = data?.user || data?.currentSession?.user;
        if (user?.email) return user;
      }
    }
  } catch (e) {
    console.error("[APIdb] Error al leer LocalStorage en fallback de emergencia", e);
  }
  return null;
}

const readStoredJson = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return null;
  }
};

/**
 * Busca el perfil de la cuenta que inició sesión. Sin conexión usa lo último
 * que se supo de esa misma cuenta, nunca el perfil de otra persona que haya
 * usado antes el equipo.
 */
export async function getUserById(uuid) {
  if (!uuid) return null;
  const profileKey = `sigem_user_profile_${uuid}`;

  if (navigator.onLine) {
    try {
      const data = throwIfError(
        await supabase.from("usuarios").select("*").eq("id", uuid).maybeSingle(),
      );
      if (!data) return null;

      const { signature: _signature, ...rest } = data;
      const role = rest.role_id
        ? (await listRoles()).roles.find((r) => r.id === rest.role_id)
        : null;
      const profile = {
        ...rest,
        role_name: role?.name ?? null,
        active: data.state,
      };
      await setCacheItem(profileKey, profile);
      return profile;
    } catch (err) {
      if (!isTransientError(err)) throw toRejection(err);
      console.warn("[APIdb] Sin conexión: se usa el último perfil conocido.", err);
    }
  }

  const stored = (await getCacheItem(profileKey)) || readStoredJson(profileKey);
  if (stored) return stored;

  const cachedUsers = (await getCacheItem(CACHE_USERS_KEY)) || [];
  const listed = cachedUsers.find((u) => u.id === uuid);
  if (listed) return { ...listed, active: listed.state };

  // Último recurso sin conexión: el código viene en el correo de la sesión. Se
  // entra con la vista de menos permisos.
  const sessionUser = getSupabaseSessionFallback();
  if (sessionUser?.id === uuid && sessionUser.email?.includes("@sistema.local")) {
    const code = parseInt(sessionUser.email.split("@")[0], 10);
    if (Number.isFinite(code)) {
      return {
        code,
        name: "Operario Local",
        role: "mantenedor",
        speciality: null,
        active: true,
      };
    }
  }

  return null;
}

// --- ROLES PROPIOS ---

const MIGRATION_HINT =
  "Falta aplicar en el servidor la actualización de base de datos (supabase/migraciones).";

const isMissingInDatabase = (error) =>
  ["42P01", "42883", "PGRST202", "PGRST205"].includes(error?.code);

// Sin este límite, un servidor que no contesta dejaría la ventana esperando.
const CATALOG_TIMEOUT_MS = 10000;
const runCatalogQuery = async (query) =>
  throwIfError(await query.abortSignal(AbortSignal.timeout(CATALOG_TIMEOUT_MS)));

/**
 * Roles creados por el administrador. Cada uno usa una de las vistas de la
 * página; la vista se guarda también en usuarios.role, que es lo que revisan
 * los permisos. `available` es falso si el servidor aún no tiene la tabla.
 */
export async function listRoles() {
  if (navigator.onLine) {
    try {
      const roles = await runCatalogQuery(
        supabase.from("roles").select("*").order("name", { ascending: true }),
      );
      await setCacheItem(CACHE_ROLES_KEY, roles);
      return { available: true, roles };
    } catch (err) {
      if (isMissingInDatabase(err)) return { available: false, roles: [] };
      console.warn("[APIdb] No se pudieron leer los roles, se usa la caché.", err);
    }
  }
  return { available: true, roles: (await getCacheItem(CACHE_ROLES_KEY)) || [] };
}

const requireConnection = (action) => {
  if (!navigator.onLine) throw new Error(`Necesitas conexión para ${action}.`);
};

const explainRoleError = (error) => {
  if (error?.isExplained) return error;
  if (isMissingInDatabase(error)) return new Error(MIGRATION_HINT);
  if (["23505", "23514"].includes(error?.code)) {
    return new Error("Ya existe un rol con ese nombre.");
  }
  if (["23503", "23001"].includes(error?.code)) {
    return new Error("Hay usuarios con este rol. Cámbialos a otro antes de eliminarlo.");
  }
  return toRejection(error);
};

const explained = (message) => Object.assign(new Error(message), { isExplained: true });

/**
 * Compara con lo que hay ahora en el servidor: la lista en pantalla puede tener
 * minutos y otra persona pudo crear, renombrar o eliminar algo.
 */
async function checkCatalog(table, { id, name, builtInNames }) {
  const rows = await runCatalogQuery(supabase.from(table).select("id, name"));
  if (id && !rows.some((row) => row.id === id)) {
    throw explained("Ya no existe: otra persona lo eliminó.");
  }
  if (name === undefined) return;
  const key = getNameKey(name);
  const taken = [...builtInNames, ...rows.filter((row) => row.id !== id).map((row) => row.name)]
    .find((other) => getNameKey(other) === key);
  if (taken) throw explained(`Ya existe «${taken}». Usa otro nombre.`);
}

const requireSavedRow = (rows) => {
  if (!rows?.length) throw Object.assign(new Error("sin permiso"), { status: 403 });
  return rows[0];
};

/** Crea un rol o, si trae id, lo modifica. */
export async function saveRole({ id, name, view }) {
  requireConnection("guardar un rol");
  const values = { name: cleanName(name), view };
  const table = supabase.from("roles");
  try {
    await checkCatalog("roles", {
      id,
      name: values.name,
      builtInNames: BUILT_IN_ROLES.map((key) => VIEWS[key].label),
    });
    return requireSavedRow(
      await runCatalogQuery(
        id ? table.update(values).eq("id", id).select() : table.insert(values).select(),
      ),
    );
  } catch (err) {
    throw explainRoleError(err);
  } finally {
    // También si falló: la lista en pantalla puede estar atrasada.
    notifyUsersChanged("roles-updated");
  }
}

export async function deleteRole(id) {
  requireConnection("eliminar un rol");
  try {
    await checkCatalog("roles", { id });
    requireSavedRow(await runCatalogQuery(supabase.from("roles").delete().eq("id", id).select()));
  } catch (err) {
    throw explainRoleError(err);
  } finally {
    notifyUsersChanged("roles-updated");
  }
}

// --- ESPECIALIDADES PROPIAS ---

/** Lee las especialidades propias y actualiza la lista que usa toda la página. */
export async function loadSpecialities() {
  if (navigator.onLine) {
    try {
      setCustomSpecialities(
        await runCatalogQuery(supabase.from("especialidades").select("id, name, code")),
      );
    } catch (err) {
      if (isMissingInDatabase(err)) {
        setCustomSpecialities([]);
        return { available: false };
      }
      console.warn("[APIdb] No se pudieron leer las especialidades, se usan las guardadas.", err);
    }
  }
  return { available: true };
}

const fetchOrdersWithoutSpeciality = () =>
  fetchAllInChunks((from, to) =>
    supabase
      .from("orders")
      .select("code, info")
      .is("info->>Especialidad_id", null)
      .order("code", { ascending: true })
      .range(from, to),
  );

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

const explainSpecialityError = (error) => {
  if (error?.isExplained) return error;
  if (isMissingInDatabase(error)) return new Error(MIGRATION_HINT);
  if (["23505", "23514"].includes(error?.code)) {
    return new Error("Ya existe una especialidad con ese nombre o ese código.");
  }
  if (["23503", "23001"].includes(error?.code)) {
    return new Error("Hay personas u órdenes con esta especialidad, así que no se puede eliminar.");
  }
  return toRejection(error);
};

/**
 * Crea una especialidad o, si trae id, la modifica. Si tiene código, también le
 * corresponden las órdenes ya cargadas con ese código que estaban sin especialidad.
 */
export async function saveSpeciality({ id, name, code }) {
  requireConnection("guardar una especialidad");
  const values = { name: cleanName(name), code: code || null };
  const table = supabase.from("especialidades");
  let speciality;
  try {
    await checkCatalog("especialidades", {
      id,
      name: values.name,
      builtInNames: getSpecialities().filter((s) => s.builtIn).map((s) => s.name),
    });
    speciality = requireSavedRow(
      await runCatalogQuery(
        id ? table.update(values).eq("id", id).select() : table.insert(values).select(),
      ),
    );
  } catch (err) {
    throw explainSpecialityError(err);
  } finally {
    await loadSpecialities();
  }

  let movedOrders = 0;
  if (speciality.code) {
    try {
      const codes = (await fetchOrdersWithoutSpeciality())
        .filter(({ info }) => getPdfCode(info?.Especialidad) === speciality.code)
        .map((order) => order.code);
      const { successful } = await changeOrders(
        codes,
        (order) => ({
          info: { ...(order.info || {}), Especialidad_id: speciality.id },
          tasks: order.tasks,
        }),
        { reason: "speciality-saved" },
      );
      movedOrders = successful.length;
    } catch (err) {
      console.warn("[APIdb] La especialidad se guardó, pero no se actualizaron sus órdenes.", err);
    }
  }
  return { speciality, movedOrders };
}

export async function deleteSpeciality(id) {
  requireConnection("eliminar una especialidad");
  try {
    await checkCatalog("especialidades", { id });
    requireSavedRow(
      await runCatalogQuery(supabase.from("especialidades").delete().eq("id", id).select()),
    );
  } catch (err) {
    throw explainSpecialityError(err);
  } finally {
    await loadSpecialities();
  }
}

// CLIENTE AISLADO SINGLETON PARA CREACIÓN DE USUARIOS
let isolatedAuthClient = null;

function getIsolatedAuthClient() {
  if (!isolatedAuthClient) {
    const supabaseUrl =
      import.meta.env.VITE_SUPABASE_URL || "http://localhost:8000";
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || "";

    isolatedAuthClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        storageKey: "sigem-isolated-admin-storage",
      },
    });
  }
  return isolatedAuthClient;
}

export async function addUser({
  code,
  name,
  role,
  roleId,
  speciality = null,
  area,
  machines,
  link,
  active = true,
  password,
  signature = null,
}) {
  const numericCode = toInt(code);
  const fakeEmail = `${numericCode}@sistema.local`;
  const timestamp = nowISO();

  if (!navigator.onLine)
    throw new Error(
      "No hay conexión a internet para crear credenciales de autenticación.",
    );

  // Crear encima de un código existente reemplazaría a esa persona.
  if (await getUser(numericCode)) {
    throw new Error(`Ya existe un usuario con el código ${numericCode}.`);
  }

  const authClient = getIsolatedAuthClient();
  let authUserId = null;

  try {
    const { data: authData, error: authError } = await authClient.auth.signUp({
      email: fakeEmail,
      password: password,
    });

    // La cuenta puede haber quedado creada sin perfil en un intento anterior.
    if (authError?.status === 422 || authError?.message?.includes("already")) {
      const { data: signedIn } = await authClient.auth.signInWithPassword({
        email: fakeEmail,
        password,
      });
      authUserId = signedIn?.user?.id;
      if (!authUserId) {
        throw new Error(
          "ese código ya tiene una cuenta antigua con otra contraseña. Usa otro código o la contraseña anterior",
        );
      }
    } else if (authError) {
      throw authError;
    } else {
      authUserId = authData?.user?.id;
    }
  } catch (err) {
    throw new Error(`Error en el registro de credenciales: ${err.message}`);
  }

  if (!authUserId) {
    throw new Error(
      "No se pudo enlazar el perfil con el sistema de autenticación de Supabase.",
    );
  }

  const profile = {
    id: authUserId,
    code: numericCode,
    name: name.trim(),
    role: role.trim(),
    speciality: toInt(speciality) ?? null,
    state: !!active,
    signature: signature ?? null,
    created_at: timestamp,
    updated_at: timestamp,
  };
  if (roleId !== undefined) profile.role_id = roleId;
  if (area !== undefined) profile.area = area;
  if (machines !== undefined) profile.machines = machines;
  if (link !== undefined) profile.vinculo = link;

  try {
    throwIfError(
      await supabase.from("usuarios").upsert(profile, { onConflict: "code" }),
    );
  } catch (err) {
    throw new Error(
      `La cuenta se creó, pero su perfil no: ${describeRejection(err)} Vuelve a guardar para reintentar.`,
    );
  }

  notifyUsersChanged("add-user");
}

/** Reemplaza la contraseña temporal de quien inició sesión por una propia. */
export async function createOwnPassword(password) {
  requireConnection("crear tu contraseña");
  try {
    throwIfError(await supabase.rpc("crear_clave_propia", { p_clave: password }));
  } catch (err) {
    // 22023: el servidor explica qué le falta a la contraseña.
    throw new Error(err?.code === "22023" ? err.message : describeRejection(err));
  }
}

/**
 * Cambia la contraseña de una persona. Solo funciona para administradores; si no
 * es la suya, el servidor la marca como temporal.
 */
async function changeUserPassword(code, password) {
  requireConnection("cambiar una contraseña");
  try {
    throwIfError(
      await supabase.rpc("cambiar_clave_usuario", {
        p_codigo: code,
        p_clave: password,
      }),
    );
  } catch (err) {
    if (isMissingInDatabase(err)) {
      throw new Error(`No se cambió la contraseña. ${MIGRATION_HINT}`);
    }
    throw new Error(`No se cambió la contraseña. ${describeRejection(err)}`);
  }
}

export async function updateUser(code, patch = {}) {
  const numericCode = toInt(code);
  const updates = {};
  if (patch.name !== undefined) updates.name = String(patch.name).trim();
  if (patch.role !== undefined) updates.role = String(patch.role).trim();
  if (patch.roleId !== undefined) updates.role_id = patch.roleId;
  if (patch.area !== undefined) updates.area = patch.area;
  if (patch.machines !== undefined) updates.machines = patch.machines;
  if (patch.link !== undefined) updates.vinculo = patch.link;
  if (patch.active !== undefined) updates.state = !!patch.active;
  if (patch.signature !== undefined) updates.signature = patch.signature;
  if (patch.speciality !== undefined)
    updates.speciality = patch.speciality ? toInt(patch.speciality) : null;
  updates.updated_at = nowISO();

  if (patch.password) await changeUserPassword(numericCode, patch.password);

  let saved = false;
  if (navigator.onLine) {
    try {
      const rows = throwIfError(
        await supabase
          .from("usuarios")
          .update(updates)
          .eq("code", numericCode)
          .select("code"),
      );
      if (!rows?.length) {
        throw Object.assign(new Error("sin permiso"), { status: 403 });
      }
      saved = true;
    } catch (err) {
      if (!isTransientError(err)) throw toRejection(err);
    }
  }
  if (!saved) enqueueMutation("update-user", { code: numericCode, updates });

  const cachedUsers = (await getCacheItem(CACHE_USERS_KEY)) || [];
  await setCacheItem(
    CACHE_USERS_KEY,
    cachedUsers.map((u) =>
      toInt(u.code) === numericCode ? { ...u, ...updates } : u,
    ),
  );

  notifyUsersChanged("update-user");
}

// --- SISTEMA DE ÓRDENES Y TAREAS (Híbrido) ---

// Quien inició sesión. En Producción solo ve sus máquinas: se aplica aquí, al
// leer, para que ninguna pantalla muestre pautas de otras.
let reader = null;
export const limitToMachinesOf = (user) => {
  reader = user;
};
const isVisible = (order) => canSeeMachine(reader, getMachineKey(order));

const readCachedOrders = async (matches = () => true) =>
  ((await getCacheItem(CACHE_ORDERS_KEY)) || []).filter((order) => isVisible(order) && matches(order));

const hasSpeciality = (sid) => (order) =>
  toInt(
    order?.info?.Especialidad_id ?? order?.info?.especialidad_id ?? order?.speciality,
  ) === sid;

const hasStatus = (...statuses) => (order) =>
  statuses.includes(toInt(order?.info?.status) ?? 0);

/**
 * Consulta órdenes enviando antes lo pendiente. Sin conexión responde con la
 * caché, filtrada igual que la consulta (`matches`).
 * `replaceCache` solo se usa cuando la consulta trae todas las órdenes completas.
 */
async function queryOrders(buildQuery, { matches, replaceCache = false }) {
  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      const rows = withPendingChanges(
        await fetchAllInChunks((from, to) =>
          buildQuery(supabase.from("orders"))
            .order("code", { ascending: true })
            .range(from, to),
        ),
      );
      if (replaceCache) await updateOrdersCache(() => rows);
      else await mergeOrdersIntoCache(rows);
      return rows.filter(isVisible);
    } catch (err) {
      if (!isTransientError(err)) throw toRejection(err);
      console.warn("[APIdb] Sin conexión: se usan las órdenes guardadas.", err);
    }
  }
  return readCachedOrders(matches);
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

export async function getOrderByCode(orderCode) {
  const code = toInt(orderCode);
  const readCached = async () => (await readCachedOrders((o) => toInt(o.code) === code))[0] ?? null;
  if (!navigator.onLine) return readCached();

  try {
    const { data, error } = await supabase
      .from("orders")
      .select("*")
      .eq("code", code)
      .maybeSingle();
    if (error) throw error;
    return data && isVisible(data) ? withPendingChanges([data])[0] : null;
  } catch {
    return readCached();
  }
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
    console.warn("[APIdb] Error leyendo caché local para órdenes existentes:", err);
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
    console.warn("[APIdb] Error revisando cola offline:", err);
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
            "[APIdb] Error consultando Supabase para órdenes existentes:",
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
        "[APIdb] Falló consulta de red para órdenes existentes:",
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

export const fetchOrdersBySpeciality = (specialityId) =>
  fetchBySpeciality(specialityId, {
    narrow: (query) => query.filter("info->>status", "eq", "0"),
    matches: hasStatus(0),
  });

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

const assertOpen = (order) => {
  const status = toInt(order?.info?.status);
  if (status === 2) throw new Error(`La orden ${order.code} ya está completada.`);
  if (status === 3) throw new Error(`La orden ${order.code} está anulada.`);
};

/** Solicitud sobre una orden que espera al administrador, o null. */
export const getOrderRequest = (order) => {
  const request = order?.info?.solicitud;
  return request?.estado === "pendiente" && [0, 1, 4].includes(toInt(order.info.status) ?? 0)
    ? request
    : null;
};

const requireAdmin = (by, action) => {
  if (by?.role !== "admin") {
    throw new Error(`Solo el administrador puede ${action}. Pídeselo con una solicitud.`);
  }
};

// Repartir las pautas es del supervisor, dentro de su especialidad. En Producción,
// además, dentro de las máquinas de ambos.
const assertCanAssign = (order, maintainer, by) => {
  if (by?.role !== "supervisor") {
    throw new Error("Las pautas las asigna el supervisor de su especialidad.");
  }
  const speciality = toInt(order.info?.Especialidad_id);
  if (!speciality || speciality !== toInt(by.speciality)) {
    throw new Error(`la ${order.code} no es de tu especialidad.`);
  }
  const machine = getMachineKey(order);
  if (!canSeeMachine(by, machine)) {
    throw new Error(`la ${order.code} no es de tus máquinas.`);
  }
  if (!isInTeam(maintainer, by)) {
    throw new Error(`${maintainer.name} no es de tu equipo.`);
  }
  if (!canSeeMachine(maintainer, machine)) {
    throw new Error(`${maintainer.name} no trabaja en ${getMachineLabel(machine)}.`);
  }
};

// Con `requestAt` se responde una solicitud: tiene que seguir esperando.
const assertRequest = (order, requestAt) => {
  if (requestAt && getOrderRequest(order)?.at !== requestAt) {
    throw new Error(`La solicitud de la orden ${order.code} ya se respondió o se retiró.`);
  }
};

// Quita de la orden una solicitud ya respondida. Al cambiarla de día, también la
// que pedía eso mismo.
const settleRequest = (info, moved = false) => {
  const request = info.solicitud;
  if (!request) return {};
  return request.estado !== "pendiente" || (moved && request.tipo === "mover") ? { solicitud: null } : {};
};

const cancelWith = ({ reason, detail, by, requestAt }) => {
  requireAdmin(by, "anular una orden");
  const timestamp = new Date().toISOString();
  const texts = [reason, detail].map((text) => String(text ?? "").trim());
  return (order) => {
    assertOpen(order);
    assertRequest(order, requestAt);
    const info = order.info || {};
    const history = addToHistory(info, {
      fecha_asignacion:
        info.Fecha_Asignada || info.fecha_asignacion || info["F inicial"] || toPlanDate(),
      asignado_a_code: toInt(info.asignado_a_code) || null,
      asignado_a_name: info.asignado_a_name ?? null,
      asignado_por_code: by?.code ?? null,
      asignado_por_name: by?.name ?? null,
      timestamp,
      accion: "anulada",
      motivo: texts.filter(Boolean).join(": "),
    });
    return {
      info: {
        ...info,
        status: 3,
        ...(info.solicitud ? { solicitud: null } : {}),
        obs_anulada: texts,
        code_orden_anulada: by?.code == null ? null : String(by.code),
        historial_asignaciones: history,
        asignaciones: history,
      },
    };
  };
};

/** Anula varias órdenes. Queda en su historial y se pueden reactivar. */
export async function cancelOrders(orderCodes, options) {
  return changeOrders(orderCodes, cancelWith(options), { reason: "order-cancelled" });
}

/** Deshace una anulación: conserva la fecha y la persona que tenía. */
export async function restoreOrder(orderCode, { reason, by } = {}) {
  requireAdmin(by, "reactivar una orden");
  const timestamp = new Date().toISOString();
  return changeOrder(
    orderCode,
    (order) => {
      const info = order.info || {};
      if (toInt(info.status) !== 3) {
        throw new Error(`La orden ${order.code} ya no está anulada.`);
      }
      const history = addToHistory(info, {
        fecha_asignacion:
          info.Fecha_Asignada || info.fecha_asignacion || info["F inicial"] || toPlanDate(),
        asignado_a_code: toInt(info.asignado_a_code) || null,
        asignado_a_name: info.asignado_a_name ?? null,
        asignado_por_code: by?.code ?? null,
        asignado_por_name: by?.name ?? null,
        timestamp,
        accion: "reactivada",
        ...(reason ? { motivo: reason } : {}),
      });
      return {
        info: {
          ...info,
          status: calculateOrderStatus(order.tasks?.data),
          obs_anulada: null,
          code_orden_anulada: null,
          historial_asignaciones: history,
          asignaciones: history,
        },
      };
    },
    { reason: "order-restored" },
  );
}

/**
 * Pide al administrador anular órdenes ("anular") o cambiarles el día ("mover").
 * La solicitud queda en cada orden, que no cambia hasta que se responda.
 */
export async function requestOrderChange(orderCodes, { type, reason, detail, date, by }) {
  const request = {
    tipo: type,
    estado: "pendiente",
    motivo: reason || null,
    detalle: String(detail ?? "").trim().slice(0, 300),
    fecha: date ?? null,
    por_code: by?.code ?? null,
    por_name: by?.name ?? null,
    at: new Date().toISOString(),
  };
  return changeOrders(
    orderCodes,
    (order) => {
      assertOpen(order);
      if (getOrderRequest(order)) {
        throw new Error(`La orden ${order.code} ya tiene una solicitud sin responder.`);
      }
      return { info: { ...order.info, solicitud: request } };
    },
    { reason: "order-requested" },
  );
}

/** Retira una solicitud que todavía no se respondió. */
export async function withdrawOrderRequest(orderCode, requestAt) {
  return changeOrder(
    orderCode,
    (order) => {
      assertRequest(order, requestAt);
      return { info: { ...order.info, solicitud: null } };
    },
    { reason: "order-requested" },
  );
}

/** ADMIN: rechaza la solicitud. La orden queda igual y quien la pidió ve la respuesta. */
export async function rejectOrderRequests(orderCodes, { note, by, requestAt }) {
  requireAdmin(by, "responder solicitudes");
  return changeOrders(
    orderCodes,
    (order) => {
      assertRequest(order, requestAt);
      return {
        info: {
          ...order.info,
          solicitud: {
            ...order.info.solicitud,
            estado: "rechazada",
            respuesta: note || null,
            respondida_por: by.name ?? null,
          },
        },
      };
    },
    { reason: "order-requested" },
  );
}

const getTaskAt = (order, index) => {
  const task = Array.isArray(order?.tasks?.data) ? order.tasks.data[index] : null;
  if (!task) throw new Error("Tarea no encontrada.");
  return task;
};

const replaceTask = (order, index, task) => ({
  ...(order.tasks || {}),
  data: order.tasks.data.map((t, i) => (i === index ? task : t)),
});

export async function startOrderTask(orderCode, taskIndex) {
  const index = parseInt(taskIndex, 10);
  const timestamp = nowISO();
  const order = await changeOrder(
    orderCode,
    (current) => {
      assertOpen(current);
      if (toInt(current.info?.status) === 4) {
        throw new Error(
          "La orden está vencida. Pide que la vuelvan a planificar para poder hacerla.",
        );
      }
      const task = getTaskAt(current, index);
      // Una tarea ya empezada conserva su hora de inicio.
      if (task.init_task || Number(task.status) === 2) return current;

      const tasks = replaceTask(current, index, {
        ...task,
        init_task: timestamp,
        accepted_at: task.accepted_at || timestamp,
        status: 1,
      });
      return {
        info: {
          ...(current.info || {}),
          fecha_inicio: current.info?.fecha_inicio || timestamp,
        },
        tasks,
      };
    },
    { reason: "task-started" },
  );
  return { order, task: getTaskAt(order, index), index };
}

const hoursBetween = (start, end) => {
  const hours = (new Date(end) - new Date(start || NaN)) / 3600000;
  return Number.isFinite(hours) && hours > 0 ? hours : 0;
};

export async function completeOrderTask(orderCode, taskIndex, updates = {}) {
  const index = parseInt(taskIndex, 10);
  const timestamp = nowISO();
  const current = await getOrderByCode(orderCode);
  if (!current) throw new Error("Orden no encontrada.");

  const order = await changeOrder(
    orderCode,
    (base) => {
      if (toInt(base.info?.status) === 3) assertOpen(base);
      const previous = getTaskAt(base, index);
      // Corregir una tarea ya terminada no es más trabajo: conserva su hora de
      // término y no vuelve a sumar horas.
      const isCorrection = Number(previous.status) === 2;

      const task = {
        ...previous,
        status: 2,
        accepted_protocol: updates.accepted ?? true,
        accepted_at: previous.accepted_at || timestamp,
        ...(isCorrection
          ? { corrected_at: timestamp }
          : {
              end_task: timestamp,
              completed_at: timestamp,
              completed_by: updates.completed_by || base.info?.asignado_a_code || null,
            }),
      };
      if (typeof updates.obs === "string") task.obs_assigned_to = updates.obs;
      if (updates.medicion !== undefined) task.medicion_result = updates.medicion;
      if (updates.rangoDesde !== undefined) task.medicion_range_from = updates.rangoDesde;
      if (updates.rangoHasta !== undefined) task.medicion_range_to = updates.rangoHasta;

      const tasks = replaceTask(base, index, task);
      const info = { ...(base.info || {}) };
      if (!isCorrection) {
        info.fecha_fin = timestamp;
        info.hs_reales =
          (Number(info.hs_reales) || 0) + hoursBetween(previous.init_task, timestamp);
      }
      return { info, tasks };
    },
    { reason: "task-completed", existingOrder: current },
  );
  return { order, task: getTaskAt(order, index), index };
}

export async function saveOrderChecklist(orderCode, checklistData, options = {}) {
  return changeOrder(
    orderCode,
    (order) => ({
      info: { ...(order.info || {}), checkListDict: checklistData },
    }),
    { reason: "order-checklist-updated", ...options },
  );
}

/**
 * Guarda los checklists de múltiples órdenes por lote de forma optimizada:
 * - Concurrencia controlada (evita saturación de sockets HTTP).
 * - Evita llamadas individuales redundantes a getOrderByCode al reutilizar existingOrder.
 * - Consolida las escrituras a IndexedDB en una sola operación en lugar de N.
 * - Emite un único evento notifyOrdersChanged al finalizar el lote, evitando recargas en cascada en la UI.
 *
 * @param {Array<{ code: number|string, checklistData: object, existingOrder?: object }>} items
 * @param {Function} [onProgress] Callback opcional ({ current, total, code, success })
 * @param {number} [concurrency=6] Concurrencia máxima simultánea
 * @returns {Promise<{ successful: Array<object>, failed: Array<{ code: number, error: any }> }>}
 */
export async function saveBatchOrderChecklists(items, onProgress = null, concurrency = 6) {
  if (!Array.isArray(items) || items.length === 0) {
    return { successful: [], failed: [] };
  }

  const total = items.length;
  let completedCount = 0;
  const successful = [];
  const failed = [];
  const successfulUpdatesMap = new Map();

  let currentIndex = 0;
  async function worker() {
    while (currentIndex < items.length) {
      const idx = currentIndex++;
      const item = items[idx];
      const code = toInt(item.code);

      try {
        const order =
          item.existingOrder && toInt(item.existingOrder.code) === code
            ? item.existingOrder
            : null;

        const result = await saveOrderChecklist(code, item.checklistData, {
          existingOrder: order,
          skipCache: true,
          skipNotify: true,
        });

        successful.push(result);
        const updatedInfo =
          result?.info ||
          (order ? { ...(order.info || {}), checkListDict: item.checklistData } : null);
        if (updatedInfo) {
          successfulUpdatesMap.set(code, updatedInfo);
        }

        completedCount++;
        if (typeof onProgress === "function") {
          onProgress({ current: completedCount, total, code, success: true });
        }
      } catch (err) {
        console.error(`Error guardando checklist en lote para orden #${code}:`, err);
        failed.push({ code, error: err });
        completedCount++;
        if (typeof onProgress === "function") {
          onProgress({ current: completedCount, total, code, success: false, error: err });
        }
      }
    }
  }

  const workersCount = Math.min(concurrency, items.length);
  const workers = Array.from({ length: workersCount }, () => worker());
  await Promise.all(workers);

  // Consolidar la caché IndexedDB en una sola escritura al final
  if (successfulUpdatesMap.size > 0) {
    try {
      const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
      const updatedLocalOrders = localOrders.map((o) => {
        const c = toInt(o.code);
        if (successfulUpdatesMap.has(c)) {
          return {
            ...o,
            info: successfulUpdatesMap.get(c),
            updated_at: nowISO(),
          };
        }
        return o;
      });
      await setCacheItem(CACHE_ORDERS_KEY, updatedLocalOrders);
    } catch (e) {
      console.warn("Error consolidando caché local en lote:", e);
    }
  }

  // Notificar a toda la aplicación una sola vez
  notifyOrdersChanged("batch-checklist-updated");

  return { successful, failed };
}

/**
 * Guarda la revisión administrativa de una orden (por ejemplo, órdenes vencidas o anuladas)
 * sin requerir la ejecución de un checklist operativo.
 *
 * @param {number|string} orderCode
 * @param {{ nombre: string, firma: string, fecha?: string, observaciones?: string, tipo?: string }} reviewData
 * @param {object} [options]
 * @returns {Promise<object>}
 */
export async function saveOrderReview(orderCode, reviewData, options = {}) {
  const base = {
    nombre: reviewData?.nombre || "",
    firma: reviewData?.firma || "",
    fecha: reviewData?.fecha || formatChileISODate(),
    observaciones: reviewData?.observaciones || "",
  };
  return changeOrder(
    orderCode,
    (order) => {
      const info = order.info || {};
      return {
        info: {
          ...info,
          revision_admin: {
            ...base,
            tipo:
              reviewData?.tipo ||
              (Number(info.status) === 3 ? "anulada" : "vencida"),
          },
          checkListDict: { ...(info.checkListDict || {}), admin: base },
        },
      };
    },
    { reason: "order-review-updated", ...options },
  );
}

/**
 * Guarda revisiones administrativas por lote de forma optimizada.
 *
 * @param {Array<{ code: number|string, reviewData: object, existingOrder?: object }>} items
 * @param {Function} [onProgress]
 * @param {number} [concurrency=6]
 * @returns {Promise<{ successful: Array<object>, failed: Array<{ code: number, error: any }> }>}
 */
export async function saveBatchOrderReviews(items, onProgress = null, concurrency = 6) {
  if (!Array.isArray(items) || items.length === 0) {
    return { successful: [], failed: [] };
  }

  const total = items.length;
  let completedCount = 0;
  const successful = [];
  const failed = [];
  const successfulUpdatesMap = new Map();

  let currentIndex = 0;
  async function worker() {
    while (currentIndex < items.length) {
      const idx = currentIndex++;
      const item = items[idx];
      const code = toInt(item.code);

      try {
        const order =
          item.existingOrder && toInt(item.existingOrder.code) === code
            ? item.existingOrder
            : null;

        const result = await saveOrderReview(code, item.reviewData, {
          existingOrder: order,
          skipCache: true,
          skipNotify: true,
        });

        successful.push(result);
        const updatedInfo =
          result?.info ||
          (order
            ? {
              ...(order.info || {}),
              revision_admin: item.reviewData,
              checkListDict: {
                ...(order.info?.checkListDict || {}),
                admin: {
                  nombre: item.reviewData?.nombre || "",
                  firma: item.reviewData?.firma || "",
                  fecha: item.reviewData?.fecha || "",
                  observaciones: item.reviewData?.observaciones || "",
                },
              },
            }
            : null);

        if (updatedInfo) {
          successfulUpdatesMap.set(code, updatedInfo);
        }

        completedCount++;
        if (typeof onProgress === "function") {
          onProgress({ current: completedCount, total, code, success: true });
        }
      } catch (err) {
        console.error(`Error guardando revisión en lote para orden #${code}:`, err);
        failed.push({ code, error: err });
        completedCount++;
        if (typeof onProgress === "function") {
          onProgress({ current: completedCount, total, code, success: false, error: err });
        }
      }
    }
  }

  const workersCount = Math.min(concurrency, items.length);
  const workers = Array.from({ length: workersCount }, () => worker());
  await Promise.all(workers);

  if (successfulUpdatesMap.size > 0) {
    try {
      const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
      const updatedLocalOrders = localOrders.map((o) => {
        const c = toInt(o.code);
        if (successfulUpdatesMap.has(c)) {
          return {
            ...o,
            info: successfulUpdatesMap.get(c),
            updated_at: nowISO(),
          };
        }
        return o;
      });
      await setCacheItem(CACHE_ORDERS_KEY, updatedLocalOrders);
    } catch (e) {
      console.warn("Error consolidando caché local en lote de revisiones:", e);
    }
  }

  notifyOrdersChanged("batch-review-updated");
  return { successful, failed };
}


/**
 * Extrae la fecha de realización (YYYY-MM-DD en Chile) de una orden.
 * Evalúa fecha_fin, F Real Ejecucion, fechas de fin de subtareas, fecha_inicio y updated_at.
 */
export function getOrderRealizationISODate(order) {
  if (!order) return null;
  const info = order.info || {};

  const rawFinish =
    info.fecha_fin ||
    info["F Real Ejecucion"] ||
    info["F_Real_Ejecucion"] ||
    info["F Real"];
  if (rawFinish) {
    const parsed = parseFlexibleDate(rawFinish);
    if (parsed) return formatChileISODate(parsed);
  }

  const tasks = Array.isArray(order.tasks?.data) ? order.tasks.data : [];
  for (const t of tasks) {
    const taskDate = t.completed_at || t.end_task || t.date_completed;
    if (taskDate) {
      const parsed = parseFlexibleDate(taskDate);
      if (parsed) return formatChileISODate(parsed);
    }
  }

  if (info.fecha_inicio) {
    const parsed = parseFlexibleDate(info.fecha_inicio);
    if (parsed) return formatChileISODate(parsed);
  }

  if (Number(info.status) === 2 && order.updated_at) {
    const parsed = parseFlexibleDate(order.updated_at);
    if (parsed) return formatChileISODate(parsed);
  }

  return null;
}

// Lo más antiguo sin checklist ya lo ve el supervisor en «Sin checklist», y
// preguntar semanas después si se retiraron las herramientas no sirve.
const CHECKLIST_DAYS = 7;

/**
 * MANTENEDOR: sus pautas por hacer y las completadas que aún no tienen
 * checklist. Sin el detalle de las tareas.
 */
export async function listChecklistWork(userCode) {
  const uid = toInt(userCode);
  if (!uid) return { open: [], completed: [] };
  const since = addChileDays(startOfChileDay(new Date()), -CHECKLIST_DAYS);
  const isMine = (order) => toInt(order?.info?.asignado_a_code) === uid;
  const isRecent = (order) => new Date(order?.info?.fecha_fin) >= since;
  const fetchMine = (narrow, matches) =>
    queryOrders(
      (table) =>
        narrow(table.select("code,info,updated_at").contains("info", { asignado_a_code: uid })),
      { matches: (order) => isMine(order) && matches(order) },
    );
  const [open, completed] = await Promise.all([
    fetchMine((query) => query.in("info->>status", ["0", "1"]), hasStatus(0, 1)),
    fetchMine(
      (query) =>
        query.filter("info->>status", "eq", "2").gte("info->>fecha_fin", formatChileISODate(since)),
      (order) => hasStatus(2)(order) && isRecent(order),
    ),
  ]);
  return {
    open: open.filter((order) => hasStatus(0, 1)(order) && !isOrderExpired(order)),
    completed: completed
      .filter((order) => hasStatus(2)(order) && isRecent(order) && isOrderChecklistEmpty(order))
      .sort((a, b) => String(a.info.fecha_fin).localeCompare(String(b.info.fecha_fin))),
  };
}

/**
 * MANTENEDOR: guarda una misma checklist en todas esas pautas completadas. Si
 * alguna ya tiene la suya (la respondió el supervisor, por ejemplo) se respeta.
 */
export async function saveChecklistForOrders(orderCodes, checklist) {
  return changeOrders(
    orderCodes,
    (order) => {
      if (toInt(order.info?.status) !== 2 || !isOrderChecklistEmpty(order)) return order;
      return {
        info: {
          ...order.info,
          checkListDict: {
            ...(order.info.checkListDict || {}),
            ...checklist,
            meta: {
              ...checklist.meta,
              order_id: toInt(order.code),
              detalle_mant: order.info.Descripcion || checklist.meta?.detalle_mant || "",
            },
          },
        },
      };
    },
    { reason: "checklist-saved" },
  );
}

export async function deleteUser(code) {
  if (navigator.onLine) {
    await supabase.from("usuarios").delete().eq("code", toInt(code));
  }
  notifyUsersChanged("delete-user");
}

/**
 * ADMIN: Exporta un dump de la base de datos en formato JSON.
 */
export async function exportDatabaseBackup(scope = "all") {
  let users = [];
  let orders = [];
  // Sin servidor solo queda lo guardado en el equipo, que puede estar incompleto.
  let fromCache = false;
  const roles = scope === "all" || scope === "users" ? (await listRoles()).roles : [];
  await loadSpecialities();
  const specialities = getSpecialities()
    .filter((s) => !s.builtIn)
    .map(({ id, name, code }) => ({ id, name, code }));

  if (navigator.onLine) {
    try {
      if (scope === "all" || scope === "users") {
        users = await fetchAllInChunks((from, to) =>
          supabase
            .from("usuarios")
            .select("*")
            .order("code", { ascending: true })
            .range(from, to),
        );
      }
      if (scope === "all" || scope === "orders") {
        orders = await fetchAllInChunks((from, to) =>
          supabase
            .from("orders")
            .select("*")
            .order("code", { ascending: true })
            .range(from, to),
        );
      }
    } catch (err) {
      console.warn(
        "[Backup] Falló consulta remota para exportar. Extrayendo de la caché local...",
        err,
      );
      fromCache = true;
      if (scope === "all" || scope === "users")
        users = (await getCacheItem(CACHE_USERS_KEY)) || [];
      if (scope === "all" || scope === "orders")
        orders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    }
  } else {
    fromCache = true;
    if (scope === "all" || scope === "users")
      users = (await getCacheItem(CACHE_USERS_KEY)) || [];
    if (scope === "all" || scope === "orders")
      orders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  }

  return {
    fromCache,
    type: "SIGEMBackup",
    version: 2,
    scope,
    exportedAt: nowISO(),
    data: {
      users: users.map((u) => ({ ...u, active: u.state ?? u.active })),
      orders,
      roles,
      specialities,
    },
  };
}

/**
 * ADMIN: Lee un string JSON de respaldo, inyecta en Postgres y re-hidrata las cachés.
 */
export async function importDatabaseBackup(fileText) {
  if (!fileText || typeof fileText !== "string") {
    throw new Error("El archivo de respaldo está vacío o es inválido.");
  }

  let backupObj;
  try {
    backupObj = JSON.parse(fileText);
  } catch {
    throw new Error("El archivo cargado no posee un formato JSON válido.");
  }

  if (backupObj?.type !== "SIGEMBackup") {
    throw new Error("El archivo no corresponde a un respaldo legítimo de este sistema.");
  }

  const usersToRestore = backupObj?.data?.users || [];
  const ordersToRestore = backupObj?.data?.orders || [];

  const rolesToRestore = backupObj?.data?.roles || [];
  const { available: hasRoles } = await listRoles();

  // Sin la actualización del servidor, los usuarios no tienen área ni máquinas.
  const hasWorkData =
    navigator.onLine &&
    usersToRestore.some((u) => u.machines !== undefined) &&
    !(await supabase.from("usuarios").select("machines").limit(1)).error;

  const specialitiesToRestore = backupObj?.data?.specialities || [];
  const { available: hasSpecialities } = await loadSpecialities();

  if (navigator.onLine) {
    if (hasSpecialities && specialitiesToRestore.length > 0) {
      await bulkUpsertInChunks("especialidades", specialitiesToRestore, { onConflict: "id" });
      await loadSpecialities();
    }
    if (hasRoles && rolesToRestore.length > 0) {
      await bulkUpsertInChunks(
        "roles",
        rolesToRestore.map(({ id, name, view }) => ({ id, name, view })),
        { onConflict: "id" },
      );
    }
    if (usersToRestore.length > 0) {
      await bulkUpsertInChunks(
        "usuarios",
        usersToRestore.map((u) => ({
          id: u.id,
          code: toInt(u.code),
          name: u.name,
          role: u.role,
          speciality: u.speciality,
          state: u.state ?? u.active ?? true,
          signature: u.signature || null,
          created_at: u.created_at || nowISO(),
          updated_at: nowISO(),
          ...(hasRoles ? { role_id: u.role_id ?? null } : {}),
          ...(hasWorkData
            ? { area: u.area ?? null, machines: u.machines ?? null, vinculo: u.vinculo ?? null }
            : {}),
        })),
        { onConflict: "code" },
      );
    }

    if (ordersToRestore.length > 0) {
      await bulkUpsertInChunks(
        "orders",
        ordersToRestore.map((o) => ({
          code: toInt(o.code),
          info: o.info || {},
          tasks: o.tasks || { data: [] },
          protocolos: o.protocolos || [],
          updated_at: nowISO(),
        })),
        { onConflict: "code" },
      );
    }
  } else {
    if (usersToRestore.length > 0) {
      for (const user of usersToRestore) {
        enqueueMutation("update-user", { code: toInt(user.code), updates: user });
      }
    }
    if (ordersToRestore.length > 0) {
      enqueueMutation("bulk-upsert", ordersToRestore);
    }
    console.warn(
      "[Backup] Operando Offline. Los datos se guardaron localmente y se sincronizarán al recuperar internet.",
    );
  }

  if (usersToRestore.length > 0) {
    const localUsers = (await getCacheItem(CACHE_USERS_KEY)) || [];
    const userMap = new Map(localUsers.map((u) => [toInt(u.code), u]));
    usersToRestore.forEach((u) =>
      userMap.set(toInt(u.code), { ...u, state: u.state ?? u.active }),
    );
    await setCacheItem(
      CACHE_USERS_KEY,
      Array.from(userMap.values()),
    );
  }

  if (ordersToRestore.length > 0) {
    const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    const orderMap = new Map(localOrders.map((o) => [toInt(o.code), o]));
    ordersToRestore.forEach((o) => orderMap.set(o.code, o));
    await setCacheItem(
      CACHE_ORDERS_KEY,
      Array.from(orderMap.values()),
    );
  }

  notifyUsersChanged("backup-imported");
  notifyOrdersChanged("backup-imported");

  return {
    restored: {
      users: usersToRestore.length,
      orders: ordersToRestore.length,
    },
  };
}

/**
 * Determina si una orden está asignada y se encuentra en estado 0 (Pendiente) o 1 (En progreso / Asignada).
 */
export const isOrderAssignedState01 = (order) => {
  const status = Number(order?.info?.status ?? 0);
  if (status !== 0 && status !== 1) return false;

  const assigneeCode =
    order?.info?.asignado_a_code ?? order?.info?.["Asignado a Code"];
  const hasAssigneeCode =
    assigneeCode !== null &&
    assigneeCode !== undefined &&
    String(assigneeCode).trim() !== "" &&
    String(assigneeCode).toLowerCase() !== "null";

  const assigneeName =
    order?.info?.asignado_a_name ?? order?.info?.["Asignado a Nombre"];
  const hasAssigneeName =
    assigneeName !== null &&
    assigneeName !== undefined &&
    String(assigneeName).trim() !== "" &&
    String(assigneeName).toLowerCase() !== "null";

  const assignedDate =
    order?.info?.Fecha_Asignada ||
    order?.info?.fecha_asignacion ||
    order?.info?.["Fecha Asignada"];
  const hasAssignedDate =
    assignedDate !== null &&
    assignedDate !== undefined &&
    String(assignedDate).trim() !== "" &&
    String(assignedDate).toLowerCase() !== "null";

  return hasAssigneeCode || hasAssigneeName || hasAssignedDate || status === 1;
};

/**
 * ADMIN: Lista todas las órdenes que se encuentran asignadas en estado 0 o 1.
 */
export async function listAssignedOrdersState01() {
  let orders = [];
  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      orders = await fetchAllInChunks((from, to) =>
        supabase
          .from("orders")
          .select("*")
          .in("info->>status", ["0", "1"])
          .order("code", { ascending: true })
          .range(from, to),
      );
    } catch (err) {
      console.warn("[APIdb] Falló consulta remota de órdenes asignadas, usando caché:", err);
      orders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    }
  } else {
    orders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  }

  return (orders || []).filter(isOrderAssignedState01);
}

const toPlanDate = (value = new Date()) => {
  const [year, month, day] = formatChileISODate(value).split("-");
  return `${day}/${month}/${year}`;
};

const readHistory = (info) =>
  [info?.historial_asignaciones, info?.asignaciones].find(
    (list) => Array.isArray(list) && list.length,
  ) || [];

// Agrega un movimiento al historial. Si la orden estaba asignada pero no tenía
// historial (órdenes antiguas), deja registrada primero esa asignación.
const addToHistory = (info, entry) => {
  let history = readHistory(info);
  const plannedOn = info.Fecha_Asignada || info.fecha_asignacion;
  if (!history.length && (info.asignado_a_code || plannedOn)) {
    history = [
      {
        fecha_asignacion: plannedOn || entry.fecha_asignacion,
        asignado_a_code: info.asignado_a_code ? Number(info.asignado_a_code) : null,
        asignado_a_name: info.asignado_a_name ?? null,
        asignado_por_code: info.asignado_por_code ?? null,
        asignado_por_name: info.asignado_por_name ?? null,
        timestamp: entry.timestamp,
      },
    ];
  }
  return [...history, entry];
};

// Máquinas bloqueadas por no mantención ese día. Si no se puede saber (sin
// conexión o sin la tabla), no se impide planificar.
const listBlockedMachines = async (day) => {
  try {
    const { changes } = await listMachinePlan({ from: day, to: day });
    return new Set(
      [...getMachineStates(changes)]
        .filter(([, state]) => state === "sin")
        .map(([key]) => splitCellKey(key).maquina),
    );
  } catch {
    return new Set();
  }
};

/**
 * Planifica órdenes o cambia una planificación existente. Lo que no se indica
 * se conserva: sin `maintainer` sigue el mismo responsable y sin `date`, la
 * misma fecha.
 *
 * @param {Array<number|string>} orderCodes
 * Con `extra` queda marcada como trabajo extra. Asignar es del supervisor y
 * cambiar el día de una pauta ya asignada, del administrador.
 *
 * @param {{ maintainer?: {code, name}, date?: Date|string, reason?: string, by?: object, extra?: boolean }} plan
 * @returns {Promise<{ successful: Array<object>, failed: Array<{code, error}> }>}
 */
export async function planOrders(orderCodes, { maintainer, date, reason, by, extra, requestAt, onlyFree } = {}) {
  const requestedDate = date
    ? toPlanDate(typeof date === "string" ? parseChileDateString(date) : date)
    : null;
  const timestamp = new Date().toISOString();
  const planDay = formatChileISODate(requestedDate ? parseChileDateString(requestedDate) : new Date());
  const blocked = await listBlockedMachines(planDay);

  return changeOrders(
    orderCodes,
    (order) => {
      assertOpen(order);
      assertRequest(order, requestAt);
      if (maintainer) assertCanAssign(order, maintainer, by);
      if (onlyFree && toInt(order.info?.asignado_a_code)) {
        throw new Error(`la ${order.code} ya la tiene ${order.info.asignado_a_name || "otra persona"}.`);
      }
      // Sin fecha nueva la orden se queda en su día, y eso no se impide.
      const plannedISO = getPlannedISO(order);
      if (requestedDate && plannedISO && plannedISO !== planDay) {
        requireAdmin(by, "cambiar el día de una pauta");
      }
      const entersDay = requestedDate ? plannedISO !== planDay : !plannedISO;
      if (entersDay && blocked.has(getMachineKey(order))) {
        throw new Error(
          `${getMachineLabel(getMachineKey(order))} está bloqueada por no mantención ese día. Antes hay que quitar la anulación en Planificado.`,
        );
      }
      const info = order.info || {};
      const currentDate = parseChileDateString(info.Fecha_Asignada || info.fecha_asignacion);
      const plannedDate =
        requestedDate ||
        (currentDate ? info.Fecha_Asignada || info.fecha_asignacion : toPlanDate());
      const code = maintainer ? Number(maintainer.code) : toInt(info.asignado_a_code);
      if (!code) {
        throw new Error(`La orden ${order.code} no tiene responsable. Elige uno.`);
      }
      const name = maintainer?.name ?? info.asignado_a_name ?? null;

      const wasPlanned = isAssigned(order);
      if (
        wasPlanned &&
        toInt(info.asignado_a_code) === code &&
        currentDate &&
        (!requestedDate || toPlanDate(currentDate) === requestedDate) &&
        toInt(info.status) !== 4
      ) {
        return order;
      }

      const history = addToHistory(info, {
        fecha_asignacion: plannedDate,
        asignado_a_code: code,
        asignado_a_name: name,
        asignado_por_code: by?.code ?? null,
        asignado_por_name: by?.name ?? null,
        timestamp,
        ...(wasPlanned ? { accion: "modificada" } : {}),
        ...(reason ? { motivo: reason } : {}),
        ...(extra ? { extra: true } : {}),
      });

      return {
        info: {
          ...info,
          ...settleRequest(info, Boolean(requestedDate) && plannedISO !== planDay),
          ...(extra ? { trabajo_extra: true } : {}),
          asignado_a_code: code,
          asignado_a_name: name,
          asignado_por_code: by?.code ?? null,
          asignado_por_name: by?.name ?? null,
          Fecha_Asignada: plannedDate,
          fecha_asignacion: plannedDate,
          fecha_planificada: plannedDate,
          historial_asignaciones: history,
          asignaciones: history,
          status: calculateOrderStatus(order.tasks?.data),
        },
      };
    },
    { reason: "orders-planned" },
  );
}

// --- MÁQUINAS CON MANTENCIÓN ---

/**
 * Cada cambio es una fila nueva: vale la última de cada día y máquina, y las
 * anteriores quedan como historial. `available` es falso si el servidor aún no
 * tiene la tabla.
 */
export async function listMachinePlan({ from, to }) {
  if (!navigator.onLine) return { available: true, offline: true, changes: [] };
  try {
    const changes = await fetchAllInChunks((start, end) =>
      supabase
        .from("plan_maquinas")
        .select("*")
        .gte("fecha", from)
        .lte("fecha", to)
        .order("id", { ascending: true })
        .range(start, end),
    );
    return { available: true, changes: changes.filter(({ maquina }) => canSeeMachine(reader, maquina)) };
  } catch (err) {
    if (isMissingInDatabase(err)) return { available: false, changes: [] };
    throw toRejection(err);
  }
}

// Solicitudes de máquinas de hoy en adelante, con el plan de esos días.
async function listMachineRequests() {
  const asked = await fetchAllInChunks((start, end) =>
    supabase
      .from("plan_maquinas")
      .select("*")
      .eq("estado", "solicitada")
      .gte("fecha", formatChileISODate())
      .order("id", { ascending: true })
      .range(start, end),
  ).catch((err) => {
    if (isMissingInDatabase(err)) return [];
    throw err;
  });
  if (!asked.length) return { requests: [], changes: [] };
  const dates = asked.map((row) => row.fecha).sort();
  const { changes } = await listMachinePlan({ from: dates[0], to: dates.at(-1) });
  const states = getMachineStates(changes);
  const groups = new Map();
  for (const [key, row] of getMachineRequests(changes).pending) {
    // Sobre una máquina bloqueada se pide quitar la anulación; sobre otra, anularla.
    const kind = states.get(key) === "sin" ? "unlock" : "block";
    const id = [kind, row.created_at, row.por_code, row.motivo].join("|");
    const group = groups.get(id) ?? { id, kind, by: row.por_name, at: row.created_at, reason: row.motivo, keys: [] };
    group.keys.push(key);
    groups.set(id, group);
  }
  return { requests: [...groups.values()], changes };
}

async function listOrderRequests() {
  const rows = await fetchAllInChunks((start, end) =>
    supabase
      .from("orders")
      .select("code,info,tasks,updated_at")
      .eq("info->solicitud->>estado", "pendiente")
      .order("code", { ascending: true })
      .range(start, end),
  );
  const groups = new Map();
  for (const order of rows) {
    const request = getOrderRequest(order);
    if (!request) continue;
    const id = ["order", request.at, request.por_code, request.tipo].join("|");
    const group = groups.get(id) ?? {
      id,
      kind: request.tipo,
      by: request.por_name,
      at: request.at,
      reason: request.motivo,
      detail: request.detalle,
      date: request.fecha,
      orders: [],
    };
    group.orders.push(order);
    groups.set(id, group);
  }
  return [...groups.values()];
}

/**
 * ADMIN: solicitudes sin responder, la más antigua primero. Las que se pidieron
 * juntas se responden juntas. `kind` es "unlock" o "block" para las máquinas y
 * "anular" o "mover" para las órdenes.
 */
export async function listRequests() {
  if (!navigator.onLine) return { requests: [], changes: [] };
  const [machines, orders] = await Promise.all([listMachineRequests(), listOrderRequests()]);
  return {
    requests: [...machines.requests, ...orders].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    changes: machines.changes,
  };
}

/**
 * Antes de pedir o responder: otra persona pudo cambiar esas máquinas mientras
 * tanto. `blocked` y `asked` son cómo tienen que estar todavía.
 */
export async function assertMachineCells(keys, { blocked, asked }) {
  const dates = keys.map((key) => splitCellKey(key).fecha).sort();
  const { changes } = await listMachinePlan({ from: dates[0], to: dates.at(-1) });
  const states = getMachineStates(changes);
  const { pending } = getMachineRequests(changes);
  const isSame = (key) =>
    (states.get(key) === "sin") === blocked && (asked === undefined || pending.has(key) === asked);
  if (keys.every(isSame)) return;
  window.dispatchEvent(new Event("machine-plan:changed"));
  throw new Error("Otra persona cambió esto recién. Cierra la ventana para ver cómo quedó.");
}

/**
 * Una máquina bloqueada solo cambia con `unlock`: así una pantalla que quedó
 * atrasada no quita sin querer una anulación.
 *
 * @param {Array<{ fecha: string, maquina: string, estado: "con"|"sin"|"quitada"|"solicitada"|"rechazada", motivo?: string }>} changes
 */
export async function saveMachinePlan(changes, { reason, by, unlock = false } = {}) {
  if (!changes.length) return;
  if (changes.some(({ estado }) => estado !== "solicitada")) {
    requireAdmin(by, "cambiar las máquinas con mantención");
  }
  requireConnection("guardar las máquinas de la semana");
  const opening = changes.filter(({ estado }) => ["con", "quitada"].includes(estado));
  if (opening.length && !unlock) {
    const dates = opening.map(({ fecha }) => fecha).sort();
    const states = getMachineStates(
      (await listMachinePlan({ from: dates[0], to: dates.at(-1) })).changes,
    );
    const blocked = opening.find(({ fecha, maquina }) => isBlocked({ states }, fecha, maquina));
    if (blocked) {
      window.dispatchEvent(new Event("machine-plan:changed"));
      throw new Error(
        `${getMachineLabel(blocked.maquina)} se bloqueó por no mantención mientras tanto. Antes hay que quitar la anulación.`,
      );
    }
  }
  try {
    throwIfError(
      await supabase.from("plan_maquinas").insert(
        changes.map((change) => ({
          ...change,
          motivo: (change.motivo || reason || "").slice(0, 200) || null,
          por_code: by?.code ?? null,
          por_name: by?.name ?? null,
        })),
      ),
    );
  } catch (err) {
    throw isMissingInDatabase(err) ? new Error(MIGRATION_HINT) : toRejection(err);
  }
  window.dispatchEvent(new Event("machine-plan:changed"));
}

const PLAN_REFRESH = 60000;

/**
 * Llama a `refresh` cuando el plan de máquinas pudo cambiar: aquí mismo, o por
 * otra persona al volver a la pestaña y cada minuto. Devuelve cómo detenerlo.
 */
export function watchMachinePlan(refresh) {
  const whenVisible = () => {
    if (document.visibilityState === "visible") refresh();
  };
  const timer = setInterval(whenVisible, PLAN_REFRESH);
  window.addEventListener("machine-plan:changed", refresh);
  window.addEventListener("online", refresh);
  document.addEventListener("visibilitychange", whenVisible);
  return () => {
    clearInterval(timer);
    window.removeEventListener("machine-plan:changed", refresh);
    window.removeEventListener("online", refresh);
    document.removeEventListener("visibilitychange", whenVisible);
  };
}

/**
 * Quita órdenes de la planificación: vuelven a la lista de pendientes por
 * asignar. Lo que ya se terminó se conserva; una tarea a medio hacer vuelve a
 * quedar pendiente para quien la tome después.
 */
export async function releaseOrders(orderCodes, { reason, by } = {}) {
  requireAdmin(by, "sacar una orden de la planificación");
  const timestamp = new Date().toISOString();
  const today = toPlanDate();

  return changeOrders(
    orderCodes,
    (order) => {
      assertOpen(order);
      const info = order.info || {};
      const history = addToHistory(info, {
        fecha_asignacion: today,
        asignado_a_code: null,
        asignado_a_name: null,
        asignado_por_code: by?.code ?? null,
        asignado_por_name: by?.name ?? null,
        timestamp,
        accion: "liberada",
        ...(reason ? { motivo: reason } : {}),
      });
      const next = {
        ...info,
        ...settleRequest(info, true),
        asignado_a_code: null,
        asignado_a_name: null,
        asignado_por_code: null,
        asignado_por_name: null,
        Fecha_Asignada: null,
        fecha_asignacion: null,
        fecha_planificada: null,
        historial_asignaciones: history,
        asignaciones: history,
        status: 0,
      };
      ["Asignado a Code", "Asignado a Nombre", "Fecha Asignada"].forEach((key) => {
        if (key in next) next[key] = null;
      });

      const tasks = Array.isArray(order.tasks?.data)
        ? {
            ...order.tasks,
            data: order.tasks.data.map((task) =>
              Number(task.status) === 1
                ? { ...task, status: 0, init_task: null, accepted_at: null }
                : task,
            ),
          }
        : undefined;
      return { info: next, tasks };
    },
    { reason: "orders-released" },
  );
}

/** ADMIN: quita de la planificación todas las órdenes pendientes o en progreso. */
export async function releaseAllAssignedOrders(executorUser = null) {
  const assigned = await listAssignedOrdersState01();
  const { successful, failed } = await releaseOrders(
    assigned.map((order) => order.code),
    { by: { ...executorUser, name: executorUser?.name ?? "Administrador" } },
  );
  if (failed.length && !successful.length) throw failed[0].error;
  return { count: successful.length, orders: successful, failed: failed.length };
}

/**
 * Determina si una orden está sin asignar (estado 0 y sin mantenedor ni fecha de asignación).
 */
export const isOrderUnassigned = (order) => {
  const status = Number(order?.info?.status ?? 0);
  if (status !== 0) return false;

  const assigneeCode =
    order?.info?.asignado_a_code ?? order?.info?.["Asignado a Code"];
  const hasAssigneeCode =
    assigneeCode !== null &&
    assigneeCode !== undefined &&
    String(assigneeCode).trim() !== "" &&
    String(assigneeCode).toLowerCase() !== "null";

  const assigneeName =
    order?.info?.asignado_a_name ?? order?.info?.["Asignado a Nombre"];
  const hasAssigneeName =
    assigneeName !== null &&
    assigneeName !== undefined &&
    String(assigneeName).trim() !== "" &&
    String(assigneeName).toLowerCase() !== "null";

  const assignedDate =
    order?.info?.Fecha_Asignada ||
    order?.info?.fecha_asignacion ||
    order?.info?.["Fecha Asignada"];
  const hasAssignedDate =
    assignedDate !== null &&
    assignedDate !== undefined &&
    String(assignedDate).trim() !== "" &&
    String(assignedDate).toLowerCase() !== "null";

  return !hasAssigneeCode && !hasAssigneeName && !hasAssignedDate;
};

/**
 * ADMIN: Lista todas las órdenes que se encuentran sin asignar (estado 0 y sin mantenedor).
 */
export async function listUnassignedOrders() {
  let orders = [];
  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      orders = await fetchAllInChunks((from, to) =>
        supabase
          .from("orders")
          .select("*")
          .filter("info->>status", "eq", "0")
          .order("code", { ascending: true })
          .range(from, to),
      );
    } catch (err) {
      console.warn("[APIdb] Falló consulta remota de órdenes sin asignar, usando caché:", err);
      orders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    }
  } else {
    orders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  }

  return (orders || []).filter(isOrderUnassigned);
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

// --- COMPATIBILIDAD RETROACTIVA ---
export async function seedRootAdminFromEnv() {
  return false;
}
export async function verifyUser() {
  return null;
}
export async function verifyRootAdmin() {
  return false;
}
export async function getUsersMeta() {
  return { version: 1, changeLog: [] };
}
export async function getOrdersMeta() {
  return { version: 1, changeLog: [] };
}
export async function applyUsersSnapshot() {
  return { applied: true };
}
export async function applyOrdersSnapshot() {
  return { applied: true };
}
export async function getUsersSnapshot() {
  return { users: [], meta: {} };
}