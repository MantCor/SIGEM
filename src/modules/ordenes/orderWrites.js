/**
 * Cambios de órdenes. Todos pasan por changeOrder: envía solo lo que cambió, no
 * pisa lo de otra persona y, sin conexión, lo deja en la cola.
 */
import { nowISO } from "@/shared/timezone";
import { toInt } from "@/shared/toInt";
import { runPool } from "@/shared/runPool";
import {
  throwIfError,
  supabase,
  flushOfflineQueue,
  isTransientError,
  toRejection,
  bulkUpsertInChunks,
  enqueueMutation,
  onQueueSent,
  registerMutations,
} from "@/core/data";
import { applyOrderPatch, createOrderPatch, isEmptyPatch } from "./orderPatch";
import {
  getPendingPatches,
  mergeOrdersIntoCache,
  readCachedOrders,
  isVisible,
  withPendingChanges,
} from "./orderCache";
import { notifyOrdersChanged } from "./ordersChanged";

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
export async function deleteOrdersIfUnassigned(codes, chunkSize = 200) {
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

/**
 * Cambia una orden. `change` recibe la orden actual y devuelve los bloques
 * info/tasks como deben quedar; solo se envía lo que cambió.
 * `existingOrder` ahorra una lectura, pero tiene que ser la orden completa: al
 * guardar se escribe todo el bloque info. Un resumen (`resumen: true`) no sirve.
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
    existingOrder && !existingOrder.resumen && toInt(existingOrder.code) === code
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
  if (!skipNotify) notifyOrdersChanged(reason, [saved]);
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
    notifyOrdersChanged(reason, successful);
  }
  return { successful, failed };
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

// Cómo se envía cada cambio que quedó en la cola sin conexión.
registerMutations({
  "patch-order": ({ code, patch }) => writeOrderPatch(code, patch),
  "update-order": applyLegacyOrderUpdate,
  "bulk-upsert": (orders) => bulkUpsertInChunks("orders", orders, { onConflict: "code" }),
  "bulk-delete-orders": (codes) => deleteOrdersIfUnassigned(codes),
});
onQueueSent(() => notifyOrdersChanged("offline-synced"));
