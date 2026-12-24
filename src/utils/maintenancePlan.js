/** Reglas de la planificación de pautas: máquina, día planificado y anulaciones. */
import {
  MACHINES,
  SERVICES,
  getOrderAssignments,
  getOrderUnidad,
  parseISODateString,
  parseMachineCode,
} from "@/utils/orderFilters";

export const NO_MAINTENANCE = "NO MANTENCION";

const ELECTRICAL = 1;
const MECHANICAL = 2;
const AUTONOMOUS = 3;

export const getStatus = (order) => Number(order?.info?.status ?? 0);
export const isAssignedOrder = (order) => Number(order?.info?.asignado_a_code) > 0;
export const isExtra = (order) => order?.info?.trabajo_extra === true;
export const getSpecialityId = (order) => Number(order?.info?.Especialidad_id) || null;
export const getTitle = (order) =>
  order?.info?.Descripcion || order?.info?.descripcion || "Sin descripción";

/** Ya hay trabajo registrado: no se anula ni se mueve en bloque. */
export const hasStarted = (order) =>
  getStatus(order) === 1 || (order?.tasks?.data || []).some((t) => Number(t?.status) > 0);

export const getFrequency = (order) => {
  const days = Number.parseInt(order?.info?.["Frec. Dias"] ?? order?.info?.FrecDias, 10);
  return Number.isFinite(days) ? days : null;
};

export const getEstimatedHours = (order) => {
  const direct = Number.parseFloat(
    order?.tasks?.h_estimadas ?? order?.info?.h_estimadas ?? order?.info?.["Hs Estim"],
  );
  if (direct > 0) return direct;
  return (order?.tasks?.data || []).reduce(
    (sum, task) => sum + (Number.parseFloat(task?.["Hs Estim"]) || 0),
    0,
  );
};

export const sumHours = (orders) =>
  Math.round(orders.reduce((sum, order) => sum + getEstimatedHours(order), 0) * 10) / 10;

/** Clave de la máquina. Una línea (FL) cuenta como la máquina que nombra. */
export const getMachineKey = (order) => {
  const { machineName, machineDesc } = parseMachineCode(getOrderUnidad(order));
  if (machineName !== "FL") return machineName || "OTRAS";
  const owner = Object.entries(MACHINES).find(
    ([key, label]) => machineDesc.includes(label) || machineDesc.split(/\W+/).includes(key),
  );
  return owner?.[0] ?? "FL";
};

export const getMachineLabel = (key) =>
  MACHINES[key] || SERVICES[key] || (key === "OTRAS" ? "Otras" : key);

/** Quien trabaja en Autónomo tiene una sola máquina y solo ve sus pautas. */
export const needsMachine = (speciality) => Number(speciality) === AUTONOMOUS;

/**
 * Máquina a la que se limita una persona: null si le falta y undefined si no
 * tiene límite (otra especialidad, o el servidor aún no guarda la máquina).
 */
export const getUserMachine = (user) =>
  ["supervisor", "mantenedor"].includes(user?.role) && needsMachine(user.speciality)
    ? user.machine === undefined
      ? undefined
      : user.machine || null
    : undefined;

/** Si alguien es del equipo de quien supervisa: misma especialidad y máquina. */
export const isInTeam = (person, supervisor) => {
  const machine = getUserMachine(supervisor);
  return (
    Number(person?.speciality) === Number(supervisor?.speciality) &&
    (machine === undefined || person.machine === machine)
  );
};

/** Las máquinas de siempre y las demás que aparezcan en las órdenes. */
export const listMachineKeys = (orders) => {
  const found = new Set(orders.map(getMachineKey));
  const extra = [...found]
    .filter((key) => !(key in MACHINES))
    .sort((a, b) => getMachineLabel(a).localeCompare(getMachineLabel(b), "es"));
  return [...Object.keys(MACHINES), ...extra];
};

/** Día para el que está planificada, o null si nadie la tiene. */
export const getPlannedISO = (order) =>
  isAssignedOrder(order)
    ? parseISODateString(
        order.info.Fecha_Asignada ||
          order.info.fecha_asignacion ||
          getOrderAssignments(order).at(-1)?.fecha_asignacion,
      )
    : null;

export const getStartISO = (order) =>
  parseISODateString(order?.info?.["F inicial"] ?? order?.info?.F_inicial);

/** Día al que pertenece la pauta: el planificado o, si no tiene, el de inicio. */
export const getPlanISO = (order) => getPlannedISO(order) ?? getStartISO(order);

/**
 * Qué pautas se proponen anular cuando no hay mantención: las de 7 y 14 días de
 * eléctricos y mecánicos, y todas las autónomas. Las demás se replanifican.
 */
export const shouldCancel = (order) => {
  if (isExtra(order)) return false;
  const speciality = getSpecialityId(order);
  if (speciality === AUTONOMOUS) return true;
  return (
    [ELECTRICAL, MECHANICAL].includes(speciality) && [7, 14].includes(getFrequency(order))
  );
};

/** Órdenes que afecta dejar sin mantención esas casillas (máquina en un día). */
export const findAffected = (orders, cells) => {
  const inScope = orders.filter(
    (order) =>
      [0, 1, 4].includes(getStatus(order)) &&
      cells.has(cellKey(getPlanISO(order), getMachineKey(order))),
  );
  return {
    open: inScope.filter((order) => !hasStarted(order)),
    started: inScope.filter(hasStarted).length,
  };
};

const ACTIONS = {
  anulada: "Anulada",
  reactivada: "Reactivada",
  liberada: "Quitada de la planificación",
  modificada: "Cambiada",
  creada: "Trabajo extra creado",
};

/** Movimientos guardados en las órdenes, del más nuevo al más viejo. */
export const listOrderChanges = (orders) =>
  orders
    .flatMap((order) =>
      getOrderAssignments(order).map((entry, index) => ({
        id: `${order.code}-${index}`,
        order,
        at: entry.timestamp || "",
        action: ACTIONS[entry.accion] ?? "Planificada",
        date: parseISODateString(entry.fecha_asignacion),
        person: entry.asignado_a_name,
        by: entry.asignado_por_name,
        reason: entry.motivo,
        extra: entry.extra === true,
        isRelease: entry.accion === "liberada",
        isLastCancel:
          entry.accion === "anulada" &&
          getStatus(order) === 3 &&
          index === getOrderAssignments(order).length - 1,
      })),
    )
    .sort((a, b) => b.at.localeCompare(a.at));

/** Identifica una máquina en un día dentro del plan. */
export const cellKey = (day, machine) => `${day}|${machine}`;
export const splitCellKey = (key) => {
  const [fecha, ...machine] = key.split("|");
  return { fecha, maquina: machine.join("|") };
};

/** Junta casillas por máquina, con sus días en orden. */
export const groupCells = (keys) => {
  const groups = new Map();
  for (const { fecha, maquina } of [...keys].sort().map(splitCellKey)) {
    groups.set(maquina, [...(groups.get(maquina) ?? []), fecha]);
  }
  return [...groups].map(([machine, days]) => ({ machine, days }));
};

/** Pautas planificadas por casilla. Es lo que cuentan la tabla y su calendario. */
export const countPlanned = (orders) => {
  const counts = new Map();
  for (const order of orders) {
    const day = getPlannedISO(order);
    if (!day || getStatus(order) === 3) continue;
    const key = cellKey(day, getMachineKey(order));
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
};

// Pedir que una máquina se anule o se desbloquee, o rechazarlo, no la cambia.
const REQUESTED = "solicitada";
const REJECTED = "rechazada";

/** Cómo está cada máquina cada día: vale su último cambio. */
export const getMachineStates = (changes) =>
  new Map(
    changes
      .filter((row) => ![REQUESTED, REJECTED].includes(row.estado))
      .map((row) => [cellKey(row.fecha, row.maquina), row.estado]),
  );

/** Solicitudes de cada casilla: valen mientras nadie la cambie después. */
export const getMachineRequests = (changes) => {
  const last = new Map(changes.map((row) => [cellKey(row.fecha, row.maquina), row]));
  return {
    pending: new Map([...last].filter(([, row]) => row.estado === REQUESTED)),
    rejected: new Map([...last].filter(([, row]) => row.estado === REJECTED)),
  };
};

/** Bloqueada: ese día la máquina se anuló por no mantención. */
export const isBlocked = (plan, day, machine) => plan.states.get(cellKey(day, machine)) === "sin";

/** Pautas anuladas por no mantención en esas casillas; se pueden reactivar. */
export const findCancelled = (orders, keys) =>
  orders.filter(
    (order) =>
      getStatus(order) === 3 &&
      [order.info?.obs_anulada].flat()[0] === NO_MAINTENANCE &&
      keys.has(cellKey(getPlanISO(order), getMachineKey(order))),
  );
