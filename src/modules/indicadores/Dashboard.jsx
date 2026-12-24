/**
 * Vista de Dashboard
 * Módulo visual y jerárquico de control de mantenimiento para supervisores y administradores.
 * Muestra principalmente las órdenes realizadas/completadas en la fecha seleccionada,
 * segmentadas por: Máquina/Servicio -> Especialidad -> Mantenedor -> Número de OT.
 * Incluye cálculo de horario relativo al inicio de la primera pauta (T0),
 * hora fin al cierre de la última pauta (fecha_fin),
 * selector horizontal de fechas, panel de estadísticas y navegación minimalista.
 * Incorpora los filtros completos de Asignación de Órdenes (Máquina, Servicio, N° Unidad y Búsqueda).
 */
import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { parseChileDateString, formatChileISODate, formatChileDate } from "@/shared/timezone";
import { MACHINES, SERVICES, parseMachineCode } from "@/core/machines";
import { useAuth } from "@/core/session";
import { listUsers } from "@/core/people";
import { listOrders, matchesMachine, matchesService, matchesUnit } from "@/modules/ordenes";
import { getOrderRealizationISODate } from "./orderRealization";

// ==========================================
// Constantes y Mapeos de Dominio
// ==========================================

const SPECIALITY_LABELS = {
  1: "Eléctrico",
  2: "Mecánico",
  3: "Autónomo",
};

const STATUS_CONFIG = {
  0: {
    label: "Pendiente",
    badge: "bg-amber-50 text-amber-800 border-amber-200",
    dot: "bg-amber-500",
  },
  1: {
    label: "En progreso",
    badge: "bg-blue-50 text-blue-800 border-blue-200",
    dot: "bg-blue-500",
  },
  2: {
    label: "Completada",
    badge: "bg-emerald-50 text-emerald-800 border-emerald-200",
    dot: "bg-emerald-500",
  },
  3: {
    label: "Anulada",
    badge: "bg-slate-100 text-slate-700 border-slate-200",
    dot: "bg-slate-400",
  },
  4: {
    label: "Vencida",
    badge: "bg-rose-50 text-rose-800 border-rose-200",
    dot: "bg-rose-500",
  },
};

// ==========================================
// Funciones Utilitarias de Cálculo
// ==========================================

const toFloat = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number.parseFloat(String(value).replace(/,/g, "."));
  return Number.isFinite(parsed) ? parsed : null;
};

const parseToDate = (value) => {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === "number") {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const direct = new Date(trimmed);
    if (!Number.isNaN(direct.getTime())) return direct;
    const chile = parseChileDateString(trimmed);
    if (chile && !Number.isNaN(chile.getTime())) return chile;
  }
  return null;
};

const extractEstimatedHours = (order) => {
  if (!order) return null;
  const direct =
    order?.tasks?.h_estimadas ??
    order?.info?.h_estimadas ??
    order?.info?.["Hs Estim"];
  const directNum = toFloat(direct);
  if (directNum !== null && directNum > 0) return directNum;

  const tasks = order?.tasks?.data;
  if (!Array.isArray(tasks)) return null;
  let total = 0;
  for (const task of tasks) {
    const est = toFloat(task?.["Hs Estim"] ?? task?.h_estimadas);
    if (Number.isFinite(est) && est > 0) {
      total += est;
    }
  }
  return total > 0 ? Math.round(total * 10) / 10 : null;
};

const extractActualCompletionHours = (order) => {
  if (!order) return null;
  const rawHs = order?.info?.hs_reales;
  if (rawHs !== undefined && rawHs !== null && rawHs !== "") {
    const val = toFloat(rawHs);
    if (Number.isFinite(val) && val > 0) return val;
  }

  const start = parseToDate(order?.info?.fecha_inicio);
  const finish = parseToDate(
    order?.info?.fecha_fin ||
    order?.info?.["F Real Ejecucion"] ||
    order?.info?.["F_Real_Ejecucion"]
  );

  if (start && finish) {
    const totalSeconds = (finish.getTime() - start.getTime()) / 1000;
    if (totalSeconds > 0) {
      return Math.round((totalSeconds / 3600) * 10) / 10;
    }
  }
  return null;
};

const formatHoursValue = (value) => {
  if (!Number.isFinite(value)) return "N/D";
  return `${value.toFixed(1)} h`;
};

const formatDeviationValue = (value) => {
  if (!Number.isFinite(value)) return "0.0 h";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)} h`;
};

const deviationClassName = (value) => {
  if (!Number.isFinite(value) || Math.abs(value) < 0.05) return "text-slate-600";
  return value > 0 ? "text-rose-600 font-semibold" : "text-emerald-600 font-semibold";
};

const formatClockTime = (dateObj) => {
  if (!dateObj) return "--:--";
  try {
    return new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(dateObj);
  } catch {
    const h = String(dateObj.getHours()).padStart(2, "0");
    const m = String(dateObj.getMinutes()).padStart(2, "0");
    return `${h}:${m}`;
  }
};

const getSpecialityLabel = (value) => {
  if (value === undefined || value === null || value === "") {
    return "Sin especialidad";
  }
  const parsed = Number(value);
  if (Number.isFinite(parsed)) {
    return SPECIALITY_LABELS[parsed] || `Especialidad ${parsed}`;
  }
  return String(value);
};

const getOrderStatus = (order) => {
  const status = Number(order?.info?.status);
  if (Number.isFinite(status)) return status;
  return 0;
};

const getMachineOrServiceLabel = (codeOrName) => {
  if (!codeOrName) return "GENERAL";
  if (MACHINES[codeOrName]) return `${MACHINES[codeOrName]} (${codeOrName})`;
  if (SERVICES[codeOrName]) return `${SERVICES[codeOrName]} (${codeOrName})`;
  for (const [k, v] of Object.entries(MACHINES)) {
    if (v === codeOrName) return `${v} (${k})`;
  }
  for (const [k, v] of Object.entries(SERVICES)) {
    if (v === codeOrName) return `${v} (${k})`;
  }
  return codeOrName;
};

const getOrderDateKey = (order) => {
  if (!order) return null;
  const realization = getOrderRealizationISODate(order);
  if (realization) return realization;

  const finish = parseToDate(order?.info?.fecha_fin);
  if (finish) return formatChileISODate(finish);

  const start = parseToDate(order?.info?.fecha_inicio);
  if (start) return formatChileISODate(start);

  const fIni = parseToDate(order?.info?.["F inicial"]);
  if (fIni) return formatChileISODate(fIni);

  const fVenc = parseToDate(order?.info?.["Proximo Venc."]);
  if (fVenc) return formatChileISODate(fVenc);

  return null;
};

const getISOWeekNumber = (date) => {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
};

const getWeekKeyFromISODate = (isoDateStr) => {
  if (!isoDateStr || typeof isoDateStr !== "string") return null;
  const parts = isoDateStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const [y, m, d] = parts;
  const dateObj = new Date(y, m - 1, d);
  const weekNum = getISOWeekNumber(dateObj);
  return `${y}-W${String(weekNum).padStart(2, "0")}`;
};

const getOrderExecutionTimestamps = (order) => {
  let start = parseToDate(order?.info?.fecha_inicio);
  let end = parseToDate(
    order?.info?.fecha_fin ||
    order?.info?.["F Real Ejecucion"] ||
    order?.info?.["F_Real_Ejecucion"] ||
    order?.info?.["F Real"]
  );

  const tasks = Array.isArray(order?.tasks?.data) ? order.tasks.data : [];
  for (const t of tasks) {
    const tStart = parseToDate(
      t?.fecha_inicio || t?.accepted_at || t?.start_task
    );
    if (tStart && (!start || tStart < start)) {
      start = tStart;
    }
    const tEnd = parseToDate(
      t?.fecha_fin || t?.completed_at || t?.end_task || t?.date_completed
    );
    if (tEnd && (!end || tEnd > end)) {
      end = tEnd;
    }
  }

  // Si no hay fecha de inicio pero sí hay fin y horas reales, inferir inicio para ubicarlo en la línea de tiempo
  const actualHours = extractActualCompletionHours(order);
  if (!start && end && actualHours && actualHours > 0) {
    start = new Date(end.getTime() - actualHours * 3600 * 1000);
  }

  return { start, end };
};

// ==========================================
// Componente Principal: Dashboard
// ==========================================

export default function Dashboard() {
  const { user } = useAuth();
  const [orders, setOrders] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Estados de Filtros Principales (Incorporando filtros de component_assignOrden)
  const [specialityFilter, setSpecialityFilter] = useState("all");
  const [weekFilter, setWeekFilter] = useState("all");
  const [selectMachine, setSelectMachine] = useState("");
  const [selectServices, setSelectServices] = useState("");
  const [selectUnit, setSelectUnit] = useState("");
  const [searchTerm, setSearchTerm] = useState("");

  // Estado de Selector de Fecha (Boceto Fila 2)
  const [selectedDate, setSelectedDate] = useState("");

  // Vista de Órdenes: "completed" (por defecto, foco principal) o "all"
  const [ordersMode, setOrdersMode] = useState("completed");

  // Estado para expandir/colapsar pautas de órdenes
  const [expandedTasksOrder, setExpandedTasksOrder] = useState({});

  // Referencia al scroll horizontal de fechas
  const dateScrollRef = useRef(null);

  // Resaltado de orden al pulsar desde la línea de tiempo
  const [highlightedOrderCode, setHighlightedOrderCode] = useState(null);

  // Carga de datos
  const reloadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ordersData, usersData] = await Promise.all([
        listOrders(),
        listUsers(),
      ]);
      setOrders(Array.isArray(ordersData) ? ordersData : []);
      setUsers(Array.isArray(usersData) ? usersData : []);
    } catch (err) {
      setError(err?.message || "No fue posible cargar los datos del dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reloadData();
  }, [reloadData]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const refresh = () => reloadData();
    window.addEventListener("orders:changed", refresh);
    window.addEventListener("users:changed", refresh);
    return () => {
      window.removeEventListener("orders:changed", refresh);
      window.removeEventListener("users:changed", refresh);
    };
  }, [reloadData]);

  const isAdmin = user?.role === "admin";
  const isSupervisor = user?.role === "supervisor";

  // Preconfigurar especialidad si es supervisor
  useEffect(() => {
    if (isSupervisor && user?.speciality) {
      setSpecialityFilter(String(user.speciality));
    }
  }, [isSupervisor, user?.speciality]);

  // Handlers para filtros mutuamente interactivos (estilo assignOrden)
  const handleChangeMachine = (e) => {
    const val = e.target.value;
    setSelectServices("");
    setSelectMachine(val);
    setSelectUnit(""); // Reset unidad al cambiar de máquina
  };

  const handleChangeServices = (e) => {
    const val = e.target.value;
    setSelectMachine("");
    setSelectServices(val);
    setSelectUnit(""); // Reset unidad al cambiar de servicio
  };

  const handleChangeUnit = (e) => {
    setSelectUnit(e.target.value);
  };

  const handleSearchChange = (e) => {
    setSearchTerm(e.target.value);
  };

  const handleResetFilters = () => {
    setSpecialityFilter(isSupervisor && user?.speciality ? String(user.speciality) : "all");
    setWeekFilter("all");
    setSelectMachine("");
    setSelectServices("");
    setSelectUnit("");
    setSearchTerm("");
  };

  const hasActiveFilters =
    specialityFilter !== (isSupervisor && user?.speciality ? String(user.speciality) : "all") ||
    weekFilter !== "all" ||
    selectMachine !== "" ||
    selectServices !== "" ||
    selectUnit !== "" ||
    searchTerm.trim().length > 0;

  // Diccionario de usuarios por código para búsqueda inmediata
  const usersByCode = useMemo(() => {
    const map = new Map();
    for (const u of users) {
      const code = Number(u.code);
      if (Number.isFinite(code)) {
        map.set(code, u);
      }
    }
    return map;
  }, [users]);

  // Mapa de órdenes con sus metadatos procesados
  const enrichedOrders = useMemo(() => {
    return orders.map((order) => {
      const status = getOrderStatus(order);
      const dateKey = getOrderDateKey(order);
      const weekKey = getWeekKeyFromISODate(dateKey);
      const parsedUnit = parseMachineCode(order?.info?.["N Unidad"]);
      const machineCode = parsedUnit.machineName || parsedUnit.machineCode || "GENERAL";
      const machineDisplay = getMachineOrServiceLabel(machineCode);
      const speciality = String(order?.info?.["Especialidad_id"] || "");
      const estimatedHours = extractEstimatedHours(order);
      const actualHours = extractActualCompletionHours(order);
      const deviation =
        actualHours !== null && estimatedHours !== null
          ? actualHours - estimatedHours
          : null;
      const { start, end } = getOrderExecutionTimestamps(order);
      const assigneeCode = Number(order?.info?.asignado_a_code);
      const assigneeUser = Number.isFinite(assigneeCode)
        ? usersByCode.get(assigneeCode)
        : null;
      const assigneeName =
        assigneeUser?.name ||
        order?.info?.asignado_a_name ||
        (Number.isFinite(assigneeCode) ? `Mantenedor #${assigneeCode}` : "Sin asignar");

      return {
        raw: order,
        code: order.code,
        status,
        dateKey,
        weekKey,
        parsedUnit,
        machine: {
          code: machineCode,
          name: machineDisplay,
          desc: parsedUnit.machineDesc,
        },
        speciality,
        estimatedHours,
        actualHours,
        deviation,
        startTime: start,
        endTime: end,
        assigneeCode,
        assigneeName,
        tasks: Array.isArray(order?.tasks?.data) ? order.tasks.data : [],
        checklist: order?.info?.checkListDict || null,
        description: order?.info?.Descripcion || "Sin descripción",
        nUnidad: order?.info?.["N Unidad"] || "Sin unidad",
      };
    });
  }, [orders, usersByCode]);

  // Semanas disponibles calculadas desde los datos
  const availableWeeks = useMemo(() => {
    const weeksSet = new Set();
    const todayISO = formatChileISODate();
    const currentWeek = getWeekKeyFromISODate(todayISO);
    if (currentWeek) weeksSet.add(currentWeek);

    for (const o of enrichedOrders) {
      if (o.weekKey) {
        weeksSet.add(o.weekKey);
      }
    }

    return Array.from(weeksSet)
      .sort((a, b) => b.localeCompare(a))
      .map((key) => {
        const [year, wStr] = key.split("-W");
        return {
          key,
          label: `Semana ${wStr} (${year})`,
          isCurrent: key === currentWeek,
        };
      });
  }, [enrichedOrders]);

  // Lista dinámica de "N Unidad" según filtros de Especialidad, Semana, Máquina y Servicio
  const availableUnits = useMemo(() => {
    const unitStats = new Map();

    enrichedOrders.forEach((o) => {
      if (specialityFilter !== "all" && o.speciality !== specialityFilter) return;
      if (weekFilter !== "all" && o.weekKey !== weekFilter) return;

      const nUnidad = o.nUnidad;
      if (!nUnidad || typeof nUnidad !== "string") return;

      if (!matchesMachine(nUnidad, selectMachine)) return;
      if (!matchesService(nUnidad, selectServices)) return;

      const current = unitStats.get(nUnidad) || {
        completed: 0,
        total: 0,
      };
      if (o.status === 2) {
        current.completed += 1;
      }
      current.total += 1;
      unitStats.set(nUnidad, current);
    });

    return Array.from(unitStats.entries())
      .sort((a, b) => {
        if (b[1].completed !== a[1].completed) {
          return b[1].completed - a[1].completed;
        }
        return a[0].localeCompare(b[0]);
      })
      .map(([unit, stats]) => ({
        unit,
        completed: stats.completed,
        total: stats.total,
      }));
  }, [enrichedOrders, specialityFilter, weekFilter, selectMachine, selectServices]);

  // Sincronizar selectUnit si la unidad seleccionada ya no existe en las disponibles
  useEffect(() => {
    if (selectUnit && availableUnits.length > 0) {
      const exists = availableUnits.some((u) => u.unit === selectUnit);
      if (!exists) {
        setSelectUnit("");
      }
    }
  }, [availableUnits, selectUnit]);

  // Función de evaluación de filtros comunes (excepto fecha)
  const matchesFiltersExceptDate = useCallback((o) => {
    // 1. Especialidad
    if (specialityFilter !== "all" && o.speciality !== specialityFilter) {
      return false;
    }

    // 2. Semana
    if (weekFilter !== "all" && o.weekKey !== weekFilter) {
      return false;
    }

    // 3. Máquina (con soporte FL)
    if (!matchesMachine(o.nUnidad, selectMachine)) {
      return false;
    }

    // 4. Servicio
    if (!matchesService(o.nUnidad, selectServices)) {
      return false;
    }

    // 5. N° Unidad
    if (!matchesUnit(o.nUnidad, selectUnit)) {
      return false;
    }

    // 6. Búsqueda de texto
    if (searchTerm.trim() !== "") {
      const q = searchTerm.toLowerCase().trim();
      const nUnidad = String(o.nUnidad ?? "").toLowerCase();
      const orderCode = String(o.code ?? "").toLowerCase();
      const desc = String(o.description ?? "").toLowerCase();
      const assignee = String(o.assigneeName ?? "").toLowerCase();
      if (
        !nUnidad.includes(q) &&
        !orderCode.includes(q) &&
        !desc.includes(q) &&
        !assignee.includes(q)
      ) {
        return false;
      }
    }

    return true;
  }, [specialityFilter, weekFilter, selectMachine, selectServices, selectUnit, searchTerm]);

  // Fechas disponibles según todos los filtros activos
  const availableDates = useMemo(() => {
    const dateMap = new Map();

    for (const o of enrichedOrders) {
      if (!o.dateKey) continue;
      if (!matchesFiltersExceptDate(o)) continue;

      if (!dateMap.has(o.dateKey)) {
        dateMap.set(o.dateKey, {
          isoDate: o.dateKey,
          total: 0,
          completed: 0,
          inProgress: 0,
          pending: 0,
        });
      }

      const item = dateMap.get(o.dateKey);
      item.total += 1;
      if (o.status === 2) item.completed += 1;
      else if (o.status === 1) item.inProgress += 1;
      else if (o.status === 0) item.pending += 1;
    }

    const sorted = Array.from(dateMap.values()).sort((a, b) =>
      b.isoDate.localeCompare(a.isoDate)
    );

    return sorted.map((d) => {
      const parts = d.isoDate.split("-").map(Number);
      const dateObj = new Date(parts[0], parts[1] - 1, parts[2]);
      const dayShort = dateObj
        .toLocaleDateString("es-CL", { weekday: "short" })
        .toUpperCase()
        .replace(".", "");
      const dayMonth = `${String(parts[2]).padStart(2, "0")}/${String(
        parts[1]
      ).padStart(2, "0")}`;

      return {
        ...d,
        dayShort,
        dayMonth,
      };
    });
  }, [enrichedOrders, matchesFiltersExceptDate]);

  // Selección automática de fecha si la actual no es válida o está vacía
  useEffect(() => {
    if (availableDates.length > 0) {
      const exists = availableDates.some((d) => d.isoDate === selectedDate);
      if (!exists) {
        const dateWithCompleted = availableDates.find((d) => d.completed > 0);
        setSelectedDate(dateWithCompleted ? dateWithCompleted.isoDate : availableDates[0].isoDate);
      }
    } else {
      setSelectedDate("");
    }
  }, [availableDates, selectedDate]);

  // Órdenes filtradas del día seleccionado (o de toda la selección si no hay fecha)
  const currentFilteredOrders = useMemo(() => {
    return enrichedOrders.filter((o) => {
      if (!matchesFiltersExceptDate(o)) return false;
      if (selectedDate && o.dateKey !== selectedDate) return false;
      return true;
    });
  }, [enrichedOrders, matchesFiltersExceptDate, selectedDate]);

  // Estadísticas globales de la fecha/período ("las demas, son estadisticas")
  const statistics = useMemo(() => {
    const stats = {
      total: currentFilteredOrders.length,
      completed: 0,
      inProgress: 0,
      pending: 0,
      expired: 0,
      canceled: 0,
      complianceRate: 0,
      totalActualHours: 0,
      totalEstimatedHours: 0,
      avgDeviation: null,
    };

    let devSum = 0;
    let devCount = 0;

    for (const o of currentFilteredOrders) {
      if (o.status === 2) stats.completed += 1;
      else if (o.status === 1) stats.inProgress += 1;
      else if (o.status === 3) stats.canceled += 1;
      else if (o.status === 4) stats.expired += 1;
      else stats.pending += 1;

      if (Number.isFinite(o.actualHours)) {
        stats.totalActualHours += o.actualHours;
      }
      if (Number.isFinite(o.estimatedHours)) {
        stats.totalEstimatedHours += o.estimatedHours;
      }
      if (Number.isFinite(o.deviation)) {
        devSum += o.deviation;
        devCount += 1;
      }
    }

    const assignedCount = stats.completed + stats.inProgress + stats.pending + stats.expired;
    stats.complianceRate =
      assignedCount > 0 ? Math.round((stats.completed / assignedCount) * 100) : 0;
    stats.avgDeviation = devCount > 0 ? devSum / devCount : null;

    return stats;
  }, [currentFilteredOrders]);

  // Hora de inicio del mantenimiento (T0 = inicio de primera pauta)
  // y hora fin (cuando se cerró/terminó la última pauta: "fecha_fin")
  const maintenanceSchedule = useMemo(() => {
    let t0 = null;
    let tEnd = null;

    for (const o of currentFilteredOrders) {
      if (o.startTime) {
        if (!t0 || o.startTime < t0) t0 = o.startTime;
      }

      // La hora fin corresponde al cierre de la última pauta ("fecha_fin")
      if (o.endTime) {
        if (!tEnd || o.endTime > tEnd) tEnd = o.endTime;
      }

      const directFechaFin = parseToDate(o.raw?.info?.fecha_fin);
      if (directFechaFin && (!tEnd || directFechaFin > tEnd)) {
        tEnd = directFechaFin;
      }

      if (Array.isArray(o.tasks)) {
        for (const t of o.tasks) {
          const tFechaFin = parseToDate(
            t?.fecha_fin || t?.completed_at || t?.end_task || t?.date_completed
          );
          if (tFechaFin && (!tEnd || tFechaFin > tEnd)) {
            tEnd = tFechaFin;
          }
        }
      }
    }

    let totalDurationMinutes = 0;
    if (t0 && tEnd && tEnd >= t0) {
      totalDurationMinutes = Math.round((tEnd.getTime() - t0.getTime()) / 60000);
    }

    return {
      t0Date: t0,
      tEndDate: tEnd,
      t0Clock: formatClockTime(t0),
      tEndClock: formatClockTime(tEnd),
      totalDurationHours:
        totalDurationMinutes > 0
          ? (totalDurationMinutes / 60).toFixed(1)
          : null,
    };
  }, [currentFilteredOrders]);

  // Lista de hitos para la Línea de Tiempo Relativa (Columna Izquierda)
  const timelineMilestones = useMemo(() => {
    // Tomamos principalmente las órdenes realizadas/completadas
    const ordersForTimeline = currentFilteredOrders
      .filter((o) => (ordersMode === "completed" ? o.status === 2 : true))
      .sort((a, b) => {
        const timeA = a.startTime ? a.startTime.getTime() : 0;
        const timeB = b.startTime ? b.startTime.getTime() : 0;
        return timeA - timeB;
      });

    const t0 = maintenanceSchedule.t0Date;

    return ordersForTimeline.map((o) => {
      let relativeStr = "T+00:00";
      const clockStr = formatClockTime(o.startTime);

      if (o.startTime && t0) {
        const diffMinutes = Math.round((o.startTime.getTime() - t0.getTime()) / 60000);
        const sign = diffMinutes < 0 ? "-" : "+";
        const abs = Math.abs(diffMinutes);
        const hh = String(Math.floor(abs / 60)).padStart(2, "0");
        const mm = String(abs % 60).padStart(2, "0");
        relativeStr = `T${sign}${hh}:${mm}`;
      }

      return {
        order: o,
        clockStr,
        relativeStr,
        code: o.code,
        machineName: o.machine.name,
        assigneeName: o.assigneeName,
        status: o.status,
        duration: o.actualHours ? `${o.actualHours} h` : null,
      };
    });
  }, [currentFilteredOrders, ordersMode, maintenanceSchedule.t0Date]);

  // Segmentación Jerárquica de 4 niveles para la Columna Derecha:
  // Máquina/Servicio -> Especialidad -> Mantenedor -> Número de OT
  const hierarchicalOrders = useMemo(() => {
    const baseList = currentFilteredOrders.filter((o) =>
      ordersMode === "completed" ? o.status === 2 : true
    );

    // Nivel 1: Máquina o Servicio
    const machineBuckets = new Map();

    for (const o of baseList) {
      const parsed = parseMachineCode(o.nUnidad);
      const machineKey = parsed.machineName || parsed.machineCode || "GENERAL";
      const machineTitle = getMachineOrServiceLabel(machineKey);

      if (!machineBuckets.has(machineKey)) {
        machineBuckets.set(machineKey, {
          machineCode: machineKey,
          machineName: machineTitle,
          specialities: new Map(),
          totalOrders: 0,
          totalHours: 0,
        });
      }

      const mBucket = machineBuckets.get(machineKey);
      mBucket.totalOrders += 1;
      if (Number.isFinite(o.actualHours)) {
        mBucket.totalHours += o.actualHours;
      }

      // Nivel 2: Especialidad
      const specKey = o.speciality || "0";
      if (!mBucket.specialities.has(specKey)) {
        mBucket.specialities.set(specKey, {
          specKey,
          specLabel: getSpecialityLabel(specKey),
          maintainers: new Map(),
          totalOrders: 0,
        });
      }

      const sBucket = mBucket.specialities.get(specKey);
      sBucket.totalOrders += 1;

      // Nivel 3: Mantenedor
      const maintKey = o.assigneeCode || 0;
      if (!sBucket.maintainers.has(maintKey)) {
        sBucket.maintainers.set(maintKey, {
          maintainerCode: maintKey,
          maintainerName: o.assigneeName,
          orders: [],
          totalHours: 0,
        });
      }

      const maintBucket = sBucket.maintainers.get(maintKey);
      if (Number.isFinite(o.actualHours)) {
        maintBucket.totalHours += o.actualHours;
      }

      // Nivel 4: Orden de Trabajo
      maintBucket.orders.push(o);
    }

    return Array.from(machineBuckets.values()).map((m) => ({
      ...m,
      specialities: Array.from(m.specialities.values()).map((s) => ({
        ...s,
        maintainers: Array.from(s.maintainers.values()).map((maint) => ({
          ...maint,
          orders: maint.orders.sort((a, b) => Number(a.code) - Number(b.code)),
        })),
      })),
    }));
  }, [currentFilteredOrders, ordersMode]);

  // Alternar despliegue de tareas de una orden
  const toggleOrderTasks = (code) => {
    setExpandedTasksOrder((prev) => ({
      ...prev,
      [code]: !prev[code],
    }));
  };

  // Desplazar suavemente a una OT específica al seleccionarla desde la línea de tiempo
  const scrollToOrder = (orderCode) => {
    setHighlightedOrderCode(orderCode);
    const element = document.getElementById(`ot-card-${orderCode}`);
    if (element) {
      element.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    setTimeout(() => {
      setHighlightedOrderCode(null);
    }, 2500);
  };

  // Validación de acceso por rol
  if (!isAdmin && !isSupervisor) {
    return (
      <div className="p-6">
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          Esta vista está disponible únicamente para supervisores y administradores.
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-slate-50/50 pb-12 text-slate-800">
      <div className="space-y-4">
        {/* ========================================================= */}
        {/* FILA 1: FILTROS PRINCIPALES (Especialidad, Semana, Máquina, Servicio, Unidad, Búsqueda) */}
        {/* ========================================================= */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
          {/* Fila superior de filtros */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {/* 1. Selector de Especialidad */}
            <div>
              <label
                htmlFor="select-speciality"
                className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500"
              >
                Especialidad
              </label>
              <select
                id="select-speciality"
                className="select select-bordered select-sm w-full font-medium text-slate-700 bg-white"
                value={specialityFilter}
                onChange={(e) => setSpecialityFilter(e.target.value)}
              >
                <option value="all">Todas las especialidades</option>
                <option value="2">Mecánica</option>
                <option value="1">Eléctrica</option>
                <option value="3">Autónomo</option>
              </select>
            </div>

            {/* 2. Selector de Semana */}
            <div>
              <label
                htmlFor="select-week"
                className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500"
              >
                Semana
              </label>
              <select
                id="select-week"
                className="select select-bordered select-sm w-full font-medium text-slate-700 bg-white"
                value={weekFilter}
                onChange={(e) => setWeekFilter(e.target.value)}
              >
                <option value="all">Todas las semanas</option>
                {availableWeeks.map((w) => (
                  <option key={w.key} value={w.key}>
                    {w.label} {w.isCurrent ? "(Semana en curso)" : ""}
                  </option>
                ))}
              </select>
            </div>

            {/* 3. Selector de Máquina */}
            <div>
              <label
                htmlFor="select-machine"
                className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500"
              >
                Máquina
              </label>
              <select
                id="select-machine"
                className="select select-bordered select-sm w-full font-medium text-slate-700 bg-white"
                value={selectMachine}
                onChange={handleChangeMachine}
              >
                <option value="">Todas las máquinas</option>
                {Object.entries(MACHINES).map(([key, value]) => (
                  <option key={key} value={key}>
                    {value} ({key})
                  </option>
                ))}
              </select>
            </div>

            {/* 4. Selector de Servicio */}
            <div>
              <label
                htmlFor="select-services"
                className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500"
              >
                Servicio
              </label>
              <select
                id="select-services"
                className="select select-bordered select-sm w-full font-medium text-slate-700 bg-white"
                value={selectServices}
                onChange={handleChangeServices}
              >
                <option value="">Todos los servicios</option>
                {Object.entries(SERVICES).map(([key, value]) => (
                  <option key={key} value={key}>
                    {value} ({key})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Segunda fila de filtros: N° Unidad, Buscador y Botón Actualizar */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 items-end pt-1 border-t border-slate-100">
            {/* 5. Selector N° Unidad */}
            <div className="lg:col-span-5">
              <label
                htmlFor="select-unit"
                className="mb-1 block text-xs font-semibold uppercase tracking-wider text-blue-700 flex items-center justify-between"
              >
                <span>N° Unidad</span>
                {availableUnits.length > 0 && (
                  <span className="text-[10px] text-slate-400 font-normal font-mono">
                    {availableUnits.length} disponibles
                  </span>
                )}
              </label>
              <select
                id="select-unit"
                className={`select select-bordered select-sm w-full font-medium text-slate-700 bg-white ${selectUnit ? "border-blue-500 bg-blue-50/40 text-blue-900 font-semibold" : ""
                  }`}
                value={selectUnit}
                onChange={handleChangeUnit}
              >
                <option value="">Todas las unidades</option>
                {availableUnits.map(({ unit, completed, total }) => (
                  <option key={unit} value={unit}>
                    {unit} ({completed} realiz. / {total} total)
                  </option>
                ))}
              </select>
            </div>

            {/* 6. Buscador Rápido de Texto */}
            <div className="lg:col-span-5">
              <label
                htmlFor="search-query"
                className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500"
              >
                Búsqueda Rápida
              </label>
              <input
                id="search-query"
                type="text"
                placeholder="N° OT, unidad, descripción, mantenedor..."
                className="input input-bordered input-sm w-full text-slate-700 bg-white placeholder:text-slate-400 font-mono text-xs"
                value={searchTerm}
                onChange={handleSearchChange}
              />
            </div>

            {/* 7. Botón Actualizar */}
            <div className="lg:col-span-2">
              <button
                type="button"
                onClick={reloadData}
                disabled={loading}
                className="btn btn-outline btn-sm w-full h-[32px] justify-center gap-1.5 text-slate-700 border-slate-300 hover:bg-slate-50 cursor-pointer"
                title="Recargar datos desde el servidor"
              >
                <svg
                  className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                  />
                </svg>
                <span>{loading ? "Cargando..." : "Actualizar"}</span>
              </button>
            </div>
          </div>

          {/* Chips de filtros activos y reseteo */}
          {hasActiveFilters && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
              <span className="font-semibold text-slate-500 text-[11px] uppercase tracking-wider">
                Filtros activos:
              </span>
              {specialityFilter !== "all" && (
                <span className="inline-flex items-center gap-1 rounded-md bg-blue-100 px-2 py-0.5 text-blue-800 font-medium">
                  Esp: {getSpecialityLabel(specialityFilter)}
                  <button
                    type="button"
                    onClick={() => setSpecialityFilter("all")}
                    className="hover:text-blue-950 font-bold ml-0.5 cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              )}
              {weekFilter !== "all" && (
                <span className="inline-flex items-center gap-1 rounded-md bg-indigo-100 px-2 py-0.5 text-indigo-800 font-medium">
                  {weekFilter}
                  <button
                    type="button"
                    onClick={() => setWeekFilter("all")}
                    className="hover:text-indigo-950 font-bold ml-0.5 cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              )}
              {selectMachine && (
                <span className="inline-flex items-center gap-1 rounded-md bg-blue-100 px-2 py-0.5 text-blue-800 font-medium">
                  Máquina: {MACHINES[selectMachine] || selectMachine}
                  <button
                    type="button"
                    onClick={() => setSelectMachine("")}
                    className="hover:text-blue-950 font-bold ml-0.5 cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              )}
              {selectServices && (
                <span className="inline-flex items-center gap-1 rounded-md bg-indigo-100 px-2 py-0.5 text-indigo-800 font-medium">
                  Servicio: {SERVICES[selectServices] || selectServices}
                  <button
                    type="button"
                    onClick={() => setSelectServices("")}
                    className="hover:text-indigo-950 font-bold ml-0.5 cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              )}
              {selectUnit && (
                <span className="inline-flex items-center gap-1 rounded-md bg-cyan-100 px-2 py-0.5 text-cyan-800 font-medium max-w-[280px] truncate">
                  Unidad: {selectUnit}
                  <button
                    type="button"
                    onClick={() => setSelectUnit("")}
                    className="hover:text-cyan-950 font-bold ml-0.5 cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              )}
              {searchTerm.trim() && (
                <span className="inline-flex items-center gap-1 rounded-md bg-slate-200 px-2 py-0.5 text-slate-800 font-mono text-[11px]">
                  &quot;{searchTerm}&quot;
                  <button
                    type="button"
                    onClick={() => setSearchTerm("")}
                    className="hover:text-slate-950 font-bold ml-0.5 cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              )}
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-xs text-blue-600 hover:text-blue-800 hover:underline font-semibold ml-auto cursor-pointer"
              >
                Limpiar todos
              </button>
            </div>
          )}
        </section>

        {/* ========================================================= */}
        {/* FILA 2: SELECTOR DE FECHA (Horizontal) Y JERARQUÍA ACTIVA */}
        {/* ========================================================= */}
        <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            {/* Izquierda: Desplazamiento Horizontal para Fechas */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Selector de Fecha
                </span>
                <span className="text-xs font-mono text-slate-400">
                  {availableDates.length} fecha{availableDates.length === 1 ? "" : "s"} disponible{availableDates.length === 1 ? "" : "s"}
                </span>
              </div>

              {availableDates.length === 0 ? (
                <div className="py-2 text-xs text-slate-400 italic">
                  No hay fechas con registros para los filtros seleccionados.
                </div>
              ) : (
                <div
                  ref={dateScrollRef}
                  className="flex items-center gap-2 overflow-x-auto whitespace-nowrap pb-2 pt-1 scrollbar-thin"
                >
                  {availableDates.map((d) => {
                    const isSelected = selectedDate === d.isoDate;
                    return (
                      <button
                        key={d.isoDate}
                        type="button"
                        onClick={() => setSelectedDate(d.isoDate)}
                        className={`inline-flex flex-col items-center justify-center rounded-lg border px-3 py-1.5 text-xs transition-all duration-150 cursor-pointer ${isSelected
                          ? "border-blue-600 bg-blue-600 text-white shadow-xs font-semibold"
                          : "border-slate-200 bg-slate-50/80 text-slate-700 hover:bg-slate-100 hover:border-slate-300"
                          }`}
                      >
                        <span className={`text-[10px] tracking-wider ${isSelected ? "text-blue-100" : "text-slate-500"}`}>
                          {d.dayShort}
                        </span>
                        <span className="font-mono text-sm leading-tight">
                          {d.dayMonth}
                        </span>
                        <span
                          className={`mt-0.5 text-[9px] px-1.5 py-0.2 rounded-full font-mono ${isSelected
                            ? "bg-blue-700 text-white"
                            : d.completed > 0
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-slate-200 text-slate-600"
                            }`}
                        >
                          {d.completed} Realiz.
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Derecha: Organización Jerárquica e Indicador de Ruta */}
            <div className="flex flex-col gap-1 border-t border-slate-100 pt-2 lg:border-t-0 lg:border-l lg:pl-4 lg:pt-0 shrink-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Organización
              </span>
              <div className="flex flex-wrap items-center gap-1 text-xs font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5">
                <span className="font-semibold text-slate-800">
                  [{specialityFilter === "all" ? "Todas Esp." : getSpecialityLabel(specialityFilter)}]
                </span>
                <span className="text-slate-400">→</span>
                <span className="text-slate-700">
                  [{weekFilter === "all" ? "Todas Sem." : weekFilter}]
                </span>
                <span className="text-slate-400">→</span>
                <span className="text-slate-700">
                  [{selectMachine ? (MACHINES[selectMachine] || selectMachine) : selectServices ? (SERVICES[selectServices] || selectServices) : "Todas Máq./Serv."}]
                </span>
                {selectUnit && (
                  <>
                    <span className="text-slate-400">→</span>
                    <span className="text-slate-700 truncate max-w-[130px]" title={selectUnit}>
                      [{selectUnit}]
                    </span>
                  </>
                )}
                <span className="text-slate-400">→</span>
                <span className="font-semibold text-blue-700">
                  [{selectedDate ? formatChileDate(selectedDate) : "Sin fecha"}]
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* ========================================================= */}
        {/* PANEL DE ESTADÍSTICAS (Las demás órdenes son estadísticas) */}
        {/* ========================================================= */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {/* 1. Realizadas / Completadas (Destacado Principal) */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                Realizadas
              </span>
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold font-mono text-emerald-900">
                {statistics.completed}
              </span>
              <span className="text-xs text-emerald-700 font-medium">
                ({statistics.complianceRate}%)
              </span>
            </div>
            <p className="text-[10px] text-emerald-700 mt-0.5">
              {statistics.totalActualHours.toFixed(1)} h ejecutadas
            </p>
          </div>

          {/* 2. En Progreso */}
          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                En Progreso
              </span>
              <span className="h-2 w-2 rounded-full bg-blue-500" />
            </div>
            <div className="mt-1">
              <span className="text-2xl font-bold font-mono text-slate-900">
                {statistics.inProgress}
              </span>
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5">
              En ejecución activa
            </p>
          </div>

          {/* 3. Pendientes */}
          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Pendientes
              </span>
              <span className="h-2 w-2 rounded-full bg-amber-500" />
            </div>
            <div className="mt-1">
              <span className="text-2xl font-bold font-mono text-slate-900">
                {statistics.pending}
              </span>
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5">
              Por iniciar o asignar
            </p>
          </div>

          {/* 4. Vencidas */}
          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Vencidas
              </span>
              <span className="h-2 w-2 rounded-full bg-rose-500" />
            </div>
            <div className="mt-1">
              <span className="text-2xl font-bold font-mono text-rose-700">
                {statistics.expired}
              </span>
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5">
              Plazo superado
            </p>
          </div>

          {/* 5. Anuladas */}
          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Anuladas
              </span>
              <span className="h-2 w-2 rounded-full bg-slate-400" />
            </div>
            <div className="mt-1">
              <span className="text-2xl font-bold font-mono text-slate-700">
                {statistics.canceled}
              </span>
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5">
              Con justificación
            </p>
          </div>

          {/* 6. Desvío Neto Horas */}
          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Desvío Promedio
              </span>
            </div>
            <div className="mt-1">
              <span className={`text-2xl font-mono ${deviationClassName(statistics.avgDeviation)}`}>
                {formatDeviationValue(statistics.avgDeviation)}
              </span>
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5">
              Estimadas: {statistics.totalEstimatedHours.toFixed(1)} h
            </p>
          </div>
        </section>

        {/* ========================================================= */}
        {/* CUERPO PRINCIPAL: COLUMNA IZQUIERDA Y COLUMNA DERECHA */}
        {/* ========================================================= */}
        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500 shadow-2xs">
            Cargando registros de mantenimiento y estadísticas...
          </div>
        ) : error ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            {error}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
            {/* ------------------------------------------------------------- */}
            {/* COLUMNA IZQUIERDA: HORARIO (Relativo a inicio de mantenimiento) */}
            {/* ------------------------------------------------------------- */}
            <aside className="lg:col-span-4 xl:col-span-3 space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                <header className="border-b border-slate-100 pb-3">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-slate-800">
                    Horario Mantenimiento
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Relativo a inicio de primera pauta (T0)
                  </p>
                </header>

                {/* Métricas clave del horario del día */}
                <div className="mt-3 grid grid-cols-2 gap-2 border-b border-slate-100 pb-3 text-xs">
                  <div className="rounded-lg bg-slate-50 p-2 border border-slate-100">
                    <span className="text-[10px] font-semibold uppercase text-slate-400 block">
                      Inicio (T0)
                    </span>
                    <span className="font-mono text-base font-bold text-slate-800">
                      {maintenanceSchedule.t0Clock}
                    </span>
                    <span className="text-[9px] text-slate-400 block mt-0.5">
                      Primera pauta
                    </span>
                  </div>

                  <div className="rounded-lg bg-slate-50 p-2 border border-slate-100">
                    <span className="text-[10px] font-semibold uppercase text-slate-400 block">
                      Hora fin
                    </span>
                    <span className="font-mono text-base font-bold text-slate-800">
                      {maintenanceSchedule.tEndClock}
                    </span>
                    <span className="text-[9px] text-slate-400 block mt-0.5">
                      Cierre última pauta (fecha_fin)
                    </span>
                  </div>

                  <div className="rounded-lg bg-slate-50 p-2 border border-slate-100 col-span-2 flex items-center justify-between">
                    <span className="text-slate-500">Duración de jornada:</span>
                    <span className="font-mono font-semibold text-slate-800">
                      {maintenanceSchedule.totalDurationHours
                        ? `${maintenanceSchedule.totalDurationHours} h`
                        : "N/D"}
                    </span>
                  </div>
                </div>

                {/* Línea de tiempo relativa interactiva */}
                <div className="mt-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Línea de Tiempo
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {timelineMilestones.length} hito{timelineMilestones.length === 1 ? "" : "s"}
                    </span>
                  </div>

                  {timelineMilestones.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400 italic">
                      No hay horarios registrados para esta fecha.
                    </div>
                  ) : (
                    <div className="max-h-[500px] overflow-y-auto space-y-2 pr-1 scrollbar-thin">
                      {timelineMilestones.map((item) => (
                        <button
                          key={item.code}
                          type="button"
                          onClick={() => scrollToOrder(item.code)}
                          className="w-full text-left group flex items-start gap-2.5 p-2 rounded-lg border border-slate-100 hover:border-blue-300 hover:bg-blue-50/50 transition-colors cursor-pointer"
                        >
                          <div className="flex flex-col items-center pt-0.5 shrink-0">
                            <span className="font-mono text-xs font-bold text-slate-700 group-hover:text-blue-700">
                              {item.clockStr}
                            </span>
                            <span className="font-mono text-[10px] text-blue-600 bg-blue-50 px-1 rounded mt-0.5 font-medium">
                              {item.relativeStr}
                            </span>
                          </div>

                          <div className="min-w-0 flex-1 border-l border-slate-200 pl-2">
                            <div className="flex items-center justify-between">
                              <span className="font-mono text-xs font-bold text-slate-800">
                                #{item.code}
                              </span>
                              {item.duration && (
                                <span className="font-mono text-[10px] text-slate-500">
                                  {item.duration}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600 truncate">
                              {item.machineName}
                            </p>
                            <p className="text-[10px] text-slate-400 truncate">
                              {item.assigneeName}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </aside>

            {/* ------------------------------------------------------------- */}
            {/* COLUMNA DERECHA: MANTENIMIENTO (Jerarquía de 4 niveles)      */}
            {/* ------------------------------------------------------------- */}
            <main className="lg:col-span-8 xl:col-span-9 space-y-3">
              {/* Barra de Encabezado y Selector de Modo de Órdenes */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
                <div>
                  <h2 className="text-sm font-bold uppercase tracking-wider text-slate-800">
                    Mantenimiento Ejecutado
                  </h2>
                  <p className="text-xs text-slate-500">
                    Fecha:{" "}
                    <strong className="text-slate-700">
                      {selectedDate ? formatChileDate(selectedDate) : "Todas las fechas"}
                    </strong>{" "}
                    • Segmentado por: Máquina/Servicio → Especialidad → Mantenedor → OT
                  </p>
                </div>

                {/* Filtro Principal de Vista: Realizadas principalmente / Todas */}
                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => setOrdersMode("completed")}
                    className={`px-3 py-1 rounded-md font-semibold transition-all cursor-pointer ${ordersMode === "completed"
                      ? "bg-white text-emerald-800 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                      }`}
                  >
                    Realizadas ({statistics.completed})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrdersMode("all")}
                    className={`px-3 py-1 rounded-md font-semibold transition-all cursor-pointer ${ordersMode === "all"
                      ? "bg-white text-blue-800 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                      }`}
                  >
                    Todas ({statistics.total})
                  </button>
                </div>
              </div>

              {/* Contenedor Principal con Scroll Vertical para Datos */}
              <div className="max-h-[calc(100vh-280px)] overflow-y-auto space-y-4 pr-1 scrollbar-thin">
                {hierarchicalOrders.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-white p-12 text-center shadow-2xs">
                    <p className="text-sm font-semibold text-slate-700">
                      No hay órdenes {ordersMode === "completed" ? "realizadas" : "registradas"} para los criterios activos.
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Prueba seleccionando otra fecha en el selector horizontal superior o cambiando los filtros.
                    </p>
                    {ordersMode === "completed" && statistics.total > 0 && (
                      <button
                        type="button"
                        onClick={() => setOrdersMode("all")}
                        className="mt-4 btn btn-sm btn-outline text-xs text-blue-600 border-blue-300"
                      >
                        Ver las {statistics.total} órdenes de esta fecha (incluye pendientes y en progreso)
                      </button>
                    )}
                  </div>
                ) : (
                  hierarchicalOrders.map((mGroup) => (
                    /* ================================================= */
                    /* NIVEL 1: MÁQUINA O SERVICIO                       */
                    /* ================================================= */
                    <div
                      key={mGroup.machineCode}
                      className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden"
                    >
                      {/* Header de Máquina o Servicio */}
                      <header className="flex flex-wrap items-center justify-between gap-2 bg-slate-100/80 px-4 py-3 border-b border-slate-200">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold bg-white border border-slate-300 text-slate-800 px-2 py-0.5 rounded shadow-2xs">
                            {mGroup.machineCode}
                          </span>
                          <h3 className="text-sm font-bold text-slate-900">
                            {mGroup.machineName}
                          </h3>
                        </div>

                        <div className="flex items-center gap-3 text-xs">
                          <span className="font-semibold text-slate-700">
                            {mGroup.totalOrders} {mGroup.totalOrders === 1 ? "OT" : "OTs"}
                          </span>
                          <span className="font-mono font-medium text-slate-600 bg-white px-2 py-0.5 rounded border border-slate-200">
                            {mGroup.totalHours.toFixed(1)} h totales
                          </span>
                        </div>
                      </header>

                      {/* Contenido de Máquina */}
                      <div className="p-3 space-y-4">
                        {mGroup.specialities.map((sGroup) => (
                          /* ============================================= */
                          /* NIVEL 2: ESPECIALIDAD                         */
                          /* ============================================= */
                          <div
                            key={sGroup.specKey}
                            className="rounded-lg border border-slate-100 bg-slate-50/50 p-3"
                          >
                            <div className="flex items-center justify-between mb-3 border-b border-slate-200/60 pb-2">
                              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                                Especialidad: {sGroup.specLabel}
                              </span>
                              <span className="text-xs font-mono text-slate-500">
                                {sGroup.totalOrders} {sGroup.totalOrders === 1 ? "orden" : "órdenes"}
                              </span>
                            </div>

                            {/* Contenido de Especialidad */}
                            <div className="space-y-3">
                              {sGroup.maintainers.map((maintGroup) => (
                                /* ========================================= */
                                /* NIVEL 3: MANTENEDOR                       */
                                /* ========================================= */
                                <div
                                  key={maintGroup.maintainerCode}
                                  className="rounded-lg border border-slate-200 bg-white p-3 shadow-2xs"
                                >
                                  {/* Encabezado del Mantenedor */}
                                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 mb-2">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-bold text-slate-800">
                                        {maintGroup.maintainerName}
                                      </span>
                                      {maintGroup.maintainerCode > 0 && (
                                        <span className="font-mono text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                          #{maintGroup.maintainerCode}
                                        </span>
                                      )}
                                    </div>

                                    <div className="flex items-center gap-2 text-xs">
                                      <span className="text-slate-600">
                                        {maintGroup.orders.length} OTs
                                      </span>
                                      <span className="font-mono text-slate-600 bg-slate-50 px-2 py-0.5 rounded border border-slate-200 text-[11px]">
                                        {maintGroup.totalHours.toFixed(1)} h
                                      </span>
                                    </div>
                                  </div>

                                  {/* Lista de Órdenes del Mantenedor */}
                                  <div className="space-y-2">
                                    {maintGroup.orders.map((order) => {
                                      /* ================================= */
                                      /* NIVEL 4: NÚMERO DE OT             */
                                      /* ================================= */
                                      const statusCfg =
                                        STATUS_CONFIG[order.status] || STATUS_CONFIG[0];
                                      const isExpanded = !!expandedTasksOrder[order.code];
                                      const isHighlighted =
                                        highlightedOrderCode === order.code;

                                      return (
                                        <article
                                          key={order.code}
                                          id={`ot-card-${order.code}`}
                                          className={`rounded-lg border p-3 transition-all duration-200 ${isHighlighted
                                            ? "border-blue-500 ring-2 ring-blue-200 bg-blue-50/20"
                                            : "border-slate-200 bg-white hover:border-slate-300"
                                            }`}
                                        >
                                          {/* Fila Superior de la OT */}
                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                              <span className="font-mono font-bold text-xs bg-slate-900 text-white px-2 py-0.5 rounded">
                                                OT #{order.code}
                                              </span>
                                              <span className="font-medium text-xs text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                                                {order.nUnidad}
                                              </span>
                                            </div>

                                            {/* Badges de Estado y Horas */}
                                            <div className="flex items-center gap-2 text-xs">
                                              <span
                                                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${statusCfg.badge}`}
                                              >
                                                <span
                                                  className={`h-1.5 w-1.5 rounded-full ${statusCfg.dot}`}
                                                />
                                                {statusCfg.label}
                                              </span>

                                              {/* Horas Reales vs Estimadas */}
                                              <div className="flex items-center gap-1 font-mono text-[11px] bg-slate-50 border border-slate-200 px-2 py-0.5 rounded">
                                                <span className="text-slate-500">Real:</span>
                                                <strong className="text-slate-800">
                                                  {formatHoursValue(order.actualHours)}
                                                </strong>
                                                <span className="text-slate-400">/</span>
                                                <span className="text-slate-500">Est:</span>
                                                <span className="text-slate-700">
                                                  {formatHoursValue(order.estimatedHours)}
                                                </span>
                                              </div>

                                              {Number.isFinite(order.deviation) && (
                                                <span
                                                  className={`text-[11px] font-mono ${deviationClassName(
                                                    order.deviation
                                                  )}`}
                                                >
                                                  ({formatDeviationValue(order.deviation)})
                                                </span>
                                              )}
                                            </div>
                                          </div>

                                          {/* Descripción de la OT */}
                                          <p className="mt-2 text-xs text-slate-700 leading-relaxed">
                                            {order.description}
                                          </p>

                                          {/* Tiempos de Ejecución y Acciones */}
                                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
                                            <div className="flex items-center gap-3">
                                              {order.startTime && (
                                                <span>
                                                  Inicio:{" "}
                                                  <strong className="text-slate-700 font-mono">
                                                    {formatClockTime(order.startTime)}
                                                  </strong>
                                                </span>
                                              )}
                                              {order.endTime && (
                                                <span>
                                                  Fin (fecha_fin):{" "}
                                                  <strong className="text-slate-700 font-mono">
                                                    {formatClockTime(order.endTime)}
                                                  </strong>
                                                </span>
                                              )}
                                            </div>

                                            {/* Despliegue de Pautas / Tareas */}
                                            {order.tasks.length > 0 && (
                                              <button
                                                type="button"
                                                onClick={() => toggleOrderTasks(order.code)}
                                                className="text-xs font-semibold text-blue-600 hover:text-blue-800 cursor-pointer"
                                              >
                                                {isExpanded ? "Ocultar pautas" : `Ver pautas (${order.tasks.length})`}
                                              </button>
                                            )}
                                          </div>

                                          {/* Lista Desplegable de Pautas / Tareas */}
                                          {isExpanded && order.tasks.length > 0 && (
                                            <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
                                              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block">
                                                Pautas y Tareas Técnicas
                                              </span>
                                              <div className="divide-y divide-slate-200/60">
                                                {order.tasks.map((task, tIdx) => {
                                                  const isTaskDone = Number(task?.status) === 2;
                                                  const taskDesc =
                                                    task?.Descripcion ||
                                                    task?.nombre ||
                                                    `Tarea #${tIdx + 1}`;
                                                  const taskEst =
                                                    task?.["Hs Estim"] ?? task?.h_estimadas;
                                                  const taskEndObj = parseToDate(
                                                    task?.fecha_fin || task?.completed_at || task?.end_task || task?.date_completed
                                                  );
                                                  const maintObs =
                                                    typeof task?.obs_assigned_to === "string"
                                                      ? task.obs_assigned_to.trim()
                                                      : "";

                                                  return (
                                                    <div
                                                      key={tIdx}
                                                      className="py-1.5 text-xs flex flex-col gap-1"
                                                    >
                                                      <div className="flex items-start justify-between gap-2">
                                                        <div className="flex items-start gap-1.5">
                                                          <span
                                                            className={`mt-1 h-2 w-2 rounded-full shrink-0 ${isTaskDone
                                                              ? "bg-emerald-500"
                                                              : "bg-slate-300"
                                                              }`}
                                                          />
                                                          <span className="text-slate-800 font-medium">
                                                            {taskDesc}
                                                          </span>
                                                        </div>

                                                        <div className="flex items-center gap-2 shrink-0">
                                                          {taskEst && (
                                                            <span className="font-mono text-[10px] text-slate-500">
                                                              {taskEst} h est.
                                                            </span>
                                                          )}
                                                          {isTaskDone && taskEndObj && (
                                                            <span className="font-mono text-[10px] text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                                                              Fin: {formatClockTime(taskEndObj)}
                                                            </span>
                                                          )}
                                                        </div>
                                                      </div>

                                                      {maintObs && (
                                                        <p className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded px-2 py-1 italic ml-3.5">
                                                          Obs: {maintObs}
                                                        </p>
                                                      )}
                                                    </div>
                                                  );
                                                })}
                                              </div>
                                            </div>
                                          )}
                                        </article>
                                      );
                                    })}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </main>
          </div>
        )}
      </div>
    </div>
  );
}
