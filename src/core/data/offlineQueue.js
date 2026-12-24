/**
 * Cola de cambios hechos sin conexión.
 *
 * Aquí solo se guardan y se envían en orden. Cómo se envía cada tipo de cambio lo
 * registra el módulo dueño de esos datos con registerMutations().
 */
import { describeRejection, isTransientError } from "./errors";

const OFFLINE_QUEUE_KEY = "sigem_offline_mutations";
const REJECTED_KEY = "sigem_rejected_changes";

const handlers = new Map();
const sentListeners = new Set();

/** `{ "tipo-de-cambio": async (payload) => … }` */
export function registerMutations(byType) {
  Object.entries(byType).forEach(([type, send]) => handlers.set(type, send));
}

export const canSend = (type) => handlers.has(type);

/** Avisa cuando se terminó de enviar todo lo que estaba en la cola. */
export const onQueueSent = (listener) => sentListeners.add(listener);

// Variable de bloqueo (mutex) para evitar procesos de sincronización concurrentes
let activeFlushPromise = null;

export function getOfflineQueue() {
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
    console.warn("[SIGEM] Falló guardado de cola offline en LocalStorage:", err);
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
export function enqueueMutation(type, payload) {
  const queue = getOfflineQueue();
  queue.push({ type, payload, timestamp: Date.now() });
  saveOfflineQueue(queue);
  notifySyncChanged();
  console.warn(
    `[Offline Mode] Conexión perdida. Acción '${type}' encolada localmente.`,
  );
}

async function runMutation({ type, payload }) {
  const send = handlers.get(type);
  // Queda a la vista como rechazado: descartarlo en silencio perdería el cambio.
  if (!send) throw new Error(`esta versión no sabe enviar «${type}».`);
  return send(payload);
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
      sentListeners.forEach((listener) => listener());
    }
  })();

  try {
    await activeFlushPromise;
  } finally {
    activeFlushPromise = null;
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("online", flushOfflineQueue);
  window.addEventListener("load", () => {
    if (navigator.onLine) flushOfflineQueue();
  });
}
