/**
 * Vista de Supervisor - Asignación de Órdenes
 * Muestra las órdenes sin asignar y las que no están vencidas ni completadas/anuladas.
 * Permite filtrar por Máquina, Servicio, búsqueda de texto y ["N Unidad"].
 * Incluye Mini Dashboard lateral derecho con la carga de trabajo en tiempo real de cada mantenedor.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/Context/AuthContext";
import {
  bulkUpsertOrders,
  fetchMantOrdersBySpecialityAssign,
  fetchOrdersBySpecialityAssign,
  listUsers,
  cancelOrder,
  getOrderExpirationDetails,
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
  parseAnyOrderDate,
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
 * Obtiene la fecha en la zona horaria de Chile en formato "dd/mm/yyyy"
 * Si recibe targetDate, formatea esa fecha; si no, utiliza la fecha actual.
 */
const getChileCurrentDate = (targetDate = null) => {
  let dateObj = null;
  if (targetDate) {
    if (targetDate instanceof Date && !isNaN(targetDate.getTime())) {
      dateObj = targetDate;
    } else if (typeof targetDate === "string") {
      const ddmmyyyy = targetDate.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (ddmmyyyy) {
        const d = ddmmyyyy[1].padStart(2, "0");
        const m = ddmmyyyy[2].padStart(2, "0");
        const y = ddmmyyyy[3];
        return `${d}/${m}/${y}`;
      }
      dateObj = parseChileDateString(targetDate) || parseAnyOrderDate(targetDate);
    }
  }

  const baseDate = dateObj && !isNaN(dateObj.getTime()) ? dateObj : new Date();

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Santiago",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(baseDate);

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
 * Extrae la fecha inicial en timestamp numérico para ordenar de forma segura
 */
const getOrderStartDate = (order) => {
  const raw =
    order?.info?.["F inicial"] ??
    order?.info?.["F_inicial"] ??
    order?.info?.["Fecha Inicio"] ??
    order?.info?.fecha_inicio;
  const parsed = parseAnyOrderDate(raw);
  return parsed && !isNaN(parsed.getTime()) ? parsed.getTime() : 0;
};

/**
 * Normaliza el valor de prioridad a número (menor número = mayor prioridad: 1 > 2 > 3)
 */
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

export default function AssignOrden({
  _onClose,
  onClose,
  initialSpeciality,
  onAssignSuccess,
  selectedDate,
} = {}) {
  const { user } = useAuth();
  const [selectedSpeciality, setSelectedSpeciality] = useState(() => {
    if (initialSpeciality) return parseInt(initialSpeciality, 10);
    if (user?.speciality) return parseInt(user.speciality, 10);
    return 1;
  });

  const effectiveSpeciality =
    selectedSpeciality ||
    (user?.speciality ? parseInt(user.speciality, 10) : 1);

  useEffect(() => {
    if (initialSpeciality) {
      setSelectedSpeciality(parseInt(initialSpeciality, 10));
    }
  }, [initialSpeciality]);

  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Filtros
  const [selectMachine, setSelectMachine] = useState("");
  const [selectServices, setSelectServices] = useState("");
  const [selectUnit, setSelectUnit] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectWeek, setSelectWeek] = useState("");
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

  // Mantenedores y selección
  const [maintainers, setMaintainers] = useState([]);
  const [maintainersError, setMaintainersError] = useState(null);
  const [selectedMaintainer, setSelectedMaintainer] = useState(null);
  const [selectedOrders, setSelectedOrders] = useState([]);
  const [mantOrders, setMantOrders] = useState([]);
  // Acciones
  const [assigning, setAssigning] = useState(false);
  const [assignError, setAssignError] = useState(null);
  const [cancelModal, setCancelModal] = useState({
    open: false,
    orderCodes: [],
  });
  const [canceling, setCanceling] = useState(false);

  // Carga de órdenes
  const loadOrders = useCallback(async () => {
    const supervisorSpeciality = effectiveSpeciality;

    if (!supervisorSpeciality || isNaN(supervisorSpeciality)) {
      setOrders([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const data = await fetchOrdersBySpecialityAssign(supervisorSpeciality);
      const dataMant = await fetchMantOrdersBySpecialityAssign(supervisorSpeciality);
      setMantOrders(Array.isArray(dataMant) ? dataMant : []);
      const now = new Date();
      const decorated = (Array.isArray(data) ? data : []).map((order) => {
        const expirationInfo = checkOrderExpiration(order, now);
        return {
          ...order,
          ...expirationInfo,
        };
      });
      setOrders(decorated);
      setCurrentPage(0);
    } catch (err) {
      setError(
        err?.message || "No se pudieron obtener las órdenes disponibles.",
      );
    } finally {
      setLoading(false);
    }
  }, [effectiveSpeciality]);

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
        const supervisorSpeciality = effectiveSpeciality;
        const hasSupervisorSpeciality =
          supervisorSpeciality !== undefined &&
          supervisorSpeciality !== null &&
          supervisorSpeciality !== "" &&
          !isNaN(supervisorSpeciality);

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
  }, [user, effectiveSpeciality]);

  // Sincronizar mantenedor seleccionado
  useEffect(() => {
    if (!selectedMaintainer) return;
    const exists = maintainers.some(
      (m) => Number(m.code) === Number(selectedMaintainer.code),
    );
    if (!exists) {
      setSelectedMaintainer(null);
    }
  }, [maintainers, selectedMaintainer]);

  // Limpiar error de asignación al seleccionar mantenedor
  useEffect(() => {
    if (assignError && selectedMaintainer) {
      setAssignError(null);
    }
  }, [assignError, selectedMaintainer]);

  // Cambios de filtros de máquina / servicio / unidad
  const handleChangeMachine = (e) => {
    const val = e.target.value;
    setSelectServices("");
    setSelectMachine(val);
    setSelectUnit(""); // Reset unidad al cambiar de máquina
    setCurrentPage(0);
  };

  const handleChangeServices = (e) => {
    const val = e.target.value;
    setSelectMachine("");
    setSelectServices(val);
    setSelectUnit(""); // Reset unidad al cambiar de servicio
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

  // Órdenes sin asignar activas (base de órdenes disponibles)
  const unassignedOrders = useMemo(() => {
    // no filtrar, este proceso se realiza en la consulta
    return orders;
  }, [orders]);

  // Semanas disponibles de Fecha Inicio / Emisión (ordenadas de la más nueva a la más antigua)
  const availableWeeks = useMemo(() => {
    if (!unassignedOrders.length) return [];
    const base = unassignedOrders.filter((o) => {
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
  }, [unassignedOrders, selectMachine, selectServices]);

  const hasMultipleYearsInWeeks = useMemo(() => {
    const years = new Set(availableWeeks.map((w) => w.year).filter(Boolean));
    return years.size > 1;
  }, [availableWeeks]);

  const totalAvailableInWeeks = useMemo(() => {
    return availableWeeks.reduce((acc, curr) => acc + curr.count, 0);
  }, [availableWeeks]);

  // Por defecto se selecciona la semana más nueva
  useEffect(() => {
    setSelectWeek("all");
  }, [availableWeeks]);

  // Frecuencias de días disponibles (afectadas por la semana seleccionada, máquina y servicio)
  const availableFrequencies = useMemo(() => {
    if (!unassignedOrders.length) return [];
    const base = unassignedOrders.filter((o) => {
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
      if (raw !== undefined && raw !== null && String(raw).trim() !== "") {
        const val = parseInt(String(raw).trim(), 10);
        const key = !isNaN(val) ? val : String(raw).trim();
        if (!freqMap.has(key)) {
          freqMap.set(key, 0);
        }
        freqMap.set(key, freqMap.get(key) + 1);
      }
    });

    return Array.from(freqMap.entries())
      .map(([value, count]) => {
        const num = Number(value);
        let label = `${value} días`;
        if (!isNaN(num) && num === 1) {
          label = "1 día";
        }
        return {
          value: String(value),
          num: !isNaN(num) ? num : Infinity,
          label,
          count,
        };
      })
      .sort((a, b) => a.num - b.num);
  }, [unassignedOrders, selectWeek, selectMachine, selectServices]);

  // Si la frecuencia seleccionada ya no existe en la semana/filtros actuales, resetearla
  useEffect(() => {
    if (
      selectFrequency &&
      !availableFrequencies.some((f) => f.value === selectFrequency)
    ) {
      setSelectFrequency("");
    }
  }, [availableFrequencies, selectFrequency]);

  const handleResetFilters = () => {
    setSelectMachine("");
    setSelectServices("");
    setSelectUnit("");
    setSearchTerm("");
    setSelectFrequency("");
    hasUserSelectedWeek.current = false;
    setSelectWeek("all");
    setCurrentPage(0);
  };

  // Extraer lista dinámica de "N Unidad" según órdenes activas de la semana/frecuencia seleccionada y máquina/servicio actual
  const availableUnits = useMemo(() => {
    const activeOrders = filterStatus(orders).filter(
      (o) => matchesWeek(o, selectWeek) && matchesFrequency(o, selectFrequency),
    );
    return getAvailableUnits(activeOrders, {
      selectMachine,
      selectServices,
      sortBy: "unassigned",
    });
  }, [orders, selectWeek, selectFrequency, selectMachine, selectServices]);

  // Si la unidad seleccionada ya no existe en la semana/frecuencia/filtros actuales, resetearla
  useEffect(() => {
    if (
      selectUnit &&
      !availableUnits.some((u) => u.unit === selectUnit)
    ) {
      setSelectUnit("");
    }
  }, [availableUnits, selectUnit]);

  // Conteos de órdenes sin asignar por máquina y por servicio para la semana y frecuencia seleccionadas
  const { machineCounts, serviceCounts } = useMemo(() => {
    const mCounts = {};
    const sCounts = {};
    unassignedOrders.forEach((o) => {
      if (!matchesWeek(o, selectWeek)) return;
      if (!matchesFrequency(o, selectFrequency)) return;

      Object.keys(MACHINES).forEach((mKey) => {
        if (matchesMachine(o, mKey)) {
          mCounts[mKey] = (mCounts[mKey] || 0) + 1;
        }
      });

      Object.keys(SERVICES).forEach((sKey) => {
        if (matchesService(o, sKey)) {
          sCounts[sKey] = (sCounts[sKey] || 0) + 1;
        }
      });
    });
    return { machineCounts: mCounts, serviceCounts: sCounts };
  }, [unassignedOrders, selectWeek, selectFrequency]);

  // Si la máquina seleccionada ya no tiene órdenes con la semana/frecuencia activa, resetearla
  useEffect(() => {
    if (
      selectMachine &&
      (selectWeek !== "all" || selectFrequency) &&
      (!machineCounts[selectMachine] || machineCounts[selectMachine] === 0)
    ) {
      setSelectMachine("");
    }
  }, [machineCounts, selectMachine, selectWeek, selectFrequency]);

  // Si el servicio seleccionado ya no tiene órdenes con la semana/frecuencia activa, resetearlo
  useEffect(() => {
    if (
      selectServices &&
      (selectWeek !== "all" || selectFrequency) &&
      (!serviceCounts[selectServices] || serviceCounts[selectServices] === 0)
    ) {
      setSelectServices("");
    }
  }, [serviceCounts, selectServices, selectWeek, selectFrequency]);

  // Órdenes sin asignar filtradas para la lista principal
  const filteredOrders = useMemo(() => {
    return unassignedOrders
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
        // 1. Las próximas a vencer (y vencidas primero)
        const expA =
          typeof a?.daysRemaining === "number" && Number.isFinite(a.daysRemaining)
            ? a
            : checkOrderExpiration(a);
        const expB =
          typeof b?.daysRemaining === "number" && Number.isFinite(b.daysRemaining)
            ? b
            : checkOrderExpiration(b);

        // Vencidas primero
        if (expA.isOverdue && !expB.isOverdue) return -1;
        if (!expA.isOverdue && expB.isOverdue) return 1;
        if (expA.isOverdue && expB.isOverdue) {
          const daysA = Number.isFinite(expA.daysRemaining) ? expA.daysRemaining : -Infinity;
          const daysB = Number.isFinite(expB.daysRemaining) ? expB.daysRemaining : -Infinity;
          if (daysA !== daysB) return daysA - daysB;
        }

        // Próximas a vencer (más cercana a expirar primero)
        if (expA.isNearDue && !expB.isNearDue) return -1;
        if (!expA.isNearDue && expB.isNearDue) return 1;
        if (expA.isNearDue && expB.isNearDue) {
          const daysA = Number.isFinite(expA.daysRemaining) ? expA.daysRemaining : Infinity;
          const daysB = Number.isFinite(expB.daysRemaining) ? expB.daysRemaining : Infinity;
          if (daysA !== daysB) return daysA - daysB;
        }

        // 2. Las más recientes por "F inicial" (de más reciente a más antigua)
        const timeA = getOrderStartDate(a);
        const timeB = getOrderStartDate(b);
        if (timeA !== timeB) {
          return timeB - timeA;
        }

        // 3. Finalmente por prioridad (mayor prioridad primero: 1 > 2 > 3)
        const prioA = getOrderPriorityScore(a);
        const prioB = getOrderPriorityScore(b);
        if (prioA !== prioB) {
          return prioA - prioB;
        }

        return Number(a.code || 0) - Number(b.code || 0);
      });
  }, [
    unassignedOrders,
    selectMachine,
    selectServices,
    selectUnit,
    searchTerm,
    selectWeek,
    selectFrequency,
  ]);

  // Limpiar seleccionadas que ya no estén en las filtradas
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

  useEffect(() => {
    if (totalPages === 0) {
      if (currentPage !== 0) setCurrentPage(0);
      return;
    }
    if (currentPage > totalPages - 1) {
      setCurrentPage(totalPages - 1);
    }
  }, [currentPage, totalPages]);

  const paginatedOrders = useMemo(() => {
    const start = currentPage * N_VIEW_ORDERS;
    return filteredOrders.slice(start, start + N_VIEW_ORDERS);
  }, [filteredOrders, currentPage]);

  // Selección individual y masiva
  const handleOrderToggle = (orderCode) => {
    const numericCode = Number(orderCode);
    if (!Number.isFinite(numericCode)) return;
    setSelectedOrders((prev) =>
      prev.includes(numericCode)
        ? prev.filter((code) => code !== numericCode)
        : [...prev, numericCode],
    );
  };

  const handleSelectPage = () => {
    const pageCodes = paginatedOrders.map((o) => Number(o.code));
    const allSelected = pageCodes.every((code) =>
      selectedOrders.includes(code),
    );

    if (allSelected) {
      // Deseleccionar todas las de la página actual
      setSelectedOrders((prev) =>
        prev.filter((code) => !pageCodes.includes(code)),
      );
    } else {
      // Agregar las no seleccionadas
      setSelectedOrders((prev) => Array.from(new Set([...prev, ...pageCodes])));
    }
  };

  const handleSelectAllFiltered = () => {
    const allFilteredCodes = filteredOrders.map((o) => Number(o.code));
    if (selectedOrders.length === allFilteredCodes.length) {
      setSelectedOrders([]);
    } else {
      setSelectedOrders(allFilteredCodes);
    }
  };

  // Expansión de tareas, protocolos e historial
  const toggleTasks = (orderCode) => {
    setExpandedTasksOrder((prev) => (prev === orderCode ? null : orderCode));
    setExpandedProtocolOrder(null);
    setExpandedHistoryOrder(null);
  };

  const toggleProtocol = (orderCode) => {
    setSelectedProtocolIndex(0);
    setExpandedProtocolOrder((prev) => (prev === orderCode ? null : orderCode));
    setExpandedTasksOrder(null);
    setExpandedHistoryOrder(null);
  };

  const toggleHistory = (orderCode) => {
    setExpandedHistoryOrder((prev) => (prev === orderCode ? null : orderCode));
    setExpandedTasksOrder(null);
    setExpandedProtocolOrder(null);
  };

  // Detección y control de scroll para el listado de órdenes
  const checkScroll = useCallback(() => {
    const el = ordersListRef.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    const hasMoreDown = scrollHeight - scrollTop - clientHeight > 14;
    const hasMoreUp = scrollTop > 10;
    setCanScrollDown(hasMoreDown);
    setCanScrollUp(hasMoreUp);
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
      resizeObserver = new ResizeObserver(() => {
        checkScroll();
      });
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
  }, [checkScroll, paginatedOrders, currentPage, expandedTasksOrder, expandedProtocolOrder]);

  // Asignar órdenes
  const assignOrders = useCallback(
    async (orderCodes, maintainerToAssign = null) => {
      const targetMaint = maintainerToAssign || selectedMaintainer;
      if (!targetMaint) {
        setAssignError("Selecciona un mantenedor antes de asignar.");
        return;
      }

      const codesSet = new Set(
        (orderCodes || [])
          .map((code) => Number(code))
          .filter((code) => Number.isFinite(code)),
      );
      if (codesSet.size === 0) return;

      setAssigning(true);
      setAssignError(null);

      try {
        const maintCode = Number(targetMaint.code);
        const assignedDate = getChileCurrentDate(selectedDate);
        const updates = orders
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
              asignado_a_code: maintCode,
              asignado_a_name: targetMaint.name,
              asignado_por_code: user?.code ?? null,
              asignado_por_name: user?.name ?? null,
              timestamp: new Date().toISOString(),
            };

            const updatedHistory = [...currentHistory, newEntry];

            return {
              ...order,
              info: {
                ...(order.info || {}),
                asignado_a_code: maintCode,
                asignado_a_name: targetMaint.name,
                asignado_por_code: user?.code ?? null,
                asignado_por_name: user?.name ?? null,
                Fecha_Asignada: assignedDate,
                fecha_asignacion: assignedDate,
                historial_asignaciones: updatedHistory,
                asignaciones: updatedHistory,
                status: 1, // Asignada
              },
            };
          });

        if (!updates.length) {
          throw new Error(
            "No se encontraron órdenes seleccionadas para asignar.",
          );
        }

        await bulkUpsertOrders(updates);

        setOrders((prev) =>
          prev.map((order) => {
            if (!codesSet.has(Number(order.code))) return order;
            const updated = updates.find(
              (candidate) => Number(candidate.code) === Number(order.code),
            );
            return updated || order;
          }),
        );

        setSelectedOrders((prev) =>
          prev.filter((code) => !codesSet.has(Number(code))),
        );
        setExpandedTasksOrder(null);
        setExpandedProtocolOrder(null);
        setExpandedHistoryOrder(null);

        if (typeof onAssignSuccess === "function") {
          onAssignSuccess(updates);
        }

        await loadOrders();
      } catch (err) {
        setAssignError(
          err?.message || "No se pudo asignar las órdenes seleccionadas.",
        );
      } finally {
        setAssigning(false);
      }
    },
    [orders, selectedMaintainer, user, loadOrders, onAssignSuccess, selectedDate],
  );

  const handleAssignSelected = () => {
    assignOrders(selectedOrders);
  };

  const handleAssignSingle = (orderCode) => {
    assignOrders([orderCode]);
  };

  // Modal de cancelación
  const openCancelModal = useCallback((orderCodes) => {
    const numericCodes = Array.from(
      new Set(
        (orderCodes || [])
          .map((code) => Number(code))
          .filter((code) => Number.isFinite(code)),
      ),
    );
    if (!numericCodes.length) return;
    setCancelModal({ open: true, orderCodes: numericCodes });
  }, []);

  const closeCancelModal = useCallback(() => {
    setCancelModal({ open: false, orderCodes: [] });
  }, []);

  const handleConfirmCancellation = useCallback(
    async ({ reasonKey, comment, orderCodes }) => {
      const reasonLabel = ORDER_CANCELLED[reasonKey];
      if (!reasonLabel) {
        throw new Error("Selecciona un motivo de anulación.");
      }

      const trimmedComment = comment.trim();
      if (!trimmedComment) {
        throw new Error("Agrega un comentario para anular la orden.");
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

        setOrders((prev) =>
          prev.filter((order) => !codesSet.has(Number(order?.code))),
        );
        setSelectedOrders((prev) =>
          prev.filter((code) => !codesSet.has(Number(code))),
        );
        setExpandedTasksOrder(null);
        setExpandedProtocolOrder(null);

        await loadOrders();
        return true;
      } finally {
        setCanceling(false);
      }
    },
    [loadOrders],
  );

  // ==========================================
  // MINI DASHBOARD: Carga de trabajo en tiempo real
  // ==========================================
  const activeFilterTitle = useMemo(() => {
    const parts = [];
    if (selectWeek && selectWeek !== "all") {
      const w = availableWeeks.find((item) => item.key === selectWeek);
      parts.push(w ? `Semana ${w.week}` : `Sem. ${selectWeek}`);
    }
    if (selectFrequency) {
      parts.push(`Frec: ${selectFrequency}d`);
    }
    if (selectUnit) parts.push(`Unidad: ${selectUnit}`);
    else if (selectMachine)
      parts.push(`Máq: ${MACHINES[selectMachine] || selectMachine}`);
    else if (selectServices)
      parts.push(`Serv: ${SERVICES[selectServices] || selectServices}`);

    return parts.length > 0 ? parts.join(" | ") : "Todas las máquinas";
  }, [selectWeek, availableWeeks, selectFrequency, selectMachine, selectServices, selectUnit]);

  const maintainerWorkloads = useMemo(() => {
    const activeAssigned = filterStatus(mantOrders).filter((o) => {
      const asig = getOrderAssignmentInfo(o);
      const assigned = asig.code;
      return assigned !== undefined && assigned !== null && assigned !== "";
    });

    return maintainers.map((maint) => {
      const maintCode = Number(maint.code);

      // Todas las órdenes asignadas a este mantenedor
      const allMaintOrders = activeAssigned.filter((o) => {
        const asig = getOrderAssignmentInfo(o);
        return Number(asig.code) === maintCode;
      });

      // Órdenes asignadas en la máquina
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

      return {
        maintainer: maint,
        code: maintCode,
        name: maint.name,
        filteredCount: filteredMaintOrders.length,
        filteredHours: Math.round(filteredHours * 10) / 10,
        totalCount: allMaintOrders.length,
        totalHours: Math.round(totalHours * 10) / 10,
        orders: filteredMaintOrders,
      };
    }).sort((a, b) => {
      // Ordenar por carga de trabajo (horas en filtro) descendente
      if (b.filteredHours !== a.filteredHours) {
        return b.filteredHours - a.filteredHours;
      }
      // Si empatan en horas de filtro, desempatar por horas totales
      if (b.totalHours !== a.totalHours) {
        return b.totalHours - a.totalHours;
      }
      // Desempatar por cantidad de órdenes
      if (b.filteredCount !== a.filteredCount) {
        return b.filteredCount - a.filteredCount;
      }
      return a.name.localeCompare(b.name);
    });
  }, [mantOrders, maintainers, selectMachine]);

  // Totales acumulados para el dashboard
  const dashboardTotals = useMemo(() => {
    return maintainerWorkloads.reduce(
      (acc, curr) => {
        acc.filteredOrders += curr.filteredCount;
        acc.filteredHours += curr.filteredHours;
        acc.totalOrders += curr.totalCount;
        acc.totalHours += curr.totalHours;
        return acc;
      },
      {
        filteredOrders: 0,
        filteredHours: 0,
        totalOrders: 0,
        totalHours: 0,
      },
    );
  }, [maintainerWorkloads]);

  // Detección y control de scroll para el listado de mantenedores
  const checkMaintainersScroll = useCallback(() => {
    const el = maintainersListRef.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    const hasMoreDown = scrollHeight - scrollTop - clientHeight > 14;
    const hasMoreUp = scrollTop > 10;
    setCanScrollDownMaintainers(hasMoreDown);
    setCanScrollUpMaintainers(hasMoreUp);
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
      resizeObserver = new ResizeObserver(() => {
        checkMaintainersScroll();
      });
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
  }, [checkMaintainersScroll, maintainerWorkloads, maintainers, selectedMaintainer]);

  const defaultWeekKey = availableWeeks[0]?.key || "all";
  const isWeekFiltered = Boolean(selectWeek && selectWeek !== defaultWeekKey);

  const hasActiveFilters = Boolean(
    selectMachine ||
    selectServices ||
    selectUnit ||
    searchTerm ||
    selectFrequency ||
    isWeekFiltered,
  );

  // Estados de carga y error
  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-slate-500 animate-pulse space-y-4">
        <div className="h-10 w-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
        <p className="font-medium text-slate-700">
          Cargando órdenes y estado de mantenedores...
        </p>
      </div>
    );
  }

  if (error) {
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
            className="btn btn-sm bg-red-600 text-white hover:bg-red-700"
          >
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* Cabecera cuando se abre como Modal / Pop-up */}

      {/* ======================================================== */}
      {/* LAYOUT PRINCIPAL: FILTROS Y ÓRDENES (IZQ) + CARGA Y ASIGNACIÓN (DER) */}
      {/* ======================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* COLUMNA IZQUIERDA: FILTROS + LISTADO DE ÓRDENES (8 COLS) */}
        <div className="lg:col-span-8 space-y-4">
          {/* BLOQUE DE FILTROS Y BÚSQUEDA */}
          <div className="bg-white border border-slate-200 rounded-lg shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:p-3 flex flex-col justify-between gap-2">
            {/* Cabecera compacta */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                  Filtros
                </span>
                {(!user?.speciality || user?.role === "admin") && (
                  <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setSelectedSpeciality(1)}
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded cursor-pointer transition-colors ${effectiveSpeciality === 1
                        ? "bg-amber-500 text-white shadow-xs"
                        : "text-slate-600 hover:bg-slate-200"
                        }`}
                    >
                      Eléctrico
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedSpeciality(2)}
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded cursor-pointer transition-colors ${effectiveSpeciality === 2
                        ? "bg-blue-600 text-white shadow-xs"
                        : "text-slate-600 hover:bg-slate-200"
                        }`}
                    >
                      Mecánico
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedSpeciality(3)}
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded cursor-pointer transition-colors ${effectiveSpeciality === 3
                        ? "bg-emerald-600 text-white shadow-xs"
                        : "text-slate-600 hover:bg-slate-200"
                        }`}
                    >
                      Autónomo
                    </button>
                  </div>
                )}
                {selectedDate && (
                  <span className="text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded flex items-center gap-1">
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                    Fecha asignación: <strong>{getChileCurrentDate(selectedDate)}</strong>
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
                className="h-6 px-2 text-[11px] font-medium text-slate-600 border border-slate-300 rounded hover:bg-slate-100 disabled:opacity-50 transition-colors"
                title="Recargar órdenes desde el servidor"
              >
                {loading ? "Actualizando..." : "Actualizar"}
              </button>
            </div>

            {/* Campo de búsqueda + Filtro Fecha Inicio (Semana) + Filtro Frecuencia */}
            <div className="grid grid-cols-6 items-center gap-1.5 flex-wrap sm:flex-nowrap">
              <div className="col-span-4 flex-1 flex items-center">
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
                {availableFrequencies.map((freq) => (
                  <option key={freq.value} value={freq.value}>
                    {freq.label} ({freq.count})
                  </option>
                ))}
              </select>
            </div>

            {/* Fila ultra-compacta de selectores (sin labels superiores redundantes) */}
            <div className="grid grid-cols-3 gap-1.5">
              <select
                className="input w-full text-xs font-medium py-0.5 h-8 px-1.5 bg-slate-50/50 border-slate-300 focus:bg-white"
                value={selectMachine}
                onChange={handleChangeMachine}
              >
                <option value="">Máquina: Todas</option>
                {Object.entries(MACHINES).map(([key, value]) => {
                  const count = machineCounts[key] || 0;
                  return (
                    <option key={key} value={key}>
                      {value} ({key}) {count > 0 ? `(${count})` : "(0)"}
                    </option>
                  );
                })}
              </select>

              <select
                className="input w-full text-xs font-medium py-0.5 h-8 px-1.5 bg-slate-50/50 border-slate-300 focus:bg-white"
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
                {availableUnits.map(({ unit, unassigned }) => (
                  <option key={unit} value={unit}>
                    {unit} {unassigned > 0 ? `(${unassigned})` : "(0)"}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* LISTADO DE TARJETAS DE ÓRDENES (ENCAPSULADO) */}
          <div className="card bg-white border border-slate-200 shadow-sm flex flex-col p-0 overflow-hidden lg:h-[calc(100dvh-235px)] relative">
            {/* Header del panel de órdenes */}
            <div className="px-3.5 py-2 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-800 tracking-tight">
                  Listado de Órdenes
                </span>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                  {filteredOrders.length} {filteredOrders.length === 1 ? "orden" : "órdenes"}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                {selectedOrders.length > 0 && (
                  <span className="font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 text-[11px]">
                    {selectedOrders.length} seleccionada{selectedOrders.length > 1 ? "s" : ""}
                  </span>
                )}
                {totalPages > 1 && (
                  <span className="text-[11px]">
                    Pág. <strong>{currentPage + 1}</strong> de <strong>{totalPages}</strong>
                  </span>
                )}
              </div>
            </div>

            {/* Contenedor scrolleable de tarjetas con indicadores de desplazamiento */}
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
                {paginatedOrders.length === 0 ? (
                  <div className="card bg-white border border-slate-200 p-12 text-center text-slate-500 space-y-3">
                    <h3 className="font-semibold text-slate-700 text-base">
                      No se encontraron órdenes disponibles
                    </h3>
                    <p className="text-sm max-w-md mx-auto">
                      {hasActiveFilters
                        ? "No hay órdenes sin asignar que coincidan con los filtros aplicados. Intenta ampliar la búsqueda o restablecer los filtros."
                        : "No tienes órdenes pendientes de asignación en tu especialidad."}
                    </p>
                    {hasActiveFilters && (
                      <button
                        onClick={handleResetFilters}
                        className="btn btn-outline btn-sm text-blue-600 border-blue-400 mt-2"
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
                        className={`card bg-white transition-all duration-150 border ${isOrderOverdue
                          ? "border-rose-400 ring-2 ring-rose-100"
                          : isOrderNearDue
                            ? "border-amber-400 ring-2 ring-amber-100"
                            : isSelected
                              ? "border-blue-500 ring-2 ring-blue-100"
                              : "border-slate-200 hover:border-slate-300"
                          } shadow-xs rounded-xl overflow-hidden p-0`}
                      >
                        {/* Header de la tarjeta */}
                        <div
                          className={`flex flex-wrap items-center justify-between gap-2 px-2 py-2.5 border-b ${isSelected
                            ? "bg-blue-50/70 border-blue-100"
                            : "bg-slate-50/70 border-slate-100"
                            }`}
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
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
                            {isOrderOverdue ? (
                              <span className="inline-flex items-center font-semibold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200">
                                Plazo vencido
                              </span>
                            ) : isOrderNearDue ? (
                              <span className="inline-flex items-center font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                                Próximo a vencer
                              </span>
                            ) : null}

                            {assignments.length > 0 && (
                              <span
                                className="inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200 text-[11px]"
                                title={`Esta orden registra ${assignments.length} asignacion${assignments.length > 1 ? "es" : ""} en su historial`}
                              >
                                <span>Historial:</span>
                                <strong>{assignments.length}</strong>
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
                                className="btn btn-outline btn-sm text-xs py-1 px-2.5 h-auto text-blue-600 border-blue-300 hover:bg-blue-50"
                                onClick={() => handleAssignSingle(order.code)}
                                disabled={assigning || !selectedMaintainer}
                                title={
                                  selectedMaintainer
                                    ? `Asignar a ${selectedMaintainer.name}`
                                    : "Selecciona un mantenedor primero"
                                }
                              >
                                Asignar
                              </button>
                              <button
                                type="button"
                                className="btn btn-outline btn-sm text-xs py-1 px-2 h-auto border-red-300 text-red-600 hover:bg-red-50"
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
                          <div className={`grid grid-cols-2 ${assignments.length > 0 ? "sm:grid-cols-5" : "sm:grid-cols-4"} gap-2 text-xs text-slate-600 pt-1`}>
                            <div className="flex flex-col">
                              <span className="text-[11px] text-slate-400 font-medium">
                                Fecha Inicio / Emisión
                              </span>
                              <span className="font-medium text-slate-700">
                                {creationDate}
                              </span>
                            </div>
                            {assignments.length > 0 && (
                              <div className="flex flex-col">
                                <span className="text-[11px] text-slate-400 font-medium">
                                  Última Asignación
                                </span>
                                <span className="font-medium text-slate-700">
                                  {currentAsig.rawDate || "N/A"}
                                </span>
                              </div>
                            )}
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

              {/* Sombra / desvanecimiento inferior indicando que hay más órdenes */}
              {canScrollDown && (
                <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-10 bg-gradient-to-t from-slate-200/80 via-slate-100/30 to-transparent z-10 transition-opacity duration-200" />
              )}

              {/* Indicador flotante interactivo de desplazamiento hacia abajo */}
              {canScrollDown && (
                <button
                  type="button"
                  onClick={handleScrollDown}
                  className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1.5 px-3 py-1 bg-white/95 hover:bg-white text-slate-700 hover:text-blue-700 text-xs font-semibold rounded-full shadow-lg border border-blue-200 backdrop-blur-sm transition-all duration-200 animate-bounce cursor-pointer group"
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
                    className="btn btn-outline btn-sm h-7 min-h-[28px] px-2 text-xs text-slate-700 border-slate-300 hover:bg-slate-100 disabled:opacity-40"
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
                    className="btn btn-outline btn-sm h-7 min-h-[28px] px-2 text-xs text-slate-700 border-slate-300 hover:bg-slate-100 disabled:opacity-40"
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
        {/* COLUMNA DERECHA: ASIGNACIÓN Y CARGA DE MANTENEDORES (4 COLS) */}
        {/* ======================================================== */}
        <div className="lg:col-span-4 lg:sticky space-y-4">
          <div className="card bg-white border border-slate-200 shadow-sm p-4 space-y-3.5 flex flex-col max-h-[calc(100dvh-90px)]">
            {/* Header del Dashboard y Asignación */}
            <div className="border-b border-slate-100 pb-3 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold tracking-tight text-slate-900 flex items-center gap-2">
                  <span>Carga de Mantenedores</span>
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
                  <span className="font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 truncate max-w-[200px]">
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

            {/* Controles de Asignación y Selección de Mantenedor */}
            <div className="bg-slate-50/80 border border-slate-200/80 rounded-lg p-2.5 space-y-2 shrink-0">
              {/* Selector de Mantenedor y botones de selección rápida */}
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 min-w-[140px] flex items-center">
                  <select
                    className={`input w-full text-xs font-medium py-0.5 h-8 pr-7 bg-white border-slate-300 focus:border-blue-500 ${selectedMaintainer
                      ? "border-blue-500 bg-blue-50/40 text-blue-900 font-semibold"
                      : ""
                      }`}
                    value={selectedMaintainer?.code || ""}
                    onChange={(e) => {
                      const code = Number(e.target.value);
                      const maint =
                        maintainers.find((m) => Number(m.code) === code) || null;
                      setSelectedMaintainer(maint);
                    }}
                  >
                    <option value="">Seleccionar mantenedor</option>
                    {maintainers.map((maint) => (
                      <option key={maint.code} value={maint.code}>
                        #{maint.code} - {maint.name}
                      </option>
                    ))}
                  </select>
                  {selectedMaintainer && (
                    <button
                      type="button"
                      onClick={() => setSelectedMaintainer(null)}
                      className="absolute right-2 text-xs font-bold text-slate-400 hover:text-slate-700 cursor-pointer"
                      title="Quitar mantenedor seleccionado"
                    >
                      ×
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleSelectPage}
                  className={`btn btn-sm h-8 min-h-[32px] px-2 text-[11px] font-medium border transition-colors shrink-0 cursor-pointer ${paginatedOrders.length > 0 &&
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
                  className={`btn btn-sm h-8 min-h-[32px] px-2 text-[11px] font-medium border transition-colors shrink-0 cursor-pointer ${selectedOrders.length === filteredOrders.length &&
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

              {/* Botones de acción compactos */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  className="btn btn-primary btn-sm flex-1 h-7 min-h-[28px] text-xs font-bold py-0"
                  disabled={
                    assigning ||
                    selectedOrders.length === 0 ||
                    !selectedMaintainer
                  }
                  onClick={handleAssignSelected}
                >
                  {assigning
                    ? "Asignando..."
                    : selectedOrders.length > 0
                      ? `Asignar (${selectedOrders.length})`
                      : "Asignar"}
                </button>

                <button
                  type="button"
                  className="btn btn-outline btn-sm h-7 min-h-[28px] text-xs font-semibold text-rose-700 border-rose-300 hover:bg-rose-50 py-0"
                  onClick={() => openCancelModal(selectedOrders)}
                  disabled={canceling || selectedOrders.length === 0}
                >
                  {canceling ? "Anulando..." : `Anular (${selectedOrders.length})`}
                </button>
              </div>

              {/* Mensajes de aviso / error compactos */}
              {(assignError || maintainersError) && (
                <div className="text-[10px] leading-tight font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-0.5 truncate">
                  {assignError ? `Aviso: ${assignError}` : `Info: ${maintainersError}`}
                </div>
              )}
            </div>

            {/* Métricas resumidas en la máquina/filtro */}
            <div className="grid grid-cols-2 gap-2 text-center shrink-0">
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                <span className="block text-[11px] text-slate-500 font-medium">
                  Órdenes en filtro
                </span>
                <span className="text-lg font-bold text-slate-900 font-mono">
                  {dashboardTotals.filteredOrders}
                </span>
                {hasActiveFilters && (
                  <span className="block text-[10px] text-slate-400 mt-0.5">
                    ({dashboardTotals.totalOrders} total gral.)
                  </span>
                )}
              </div>

              <div className="rounded-lg bg-blue-50/70 border border-blue-200 p-2.5">
                <span className="block text-[11px] text-blue-700 font-medium">
                  Horas estimadas
                </span>
                <span className="text-lg font-bold text-blue-900 font-mono">
                  {Math.round(dashboardTotals.filteredHours * 10) / 10}h
                </span>
                {hasActiveFilters && (
                  <span className="block text-[10px] text-blue-500 mt-0.5">
                    ({Math.round(dashboardTotals.totalHours * 10) / 10}h total)
                  </span>
                )}
              </div>
            </div>

            {/* Listado de mantenedores con su carga */}
            <div className="flex-1 min-h-0 flex flex-col space-y-2 pt-1">
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider flex items-center justify-between px-0.5 shrink-0">
                <span>Mantenedor</span>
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
                  className="space-y-2.5 overflow-y-auto pr-1 flex-1 min-h-0 pb-6"
                >
                  {maintainerWorkloads.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400 italic">
                      No hay mantenedores activos registrados para tu especialidad.
                    </div>
                  ) : (
                    maintainerWorkloads.map((mw) => {
                      const isSelected =
                        Number(selectedMaintainer?.code) === Number(mw.code);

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

                      // Porcentaje de barra relativo a jornada de 8h (tope 100%)
                      const loadPercentage = Math.min(
                        100,
                        Math.round((mw.filteredHours / 8) * 100),
                      );

                      return (
                        <div
                          key={mw.code}
                          onClick={() => {
                            if (Number(selectedMaintainer?.code) === Number(mw.code)) {
                              setSelectedMaintainer(null);
                            } else {
                              setSelectedMaintainer(mw.maintainer);
                            }
                          }}
                          className={`p-2.5 rounded-lg border transition-all cursor-pointer ${isSelected
                            ? "border-blue-500 bg-blue-50/60 ring-2 ring-blue-100 shadow-2xs"
                            : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50"
                            }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              {/* Avatar con iniciales */}
                              <div
                                className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${isSelected
                                  ? "bg-blue-600 text-white"
                                  : "bg-slate-200 text-slate-700"
                                  }`}
                              >
                                {mw.name.substring(0, 2).toUpperCase()}
                              </div>

                              <div className="min-w-0">
                                <h5 className="text-xs font-bold text-slate-800 truncate">
                                  {mw.name}
                                </h5>
                                <span className="text-[10px] text-slate-400 font-mono">
                                  #{mw.code}
                                </span>
                              </div>
                            </div>

                            {/* Contadores para la máquina filtrada */}
                            <div className="text-right shrink-0">
                              <div className="flex items-center justify-end gap-1.5 text-xs font-semibold text-slate-900 font-mono">
                                <span>{mw.filteredCount} OTs</span>
                                <span className="text-slate-300">|</span>
                                <span className="text-blue-700">
                                  {mw.filteredHours}h
                                </span>
                              </div>
                              <span
                                className={`inline-block text-[9px] font-semibold px-1.5 py-0.2 rounded border ${loadBadge.bg}`}
                              >
                                {loadBadge.label}
                              </span>
                            </div>
                          </div>

                          {/* Barra de progreso de carga en filtro */}
                          <div className="mt-2 space-y-1">
                            <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${loadBadge.barBg}`}
                                style={{ width: `${Math.max(5, loadPercentage)}%` }}
                              />
                            </div>

                            {/* Indicador complementario si hay órdenes globales distintas */}
                            {hasActiveFilters &&
                              mw.totalCount !== mw.filteredCount && (
                                <div className="flex justify-between items-center text-[10px] text-slate-400 pt-0.5">
                                  <span>Total global:</span>
                                  <span className="font-mono">
                                    {mw.totalCount} OTs ({mw.totalHours}h)
                                  </span>
                                </div>
                              )}
                          </div>

                          {/* Feedback si está seleccionado */}
                          {isSelected && (
                            <div className="mt-2 pt-1.5 border-t border-blue-200/60 flex items-center justify-between text-[11px] text-blue-700 font-medium">
                              <span>Mantenedor seleccionado</span>
                              <span className="text-[10px] text-blue-500">
                                Listo para asignar
                              </span>
                            </div>
                          )}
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
        onConfirm={handleConfirmCancellation}
      />
    </div>
  );
}

/**
 * Modal de Anulación de Órdenes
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
              htmlFor="assign-cancel-reason"
            >
              Motivo de anulación
            </label>
            <select
              id="assign-cancel-reason"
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
              htmlFor="assign-cancel-comment"
            >
              Comentario obligatorio
            </label>
            <textarea
              id="assign-cancel-comment"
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
            className="btn btn-outline btn-sm text-slate-700 border-slate-300"
            onClick={onClose}
            disabled={busy}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-sm bg-red-600 text-white hover:bg-red-700 shadow-sm"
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
