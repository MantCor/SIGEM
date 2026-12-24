import { formatChileISODate } from "@/shared/timezone";
import { toInt } from "@/shared/toInt";
import { changeOrder, mergeOrdersIntoCache, notifyOrdersChanged } from "@/modules/ordenes";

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

  if (successful.length) {
    await mergeOrdersIntoCache(successful);
    notifyOrdersChanged("batch-review-updated", successful);
  }

  return { successful, failed };
}
