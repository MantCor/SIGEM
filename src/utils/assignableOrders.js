/** Órdenes que un supervisor asigna o reasigna: filtros, vencimiento y horas. */
import { getOrderExpirationDetails } from "@/utils/APIdb";
import {
  MACHINES,
  SERVICES,
  extractOrderWeekInfo,
  getAvailableUnits,
  getOrderAssignmentInfo,
  getOrderUnidad,
  matchesMachine,
  matchesSearchTerm,
  matchesService,
  parseAnyOrderDate,
} from "@/utils/orderFilters";
import { parseChileDateString, startOfChileDay } from "@/utils/timezone";

/** Quita las completadas (2), anuladas (3) y vencidas (4). */
export const onlyOpen = (orders) =>
  (Array.isArray(orders) ? orders : []).filter(
    (order) => ![2, 3, 4].includes(Number(order?.info?.status)),
  );

export const getOrderHours = (order) => {
  const direct =
    order?.tasks?.h_estimadas ??
    order?.info?.h_estimadas ??
    order?.info?.["Hs Estim"];
  const num = parseFloat(direct);
  if (!isNaN(num) && num > 0) return num;

  if (Array.isArray(order?.tasks?.data)) {
    const sum = order.tasks.data.reduce((acc, t) => {
      const h = parseFloat(t?.["Hs Estim"] ?? t?.h_estimadas ?? 0);
      return acc + (!isNaN(h) ? h : 0);
    }, 0);
    return Math.round(sum * 100) / 100;
  }
  return 0;
};

const getFrequency = (order) => {
  const raw = String(
    order?.info?.["Frec. Dias"] ??
      order?.info?.["FrecDias"] ??
      order?.info?.frecuencia ??
      order?.["Frec. Dias"] ??
      "",
  ).trim();
  const days = parseInt(raw, 10);
  return Number.isNaN(days) ? raw : String(days);
};

const getWeek = (order) => {
  const info = extractOrderWeekInfo(order);
  return info && Number.isFinite(info.week)
    ? { key: `${info.year}-${info.week}`, week: info.week, year: info.year }
    : null;
};

/** Agrega a cada orden cuántos días le quedan y si está vencida o por vencer. */
export const addExpiration = (orders) => {
  const now = new Date();
  return orders.map((order) => ({ ...order, ...checkOrderExpiration(order, now) }));
};

const checkOrderExpiration = (order, referenceDate = new Date()) => {
  const status = Number(order?.status ?? order?.info?.status);
  // Las órdenes completadas (2) o anuladas (3) nunca se alertan
  if (status === 2 || status === 3) {
    return {
      isNearDue: false,
      isOverdue: false,
      daysRemaining: Infinity,
    };
  }

  const todayStart = startOfChileDay(referenceDate) || new Date();
  const todayStartMs = todayStart.getTime();
  const msPerDay = 86400000;

  let dueDate = null;
  const rawProximoVenc = order?.info?.["Proximo Venc."];
  if (
    rawProximoVenc &&
    typeof rawProximoVenc === "string" &&
    rawProximoVenc.trim() !== ""
  ) {
    const parsed = parseChileDateString(rawProximoVenc);
    if (parsed) dueDate = startOfChileDay(parsed);
  }

  const expirationDetails = getOrderExpirationDetails(order);
  if (!dueDate && expirationDetails?.dueDate) {
    dueDate = startOfChileDay(expirationDetails.dueDate);
  }

  if (!dueDate) {
    return {
      isNearDue: false,
      isOverdue: false,
      daysRemaining: Infinity,
    };
  }

  const dueDiffDays = (dueDate.getTime() - todayStartMs) / msPerDay;

  // Umbral de advertencia: menor o igual a 7 días
  const nearDueThreshold = 7;

  const isOverdue = dueDiffDays < 0;
  const isNearDue = dueDiffDays <= nearDueThreshold;

  return {
    isNearDue,
    isOverdue,
    daysRemaining: Math.round(dueDiffDays),
    dueDate,
  };
};

const getOrderStartDate = (order) => {
  const raw =
    order?.info?.["F inicial"] ??
    order?.info?.["F_inicial"] ??
    order?.info?.["Fecha Inicio"] ??
    order?.info?.fecha_inicio;
  const parsed = parseAnyOrderDate(raw);
  return parsed && !isNaN(parsed.getTime()) ? parsed.getTime() : 0;
};

const getOrderPriorityScore = (order) => {
  const raw = order?.info?.prioridad ?? order?.info?.Prioridad;
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0) return num;
  if (typeof raw === "string") {
    const s = raw.trim().toUpperCase();
    if (s.includes("SYS") || s.includes("ALTA") || s.includes("URGENTE")) return 1;
    if (s.includes("CCL") || s.includes("MEDIA")) return 2;
    if (s.includes("BAJA")) return 3;
  }
  return Infinity;
};

/** Vencidas, por vencer, más recientes y de mayor prioridad, en ese orden. */
const byUrgency = (a, b) => {
  const urgent = (order) => (order.isOverdue ? 2 : order.isNearDue ? 1 : 0);
  if (urgent(a) !== urgent(b)) return urgent(b) - urgent(a);
  if (urgent(a) && a.daysRemaining !== b.daysRemaining) return a.daysRemaining - b.daysRemaining;
  return (
    getOrderStartDate(b) - getOrderStartDate(a) ||
    (getOrderPriorityScore(a) - getOrderPriorityScore(b) || 0) ||
    Number(a.code || 0) - Number(b.code || 0)
  );
};

export const NO_FILTERS = {
  search: "",
  week: "all",
  machine: "",
  service: "",
  // Unidad y frecuencia aceptan varias; vacías son todas.
  unit: [],
  frequency: [],
};

const TESTS = {
  week: (order, value) => value === "all" || getWeek(order)?.key === value,
  machine: matchesMachine,
  service: matchesService,
  unit: (order, values) => !values.length || values.includes(getOrderUnidad(order)),
  frequency: (order, values) => !values.length || values.includes(getFrequency(order)),
  search: matchesSearchTerm,
};

// Aplica los filtros, salvo los que se indiquen.
const filterBy = (orders, filters, except = []) => {
  const tests = Object.entries(TESTS).filter(([key]) => !except.includes(key));
  return orders.filter((order) => tests.every(([key, test]) => test(order, filters[key])));
};

export const filterOrders = (orders, filters) => filterBy(orders, filters).sort(byUrgency);

const countBy = (orders, getItem) => {
  const found = new Map();
  for (const order of orders) {
    const item = getItem(order);
    if (!item) continue;
    const entry = found.get(item.key) ?? { ...item, count: 0 };
    entry.count += 1;
    found.set(item.key, entry);
  }
  return [...found.values()];
};

/** Opciones de cada filtro, con cuántas órdenes quedan según los demás. */
export const getFilterOptions = (orders, filters) => {
  const equipment = ["machine", "service", "unit"];
  const forEquipment = filterBy(orders, filters, equipment);
  const countNames = (names, matches) =>
    Object.fromEntries(
      Object.keys(names).map((key) => [key, forEquipment.filter((order) => matches(order, key)).length]),
    );
  return {
    weeks: countBy(filterBy(orders, filters, ["week"]), getWeek).sort(
      (a, b) => b.year - a.year || b.week - a.week,
    ),
    frequencies: countBy(filterBy(orders, filters, ["frequency"]), (order) => {
      const value = getFrequency(order);
      if (!value) return null;
      const days = Number(value);
      return {
        key: value,
        value,
        label: Number.isNaN(days) ? value : days === 1 ? "1 día" : `${value} días`,
      };
    }).sort((a, b) => Number(a.value) - Number(b.value) || a.label.localeCompare(b.label, "es")),
    machineCounts: countNames(MACHINES, matchesMachine),
    serviceCounts: countNames(SERVICES, matchesService),
    units: getAvailableUnits(filterBy(orders, filters, ["unit"]), { sortBy: "total" }).map(
      ({ unit, total }) => ({ unit, count: total }),
    ),
  };
};

export const getMaintainerCode = (order) => Number(getOrderAssignmentInfo(order).code) || null;

/** Mantenedores activos de una especialidad, por nombre. */
export const getActiveMaintainers = (users, speciality) =>
  users
    .filter(
      (user) =>
        user.role === "mantenedor" &&
        user.active !== false &&
        String(user.speciality ?? "") === String(speciality),
    )
    .sort((a, b) => (a.name || "").localeCompare(b.name || "", "es", { sensitivity: "base" }));

/** Órdenes y horas de cada mantenedor; con `machine`, solo las de esa máquina. */
export const getWorkloads = (maintainers, orders, machine) =>
  maintainers.map((maintainer) => {
    const own = orders.filter(
      (order) =>
        getMaintainerCode(order) === Number(maintainer.code) && matchesMachine(order, machine),
    );
    return {
      code: Number(maintainer.code),
      name: maintainer.name,
      maintainer,
      count: own.length,
      hours: own.reduce((sum, order) => sum + getOrderHours(order), 0),
      overdue: own.filter((order) => order.isOverdue).length,
      nearDue: own.filter((order) => order.isNearDue && !order.isOverdue).length,
    };
  });

export const hoursText = (hours) => `${(Math.round(hours * 10) / 10).toLocaleString("es-CL")} h`;
export const ordersText = (count) => `${count} ${count === 1 ? "orden" : "órdenes"}`;

/** Nombre con su carga, para las listas desplegables. */
export const maintainerLabel = ({ name, count, hours }) =>
  `${name} (${count ? `${ordersText(count)}, ${hoursText(hours)}` : "sin órdenes"})`;
