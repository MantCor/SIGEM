/** Plazo de las órdenes: cuándo vencen. */
import { parseChileDateString, startOfChileDay, addChileDays } from "@/shared/timezone";
import { toInt } from "@/shared/toInt";

// Días después del vencimiento en que la orden todavía se puede hacer.
const GRACE_DAYS = 3;

const computeExpirationInfo = (orderInfo) => {
  if (!orderInfo) return null;
  const startRaw = orderInfo["F inicial"] ?? orderInfo["F_inicial"];
  const frequencyRaw = orderInfo["Frec. Dias"] ?? orderInfo["FrecDias"];
  const startDateRaw = parseChileDateString(startRaw);
  const frequencyDays = toInt(frequencyRaw);
  if (!startDateRaw || !Number.isFinite(frequencyDays)) return null;

  const startDate = startOfChileDay(startDateRaw);
  if (!startDate) return null;

  const dueDate = addChileDays(startDate, frequencyDays);
  if (!dueDate) return null;

  // Si se planificó a propósito para más adelante, el plazo corre desde ese día:
  // de lo contrario vencería antes de la fecha elegida.
  const plannedDate = parseChileDateString(orderInfo.fecha_planificada);
  const baseDate = plannedDate > dueDate ? plannedDate : dueDate;
  const expirationDate = addChileDays(baseDate, GRACE_DAYS);

  return expirationDate
    ? { startDate, frequencyDays, dueDate, expirationDate }
    : null;
};

export function getOrderExpirationDetails(order) {
  return computeExpirationInfo(order?.info || null);
}

export function isOrderExpired(order, referenceDate = new Date()) {
  const currentStatus = toInt(order?.info?.status);
  // Las órdenes completadas (2) o anuladas (3) nunca expiran
  if (currentStatus === 2 || currentStatus === 3) return false;

  const info = computeExpirationInfo(order?.info || null);
  if (!info) return false;

  const reference = startOfChileDay(referenceDate);
  return reference ? reference > info.expirationDate : false;
}

export const isAssigned = (order) => {
  const code = order?.info?.asignado_a_code ?? order?.info?.["Asignado a Code"];
  return Number(code) > 0;
};
