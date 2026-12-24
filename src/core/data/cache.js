/**
 * Datos guardados en el equipo para trabajar sin conexión. Cada módulo guarda lo
 * suyo con su propia clave.
 */

const DB_NAME = "SIGEM_DB";
const DB_VERSION = 1;
const STORE_NAME = "cache_store";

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
    console.warn(`[SIGEM] Error al leer clave '${key}', usando fallback LocalStorage:`, err);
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
    console.warn(`[SIGEM] Error al escribir clave '${key}', guardando en fallback:`, err);
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch (lsErr) {
        console.error(`[SIGEM] Fallback LocalStorage también falló para '${key}':`, lsErr);
      }
    }
  }
}

/** Pide al navegador que no borre los datos guardados si le falta espacio. */
export async function ensurePersistentStorage() {
  if (typeof navigator?.storage?.persist !== "function") {
    return { supported: false, persisted: false, reason: "storage-api-unsupported" };
  }
  try {
    if (await navigator.storage.persisted()) {
      return { supported: true, persisted: true, reason: "already-persisted" };
    }
    const granted = await navigator.storage.persist();
    return { supported: true, persisted: granted, reason: granted ? "granted" : "denied" };
  } catch (err) {
    return { supported: true, persisted: false, reason: err.message || "persist-error" };
  }
}
