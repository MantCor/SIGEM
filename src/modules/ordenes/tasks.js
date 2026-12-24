import { toInt } from "@/shared/toInt";
import { nowISO } from "@/shared/timezone";
import { changeOrder, getOrderByCode } from "./orderWrites";

export const assertOpen = (order) => {
  const status = toInt(order?.info?.status);
  if (status === 2) throw new Error(`La orden ${order.code} ya está completada.`);
  if (status === 3) throw new Error(`La orden ${order.code} está anulada.`);
};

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
