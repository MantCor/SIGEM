import { toInt } from "@/shared/toInt";
import { addChileDays, startOfChileDay, formatChileISODate } from "@/shared/timezone";
import {
  changeOrder,
  mergeOrdersIntoCache,
  notifyOrdersChanged,
  queryOrders,
  hasStatus,
  isOrderExpired,
  isOrderChecklistEmpty,
  changeOrders,
} from "@/modules/ordenes";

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

  // Una sola escritura en la caché y un solo aviso para todo el lote
  if (successful.length) {
    await mergeOrdersIntoCache(successful);
    notifyOrdersChanged("batch-checklist-updated", successful);
  }

  return { successful, failed };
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
