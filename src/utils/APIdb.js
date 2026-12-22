/**
 * @file APIdb.js
 * @description Servidor-Bridge wrapper para Supabase con soporte híbrido Offline/Online,
 * gestión de colas de mutación, autenticación aislada y evaluador de expiración.
 */
import { supabase } from "@/utils/supabase";
import { createClient } from "@supabase/supabase-js";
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
const CACHE_DAILY_CHECKLISTS_KEY = "sigem_cache_daily_checklists";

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
    CACHE_DAILY_CHECKLISTS_KEY,
    "sigem_active_user",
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

// Guarda una acción fallida para reintentarla cuando vuelva el internet
function enqueueMutation(type, payload) {
  const queue = getOfflineQueue();
  queue.push({ type, payload, timestamp: Date.now() });
  saveOfflineQueue(queue);
  console.warn(
    `[Offline Mode] Conexión perdida. Acción '${type}' encolada localmente.`,
  );
}

// Procesa la cola acumulada cuando el navegador vuelve a estar online (Flush-Before-Fetch)
export async function flushOfflineQueue() {
  if (!navigator.onLine) return;

  if (activeFlushPromise) {
    return activeFlushPromise;
  }

  activeFlushPromise = (async () => {
    const queue = getOfflineQueue();
    if (queue.length === 0) return;

    console.log(
      `[Online] Procesando ${queue.length} operaciones pendientes en segundo plano...`,
    );
    const remainingQueue = [];

    for (const mutation of queue) {
      try {
        let res;
        if (mutation.type === "update-order") {
          res = await supabase
            .from("orders")
            .update(mutation.payload.updates)
            .eq("code", mutation.payload.code);
        } else if (mutation.type === "bulk-upsert") {
          await bulkUpsertInChunks("orders", mutation.payload, { onConflict: "code" });
        } else if (mutation.type === "bulk-delete-orders") {
          await bulkDeleteInChunks("orders", "code", mutation.payload);
        } else if (mutation.type === "update-user") {
          res = await supabase
            .from("usuarios")
            .update(mutation.payload.updates)
            .eq("code", mutation.payload.code);
        }

        if (res?.error) throw res.error;
      } catch (err) {
        console.warn(`[Offline Sync] Error al procesar mutación (${mutation.type}):`, err);
        remainingQueue.push(mutation);
      }
    }

    saveOfflineQueue(remainingQueue);

    if (remainingQueue.length === 0) {
      console.log("[Online] Sincronización offline completada exitosamente.");
      notifyOrdersChanged("offline-synced");
    } else {
      console.warn(
        `[Offline] Sincronización incompleta. Quedan ${remainingQueue.length} tareas pendientes.`,
      );
    }
  })();

  try {
    await activeFlushPromise;
  } finally {
    activeFlushPromise = null;
  }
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
    hour12: false,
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

const calculateOrderStatus = (tasks) => {
  if (!Array.isArray(tasks)) return 0;
  const allCompleted = tasks.every((t) => Number(t.status) === 2);
  if (allCompleted) return 2;
  const hasInProgress = tasks.some(
    (t) => Number(t.status) === 1 || Number(t.status) === 2,
  );
  return hasInProgress ? 1 : 0;
};

// --- UTILITARIOS Y EVALUADOR DE EXPIRACIÓN (+10 DÍAS DE GRACIA) ---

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

  // Fecha de expiración límite = Fecha de vencimiento + 10 días de gracia
  const expirationDate = addChileDays(dueDate, 3);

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

/**
 * Evalúa una lista de órdenes y cambia automáticamente a status: 4 (Vencida)
 * a todas aquellas que hayan superado el límite de +10 días de gracia.
 */
export function processAutoExpiration(ordersList) {
  if (!Array.isArray(ordersList) || ordersList.length === 0) {
    return { updatedOrders: [], expiredCodes: [], hasChanges: false };
  }

  const now = new Date();
  const expiredCodes = [];
  let hasChanges = false;

  const updatedOrders = ordersList.map((order) => {
    const currentStatus = toInt(order?.info?.status);

    // Solo evaluar si la orden está activa (0: Sin asignar, 1: Pendiente)
    if ((currentStatus === 0 || currentStatus === 1) && isOrderExpired(order, now)) {
      expiredCodes.push(order.code);
      hasChanges = true;

      const updatedInfo = {
        ...(order.info || {}),
        status: 4, // Estado: Vencida
      };

      const updatedRecord = {
        ...order,
        info: updatedInfo,
        updated_at: nowISO(),
      };

      if (!navigator.onLine) {
        enqueueMutation("update-order", {
          code: order.code,
          updates: { info: updatedInfo, updated_at: nowISO() },
        });
      }

      return updatedRecord;
    }
    return order;
  });

  return { updatedOrders, expiredCodes, hasChanges };
}

/**
 * Fuerza o sincroniza el marcado de órdenes vencidas en la DB y IndexedDB
 */
export async function markOrdersExpired(orderCodes) {
  if (!Array.isArray(orderCodes) || orderCodes.length === 0) {
    return { expiredMarked: 0, restored: 0 };
  }

  const codesToMark = orderCodes.map((c) => toInt(c)).filter(Boolean);
  if (codesToMark.length === 0) return { expiredMarked: 0, restored: 0 };

  const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  let markedCount = 0;

  const updatedLocal = localOrders.map((order) => {
    const code = toInt(order.code);
    const currentStatus = toInt(order?.info?.status);

    if (codesToMark.includes(code) && (currentStatus === 0 || currentStatus === 1)) {
      markedCount++;
      const updatedInfo = { ...(order.info || {}), status: 4 };
      return { ...order, info: updatedInfo, updated_at: nowISO() };
    }
    return order;
  });

  await setCacheItem(CACHE_ORDERS_KEY, updatedLocal);

  if (navigator.onLine && markedCount > 0) {
    try {
      for (const code of codesToMark) {
        const target = updatedLocal.find((o) => toInt(o.code) === code);
        if (target && toInt(target.info?.status) === 4) {
          await supabase
            .from("orders")
            .update({ info: target.info, updated_at: nowISO() })
            .eq("code", code);
        }
      }
    } catch (err) {
      console.warn("[APIdb] Falló actualización remota de expiradas, respaldado en cola.", err);
    }
  }

  if (markedCount > 0) {
    notifyOrdersChanged("orders-expired");
  }

  return { expiredMarked: markedCount, restored: 0 };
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
    const { data, error } = await queryBuilderFn(from, to);
    if (error) throw error;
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
    const { error } = await supabase.from(tableName).upsert(chunk, options);
    if (error) throw error;
  }
}

/**
 * Elimina registros por lotes (chunks) en Supabase para evitar límites de URL o timeouts.
 */
export async function bulkDeleteInChunks(tableName, column, values, chunkSize = 500) {
  if (!Array.isArray(values) || values.length === 0) return;
  for (let i = 0; i < values.length; i += chunkSize) {
    const chunk = values.slice(i, i + chunkSize);
    const { error } = await supabase.from(tableName).delete().in(column, chunk);
    if (error) throw error;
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

/**
 * Busca un perfil de usuario por su UUID de autenticación con 4 capas de respaldo offline.
 */
export async function getUserById(uuid) {
  if (!uuid) return null;

  // CAPA 1: DETECCIÓN OFFLINE RÁPIDA
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    const activeUser =
      (await getCacheItem("sigem_active_user")) ||
      (typeof localStorage !== "undefined" &&
        JSON.parse(localStorage.getItem("sigem_active_user") || "null"));
    if (activeUser) {
      console.log("[APIdb] Modo Offline detectado. Cargando active_user.");
      return activeUser;
    }
  }

  // CAPA 2: INTENTO DE CONSULTA ONLINE
  if (navigator.onLine) {
    try {
      const { data, error } = await supabase
        .from("usuarios")
        .select("code, name, role, speciality, state")
        .eq("id", uuid)
        .maybeSingle();

      if (error) throw error;

      if (data) {
        const userProfile = { ...data, active: data.state };

        await setCacheItem("sigem_active_user", userProfile);
        await setCacheItem(`sigem_user_profile_${uuid}`, userProfile);

        if (typeof localStorage !== "undefined") {
          try {
            localStorage.setItem("sigem_active_user", JSON.stringify(userProfile));
            localStorage.setItem(`sigem_user_profile_${uuid}`, JSON.stringify(userProfile));
          } catch { }
        }

        return userProfile;
      }
    } catch (err) {
      console.warn(
        `[APIdb] Error de red para UUID ${uuid} (Tratado como Offline). Usando fallbacks.`,
        err,
      );
    }
  }

  // CAPA 3: FALLBACK DE CACHÉ DE RESPALDO
  const activeUser =
    (await getCacheItem("sigem_active_user")) ||
    (typeof localStorage !== "undefined" &&
      JSON.parse(localStorage.getItem("sigem_active_user") || "null"));
  if (activeUser) {
    console.log("[APIdb] Recuperado perfil desde 'sigem_active_user'.");
    return activeUser;
  }

  const individualCache =
    (await getCacheItem(`sigem_user_profile_${uuid}`)) ||
    (typeof localStorage !== "undefined" &&
      JSON.parse(localStorage.getItem(`sigem_user_profile_${uuid}`) || "null"));
  if (individualCache) {
    console.log("[APIdb] Recuperado perfil desde 'sigem_user_profile_uuid'.");
    return individualCache;
  }

  const cachedList = (await getCacheItem(CACHE_USERS_KEY)) || [];
  const user = cachedList.find((u) => u.id === uuid);
  if (user) {
    console.log("[APIdb] Recuperado perfil desde la lista general cacheada.");
    return { ...user, active: user.state };
  }

  // CAPA 4: ÚLTIMO RECURSO ABSOLUTO (JWT Local)
  const sessionUser = getSupabaseSessionFallback();
  if (
    sessionUser &&
    sessionUser.email &&
    sessionUser.email.includes("@sistema.local")
  ) {
    const code = parseInt(sessionUser.email.split("@")[0], 10);
    if (Number.isFinite(code)) {
      const fallbackUser = {
        code,
        name: "Operario Local",
        role: "mantenedor",
        speciality: null,
        active: true,
      };
      console.warn(
        "[APIdb] Perfil de emergencia auto-reconstruido desde el token JWT.",
      );
      return fallbackUser;
    }
  }

  return null;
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
  speciality = null,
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

  const authClient = getIsolatedAuthClient();
  let authUserId = null;

  try {
    const { data: authData, error: authError } = await authClient.auth.signUp({
      email: fakeEmail,
      password: password,
    });

    if (authError) {
      if (
        authError.status === 422 ||
        authError.message?.includes("already_exists")
      ) {
        console.warn(
          `[APIdb] El usuario ${numericCode} ya se encuentra registrado en Auth. Intentando sincronizar perfil.`,
        );
      } else {
        throw authError;
      }
    }

    authUserId = authData?.user?.id;

    if (!authUserId) {
      const { data: existingUser } = await supabase
        .from("usuarios")
        .select("id")
        .eq("code", numericCode)
        .maybeSingle();

      if (existingUser) authUserId = existingUser.id;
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
    speciality:
      role === "supervisor" || role === "mantenedor" ? toInt(speciality) : null,
    state: !!active,
    signature: signature ?? null,
    created_at: timestamp,
    updated_at: timestamp,
  };

  try {
    const { error: profileError } = await supabase
      .from("usuarios")
      .upsert(profile, { onConflict: "code" });

    if (profileError) throw profileError;

    console.log(
      `[APIdb] Perfil de usuario ${numericCode} creado/sincronizado exitosamente en la base de datos.`,
    );
  } catch (err) {
    console.warn(
      "[APIdb] Falló operación directa de perfil, encolando mutación offline...",
      err,
    );
    enqueueMutation("update-user", { code: numericCode, updates: profile });
  }

  notifyUsersChanged("add-user");
}

export async function updateUser(code, patch = {}) {
  const numericCode = toInt(code);
  const updates = {};
  if (patch.name !== undefined) updates.name = String(patch.name).trim();
  if (patch.role !== undefined) updates.role = String(patch.role).trim();
  if (patch.active !== undefined) updates.state = !!patch.active;
  if (patch.signature !== undefined) updates.signature = patch.signature;
  if (patch.speciality !== undefined)
    updates.speciality = patch.speciality ? toInt(patch.speciality) : null;
  updates.updated_at = nowISO();

  const cachedUsers = (await getCacheItem(CACHE_USERS_KEY)) || [];
  const updatedUsers = cachedUsers.map((u) =>
    toInt(u.code) === numericCode ? { ...u, ...updates } : u,
  );
  await setCacheItem(CACHE_USERS_KEY, updatedUsers);

  if (!navigator.onLine) {
    enqueueMutation("update-user", { code: numericCode, updates });
    notifyUsersChanged("update-user");
    return;
  }

  try {
    const { error } = await supabase
      .from("usuarios")
      .update(updates)
      .eq("code", numericCode);
    if (error) throw error;
  } catch {
    enqueueMutation("update-user", { code: numericCode, updates });
  }

  notifyUsersChanged("update-user");
}

// --- SISTEMA DE ÓRDENES Y TAREAS (Híbrido) ---

/**
 * ADMIN: Consulta genérica con vaciado previo de cola offline
 */
export async function listOrders() {
  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      const data = await fetchAllInChunks((from, to) =>
        supabase
          .from("orders")
          .select("*")
          .order("code", { ascending: true })
          .range(from, to),
      );
      if (data) {
        await setCacheItem(CACHE_ORDERS_KEY, data);
        return data;
      }
    } catch (err) {
      console.warn(
        "[APIdb] Falló consulta de red para Admin, usando caché.",
        err,
      );
    }
  }

  return (await getCacheItem(CACHE_ORDERS_KEY)) || [];
}
/**
 * supervisor: Consulta genérica con vaciado previo de cola offline
 */
export async function listOrdersSupervisor(specialityId) {
  const sid = Number.isFinite(specialityId) ? toInt(specialityId) : null;

  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      const data = await fetchAllInChunks((from, to) =>
        supabase
          .from("orders")
          .select("code,info")
          .filter("info->>Especialidad_id", "eq", String(sid))
          .order("code", { ascending: true })
          .range(from, to),
      );
      if (data) {
        await setCacheItem(CACHE_ORDERS_KEY, data);
        return data;
      }
    } catch (err) {
      console.warn(
        "[APIdb] Falló consulta de red para Admin, usando caché.",
        err,
      );
    }
  }

  return (await getCacheItem(CACHE_ORDERS_KEY)) || [];
}

/**
 * PLANIFICADO: Consulta exclusiva para el componente Planificado.jsx
 * Reemplaza el uso de listOrders y listOrdersSupervisor en dicho componente.
 * @param {number|string|Object|null} [optionsOrSpecId] - specialityId o { specialityId }
 * @returns {Promise<Array>} Lista de órdenes cargadas desde Supabase o caché offline
 */
export async function listOrdersPlanificado(optionsOrSpecId = null) {
  let sid = null;
  if (typeof optionsOrSpecId === "object" && optionsOrSpecId !== null) {
    if (
      optionsOrSpecId.specialityId !== undefined &&
      optionsOrSpecId.specialityId !== null &&
      optionsOrSpecId.specialityId !== ""
    ) {
      sid = toInt(optionsOrSpecId.specialityId);
    }
  } else if (
    optionsOrSpecId !== undefined &&
    optionsOrSpecId !== null &&
    optionsOrSpecId !== ""
  ) {
    sid = toInt(optionsOrSpecId);
  }

  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      const data = await fetchAllInChunks((from, to) => {
        let query = supabase
          .from("orders")
          .select("code,info,tasks")
          .not("info->>asignado_a_code", "is", null)
          .order("code", { ascending: true })
          .range(from, to);

        if (Number.isFinite(sid)) {
          query = query.filter("info->>Especialidad_id", "eq", String(sid));
        }

        return query;
      });

      if (data) {
        try {
          const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
          const localMap = new Map(localOrders.map((o) => [toInt(o.code), o]));
          data.forEach((o) => localMap.set(toInt(o.code), o));
          await setCacheItem(CACHE_ORDERS_KEY, Array.from(localMap.values()));
        } catch (err) {
          console.warn(
            "[APIdb] Error actualizando caché local para Planificado:",
            err,
          );
        }
        return data;
      }
    } catch (err) {
      console.warn(
        "[APIdb] Falló consulta de red para Planificado, usando caché.",
        err,
      );
    }
  }

  const cached = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  if (Number.isFinite(sid)) {
    return cached.filter((o) => {
      const spec =
        o?.info?.["Especialidad_id"] ??
        o?.info?.especialidad_id ??
        o?.speciality;
      return Number(spec) === sid;
    });
  }
  return cached;
}

/**
 * ADMIN: Consulta genérica con vaciado previo de cola offline
 */
export async function listOrdersReview() {
  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      const data = await fetchAllInChunks((from, to) =>
        supabase
          .from("orders")
          .select("code,info,tasks")
          .in("info->>status", ["2", "3", "4"])
          .order("code", { ascending: true })
          .range(from, to)
      );

      if (data) {
        await setCacheItem(CACHE_ORDERS_KEY, data);
        return data;
      }
    } catch (err) {
      console.warn(
        "[APIdb] Falló consulta de red para Admin, usando caché.",
        err,
      );
    }
  }

  return (await getCacheItem(CACHE_ORDERS_KEY)) || [];
}

export async function getOrderByCode(orderCode) {
  const code = toInt(orderCode);
  if (!navigator.onLine) {
    const local = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    return local.find((o) => toInt(o.code) === code) || null;
  }

  try {
    const { data, error } = await supabase
      .from("orders")
      .select("*")
      .eq("code", code)
      .maybeSingle();
    if (error) throw error;
    return data;
  } catch {
    const local = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    return local.find((o) => toInt(o.code) === code) || null;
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

  const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  const localMap = new Map(localOrders.map((o) => [toInt(o.code), o]));
  recordsToUpsert.forEach((r) => localMap.set(r.code, r));
  await setCacheItem(
    CACHE_ORDERS_KEY,
    Array.from(localMap.values()),
  );

  if (!navigator.onLine) {
    enqueueMutation("bulk-upsert", recordsToUpsert);
    notifyOrdersChanged("bulk-upsert");
    return recordsToUpsert.length;
  }

  try {
    await bulkUpsertInChunks("orders", recordsToUpsert, { onConflict: "code" });
  } catch {
    enqueueMutation("bulk-upsert", recordsToUpsert);
  }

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

export async function fetchOrdersBySpeciality(specialityId) {
  const sid = toInt(specialityId);
  if (!Number.isFinite(sid)) return [];

  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      const data = await fetchAllInChunks((from, to) =>
        supabase
          .from("orders")
          .select("*")
          .filter("info->>Especialidad_id", "eq", String(sid))
          .filter("info->>status", "eq", 0)
          .order("code", { ascending: true })
          .range(from, to),
      );


      if (data) {
        const sortedData = sortByProximoVenc(data);
        const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
        const localMap = new Map(localOrders.map((o) => [toInt(o.code), o]));
        sortedData.forEach((o) => localMap.set(toInt(o.code), o));
        try {
          await setCacheItem(CACHE_ORDERS_KEY, Array.from(localMap.values()));
        } catch (err) {
          console.warn(
            "[APIdb] Falló persistencia de órdenes en caché local.",
            err,
          );
        }

        return sortedData;
      }
    } catch (err) {
      console.warn(
        "[APIdb] Falló red para Supervisor, usando caché filtrada.",
        err,
      );
    }
  }

  const all = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  return sortByProximoVenc(all);
}

export async function fetchOrdersBySpecialityReview(specialityId) {
  const sid = toInt(specialityId);
  if (!Number.isFinite(sid)) return [];

  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      const data = await fetchAllInChunks((from, to) =>
        supabase
          .from("orders")
          .select("code, info, tasks")
          .filter("info->>Especialidad_id", "eq", String(sid))
          .in("info->>status", ["2", "3", "4"])
          .order("code", { ascending: true })
          .range(from, to),
      );


      if (data) {
        const sortedData = sortByProximoVenc(data);
        const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
        const localMap = new Map(localOrders.map((o) => [toInt(o.code), o]));
        sortedData.forEach((o) => localMap.set(toInt(o.code), o));
        try {
          await setCacheItem(CACHE_ORDERS_KEY, Array.from(localMap.values()));
        } catch (err) {
          console.warn(
            "[APIdb] Falló persistencia de órdenes en caché local.",
            err,
          );
        }

        return sortedData;
      }
    } catch (err) {
      console.warn(
        "[APIdb] Falló red para Supervisor, usando caché filtrada.",
        err,
      );
    }
  }

  const all = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  return sortByProximoVenc(all);
}

export async function fetchOrdersBySpecialityReAssign(specialityId) {
  const sid = toInt(specialityId);
  if (!Number.isFinite(sid)) return [];

  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      const data = await fetchAllInChunks((from, to) =>
        supabase
          .from("orders")
          .select("*")
          .filter("info->>Especialidad_id", "eq", String(sid))
          .in("info->>status", ["0", "1"])
          .not("info->>asignado_a_code", "is", null)
          .order("code", { ascending: true })
          .range(from, to)
      );


      if (data) {
        const sortedData = sortByProximoVenc(data);
        const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
        const localMap = new Map(localOrders.map((o) => [toInt(o.code), o]));
        sortedData.forEach((o) => localMap.set(toInt(o.code), o));
        try {
          await setCacheItem(CACHE_ORDERS_KEY, Array.from(localMap.values()));
        } catch (err) {
          console.warn(
            "[APIdb] Falló persistencia de órdenes en caché local.",
            err,
          );
        }

        return sortedData;
      }
    } catch (err) {
      console.warn(
        "[APIdb] Falló red para Supervisor, usando caché filtrada.",
        err,
      );
    }
  }

  const all = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  return sortByProximoVenc(all);
}

export async function fetchOrdersBySpecialityAssign(specialityId) {
  const sid = toInt(specialityId);
  if (!Number.isFinite(sid)) return [];

  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      const data = await fetchAllInChunks((from, to) =>
        supabase
          .from("orders")
          .select("*")
          .filter("info->>Especialidad_id", "eq", String(sid))
          .filter("info->>status", "eq", "0")
          .is("info->>asignado_a_code", null)
          .order("code", { ascending: true })
          .range(from, to)
      );

      if (data) {
        const sortedData = sortByProximoVenc(data);
        const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
        const localMap = new Map(localOrders.map((o) => [toInt(o.code), o]));
        sortedData.forEach((o) => localMap.set(toInt(o.code), o));
        try {
          await setCacheItem(CACHE_ORDERS_KEY, Array.from(localMap.values()));
        } catch (err) {
          console.warn(
            "[APIdb] Falló persistencia de órdenes en caché local.",
            err,
          );
        }

        return sortedData;
      }
    } catch (err) {
      console.warn(
        "[APIdb] Falló red para Supervisor, usando caché filtrada.",
        err,
      );
    }
  }

  const all = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  return sortByProximoVenc(all);
}

export async function fetchMantOrdersBySpecialityAssign(specialityId) {
  const sid = toInt(specialityId);
  if (!Number.isFinite(sid)) return [];

  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      const data = await fetchAllInChunks((from, to) =>
        supabase
          .from("orders")
          .select("*")
          .filter("info->>Especialidad_id", "eq", String(sid))
          .in("info->>status", ["0", "1"])
          .not("info->>asignado_a_code", "is", null)
          .order("code", { ascending: true })
          .range(from, to)
      );

      if (data) {
        const sortedData = sortByProximoVenc(data);
        const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
        const localMap = new Map(localOrders.map((o) => [toInt(o.code), o]));
        sortedData.forEach((o) => localMap.set(toInt(o.code), o));
        try {
          await setCacheItem(CACHE_ORDERS_KEY, Array.from(localMap.values()));
        } catch (err) {
          console.warn(
            "[APIdb] Falló persistencia de órdenes en caché local.",
            err,
          );
        }

        return sortedData;
      }
    } catch (err) {
      console.warn(
        "[APIdb] Falló red para Supervisor, usando caché filtrada.",
        err,
      );
    }
  }

  const all = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  return sortByProximoVenc(all);
}

/**
 * MANTENEDOR: Consulta con sincronización previa (Flush-Before-Fetch),
 * Merge Guard, Persistencia LocalStorage y Auto-Expiración (+10 días)
 */
export async function fetchOrdersByAssignedUser(userCode) {
  const uid = toInt(userCode);
  if (!uid || !Number.isFinite(uid)) {
    console.warn(
      "[APIdb] fetchOrdersByAssignedUser invocado con un código de usuario inválido:",
      userCode,
    );
    const localAll = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    return localAll.filter((o) => {
      const assignedCode = toInt(
        o?.info?.asignado_a_code ?? o?.info?.["Asignado a Code"],
      );
      return assignedCode === uid;
    });
  }

  let orders = [];

  if (navigator.onLine) {
    // REGLA 1: Forzar sincronización de la cola ANTES de consultar a Supabase
    await flushOfflineQueue();

    try {
      const data = await fetchAllInChunks((from, to) =>
        supabase
          .from("orders")
          .select("*")
          .contains("info", { asignado_a_code: uid }) // Aplica @> de forma nativa y segura
          .or('info->>status.eq.0,info->>status.eq.1') // O si status en JSON es string: .or('info->>status.eq."0",info->>status.eq."1"')
          .order("code", { ascending: true })
          .range(from, to)
      );

      if (data) {
        // REGLA 2: Merge Guard (Protección contra sobrescritura por carrera)
        const pendingQueue = getOfflineQueue();
        const pendingCodes = new Set(
          pendingQueue
            .filter((m) => m.type === "update-order")
            .map((m) => m.payload.code),
        );

        const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
        const localMap = new Map(localOrders.map((o) => [toInt(o.code), o]));

        orders = data.map((serverOrder) => {
          const code = toInt(serverOrder.code);
          if (pendingCodes.has(code) && localMap.has(code)) {
            console.log(
              `[APIdb] Protegiendo cambios locales no sincronizados para orden ${code}`,
            );
            return localMap.get(code);
          }
          return serverOrder;
        });

        // FIX 1: Persistir las órdenes actualizadas en IndexedDB
        orders.forEach((o) => localMap.set(toInt(o.code), o));
        await setCacheItem(
          CACHE_ORDERS_KEY,
          Array.from(localMap.values()),
        );
      }
    } catch (err) {
      console.warn(
        "[APIdb] Falló red para Mantenedor, operando con caché offline.",
        err,
      );
      const localAll = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
      orders = localAll.filter((o) => {
        const assignedCode = toInt(
          o?.info?.asignado_a_code ?? o?.info?.["Asignado a Code"],
        );
        return assignedCode === uid;
      });
    }
  } else {
    // FIX 2: Leer la caché local y filtrar correctamente por el código del mantenedor
    const localAll = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    orders = localAll.filter((o) => {
      const assignedCode = toInt(
        o?.info?.asignado_a_code ?? o?.info?.["Asignado a Code"],
      );
      return assignedCode === uid;
    });
  }

  // REGLA 3: Auto-Expiración (+10 Días)
  const { updatedOrders, expiredCodes, hasChanges } = processAutoExpiration(orders);

  if (hasChanges) {
    const localAll = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    const localMap = new Map(localAll.map((o) => [toInt(o.code), o]));
    updatedOrders.forEach((o) => localMap.set(toInt(o.code), o));
    await setCacheItem(CACHE_ORDERS_KEY, Array.from(localMap.values()));

    if (navigator.onLine && expiredCodes.length > 0) {
      markOrdersExpired(expiredCodes);
    }
  }
  return updatedOrders;
}

export async function cancelOrder(orderCode, reason, detail, userCode) {
  const code = toInt(orderCode);
  const order = await getOrderByCode(code);
  if (!order) throw new Error("Orden no encontrada.");

  const updatedInfo = {
    ...(order.info || {}),
    status: 3,
    obs_anulada: [String(reason).trim(), String(detail).trim()],
    code_orden_anulada: String(userCode)
  };

  const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  const updatedLocal = localOrders.map((o) =>
    toInt(o.code) === code
      ? { ...o, info: updatedInfo, updated_at: nowISO() }
      : o,
  );
  await setCacheItem(CACHE_ORDERS_KEY, updatedLocal);

  if (!navigator.onLine) {
    enqueueMutation("update-order", {
      code,
      updates: { info: updatedInfo, updated_at: nowISO() },
    });
    notifyOrdersChanged("order-cancelled");
    return { code, info: updatedInfo, tasks: order.tasks };
  }

  try {
    const { data, error } = await supabase
      .from("orders")
      .update({ info: updatedInfo, updated_at: nowISO() })
      .eq("code", code)
      .select()
      .single();
    if (error) throw error;
    notifyOrdersChanged("order-cancelled");
    return data;
  } catch {
    enqueueMutation("update-order", {
      code,
      updates: { info: updatedInfo, updated_at: nowISO() },
    });
    notifyOrdersChanged("order-cancelled");
    return { code, info: updatedInfo, tasks: order.tasks };
  }
}

export async function startOrderTask(orderCode, taskIndex) {
  const code = toInt(orderCode);
  const idx = parseInt(taskIndex, 10);
  const order = await getOrderByCode(code);
  if (!order) throw new Error("Orden no encontrada.");

  const taskList = Array.isArray(order?.tasks?.data) ? order.tasks.data : [];
  const prevTask = taskList[idx];
  if (!prevTask) throw new Error("Tarea no encontrada.");

  const timestamp = nowISO();
  const nextTask = {
    ...prevTask,
    init_task: timestamp,
    accepted_at: prevTask?.accepted_at || timestamp,
    status: 1,
  };

  const updatedTasks = taskList.map((t, i) => (i === idx ? nextTask : t));
  const updatedInfo = {
    ...(order.info || {}),
    status: calculateOrderStatus(updatedTasks),
    fecha_inicio: order.info?.fecha_inicio || timestamp,
  };

  const nextOrderRecord = {
    ...order,
    info: updatedInfo,
    tasks: { data: updatedTasks },
    updated_at: timestamp,
  };
  const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  await setCacheItem(
    CACHE_ORDERS_KEY,
    localOrders.map((o) => (toInt(o.code) === code ? nextOrderRecord : o)),
  );

  if (!navigator.onLine) {
    enqueueMutation("update-order", {
      code,
      updates: {
        info: updatedInfo,
        tasks: { data: updatedTasks },
        updated_at: timestamp,
      },
    });
    notifyOrdersChanged("task-started");
    return { order: nextOrderRecord, task: nextTask, index: idx };
  }

  try {
    const { data, error } = await supabase
      .from("orders")
      .update({
        info: updatedInfo,
        tasks: { data: updatedTasks },
        updated_at: timestamp,
      })
      .eq("code", code)
      .select()
      .single();
    if (error) throw error;
    notifyOrdersChanged("task-started");
    return { order: data, task: nextTask, index: idx };
  } catch {
    enqueueMutation("update-order", {
      code,
      updates: {
        info: updatedInfo,
        tasks: { data: updatedTasks },
        updated_at: timestamp,
      },
    });
    notifyOrdersChanged("task-started");
    return { order: nextOrderRecord, task: nextTask, index: idx };
  }
}

export async function completeOrderTask(orderCode, taskIndex, updates = {}) {
  const code = toInt(orderCode);
  const idx = parseInt(taskIndex, 10);
  const order = await getOrderByCode(code);
  if (!order) throw new Error("Orden no encontrada.");

  const taskList = Array.isArray(order?.tasks?.data) ? order.tasks.data : [];
  const prevTask = taskList[idx];
  if (!prevTask) throw new Error("Tarea no encontrada.");

  const timestamp = nowISO();
  const nextTask = {
    ...prevTask,
    status: 2,
    end_task: timestamp,
    completed_by: updates.completed_by || order?.info?.asignado_a_code || null,
    completed_at: timestamp,
    accepted_protocol: updates.accepted ?? true,
    accepted_at: prevTask?.accepted_at || timestamp,
  };

  if (typeof updates.obs === "string") nextTask.obs_assigned_to = updates.obs;
  if (updates.medicion !== undefined)
    nextTask.medicion_result = updates.medicion;
  if (updates.rangoDesde !== undefined)
    nextTask.medicion_range_from = updates.rangoDesde;
  if (updates.rangoHasta !== undefined)
    nextTask.medicion_range_to = updates.rangoHasta;

  const updatedTasks = taskList.map((t, i) => (i === idx ? nextTask : t));
  const nextStatus = calculateOrderStatus(updatedTasks);
  // almacenar la diferencia de end_task - init_task en hs_reales
  const realHours = (new Date(timestamp) - new Date(prevTask.init_task)) / 1000 / 60 / 60;
  const updatedInfo = {
    ...(order.info || {}),
    status: nextStatus,
    fecha_fin: timestamp,
    hs_reales: (order.info?.hs_reales || 0) + realHours,
  };

  // Inyectar checklist diario si la orden se realizó hoy y el mantenedor tiene checklist diario de hoy
  const mantenedorCode = toInt(order?.info?.asignado_a_code || updates.completed_by);
  const todayDate = formatChileISODate();
  const dailyChecklist = mantenedorCode
    ? await getDailyChecklistLocal(mantenedorCode, todayDate)
    : null;

  if (dailyChecklist && nextStatus === 2) {
    updatedInfo.checkListDict = {
      ...dailyChecklist,
      meta: {
        ...(dailyChecklist.meta || {}),
        order_id: code,
        fecha: dailyChecklist.meta?.fecha || todayDate,
        detalle_mant:
          order.info?.Descripcion ||
          order.info?.detalle_mant ||
          dailyChecklist.meta?.detalle_mant ||
          "",
      },
    };
  }

  const nextOrderRecord = {
    ...order,
    info: updatedInfo,
    tasks: { data: updatedTasks },
    updated_at: timestamp,
  };
  const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  await setCacheItem(
    CACHE_ORDERS_KEY,
    localOrders.map((o) => (toInt(o.code) === code ? nextOrderRecord : o)),
  );

  if (!navigator.onLine) {
    enqueueMutation("update-order", {
      code,
      updates: {
        info: updatedInfo,
        tasks: { data: updatedTasks },
        updated_at: timestamp,
      },
    });
    notifyOrdersChanged("task-completed");
    return { order: nextOrderRecord, task: nextTask, index: idx };
  }

  try {
    const { data, error } = await supabase
      .from("orders")
      .update({
        info: updatedInfo,
        tasks: { data: updatedTasks },
        updated_at: timestamp,
      })
      .eq("code", code)
      .select()
      .single();
    if (error) throw error;
    notifyOrdersChanged("task-completed");
    return { order: data, task: nextTask, index: idx };
  } catch {
    enqueueMutation("update-order", {
      code,
      updates: {
        info: updatedInfo,
        tasks: { data: updatedTasks },
        updated_at: timestamp,
      },
    });
    notifyOrdersChanged("task-completed");
    return { order: nextOrderRecord, task: nextTask, index: idx };
  }
}

export async function saveOrderChecklist(orderCode, checklistData, options = {}) {
  const {
    existingOrder = null,
    skipCache = false,
    skipNotify = false,
  } = options;

  const code = toInt(orderCode);
  const order =
    existingOrder && toInt(existingOrder.code) === code
      ? existingOrder
      : await getOrderByCode(code);

  if (!order) throw new Error("Orden no encontrada.");

  const updatedInfo = { ...(order.info || {}), checkListDict: checklistData };

  if (!skipCache) {
    const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    await setCacheItem(
      CACHE_ORDERS_KEY,
      localOrders.map((o) =>
        toInt(o.code) === code
          ? { ...o, info: updatedInfo, updated_at: nowISO() }
          : o,
      ),
    );
  }

  if (!navigator.onLine) {
    enqueueMutation("update-order", {
      code,
      updates: { info: updatedInfo, updated_at: nowISO() },
    });
    if (!skipNotify) {
      notifyOrdersChanged("order-checklist-updated");
    }
    return { code, info: updatedInfo, tasks: order.tasks };
  }

  try {
    const { data, error } = await supabase
      .from("orders")
      .update({ info: updatedInfo, updated_at: nowISO() })
      .eq("code", code)
      .select()
      .single();
    if (error) throw error;
    if (!skipNotify) {
      notifyOrdersChanged("order-checklist-updated");
    }
    return data;
  } catch {
    enqueueMutation("update-order", {
      code,
      updates: { info: updatedInfo, updated_at: nowISO() },
    });
    if (!skipNotify) {
      notifyOrdersChanged("order-checklist-updated");
    }
    return { code, info: updatedInfo, tasks: order.tasks };
  }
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
  const {
    existingOrder = null,
    skipCache = false,
    skipNotify = false,
  } = options;

  const code = toInt(orderCode);
  const order =
    existingOrder && toInt(existingOrder.code) === code
      ? existingOrder
      : await getOrderByCode(code);

  if (!order) throw new Error("Orden no encontrada.");

  const currentInfo = order.info || {};
  const fechaReview = reviewData?.fecha || formatChileISODate();
  const revPayload = {
    nombre: reviewData?.nombre || "",
    firma: reviewData?.firma || "",
    fecha: fechaReview,
    observaciones: reviewData?.observaciones || "",
    tipo:
      reviewData?.tipo ||
      (Number(currentInfo.status) === 3 ? "anulada" : "vencida"),
  };

  const updatedInfo = {
    ...currentInfo,
    revision_admin: revPayload,
    checkListDict: {
      ...(currentInfo.checkListDict || {}),
      admin: {
        nombre: revPayload.nombre,
        firma: revPayload.firma,
        fecha: revPayload.fecha,
        observaciones: revPayload.observaciones,
      },
    },
  };

  if (!skipCache) {
    const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    await setCacheItem(
      CACHE_ORDERS_KEY,
      localOrders.map((o) =>
        toInt(o.code) === code
          ? { ...o, info: updatedInfo, updated_at: nowISO() }
          : o,
      ),
    );
  }

  if (!navigator.onLine) {
    enqueueMutation("update-order", {
      code,
      updates: { info: updatedInfo, updated_at: nowISO() },
    });
    if (!skipNotify) {
      notifyOrdersChanged("order-review-updated");
    }
    return { code, info: updatedInfo, tasks: order.tasks };
  }

  try {
    const { data, error } = await supabase
      .from("orders")
      .update({ info: updatedInfo, updated_at: nowISO() })
      .eq("code", code)
      .select()
      .single();
    if (error) throw error;
    if (!skipNotify) {
      notifyOrdersChanged("order-review-updated");
    }
    return data;
  } catch {
    enqueueMutation("update-order", {
      code,
      updates: { info: updatedInfo, updated_at: nowISO() },
    });
    if (!skipNotify) {
      notifyOrdersChanged("order-review-updated");
    }
    return { code, info: updatedInfo, tasks: order.tasks };
  }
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
 * Obtiene el checklist diario de un mantenedor desde el caché local offline (IndexedDB).
 */
export async function getDailyChecklistLocal(mantenedorCode, fecha = formatChileISODate()) {
  const code = toInt(mantenedorCode);
  if (!code) return null;
  const id = `${code}_${fecha}`;
  try {
    const cache = (await getCacheItem(CACHE_DAILY_CHECKLISTS_KEY)) || {};
    if (cache[id]?.data) return cache[id].data;
  } catch {
    // ignore
  }

  // Fallback: si no está en la clave de checklists, buscar en alguna orden asignada del día
  try {
    const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    const orderWithChecklist = localOrders.find((o) => {
      if (toInt(o.info?.asignado_a_code) !== code) return false;
      const chk = o.info?.checkListDict;
      return (
        chk &&
        (chk.meta?.fecha === fecha ||
          (!chk.meta?.fecha && fecha === formatChileISODate()))
      );
    });
    if (orderWithChecklist?.info?.checkListDict) {
      return orderWithChecklist.info.checkListDict;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Obtiene el checklist diario del mantenedor para una fecha específica (por defecto hoy).
 * Consulta primero localmente y luego busca en las órdenes del mantenedor en Supabase.
 */
export async function getDailyChecklist(mantenedorCode, fecha = formatChileISODate()) {
  const code = toInt(mantenedorCode);
  if (!code) return null;
  const id = `${code}_${fecha}`;

  const localData = await getDailyChecklistLocal(code, fecha);
  if (localData) return localData;

  // Si no está en caché local, buscar en las órdenes del mantenedor en Supabase
  if (navigator.onLine) {
    try {
      const { data: remoteOrders } = await supabase
        .from("orders")
        .select("code, info")
        .filter("info->>asignado_a_code", "eq", String(code))
        .order("updated_at", { ascending: false })
        .limit(20);

      if (Array.isArray(remoteOrders)) {
        for (const ro of remoteOrders) {
          const chk = ro?.info?.checkListDict;
          if (
            chk &&
            (chk.meta?.fecha === fecha ||
              (!chk.meta?.fecha && fecha === formatChileISODate()))
          ) {
            const cache =
              (await getCacheItem(CACHE_DAILY_CHECKLISTS_KEY)) || {};
            cache[id] = {
              id,
              mantenedor_code: code,
              fecha,
              data: chk,
              updated_at: nowISO(),
            };
            await setCacheItem(
              CACHE_DAILY_CHECKLISTS_KEY,
              cache,
            );
            return chk;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return localData;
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

/**
 * Adjunta un checklist diario únicamente a las órdenes asignadas al mantenedor
 * que fueron realizadas el mismo día que el checklist.
 * Actualiza tanto el caché local como la base de datos (Supabase).
 */
export async function attachDailyChecklistToMaintainerOrders(
  mantenedorCode,
  checklistData,
  fecha = formatChileISODate(),
) {
  const code = toInt(mantenedorCode);
  if (!code || !checklistData) return;

  const targetDate = checklistData?.meta?.fecha || fecha || formatChileISODate();
  const timestamp = nowISO();
  const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  const targetOrders = [];

  const updatedOrders = localOrders.map((o) => {
    const isAssigned = toInt(o.info?.asignado_a_code) === code;
    if (!isAssigned) return o;

    // Solo inyectar a órdenes cuya fecha de realización coincida con la fecha del checklist
    const realizationDate = getOrderRealizationISODate(o);
    const isRealizedOnSameDay = realizationDate === targetDate;

    if (!isRealizedOnSameDay) return o;

    const attachedChecklist = {
      ...checklistData,
      meta: {
        ...(checklistData.meta || {}),
        order_id: o.code,
        fecha: targetDate,
        detalle_mant:
          o.info?.Descripcion ||
          o.info?.detalle_mant ||
          checklistData.meta?.detalle_mant ||
          "",
      },
    };

    const updatedInfo = {
      ...(o.info || {}),
      checkListDict: attachedChecklist,
    };

    const updatedOrder = { ...o, info: updatedInfo, updated_at: timestamp };
    targetOrders.push(updatedOrder);
    return updatedOrder;
  });

  await setCacheItem(CACHE_ORDERS_KEY, updatedOrders);

  // Persistir en Supabase o encolar para cada orden asignada
  for (const order of targetOrders) {
    const orderCode = toInt(order.code);
    if (!navigator.onLine) {
      enqueueMutation("update-order", {
        code: orderCode,
        updates: { info: order.info, updated_at: timestamp },
      });
    } else {
      try {
        await supabase
          .from("orders")
          .update({ info: order.info, updated_at: timestamp })
          .eq("code", orderCode);
      } catch {
        enqueueMutation("update-order", {
          code: orderCode,
          updates: { info: order.info, updated_at: timestamp },
        });
      }
    }
  }

  notifyOrdersChanged("daily-checklist-attached");
}

/**
 * Guarda el checklist diario del mantenedor.
 * Lo guarda en caché local (IndexedDB) y lo adjunta a todas las órdenes del mantenedor en la base de datos (orders.info.checkListDict).
 */
export async function saveDailyChecklist(mantenedorCode, checklistData) {
  const code = toInt(mantenedorCode);
  if (!code) throw new Error("Código de mantenedor no válido.");
  const fecha = checklistData?.meta?.fecha || formatChileISODate();
  const id = `${code}_${fecha}`;
  const timestamp = nowISO();

  const payload = {
    id,
    mantenedor_code: code,
    fecha,
    data: checklistData,
    updated_at: timestamp,
  };

  // 1. Guardar en caché local (IndexedDB)
  const cache = (await getCacheItem(CACHE_DAILY_CHECKLISTS_KEY)) || {};
  cache[id] = payload;
  await setCacheItem(CACHE_DAILY_CHECKLISTS_KEY, cache);

  // 2. Adjuntar a las órdenes asignadas del mantenedor en la tabla orders de Supabase y localmente
  await attachDailyChecklistToMaintainerOrders(code, checklistData, fecha);

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("daily-checklist:changed", {
        detail: { mantenedorCode: code, fecha, checklist: checklistData },
      }),
    );
  }

  return checklistData;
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
      if (scope === "all" || scope === "users")
        users = (await getCacheItem(CACHE_USERS_KEY)) || [];
      if (scope === "all" || scope === "orders")
        orders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
    }
  } else {
    if (scope === "all" || scope === "users")
      users = (await getCacheItem(CACHE_USERS_KEY)) || [];
    if (scope === "all" || scope === "orders")
      orders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  }

  return {
    type: "SIGEMBackup",
    version: 2,
    scope,
    exportedAt: nowISO(),
    data: {
      users: users.map((u) => ({ ...u, active: u.state ?? u.active })),
      orders,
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

  if (navigator.onLine) {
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

/**
 * ADMIN: Libera todas las órdenes asignadas que se encuentren en estado 0 o 1.
 * Desvincula al mantenedor asignado, limpia las fechas de asignación, agrega una entrada
 * de trazabilidad en el historial de asignaciones con acción 'liberada', y restablece el
 * estado a 0 (Pendiente / Sin asignar).
 *
 * @param {Object} [executorUser] - Usuario que ejecuta la acción (generalmente administrador)
 * @returns {Promise<{ count: number, orders: Array }>}
 */
export async function releaseAllAssignedOrders(executorUser = null) {
  const assignedOrders = await listAssignedOrdersState01();

  if (!assignedOrders.length) {
    return { count: 0, orders: [] };
  }

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Santiago",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(new Date());
  const day = parts.find((p) => p.type === "day")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const year = parts.find((p) => p.type === "year")?.value;
  const assignedDate = `${day}/${month}/${year}`;
  const nowStamp = nowISO();

  const updates = assignedOrders.map((order) => {
    let currentHistory = [];
    if (
      Array.isArray(order?.info?.historial_asignaciones) &&
      order.info.historial_asignaciones.length > 0
    ) {
      currentHistory = order.info.historial_asignaciones;
    } else if (
      Array.isArray(order?.info?.asignaciones) &&
      order.info.asignaciones.length > 0
    ) {
      currentHistory = order.info.asignaciones;
    }

    if (
      currentHistory.length === 0 &&
      (order?.info?.asignado_a_code ||
        order?.info?.Fecha_Asignada ||
        order?.info?.fecha_asignacion)
    ) {
      currentHistory = [
        {
          fecha_asignacion:
            order?.info?.Fecha_Asignada ||
            order?.info?.fecha_asignacion ||
            assignedDate,
          asignado_a_code: order?.info?.asignado_a_code
            ? Number(order.info.asignado_a_code)
            : null,
          asignado_a_name:
            order?.info?.asignado_a_name ||
            (order?.info?.asignado_a_code
              ? `Mantenedor #${order.info.asignado_a_code}`
              : null),
          asignado_por_code: order?.info?.asignado_por_code ?? null,
          asignado_por_name: order?.info?.asignado_por_name ?? null,
          timestamp: nowStamp,
        },
      ];
    }

    const releaseEntry = {
      fecha_asignacion: assignedDate,
      asignado_a_code: null,
      asignado_a_name: null,
      asignado_por_code: executorUser?.code ?? null,
      asignado_por_name: executorUser?.name ?? "Administrador",
      timestamp: nowStamp,
      accion: "liberada",
    };

    const updatedHistory = [...currentHistory, releaseEntry];

    // Restablecer estado de tareas a 0 para que calculateOrderStatus no fuerce status 1
    const resetTasks = Array.isArray(order?.tasks?.data)
      ? {
          ...(order.tasks || {}),
          data: order.tasks.data.map((t) => ({ ...t, status: 0 })),
        }
      : order.tasks || { data: [] };

    return {
      ...order,
      info: {
        ...(order.info || {}),
        asignado_a_code: null,
        asignado_a_name: null,
        asignado_por_code: null,
        asignado_por_name: null,
        Fecha_Asignada: null,
        fecha_asignacion: null,
        "Asignado a Code": null,
        "Asignado a Nombre": null,
        "Fecha Asignada": null,
        historial_asignaciones: updatedHistory,
        asignaciones: updatedHistory,
        status: 0, // Pendiente / Sin asignar
      },
      tasks: resetTasks,
    };
  });

  await bulkUpsertOrders(updates);

  return {
    count: updates.length,
    orders: updates,
  };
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

  // 1. Actualizar caché local IndexedDB eliminando las órdenes
  const localOrders = (await getCacheItem(CACHE_ORDERS_KEY)) || [];
  const remainingOrders = localOrders.filter(
    (o) => !codesSet.has(toInt(o.code)),
  );
  await setCacheItem(CACHE_ORDERS_KEY, remainingOrders);

  // 2. Si estamos online, eliminar en chunks desde Supabase; si no, encolar mutación offline
  if (navigator.onLine) {
    try {
      await bulkDeleteInChunks("orders", "code", codesToDelete);
    } catch (err) {
      console.warn("[APIdb] Error eliminando órdenes en Supabase, encolando mutación offline:", err);
      enqueueMutation("bulk-delete-orders", codesToDelete);
    }
  } else {
    enqueueMutation("bulk-delete-orders", codesToDelete);
  }

  // 3. Notificar a toda la aplicación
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