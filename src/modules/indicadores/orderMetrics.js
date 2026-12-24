/**
 * Cálculos de la página de Métricas. Son funciones puras: reciben órdenes y
 * devuelven datos listos para mostrar, sin tocar la base ni la pantalla.
 */
import {
  parseAnyOrderDate,
  extractOrderFechaFin,
  getOrderUnidad,
  isOrderCompletedWithoutChecklist,
  matchesMachine,
  matchesService,
  matchesSearchTerm,
  getISOWeekAndYear,
} from "@/modules/ordenes/rules";

export const STATUS = {
  PENDING: 0,
  IN_PROGRESS: 1,
  COMPLETED: 2,
  CANCELLED: 3,
  EXPIRED: 4,
};

// Mismos nombres en métricas, listas y PDF.
export const STATUS_INFO = {
  0: { label: "Pendiente", plural: "Pendientes", color: "#eda100" },
  1: { label: "En progreso", plural: "En progreso", color: "#2563eb" },
  2: { label: "Completada", plural: "Completadas", color: "#059669" },
  3: { label: "Anulada", plural: "Anuladas", color: "#94a3b8" },
  4: { label: "Vencida", plural: "Vencidas", color: "#e11d48" },
};

// Orden de apilado en los gráficos: de lo resuelto a lo que falló.
export const STATUS_STACK = [2, 1, 0, 4, 3];

const MONTHS = [
  "ene", "feb", "mar", "abr", "may", "jun",
  "jul", "ago", "sep", "oct", "nov", "dic",
];
const pad = (n) => String(n).padStart(2, "0");

export const toISODate = (date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const formatShortDate = (iso) => {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
};

const addDays = (date, days) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

const toCode = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n !== 0 ? n : null;
};

export const hasSupervisorApproval = (order) => {
  const firma = order?.info?.checkListDict?.supervisor?.firma;
  return typeof firma === "string" && firma.trim().length > 0;
};

/**
 * Convierte una orden en una fila simple. `isExpired` decide si una orden
 * abierta ya pasó su plazo: SIGEM solo cambia su estado cuando el mantenedor
 * asignado abre su lista, así que las demás seguirían figurando como abiertas.
 */
export function buildOrderRow(order, { usersByCode, isExpired }) {
  const info = order?.info || {};
  const storedStatus = STATUS_INFO[Number(info.status)] ? Number(info.status) : 0;
  const isOpen = storedStatus === STATUS.PENDING || storedStatus === STATUS.IN_PROGRESS;
  const unmarkedExpired = isOpen && isExpired(order);
  const status = unmarkedExpired ? STATUS.EXPIRED : storedStatus;

  const startDate = parseAnyOrderDate(
    info["F inicial"] ?? info["F_inicial"] ?? info["Fecha Inicio"] ?? null,
  );
  const frequency = Number.parseInt(info["Frec. Dias"] ?? info.FrecDias, 10);
  const due =
    startDate && Number.isFinite(frequency)
      ? toISODate(addDays(startDate, frequency))
      : null;
  const finished =
    storedStatus === STATUS.COMPLETED ? extractOrderFechaFin(order) : null;

  const assigneeCode = toCode(info.asignado_a_code);

  return {
    order,
    code: order.code,
    status,
    unmarkedExpired,
    start: startDate ? toISODate(startDate) : null,
    startDate,
    due,
    finished,
    onTime: finished && due ? finished <= due : null,
    unit: getOrderUnidad(order) || "Sin unidad",
    speciality: String(info.Especialidad_id ?? ""),
    title: info.Descripcion || info.Parte || "Sin descripción",
    assigneeCode,
    assignee: assigneeCode
      ? usersByCode.get(assigneeCode)?.name ||
        info.asignado_a_name ||
        `Mantenedor #${assigneeCode}`
      : "Sin asignar",
    noChecklist: isOrderCompletedWithoutChecklist(order),
    approved: hasSupervisorApproval(order),
  };
}

export const EMPTY_FILTERS = {
  period: "90",
  week: "", // "2026-W51", solo con period = "week"
  from: "",
  to: "",
  speciality: "",
  equipment: "", // "m:KBA" (máquina) o "s:SC" (servicio)
  unit: "",
  search: "",
};

/** Traduce el período elegido a fechas ISO inclusivas. */
export function getPeriodRange({ period, from, to }, today = new Date()) {
  if (period === "custom") return { from: from || null, to: to || null };
  if (period === "month") {
    return {
      from: toISODate(new Date(today.getFullYear(), today.getMonth(), 1)),
      to: toISODate(new Date(today.getFullYear(), today.getMonth() + 1, 0)),
    };
  }
  if (period === "year") {
    return { from: `${today.getFullYear()}-01-01`, to: `${today.getFullYear()}-12-31` };
  }
  const days = Number(period);
  if (Number.isFinite(days) && days > 0) {
    return { from: toISODate(addDays(today, -(days - 1))), to: toISODate(today) };
  }
  return { from: null, to: null };
}

export const inRange = (iso, { from, to }) => {
  if (!from && !to) return true;
  if (!iso) return false;
  return (!from || iso >= from) && (!to || iso <= to);
};

export const matchesEquipment = (order, equipment) => {
  if (!equipment) return true;
  const [kind, key] = equipment.split(":");
  return kind === "m" ? matchesMachine(order, key) : matchesService(order, key);
};

export function filterRows(rows, filters, today = new Date()) {
  const range = getPeriodRange(filters, today);
  return rows.filter(
    (row) =>
      (filters.period === "week"
        ? !filters.week || getBucket(row, "week").key === filters.week
        : inRange(row.start, range)) &&
      (!filters.speciality || row.speciality === filters.speciality) &&
      matchesEquipment(row.order, filters.equipment) &&
      (!filters.unit || row.unit === filters.unit) &&
      matchesSearchTerm(row.order, filters.search),
  );
}

export const percent = (part, total) =>
  total > 0 ? Math.round((part / total) * 100) : null;

const emptyCounts = () => ({ 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 });

/**
 * Cumplimiento = completadas / (completadas + vencidas). No cuenta las anuladas
 * ni las que aún están en plazo, porque todavía no son un acierto ni una falla.
 */
export function summarize(rows, today = new Date()) {
  const soonISO = toISODate(addDays(today, 7));
  const s = {
    total: rows.length,
    byStatus: emptyCounts(),
    unassigned: 0,
    unmarkedExpired: 0,
    onTime: 0,
    measurable: 0,
    dueSoon: 0,
    noChecklist: 0,
    awaitingApproval: 0,
  };
  for (const row of rows) {
    s.byStatus[row.status] += 1;
    if (row.unmarkedExpired) s.unmarkedExpired += 1;
    if (row.status === STATUS.PENDING && !row.assigneeCode) s.unassigned += 1;
    if (isDueSoon(row, soonISO)) s.dueSoon += 1;
    if (row.onTime !== null) s.measurable += 1;
    if (row.onTime) s.onTime += 1;
    if (row.noChecklist) s.noChecklist += 1;
    if (isAwaitingApproval(row)) s.awaitingApproval += 1;
  }
  s.open = s.byStatus[0] + s.byStatus[1];
  s.closed = s.byStatus[2] + s.byStatus[4];
  s.compliance = percent(s.byStatus[2], s.closed);
  s.onTimeRate = percent(s.onTime, s.measurable);
  return s;
}

const isOpenRow = (row) => row.status === 0 || row.status === 1;
// Incluye las que ya vencieron y siguen dentro de los días de gracia.
const isDueSoon = (row, soonISO) =>
  isOpenRow(row) && Boolean(row.due) && row.due <= soonISO;
const isAwaitingApproval = (row) =>
  row.status === STATUS.COMPLETED && !row.approved && !row.noChecklist;

/** Filtros que abre cada indicador al pulsarlo. */
export const DRILL = {
  all: { label: "Todas las órdenes", test: () => true },
  closed: {
    label: "Completadas y vencidas",
    test: (r) => r.status === STATUS.COMPLETED || r.status === STATUS.EXPIRED,
  },
  completed: { label: "Completadas", test: (r) => r.status === STATUS.COMPLETED },
  open: { label: "Abiertas", test: isOpenRow },
  expired: { label: "Vencidas", test: (r) => r.status === STATUS.EXPIRED },
  cancelled: { label: "Anuladas", test: (r) => r.status === STATUS.CANCELLED },
  dueSoon: {
    label: "Vencen en 7 días o menos",
    test: (r) => isDueSoon(r, toISODate(addDays(new Date(), 7))),
  },
  noChecklist: { label: "Completadas sin checklist", test: (r) => r.noChecklist },
  awaitingApproval: {
    label: "Esperan aprobación del supervisor",
    test: isAwaitingApproval,
  },
};

export function getBucket(row, mode) {
  if (!row.startDate) return { key: "none", label: "Sin fecha", sort: "9999" };
  const d = row.startDate;
  if (mode === "day") {
    return { key: row.start, label: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`, title: formatShortDate(row.start), sort: row.start };
  }
  if (mode === "month") {
    const key = row.start.slice(0, 7);
    const label = `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`;
    return { key, label, title: label, sort: key };
  }
  const { week, year } = getISOWeekAndYear(d);
  return {
    key: `${year}-W${pad(week)}`,
    label: `S${week}`,
    title: `Semana ${week} de ${year}`,
    sort: `${year}-W${pad(week)}`,
  };
}

/** Completa días, semanas o meses sin órdenes para no deformar la tendencia. */
function fillGaps(buckets, mode) {
  const dated = buckets.filter((b) => b.key !== "none");
  if (dated.length < 2) return buckets;
  const known = new Map(buckets.map((b) => [b.key, b]));
  const last = dated[dated.length - 1];
  const out = [];
  let cursor = dated[0].firstDate;
  if (mode === "month") cursor = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  for (let guard = 0; guard < 1000; guard += 1) {
    const info = getBucket({ startDate: cursor, start: toISODate(cursor) }, mode);
    if (info.sort > last.sort) break;
    out.push(known.get(info.key) || { ...info, total: 0, byStatus: emptyCounts() });
    cursor =
      mode === "month"
        ? new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)
        : addDays(cursor, mode === "week" ? 7 : 1);
  }
  if (known.has("none")) out.push(known.get("none"));
  return out;
}

export function groupByPeriod(rows, mode) {
  const map = new Map();
  for (const row of rows) {
    const info = getBucket(row, mode);
    let bucket = map.get(info.key);
    if (!bucket) {
      bucket = { ...info, total: 0, byStatus: emptyCounts(), firstDate: row.startDate };
      map.set(info.key, bucket);
    }
    if (row.startDate && row.startDate < bucket.firstDate) bucket.firstDate = row.startDate;
    bucket.total += 1;
    bucket.byStatus[row.status] += 1;
  }
  const list = [...map.values()].sort((a, b) => (a.sort < b.sort ? -1 : 1));
  return fillGaps(list, mode);
}

/** Agrupa por equipo o mantenedor, con lo más problemático primero. */
export function groupByEntity(rows, getKey, getLabel) {
  const map = new Map();
  for (const row of rows) {
    const key = getKey(row);
    let group = map.get(key);
    if (!group) {
      group = { key, label: getLabel(row), total: 0, byStatus: emptyCounts() };
      map.set(key, group);
    }
    group.total += 1;
    group.byStatus[row.status] += 1;
  }
  return [...map.values()]
    .map((g) => ({
      ...g,
      open: g.byStatus[0] + g.byStatus[1],
      compliance: percent(g.byStatus[2], g.byStatus[2] + g.byStatus[4]),
    }))
    .sort(
      (a, b) =>
        b.byStatus[4] - a.byStatus[4] ||
        b.open - a.open ||
        b.total - a.total ||
        String(a.label).localeCompare(String(b.label), "es"),
    );
}

/**
 * CSV para Excel en español: separado por punto y coma y con BOM para las
 * tildes. Un texto que empieza como fórmula se neutraliza con un apóstrofo.
 */
export function toCSV(headers, rows) {
  const cell = (value) => {
    if (typeof value === "number") return String(value);
    let text = String(value ?? "");
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  return `\uFEFF${[headers, ...rows].map((r) => r.map(cell).join(";")).join("\r\n")}`;
}
