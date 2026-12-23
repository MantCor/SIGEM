/**
 * Módulo reutilizable de filtros y utilidades de órdenes de SIGEM
 * Centraliza la lógica de filtrado por Máquina, Servicio, Unidad, Búsqueda de texto y Semanas.
 * 
 * Regla de coincidencia estándar:
 * - Formato N Unidad: "01 KBA - MAQUINA IMPRESORA" o "03 FL - LINEA MARTIN NT"
 * - Coincidencia de Máquina:
 *     * Si máquina es 'FL', busca si la descripción contiene el código o nombre de la máquina.
 *     * Si no es 'FL', requiere coincidencia exacta con el machineName parsed (name === selectMachine).
 * - Coincidencia de Servicio:
 *     * Requiere coincidencia exacta con el serviceName parsed (name === selectServices).
 * - Coincidencia de Unidad:
 *     * Requiere coincidencia exacta de la cadena completa de N Unidad.
 */

import { formatChileISODate } from "./timezone";

export const MACHINES = {
  KBA: "KBA",
  COR: "CORRUGADORA",
  ISW: "ISOWA",
  ET: "ETERNA",
  LAM: "LAMINADORA",
  NT: "MARTIN",
  W1: "WARD",
};

export const SERVICES = {
  SC: "SERVICIOS",
  GRS: "GRUAS",
  DP: "PLANTA",
  EXP: "EXPEDICION",
  TM: "TALLER",
  EDI: "EDIFICIO",
};

export const regexMachine = /^(?<code>\w+)\s(?<name>[\w-]+)(\s-\s(?<desc>.+))?$/;

/**
 * Parsea el código de unidad (N Unidad) en sus partes componentes:
 * machineCode (ej: "01"), machineName (ej: "KBA" o "FL" o "SC"), machineDesc (ej: "LINEA MARTIN NT")
 */
export const parseMachineCode = (nUnidad) => {
  if (!nUnidad || typeof nUnidad !== "string") {
    return { machineCode: "", machineName: "", machineDesc: "" };
  }
  const match = nUnidad.match(regexMachine);
  if (match && match.groups) {
    return {
      machineCode: match.groups.code || "",
      machineName: match.groups.name || "",
      machineDesc: match.groups.desc || "",
    };
  }
  const upper = nUnidad.toUpperCase();
  for (const [code, val] of Object.entries(MACHINES)) {
    if (upper.includes(val) || upper.startsWith(code)) {
      return { machineCode: code, machineName: code, machineDesc: nUnidad };
    }
  }
  for (const [code, val] of Object.entries(SERVICES)) {
    if (upper.includes(val) || upper.startsWith(code)) {
      return { machineCode: code, machineName: code, machineDesc: nUnidad };
    }
  }
  const parts = nUnidad.split(/[\s-]+/);
  const first = parts[0] || "OTRO";
  return { machineCode: first, machineName: first, machineDesc: nUnidad };
};

/**
 * Extrae de forma segura la cadena de "N Unidad" de una orden u objeto, o retorna la cadena si ya es un string.
 */
export const getOrderUnidad = (orderOrUnidad) => {
  if (!orderOrUnidad) return "";
  if (typeof orderOrUnidad === "string") return orderOrUnidad;
  return (
    orderOrUnidad?.info?.["N Unidad"] ||
    orderOrUnidad?.info?.["Unidad"] ||
    orderOrUnidad?.unidad ||
    orderOrUnidad?.nUnidad ||
    ""
  );
};

/**
 * Evalúa si una orden o unidad coincide con la máquina seleccionada
 */
export const matchesMachine = (orderOrUnidad, selectMachine) => {
  if (!selectMachine) return true;
  const unidad = getOrderUnidad(orderOrUnidad);
  const { machineName: name, machineDesc: desc } = parseMachineCode(unidad);

  if (name === "FL") {
    const label = MACHINES[selectMachine];
    return (
      desc.includes(selectMachine) ||
      (Boolean(label) && desc.includes(label))
    );
  }
  return name === selectMachine;
};

/**
 * Evalúa si una orden o unidad coincide con el servicio seleccionado
 */
export const matchesService = (orderOrUnidad, selectServices) => {
  if (!selectServices) return true;
  const unidad = getOrderUnidad(orderOrUnidad);
  const { machineName: name } = parseMachineCode(unidad);
  return name === selectServices;
};

/**
 * Evalúa si una orden o unidad coincide con la unidad específica seleccionada
 */
export const matchesUnit = (orderOrUnidad, selectUnit) => {
  if (!selectUnit) return true;
  const unidad = getOrderUnidad(orderOrUnidad);
  return unidad === selectUnit;
};

/**
 * Evalúa si una orden coincide con un término de búsqueda textual
 */
export const matchesSearchTerm = (order, searchTerm) => {
  if (!searchTerm || !searchTerm.trim()) return true;
  const q = searchTerm.trim().toLowerCase();

  const code = String(order?.code ?? order?.id ?? "").toLowerCase();
  const id = String(order?.id ?? "").toLowerCase();
  const unidad = String(getOrderUnidad(order)).toLowerCase();
  const desc = String(
    order?.description ||
      order?.info?.Descripcion ||
      order?.info?.descripcion ||
      "",
  ).toLowerCase();
  const asig = getOrderAssignmentInfo(order);
  const mant = String(asig.name || order?.info?.asignado_a_name || "").toLowerCase();
  const kit = String(order?.info?.["Kit de Tareas"] || "").toLowerCase();

  return (
    code.includes(q) ||
    id.includes(q) ||
    unidad.includes(q) ||
    desc.includes(q) ||
    mant.includes(q) ||
    kit.includes(q)
  );
};

/**
 * Obtiene el listado de asignaciones de una orden.
 * Prioriza por defecto order.info.historial_asignaciones, y luego order.info.asignaciones si existe.
 */
export const getOrderAssignments = (order) => {
  if (
    Array.isArray(order?.info?.historial_asignaciones) &&
    order.info.historial_asignaciones.length > 0
  ) {
    return order.info.historial_asignaciones;
  }
  if (
    Array.isArray(order?.info?.asignaciones) &&
    order.info.asignaciones.length > 0
  ) {
    return order.info.asignaciones;
  }
  return [];
};

/**
 * Parsea un string de fecha ISO (ej: "2026-10-14T09:17:54.764-03:00" o "2026-10-14") a formato YYYY-MM-DD
 */
export const parseISODateString = (val) => {
  if (!val) return null;
  if (typeof val === "string") {
    const m = val.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (m) {
      const y = m[1];
      const month = m[2].padStart(2, "0");
      const day = m[3].padStart(2, "0");
      return `${y}-${month}-${day}`;
    }
    const m2 = val.trim().match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
    if (m2) {
      let y = Number(m2[3]);
      if (y < 100) y += 2000;
      const month = m2[2].padStart(2, "0");
      const day = m2[1].padStart(2, "0");
      return `${y}-${month}-${day}`;
    }
  }
  const d = val instanceof Date ? val : parseAnyOrderDate(val);
  if (d && !isNaN(d.getTime())) {
    return formatChileISODate(d);
  }
  return null;
};

/**
 * Obtiene la información de asignación activa o correspondiente a una fecha ISO.
 * Prioriza por defecto historial_asignaciones / asignaciones si existen.
 * Fallback a order.info.asignado_a_code, asignado_a_name, Fecha_Asignada.
 */
export const getOrderAssignmentInfo = (order, targetIsoDate = null) => {
  const assignments = getOrderAssignments(order);

  if (assignments.length > 0) {
    let entry = null;
    if (targetIsoDate) {
      for (let i = assignments.length - 1; i >= 0; i--) {
        const item = assignments[i];
        const raw = item?.fecha_asignacion || item?.timestamp;
        const itemIso = parseISODateString(raw);
        if (itemIso === targetIsoDate) {
          entry = item;
          break;
        }
      }
    }

    if (!entry) {
      entry = assignments[assignments.length - 1];
    }

    const raw = entry?.fecha_asignacion || entry?.timestamp;
    const dateObj =
      typeof raw === "string" && (raw.includes("T") || raw.includes("Z"))
        ? new Date(raw)
        : parseAnyOrderDate(raw);
    const code =
      entry?.asignado_a_code !== undefined &&
      entry?.asignado_a_code !== null &&
      entry?.asignado_a_code !== ""
        ? Number(entry.asignado_a_code)
        : null;
    const name =
      entry?.asignado_a_name ?? (code ? `Mantenedor #${code}` : null);

    return {
      code,
      name,
      assignedByCode: entry?.asignado_por_code ?? null,
      assignedByName: entry?.asignado_por_name ?? null,
      date: dateObj,
      rawDate: raw,
      entry,
      assignments,
      fromHistory: true,
    };
  }

  const legacyCode = order?.info?.asignado_a_code;
  const code =
    legacyCode !== undefined && legacyCode !== null && legacyCode !== ""
      ? Number(legacyCode)
      : null;
  const name =
    order?.info?.asignado_a_name ?? (code ? `Mantenedor #${code}` : null);
  const rawDate = order?.info?.Fecha_Asignada || order?.info?.fecha_asignacion;
  const dateObj = rawDate ? parseAnyOrderDate(rawDate) : null;

  return {
    code,
    name,
    assignedByCode: order?.info?.asignado_por_code ?? null,
    assignedByName: order?.info?.asignado_por_name ?? null,
    date: dateObj,
    rawDate,
    entry: null,
    assignments: [],
    fromHistory: false,
  };
};

/**
 * Extrae la lista de unidades disponibles para el selector dinámico
 * @param {Array} orders - Lista de órdenes a evaluar
 * @param {Object} options - { selectMachine, selectServices, sortBy: 'unassigned' | 'completed' | 'total' }
 */
export const getAvailableUnits = (orders, options = {}) => {
  const {
    selectMachine = "",
    selectServices = "",
    sortBy = "unassigned",
  } = options;
  if (!Array.isArray(orders)) return [];

  const unitStats = new Map();

  orders.forEach((o) => {
    const unidad = getOrderUnidad(o);
    if (!unidad) return;

    if (selectMachine !== "" && !matchesMachine(unidad, selectMachine)) return;
    if (selectServices !== "" && !matchesService(unidad, selectServices)) return;

    const current = unitStats.get(unidad) || {
      unassigned: 0,
      completed: 0,
      total: 0,
    };

    const isAssigned = Boolean(getOrderAssignmentInfo(o).code);
    if (!isAssigned) current.unassigned += 1;
    if (Number(o?.status ?? o?.info?.status) === 2) current.completed += 1;
    current.total += 1;

    unitStats.set(unidad, current);
  });

  return Array.from(unitStats.entries())
    .sort((a, b) => {
      if (sortBy === "unassigned" && b[1].unassigned !== a[1].unassigned) {
        return b[1].unassigned - a[1].unassigned;
      }
      if (sortBy === "completed" && b[1].completed !== a[1].completed) {
        return b[1].completed - a[1].completed;
      }
      if (b[1].total !== a[1].total) {
        return b[1].total - a[1].total;
      }
      return a[0].localeCompare(b[0]);
    })
    .map(([unit, stats]) => ({
      unit,
      unassigned: stats.unassigned,
      completed: stats.completed,
      total: stats.total,
    }));
};

/**
 * Parsea de manera segura cualquier formato de fecha utilizado en SIGEM:
 * - ISO: YYYY-MM-DD o YYYY-MM-DDTHH:mm:ss
 * - Chileno/latino: DD/MM/YYYY o DD-MM-YYYY
 */
export const parseAnyOrderDate = (value) => {
  if (!value) return null;
  if (value instanceof Date && !isNaN(value.getTime())) return value;
  if (typeof value !== "string" && typeof value !== "number") return null;

  const str = String(value).trim();
  if (!str) return null;

  // Formato YYYY-MM-DD o YYYY-MM-DDTHH:mm:ss
  const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    const d = new Date(year, month, day);
    if (!isNaN(d.getTime())) return d;
  }

  // Formato DD/MM/YYYY o DD-MM-YYYY
  const ddmmyyyyMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (ddmmyyyyMatch) {
    const day = Number(ddmmyyyyMatch[1]);
    const month = Number(ddmmyyyyMatch[2]) - 1;
    let year = Number(ddmmyyyyMatch[3]);
    if (year < 100) {
      year += 2000;
    }
    const d = new Date(year, month, day);
    if (!isNaN(d.getTime())) return d;
  }

  // Fallback estándar
  const fallback = new Date(str);
  if (!isNaN(fallback.getTime())) return fallback;

  return null;
};

/**
 * Calcula el número de semana ISO 8601 (1-53) y el año correspondiente a dicha semana.
 * Utiliza días en UTC para garantizar independencia total de zonas horarias o cambios de hora (DST).
 */
export const getISOWeekAndYear = (dateInput) => {
  if (!dateInput) return null;
  const d = parseAnyOrderDate(dateInput);
  if (!d) return null;

  const target = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = target.getUTCDay() === 0 ? 7 : target.getUTCDay();
  // El jueves siempre pertenece a la semana y año ISO correctos
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((target - yearStart) / 86400000 + 1) / 7);
  return { week, year: target.getUTCFullYear() };
};

/**
 * Extrae la fecha inicial (order.info["F inicial"]) de la orden para determinar su número de semana
 */
export const extractOrderDateForWeek = (order) => {
  if (!order) return null;
  const rawInitial =
    order?.info?.["F inicial"] ??
    order?.info?.["F_inicial"] ??
    order?.info?.["Fecha Inicio"] ??
    order?.info?.fecha_inicio;

  if (rawInitial) {
    const parsed = parseAnyOrderDate(rawInitial);
    if (parsed) return parsed;
  }

  return null;
};

/**
 * Obtiene la información de semana { week, year } de una orden a partir de su fecha inicial (F inicial)
 */
export const extractOrderWeekInfo = (order) => {
  if (!order) return null;
  const d = extractOrderDateForWeek(order);
  if (!d) return null;
  return getISOWeekAndYear(d);
};

/**
 * Extrae solo el número de semana (1 a 53) de la orden a partir de su fecha inicial (F inicial)
 */
export const extractOrderWeek = (order) => {
  const info = extractOrderWeekInfo(order);
  return info ? info.week : null;
};

/**
 * Extrae la fecha de ejecución (fecha_fin) de una orden en formato YYYY-MM-DD
 */
export const extractOrderFechaFin = (order) => {
  const raw =
    order?.info?.fecha_fin ||
    order?.info?.["F Real Ejecucion"] ||
    order?.info?.["F_Real_Ejecucion"] ||
    order?.info?.["Fecha Real Ejecucion"] ||
    order?.info?.["Fecha_Fin"] ||
    order?.info?.["F Real"];

  if (!raw) return "";

  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }

  try {
    const d = parseAnyOrderDate(raw);
    if (d && !isNaN(d.getTime())) {
      return formatChileISODate(d);
    }
  } catch {
    // Si falla el formateo, retornar vacío
  }
  return "";
};

/**
 * Formatea una fecha para visualización (DD/MM/YYYY) de manera segura
 */
export const formatExecutionDate = (rawDate) => {
  if (!rawDate) return "Sin fecha";
  try {
    const d = parseAnyOrderDate(rawDate);
    if (d && !isNaN(d.getTime())) {
      const day = String(d.getDate()).padStart(2, "0");
      const month = String(d.getMonth() + 1).padStart(2, "0");
      const year = d.getFullYear();
      return `${day}/${month}/${year}`;
    }
  } catch {
    // Fallback simple
  }
  return String(rawDate);
};

/**
 * Verifica si el CheckList de una orden está vacío ({}, null, undefined o sin claves/respuestas)
 */
export const isOrderChecklistEmpty = (order) => {
  if (!order) return true;
  const chk = order?.info?.checkListDict ?? null;

  if (chk === null || chk === undefined) return true;

  if (typeof chk === "string") {
    const trimmed = chk.trim();
    if (!trimmed || trimmed === "{}" || trimmed === "[]") return true;
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "object" && parsed !== null) {
        if (
          !parsed.hasOwnProperty("answers") ||
          !Array.isArray(parsed.answers) ||
          parsed.answers.length === 0
        ) {
          return true;
        }
        return Object.keys(parsed).length === 0;
      }
    } catch {
      return false;
    }
  }

  if (typeof chk === "object") {
    if (!chk.hasOwnProperty("answers")) return true;
    if (Array.isArray(chk.answers) && chk.answers.length === 0) return true;
    if (!Array.isArray(chk) && Object.keys(chk).length === 0) return true;
  }

  return false;
};

/**
 * Verifica si la fecha de ejecución (fecha_fin) de una orden corresponde al día actual (hoy en Chile)
 */
export const isOrderExecutionDateToday = (order) => {
  if (!order) return false;
  const executionDate = extractOrderFechaFin(order);
  if (!executionDate) return false;
  return executionDate === formatChileISODate();
};

/**
 * Verifica si una orden califica como "Completada sin CheckList":
 * Estado 2 + CheckList vacío ({}) + Fecha de ejecución diferente al día actual (order.info.fecha_fin != hoy).
 */
export const isOrderCompletedWithoutChecklist = (order) => {
  if (!order) return false;
  const status = Number(order?.info?.status);
  return (
    status === 2 &&
    isOrderChecklistEmpty(order) &&
    !isOrderExecutionDateToday(order)
  );
};

/** Anexos de la orden, sin el lugar vacío de las tareas que no traen. */
export const getOrderAnnexes = (order) =>
  (Array.isArray(order?.protocolos) ? order.protocolos : []).filter(
    (text) => typeof text === "string" && text.trim(),
  );
