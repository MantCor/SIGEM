import { toInt } from "@/shared/toInt";
import { formatChileISODate, parseChileDateString } from "@/shared/timezone";
import { canSeeMachine, isInTeam } from "@/core/people";
import { getMachineLabel } from "@/core/machines";
import {
  getMachineKey,
  assertOpen,
  changeOrders,
  changeOrder,
  calculateOrderStatus,
  getPlannedISO,
  isAssigned,
  listAssignedOrdersState01,
} from "@/modules/ordenes";
import { requireAdmin } from "./requireAdmin";
import { assertRequest, settleRequest } from "./requests";
import { listBlockedMachines } from "./machinePlan";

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
