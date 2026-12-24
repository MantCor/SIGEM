/** Lo que se sabe de una orden: estado, máquina, horas, responsable y días. */
import { parseMachineCode, MACHINES, getMachineLabel } from "@/core/machines";
import { getOrderUnidad, parseISODateString, getOrderAssignments } from "./orderFilters";

export const getStatus = (order) => Number(order?.info?.status ?? 0);
export const isAssignedOrder = (order) => Number(order?.info?.asignado_a_code) > 0;
const isFilled = (value) =>
  value !== null && value !== undefined && !["", "null"].includes(String(value).trim().toLowerCase());

/** Tiene algún dato de asignación, aunque esté incompleto o venga de una versión anterior. */
export const hasAssignment = ({ info } = {}) =>
  isFilled(info?.asignado_a_code ?? info?.["Asignado a Code"]) ||
  isFilled(info?.asignado_a_name ?? info?.["Asignado a Nombre"]) ||
  isFilled(info?.Fecha_Asignada || info?.fecha_asignacion || info?.["Fecha Asignada"]);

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
