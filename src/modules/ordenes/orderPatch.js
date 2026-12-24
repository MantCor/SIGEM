/**
 * Cambios parciales de una orden.
 *
 * Una orden se guarda como dos bloques JSON grandes (info y tasks). Si dos
 * personas la modifican a la vez, o alguien lo hace sin conexión, escribir el
 * bloque entero borra lo del otro. Aquí se calcula solo lo que cambió y se
 * aplica sobre la versión que tenga el servidor en ese momento.
 */

const HISTORY_KEYS = ["historial_asignaciones", "asignaciones"];

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// Compara sin depender del orden de las claves: Postgres (jsonb) lo cambia.
const stable = (value) => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
};

const isSame = (a, b) => stable(a) === stable(b);

const diffObject = (before = {}, after = {}) => {
  const set = {};
  const unset = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (isSame(before[key], after[key])) continue;
    if (after[key] === undefined) unset.push(key);
    else set[key] = after[key];
  }
  return { set, unset };
};

const applyDiff = (target, { set, unset }) => {
  const result = { ...target, ...set };
  unset.forEach((key) => delete result[key]);
  return result;
};

const taskList = (order) =>
  Array.isArray(order?.tasks?.data) ? order.tasks.data : [];

/** Estado de una orden según sus tareas: 0 pendiente, 1 en progreso, 2 completada. */
export const calculateOrderStatus = (tasks) => {
  // Una orden sin tareas no está terminada: nadie ha hecho nada todavía.
  if (!Array.isArray(tasks) || tasks.length === 0) return 0;
  if (tasks.every((t) => Number(t?.status) === 2)) return 2;
  return tasks.some((t) => [1, 2].includes(Number(t?.status))) ? 1 : 0;
};

export function createOrderPatch(before, after) {
  const info = diffObject(before?.info || {}, after?.info || {});
  const patch = { info, tasks: {} };

  if ("hs_reales" in info.set) {
    // Se guarda lo que se suma, no el total, para no perder horas de otra tarea.
    patch.hoursDelta =
      (Number(after.info.hs_reales) || 0) -
      (Number(before?.info?.hs_reales) || 0);
    delete info.set.hs_reales;
  }

  HISTORY_KEYS.forEach((key) => {
    if (!Array.isArray(info.set[key])) return;
    const known = new Set((before?.info?.[key] || []).map(stable));
    patch.history = {
      ...patch.history,
      [key]: info.set[key].filter((entry) => !known.has(stable(entry))),
    };
    delete info.set[key];
  });

  if (after?.tasks) {
    const previous = taskList(before);
    taskList(after).forEach((task, index) => {
      const diff = diffObject(previous[index] || {}, task);
      if (Object.keys(diff.set).length || diff.unset.length) {
        patch.tasks[index] = diff;
      }
    });
  }

  return patch;
}

const resolveStatus = (order, patch, tasks) => {
  const current = Number(order?.info?.status ?? 0);
  const { set } = patch.info;
  const wanted = set.status === undefined ? null : Number(set.status);
  const tasksChanged = Object.keys(patch.tasks).length > 0;

  // Anular o vencer no puede borrar un trabajo que ya se terminó.
  if (wanted === 3) return current === 2 ? 2 : 3;
  if (wanted === 4) return current === 2 || current === 3 ? current : 4;
  // Una anulada solo vuelve si alguien la reactiva a propósito.
  if (current === 3) return set.obs_anulada === null ? calculateOrderStatus(tasks) : 3;
  if (current === 2 && !tasksChanged) return 2;
  // Al quitar al responsable la orden vuelve a la lista de pendientes por
  // asignar, aunque ya tenga alguna tarea hecha.
  if ("asignado_a_code" in set && set.asignado_a_code === null) return 0;
  if (tasksChanged || "asignado_a_code" in set) {
    return calculateOrderStatus(tasks);
  }
  return wanted ?? current;
};

export function applyOrderPatch(order, patch) {
  const info = applyDiff(order?.info || {}, patch.info);

  // Si la respuesta se perdió, el mismo cambio puede llegar dos veces: las horas
  // se suman solo cuando la tarea todavía no lo tiene aplicado.
  const isApplied = ([index, diff]) => {
    const task = taskList(order)[index] || {};
    return isSame(applyDiff(task, diff), task);
  };
  const taskChanges = Object.entries(patch.tasks);
  const isRepeated = taskChanges.length > 0 && taskChanges.every(isApplied);

  if (patch.hoursDelta && !isRepeated) {
    const total = (Number(order?.info?.hs_reales) || 0) + patch.hoursDelta;
    info.hs_reales = Math.max(0, total);
  }

  Object.entries(patch.history || {}).forEach(([key, entries]) => {
    const current = Array.isArray(order?.info?.[key]) ? order.info[key] : [];
    const known = new Set(current.map(stable));
    info[key] = [
      ...current,
      ...entries.filter((entry) => !known.has(stable(entry))),
    ];
  });

  const result = { ...order, info };
  let tasks = taskList(order);
  if (Object.keys(patch.tasks).length) {
    tasks = tasks.map((task, index) =>
      patch.tasks[index] ? applyDiff(task, patch.tasks[index]) : task,
    );
    result.tasks = { ...(order?.tasks || {}), data: tasks };
  }

  info.status = resolveStatus(order, patch, tasks);
  return result;
}

export const isEmptyPatch = (patch) =>
  !Object.keys(patch.info.set).length &&
  !patch.info.unset.length &&
  !Object.keys(patch.tasks).length &&
  !patch.hoursDelta &&
  !Object.values(patch.history || {}).some((entries) => entries.length);
