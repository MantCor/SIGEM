import { padNumber, parseChileDateString, formatChileISODate } from "@/shared/timezone";

const sanitizeLegacyOffsetString = (value) => {
  if (typeof value !== "string") return value;
  if (!/[+-]\d{2}:[0-9]+\./.test(value)) return value;
  return value.replace(
    /([+-]\d{2}):([0-9]+)(\.[0-9]+)/g,
    (_, hourPart, minutePart, fractional) => {
      const minutesFloat = Number(`${minutePart}${fractional}`);
      const normalizedMinutes = Number.isFinite(minutesFloat)
        ? Math.max(0, Math.min(59, Math.trunc(minutesFloat)))
        : Math.max(0, Math.min(59, Number.parseInt(minutePart, 10) || 0));
      return `${hourPart}:${padNumber(normalizedMinutes, 2)}`;
    },
  );
};

const parseFlexibleDate = (value) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === "number" && Number.isFinite(value)) {
    const dateFromNumber = new Date(value);
    if (!Number.isNaN(dateFromNumber.getTime())) return dateFromNumber;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) {
      const sanitized = sanitizeLegacyOffsetString(trimmed);
      const attempts = [trimmed];
      if (sanitized !== trimmed) attempts.push(sanitized);
      for (const candidate of attempts) {
        const parsed = new Date(candidate);
        if (!Number.isNaN(parsed.getTime())) return parsed;
      }
    }
  }
  const maybeDate = parseChileDateString(
    typeof value === "string" ? sanitizeLegacyOffsetString(value) : value,
  );
  if (maybeDate && !Number.isNaN(maybeDate.getTime())) return maybeDate;
  return null;
};

/**
 * Extrae la fecha de realización (YYYY-MM-DD en Chile) de una orden.
 * Evalúa fecha_fin, F Real Ejecucion, fechas de fin de subtareas, fecha_inicio y updated_at.
 */
export function getOrderRealizationISODate(order) {
  if (!order) return null;
  const info = order.info || {};

  const rawFinish =
    info.fecha_fin ||
    info["F Real Ejecucion"] ||
    info["F_Real_Ejecucion"] ||
    info["F Real"];
  if (rawFinish) {
    const parsed = parseFlexibleDate(rawFinish);
    if (parsed) return formatChileISODate(parsed);
  }

  const tasks = Array.isArray(order.tasks?.data) ? order.tasks.data : [];
  for (const t of tasks) {
    const taskDate = t.completed_at || t.end_task || t.date_completed;
    if (taskDate) {
      const parsed = parseFlexibleDate(taskDate);
      if (parsed) return formatChileISODate(parsed);
    }
  }

  if (info.fecha_inicio) {
    const parsed = parseFlexibleDate(info.fecha_inicio);
    if (parsed) return formatChileISODate(parsed);
  }

  if (Number(info.status) === 2 && order.updated_at) {
    const parsed = parseFlexibleDate(order.updated_at);
    if (parsed) return formatChileISODate(parsed);
  }

  return null;
}
