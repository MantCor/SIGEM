/** Solicitudes al administrador: pedirlas, retirarlas, responderlas y listarlas. */
import { toInt } from "@/shared/toInt";
import { assertOpen, changeOrder, changeOrders, fetchOrders } from "@/modules/ordenes";
import { requireAdmin } from "./requireAdmin";
import { listMachineRequests } from "./machinePlan";

/** Solicitud sobre una orden que espera al administrador, o null. */
export const getOrderRequest = (order) => {
  const request = order?.info?.solicitud;
  return request?.estado === "pendiente" && [0, 1, 4].includes(toInt(order.info.status) ?? 0)
    ? request
    : null;
};

// Con `requestAt` se responde una solicitud: tiene que seguir esperando.
export const assertRequest = (order, requestAt) => {
  if (requestAt && getOrderRequest(order)?.at !== requestAt) {
    throw new Error(`La solicitud de la orden ${order.code} ya se respondió o se retiró.`);
  }
};

// Quita de la orden una solicitud ya respondida. Al cambiarla de día, también la
// que pedía eso mismo.
export const settleRequest = (info, moved = false) => {
  const request = info.solicitud;
  if (!request) return {};
  return request.estado !== "pendiente" || (moved && request.tipo === "mover") ? { solicitud: null } : {};
};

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

async function listOrderRequests() {
  const rows = await fetchOrders((table) =>
    table.select("code,info,tasks,updated_at").eq("info->solicitud->>estado", "pendiente"),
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
