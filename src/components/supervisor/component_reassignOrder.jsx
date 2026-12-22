/**
 * Vista de Supervisor - Reasignación de Órdenes
 *
 * Módulos integrados alineados con component_assignOrden.jsx:
 * - Columna Izquierda (8 cols):
 *    - Bloque de Filtros superior (Semana, Frecuencia, Máquina, Servicio, Unidad, Búsqueda, Actualizar, Limpiar).
 *    - Listado de Tarjetas de Órdenes encapsulado con scroll suave, sombras, botón flotante, acordeón de tareas y anexos.
 * - Columna Derecha (4 cols):
 *    - Tarjeta Unificada de Reasignación y Carga de Mantenedores:
 *      * Cabecera con conteo de mantenedores activos y órdenes seleccionadas.
 *      * Controles compactos de Reasignación (Paso 1: Mantenedor A Origen ➔ Paso 2: Selección ➔ Paso 3: Destino B / Liberar).
 *      * Métricas globales de carga en filtro y horas.
 *      * Listado scrolleable en tiempo real de carga de mantenedores con insignias dinámicas Origen (A) y Destino (B).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/Context/AuthContext";
import {
  bulkUpsertOrders,
  fetchOrdersBySpecialityReAssign,
  getOrderExpirationDetails,
  listUsers,
  cancelOrder,
} from "@/utils/APIdb";
import {
  MACHINES,
  SERVICES,
  matchesMachine,
  matchesService,
  matchesUnit,
  matchesSearchTerm,
  getAvailableUnits,
  extractOrderWeekInfo,
  getOrderAssignments,
  getOrderAssignmentInfo,
} from "@/utils/orderFilters";
import { parseChileDateString, startOfChileDay } from "@/utils/timezone";

const ORDER_CANCELLED = {
  0: "NO MANTENCION",
  1: "FALTA REPUESTO",
  2: "OTRO",
};

const N_VIEW_ORDERS = 15;

/**
 * Obtiene la fecha actual en la zona horaria de Chile en formato "dd/mm/yyyy"
 */
const getChileCurrentDate = () => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Santiago",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(new Date());

  const day = parts.find((p) => p.type === "day")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const year = parts.find((p) => p.type === "year")?.value;

  return `${day}/${month}/${year}`;
};

/**
 * Calcula las horas estimadas de una orden de forma robusta
 */
const getOrderHours = (order) => {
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

/**
 * Filtro de órdenes activas (excluye completadas=2, anuladas=3, vencidas=4)
 */
const filterStatus = (ordersList) => {
  if (!Array.isArray(ordersList)) return [];
  return ordersList.filter((o) => {
    const status = Number(o?.info?.status);
    return status !== 2 && status !== 3 && status !== 4;
  });
};

/**
 * Evalúa el vencimiento de una orden y determina si está próxima a vencer o con plazo vencido
 */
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

  const frequencyRaw =
    order?.info?.["Frec. Dias"] ??
    order?.info?.["FrecDias"] ??
    expirationDetails?.frequencyDays;
  const freq = parseInt(frequencyRaw, 10);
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

/**
 * Evalúa si una orden coincide con la semana seleccionada (formato: "YYYY-W")
 */
const matchesWeek = (order, weekKey) => {
  if (!weekKey || weekKey === "all") return true;
  const wInfo = extractOrderWeekInfo(order);
  if (!wInfo || !Number.isFinite(wInfo.week)) return false;
  return `${wInfo.year}-${wInfo.week}` === weekKey;
};

/**
 * Evalúa si una orden coincide con la frecuencia seleccionada (en días)
 */
const matchesFrequency = (order, frequency) => {
  if (!frequency) return true;
  const raw =
    order?.info?.["Frec. Dias"] ??
    order?.info?.["FrecDias"] ??
    order?.info?.frecuencia ??
    order?.["Frec. Dias"];
  if (raw === undefined || raw === null || String(raw).trim() === "")
    return false;
  const num = parseInt(String(raw).trim(), 10);
  const val = !isNaN(num) ? String(num) : String(raw).trim();
  return val === String(frequency);
};

export default function ReassignOrder() {
  const { user } = useAuth();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Mantenedores
  const [maintainers, setMaintainers] = useState([]);
  const [maintainersError, setMaintainersError] = useState(null);

  // Estados de Reasignación A / B
  const [maintainerA, setMaintainerA] = useState(null); // Origen
  const [maintainerB, setMaintainerB] = useState(null); // Destino
  const [destinationMode, setDestinationMode] = useState("reassign"); // "reassign" | "release"
  const [selectedOrders, setSelectedOrders] = useState([]);
  const [workloadSortDirection, setWorkloadSortDirection] = useState("desc"); // "desc" (mayor carga) | "asc" (menor carga)

  // Acciones y mensajes
  const [assigning, setAssigning] = useState(false);
  const [assignError, setAssignError] = useState(null);
  const [successMessage, setSuccessMessage] = useState(null);

  // Modal de anulación
  const [cancelModal, setCancelModal] = useState({
    open: false,
    orderCodes: [],
  });
  const [canceling, setCanceling] = useState(false);

  // Filtros (idénticos a component_assignOrden)
  const [selectMachine, setSelectMachine] = useState("");
  const [selectServices, setSelectServices] = useState("");
  const [selectUnit, setSelectUnit] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectWeek, setSelectWeek] = useState("all");
  const [selectFrequency, setSelectFrequency] = useState("");
  const hasUserSelectedWeek = useRef(false);

  // Paginación y visualización
  const [currentPage, setCurrentPage] = useState(0);
  const [expandedTasksOrder, setExpandedTasksOrder] = useState(null);
  const [expandedProtocolOrder, setExpandedProtocolOrder] = useState(null);
  const [selectedProtocolIndex, setSelectedProtocolIndex] = useState(0);
  const [expandedHistoryOrder, setExpandedHistoryOrder] = useState(null);

  // Control de scroll en listado de órdenes
  const ordersListRef = useRef(null);
  const [canScrollDown, setCanScrollDown] = useState(false);
  const [canScrollUp, setCanScrollUp] = useState(false);

  // Control de scroll en listado de mantenedores
  const maintainersListRef = useRef(null);
  const [canScrollDownMaintainers, setCanScrollDownMaintainers] = useState(false);
  const [canScrollUpMaintainers, setCanScrollUpMaintainers] = useState(false);

  // Carga de órdenes asignadas en la especialidad
  const loadOrders = useCallback(async () => {
    const supervisorSpeciality = user?.speciality
      ? parseInt(user.speciality, 10)
      : null;

    if (!supervisorSpeciality || isNaN(supervisorSpeciality)) {
      setOrders([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const data = await fetchOrdersBySpecialityReAssign(supervisorSpeciality);
      const activeList = filterStatus(Array.isArray(data) ? data : []);
      // Decorar con info de vencimiento
      const now = new Date();
      const decorated = activeList.map((order) => {
        const expirationInfo = checkOrderExpiration(order, now);
        return {
          ...order,
          ...expirationInfo,
        };
      });
      setOrders(decorated);
    } catch (err) {
      setError(
        err?.message || "No se pudieron obtener las órdenes asignadas.",
      );
    } finally {
      setLoading(false);
    }
  }, [user?.speciality]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  // Carga de mantenedores con la misma especialidad
  useEffect(() => {
    if (!user) {
      setMaintainers([]);
      setMaintainersError(null);
      return;
    }

    let cancelled = false;
    listUsers()
      .then((users) => {
        if (cancelled) return;
        const supervisorSpeciality = user.speciality;
        const hasSupervisorSpeciality =
          supervisorSpeciality !== undefined &&
          supervisorSpeciality !== null &&
          supervisorSpeciality !== "";

        if (!hasSupervisorSpeciality) {
          setMaintainers([]);
          setMaintainersError(
            "Configura la especialidad del supervisor para listar mantenedores.",
          );
          return;
        }

        const maint = users.filter((u) => {
          if (u.role !== "mantenedor" || u.active === false) return false;
          const maintSpeciality = u.speciality;
          if (
            maintSpeciality === undefined ||
            maintSpeciality === null ||
            maintSpeciality === ""
          )
            return false;
          return String(maintSpeciality) === String(supervisorSpeciality);
        });

        // Ordenar mantenedores alfabéticamente por nombre
        maint.sort((a, b) =>
          (a.name || "").localeCompare(b.name || "", "es", {
            sensitivity: "base",
          }),
        );

        setMaintainers(maint);
        setMaintainersError(
          maint.length === 0
            ? "No hay mantenedores activos con tu especialidad."
            : null,
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setMaintainersError(
          err?.message || "No se pudo cargar la lista de mantenedores.",
        );
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  // Sincronizar selección de Mantenedor A y B si cambian mantenedores
  useEffect(() => {
    if (maintainerA) {
      const existsA = maintainers.some(
        (m) => Number(m.code) === Number(maintainerA.code),
      );
      if (!existsA) {
        setMaintainerA(null);
        setSelectedOrders([]);
      }
    }
    if (maintainerB) {
      const existsB = maintainers.some(
        (m) => Number(m.code) === Number(maintainerB.code),
      );
      if (!existsB || (maintainerA && Number(maintainerB.code) === Number(maintainerA.code))) {
        setMaintainerB(null);
      }
    }
  }, [maintainers, maintainerA, maintainerB]);

  // Mantenedores ordenados alfabéticamente para los filtros y selectores (A-Z)
  const maintainersAlphabetical = useMemo(() => {
    return [...maintainers].sort((a, b) =>
      (a.name || "").localeCompare(b.name || "", "es", {
        sensitivity: "base",
      }),
    );
  }, [maintainers]);

  // Limpiar mensajes tras un tiempo
  useEffect(() => {
    if (successMessage) {
      const timer = setTimeout(() => setSuccessMessage(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [successMessage]);

  // ==========================================
  // MANEJADORES DE FILTROS
  // ==========================================
  const handleChangeMachine = (e) => {
    const val = e.target.value;
    setSelectServices("");
    setSelectMachine(val);
    setSelectUnit("");
    setCurrentPage(0);
  };

  const handleChangeServices = (e) => {
    const val = e.target.value;
    setSelectMachine("");
    setSelectServices(val);
    setSelectUnit("");
    setCurrentPage(0);
  };

  const handleChangeUnit = (e) => {
    setSelectUnit(e.target.value);
    setCurrentPage(0);
  };

  const handleSearchChange = (e) => {
    setSearchTerm(e.target.value.toLowerCase());
    setCurrentPage(0);
  };

  const handleChangeWeek = (e) => {
    hasUserSelectedWeek.current = true;
    setSelectWeek(e.target.value);
    setCurrentPage(0);
  };

  const handleChangeFrequency = (e) => {
    setSelectFrequency(e.target.value);
    setCurrentPage(0);
  };

  const handleResetFilters = () => {
    setSearchTerm("");
    setSelectMachine("");
    setSelectServices("");
    setSelectUnit("");
    setSelectFrequency("");
    hasUserSelectedWeek.current = false;
    setSelectWeek("all");
    setCurrentPage(0);
  };

  // ==========================================
  // ÓRDENES DEL MANTENEDOR A
  // ==========================================
  const maintainerAOrders = useMemo(() => {
    if (!maintainerA) return [];
    const maintCode = Number(maintainerA.code);
    return orders.filter((o) => {
      const asig = getOrderAssignmentInfo(o);
      return Number(asig.code) === maintCode;
    });
  }, [orders, maintainerA]);

  // Conjunto base de órdenes para calcular filtros
  const baseFilterOrders = useMemo(() => {
    return maintainerA ? maintainerAOrders : orders;
  }, [maintainerA, maintainerAOrders, orders]);

  // Al seleccionar o cambiar Mantenedor A, reiniciar selección de órdenes y página, pero preservar los filtros activos
  const prevMaintainerACodeRef = useRef(maintainerA?.code);
  useEffect(() => {
    if (prevMaintainerACodeRef.current !== maintainerA?.code) {
      prevMaintainerACodeRef.current = maintainerA?.code;
      setSelectedOrders([]);
      setCurrentPage(0);
    }
  }, [maintainerA]);

  // Semanas disponibles
  const availableWeeks = useMemo(() => {
    if (!baseFilterOrders.length) return [];
    const base = baseFilterOrders.filter((o) => {
      if (!matchesMachine(o, selectMachine)) return false;
      if (!matchesService(o, selectServices)) return false;
      return true;
    });

    const weekMap = new Map();
    base.forEach((order) => {
      const wInfo = extractOrderWeekInfo(order);
      if (wInfo && Number.isFinite(wInfo.week)) {
        const key = `${wInfo.year}-${wInfo.week}`;
        if (!weekMap.has(key)) {
          weekMap.set(key, {
            key,
            week: wInfo.week,
            year: wInfo.year,
            count: 0,
          });
        }
        weekMap.get(key).count += 1;
      }
    });

    return Array.from(weekMap.values()).sort((a, b) => {
      if (a.year !== b.year) return b.year - a.year;
      return b.week - a.week;
    });
  }, [baseFilterOrders, selectMachine, selectServices]);

  const hasMultipleYearsInWeeks = useMemo(() => {
    const years = new Set(availableWeeks.map((w) => w.year).filter(Boolean));
    return years.size > 1;
  }, [availableWeeks]);

  const totalAvailableInWeeks = useMemo(() => {
    return availableWeeks.reduce((acc, curr) => acc + curr.count, 0);
  }, [availableWeeks]);


  // Frecuencias disponibles
  const availableFrequencies = useMemo(() => {
    if (!baseFilterOrders.length) return [];
    const base = baseFilterOrders.filter((o) => {
      if (!matchesWeek(o, selectWeek)) return false;
      if (!matchesMachine(o, selectMachine)) return false;
      if (!matchesService(o, selectServices)) return false;
      return true;
    });

    const freqMap = new Map();
    base.forEach((order) => {
      const raw =
        order?.info?.["Frec. Dias"] ??
        order?.info?.["FrecDias"] ??
        order?.info?.frecuencia ??
        order?.["Frec. Dias"];
      if (raw === undefined || raw === null || String(raw).trim() === "")
        return;
      const num = parseInt(String(raw).trim(), 10);
      const val = !isNaN(num) ? String(num) : String(raw).trim();
      const label = !isNaN(num) ? `${num} días` : String(raw).trim();
      freqMap.set(val, {
        value: val,
        label,
        count: (freqMap.get(val)?.count || 0) + 1,
      });
    });

    return Array.from(freqMap.values()).sort((a, b) => {
      const numA = parseInt(a.value, 10);
      const numB = parseInt(b.value, 10);
      if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
      return a.label.localeCompare(b.label);
    });
  }, [baseFilterOrders, selectWeek, selectMachine, selectServices]);

  // Unidades disponibles
  const availableUnits = useMemo(() => {
    const base = baseFilterOrders.filter((o) => {
      if (!matchesWeek(o, selectWeek)) return false;
      if (!matchesFrequency(o, selectFrequency)) return false;
      return true;
    });
    return getAvailableUnits(base, {
      selectMachine,
      selectServices,
      sortBy: "total",
    });
  }, [baseFilterOrders, selectWeek, selectFrequency, selectMachine, selectServices]);

  // Conteos dinámicos de máquinas y servicios
  const machineCounts = useMemo(() => {
    const counts = {};
    Object.keys(MACHINES).forEach((key) => {
      counts[key] = 0;
    });
    baseFilterOrders.forEach((o) => {
      if (!matchesWeek(o, selectWeek)) return false;
      if (!matchesFrequency(o, selectFrequency)) return false;
      Object.keys(MACHINES).forEach((key) => {
        if (matchesMachine(o, key)) {
          counts[key] = (counts[key] || 0) + 1;
        }
      });
    });
    return counts;
  }, [baseFilterOrders, selectWeek, selectFrequency]);

  const serviceCounts = useMemo(() => {
    const counts = {};
    Object.keys(SERVICES).forEach((key) => {
      counts[key] = 0;
    });
    baseFilterOrders.forEach((o) => {
      if (!matchesWeek(o, selectWeek)) return false;
      if (!matchesFrequency(o, selectFrequency)) return false;
      Object.keys(SERVICES).forEach((key) => {
        if (matchesService(o, key)) {
          counts[key] = (counts[key] || 0) + 1;
        }
      });
    });
    return counts;
  }, [baseFilterOrders, selectWeek, selectFrequency]);

  // Máquinas ordenadas priorizando las que tienen órdenes disponibles en el contexto actual
  const sortedMachineEntries = useMemo(() => {
    const entries = Object.entries(MACHINES);
    return [...entries].sort((a, b) => {
      const countA = machineCounts[a[0]] || 0;
      const countB = machineCounts[b[0]] || 0;
      if (countA > 0 && countB === 0) return -1;
      if (countA === 0 && countB > 0) return 1;
      if (countA > 0 && countB > 0) return countB - countA;
      return a[1].localeCompare(b[1]);
    });
  }, [machineCounts]);

  // Órdenes filtradas de Mantenedor A
  const filteredOrders = useMemo(() => {
    if (!maintainerA) return [];
    return maintainerAOrders
      .filter((o) => {
        if (!matchesWeek(o, selectWeek)) return false;
        if (!matchesFrequency(o, selectFrequency)) return false;
        if (!matchesMachine(o, selectMachine)) return false;
        if (!matchesService(o, selectServices)) return false;
        if (!matchesUnit(o, selectUnit)) return false;
        if (!matchesSearchTerm(o, searchTerm)) return false;
        return true;
      })
      .sort((a, b) => {
        if (a.isOverdue && !b.isOverdue) return -1;
        if (!a.isOverdue && b.isOverdue) return 1;
        if (a.isNearDue && !b.isNearDue) return -1;
        if (!a.isNearDue && b.isNearDue) return 1;

        const dateA = new Date(a.info?.fecha_creacion || 0);
        const dateB = new Date(b.info?.fecha_creacion || 0);
        if (dateA > dateB) return -1;
        if (dateA < dateB) return 1;
        return 0;
      });
  }, [
    maintainerA,
    maintainerAOrders,
    selectMachine,
    selectServices,
    selectUnit,
    searchTerm,
    selectWeek,
    selectFrequency,
  ]);

  // Sincronizar selección de órdenes
  useEffect(() => {
    setSelectedOrders((prev) => {
      if (!prev.length) return prev;
      const keep = prev.filter((code) =>
        filteredOrders.some((order) => Number(order.code) === Number(code)),
      );
      return keep.length === prev.length ? prev : keep;
    });
  }, [filteredOrders]);

  // Paginación
  const totalPages = Math.ceil(filteredOrders.length / N_VIEW_ORDERS);
  const paginatedOrders = useMemo(() => {
    const start = currentPage * N_VIEW_ORDERS;
    return filteredOrders.slice(start, start + N_VIEW_ORDERS);
  }, [filteredOrders, currentPage]);

  const selectedOrdersData = useMemo(() => {
    const set = new Set(selectedOrders.map(Number));
    return orders.filter((o) => set.has(Number(o.code)));
  }, [orders, selectedOrders]);

  const selectedOrdersHours = useMemo(() => {
    return (
      Math.round(
        selectedOrdersData.reduce((sum, o) => sum + getOrderHours(o), 0) * 10,
      ) / 10
    );
  }, [selectedOrdersData]);

  // Contadores de órdenes vencidas y próximas a vencer en la vista actual
  const overdueFilteredCount = useMemo(() => {
    return filteredOrders.filter((o) => o.isOverdue).length;
  }, [filteredOrders]);

  const nearDueFilteredCount = useMemo(() => {
    return filteredOrders.filter((o) => o.isNearDue && !o.isOverdue).length;
  }, [filteredOrders]);

  // Selección rápida de órdenes urgentes (vencidas o próximas a vencer)
  const handleSelectExpiring = useCallback(() => {
    const expiringCodes = filteredOrders
      .filter((o) => o.isNearDue || o.isOverdue)
      .map((o) => Number(o.code));
    if (!expiringCodes.length) return;

    setSelectedOrders((prev) => {
      const allSelected = expiringCodes.every((code) => prev.includes(code));
      if (allSelected) {
        return prev.filter((code) => !expiringCodes.includes(code));
      }
      return Array.from(new Set([...prev, ...expiringCodes]));
    });
  }, [filteredOrders]);

  // ==========================================
  // DASHBOARD DE CARGA DE MANTENEDORES
  // ==========================================
  const activeFilterTitle = useMemo(() => {
    const parts = [];
    if (selectWeek && selectWeek !== "all") {
      const w = availableWeeks.find((item) => item.key === selectWeek);
      parts.push(w ? `Semana ${w.week}` : `Sem. ${selectWeek}`);
    }
    if (selectFrequency) parts.push(`Frec: ${selectFrequency}d`);
    if (selectUnit) parts.push(`Unidad: ${selectUnit}`);
    else if (selectMachine)
      parts.push(`Máq: ${MACHINES[selectMachine] || selectMachine}`);
    else if (selectServices)
      parts.push(`Serv: ${SERVICES[selectServices] || selectServices}`);

    return parts.length > 0 ? parts.join(" | ") : "Todas las órdenes";
  }, [selectWeek, availableWeeks, selectFrequency, selectMachine, selectServices, selectUnit]);

  const maintainerWorkloads = useMemo(() => {
    return maintainers.map((maint) => {
      const maintCode = Number(maint.code);
      const allMaintOrders = orders.filter((o) => {
        const asig = getOrderAssignmentInfo(o);
        return Number(asig.code) === maintCode;
      });

      const filteredMaintOrders = allMaintOrders.filter((o) => {
        if (!matchesMachine(o, selectMachine)) return false;
        return true;
      });

      const filteredHours = filteredMaintOrders.reduce(
        (sum, o) => sum + getOrderHours(o),
        0,
      );
      const totalHours = allMaintOrders.reduce(
        (sum, o) => sum + getOrderHours(o),
        0,
      );

      const nearDueCount = allMaintOrders.filter(
        (o) => o.isNearDue && !o.isOverdue,
      ).length;
      const overdueCount = allMaintOrders.filter((o) => o.isOverdue).length;

      return {
        code: maint.code,
        name: maint.name,
        maintainer: maint,
        allOrdersCount: allMaintOrders.length,
        filteredOrdersCount: filteredMaintOrders.length,
        filteredHours: Math.round(filteredHours * 10) / 10,
        totalHours: Math.round(totalHours * 10) / 10,
        nearDueCount,
        overdueCount,
      };
    }).sort((a, b) => {
      if (workloadSortDirection === "alpha") {
        return (a.name || "").localeCompare(b.name || "", "es", {
          sensitivity: "base",
        });
      }
      const factor = workloadSortDirection === "asc" ? -1 : 1;
      // 1. Ordenar por carga de trabajo (horas en filtro)
      if (b.filteredHours !== a.filteredHours) {
        return (b.filteredHours - a.filteredHours) * factor;
      }
      // 2. Si empatan en horas de filtro, desempatar por horas totales asignadas
      if (b.totalHours !== a.totalHours) {
        return (b.totalHours - a.totalHours) * factor;
      }
      // 3. Desempatar por cantidad de órdenes filtradas
      if (b.filteredOrdersCount !== a.filteredOrdersCount) {
        return (b.filteredOrdersCount - a.filteredOrdersCount) * factor;
      }
      // 4. Desempatar por cantidad de órdenes totales
      if (b.allOrdersCount !== a.allOrdersCount) {
        return (b.allOrdersCount - a.allOrdersCount) * factor;
      }
      return (a.name || "").localeCompare(b.name || "", "es", {
        sensitivity: "base",
      });
    });
  }, [
    maintainers,
    orders,
    selectWeek,
    selectFrequency,
    selectMachine,
    selectServices,
    selectUnit,
    workloadSortDirection,
  ]);

  const dashboardTotals = useMemo(() => {
    return maintainerWorkloads.reduce(
      (acc, curr) => {
        acc.filteredOrders += curr.filteredOrdersCount;
        acc.filteredHours += curr.filteredHours;
        acc.totalOrders += curr.allOrdersCount;
        acc.totalHours += curr.totalHours;
        return acc;
      },
      { filteredOrders: 0, filteredHours: 0, totalOrders: 0, totalHours: 0 },
    );
  }, [maintainerWorkloads]);

  // Selección de órdenes
  const handleOrderToggle = (orderCode) => {
    const numeric = Number(orderCode);
    setSelectedOrders((prev) =>
      prev.includes(numeric)
        ? prev.filter((id) => id !== numeric)
        : [...prev, numeric],
    );
  };

  const handleSelectPage = () => {
    const pageCodes = paginatedOrders.map((o) => Number(o.code));
    const allSelected = pageCodes.every((code) =>
      selectedOrders.includes(code),
    );
    if (allSelected) {
      setSelectedOrders((prev) =>
        prev.filter((code) => !pageCodes.includes(code)),
      );
    } else {
      setSelectedOrders((prev) => Array.from(new Set([...prev, ...pageCodes])));
    }
  };

  const handleSelectAllFiltered = () => {
    if (selectedOrders.length === filteredOrders.length && filteredOrders.length > 0) {
      setSelectedOrders([]);
    } else {
      setSelectedOrders(filteredOrders.map((o) => Number(o.code)));
    }
  };

  // Scroll interactivo en lista de órdenes
  const checkScroll = useCallback(() => {
    const el = ordersListRef.current;
    if (!el) return;
    const hasScroll = el.scrollHeight > el.clientHeight;
    const atTop = el.scrollTop <= 10;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 10;
    setCanScrollUp(hasScroll && !atTop);
    setCanScrollDown(hasScroll && !atBottom);
  }, []);

  const handleOrdersScroll = () => {
    checkScroll();
  };

  const handleScrollDown = () => {
    if (ordersListRef.current) {
      ordersListRef.current.scrollBy({ top: 320, behavior: "smooth" });
    }
  };

  useEffect(() => {
    const el = ordersListRef.current;
    if (!el) return;

    checkScroll();

    let resizeObserver;
    if (typeof window !== "undefined" && window.ResizeObserver) {
      resizeObserver = new ResizeObserver(() => checkScroll());
      resizeObserver.observe(el);
      if (el.firstElementChild) {
        resizeObserver.observe(el.firstElementChild);
      }
    }

    const timer = setTimeout(checkScroll, 120);
    window.addEventListener("resize", checkScroll);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", checkScroll);
      if (resizeObserver) resizeObserver.disconnect();
    };
  }, [checkScroll, paginatedOrders, currentPage, expandedTasksOrder, expandedProtocolOrder, expandedHistoryOrder]);

  // Scroll interactivo en lista de mantenedores
  const checkMaintainersScroll = useCallback(() => {
    const el = maintainersListRef.current;
    if (!el) return;
    const hasScroll = el.scrollHeight > el.clientHeight;
    const atTop = el.scrollTop <= 10;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 10;
    setCanScrollUpMaintainers(hasScroll && !atTop);
    setCanScrollDownMaintainers(hasScroll && !atBottom);
  }, []);

  const handleMaintainersScroll = () => {
    checkMaintainersScroll();
  };

  const handleScrollDownMaintainers = () => {
    if (maintainersListRef.current) {
      maintainersListRef.current.scrollBy({ top: 260, behavior: "smooth" });
    }
  };

  useEffect(() => {
    const el = maintainersListRef.current;
    if (!el) return;

    checkMaintainersScroll();

    let resizeObserver;
    if (typeof window !== "undefined" && window.ResizeObserver) {
      resizeObserver = new ResizeObserver(() => checkMaintainersScroll());
      resizeObserver.observe(el);
      if (el.firstElementChild) {
        resizeObserver.observe(el.firstElementChild);
      }
    }

    const timer = setTimeout(checkMaintainersScroll, 120);
    window.addEventListener("resize", checkMaintainersScroll);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", checkMaintainersScroll);
      if (resizeObserver) resizeObserver.disconnect();
    };
  }, [checkMaintainersScroll, maintainerWorkloads, maintainers, workloadSortDirection, maintainerA, maintainerB]);

  // Acordeones
  const toggleTasks = (orderCode) => {
    setExpandedTasksOrder((prev) => (prev === orderCode ? null : orderCode));
    setExpandedProtocolOrder(null);
    setExpandedHistoryOrder(null);
  };

  const toggleProtocol = (orderCode) => {
    setExpandedTasksOrder(null);
    setExpandedHistoryOrder(null);
    setExpandedProtocolOrder((prev) => {
      if (prev === orderCode) return null;
      setSelectedProtocolIndex(0);
      return orderCode;
    });
  };

  const toggleHistory = (orderCode) => {
    setExpandedTasksOrder(null);
    setExpandedProtocolOrder(null);
    setExpandedHistoryOrder((prev) => (prev === orderCode ? null : orderCode));
  };

  // ==========================================
  // EJECUCIÓN DE REASIGNACIÓN / LIBERACIÓN
  // ==========================================
  const handleExecuteReassignment = async () => {
    if (selectedOrders.length === 0) {
      setAssignError("Selecciona al menos una orden para modificar.");
      return;
    }

    if (destinationMode === "reassign" && !maintainerB) {
      setAssignError("Selecciona al Mantenedor B (Destino) o activa la opción de liberar.");
      return;
    }

    const codesSet = new Set(selectedOrders.map(Number));
    setAssigning(true);
    setAssignError(null);

    try {
      let updates = [];
      const assignedDate = getChileCurrentDate();

      if (destinationMode === "release") {
        // Liberar órdenes
        updates = orders
          .filter((order) => codesSet.has(Number(order.code)))
          .map((order) => {
            let currentHistory = getOrderAssignments(order);
            if (
              currentHistory.length === 0 &&
              (order?.info?.asignado_a_code || order?.info?.Fecha_Asignada)
            ) {
              currentHistory = [
                {
                  fecha_asignacion:
                    order?.info?.Fecha_Asignada ||
                    order?.info?.fecha_asignacion ||
                    assignedDate,
                  asignado_a_code: order?.info?.asignado_a_code
                    ? Number(order.info.asignado_a_code)
                    : null,
                  asignado_a_name:
                    order?.info?.asignado_a_name ||
                    (order?.info?.asignado_a_code
                      ? `Mantenedor #${order.info.asignado_a_code}`
                      : null),
                  asignado_por_code: order?.info?.asignado_por_code ?? null,
                  asignado_por_name: order?.info?.asignado_por_name ?? null,
                  timestamp: new Date().toISOString(),
                },
              ];
            }

            const releaseEntry = {
              fecha_asignacion: assignedDate,
              asignado_a_code: null,
              asignado_a_name: null,
              asignado_por_code: user?.code ?? null,
              asignado_por_name: user?.name ?? null,
              timestamp: new Date().toISOString(),
              accion: "liberada",
            };

            const updatedHistory = [...currentHistory, releaseEntry];

            return {
              ...order,
              info: {
                ...(order.info || {}),
                asignado_a_code: null,
                asignado_a_name: null,
                asignado_por_code: null,
                asignado_por_name: null,
                Fecha_Asignada: null,
                historial_asignaciones: updatedHistory,
                asignaciones: updatedHistory,
                status: 0, // Pendiente / Sin asignar
              },
            };
          });
      } else {
        // Reasignar a Mantenedor B
        const maintCodeB = Number(maintainerB.code);
        updates = orders
          .filter((order) => codesSet.has(Number(order.code)))
          .map((order) => {
            let currentHistory = getOrderAssignments(order);
            if (
              currentHistory.length === 0 &&
              (order?.info?.asignado_a_code || order?.info?.Fecha_Asignada)
            ) {
              currentHistory = [
                {
                  fecha_asignacion:
                    order?.info?.Fecha_Asignada ||
                    order?.info?.fecha_asignacion ||
                    assignedDate,
                  asignado_a_code: order?.info?.asignado_a_code
                    ? Number(order.info.asignado_a_code)
                    : null,
                  asignado_a_name:
                    order?.info?.asignado_a_name ||
                    (order?.info?.asignado_a_code
                      ? `Mantenedor #${order.info.asignado_a_code}`
                      : null),
                  asignado_por_code: order?.info?.asignado_por_code ?? null,
                  asignado_por_name: order?.info?.asignado_por_name ?? null,
                  timestamp: new Date().toISOString(),
                },
              ];
            }

            const newEntry = {
              fecha_asignacion: assignedDate,
              asignado_a_code: maintCodeB,
              asignado_a_name: maintainerB.name,
              asignado_por_code: user?.code ?? null,
              asignado_por_name: user?.name ?? null,
              timestamp: new Date().toISOString(),
            };

            const updatedHistory = [...currentHistory, newEntry];

            return {
              ...order,
              info: {
                ...(order.info || {}),
                asignado_a_code: maintCodeB,
                asignado_a_name: maintainerB.name,
                asignado_por_code: user?.code ?? null,
                asignado_por_name: user?.name ?? null,
                Fecha_Asignada: assignedDate,
                historial_asignaciones: updatedHistory,
                asignaciones: updatedHistory,
                status: 1, // Asignada
              },
            };
          });
      }

      if (!updates.length) {
        throw new Error("No se encontraron órdenes para procesar.");
      }

      await bulkUpsertOrders(updates);

      const msg =
        destinationMode === "release"
          ? `¡${updates.length} orden${updates.length > 1 ? "es" : ""} liberada${updates.length > 1 ? "s" : ""} exitosamente!`
          : `¡${updates.length} orden${updates.length > 1 ? "es" : ""} reasignada${updates.length > 1 ? "s" : ""} a ${maintainerB.name}!`;

      setSuccessMessage(msg);
      setSelectedOrders([]);
      setExpandedTasksOrder(null);
      setExpandedProtocolOrder(null);
      setExpandedHistoryOrder(null);

      await loadOrders();
    } catch (err) {
      setAssignError(
        err?.message || "Ocurrió un error al procesar la reasignación.",
      );
    } finally {
      setAssigning(false);
    }
  };

  // Reasignar una sola orden directamente
  const handleReassignSingle = (orderCode) => {
    setSelectedOrders([Number(orderCode)]);
  };

  // Modal de cancelación / anulación
  const openCancelModal = useCallback((orderCodes) => {
    const numericCodes = Array.from(
      new Set(
        (orderCodes || [])
          .map((code) => Number(code))
          .filter((code) => Number.isFinite(code)),
      ),
    );
    if (!numericCodes.length) return;
    setCancelModal({
      open: true,
      orderCodes: numericCodes,
    });
  }, []);

  const closeCancelModal = useCallback(() => {
    if (canceling) return;
    setCancelModal({ open: false, orderCodes: [] });
  }, [canceling]);

  const handleConfirmCancel = useCallback(
    async ({ reasonKey, comment, orderCodes }) => {
      const reasonLabel = ORDER_CANCELLED[reasonKey];
      const trimmedComment = (comment || "").trim();

      if (!reasonLabel) {
        throw new Error("Selecciona un motivo de anulación válido.");
      }

      const numericCodes = Array.from(
        new Set(
          (orderCodes || [])
            .map((code) => Number(code))
            .filter((code) => Number.isFinite(code)),
        ),
      );

      if (!numericCodes.length) {
        throw new Error("No hay órdenes seleccionadas para anular.");
      }

      const codesSet = new Set(numericCodes);
      setCanceling(true);

      try {
        for (const numeric of numericCodes) {
          await cancelOrder(numeric, reasonLabel, trimmedComment);
        }

        setSelectedOrders((prev) =>
          prev.filter((code) => !codesSet.has(Number(code))),
        );
        setExpandedTasksOrder(null);
        setExpandedProtocolOrder(null);

        await loadOrders();
        setSuccessMessage(`Se anularon ${numericCodes.length} órdenes.`);
        return true;
      } finally {
        setCanceling(false);
      }
    },
    [loadOrders],
  );

  const isWeekFiltered = Boolean(selectWeek && selectWeek !== "all");

  const hasActiveFilters = Boolean(
    selectMachine ||
    selectServices ||
    selectUnit ||
    searchTerm ||
    selectFrequency ||
    isWeekFiltered,
  );

  // Estados de carga y error inicial
  if (loading && !orders.length) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-slate-500 animate-pulse space-y-4">
        <div className="h-10 w-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
        <p className="font-medium text-slate-700">
          Cargando órdenes asignadas y estado de mantenedores...
        </p>
      </div>
    );
  }

  if (error && !orders.length) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-red-800 shadow-sm">
        <div className="flex items-center justify-between gap-4">
          <div className="flex-1">
            <h3 className="font-semibold text-lg text-red-900">
              Error al sincronizar órdenes
            </h3>
            <p className="text-sm mt-0.5">{error}</p>
          </div>
          <button
            onClick={loadOrders}
            className="btn btn-sm bg-red-600 text-white hover:bg-red-700 cursor-pointer"
          >
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* ======================================================== */}
      {/* LAYOUT PRINCIPAL: FILTROS Y ÓRDENES (IZQ) + CARGA Y REASIGNACIÓN (DER) */}
      {/* ======================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* ======================================================== */}
        {/* COLUMNA IZQUIERDA: FILTROS + LISTADO DE ÓRDENES (8 COLS) */}
        {/* ======================================================== */}
        <div className="lg:col-span-8 space-y-4">
          {/* BLOQUE DE FILTROS Y BÚSQUEDA */}
          <div className="bg-white border border-slate-200 rounded-lg shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:p-3 flex flex-col justify-between gap-2">
            {/* Cabecera compacta */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                  Filtros
                </span>
                {maintainerA && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                    <span>Mantenedor Origen: {maintainerA.name}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setMaintainerA(null);
                        setSelectedOrders([]);
                      }}
                      className="ml-0.5 text-blue-500 hover:text-blue-800 font-bold cursor-pointer"
                      title="Quitar mantenedor origen"
                    >
                      ×
                    </button>
                  </span>
                )}
                {selectMachine && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                    <span>Máq: {MACHINES[selectMachine] || selectMachine}</span>
                    <button
                      type="button"
                      onClick={() => setSelectMachine("")}
                      className="ml-0.5 text-blue-500 hover:text-blue-800 font-bold cursor-pointer"
                      title="Quitar filtro de máquina"
                    >
                      ×
                    </button>
                  </span>
                )}
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="text-[11px] font-semibold text-rose-600 hover:text-rose-800 hover:underline cursor-pointer"
                  >
                    Limpiar filtros
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={loadOrders}
                disabled={loading}
                className="h-6 px-2 text-[11px] font-medium text-slate-600 border border-slate-300 rounded hover:bg-slate-100 disabled:opacity-50 transition-colors cursor-pointer"
                title="Recargar órdenes desde el servidor"
              >
                {loading ? "Actualizando..." : "Actualizar"}
              </button>
            </div>

            {/* Campo de búsqueda + Filtro Fecha Inicio (Semana) + Filtro Frecuencia */}
            <div className="grid grid-cols-6 items-center gap-1.5 flex-wrap sm:flex-nowrap">
              <div className="col-span-4 flex-1 flex items-center relative">
                <input
                  type="text"
                  value={searchTerm}
                  onChange={handleSearchChange}
                  placeholder="Buscar por código, unidad o texto..."
                  className="input w-full text-xs py-1 h-8 pr-7 bg-slate-50/50 border-slate-300 focus:bg-white focus:border-blue-500"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm("")}
                    className="absolute right-2 text-xs font-bold text-slate-400 hover:text-slate-700 cursor-pointer"
                    title="Borrar búsqueda"
                  >
                    ×
                  </button>
                )}
              </div>

              {/* Filtro Fecha Inicio / Emisión */}
              <select
                className={`col-span-1 input text-xs font-medium py-0.5 h-8 px-1.5 bg-slate-50/50 border-slate-300 focus:bg-white shrink-0 ${selectWeek && selectWeek !== "all"
                  ? "border-blue-500 bg-blue-50/50 text-blue-900 font-semibold"
                  : ""
                  }`}
                value={selectWeek}
                onChange={handleChangeWeek}
                title="Filtrar por Fecha Inicio / Emisión (Semana)"
              >
                <option value="all">
                  Todas las semanas ({totalAvailableInWeeks})
                </option>
                {selectWeek !== "all" && !availableWeeks.some((w) => w.key === selectWeek) && (
                  <option value={selectWeek}>
                    Semana {selectWeek.split("-")[1] || selectWeek} (0)
                  </option>
                )}
                {availableWeeks.map((item) => (
                  <option key={item.key} value={item.key}>
                    Semana {item.week}
                    {hasMultipleYearsInWeeks ? ` (${item.year})` : ""} ({item.count})
                  </option>
                ))}
              </select>

              {/* Filtro Frecuencia de días */}
              <select
                className={`col-span-1 input text-xs font-medium py-0.5 h-8 px-1.5 bg-slate-50/50 border-slate-300 focus:bg-white shrink-0 ${selectFrequency
                  ? "border-blue-500 bg-blue-50/50 text-blue-900 font-semibold"
                  : ""
                  }`}
                value={selectFrequency}
                onChange={handleChangeFrequency}
                title="Filtrar por frecuencia de días"
              >
                <option value="">Frec: Todas</option>
                {selectFrequency && !availableFrequencies.some((f) => f.value === selectFrequency) && (
                  <option value={selectFrequency}>
                    {selectFrequency} días (0)
                  </option>
                )}
                {availableFrequencies.map((freq) => (
                  <option key={freq.value} value={freq.value}>
                    {freq.label} ({freq.count})
                  </option>
                ))}
              </select>
            </div>

            {/* Fila compacta de selectores: Máquina, Servicio, Unidad */}
            <div className="grid grid-cols-3 gap-1.5">
              <select
                className={`input w-full text-xs font-medium py-0.5 h-8 px-1.5 bg-slate-50/50 border-slate-300 focus:bg-white ${selectMachine
                  ? "border-blue-500 bg-blue-50/50 text-blue-900 font-semibold"
                  : ""
                  }`}
                value={selectMachine}
                onChange={handleChangeMachine}
              >
                <option value="">
                  {maintainerA
                    ? `Máquina: Todas (${maintainerAOrders.length})`
                    : `Máquina: Todas (${orders.length})`}
                </option>
                {sortedMachineEntries.map(([key, value]) => {
                  const count = machineCounts[key] || 0;
                  return (
                    <option key={key} value={key}>
                      {value} ({key}) {count > 0 ? `(${count})` : "(0)"}
                    </option>
                  );
                })}
              </select>

              <select
                className={`input w-full text-xs font-medium py-0.5 h-8 px-1.5 bg-slate-50/50 border-slate-300 focus:bg-white ${selectServices
                  ? "border-blue-500 bg-blue-50/50 text-blue-900 font-semibold"
                  : ""
                  }`}
                value={selectServices}
                onChange={handleChangeServices}
              >
                <option value="">Servicio: Todos</option>
                {Object.entries(SERVICES).map(([key, value]) => {
                  const count = serviceCounts[key] || 0;
                  return (
                    <option key={key} value={key}>
                      {value} {count > 0 ? `(${count})` : "(0)"}
                    </option>
                  );
                })}
              </select>

              <select
                className={`input w-full text-xs font-medium py-0.5 h-8 px-1.5 bg-slate-50/50 border-slate-300 focus:bg-white ${selectUnit
                  ? "border-blue-500 bg-blue-50/50 text-blue-900 font-semibold"
                  : ""
                  }`}
                value={selectUnit}
                onChange={handleChangeUnit}
              >
                <option value="">
                  Unidad: Todas{availableUnits.length > 0 ? ` (${availableUnits.length})` : ""}
                </option>
                {selectUnit && !availableUnits.some((u) => u.unit === selectUnit) && (
                  <option value={selectUnit}>
                    {selectUnit} (0)
                  </option>
                )}
                {availableUnits.map(({ unit, total }) => (
                  <option key={unit} value={unit}>
                    {unit} {total > 0 ? `(${total})` : "(0)"}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* LISTADO DE TARJETAS DE ÓRDENES (ENCAPSULADO) */}
          <div className="card bg-white border border-slate-200 shadow-sm flex flex-col p-0 overflow-hidden lg:h-[calc(100dvh-235px)] relative">
            {/* Header del panel de órdenes */}
            <div className="px-3.5 py-2 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold text-slate-800 tracking-tight">
                  {maintainerA
                    ? `Órdenes asignadas a ${maintainerA.name}`
                    : "Listado de Órdenes a Reasignar"}
                </span>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                  {filteredOrders.length} {filteredOrders.length === 1 ? "orden" : "órdenes"}
                </span>
                {overdueFilteredCount > 0 && (
                  <span
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 shadow-2xs"
                    title={`${overdueFilteredCount} órdenes tienen el plazo nominal vencido`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-pulse" />
                    {overdueFilteredCount} {overdueFilteredCount === 1 ? "vencida" : "vencidas"}
                  </span>
                )}
                {nearDueFilteredCount > 0 && (
                  <span
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs"
                    title={`${nearDueFilteredCount} órdenes están próximas a su fecha límite de vencimiento`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    {nearDueFilteredCount} por vencer
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                {selectedOrders.length > 0 && (
                  <span className="font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 text-[11px]">
                    {selectedOrders.length} seleccionada{selectedOrders.length > 1 ? "s" : ""} ({selectedOrdersHours}h)
                  </span>
                )}
                {totalPages > 1 && (
                  <span className="text-[11px]">
                    Pág. <strong>{currentPage + 1}</strong> de <strong>{totalPages}</strong>
                  </span>
                )}
              </div>
            </div>

            {/* Contenedor scrolleable con indicadores de desplazamiento */}
            <div className="relative flex-1 min-h-0 flex flex-col">
              {/* Sombra de scroll superior */}
              {canScrollUp && (
                <div className="pointer-events-none absolute top-0 left-0 right-0 h-4 bg-gradient-to-b from-slate-300/40 to-transparent z-10 transition-opacity duration-200" />
              )}

              {/* Lista scrolleable */}
              <div
                ref={ordersListRef}
                onScroll={handleOrdersScroll}
                className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 bg-slate-50/40"
              >
                {!maintainerA ? (
                  /* Estado vacío: No se ha seleccionado al Mantenedor A */
                  <div className="card bg-white border border-dashed border-slate-300 p-12 text-center text-slate-500 space-y-3 my-6">
                    <div className="w-12 h-12 rounded-full bg-blue-50 text-blue-600 mx-auto flex items-center justify-center font-bold text-lg shadow-xs">
                      A
                    </div>
                    <h3 className="font-semibold text-slate-800 text-base">
                      Selecciona al Mantenedor A (Origen)
                    </h3>
                    <p className="text-sm max-w-md mx-auto text-slate-600 leading-relaxed">
                      {selectMachine ? (
                        <>
                          Filtro activo: <strong>{MACHINES[selectMachine] || selectMachine}</strong>. Elige un técnico en el panel lateral para ver y reasignar sus órdenes en esta máquina.
                        </>
                      ) : (
                        "Para ver y reasignar órdenes, selecciona primero al mantenedor origen en el panel lateral derecho, o haz clic directamente en cualquier técnico del listado de carga."
                      )}
                    </p>
                  </div>
                ) : paginatedOrders.length === 0 ? (
                  /* Estado vacío: Sin órdenes que coincidan con filtros */
                  <div className="card bg-white border border-slate-200 p-12 text-center text-slate-500 space-y-3">
                    <h3 className="font-semibold text-slate-700 text-base">
                      No se encontraron órdenes
                    </h3>
                    <p className="text-sm max-w-md mx-auto">
                      {hasActiveFilters
                        ? `No hay órdenes de ${maintainerA.name} que coincidan con los filtros aplicados.`
                        : `${maintainerA.name} no tiene órdenes de trabajo activas asignadas.`}
                    </p>
                    {hasActiveFilters && (
                      <button
                        onClick={handleResetFilters}
                        className="btn btn-outline btn-sm text-blue-600 border-blue-400 mt-2 cursor-pointer"
                      >
                        Restablecer filtros
                      </button>
                    )}
                  </div>
                ) : (
                  paginatedOrders.map((order) => {
                    const numericCode = Number(order.code);
                    const isSelected = selectedOrders.includes(numericCode);
                    const dueDateDisplay =
                      order?.info?.["Proximo Venc."] || "Sin fecha";
                    const creationDate = order?.info?.["F inicial"] || "Sin fecha";
                    const rawFrequency = order?.info?.["Frec. Dias"];
                    const frequencyDisplay =
                      rawFrequency === undefined ||
                        rawFrequency === null ||
                        rawFrequency === ""
                        ? "No definido"
                        : `${rawFrequency} días`;
                    const estimatedHours = getOrderHours(order);
                    const nUnidad = order?.info?.["N Unidad"] || "Sin unidad";
                    const isTasksExpanded = expandedTasksOrder === order.code;
                    const isProtocolExpanded = expandedProtocolOrder === order.code;
                    const isHistoryExpanded = expandedHistoryOrder === order.code;
                    const assignments = getOrderAssignments(order);
                    const currentAsig = getOrderAssignmentInfo(order);
                    const isReassigned = assignments.length > 1;
                    const protocolos = Array.isArray(order?.protocolos)
                      ? order.protocolos
                      : [];

                    const expirationInfo =
                      typeof order?.daysRemaining === "number" &&
                      Number.isFinite(order.daysRemaining)
                        ? order
                        : checkOrderExpiration(order);
                    const daysRemaining = expirationInfo.daysRemaining;
                    const isOrderOverdue = order.isOverdue ?? expirationInfo.isOverdue;
                    const isOrderNearDue = order.isNearDue ?? expirationInfo.isNearDue;

                    return (
                      <div
                        key={order.code}
                        className={`card bg-white transition-all duration-150 border ${order.isOverdue
                          ? "border-rose-400 border-l-4 border-l-rose-600 ring-2 ring-rose-200/80 shadow-rose-100/50"
                          : order.isNearDue
                            ? "border-amber-400 border-l-4 border-l-amber-500 ring-2 ring-amber-200/80 shadow-amber-100/50"
                            : isSelected
                              ? "border-blue-500 ring-2 ring-blue-100"
                              : "border-slate-200 hover:border-slate-300"
                          } shadow-xs rounded-xl overflow-hidden p-0`}
                      >
                        {/* Header de la tarjeta */}
                        <div
                          className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 border-b ${order.isOverdue
                            ? isSelected
                              ? "bg-rose-100/90 border-rose-200"
                              : "bg-rose-50/85 border-rose-200/70"
                            : order.isNearDue
                              ? isSelected
                                ? "bg-amber-100/90 border-amber-200"
                                : "bg-amber-50/85 border-amber-200/70"
                              : isSelected
                                ? "bg-blue-50/70 border-blue-100"
                                : "bg-slate-50/70 border-slate-100"
                            }`}
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              className={`h-4 w-4 rounded cursor-pointer ${order.isOverdue
                                ? "border-rose-400 text-rose-600 focus:ring-rose-500"
                                : order.isNearDue
                                  ? "border-amber-400 text-amber-600 focus:ring-amber-500"
                                  : "border-slate-300 text-blue-600 focus:ring-blue-500"
                                }`}
                              checked={isSelected}
                              onChange={() => handleOrderToggle(order.code)}
                            />
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-sm bg-white border border-slate-200 text-slate-800 px-2 py-0.5 rounded shadow-2xs">
                                #{order.code}
                              </span>
                              <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-slate-200 text-slate-700">
                                {nUnidad}
                              </span>
                            </div>
                          </div>

                          {/* Métricas e insignias header */}
                          <div className="flex items-center gap-2 text-xs">
                            {order.isOverdue ? (
                              <span
                                className="inline-flex items-center gap-1.5 font-bold px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 shadow-2xs text-[11px]"
                                title="El plazo de esta orden está vencido"
                              >
                                <span className="w-2 h-2 rounded-full bg-rose-600 animate-pulse" />
                                <span>Plazo vencido</span>
                                {typeof order.daysRemaining === "number" && (
                                  <span className="font-mono text-rose-950 font-extrabold">
                                    ({order.daysRemaining === 0 ? "Vence hoy" : `hace ${Math.abs(order.daysRemaining)}d`})
                                  </span>
                                )}
                              </span>
                            ) : order.isNearDue ? (
                              <span
                                className="inline-flex items-center gap-1.5 font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs text-[11px]"
                                title="Esta orden se encuentra próxima a vencer según su frecuencia"
                              >
                                <span className="relative flex h-2 w-2">
                                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                                  <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
                                </span>
                                <span>Próxima a vencer</span>
                                {typeof order.daysRemaining === "number" && (
                                  <span className="font-mono text-amber-950 font-extrabold">
                                    ({order.daysRemaining === 0 ? "Vence hoy" : `en ${order.daysRemaining}d`})
                                  </span>
                                )}
                              </span>
                            ) : null}

                            {isReassigned && (
                              <span
                                className="inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-300 shadow-2xs text-[11px]"
                                title={`Orden reasignada ${assignments.length} veces`}
                              >
                                <span>Reasignada</span>
                                <span className="font-mono font-bold">({assignments.length})</span>
                              </span>
                            )}

                            <span className="inline-flex items-center gap-1 font-medium px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
                              <span>Tiempo:</span>
                              <strong>
                                {estimatedHours > 0 ? `${estimatedHours.toFixed(2)}h` : "N/A"}
                              </strong>
                            </span>

                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-mono">
                              Tareas:{" "}
                              <strong>
                                {(order.tasks?.data
                                  ? order.tasks.data.filter(
                                    (task) => task.status === 2,
                                  ).length
                                  : 0) +
                                  "/" +
                                  (order.tasks?.Tasks_N ||
                                    order.tasks?.data?.length ||
                                    0)}
                              </strong>
                            </span>

                            {/* Botones de acción individual */}
                            <div className="flex items-center gap-1 ml-1">
                              <button
                                type="button"
                                className="btn btn-outline btn-sm text-xs py-1 px-2.5 h-auto text-blue-600 border-blue-300 hover:bg-blue-50 cursor-pointer"
                                onClick={() => handleReassignSingle(order.code)}
                                disabled={assigning}
                                title="Seleccionar esta orden para reasignar"
                              >
                                Reasignar
                              </button>
                              <button
                                type="button"
                                className="btn btn-outline btn-sm text-xs py-1 px-2 h-auto border-red-300 text-red-600 hover:bg-red-50 cursor-pointer"
                                onClick={() => openCancelModal([order.code])}
                                disabled={canceling}
                                title="Anular esta orden"
                              >
                                Anular
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Cuerpo de la tarjeta */}
                        <div className="p-4 space-y-3">
                          <div>
                            <h4 className="text-base font-semibold text-slate-800 leading-snug">
                              {order?.info?.Descripcion || "Sin descripción"}
                            </h4>
                          </div>

                          {/* Metadatos */}
                          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs text-slate-600 pt-1">
                            <div className="flex flex-col">
                              <span className="text-[11px] text-slate-400 font-medium">
                                Fecha Inicio / Emisión
                              </span>
                              <span className="font-medium text-slate-700">
                                {creationDate}
                              </span>
                            </div>
                            <div className="flex flex-col">
                              <span className="text-[11px] text-slate-400 font-medium">
                                Fecha Asignada
                              </span>
                              <span className="font-medium text-slate-700">
                                {currentAsig.rawDate || order?.info?.Fecha_Asignada || "N/A"}
                              </span>
                            </div>
                            <div className="flex flex-col">
                              <span className="text-[11px] text-slate-400 font-medium">
                                Vencimiento
                              </span>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`font-semibold ${isOrderOverdue
                                    ? "text-rose-700 font-bold"
                                    : isOrderNearDue
                                      ? "text-amber-800 font-bold"
                                      : "text-slate-800"
                                    }`}
                                >
                                  {dueDateDisplay}
                                </span>
                                {Number.isFinite(daysRemaining) && (
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded font-bold border ${isOrderOverdue
                                      ? "bg-rose-100 text-rose-800 border-rose-300"
                                      : isOrderNearDue
                                        ? "bg-amber-100 text-amber-900 border-amber-300"
                                        : "bg-emerald-50 text-emerald-800 border-emerald-200"
                                      }`}
                                    title={
                                      daysRemaining < 0
                                        ? `Vencida hace ${Math.abs(daysRemaining)} días`
                                        : daysRemaining === 0
                                          ? "Vence hoy"
                                          : `Faltan ${daysRemaining} días para que expire`
                                    }
                                  >
                                    {daysRemaining < 0
                                      ? `-${Math.abs(daysRemaining)}d`
                                      : daysRemaining === 0
                                        ? "Hoy"
                                        : `en ${daysRemaining}d`}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex flex-col">
                              <span className="text-[11px] text-slate-400 font-medium">
                                Frecuencia
                              </span>
                              <span className="font-medium text-slate-700">
                                {frequencyDisplay}
                              </span>
                            </div>
                            <div className="flex flex-col">
                              <span className="text-[11px] text-slate-400 font-medium">
                                Unidad / Equipo
                              </span>
                              <span
                                className="font-medium text-slate-700 truncate"
                                title={nUnidad}
                              >
                                {nUnidad}
                              </span>
                            </div>
                          </div>

                          {/* Botones inferiores para acordeón */}
                          <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => toggleTasks(order.code)}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${isTasksExpanded
                                  ? "bg-blue-600 text-white"
                                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                  }`}
                              >
                                <span>
                                  Tareas (
                                  {order?.tasks?.data?.length ||
                                    order?.tasks?.Tasks_N ||
                                    0}
                                  )
                                </span>
                                {order?.tasks?.data?.length > 0 && (
                                  <span
                                    className={`text-[10px] px-1 rounded ${isTasksExpanded
                                      ? "bg-blue-700 text-blue-100"
                                      : "bg-slate-200 text-slate-600"
                                      }`}
                                  >
                                    {[
                                      ...new Set(
                                        order.tasks.data
                                          .map((t) => t.Taller)
                                          .filter(Boolean),
                                      ),
                                    ].join(", ") || "General"}
                                  </span>
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => toggleProtocol(order.code)}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${isProtocolExpanded
                                  ? "bg-indigo-600 text-white"
                                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                  }`}
                              >
                                <span>Anexos ({protocolos.length})</span>
                              </button>

                              {assignments.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => toggleHistory(order.code)}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${isHistoryExpanded
                                    ? "bg-purple-600 text-white"
                                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                    }`}
                                >
                                  <span>Historial ({assignments.length})</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Panel desplegable de Tareas */}
                          {isTasksExpanded && (
                            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-xs space-y-2">
                              <div className="flex items-center justify-between font-semibold text-slate-700 border-b border-slate-200 pb-1.5">
                                <span>Detalle de tareas requeridas:</span>
                                <span className="text-[11px] text-slate-500 font-normal">
                                  Total horas: <strong>{estimatedHours}h</strong>
                                </span>
                              </div>
                              {Array.isArray(order?.tasks?.data) &&
                                order.tasks.data.length > 0 ? (
                                <ul className="divide-y divide-slate-200">
                                  {order.tasks.data.map((task, idx) => (
                                    <li
                                      key={idx}
                                      className="py-1.5 flex items-start justify-between gap-3"
                                    >
                                      <div className="flex items-start gap-2">
                                        <span className="font-mono text-slate-400 shrink-0">
                                          #{idx + 1}
                                        </span>
                                        <span className="text-slate-800">
                                          {task.Descripcion || "Sin descripción"}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-2 shrink-0">
                                        {task.Taller && (
                                          <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                                            {task.Taller}
                                          </span>
                                        )}
                                        {task["Hs Estim"] && (
                                          <span className="text-[10px] text-blue-700 font-mono">
                                            {task["Hs Estim"]}h
                                          </span>
                                        )}
                                      </div>
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p className="text-slate-500 italic py-1">
                                  No hay tareas detalladas asociadas a esta orden.
                                </p>
                              )}
                            </div>
                          )}

                          {/* Panel desplegable de Protocolos / Anexos */}
                          {isProtocolExpanded && (
                            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-xs space-y-2">
                              <div className="flex items-center justify-between font-semibold text-slate-700 border-b border-slate-200 pb-1.5">
                                <span>Protocolos de seguridad y anexos:</span>
                                {protocolos.length > 1 && (
                                  <select
                                    className="input text-xs py-0.5 px-2 h-auto"
                                    value={selectedProtocolIndex}
                                    onChange={(e) =>
                                      setSelectedProtocolIndex(
                                        Number(e.target.value),
                                      )
                                    }
                                  >
                                    {protocolos.map((_, idx) => (
                                      <option key={idx} value={idx}>
                                        Anexo {idx + 1}
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </div>
                              <div className="bg-white p-3 rounded border border-slate-200 font-mono text-[11px] text-slate-800 overflow-x-auto max-h-56">
                                <pre className="whitespace-pre-wrap">
                                  {protocolos.length > 0
                                    ? protocolos[selectedProtocolIndex]
                                    : "No hay protocolos de seguridad definidos para esta orden."}
                                </pre>
                              </div>
                            </div>
                          )}

                          {/* Panel desplegable de Historial de Asignaciones */}
                          {isHistoryExpanded && (
                            <div className="mt-3 rounded-lg border border-purple-200 bg-purple-50/40 p-3 text-xs space-y-2">
                              <div className="flex items-center justify-between font-semibold text-purple-900 border-b border-purple-200 pb-1.5">
                                <span>Historial de asignaciones:</span>
                                <span className="text-[11px] text-purple-700 font-normal">
                                  Total registros: <strong>{assignments.length}</strong>
                                </span>
                              </div>
                              <ul className="divide-y divide-purple-100">
                                {assignments.map((item, idx) => (
                                  <li
                                    key={idx}
                                    className="py-1.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-[11px]"
                                  >
                                    <div className="flex items-center gap-2">
                                      <span className="font-mono text-purple-600 font-bold">
                                        #{idx + 1}
                                      </span>
                                      <span className="font-semibold text-slate-800">
                                        {item.asignado_a_name ||
                                          (item.asignado_a_code
                                            ? `Mantenedor #${item.asignado_a_code}`
                                            : item.accion === "liberada"
                                              ? "Orden Liberada"
                                              : "Sin asignar")}
                                      </span>
                                      {item.asignado_a_code && (
                                        <span className="text-slate-500 font-mono">
                                          ({item.asignado_a_code})
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-3 text-slate-500">
                                      <span>
                                        Fecha:{" "}
                                        <strong className="text-slate-700">
                                          {item.fecha_asignacion || "N/A"}
                                        </strong>
                                      </span>
                                      {item.asignado_por_name && (
                                        <span>
                                          Por:{" "}
                                          <span className="text-slate-700">
                                            {item.asignado_por_name}
                                          </span>
                                        </span>
                                      )}
                                    </div>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Sombra / desvanecimiento inferior */}
              {canScrollDown && (
                <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-10 bg-gradient-to-t from-slate-200/80 via-slate-100/30 to-transparent z-10 transition-opacity duration-200" />
              )}

              {/* Botón flotante interactivo para deslizar */}
              {canScrollDown && (
                <button
                  type="button"
                  onClick={handleScrollDown}
                  className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1.5 px-3 py-1 bg-white/95 hover:bg-white text-slate-700 hover:text-blue-700 text-xs font-semibold rounded-full shadow-lg border border-blue-200 backdrop-blur-sm transition-all duration-200 animate-bounce cursor-pointer group"
                  title="Haz clic para deslizar hacia abajo"
                >
                  <svg
                    className="w-3.5 h-3.5 text-blue-600 transition-transform group-hover:translate-y-0.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2.5}
                      d="M19 14l-7 7m0 0l-7-7m7 7V3"
                    />
                  </svg>
                  <span>Desliza para ver más</span>
                </button>
              )}
            </div>

            {/* Paginación fija en el pie del panel */}
            {totalPages > 1 && (
              <div className="bg-white border-t border-slate-200 px-3.5 py-2 flex items-center justify-between gap-2 shrink-0">
                <span className="text-xs text-slate-500">
                  Mostrando{" "}
                  <strong className="text-slate-700">
                    {filteredOrders.length === 0 ? 0 : currentPage * N_VIEW_ORDERS + 1}
                  </strong>
                  -
                  <strong className="text-slate-700">
                    {Math.min(
                      (currentPage + 1) * N_VIEW_ORDERS,
                      filteredOrders.length,
                    )}
                  </strong>{" "}
                  de{" "}
                  <strong className="text-slate-700">
                    {filteredOrders.length}
                  </strong>
                </span>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm h-7 min-h-[28px] px-2 text-xs text-slate-700 border-slate-300 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                    onClick={() => {
                      setCurrentPage((prev) => Math.max(0, prev - 1));
                      setExpandedTasksOrder(null);
                      setExpandedProtocolOrder(null);
                      if (ordersListRef.current) ordersListRef.current.scrollTop = 0;
                    }}
                    disabled={currentPage === 0}
                  >
                    ← Anterior
                  </button>
                  <div className="px-2.5 py-0.5 bg-slate-100 border border-slate-200 rounded text-xs font-semibold text-slate-700">
                    {currentPage + 1} / {totalPages}
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm h-7 min-h-[28px] px-2 text-xs text-slate-700 border-slate-300 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                    onClick={() => {
                      setCurrentPage((prev) =>
                        Math.min(totalPages - 1, prev + 1),
                      );
                      setExpandedTasksOrder(null);
                      setExpandedProtocolOrder(null);
                      if (ordersListRef.current) ordersListRef.current.scrollTop = 0;
                    }}
                    disabled={currentPage >= totalPages - 1}
                  >
                    Siguiente →
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ======================================================== */}
        {/* COLUMNA DERECHA: REASIGNACIÓN Y CARGA DE MANTENEDORES (4 COLS) */}
        {/* Fusión compacta de "Seleccionar Mantenedor A/B" con "Carga de Mantenedores" */}
        {/* ======================================================== */}
        <div className="lg:col-span-4 lg:sticky top-2 space-y-4">
          <div className="card bg-white border border-slate-200 shadow-sm p-4 space-y-3 flex flex-col max-h-[calc(100dvh-90px)] rounded-xl">
            {/* Header del Dashboard y Reasignación */}
            <div className="border-b border-slate-100 pb-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold tracking-tight text-slate-900 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-600"></span>
                  <span>Carga & Reasignación (A ➔ B)</span>
                </h3>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                    {maintainers.length} activos
                  </span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${selectedOrders.length > 0
                      ? "bg-blue-600 text-white"
                      : "bg-slate-100 text-slate-500"
                      }`}
                  >
                    {selectedOrders.length} selec.
                  </span>
                </div>
              </div>

              <div className="mt-1 flex items-center justify-between text-xs text-slate-500 gap-2">
                <div className="flex items-center gap-1.5 truncate">
                  <span className="shrink-0">Filtro:</span>
                  <span className="font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 truncate max-w-[190px]">
                    {activeFilterTitle}
                  </span>
                </div>
                {selectedOrders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedOrders([])}
                    className="text-[11px] text-rose-600 hover:text-rose-800 font-medium hover:underline cursor-pointer shrink-0"
                  >
                    Limpiar selección
                  </button>
                )}
              </div>
            </div>

            {/* Módulo Compacto de Reasignación: Mantenedor A ➔ Órdenes ➔ Destino (B / Liberar) */}
            <div className="bg-slate-50/90 border border-slate-200/90 rounded-lg p-2.5 space-y-2 shrink-0">
              {/* Paso 1: Mantenedor A (Origen) */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                  <span className="flex items-center gap-1.5">
                    <span className="w-3.5 h-3.5 rounded-full bg-blue-600 text-white text-[9px] flex items-center justify-center font-bold">
                      A
                    </span>
                    <span>Mantenedor Origen</span>
                  </span>
                  {maintainerA ? (
                    <span className="text-[10px] text-blue-700 font-semibold">
                      {hasActiveFilters
                        ? `${filteredOrders.length} en filtro / ${maintainerAOrders.length} tot.`
                        : `${maintainerAOrders.length} OTs asignadas`}
                    </span>
                  ) : selectMachine ? (
                    <span className="text-[10px] text-blue-700 font-medium">
                      Filtro: {MACHINES[selectMachine] || selectMachine}
                    </span>
                  ) : null}
                </div>

                <div className="relative flex items-center">
                  <select
                    className={`input w-full text-xs font-medium py-0.5 h-8 pr-7 bg-white border-slate-300 focus:border-blue-500 ${maintainerA
                      ? "border-blue-500 bg-blue-50/40 text-blue-900 font-semibold"
                      : ""
                      }`}
                    value={maintainerA?.code || ""}
                    onChange={(e) => {
                      const code = Number(e.target.value);
                      const maint =
                        maintainers.find((m) => Number(m.code) === code) || null;
                      setMaintainerA(maint);
                      setSelectedOrders([]);
                      setAssignError(null);
                    }}
                  >
                    <option value="">Seleccionar técnico origen (A)</option>
                    {(() => {
                      const machineName = selectMachine ? (MACHINES[selectMachine] || selectMachine) : "";
                      const withOrders = maintainersAlphabetical.filter((m) => {
                        const mw = maintainerWorkloads.find((w) => Number(w.code) === Number(m.code));
                        return (mw?.filteredOrdersCount || 0) > 0;
                      }).sort((a, b) => {
                        const mwA = maintainerWorkloads.find((w) => Number(w.code) === Number(a.code));
                        const mwB = maintainerWorkloads.find((w) => Number(w.code) === Number(b.code));
                        return (mwB?.filteredOrdersCount || 0) - (mwA?.filteredOrdersCount || 0);
                      });

                      const withoutOrders = maintainersAlphabetical.filter((m) => {
                        const mw = maintainerWorkloads.find((w) => Number(w.code) === Number(m.code));
                        return (mw?.filteredOrdersCount || 0) === 0;
                      });

                      if (selectMachine && withOrders.length > 0) {
                        return (
                          <>
                            <optgroup label={`Con OTs en ${machineName} (${withOrders.length})`}>
                              {withOrders.map((maint) => {
                                const mw = maintainerWorkloads.find((w) => Number(w.code) === Number(maint.code));
                                const inFilter = mw?.filteredOrdersCount || 0;
                                const total = mw?.allOrdersCount || 0;
                                return (
                                  <option key={maint.code} value={maint.code}>
                                    #{maint.code} - {maint.name} ({inFilter} en {machineName} / {total} tot.)
                                  </option>
                                );
                              })}
                            </optgroup>
                            {withoutOrders.length > 0 && (
                              <optgroup label={`Sin OTs en ${machineName} (${withoutOrders.length})`}>
                                {withoutOrders.map((maint) => {
                                  const mw = maintainerWorkloads.find((w) => Number(w.code) === Number(maint.code));
                                  const total = mw?.allOrdersCount || 0;
                                  return (
                                    <option key={maint.code} value={maint.code}>
                                      #{maint.code} - {maint.name} (0 en {machineName} / {total} tot.)
                                    </option>
                                  );
                                })}
                              </optgroup>
                            )}
                          </>
                        );
                      }

                      if (hasActiveFilters && withOrders.length > 0) {
                        return (
                          <>
                            <optgroup label={`Con OTs en filtro (${withOrders.length})`}>
                              {withOrders.map((maint) => {
                                const mw = maintainerWorkloads.find((w) => Number(w.code) === Number(maint.code));
                                const inFilter = mw?.filteredOrdersCount || 0;
                                const total = mw?.allOrdersCount || 0;
                                return (
                                  <option key={maint.code} value={maint.code}>
                                    #{maint.code} - {maint.name} ({inFilter} en filtro / {total} tot.)
                                  </option>
                                );
                              })}
                            </optgroup>
                            {withoutOrders.length > 0 && (
                              <optgroup label={`Sin OTs en filtro (${withoutOrders.length})`}>
                                {withoutOrders.map((maint) => {
                                  const mw = maintainerWorkloads.find((w) => Number(w.code) === Number(maint.code));
                                  const total = mw?.allOrdersCount || 0;
                                  return (
                                    <option key={maint.code} value={maint.code}>
                                      #{maint.code} - {maint.name} (0 en filtro / {total} tot.)
                                    </option>
                                  );
                                })}
                              </optgroup>
                            )}
                          </>
                        );
                      }

                      return maintainersAlphabetical.map((maint) => {
                        const mw = maintainerWorkloads.find(
                          (w) => Number(w.code) === Number(maint.code),
                        );
                        const count = mw?.allOrdersCount || 0;
                        const hours = mw?.totalHours || 0;
                        return (
                          <option key={maint.code} value={maint.code}>
                            #{maint.code} - {maint.name} ({count} OTs, {hours}h)
                          </option>
                        );
                      });
                    })()}
                  </select>
                  {maintainerA && (
                    <button
                      type="button"
                      onClick={() => {
                        setMaintainerA(null);
                        setSelectedOrders([]);
                      }}
                      className="absolute right-2 text-xs font-bold text-slate-400 hover:text-slate-700 cursor-pointer"
                      title="Quitar técnico seleccionado"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>

              {/* Paso 2: Selección rápida de órdenes (solo si hay mantenedor A) */}
              {maintainerA && (
                <div className="space-y-1.5 pt-0.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleSelectPage}
                      disabled={paginatedOrders.length === 0}
                      className={`btn btn-sm h-7 min-h-[28px] px-2 text-[11px] font-medium border transition-colors flex-1 cursor-pointer ${paginatedOrders.length > 0 &&
                        paginatedOrders.every((o) =>
                          selectedOrders.includes(Number(o.code)),
                        )
                        ? "bg-slate-200 text-slate-800 border-slate-400"
                        : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
                        }`}
                    >
                      {paginatedOrders.length > 0 &&
                        paginatedOrders.every((o) =>
                          selectedOrders.includes(Number(o.code)),
                        )
                        ? "Deselec. pág"
                        : "Selec. pág"}
                    </button>

                    <button
                      type="button"
                      onClick={handleSelectAllFiltered}
                      disabled={filteredOrders.length === 0}
                      className={`btn btn-sm h-7 min-h-[28px] px-2 text-[11px] font-medium border transition-colors flex-1 cursor-pointer ${selectedOrders.length === filteredOrders.length &&
                        filteredOrders.length > 0
                        ? "bg-slate-200 text-slate-800 border-slate-400"
                        : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
                        }`}
                    >
                      {selectedOrders.length === filteredOrders.length &&
                        filteredOrders.length > 0
                        ? "Deselec. todas"
                        : `Todas (${filteredOrders.length})`}
                    </button>
                  </div>

                  {(overdueFilteredCount > 0 || nearDueFilteredCount > 0) && (
                    <button
                      type="button"
                      onClick={handleSelectExpiring}
                      className="btn btn-sm h-7 min-h-[28px] px-2 text-[11px] font-bold border w-full cursor-pointer bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100 flex items-center justify-center gap-1.5 transition-colors"
                      title="Seleccionar u omitir órdenes vencidas o próximas a vencer"
                    >
                      <span>Selec. urgentes ({overdueFilteredCount + nearDueFilteredCount})</span>
                    </button>
                  )}
                </div>
              )}

              {/* Paso 3: Selector de Destino (Mantenedor B o Liberar) */}
              <div className="space-y-1 pt-0.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                  <span className="flex items-center gap-1.5">
                    <span className="w-3.5 h-3.5 rounded-full bg-emerald-600 text-white text-[9px] flex items-center justify-center font-bold">
                      B
                    </span>
                    <span>Destino (Mantenedor B o Liberar)</span>
                  </span>
                  {maintainerB && (
                    <span className="text-[10px] text-emerald-700 font-semibold font-mono">
                      +{selectedOrders.length} OTs (+{selectedOrdersHours}h)
                    </span>
                  )}
                </div>

                <div className="relative flex items-center">
                  <select
                    className={`input w-full text-xs font-medium py-0.5 h-8 pr-7 bg-white border-slate-300 focus:border-blue-500 ${destinationMode === "release"
                      ? "border-amber-500 bg-amber-50/50 text-amber-900 font-semibold"
                      : maintainerB
                        ? "border-emerald-500 bg-emerald-50/50 text-emerald-900 font-semibold"
                        : ""
                      }`}
                    value={
                      destinationMode === "release"
                        ? "__RELEASE__"
                        : maintainerB?.code || ""
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === "__RELEASE__") {
                        setDestinationMode("release");
                        setMaintainerB(null);
                        setAssignError(null);
                      } else if (val) {
                        setDestinationMode("reassign");
                        const code = Number(val);
                        const maint =
                          maintainers.find((m) => Number(m.code) === code) || null;
                        setMaintainerB(maint);
                        setAssignError(null);
                      } else {
                        setDestinationMode("reassign");
                        setMaintainerB(null);
                      }
                    }}
                    disabled={!maintainerA || selectedOrders.length === 0}
                  >
                    <option value="">
                      {!maintainerA
                        ? "Selecciona primero Mantenedor A"
                        : selectedOrders.length === 0
                          ? "Selecciona órdenes en el listado"
                          : "Elegir Mantenedor B o Liberar..."}
                    </option>
                    <option value="__RELEASE__" className="text-amber-800 font-bold">
                      Liberar órdenes (Devolver a sin asignar)
                    </option>
                    <optgroup label="Reasignar a Mantenedor B">
                      {maintainersAlphabetical
                        .filter(
                          (m) =>
                            !maintainerA ||
                            Number(m.code) !== Number(maintainerA.code),
                        )
                        .map((maint) => {
                          const mw = maintainerWorkloads.find(
                            (w) => Number(w.code) === Number(maint.code),
                          );
                          const count = mw?.allOrdersCount || 0;
                          const hours = mw?.totalHours || 0;
                          return (
                            <option key={maint.code} value={maint.code}>
                              #{maint.code} - {maint.name} ({count} OTs, {hours}h)
                            </option>
                          );
                        })}
                    </optgroup>
                  </select>

                  {(maintainerB || destinationMode === "release") && (
                    <button
                      type="button"
                      onClick={() => {
                        setMaintainerB(null);
                        setDestinationMode("reassign");
                      }}
                      className="absolute right-2 text-xs font-bold text-slate-400 hover:text-slate-700 cursor-pointer"
                      title="Quitar destino"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>

              {/* Botones de acción compactos */}
              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  className={`btn btn-sm flex-1 h-7 min-h-[28px] text-xs font-bold text-white shadow-2xs py-0 cursor-pointer ${destinationMode === "release"
                    ? "bg-amber-600 hover:bg-amber-700 border-amber-600"
                    : "btn-primary"
                    }`}
                  disabled={
                    assigning ||
                    selectedOrders.length === 0 ||
                    (destinationMode === "reassign" && !maintainerB)
                  }
                  onClick={handleExecuteReassignment}
                >
                  {assigning ? (
                    "Procesando..."
                  ) : destinationMode === "release" ? (
                    `Liberar (${selectedOrders.length})`
                  ) : maintainerB ? (
                    `Reasignar a ${maintainerB.name} (${selectedOrders.length})`
                  ) : (
                    `Reasignar (${selectedOrders.length})`
                  )}
                </button>

                <button
                  type="button"
                  className="btn btn-outline btn-sm h-7 min-h-[28px] text-xs font-semibold text-rose-700 border-rose-300 hover:bg-rose-50 py-0 cursor-pointer"
                  onClick={() => openCancelModal(selectedOrders)}
                  disabled={canceling || selectedOrders.length === 0}
                  title="Anular las órdenes seleccionadas"
                >
                  {canceling ? "Anulando..." : `Anular (${selectedOrders.length})`}
                </button>
              </div>

              {/* Avisos compactos de error / éxito */}
              {(assignError || maintainersError || successMessage) && (
                <div
                  className={`text-[11px] leading-tight font-medium rounded px-2.5 py-1 flex items-center justify-between gap-1.5 ${successMessage
                    ? "text-emerald-800 bg-emerald-50 border border-emerald-200"
                    : assignError
                      ? "text-rose-700 bg-rose-50 border border-rose-200"
                      : "text-slate-600 bg-slate-100 border border-slate-200"
                    }`}
                >
                  <span className="truncate">
                    {successMessage || (assignError ? `Aviso: ${assignError}` : maintainersError)}
                  </span>
                  {successMessage && (
                    <button
                      type="button"
                      onClick={() => setSuccessMessage(null)}
                      className="font-bold text-emerald-700 hover:text-emerald-900 cursor-pointer"
                    >
                      ×
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Métricas resumidas */}
            <div className="grid grid-cols-2 gap-2 text-center shrink-0">
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
                <span className="block text-[11px] text-slate-500 font-medium">
                  Órdenes en filtro
                </span>
                <span className="text-base font-bold text-slate-900 font-mono">
                  {dashboardTotals.filteredOrders}
                </span>
                {hasActiveFilters && (
                  <span className="block text-[10px] text-slate-400">
                    ({dashboardTotals.totalOrders} total)
                  </span>
                )}
              </div>

              <div className="rounded-lg bg-blue-50/70 border border-blue-200 p-2">
                <span className="block text-[11px] text-blue-700 font-medium">
                  Horas estimadas
                </span>
                <span className="text-base font-bold text-blue-900 font-mono">
                  {Math.round(dashboardTotals.filteredHours * 10) / 10}h
                </span>
                {hasActiveFilters && (
                  <span className="block text-[10px] text-blue-500">
                    ({Math.round(dashboardTotals.totalHours * 10) / 10}h total)
                  </span>
                )}
              </div>
            </div>

            {/* Listado scrolleable de mantenedores con su carga */}
            <div className="flex-1 min-h-0 flex flex-col space-y-1.5 pt-1">
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider flex items-center justify-between px-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setWorkloadSortDirection((prev) =>
                      prev === "desc" ? "asc" : prev === "asc" ? "alpha" : "desc",
                    )
                  }
                  className="inline-flex items-center gap-1.5 hover:text-blue-700 transition-colors cursor-pointer group select-none"
                  title="Ordenar por carga o alfabéticamente (clic para alternar mayor / menor / A-Z)"
                >
                  <span className="group-hover:underline">Mantenedor</span>
                  <span className="text-[10px] text-blue-600 font-bold lowercase normal-case flex items-center gap-0.5">
                    {workloadSortDirection === "desc" ? (
                      <>
                        <span>mayor carga</span>
                        <svg
                          className="w-3 h-3 text-blue-600"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2.5}
                            d="M19 9l-7 7-7-7"
                          />
                        </svg>
                      </>
                    ) : workloadSortDirection === "asc" ? (
                      <>
                        <span>menor carga</span>
                        <svg
                          className="w-3 h-3 text-blue-600"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2.5}
                            d="M5 15l7-7 7 7"
                          />
                        </svg>
                      </>
                    ) : (
                      <>
                        <span>A-Z</span>
                        <svg
                          className="w-3 h-3 text-blue-600"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2.5}
                            d="M3 4h13M3 8h9m-9 4h6m4 0l4-4m0 0l4 4m-4-4v12"
                          />
                        </svg>
                      </>
                    )}
                  </span>
                </button>
                <span>Asignadas / Hs</span>
              </div>

              {/* Contenedor scrolleable con indicadores de desplazamiento */}
              <div className="relative flex-1 min-h-0 flex flex-col">
                {/* Sombra de scroll superior */}
                {canScrollUpMaintainers && (
                  <div className="pointer-events-none absolute top-0 left-0 right-0 h-4 bg-gradient-to-b from-slate-300/40 to-transparent z-10 transition-opacity duration-200" />
                )}

                <div
                  ref={maintainersListRef}
                  onScroll={handleMaintainersScroll}
                  className="space-y-2 overflow-y-auto pr-1 flex-1 min-h-0 pb-6"
                >
                {maintainerWorkloads.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-400 italic">
                    No hay mantenedores activos registrados para tu especialidad.
                  </div>
                ) : (
                  maintainerWorkloads.map((mw) => {
                    const isMaintA =
                      Number(maintainerA?.code) === Number(mw.code);
                    const isMaintB =
                      Number(maintainerB?.code) === Number(mw.code);

                    // Estado de carga de trabajo
                    let loadBadge = {
                      label: "Disponible",
                      bg: "bg-emerald-100 text-emerald-800 border-emerald-200",
                      barBg: "bg-emerald-500",
                    };
                    if (mw.filteredHours > 12) {
                      loadBadge = {
                        label: "Carga Alta",
                        bg: "bg-purple-100 text-purple-800 border-purple-200",
                        barBg: "bg-purple-600",
                      };
                    } else if (mw.filteredHours > 5) {
                      loadBadge = {
                        label: "Carga Media",
                        bg: "bg-amber-100 text-amber-800 border-amber-200",
                        barBg: "bg-amber-500",
                      };
                    } else if (mw.filteredHours > 0) {
                      loadBadge = {
                        label: "Carga Baja",
                        bg: "bg-sky-100 text-sky-800 border-sky-200",
                        barBg: "bg-sky-500",
                      };
                    }

                    const loadPercentage = Math.min(
                      100,
                      Math.round((mw.filteredHours / 8) * 100),
                    );

                    return (
                      <div
                        key={mw.code}
                        onClick={() => {
                          if (!maintainerA) {
                            setMaintainerA(mw.maintainer);
                            setSelectedOrders([]);
                          } else if (isMaintA) {
                            setMaintainerA(null);
                            setSelectedOrders([]);
                          } else if (selectedOrders.length > 0) {
                            setDestinationMode("reassign");
                            setMaintainerB(mw.maintainer);
                          } else {
                            setMaintainerA(mw.maintainer);
                            setSelectedOrders([]);
                          }
                        }}
                        className={`p-2.5 rounded-lg border transition-all cursor-pointer relative group ${isMaintA
                          ? "border-blue-500 bg-blue-50/70 ring-2 ring-blue-100 shadow-2xs"
                          : isMaintB
                            ? "border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-100 shadow-2xs"
                            : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50"
                          }`}
                        title={
                          !maintainerA
                            ? "Clic para fijar como Mantenedor A (Origen)"
                            : isMaintA
                              ? "Mantenedor A activo. Clic para deseleccionar."
                              : selectedOrders.length > 0
                                ? "Clic para fijar como Mantenedor B (Destino)"
                                : "Clic para cambiar y fijar como Mantenedor A"
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {/* Avatar con iniciales */}
                            <div
                              className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${isMaintA
                                ? "bg-blue-600 text-white"
                                : isMaintB
                                  ? "bg-emerald-600 text-white"
                                  : "bg-slate-200 text-slate-700"
                                }`}
                            >
                              {mw.name.substring(0, 2).toUpperCase()}
                            </div>

                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <h5 className="text-xs font-bold text-slate-800 truncate">
                                  {mw.name}
                                </h5>
                                {isMaintA && (
                                  <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-blue-600 text-white">
                                    Origen (A)
                                  </span>
                                )}
                                {isMaintB && (
                                  <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-emerald-600 text-white">
                                    Destino (B)
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[10px] text-slate-400 font-mono">
                                  #{mw.code}
                                </span>
                                {mw.overdueCount > 0 && (
                                  <span
                                    className="inline-flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 border border-rose-200"
                                    title={`${mw.overdueCount} órdenes con plazo vencido`}
                                  >
                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                                    {mw.overdueCount} vencida{mw.overdueCount > 1 ? "s" : ""}
                                  </span>
                                )}
                                {mw.nearDueCount > 0 && (
                                  <span
                                    className="inline-flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300"
                                    title={`${mw.nearDueCount} órdenes próximas a vencer`}
                                  >
                                    {mw.nearDueCount} por vencer
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="text-xs font-bold text-slate-800">
                              {mw.filteredOrdersCount} OTs{" "}
                              <span className="text-slate-400 font-normal">|</span>{" "}
                              <span className="text-blue-700 font-mono">
                                {mw.filteredHours}h
                              </span>
                            </div>
                            <span
                              className={`inline-block text-[10px] font-semibold px-1.5 py-0.2 rounded border ${loadBadge.bg}`}
                            >
                              {loadBadge.label}
                            </span>
                          </div>
                        </div>

                        {/* Barra de progreso de carga de trabajo */}
                        <div className="mt-2 w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${loadBadge.barBg}`}
                            style={{ width: `${loadPercentage}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
                </div>

                {/* Sombra / desvanecimiento inferior indicando que hay más mantenedores */}
                {canScrollDownMaintainers && (
                  <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-10 bg-gradient-to-t from-slate-200/80 via-slate-100/30 to-transparent z-10 transition-opacity duration-200" />
                )}

                {/* Indicador flotante interactivo de desplazamiento hacia abajo */}
                {canScrollDownMaintainers && (
                  <button
                    type="button"
                    onClick={handleScrollDownMaintainers}
                    className="absolute bottom-2 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1.5 px-3 py-1 bg-white/95 hover:bg-white text-slate-700 hover:text-blue-700 text-xs font-semibold rounded-full shadow-lg border border-blue-200 backdrop-blur-sm transition-all duration-200 animate-bounce cursor-pointer group"
                    title="Haz clic para deslizar hacia abajo o usa la rueda del ratón"
                  >
                    <svg
                      className="w-3.5 h-3.5 text-blue-600 transition-transform group-hover:translate-y-0.5"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2.5}
                        d="M19 14l-7 7m0 0l-7-7m7 7V3"
                      />
                    </svg>
                    <span>Desliza para ver más</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ======================================================== */}
      {/* MODAL DE ANULACIÓN DE ÓRDENES */}
      {/* ======================================================== */}
      <CancelOrdersModal
        open={cancelModal.open}
        orderCodes={cancelModal.orderCodes}
        busy={canceling}
        onClose={closeCancelModal}
        onConfirm={handleConfirmCancel}
      />
    </div>
  );
}

/**
 * Modal estándar para anulación de órdenes de trabajo (idéntico a component_assignOrden)
 */
function CancelOrdersModal({ open, orderCodes, busy, onClose, onConfirm }) {
  const [reasonKey, setReasonKey] = useState("");
  const [comment, setComment] = useState("");
  const [error, setError] = useState(null);

  useEffect(() => {
    if (open) {
      setReasonKey("");
      setComment("");
      setError(null);
    }
  }, [open, orderCodes]);

  if (!open) return null;

  const handleConfirm = async () => {
    if (!Object.prototype.hasOwnProperty.call(ORDER_CANCELLED, reasonKey)) {
      setError("Selecciona un motivo de anulación.");
      return;
    }

    const trimmedComment = comment.trim();
    if (!trimmedComment) {
      setError("Agrega un comentario descriptivo para anular la orden.");
      return;
    }

    try {
      await onConfirm({
        reasonKey,
        comment: trimmedComment,
        orderCodes,
      });
      onClose();
    } catch (err) {
      setError(
        err?.message || "No se pudieron anular las órdenes seleccionadas.",
      );
    }
  };

  const modalTitle =
    orderCodes.length > 1
      ? `Anular ${orderCodes.length} Órdenes de Trabajo`
      : `Anular Orden #${orderCodes[0]}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-xl bg-white shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in duration-150">
        <header className="border-b border-slate-200 bg-slate-50/80 px-5 py-4">
          <h2 className="text-base font-bold text-slate-900">{modalTitle}</h2>
          <p className="mt-1 text-xs text-slate-600">
            Esta acción marcará las órdenes como anuladas con el motivo y
            comentario registrado.
          </p>
        </header>

        <div className="space-y-4 px-5 py-4">
          <div>
            <label
              className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-600"
              htmlFor="reassign-cancel-reason"
            >
              Motivo de anulación
            </label>
            <select
              id="reassign-cancel-reason"
              className="input w-full text-sm"
              value={reasonKey}
              onChange={(e) => {
                setReasonKey(e.target.value);
                if (error) setError(null);
              }}
              disabled={busy}
            >
              <option value="">Seleccionar motivo...</option>
              {Object.entries(ORDER_CANCELLED).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-600"
              htmlFor="reassign-cancel-comment"
            >
              Comentario obligatorio
            </label>
            <textarea
              id="reassign-cancel-comment"
              className="input w-full resize-y text-sm"
              rows={3}
              placeholder="Explica la razón de la anulación para la trazabilidad..."
              value={comment}
              onChange={(e) => {
                setComment(e.target.value);
                if (error) setError(null);
              }}
              disabled={busy}
            />
          </div>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <span className="font-semibold text-slate-700">
              Órdenes afectadas:
            </span>
            <span className="ml-1 font-mono text-slate-800">
              {orderCodes.map((code) => `#${code}`).join(", ")}
            </span>
          </div>
        </div>

        <footer className="flex justify-end gap-2.5 border-t border-slate-200 bg-slate-50/50 px-5 py-3">
          <button
            type="button"
            className="btn btn-outline btn-sm text-slate-700 border-slate-300 cursor-pointer"
            onClick={onClose}
            disabled={busy}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-sm bg-red-600 text-white hover:bg-red-700 shadow-sm cursor-pointer"
            onClick={handleConfirm}
            disabled={busy}
          >
            {busy ? "Anulando..." : "Confirmar anulación"}
          </button>
        </footer>
      </div>
    </div>
  );
}
