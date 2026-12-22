/**
 * Componente: OrdersStats (component_ordersStats.jsx)
 * Vista de Administrador para análisis de órdenes:
 * - Cantidad de órdenes agrupadas por "Fecha Inicio / Emisión" (por Día, Semana o Mes)
 * - Cantidad de órdenes por "status" (KPIs, distribución visual y filtros interactivos)
 * - Desglose de estados dentro de cada grupo de fecha
 * - Acordeón para inspeccionar las órdenes pertenecientes a cada fecha
 * - Exportación de resumen a CSV y filtros por especialidad, máquina y búsqueda
 */

import React, { useState, useEffect, useMemo, useCallback } from "react";
import { listOrders, listUsers } from "@/utils/APIdb";
import {
  MACHINES,
  SERVICES,
  parseMachineCode,
  matchesMachine,
  matchesService,
  matchesUnit,
  matchesSearchTerm,
  getAvailableUnits,
  parseAnyOrderDate,
  getISOWeekAndYear,
  isOrderChecklistEmpty,
  isOrderExecutionDateToday,
} from "@/utils/orderFilters";

// Configuración de Estados de Orden
const STATUS_CONFIG = {
  0: {
    id: 0,
    label: "Pendiente",
    badge: "bg-amber-50 text-amber-800 border-amber-200",
    dot: "bg-amber-500",
    barColor: "bg-amber-400",
    textColor: "text-amber-700",
    bgLight: "bg-amber-50",
    borderActive: "border-amber-400 ring-2 ring-amber-200",
  },
  1: {
    id: 1,
    label: "En progreso",
    badge: "bg-blue-50 text-blue-800 border-blue-200",
    dot: "bg-blue-500",
    barColor: "bg-blue-500",
    textColor: "text-blue-700",
    bgLight: "bg-blue-50",
    borderActive: "border-blue-400 ring-2 ring-blue-200",
  },
  2: {
    id: 2,
    label: "Completada",
    badge: "bg-emerald-50 text-emerald-800 border-emerald-200",
    dot: "bg-emerald-500",
    barColor: "bg-emerald-500",
    textColor: "text-emerald-700",
    bgLight: "bg-emerald-50",
    borderActive: "border-emerald-400 ring-2 ring-emerald-200",
  },
  3: {
    id: 3,
    label: "Anulada",
    badge: "bg-slate-100 text-slate-700 border-slate-200",
    dot: "bg-slate-400",
    barColor: "bg-slate-400",
    textColor: "text-slate-600",
    bgLight: "bg-slate-50",
    borderActive: "border-slate-400 ring-2 ring-slate-200",
  },
  4: {
    id: 4,
    label: "Vencida",
    badge: "bg-rose-50 text-rose-800 border-rose-200",
    dot: "bg-rose-500",
    barColor: "bg-rose-500",
    textColor: "text-rose-700",
    bgLight: "bg-rose-50",
    borderActive: "border-rose-400 ring-2 ring-rose-200",
  },
};

const SPECIALITY_LABELS = {
  1: "Eléctrico",
  2: "Mecánico",
  3: "Autónomo",
};

const MONTH_NAMES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

const DAY_NAMES = [
  "Domingo",
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
];

// Obtener status normalizado de una orden
const getOrderStatus = (order) => {
  const status = Number(order?.info?.status);
  return Number.isFinite(status) ? status : 0;
};

// Extraer y normalizar información de "Fecha Inicio / Emisión"
const getEmissionDateInfo = (order) => {
  const raw =
    order?.info?.["F inicial"] ??
    order?.info?.["F_inicial"] ??
    order?.info?.["Fecha Inicio"] ??
    order?.info?.fecha_inicio ??
    null;

  if (!raw) {
    return {
      raw: null,
      hasDate: false,
      date: null,
      dayKey: "SIN_FECHA",
      dayLabel: "Sin fecha registrada",
      subLabel: "Órdenes sin campo de fecha inicial",
      weekKey: "SIN_FECHA",
      weekLabel: "Sin fecha registrada",
      monthKey: "SIN_FECHA",
      monthLabel: "Sin fecha registrada",
      sortTimestamp: 0,
      isoDate: null,
      displayDate: "Sin fecha",
    };
  }

  const d = parseAnyOrderDate(raw);
  if (!d) {
    const str = String(raw).trim();
    return {
      raw,
      hasDate: false,
      date: null,
      dayKey: str,
      dayLabel: str,
      subLabel: "Formato de fecha no estándar",
      weekKey: str,
      weekLabel: str,
      monthKey: str,
      monthLabel: str,
      sortTimestamp: 0,
      isoDate: null,
      displayDate: str,
    };
  }

  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const isoDate = `${yyyy}-${mm}-${dd}`;
  const displayDate = `${dd}/${mm}/${yyyy}`;
  const dayName = DAY_NAMES[d.getDay()];

  // Información de Semana ISO
  const weekInfo = getISOWeekAndYear(d);
  const weekNum = weekInfo ? String(weekInfo.week).padStart(2, "0") : "??";
  const weekYear = weekInfo ? weekInfo.year : yyyy;
  const weekKey = `${weekYear}-W${weekNum}`;
  const weekLabel = `Semana ${weekNum} (${weekYear})`;

  // Información de Mes
  const monthKey = `${yyyy}-${mm}`;
  const monthLabel = `${MONTH_NAMES[d.getMonth()]} ${yyyy}`;

  return {
    raw,
    hasDate: true,
    date: d,
    dayKey: isoDate,
    dayLabel: `${displayDate} (${dayName})`,
    subLabel: `Semana ${weekNum} • ${MONTH_NAMES[d.getMonth()]} ${yyyy}`,
    weekKey,
    weekLabel,
    monthKey,
    monthLabel,
    sortTimestamp: d.getTime(),
    isoDate,
    displayDate,
    dayName,
  };
};

export default function OrdersStats() {
  const [orders, setOrders] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Estados de Configuración de Agrupación
  // 'day' = Por Fecha (Día exacto), 'week' = Por Semana ISO, 'month' = Por Mes
  const [groupMode, setGroupMode] = useState("week");

  // Orden de los grupos: 'date-desc', 'date-asc', 'count-desc', 'count-asc'
  const [sortOrder, setSortOrder] = useState("date-desc");

  // Filtros
  const [selectedStatus, setSelectedStatus] = useState("all"); // 'all' o 0, 1, 2, 3, 4
  const [specialityFilter, setSpecialityFilter] = useState("all"); // 'all', '1', '2'
  const [selectMachine, setSelectMachine] = useState("");
  const [selectServices, setSelectServices] = useState("");
  const [selectUnit, setSelectUnit] = useState("");
  const [searchTerm, setSearchTerm] = useState("");

  // Estado de grupos expandidos (acordeón de fechas)
  const [expandedGroups, setExpandedGroups] = useState({});

  // Filtro de status específico dentro del acordeón expandido: { [groupKey]: statusId | 'all' }
  const [groupStatusFilter, setGroupStatusFilter] = useState({});

  // Carga inicial y recarga
  const loadData = useCallback(async () => {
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
      console.error("[OrdersStats] Error al cargar órdenes:", err);
      setError(err?.message || "No se pudieron cargar los datos de órdenes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Suscripción a eventos de cambios en órdenes
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleRefresh = () => loadData();
    window.addEventListener("orders:changed", handleRefresh);
    window.addEventListener("users:changed", handleRefresh);
    return () => {
      window.removeEventListener("orders:changed", handleRefresh);
      window.removeEventListener("users:changed", handleRefresh);
    };
  }, [loadData]);

  // Mapa de usuarios por código para obtener el nombre del mantenedor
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

  // Unidades disponibles según máquina o servicio seleccionado
  const availableUnits = useMemo(() => {
    return getAvailableUnits(orders, selectMachine, selectServices);
  }, [orders, selectMachine, selectServices]);

  // Handlers para filtros mutuamente excluyentes (Máquina / Servicio)
  const handleSelectMachine = (e) => {
    const val = e.target.value;
    setSelectServices("");
    setSelectMachine(val);
    setSelectUnit("");
  };

  const handleSelectServices = (e) => {
    const val = e.target.value;
    setSelectMachine("");
    setSelectServices(val);
    setSelectUnit("");
  };

  const handleResetFilters = () => {
    setSelectedStatus("all");
    setSpecialityFilter("all");
    setSelectMachine("");
    setSelectServices("");
    setSelectUnit("");
    setSearchTerm("");
  };

  const hasActiveFilters =
    selectedStatus !== "all" ||
    specialityFilter !== "all" ||
    selectMachine !== "" ||
    selectServices !== "" ||
    selectUnit !== "" ||
    searchTerm.trim().length > 0;

  // Enriquecer todas las órdenes con metadatos calculados de status y fecha
  const enrichedOrders = useMemo(() => {
    return orders.map((order) => {
      const status = getOrderStatus(order);
      const isChecklistEmpty = isOrderChecklistEmpty(order);
      const isCompletedWithoutChecklist =
        status === 2 && isChecklistEmpty && !isOrderExecutionDateToday(order);
      const emissionInfo = getEmissionDateInfo(order);
      const parsedUnit = parseMachineCode(order?.info?.["N Unidad"]);
      const speciality = String(order?.info?.["Especialidad_id"] || "");
      const assigneeCode = Number(order?.info?.asignado_a_code);
      const assigneeUser = Number.isFinite(assigneeCode)
        ? usersByCode.get(assigneeCode)
        : null;

      const assigneeName =
        assigneeUser?.name ||
        order?.info?.asignado_a_name ||
        (assigneeCode == 0 ? "Sin asignar" : `Mantenedor #${assigneeCode}`);

      return {
        raw: order,
        code: order.code,
        status,
        isChecklistEmpty,
        isCompletedWithoutChecklist,
        emissionInfo,
        parsedUnit,
        speciality,
        assigneeName,
        dueDate:
          order?.info?.["Proximo Venc."] ||
          "N/D",
        title: order?.info?.Parte || order?.info?.Descripcion || "Sin título",
      };
    });
  }, [orders, usersByCode]);

  // 1. Estadísticas globales por STATUS y Checklist vacío
  const statusStats = useMemo(() => {
    const stats = {
      total: 0,
      byStatus: { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 },
      percentages: { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 },
      // Métrica solicitada: Status = 2 y CheckList = {}
      completedWithoutChecklist: 0,
      completedWithoutChecklistPctOfCompleted: 0,
      completedWithoutChecklistPctOfTotal: 0,
    };

    // Filtramos respetando todos los filtros excepto el status seleccionado
    const baseOrders = enrichedOrders.filter((o) => {
      if (specialityFilter !== "all" && o.speciality !== specialityFilter)
        return false;
      if (selectMachine && !matchesMachine(o.raw, selectMachine)) return false;
      if (selectServices && !matchesService(o.raw, selectServices))
        return false;
      if (selectUnit && !matchesUnit(o.raw, selectUnit)) return false;
      if (searchTerm && !matchesSearchTerm(o.raw, searchTerm)) return false;
      return true;
    });

    stats.total = baseOrders.length;
    for (const o of baseOrders) {
      if (stats.byStatus[o.status] !== undefined) {
        stats.byStatus[o.status] += 1;
      }
      if (o.isCompletedWithoutChecklist) {
        stats.completedWithoutChecklist += 1;
      }
    }

    if (stats.total > 0) {
      for (const key of [0, 1, 2, 3, 4]) {
        stats.percentages[key] = Math.round(
          (stats.byStatus[key] / stats.total) * 100,
        );
      }
      stats.completedWithoutChecklistPctOfTotal = Math.round(
        (stats.completedWithoutChecklist / stats.total) * 100,
      );
    }

    const completedTotal = stats.byStatus[2] || 0;
    if (completedTotal > 0) {
      stats.completedWithoutChecklistPctOfCompleted = Math.round(
        (stats.completedWithoutChecklist / completedTotal) * 100,
      );
    }

    return stats;
  }, [
    enrichedOrders,
    specialityFilter,
    selectMachine,
    selectServices,
    selectUnit,
    searchTerm,
  ]);

  // 2. Órdenes filtradas aplicadas al agrupamiento (incluye el filtro de status o filtro especial de checklist vacío)
  const filteredOrders = useMemo(() => {
    return enrichedOrders.filter((o) => {
      if (selectedStatus === "completed-empty-checklist") {
        if (!o.isCompletedWithoutChecklist) return false;
      } else if (selectedStatus !== "all" && o.status !== Number(selectedStatus)) {
        return false;
      }
      if (specialityFilter !== "all" && o.speciality !== specialityFilter)
        return false;
      if (selectMachine && !matchesMachine(o.raw, selectMachine)) return false;
      if (selectServices && !matchesService(o.raw, selectServices))
        return false;
      if (selectUnit && !matchesUnit(o.raw, selectUnit)) return false;
      if (searchTerm && !matchesSearchTerm(o.raw, searchTerm)) return false;
      return true;
    });
  }, [
    enrichedOrders,
    selectedStatus,
    specialityFilter,
    selectMachine,
    selectServices,
    selectUnit,
    searchTerm,
  ]);

  // 3. Agrupación de órdenes por "Fecha Inicio / Emisión" según el modo (Día, Semana o Mes)
  const groupedOrders = useMemo(() => {
    const groupsMap = new Map();

    for (const o of filteredOrders) {
      const em = o.emissionInfo;
      let key = "";
      let label = "";
      let subLabel = "";
      let sortVal = 0;

      if (groupMode === "day") {
        key = em.dayKey;
        label = em.dayLabel;
        subLabel = em.subLabel;
        sortVal = em.sortTimestamp;
      } else if (groupMode === "week") {
        key = em.weekKey;
        label = em.weekLabel;
        subLabel = em.hasDate
          ? `Año ${em.date?.getFullYear() || ""}`
          : "Sin fecha";
        sortVal = em.sortTimestamp;
      } else {
        // 'month'
        key = em.monthKey;
        label = em.monthLabel;
        subLabel = em.hasDate
          ? `Año ${em.date?.getFullYear() || ""}`
          : "Sin fecha";
        sortVal = em.sortTimestamp;
      }

      if (!groupsMap.has(key)) {
        groupsMap.set(key, {
          key,
          label,
          subLabel,
          sortTimestamp: sortVal,
          total: 0,
          byStatus: { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 },
          completedWithoutChecklist: 0,
          orders: [],
        });
      }

      const grp = groupsMap.get(key);
      grp.total += 1;
      grp.byStatus[o.status] = (grp.byStatus[o.status] || 0) + 1;
      if (o.isCompletedWithoutChecklist) {
        grp.completedWithoutChecklist += 1;
      }
      grp.orders.push(o);
    }

    const groupsList = Array.from(groupsMap.values());

    // Ordenar los grupos según sortOrder
    groupsList.sort((a, b) => {
      // Dejar "Sin fecha" siempre al final si se ordena por fecha
      if (a.key === "SIN_FECHA") return 1;
      if (b.key === "SIN_FECHA") return -1;

      if (sortOrder === "date-desc") {
        return b.sortTimestamp - a.sortTimestamp;
      }
      if (sortOrder === "date-asc") {
        return a.sortTimestamp - b.sortTimestamp;
      }
      if (sortOrder === "count-desc") {
        return b.total - a.total;
      }
      if (sortOrder === "count-asc") {
        return a.total - b.total;
      }
      return 0;
    });

    return groupsList;
  }, [filteredOrders, groupMode, sortOrder]);

  // Toggle para expandir/colapsar un grupo
  const toggleGroup = (key) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  // Expandir o colapsar todos
  const handleExpandAll = () => {
    const next = {};
    for (const g of groupedOrders) {
      next[g.key] = true;
    }
    setExpandedGroups(next);
  };

  const handleCollapseAll = () => {
    setExpandedGroups({});
  };

  // Exportar resumen agrupado a CSV
  const handleExportCSV = () => {
    if (groupedOrders.length === 0) return;

    const headers = [
      "Fecha Inicio / Emision",
      "Tipo Agrupacion",
      "Total Ordenes",
      "% del Total Filtrado",
      "Pendientes (0)",
      "% Pendientes",
      "En Progreso (1)",
      "% En Progreso",
      "Completadas (2)",
      "% Completadas",
      "Completadas sin CheckList",
      "% Completadas sin CheckList",
      "Anuladas (3)",
      "% Anuladas",
      "Vencidas (4)",
      "% Vencidas",
    ];

    const rows = groupedOrders.map((g) => {
      const pctOfTotal =
        filteredOrders.length > 0
          ? ((g.total / filteredOrders.length) * 100).toFixed(1)
          : "0";
      const pctPending =
        g.total > 0 ? Math.round(((g.byStatus[0] || 0) / g.total) * 100) : 0;
      const pctInProgress =
        g.total > 0 ? Math.round(((g.byStatus[1] || 0) / g.total) * 100) : 0;
      const pctDone =
        g.total > 0 ? Math.round(((g.byStatus[2] || 0) / g.total) * 100) : 0;
      const emptyChkCount = g.completedWithoutChecklist || 0;
      const pctEmptyChk =
        g.byStatus[2] > 0
          ? Math.round((emptyChkCount / g.byStatus[2]) * 100)
          : 0;
      const pctCanceled =
        g.total > 0 ? Math.round(((g.byStatus[3] || 0) / g.total) * 100) : 0;
      const pctExpired =
        g.total > 0 ? Math.round(((g.byStatus[4] || 0) / g.total) * 100) : 0;

      return [
        `"${g.label.replace(/"/g, '""')}"`,
        `"${groupMode.toUpperCase()}"`,
        g.total,
        `"${pctOfTotal}%"`,
        g.byStatus[0] || 0,
        `"${pctPending}%"`,
        g.byStatus[1] || 0,
        `"${pctInProgress}%"`,
        g.byStatus[2] || 0,
        `"${pctDone}%"`,
        emptyChkCount,
        `"${pctEmptyChk}%"`,
        g.byStatus[3] || 0,
        `"${pctCanceled}%"`,
        g.byStatus[4] || 0,
        `"${pctExpired}%"`,
      ];
    });

    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join(
      "\n",
    );
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `SIGEM_Ordenes_por_Fecha_y_Status_${groupMode}_${new Date()
      .toISOString()
      .slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 pb-12">
      {/* ============================================================== */}
      {/* 1. ENCABEZADO Y ACCIONES PRINCIPALES                           */}
      {/* ============================================================== */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="p-2 rounded-lg bg-indigo-50 text-indigo-700">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  className="size-5"
                >
                  <path d="M18.375 2.25c-1.035 0-1.875.84-1.875 1.875v15.75c0 1.035.84 1.875 1.875 1.875h.75c1.035 0 1.875-.84 1.875-1.875V4.125c0-1.036-.84-1.875-1.875-1.875h-.75ZM9.75 8.625c0-1.036.84-1.875 1.875-1.875h.75c1.036 0 1.875.84 1.875 1.875v11.25c0 1.035-.84 1.875-1.875 1.875h-.75a1.875 1.875 0 0 1-1.875-1.875V8.625ZM3 13.125c0-1.036.84-1.875 1.875-1.875h.75c1.036 0 1.875.84 1.875 1.875v6.75c0 1.035-.84 1.875-1.875 1.875h-.75A1.875 1.875 0 0 1 3 19.875v-6.75Z" />
                </svg>
              </span>
              <div>
                <h1 className="text-xl font-bold text-slate-800">
                  Métricas y Agrupación de Órdenes
                </h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Análisis de órdenes agrupadas por Fecha Inicio / Emisión y
                  distribución por Estado.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              className="btn btn-sm btn-outline border-slate-300 text-slate-700 hover:bg-slate-50 gap-1.5"
              title="Recargar datos desde el servidor"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.5}
                stroke="currentColor"
                className={`size-4 ${loading ? "animate-spin" : ""}`}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"
                />
              </svg>
              <span>{loading ? "Actualizando..." : "Actualizar"}</span>
            </button>

            <button
              type="button"
              onClick={handleExportCSV}
              disabled={groupedOrders.length === 0}
              className="btn btn-sm bg-indigo-600 hover:bg-indigo-700 text-white border-none gap-1.5 shadow-xs"
              title="Descargar datos en formato CSV"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.5}
                stroke="currentColor"
                className="size-4"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.5V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3"
                />
              </svg>
              <span>Exportar CSV</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-center justify-between">
            <span>{error}</span>
            <button
              type="button"
              onClick={loadData}
              className="text-xs font-semibold underline ml-2"
            >
              Reintentar
            </button>
          </div>
        )}
      </div>

      {/* ============================================================== */}
      {/* 2. CANTIDAD DE ÓRDENES POR "STATUS" (TARJETAS KPI Y BARRA)     */}
      {/* ============================================================== */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-slate-700 uppercase tracking-wide">
              Cantidad de Órdenes por Status
            </h2>
            <span className="text-xs text-slate-400">
              (Haz clic en un estado para filtrar)
            </span>
          </div>
          {selectedStatus !== "all" && (
            <button
              type="button"
              onClick={() => setSelectedStatus("all")}
              className="text-xs text-indigo-600 hover:text-indigo-800 font-semibold"
            >
              Mostrar todos los estados
            </button>
          )}
        </div>

        {/* Tarjetas KPI interactivas */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
          {/* Card: Total */}
          <button
            type="button"
            onClick={() => setSelectedStatus("all")}
            className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer bg-white ${selectedStatus === "all"
              ? "border-slate-800 ring-2 ring-slate-300 shadow-sm"
              : "border-slate-200 hover:border-slate-300 hover:shadow-xs"
              }`}
          >
            <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
              <span>Total Órdenes</span>
              <span className="size-2 rounded-full bg-slate-700" />
            </div>
            <div className="mt-2 text-2xl font-black text-slate-800 flex items-baseline justify-between">
              <span>{statusStats.total}</span>
              <span className="text-xs font-bold text-slate-500">100%</span>
            </div>
            <div className="mt-2 w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
              <div style={{ width: "100%" }} className="h-full bg-slate-700" />
            </div>
          </button>

          {/* Cards de cada estado (0 a 4) */}
          {[0, 1, 2, 4, 3].map((statusId) => {
            const cfg = STATUS_CONFIG[statusId];
            const count = statusStats.byStatus[statusId] || 0;
            const pct = statusStats.percentages[statusId] || 0;
            const isSelected = selectedStatus === String(statusId);

            return (
              <button
                key={statusId}
                type="button"
                onClick={() =>
                  setSelectedStatus(isSelected ? "all" : String(statusId))
                }
                className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer bg-white ${isSelected
                  ? cfg.borderActive
                  : "border-slate-200 hover:border-slate-300 hover:shadow-xs"
                  }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className={cfg.textColor}>{cfg.label}</span>
                  <span className={`size-2 rounded-full ${cfg.dot}`} />
                </div>
                <div className="mt-2 text-2xl font-black text-slate-800 flex items-baseline justify-between">
                  <span>{count}</span>
                  <span className={`text-xs font-bold ${cfg.textColor}`}>
                    {pct}%
                  </span>
                </div>
                <div className="mt-2 w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                  <div
                    style={{ width: `${pct}%` }}
                    className={`h-full ${cfg.barColor}`}
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
                  <span>{pct}% del total</span>
                  {isSelected && (
                    <span className="font-bold text-indigo-600">Filtro activo</span>
                  )}
                </div>
              </button>
            );
          })}

          {/* Card Especial: Status = 2 con CheckList = {} */}
          <button
            type="button"
            onClick={() =>
              setSelectedStatus(
                selectedStatus === "completed-empty-checklist"
                  ? "all"
                  : "completed-empty-checklist",
              )
            }
            className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer bg-white ${selectedStatus === "completed-empty-checklist"
              ? "border-amber-500 ring-2 ring-amber-300 shadow-sm bg-amber-50/40"
              : "border-amber-200 hover:border-amber-300 hover:shadow-xs"
              }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-amber-800 truncate" title="Órdenes con status: 2, CheckList = {} y fecha de ejecución diferente a hoy">
                Completadas sin CheckList
              </span>
              <span className="badge badge-xs bg-amber-100 text-amber-900 border-amber-300 font-mono font-bold shrink-0">
                {"{}"}
              </span>
            </div>
            <div className="mt-2 text-2xl font-black text-amber-900 flex items-baseline justify-between">
              <span>{statusStats.completedWithoutChecklist}</span>
              <span className="text-xs font-bold text-amber-700">
                {statusStats.completedWithoutChecklistPctOfCompleted}%
              </span>
            </div>
            <div className="mt-2 w-full bg-amber-100 rounded-full h-1.5 overflow-hidden">
              <div
                style={{
                  width: `${statusStats.completedWithoutChecklistPctOfCompleted}%`,
                }}
                className="h-full bg-amber-500"
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
              <span title="Porcentaje respecto a todas las órdenes con status 2 (Completadas)">
                {statusStats.completedWithoutChecklistPctOfCompleted}% de completadas
              </span>
              {selectedStatus === "completed-empty-checklist" && (
                <span className="font-bold text-amber-700">Filtro activo</span>
              )}
            </div>
          </button>
        </div>

        {/* Barra de Distribución Segmentada Visual */}
        {statusStats.total > 0 && (
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600 mb-2">
              <span>Distribución Proporcional de Estados</span>
              <span>Total: {statusStats.total} órdenes</span>
            </div>

            {/* Barra apilada */}
            <div className="h-3 w-full rounded-full bg-slate-100 flex overflow-hidden">
              {[0, 1, 2, 4, 3].map((statusId) => {
                const count = statusStats.byStatus[statusId] || 0;
                if (count === 0) return null;
                const widthPct = (count / statusStats.total) * 100;
                const cfg = STATUS_CONFIG[statusId];
                return (
                  <div
                    key={statusId}
                    style={{ width: `${widthPct}%` }}
                    className={`${cfg.barColor} transition-all duration-300`}
                    title={`${cfg.label}: ${count} (${Math.round(widthPct)}%)`}
                  />
                );
              })}
            </div>

            {/* Leyenda con porcentajes */}
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-600">
              {[0, 1, 2, 4, 3].map((statusId) => {
                const cfg = STATUS_CONFIG[statusId];
                const count = statusStats.byStatus[statusId] || 0;
                const pct = statusStats.percentages[statusId] || 0;
                return (
                  <div key={statusId} className="flex items-center gap-1.5">
                    <span className={`size-2.5 rounded-full ${cfg.dot}`} />
                    <span className="font-medium text-slate-700">
                      {cfg.label}:
                    </span>
                    <span className="font-bold text-slate-900">{count}</span>
                    <span className="text-slate-400 text-[11px]">({pct}%)</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* ============================================================== */}
      {/* 3. FILTROS Y CONTROLES DE AGRUPACIÓN                           */}
      {/* ============================================================== */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs space-y-4">
        {/* Fila 1: Nivel de Agrupación + Ordenación + Expandir/Colapsar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-600 uppercase tracking-wide">
              Agrupar Fecha Inicio por:
            </span>
            <div className="join bg-slate-100 p-0.5 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setGroupMode("day")}
                className={`join-item btn btn-xs border-none font-semibold ${groupMode === "day"
                  ? "bg-white text-indigo-700 shadow-xs"
                  : "bg-transparent text-slate-600 hover:text-slate-900"
                  }`}
              >
                Por Día
              </button>
              <button
                type="button"
                onClick={() => setGroupMode("week")}
                className={`join-item btn btn-xs border-none font-semibold ${groupMode === "week"
                  ? "bg-white text-indigo-700 shadow-xs"
                  : "bg-transparent text-slate-600 hover:text-slate-900"
                  }`}
              >
                Por Semana
              </button>
              <button
                type="button"
                onClick={() => setGroupMode("month")}
                className={`join-item btn btn-xs border-none font-semibold ${groupMode === "month"
                  ? "bg-white text-indigo-700 shadow-xs"
                  : "bg-transparent text-slate-600 hover:text-slate-900"
                  }`}
              >
                Por Mes
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs text-slate-500 font-medium">Ordenar:</label>
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="select select-xs select-bordered bg-white text-slate-700 font-medium"
            >
              <option value="date-desc">Fecha más reciente primero</option>
              <option value="date-asc">Fecha más antigua primero</option>
              <option value="count-desc">Mayor cantidad de órdenes</option>
              <option value="count-asc">Menor cantidad de órdenes</option>
            </select>

            <div className="h-4 w-px bg-slate-200 mx-1 hidden sm:block" />

            <button
              type="button"
              onClick={handleExpandAll}
              className="btn btn-xs btn-ghost text-slate-600 hover:text-slate-900"
              title="Abrir todos los acordeones"
            >
              Expandir todos
            </button>
            <button
              type="button"
              onClick={handleCollapseAll}
              className="btn btn-xs btn-ghost text-slate-600 hover:text-slate-900"
              title="Cerrar todos los acordeones"
            >
              Colapsar todos
            </button>
          </div>
        </div>

        {/* Fila 2: Filtros de contenido (Especialidad, Máquina, Unidad, Búsqueda) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {/* Especialidad */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1">
              Especialidad
            </label>
            <select
              value={specialityFilter}
              onChange={(e) => setSpecialityFilter(e.target.value)}
              className="select select-sm select-bordered w-full bg-white text-slate-700 text-xs font-medium"
            >
              <option value="all">Todas las especialidades</option>
              <option value="1">1 - Eléctrico</option>
              <option value="2">2 - Mecánico</option>
              <option value="3">3 - Autónomo</option>
            </select>
          </div>

          {/* Máquina */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1">
              Máquina
            </label>
            <select
              value={selectMachine}
              onChange={handleSelectMachine}
              className="select select-sm select-bordered w-full bg-white text-slate-700 text-xs font-medium"
            >
              <option value="">Todas las máquinas</option>
              {Object.entries(MACHINES).map(([key, name]) => (
                <option key={key} value={key}>
                  {key} - {name}
                </option>
              ))}
            </select>
          </div>

          {/* Servicio */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1">
              Servicio
            </label>
            <select
              value={selectServices}
              onChange={handleSelectServices}
              className="select select-sm select-bordered w-full bg-white text-slate-700 text-xs font-medium"
            >
              <option value="">Todos los servicios</option>
              {Object.entries(SERVICES).map(([key, name]) => (
                <option key={key} value={key}>
                  {key} - {name}
                </option>
              ))}
            </select>
          </div>

          {/* Unidad */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1">
              Unidad / Equipo
            </label>
            <select
              value={selectUnit}
              onChange={(e) => setSelectUnit(e.target.value)}
              disabled={availableUnits.length === 0}
              className="select select-sm select-bordered w-full bg-white text-slate-700 text-xs font-medium truncate disabled:bg-slate-50"
            >
              <option value="">
                {availableUnits.length === 0
                  ? "Sin unidades disponibles"
                  : "Todas las unidades"}
              </option>
              {availableUnits.map((u) => (
                <option key={u.unit} value={u.unit}>
                  {u.unit} ({u.total})
                </option>
              ))}
            </select>
          </div>

          {/* Búsqueda de texto */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1">
              Búsqueda rápida
            </label>
            <div className="relative">
              <input
                type="text"
                placeholder="Código, equipo, texto..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="input input-sm input-bordered w-full bg-white text-slate-700 text-xs pl-8 font-medium"
              />
            </div>
          </div>
        </div>

        {/* Barra de estado de filtros activos */}
        {hasActiveFilters && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-600">
                Filtros activos:
              </span>
              {selectedStatus === "completed-empty-checklist" ? (
                <span className="badge badge-sm bg-amber-100 text-amber-900 border-amber-300 gap-1 font-bold">
                  Filtro: Completadas sin CheckList
                  <button
                    type="button"
                    onClick={() => setSelectedStatus("all")}
                    className="hover:font-black ml-1"
                  >
                    ×
                  </button>
                </span>
              ) : selectedStatus !== "all" ? (
                <span className="badge badge-sm bg-indigo-50 text-indigo-700 border-indigo-200 gap-1 font-semibold">
                  Status: {STATUS_CONFIG[Number(selectedStatus)]?.label}
                  <button
                    type="button"
                    onClick={() => setSelectedStatus("all")}
                    className="hover:font-black"
                  >
                    ×
                  </button>
                </span>
              ) : null}
              {specialityFilter !== "all" && (
                <span className="badge badge-sm bg-indigo-50 text-indigo-700 border-indigo-200 gap-1 font-semibold">
                  Esp: {SPECIALITY_LABELS[specialityFilter] || specialityFilter}
                  <button
                    type="button"
                    onClick={() => setSpecialityFilter("all")}
                    className="hover:font-black"
                  >
                    ×
                  </button>
                </span>
              )}
              {selectMachine && (
                <span className="badge badge-sm bg-indigo-50 text-indigo-700 border-indigo-200 gap-1 font-semibold">
                  Máquina: {selectMachine}
                  <button
                    type="button"
                    onClick={() => setSelectMachine("")}
                    className="hover:font-black"
                  >
                    ×
                  </button>
                </span>
              )}
              {selectServices && (
                <span className="badge badge-sm bg-indigo-50 text-indigo-700 border-indigo-200 gap-1 font-semibold">
                  Servicio: {selectServices}
                  <button
                    type="button"
                    onClick={() => setSelectServices("")}
                    className="hover:font-black"
                  >
                    ×
                  </button>
                </span>
              )}
              {selectUnit && (
                <span className="badge badge-sm bg-indigo-50 text-indigo-700 border-indigo-200 gap-1 font-semibold">
                  Unidad seleccionada
                  <button
                    type="button"
                    onClick={() => setSelectUnit("")}
                    className="hover:font-black"
                  >
                    ×
                  </button>
                </span>
              )}
              {searchTerm && (
                <span className="badge badge-sm bg-indigo-50 text-indigo-700 border-indigo-200 gap-1 font-semibold">
                  Texto: "{searchTerm}"
                  <button
                    type="button"
                    onClick={() => setSearchTerm("")}
                    className="hover:font-black"
                  >
                    ×
                  </button>
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={handleResetFilters}
              className="text-xs font-semibold text-rose-600 hover:text-rose-800"
            >
              Limpiar todos los filtros
            </button>
          </div>
        )}
      </div>

      {/* ============================================================== */}
      {/* 4. LISTADO DE ÓRDENES AGRUPADAS POR FECHA INICIO / EMISIÓN      */}
      {/* ============================================================== */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-slate-700 uppercase tracking-wide">
              Cantidad de Órdenes Agrupadas por Fecha Inicio / Emisión
            </h2>
            <span className="badge badge-sm bg-slate-100 text-slate-700 font-bold border-slate-200">
              {groupedOrders.length} grupos
            </span>
          </div>
          <span className="text-xs text-slate-500 font-medium">
            Total filtrado: <strong>{filteredOrders.length}</strong> de{" "}
            {orders.length} órdenes (
            {orders.length > 0
              ? Math.round((filteredOrders.length / orders.length) * 100)
              : 0}
            % del total general)
          </span>
        </div>

        {loading ? (
          <div className="p-12 text-center bg-white rounded-xl border border-slate-200">
            <span className="loading loading-spinner loading-lg text-indigo-600" />
            <p className="mt-3 text-sm font-semibold text-slate-600">
              Cargando órdenes y agrupaciones...
            </p>
          </div>
        ) : groupedOrders.length === 0 ? (
          <div className="p-12 text-center bg-white rounded-xl border border-dashed border-slate-300">
            <div className="mx-auto size-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.5}
                stroke="currentColor"
                className="size-6"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5"
                />
              </svg>
            </div>
            <h3 className="mt-3 text-base font-bold text-slate-700">
              No se encontraron órdenes
            </h3>
            <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
              No hay órdenes que coincidan con los filtros seleccionados o el
              rango de fechas.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="mt-4 btn btn-sm btn-outline border-slate-300 text-slate-700"
              >
                Limpiar filtros
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {groupedOrders.map((group) => {
              const isExpanded = !!expandedGroups[group.key];
              const activeStatusFilter = groupStatusFilter[group.key] ?? "all";

              const groupPctOfTotal =
                filteredOrders.length > 0
                  ? ((group.total / filteredOrders.length) * 100).toFixed(1)
                  : "0";
              const completedCount = group.byStatus[2] || 0;
              const completedPct =
                group.total > 0
                  ? Math.round((completedCount / group.total) * 100)
                  : 0;

              // Filtrar las órdenes desplegadas dentro del grupo si se seleccionó un status dentro de este acordeón
              const displayedOrders =
                activeStatusFilter === "all"
                  ? group.orders
                  : activeStatusFilter === "completed-empty-checklist"
                    ? group.orders.filter((o) => o.isCompletedWithoutChecklist)
                    : group.orders.filter(
                      (o) => o.status === Number(activeStatusFilter),
                    );

              return (
                <div
                  key={group.key}
                  className={`bg-white rounded-xl border transition-all duration-200 overflow-hidden shadow-xs ${isExpanded
                    ? "border-indigo-300 ring-1 ring-indigo-100"
                    : "border-slate-200 hover:border-slate-300"
                    }`}
                >
                  {/* Encabezado del Grupo */}
                  <div
                    onClick={() => toggleGroup(group.key)}
                    className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 cursor-pointer hover:bg-slate-50/70 select-none transition-colors"
                  >
                    <div className="flex items-start gap-3">
                      <div className="p-2.5 rounded-lg bg-indigo-50 text-indigo-600 shrink-0 mt-0.5">
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 20 20"
                          fill="currentColor"
                          className="size-5"
                        >
                          <path
                            fillRule="evenodd"
                            d="M5.75 2a.75.75 0 0 1 .75.75V4h7V2.75a.75.75 0 0 1 1.5 0V4h.25A2.75 2.75 0 0 1 18 6.75v8.5A2.75 2.75 0 0 1 15.25 18H4.75A2.75 2.75 0 0 1 2 15.25v-8.5A2.75 2.75 0 0 1 4.75 4H5V2.75A.75.75 0 0 1 5.75 2Zm-1 5.5c-.69 0-1.25.56-1.25 1.25v6.5c0 .69.56 1.25 1.25 1.25h10.5c.69 0 1.25-.56 1.25-1.25v-6.5c0-.69-.56-1.25-1.25-1.25H4.75Z"
                            clipRule="evenodd"
                          />
                        </svg>
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-bold text-slate-800">
                            {group.label}
                          </h3>
                          <span className="badge badge-sm bg-indigo-600 text-white font-bold border-none px-2.5 py-1">
                            {group.total}{" "}
                            {group.total === 1 ? "orden" : "órdenes"}
                          </span>
                          <span
                            className="badge badge-sm bg-indigo-50 text-indigo-700 font-semibold border-indigo-200"
                            title="Porcentaje respecto al total de órdenes filtradas"
                          >
                            {groupPctOfTotal}% del total
                          </span>
                          <span
                            className={`badge badge-sm font-semibold border ${completedPct === 100
                              ? "bg-emerald-100 text-emerald-800 border-emerald-300 font-bold"
                              : completedPct > 0
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : "bg-slate-100 text-slate-600 border-slate-200"
                              }`}
                            title={`${completedCount} de ${group.total} órdenes completadas`}
                          >
                            {completedPct}% completadas
                          </span>
                          {group.completedWithoutChecklist > 0 && (
                            <span
                              className="badge badge-sm bg-rose-50 text-rose-700 font-semibold border-rose-200 inline-flex items-center gap-1"
                              title={`${group.completedWithoutChecklist} órdenes Completadas sin CheckList`}
                            >
                              <span className="size-1.5 rounded-full bg-rose-500 animate-pulse" />
                              {group.completedWithoutChecklist} Completadas sin CheckList
                            </span>
                          )}
                        </div>
                        {group.subLabel && (
                          <p className="text-xs text-slate-400 mt-0.5 font-medium">
                            {group.subLabel}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Desglose de Status en chips y mini-barra */}
                    <div className="flex flex-col sm:flex-row sm:items-center gap-3 md:gap-4">
                      {/* Mini barra de distribución interna */}
                      <div className="w-full sm:w-36 h-2 rounded-full bg-slate-100 flex overflow-hidden shrink-0">
                        {[0, 1, 2, 4, 3].map((stId) => {
                          const count = group.byStatus[stId] || 0;
                          if (count === 0) return null;
                          const widthPct = (count / group.total) * 100;
                          const cfg = STATUS_CONFIG[stId];
                          return (
                            <div
                              key={stId}
                              style={{ width: `${widthPct}%` }}
                              className={`${cfg.barColor}`}
                              title={`${cfg.label}: ${count} (${Math.round(widthPct)}%)`}
                            />
                          );
                        })}
                      </div>

                      {/* Chips de cantidad y porcentaje por estado */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[0, 1, 2, 4, 3].map((stId) => {
                          const count = group.byStatus[stId] || 0;
                          if (count === 0) return null;
                          const cfg = STATUS_CONFIG[stId];
                          const pctInGroup = Math.round((count / group.total) * 100);
                          return (
                            <span
                              key={stId}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${cfg.badge}`}
                              title={`${cfg.label}: ${count} órdenes (${pctInGroup}% de este grupo)`}
                            >
                              <span className={`size-1.5 rounded-full ${cfg.dot}`} />
                              <span>{count}</span>
                              <span className="text-[10px] font-semibold opacity-90">
                                ({pctInGroup}%)
                              </span>
                              <span className="hidden xl:inline text-[10px] font-normal opacity-85">
                                {cfg.label}
                              </span>
                            </span>
                          );
                        })}
                      </div>

                      {/* Chevron indicador de apertura */}
                      <div className="flex items-center text-slate-400 pl-2">
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 20 20"
                          fill="currentColor"
                          className={`size-5 transition-transform duration-200 ${isExpanded ? "rotate-180 text-indigo-600" : ""
                            }`}
                        >
                          <path
                            fillRule="evenodd"
                            d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z"
                            clipRule="evenodd"
                          />
                        </svg>
                      </div>
                    </div>
                  </div>

                  {/* Detalle Desplegado de Órdenes */}
                  {isExpanded && (
                    <div className="border-t border-slate-200 bg-slate-50/60 p-4 space-y-3">
                      {/* Filtros rápidos dentro del grupo */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-500 mr-1">
                            Filtrar grupo por estado:
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setGroupStatusFilter((prev) => ({
                                ...prev,
                                [group.key]: "all",
                              }));
                            }}
                            className={`px-2 py-0.5 rounded-md font-semibold text-xs border transition-colors ${activeStatusFilter === "all"
                              ? "bg-slate-800 text-white border-slate-800"
                              : "bg-white text-slate-600 border-slate-200 hover:bg-slate-100"
                              }`}
                          >
                            Todos ({group.total} • 100%)
                          </button>

                          {[0, 1, 2, 4, 3].map((stId) => {
                            const count = group.byStatus[stId] || 0;
                            if (count === 0) return null;
                            const cfg = STATUS_CONFIG[stId];
                            const isCurrent =
                              activeStatusFilter === String(stId);
                            const pctInGroup = Math.round((count / group.total) * 100);

                            return (
                              <button
                                key={stId}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setGroupStatusFilter((prev) => ({
                                    ...prev,
                                    [group.key]: isCurrent
                                      ? "all"
                                      : String(stId),
                                  }));
                                }}
                                className={`px-2 py-0.5 rounded-md font-semibold text-xs border transition-colors flex items-center gap-1 ${isCurrent
                                  ? `${cfg.badge} ring-2 ring-indigo-400 font-bold`
                                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-100"
                                  }`}
                              >
                                <span
                                  className={`size-1.5 rounded-full ${cfg.dot}`}
                                />
                                <span>{cfg.label}</span>
                                <span className="opacity-90 font-medium">({count} • {pctInGroup}%)</span>
                              </button>
                            );
                          })}

                          {group.completedWithoutChecklist > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setGroupStatusFilter((prev) => ({
                                  ...prev,
                                  [group.key]:
                                    activeStatusFilter === "completed-empty-checklist"
                                      ? "all"
                                      : "completed-empty-checklist",
                                }));
                              }}
                              className={`px-2 py-0.5 rounded-md font-semibold text-xs border transition-colors flex items-center gap-1 ${activeStatusFilter === "completed-empty-checklist"
                                ? "bg-rose-100 text-rose-800 border-rose-300 ring-2 ring-rose-400 font-bold"
                                : "bg-white text-rose-700 border-rose-200 hover:bg-rose-50"
                                }`}
                              title="Filtrar sólo órdenes Completadas sin CheckList"
                            >
                              <span className="size-1.5 rounded-full bg-rose-500" />
                              <span>Completadas sin CheckList</span>
                              <span className="opacity-90 font-medium">
                                ({group.completedWithoutChecklist})
                              </span>
                            </button>
                          )}
                        </div>

                        <span className="text-slate-400 font-medium">
                          Mostrando {displayedOrders.length} de {group.total} (
                          {group.total > 0
                            ? Math.round(
                              (displayedOrders.length / group.total) * 100,
                            )
                            : 0}
                          %)
                        </span>
                      </div>

                      {/* Tabla detallada de órdenes */}
                      <div className="overflow-x-auto bg-white rounded-lg border border-slate-200 shadow-xs">
                        <table className="table table-xs w-full">
                          <thead>
                            <tr className="bg-slate-100/80 text-slate-600 border-b border-slate-200 font-bold uppercase text-[10px]">
                              <th className="py-2.5 px-3">Código</th>
                              <th className="py-2.5 px-3">Unidad / Equipo</th>
                              <th className="py-2.5 px-3">Descripción / Parte</th>
                              <th className="py-2.5 px-3">Especialidad</th>
                              <th className="py-2.5 px-3">Asignado a</th>
                              <th className="py-2.5 px-3">Fecha Emisión</th>
                              <th className="py-2.5 px-3">Próx. Venc.</th>
                              <th className="py-2.5 px-3 text-center">Estado</th>
                              <th className="py-2.5 px-3 text-center">CheckList</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 text-xs">
                            {displayedOrders.map((ord) => {
                              const stCfg =
                                STATUS_CONFIG[ord.status] || STATUS_CONFIG[0];
                              const espLabel =
                                SPECIALITY_LABELS[ord.speciality] ||
                                "Sin asignar";
                              const unitName =
                                ord.raw?.info?.["N Unidad"] || "Sin equipo";

                              return (
                                <tr
                                  key={ord.code}
                                  className="hover:bg-slate-50 transition-colors"
                                >
                                  {/* Código */}
                                  <td className="font-bold text-slate-800 px-3 whitespace-nowrap">
                                    #{ord.code}
                                  </td>

                                  {/* Unidad / Equipo */}
                                  <td
                                    className="font-medium text-slate-700 px-3 max-w-[180px] truncate"
                                    title={unitName}
                                  >
                                    {unitName}
                                  </td>

                                  {/* Descripción / Parte */}
                                  <td
                                    className="text-slate-600 px-3 max-w-[240px] truncate"
                                    title={ord.title}
                                  >
                                    {ord.title}
                                  </td>

                                  {/* Especialidad */}
                                  <td className="px-3 whitespace-nowrap">
                                    <span
                                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${ord.speciality === "1"
                                        ? "bg-amber-50 text-amber-800 border-amber-200"
                                        : ord.speciality === "2"
                                          ? "bg-sky-50 text-sky-800 border-sky-200"
                                          : ord.speciality === "3"
                                            ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                            : "bg-slate-100 text-slate-600 border-slate-200"
                                        }`}
                                    >
                                      {espLabel}
                                    </span>
                                  </td>

                                  {/* Mantenedor Asignado */}
                                  <td
                                    className="text-slate-700 px-3 whitespace-nowrap max-w-[160px] truncate font-medium"
                                    title={ord.assigneeName}
                                  >
                                    {ord.assigneeName}
                                  </td>

                                  {/* Fecha Emisión exacta */}
                                  <td className="text-slate-600 px-3 whitespace-nowrap font-medium">
                                    {ord.emissionInfo.displayDate}
                                  </td>

                                  {/* Próximo vencimiento */}
                                  <td className="text-slate-600 px-3 whitespace-nowrap">
                                    {ord.dueDate}
                                  </td>

                                  {/* Badge de Estado */}
                                  <td className="px-3 text-center whitespace-nowrap">
                                    <span
                                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${stCfg.badge}`}
                                    >
                                      <span
                                        className={`size-1.5 rounded-full ${stCfg.dot}`}
                                      />
                                      {stCfg.label}
                                    </span>
                                  </td>

                                  {/* CheckList */}
                                  <td className="px-3 text-center whitespace-nowrap">
                                    {ord.isChecklistEmpty ? (
                                      <span
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border ${ord.status === 2
                                          ? "bg-rose-100 text-rose-800 border-rose-300"
                                          : "bg-slate-100 text-slate-500 border-slate-200"
                                          }`}
                                        title={
                                          ord.status === 2
                                            ? "Alerta: Orden Completada sin CheckList"
                                            : "CheckList vacío"
                                        }
                                      >
                                        <span>{ord.status === 2 ? "Sin CheckList" : "Vacío {}"}</span>
                                      </span>
                                    ) : (
                                      <span
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200"
                                        title="CheckList con registros"
                                      >
                                        <span>✓ Con datos</span>
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
