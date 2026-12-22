/**
 * Vista de Administrador - Revisión y Gestión de Órdenes
 * El Administrador solo revisa órdenes que YA fueron revisadas por los supervisores (1ra aprobación).
 * Permite realizar la 2da aprobación al checklist (guardada en el JSON como una entrada auxiliar "admin"),
 * tanto de forma individual como por lote, para todas las especialidades, con filtros por máquina,
 * especialidad, fecha de ejecución y búsqueda de texto.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useAuth } from "@/Context/AuthContext";
import {
  listOrdersReview,
  markOrdersExpired,
  saveOrderChecklist,
  saveBatchOrderChecklists,
  saveOrderReview,
  saveBatchOrderReviews,
} from "@/utils/APIdb";
import { formatChileISODate } from "@/utils/timezone";
import {
  MACHINES,
  SERVICES,
  matchesMachine,
  matchesService,
  matchesUnit,
  matchesSearchTerm,
  getAvailableUnits,
  extractOrderWeekInfo,
  extractOrderWeek,
  extractOrderFechaFin,
  formatExecutionDate,
  isOrderChecklistEmpty,
  isOrderExecutionDateToday,
} from "@/utils/orderFilters";
import OrderCompletionChecklist from "@/components/OrderCompletionChecklist";

const TASK_STATUS_LABEL = {
  0: "Pendiente",
  1: "En progreso",
  2: "Completada",
  3: "Anulada",
};

const getTaskStatusLabel = (status) => {
  const numeric = Number(status);
  return TASK_STATUS_LABEL[numeric] ?? "Sin estado";
};

const areAllTasksCompleted = (order) => {
  const tasks = Array.isArray(order?.tasks?.data) ? order.tasks.data : [];
  return tasks.length > 0 && tasks.every((task) => Number(task?.status) === 2);
};

const hasCompletedChecklist = (checklist) => {
  if (!checklist) return false;
  const answers = Array.isArray(checklist.answers) ? checklist.answers : [];
  if (answers.length === 0) return false;
  return answers.every((answer) => {
    const value = typeof answer?.estado === "string" ? answer.estado : "";
    return value.trim().length > 0;
  });
};

/**
 * Verifica si el checklist cuenta con la 1ra aprobación del supervisor
 */
const hasSupervisorSignature = (checklist) => {
  if (!checklist?.supervisor) return false;
  const firma = checklist.supervisor?.firma;
  return typeof firma === "string" && firma.trim().length > 0;
};

/**
 * Verifica si el checklist cuenta con la 2da aprobación del administrador (entrada auxiliar)
 */
const hasAdminApproval = (checklist) => {
  const adminObj = checklist?.admin || checklist?.administrador;
  if (!adminObj) return false;
  const firma = adminObj?.firma;
  return typeof firma === "string" && firma.trim().length > 0;
};

/**
 * Verifica si la orden cuenta con revisión administrativa (para anuladas y vencidas,
 * o a través de la 2da aprobación de checklist).
 */
const hasAdminReview = (order) => {
  const rev = order?.info?.revision_admin;
  if (rev && typeof rev.firma === "string" && rev.firma.trim().length > 0) {
    return true;
  }
  return hasAdminApproval(order?.info?.checkListDict);
};

const SPECIALITY_LABELS = {
  1: "Eléctrico",
  2: "Mecánico",
  3: "Autónomo",
};

const getSpecialityLabel = (id) => {
  const numeric = Number(id);
  if (Number.isFinite(numeric) && SPECIALITY_LABELS[numeric]) {
    return SPECIALITY_LABELS[numeric];
  }
  return "Sin especialidad";
};

const getSpecialityBadgeStyle = (id) => {
  const numeric = Number(id);
  if (numeric === 1) {
    return "bg-amber-50 text-amber-800 border-amber-200";
  }
  if (numeric === 2) {
    return "bg-sky-50 text-sky-800 border-sky-200";
  }
  if (numeric === 3) {
    return "bg-emerald-50 text-emerald-800 border-emerald-200";
  }
  return "bg-slate-100 text-slate-700 border-slate-200";
};

const getFrequencyLabel = (order) => {
  const raw =
    order?.info?.["Frec. Dias"] ??
    order?.info?.["FrecDias"] ??
    order?.info?.frecuencia ??
    order?.["Frec. Dias"];
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return "N/D";
  }
  const str = String(raw).trim();
  if (/d[ií]as?/i.test(str)) {
    return str;
  }
  const num = Number(str);
  if (!isNaN(num) && num === 1) {
    return "1 día";
  }
  return `${str} días`;
};

/**
 * Extrae comentarios y observaciones de una orden
 */
const extractOrderComments = (order) => {
  const comments = [];

  // 1. Tareas del mantenedor
  const tasks = Array.isArray(order?.tasks?.data) ? order.tasks.data : [];
  tasks.forEach((task, idx) => {
    const obs =
      typeof task?.obs_assigned_to === "string"
        ? task.obs_assigned_to.trim()
        : "";
    if (obs) {
      comments.push({
        id: `task-${idx}`,
        source: `Tarea ${idx + 1}: ${task?.Descripcion || "Sin título"}`,
        text: obs,
        type: "task",
        badge: "Obs. Tarea",
      });
    }
  });

  // 2. Checklist y respuestas NO
  const checklist = order?.info?.checkListDict;
  if (checklist) {
    if (Array.isArray(checklist.answers)) {
      checklist.answers.forEach((ans) => {
        const obs = typeof ans?.obs === "string" ? ans.obs.trim() : "";
        const isNo = String(ans?.estado || "").toUpperCase() === "NO";
        if (obs || isNo) {
          comments.push({
            id: `chk-${ans.item}`,
            source: `Checklist Ítem #${ans.item}${isNo ? " (Marcado NO)" : ""}`,
            text: obs || "Ítem respondido 'NO' sin observación adicional",
            type: "checklist_item",
            isWarning: isNo,
            badge: isNo ? "Ítem NO" : "Obs. Checklist",
          });
        }
      });
    }

    const generalObs =
      typeof checklist.otrasObservaciones === "string"
        ? checklist.otrasObservaciones.trim()
        : "";
    if (generalObs) {
      comments.push({
        id: "chk-general",
        source: "Checklist: Observaciones Generales",
        text: generalObs,
        type: "checklist_general",
        badge: "Obs. General",
      });
    }

    if (checklist.admin?.observaciones) {
      comments.push({
        id: "chk-admin",
        source: "Observaciones del Administrador (2da Aprobación)",
        text: checklist.admin.observaciones,
        type: "admin_obs",
        badge: "Obs. Admin",
      });
    }
  }

  // 3. Observación general de la orden
  const orderObs =
    typeof order?.info?.observaciones === "string"
      ? order.info.observaciones.trim()
      : "";
  if (orderObs) {
    comments.push({
      id: "order-obs",
      source: "Observaciones de la Orden",
      text: orderObs,
      type: "order_general",
      badge: "Obs. Orden",
    });
  }

  // 4. Motivo de anulación
  const obsAnulada = order?.info?.obs_anulada;
  if (obsAnulada) {
    const text = Array.isArray(obsAnulada)
      ? obsAnulada.join(" - ")
      : String(obsAnulada).trim();
    if (text) {
      comments.push({
        id: "order-anulada",
        source: "Motivo de Anulación",
        text,
        type: "cancellation",
        isWarning: true,
        badge: "Anulación",
      });
    }
  }

  return comments;
};

/**
 * Construye el objeto de checklist con la 2da aprobación del administrador
 * PRESERVA intacta la 1ra aprobación del supervisor y añade la entrada auxiliar "admin".
 */
const buildBatchAdminSignedChecklist = (order, currentUser, customBatchNote = "") => {
  const existing = order?.info?.checkListDict;
  const fechaChile = formatChileISODate();

  const answersMap = new Map();
  if (Array.isArray(existing?.answers)) {
    for (const a of existing.answers) {
      if (a && a.item !== undefined) {
        answersMap.set(a.item, a);
      }
    }
  }

  const defaultItems = [1, 2, 3, 4, 5, 6, 7];
  const answers = defaultItems.map((item) => {
    const existingAns = answersMap.get(item);
    if (existingAns) {
      return {
        item,
        estado: existingAns.estado || "SI",
        obs: (existingAns.obs || "").trim(),
      };
    }
    return {
      item,
      estado: "SI",
      obs: "",
    };
  });

  const baseMeta = {
    tipo: "ORDEN",
    order_id: order?.code ?? null,
    detalle_mant:
      order?.info?.Descripcion ??
      order?.info?.detalle_mant ??
      "Checklist de Mantención y Seguridad",
    mantenedor_code: order?.info?.asignado_a ?? "",
    mantenedor_name: order?.info?.asignado_a_name ?? "",
    fecha: existing?.meta?.fecha || fechaChile,
    ...(existing?.meta || {}),
  };

  // Mantener intacta la 1ra validación del supervisor
  const supervisor = existing?.supervisor || null;

  // Nueva entrada auxiliar para la 2da aprobación del administrador
  const trimmedBatchNote = (customBatchNote || "").trim();
  const adminEntry = {
    nombre: (currentUser?.name || "Administrador").trim(),
    fecha: fechaChile,
    firma: String(currentUser?.code || "ADMIN").trim(),
    observaciones: trimmedBatchNote || null,
  };

  const currentOtrasObs = (existing?.otrasObservaciones || "").trim();
  let finalOtrasObs = currentOtrasObs;
  if (trimmedBatchNote) {
    finalOtrasObs = currentOtrasObs
      ? `${currentOtrasObs}\n[2da Aprobación Admin - ${currentUser?.name || ""}]: ${trimmedBatchNote}`
      : `[2da Aprobación Admin - ${currentUser?.name || ""}]: ${trimmedBatchNote}`;
  }

  return {
    ...existing,
    meta: baseMeta,
    answers,
    otrasObservaciones: finalOtrasObs,
    supervisor, // 1ra aprobación intacta
    admin: adminEntry, // Entrada auxiliar de 2da aprobación
  };
};


/**
 * Comparador para ordenar órdenes por código ascendente (o.code)
 */
const compareOrderCodes = (a, b) => {
  const codeA = Number(a?.code);
  const codeB = Number(b?.code);
  if (Number.isFinite(codeA) && Number.isFinite(codeB)) {
    return codeA - codeB;
  }
  return String(a?.code ?? "").localeCompare(String(b?.code ?? ""), undefined, {
    numeric: true,
  });
};

export default function OrdersManager() {
  const { user } = useAuth();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Navegación por estado principal:
  // "pending" (Revisadas por supervisor, esperando 2da aprobación del admin)
  // "approved" (Con 2da aprobación del admin completada)
  // "awaiting_supervisor" (Completadas esperando 1ra revisión del supervisor)
  // "annulled" (Estado 3)
  // "expired" (Estado 4)
  const [activeTab, setActiveTab] = useState("pending");

  // Filtro secundario de comentarios en órdenes pendientes: "all", "no_comments", "has_comments"
  const [commentFilter, setCommentFilter] = useState("all");

  // Filtros avanzados
  const [selectMachine, setSelectMachine] = useState("");
  const [selectServices, setSelectServices] = useState("");
  const [selectUnit, setSelectUnit] = useState("");
  const [selectSpeciality, setSelectSpeciality] = useState("");
  const [filterWeek, setFilterWeek] = useState("");
  const [filterDate, setFilterDate] = useState("");
  const [searchTerm, setSearchTerm] = useState("");

  // Filtros secundarios de revisión para órdenes anuladas, vencidas y sin checklist: "all" | "pending" | "reviewed"
  const [annulledReviewFilter, setAnnulledReviewFilter] = useState("all");
  const [expiredReviewFilter, setExpiredReviewFilter] = useState("all");
  const [noChecklistReviewFilter, setNoChecklistReviewFilter] = useState("all");

  const handleChangeMachine = (e) => {
    const val = e.target.value;
    setSelectServices("");
    setSelectMachine(val);
    setSelectUnit("");
  };

  const handleChangeServices = (e) => {
    const val = e.target.value;
    setSelectMachine("");
    setSelectServices(val);
    setSelectUnit("");
  };

  const handleChangeUnit = (e) => {
    setSelectUnit(e.target.value);
  };

  // Selección individual para detalles / modal checklist
  const [selectedOrderCode, setSelectedOrderCode] = useState(null);
  const [expandedCards, setExpandedCards] = useState(() => new Set());
  const [showChecklistModal, setShowChecklistModal] = useState(false);
  const [savingChecklist, setSavingChecklist] = useState(false);
  const [checklistError, setChecklistError] = useState(null);

  // Modal de Revisión Administrativa (sin checklist) para órdenes vencidas y anuladas
  const [reviewingNoChecklistOrder, setReviewingNoChecklistOrder] = useState(null);
  const [savingNoChecklistReview, setSavingNoChecklistReview] = useState(false);
  const [noChecklistError, setNoChecklistError] = useState(null);

  // Selección múltiple para revisión por lote
  const [selectedBatchCodes, setSelectedBatchCodes] = useState(() => new Set());
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchProcessing, setBatchProcessing] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0 });
  const [batchMessage, setBatchMessage] = useState(null);

  // Carga de todas las órdenes (vista Administrador para todas las especialidades)
  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);

    const fetchAndMaybeRevalidate = async (shouldRevalidate = true) => {
      const data = await listOrdersReview();
      const ordersArray = Array.isArray(data)
        ? [...data].sort(compareOrderCodes)
        : [];
      setOrders(ordersArray);

      if (!shouldRevalidate) return;

      const statusFourCodes = ordersArray
        .filter((order) => Number(order?.info?.status) === 4)
        .map((order) => order.code)
        .filter((code) => Number.isFinite(Number(code)));

      if (statusFourCodes.length === 0) return;

      try {
        const result = await markOrdersExpired(statusFourCodes);
        if (result?.expiredMarked > 0 || result?.restored > 0) {
          await fetchAndMaybeRevalidate(false);
        }
      } catch (validationError) {
        console.error(
          "No se pudo revalidar el estado de las órdenes vencidas",
          validationError,
        );
      }
    };

    try {
      await fetchAndMaybeRevalidate(true);
    } catch (err) {
      setError(
        err?.message || "No se pudieron obtener las órdenes para revisión.",
      );
      setOrders([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleOrdersChanged = () => {
      loadOrders();
    };
    window.addEventListener("orders:changed", handleOrdersChanged);
    return () => {
      window.removeEventListener("orders:changed", handleOrdersChanged);
    };
  }, [loadOrders]);

  // 1. Filtrar solo órdenes con estado != 0 && estado != 1, ordenadas por código (o.code)
  const relevantOrders = useMemo(() => {
    if (!Array.isArray(orders)) return [];
    return orders
      .filter((o) => {
        const status = Number(o?.info?.status);
        return status !== 0 && status !== 1;
      })
      .sort(compareOrderCodes);
  }, [orders]);

  // 2. Separación de Estados para Administrador:
  // - Órdenes PENDIENTES DE 2DA APROBACIÓN:
  //   Completadas (status 2), tareas listas, checklist listo,
  //   CON firma de supervisor (1ra aprobación) y SIN 2da aprobación del admin.
  const pendingAdminOrders = useMemo(() => {
    return relevantOrders.filter((order) => {
      const status = Number(order?.info?.status);
      const checklist = order?.info?.checkListDict;
      return (
        status === 2 &&
        areAllTasksCompleted(order) &&
        hasCompletedChecklist(checklist) &&
        hasSupervisorSignature(checklist) &&
        !hasAdminApproval(checklist)
      );
    });
  }, [relevantOrders]);

  // - Órdenes APROBADAS POR ADMIN (2DA APROBACIÓN):
  //   Completadas con 1ra firma de supervisor Y 2da firma de administrador.
  const approvedAdminOrders = useMemo(() => {
    return relevantOrders.filter((order) => {
      const status = Number(order?.info?.status);
      const checklist = order?.info?.checkListDict;
      return (
        status === 2 &&
        hasSupervisorSignature(checklist) &&
        hasAdminApproval(checklist)
      );
    });
  }, [relevantOrders]);

  // - Órdenes EN ESPERA DE SUPERVISOR:
  //   Completadas por el mantenedor pero que todavía NO han sido revisadas ni firmadas por el supervisor.
  const awaitingSupervisorOrders = useMemo(() => {
    return relevantOrders.filter((order) => {
      const status = Number(order?.info?.status);
      const checklist = order?.info?.checkListDict;
      return (
        status === 2 &&
        areAllTasksCompleted(order) &&
        hasCompletedChecklist(checklist) &&
        !hasSupervisorSignature(checklist)
      );
    });
  }, [relevantOrders]);

  // - Órdenes COMPLETADAS SIN CHECKLIST:
  //   Completadas (status 2) con checklist vacío ({}) y fecha de ejecución != hoy.
  const noChecklistOrders = useMemo(() => {
    return relevantOrders.filter((order) => {
      const status = Number(order?.info?.status);
      return (
        status === 2 &&
        isOrderChecklistEmpty(order) &&
        !isOrderExecutionDateToday(order)
      );
    });
  }, [relevantOrders]);

  // - Estado 3: Anuladas
  const annulledOrders = useMemo(() => {
    return relevantOrders.filter((order) => Number(order?.info?.status) === 3);
  }, [relevantOrders]);

  // - Estado 4: Vencidas
  const expiredOrders = useMemo(() => {
    return relevantOrders.filter((order) => Number(order?.info?.status) === 4);
  }, [relevantOrders]);

  // 3. Clasificación de órdenes pendientes de 2da aprobación entre Con Comentarios vs Sin Comentarios
  const pendingClassified = useMemo(() => {
    const withoutComments = [];
    const withComments = [];

    pendingAdminOrders.forEach((order) => {
      const comments = extractOrderComments(order);
      const orderWithMeta = { ...order, commentsList: comments };
      if (comments.length > 0) {
        withComments.push(orderWithMeta);
      } else {
        withoutComments.push(orderWithMeta);
      }
    });

    return { withoutComments, withComments };
  }, [pendingAdminOrders]);

  // Orden seleccionada para modal individual
  const currentSelectedOrder = useMemo(() => {
    if (!selectedOrderCode) return null;
    return (
      orders.find((o) => Number(o.code) === Number(selectedOrderCode)) || null
    );
  }, [orders, selectedOrderCode]);

  // Semanas disponibles identificadas en las órdenes cargadas para consulta rápida
  const availableWeeks = useMemo(() => {
    if (!Array.isArray(orders) || orders.length === 0) return [];
    const weekMap = new Map();

    orders.forEach((order) => {
      const weekInfo = extractOrderWeekInfo(order);
      if (weekInfo && Number.isFinite(weekInfo.week)) {
        const key = `${weekInfo.year}-${weekInfo.week}`;
        if (!weekMap.has(key)) {
          weekMap.set(key, {
            week: weekInfo.week,
            year: weekInfo.year,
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
  }, [orders]);

  const hasMultipleYearsInWeeks = useMemo(() => {
    const years = new Set(availableWeeks.map((w) => w.year).filter(Boolean));
    return years.size > 1;
  }, [availableWeeks]);

  const availableUnits = useMemo(() => {
    return getAvailableUnits(orders, {
      selectMachine,
      selectServices,
      sortBy: "total",
    });
  }, [orders, selectMachine, selectServices]);

  // Función de filtrado compuesta (Máquina, Servicio, Unidad, Especialidad, Semana, Fecha de Ejecución y Búsqueda)
  const applyFilters = useCallback(
    (orderList) => {
      let result = orderList;

      // Filtro por Máquina
      if (selectMachine) {
        result = result.filter((order) => matchesMachine(order, selectMachine));
      }

      // Filtro por Servicio
      if (selectServices) {
        result = result.filter((order) => matchesService(order, selectServices));
      }

      // Filtro por N° Unidad
      if (selectUnit) {
        result = result.filter((order) => matchesUnit(order, selectUnit));
      }

      // Filtro por Especialidad
      if (selectSpeciality) {
        const specNum = Number(selectSpeciality);
        result = result.filter(
          (order) => Number(order?.info?.["Especialidad_id"]) === specNum,
        );
      }

      // Filtro por Número de Semana
      if (filterWeek) {
        const targetWeek = Number(filterWeek);
        result = result.filter((order) => {
          const week = extractOrderWeek(order);
          return week === targetWeek;
        });
      }

      // Filtro por Fecha de Ejecución (fecha_fin)
      if (filterDate) {
        result = result.filter((order) => {
          const orderDate = extractOrderFechaFin(order);
          return orderDate === filterDate;
        });
      }

      // Filtro por texto de búsqueda
      if (searchTerm) {
        result = result.filter((order) => matchesSearchTerm(order, searchTerm));
      }

      return [...result].sort(compareOrderCodes);
    },
    [
      selectMachine,
      selectServices,
      selectUnit,
      selectSpeciality,
      filterWeek,
      filterDate,
      searchTerm,
    ],
  );

  const hasActiveFilters = useMemo(
    () =>
      Boolean(
        selectMachine ||
        selectServices ||
        selectUnit ||
        selectSpeciality ||
        filterWeek ||
        filterDate ||
        searchTerm.trim(),
      ),
    [
      selectMachine,
      selectServices,
      selectUnit,
      selectSpeciality,
      filterWeek,
      filterDate,
      searchTerm,
    ],
  );

  const handleClearFilters = () => {
    setSelectMachine("");
    setSelectServices("");
    setSelectUnit("");
    setSelectSpeciality("");
    setFilterWeek("");
    setFilterDate("");
    setSearchTerm("");
  };

  // Listas filtradas según filtros activos
  const filteredNoComments = useMemo(
    () => applyFilters(pendingClassified.withoutComments),
    [applyFilters, pendingClassified.withoutComments],
  );

  const filteredWithComments = useMemo(
    () => applyFilters(pendingClassified.withComments),
    [applyFilters, pendingClassified.withComments],
  );

  const filteredApproved = useMemo(
    () => applyFilters(approvedAdminOrders),
    [applyFilters, approvedAdminOrders],
  );

  const filteredAwaitingSupervisor = useMemo(
    () => applyFilters(awaitingSupervisorOrders),
    [applyFilters, awaitingSupervisorOrders],
  );

  const filteredNoChecklist = useMemo(
    () => applyFilters(noChecklistOrders),
    [applyFilters, noChecklistOrders],
  );

  const filteredNoChecklistPending = useMemo(
    () => filteredNoChecklist.filter((o) => !hasAdminReview(o)),
    [filteredNoChecklist],
  );

  const filteredNoChecklistReviewed = useMemo(
    () => filteredNoChecklist.filter((o) => hasAdminReview(o)),
    [filteredNoChecklist],
  );

  const filteredAnnulled = useMemo(
    () => applyFilters(annulledOrders),
    [applyFilters, annulledOrders],
  );

  const filteredAnnulledPending = useMemo(
    () => filteredAnnulled.filter((o) => !hasAdminReview(o)),
    [filteredAnnulled],
  );

  const filteredAnnulledReviewed = useMemo(
    () => filteredAnnulled.filter((o) => hasAdminReview(o)),
    [filteredAnnulled],
  );

  const filteredExpired = useMemo(
    () => applyFilters(expiredOrders),
    [applyFilters, expiredOrders],
  );

  const filteredExpiredPending = useMemo(
    () => filteredExpired.filter((o) => !hasAdminReview(o)),
    [filteredExpired],
  );

  const filteredExpiredReviewed = useMemo(
    () => filteredExpired.filter((o) => hasAdminReview(o)),
    [filteredExpired],
  );

  // Toggle expandir tarjeta
  const toggleExpand = (code) => {
    setExpandedCards((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  // Manejo de selección múltiple (Batch)
  const toggleSelectBatch = (code) => {
    setSelectedBatchCodes((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const handleSelectAllNoComments = () => {
    setSelectedBatchCodes((prev) => {
      const next = new Set(prev);
      filteredNoComments.forEach((o) => next.add(o.code));
      return next;
    });
  };

  const handleSelectAllPending = () => {
    setSelectedBatchCodes((prev) => {
      const next = new Set(prev);
      filteredNoComments.forEach((o) => next.add(o.code));
      filteredWithComments.forEach((o) => next.add(o.code));
      return next;
    });
  };

  const handleClearBatchSelection = () => {
    setSelectedBatchCodes(new Set());
  };

  // Apertura de modal individual para que el admin dé la 2da aprobación
  const handleOpenIndividualChecklist = (order) => {
    setSelectedOrderCode(order.code);
    setChecklistError(null);
    setShowChecklistModal(true);
  };

  const handleCloseIndividualChecklist = () => {
    setShowChecklistModal(false);
    setChecklistError(null);
  };

  const handleSaveIndividualChecklist = async (payload) => {
    if (!currentSelectedOrder) return;
    try {
      setSavingChecklist(true);
      setChecklistError(null);
      const updatedOrder = await saveOrderChecklist(
        currentSelectedOrder.code,
        payload,
        { existingOrder: currentSelectedOrder },
      );
      setOrders((prev) =>
        prev.map((o) =>
          Number(o.code) === Number(updatedOrder.code) ? updatedOrder : o,
        ),
      );
      setShowChecklistModal(false);
      // Quitar de selección por lote si estaba
      setSelectedBatchCodes((prev) => {
        const next = new Set(prev);
        next.delete(currentSelectedOrder.code);
        return next;
      });
    } catch (err) {
      setChecklistError(
        err?.message || "No se pudo guardar la 2da aprobación del checklist.",
      );
    } finally {
      setSavingChecklist(false);
    }
  };

  // Apertura y gestión de modal individual de revisión SIN checklist (para órdenes anuladas y vencidas)
  const handleOpenNoChecklistReview = (order) => {
    setReviewingNoChecklistOrder(order);
    setNoChecklistError(null);
  };

  const handleCloseNoChecklistReview = () => {
    setReviewingNoChecklistOrder(null);
    setNoChecklistError(null);
  };

  const handleSaveNoChecklistReview = async (noteText = "") => {
    if (!reviewingNoChecklistOrder || !user) return;
    try {
      setSavingNoChecklistReview(true);
      setNoChecklistError(null);
      const isAnnulled = Number(reviewingNoChecklistOrder?.info?.status) === 3;
      const isExpired = Number(reviewingNoChecklistOrder?.info?.status) === 4;
      const reviewType = isAnnulled
        ? "anulada"
        : isExpired
          ? "vencida"
          : "sin_checklist";
      const fechaNow = formatChileISODate();
      const reviewPayload = {
        nombre: user.nombre || user.name || "Administrador",
        firma: String(user.code || user.codigo || "ADMIN"),
        fecha: fechaNow,
        observaciones: noteText?.trim() || "",
        tipo: reviewType,
      };

      const updatedOrder = await saveOrderReview(
        reviewingNoChecklistOrder.code,
        reviewPayload,
        { existingOrder: reviewingNoChecklistOrder },
      );

      setOrders((prev) =>
        prev.map((o) =>
          Number(o.code) === Number(updatedOrder.code) ? updatedOrder : o,
        ),
      );

      // Quitar de selección por lote si estaba
      setSelectedBatchCodes((prev) => {
        const next = new Set(prev);
        next.delete(reviewingNoChecklistOrder.code);
        return next;
      });

      handleCloseNoChecklistReview();
    } catch (err) {
      setNoChecklistError(
        err?.message || "No se pudo guardar la revisión administrativa.",
      );
    } finally {
      setSavingNoChecklistReview(false);
    }
  };

  // Apertura y ejecución de revisión por lote (2da aprobación o revisión sin checklist según pestaña)
  const selectedBatchOrders = useMemo(() => {
    if (activeTab === "annulled") {
      return filteredAnnulledPending.filter((o) =>
        selectedBatchCodes.has(o.code),
      );
    }
    if (activeTab === "expired") {
      return filteredExpiredPending.filter((o) =>
        selectedBatchCodes.has(o.code),
      );
    }
    if (activeTab === "no_checklist") {
      return filteredNoChecklistPending.filter((o) =>
        selectedBatchCodes.has(o.code),
      );
    }
    return pendingAdminOrders.filter((o) => selectedBatchCodes.has(o.code));
  }, [
    activeTab,
    filteredAnnulledPending,
    filteredExpiredPending,
    filteredNoChecklistPending,
    pendingAdminOrders,
    selectedBatchCodes,
  ]);

  const batchCountNoComments = useMemo(() => {
    return selectedBatchOrders.filter(
      (o) => extractOrderComments(o).length === 0,
    ).length;
  }, [selectedBatchOrders]);

  const batchCountWithComments = useMemo(() => {
    return selectedBatchOrders.length - batchCountNoComments;
  }, [selectedBatchOrders, batchCountNoComments]);

  const handleOpenBatchModal = () => {
    if (selectedBatchCodes.size === 0) return;
    setBatchMessage(null);
    setBatchModalOpen(true);
  };

  const handleExecuteBatchChecklist = async (batchNoteText = "") => {
    if (selectedBatchOrders.length === 0 || !user) return;

    setBatchProcessing(true);
    setBatchMessage(null);
    const total = selectedBatchOrders.length;
    setBatchProgress({ current: 0, total });

    const isNoChecklistTab =
      activeTab === "annulled" ||
      activeTab === "expired" ||
      activeTab === "no_checklist";

    try {
      let successful = [];
      let failed = [];

      if (isNoChecklistTab) {
        const reviewType =
          activeTab === "annulled"
            ? "anulada"
            : activeTab === "expired"
              ? "vencida"
              : "sin_checklist";
        const fechaNow = formatChileISODate();
        const batchItems = selectedBatchOrders.map((order) => ({
          code: order.code,
          existingOrder: order,
          reviewData: {
            nombre: user.nombre || user.name || "Administrador",
            firma: String(user.code || user.codigo || "ADMIN"),
            fecha: fechaNow,
            observaciones:
              batchNoteText?.trim() ||
              (activeTab === "annulled"
                ? "Revisión administrativa de orden anulada."
                : activeTab === "expired"
                  ? "Revisión administrativa de orden vencida."
                  : "Revisión administrativa de orden completada sin checklist."),
            tipo: reviewType,
          },
        }));

        const res = await saveBatchOrderReviews(
          batchItems,
          ({ current }) => {
            setBatchProgress({ current, total });
          },
          6,
        );
        successful = res.successful;
        failed = res.failed;
      } else {
        const batchItems = selectedBatchOrders.map((order) => ({
          code: order.code,
          existingOrder: order,
          checklistData: buildBatchAdminSignedChecklist(order, user, batchNoteText),
        }));

        const res = await saveBatchOrderChecklists(
          batchItems,
          ({ current }) => {
            setBatchProgress({ current, total });
          },
          6,
        );
        successful = res.successful;
        failed = res.failed;
      }

      // Actualización optimista inmediata en la UI
      if (successful.length > 0) {
        const updatedMap = new Map(
          successful.map((item) => [Number(item.code), item]),
        );
        setOrders((prev) =>
          prev.map((o) => {
            const updated = updatedMap.get(Number(o.code));
            return updated
              ? { ...o, info: updated.info, updated_at: updated.updated_at }
              : o;
          }),
        );
      }

      const successCount = successful.length;
      const failedCount = failed.length;

      setSelectedBatchCodes(new Set());
      setBatchModalOpen(false);

      const actionLabel = isNoChecklistTab
        ? "revisión administrativa"
        : "2da aprobación";

      setBatchMessage({
        type: failedCount === 0 ? "success" : "warning",
        text:
          failedCount === 0
            ? `¡Éxito! Se registró la ${actionLabel} para ${successCount} órdenes por lote correctamente.`
            : `Proceso completado: ${successCount} órdenes con ${actionLabel}, ${failedCount} con error.`,
      });
    } catch (err) {
      console.error("Error guardando revisión en lote:", err);
      setBatchMessage({
        type: "warning",
        text: "Ocurrió un error inesperado al procesar el lote.",
      });
    } finally {
      setBatchProcessing(false);
    }
  };

  // Métricas para cálculo de estadísticas de checklist en tarjeta
  const getChecklistSummary = (order) => {
    const checklist = order?.info?.checkListDict;
    const answers = Array.isArray(checklist?.answers) ? checklist.answers : [];
    if (!answers.length) return null;
    return answers.reduce(
      (acc, answer) => {
        const state = String(answer?.estado || "").toUpperCase();
        if (state === "SI") acc.si += 1;
        else if (state === "NO") acc.no += 1;
        else if (state === "NA" || state === "N/A") acc.na += 1;
        return acc;
      },
      { si: 0, no: 0, na: 0 },
    );
  };

  return (
    <div className="space-y-6">
      {/* Alerta de Éxito / Feedback de Lote */}
      {batchMessage && (
        <div
          className={`flex items-center justify-between rounded-xl p-4 text-sm shadow-xs ${batchMessage.type === "success"
            ? "border border-emerald-200 bg-emerald-50 text-emerald-800"
            : "border border-amber-200 bg-amber-50 text-amber-800"
            }`}
        >
          <div className="flex items-center gap-2">
            <span className="font-semibold text-base">
              {batchMessage.type === "success" ? "✓" : "⚠️"}
            </span>
            <span>{batchMessage.text}</span>
          </div>
          <button
            type="button"
            className="text-xs font-medium hover:underline opacity-80 cursor-pointer"
            onClick={() => setBatchMessage(null)}
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Alerta de Error */}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <div className="font-medium">Error al cargar las órdenes</div>
          <p className="mt-0.5">{error}</p>
        </div>
      )}

      {/* Barra de Filtros Avanzada: Máquina, Servicio, Unidad, Especialidad, Semana, Fecha y Búsqueda */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-4 xl:grid-cols-8 flex-1">
            {/* Filtro por Máquina */}
            <div>
              <label
                htmlFor="filter-machine"
                className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
              >
                Máquina
              </label>
              <select
                id="filter-machine"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                value={selectMachine}
                onChange={handleChangeMachine}
              >
                <option value="">Todas las máquinas</option>
                {Object.entries(MACHINES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label} ({key})
                  </option>
                ))}
              </select>
            </div>

            {/* Filtro por Servicio */}
            <div>
              <label
                htmlFor="filter-service"
                className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
              >
                Servicio
              </label>
              <select
                id="filter-service"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                value={selectServices}
                onChange={handleChangeServices}
              >
                <option value="">Todos los servicios</option>
                {Object.entries(SERVICES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {/* Filtro por N° Unidad */}
            <div>
              <label
                htmlFor="filter-unit"
                className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center justify-between"
              >
                <span>N° Unidad</span>
                {availableUnits.length > 0 && (
                  <span className="text-[10px] text-slate-400 font-normal">
                    {availableUnits.length} disp.
                  </span>
                )}
              </label>
              <select
                id="filter-unit"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                value={selectUnit}
                onChange={handleChangeUnit}
              >
                <option value="">Todas las unidades</option>
                {availableUnits.map(({ unit, total }) => (
                  <option key={unit} value={unit}>
                    {unit} ({total})
                  </option>
                ))}
              </select>
            </div>

            {/* Filtro por Especialidad */}
            <div>
              <label
                htmlFor="filter-speciality"
                className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
              >
                Especialidad
              </label>
              <select
                id="filter-speciality"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                value={selectSpeciality}
                onChange={(e) => setSelectSpeciality(e.target.value)}
              >
                <option value="">Todas las especialidades</option>
                <option value="1">Eléctrico</option>
                <option value="2">Mecánico</option>
                <option value="3">Autónomo</option>
              </select>
            </div>

            {/* Filtro por Semana (Número de Semana de F inicial) */}
            <div>
              <label
                htmlFor="filter-week"
                className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
                title="Filtrar por número de semana de la Fecha Inicial (F inicial)"
              >
                Semana (F. Inicial)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="filter-week-input"
                  type="number"
                  min="1"
                  max="53"
                  placeholder="Nº"
                  value={filterWeek}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) {
                      setFilterWeek("");
                    } else {
                      const num = parseInt(val, 10);
                      if (isNaN(num)) setFilterWeek("");
                      else setFilterWeek(String(Math.min(53, Math.max(1, num))));
                    }
                  }}
                  className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 text-center"
                  title="Escribir número de semana (1 a 53)"
                />
                <select
                  id="filter-week"
                  aria-label="Seleccionar semana"
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                  value={filterWeek}
                  onChange={(e) => setFilterWeek(e.target.value)}
                >
                  <option value="">Todas las semanas</option>
                  {availableWeeks.length > 0 && (
                    <optgroup label="Semanas disponibles">
                      {availableWeeks.map((item) => (
                        <option
                          key={`act-${item.year}-${item.week}`}
                          value={item.week}
                        >
                          Semana {item.week}
                          {hasMultipleYearsInWeeks ? ` (${item.year})` : ""} (
                          {item.count} {item.count === 1 ? "orden" : "órdenes"})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Semanas del año (1 a 52)">
                    {Array.from({ length: 52 }, (_, i) => i + 1).map((w) => (
                      <option key={`all-w-${w}`} value={w}>
                        Semana {w}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>
            </div>

            {/* Filtro por Fecha de Ejecución */}
            <div>
              <label
                htmlFor="filter-fecha-fin"
                className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
              >
                F. Ejecución
              </label>
              <input
                id="filter-fecha-fin"
                type="date"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
              />
            </div>

            {/* Búsqueda rápida */}
            <div>
              <label
                htmlFor="filter-search"
                className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
              >
                Buscar
              </label>
              <div className="relative">
                <input
                  id="filter-search"
                  type="text"
                  placeholder="Orden, unidad, mantenedor..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 pl-8 text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
                <svg
                  className="absolute left-2.5 top-2 h-4 w-4 text-slate-400"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                  />
                </svg>
              </div>
            </div>

            {/* Botón Refrescar */}
            <div>
              <span
                className="mb-1 block text-xs font-semibold uppercase tracking-wide text-transparent select-none"
                aria-hidden="true"
              >
                &nbsp;
              </span>
              <button
                type="button"
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-green-500/20 bg-green-500/10 px-3 py-1.5 text-xs font-medium text-green-600 transition hover:bg-green-500 hover:text-white active:scale-95 disabled:opacity-50 cursor-pointer"
                onClick={loadOrders}
                disabled={loading}
                title="Recargar órdenes de trabajo"
              >
                <svg
                  className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                  />
                </svg>
                <span>{loading ? "Actualizando..." : "Refrescar"}</span>
              </button>
            </div>
          </div>

          {/* Chips de filtros activos y reseteo */}
          {hasActiveFilters && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-slate-500">Filtros activos:</span>
                {selectMachine && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-blue-100 px-2 py-0.5 text-blue-800 font-medium">
                    Máquina: {MACHINES[selectMachine] || selectMachine}
                    <button
                      type="button"
                      onClick={() => setSelectMachine("")}
                      className="hover:text-blue-950 font-bold cursor-pointer"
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
                      className="hover:text-indigo-950 font-bold cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                )}
                {selectUnit && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-emerald-800 font-semibold">
                    Unidad: {selectUnit}
                    <button
                      type="button"
                      onClick={() => setSelectUnit("")}
                      className="hover:text-emerald-950 font-bold cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                )}
                {selectSpeciality && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-amber-800 font-medium">
                    Esp: {selectSpeciality === "1" ? "Eléctrico" : "Mecánico"}
                    <button
                      type="button"
                      onClick={() => setSelectSpeciality("")}
                      className="hover:text-amber-950 font-bold cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                )}
                {filterWeek && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-purple-100 px-2 py-0.5 text-purple-800 font-medium">
                    Semana: {filterWeek}
                    <button
                      type="button"
                      onClick={() => setFilterWeek("")}
                      className="hover:text-purple-950 font-bold cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                )}
                {filterDate && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-teal-100 px-2 py-0.5 text-teal-800 font-medium">
                    Fecha: {formatExecutionDate(filterDate)}
                    <button
                      type="button"
                      onClick={() => setFilterDate("")}
                      className="hover:text-teal-950 font-bold cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                )}
                {searchTerm && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-slate-800 font-medium">
                    "{searchTerm}"
                    <button
                      type="button"
                      onClick={() => setSearchTerm("")}
                      className="hover:text-slate-950 font-bold cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={handleClearFilters}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition active:scale-95 cursor-pointer"
              >
                <span>Limpiar filtros</span>
                <span className="text-slate-400">✕</span>
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Pestañas de Navegación por Estado */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-2">
        <nav className="flex flex-wrap gap-2" aria-label="Estados">
          {/* Tab 1: Pendientes de 2da Aprobación (Ya aprobadas por supervisor, esperando al admin) */}
          <button
            type="button"
            onClick={() => {
              setActiveTab("pending");
              setSelectedBatchCodes(new Set());
            }}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition cursor-pointer ${activeTab === "pending"
              ? "bg-indigo-600 text-white shadow-xs"
              : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
          >
            <span>Pendientes 2da Aprobación</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${activeTab === "pending"
                ? "bg-white text-indigo-700"
                : "bg-indigo-100 text-indigo-800"
                }`}
            >
              {filteredNoComments.length + filteredWithComments.length}
            </span>
          </button>

          {/* Tab 2: Aprobadas por Admin (Con 2da aprobación registrada) */}
          <button
            type="button"
            onClick={() => {
              setActiveTab("approved");
              setSelectedBatchCodes(new Set());
            }}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition cursor-pointer ${activeTab === "approved"
              ? "bg-emerald-600 text-white shadow-xs"
              : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
          >
            <span>Aprobadas (2da Aprobación)</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${activeTab === "approved"
                ? "bg-white text-emerald-700"
                : "bg-emerald-100 text-emerald-800"
                }`}
            >
              {filteredApproved.length}
            </span>
          </button>

          {/* Tab 3: En Espera de Supervisor (Aún no revisadas por supervisor) */}
          <button
            type="button"
            onClick={() => {
              setActiveTab("awaiting_supervisor");
              setSelectedBatchCodes(new Set());
            }}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition cursor-pointer ${activeTab === "awaiting_supervisor"
              ? "bg-slate-800 text-white shadow-xs"
              : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
          >
            <span>En Espera de Supervisor</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${activeTab === "awaiting_supervisor"
                ? "bg-white text-slate-800"
                : "bg-slate-200 text-slate-800"
                }`}
            >
              {filteredAwaitingSupervisor.length}
            </span>
          </button>

          {/* Tab 4: Completadas sin CheckList */}
          <button
            type="button"
            onClick={() => {
              setActiveTab("no_checklist");
              setSelectedBatchCodes(new Set());
            }}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition cursor-pointer ${activeTab === "no_checklist"
              ? "bg-amber-600 text-white shadow-xs"
              : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
          >
            <span>Sin CheckList</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${activeTab === "no_checklist"
                ? "bg-white text-amber-700"
                : "bg-amber-100 text-amber-800"
                }`}
              title={`${filteredNoChecklistPending.length} sin revisión Admin, ${filteredNoChecklistReviewed.length} revisadas`}
            >
              {filteredNoChecklistPending.length}/{filteredNoChecklist.length}
            </span>
            {filteredNoChecklistPending.length > 0 && activeTab !== "no_checklist" && (
              <span
                className="h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white animate-pulse"
                title={`${filteredNoChecklistPending.length} órdenes sin checklist pendientes de revisión`}
              />
            )}
          </button>

          {/* Tab 5: Anuladas (Estado 3) */}
          <button
            type="button"
            onClick={() => {
              setActiveTab("annulled");
              setSelectedBatchCodes(new Set());
            }}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition cursor-pointer ${activeTab === "annulled"
              ? "bg-rose-600 text-white shadow-xs"
              : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
          >
            <span>Anuladas</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${activeTab === "annulled"
                ? "bg-white text-rose-700"
                : "bg-rose-100 text-rose-800"
                }`}
              title={`${filteredAnnulledPending.length} pendientes de revisión, ${filteredAnnulledReviewed.length} revisadas`}
            >
              {filteredAnnulledPending.length}/{filteredAnnulled.length}
            </span>
            {filteredAnnulledPending.length > 0 && activeTab !== "annulled" && (
              <span
                className="h-2 w-2 rounded-full bg-rose-500 ring-2 ring-white animate-pulse"
                title={`${filteredAnnulledPending.length} órdenes anuladas sin revisar`}
              />
            )}
          </button>

          {/* Tab 5: Vencidas (Estado 4) */}
          <button
            type="button"
            onClick={() => {
              setActiveTab("expired");
              setSelectedBatchCodes(new Set());
            }}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition cursor-pointer ${activeTab === "expired"
              ? "bg-amber-600 text-white shadow-xs"
              : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
          >
            <span>Vencidas</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${activeTab === "expired"
                ? "bg-white text-amber-700"
                : "bg-amber-100 text-amber-800"
                }`}
              title={`${filteredExpiredPending.length} pendientes de revisión, ${filteredExpiredReviewed.length} revisadas`}
            >
              {filteredExpiredPending.length}/{filteredExpired.length}
            </span>
            {filteredExpiredPending.length > 0 && activeTab !== "expired" && (
              <span
                className="h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white animate-pulse"
                title={`${filteredExpiredPending.length} órdenes vencidas sin revisar`}
              />
            )}
          </button>
        </nav>
      </div>

      {/* ============================================================== */}
      {/* VISTA 1: ÓRDENES PENDIENTES DE 2DA APROBACIÓN POR ADMIN */}
      {/* ============================================================== */}
      {activeTab === "pending" && (
        <div className="space-y-6">
          {/* Tarjetas de Métricas y Controles de Filtro de Comentarios */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {/* Métrica Total */}
            <div
              onClick={() => setCommentFilter("all")}
              className={`cursor-pointer rounded-xl border p-4 transition ${commentFilter === "all"
                ? "border-indigo-500 bg-indigo-50/50 shadow-xs"
                : "border-slate-200 bg-white hover:border-slate-300"
                }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Total para 2da Aprobación</span>
                <span className="text-base font-bold text-slate-900">
                  {filteredNoComments.length + filteredWithComments.length}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Revisadas por supervisor, listas para administración
              </p>
            </div>

            {/* Métrica Sin Comentarios */}
            <div
              onClick={() => setCommentFilter("no_comments")}
              className={`cursor-pointer rounded-xl border p-4 transition ${commentFilter === "no_comments"
                ? "border-emerald-500 bg-emerald-50/50 shadow-xs"
                : "border-slate-200 bg-white hover:border-slate-300"
                }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-emerald-700">
                <span className="flex items-center gap-1 font-semibold">
                  <span>Sin comentarios</span>
                </span>
                <span className="text-base font-bold text-emerald-900">
                  {filteredNoComments.length}
                </span>
              </div>
              <p className="mt-1 text-xs text-emerald-800">
                2da Aprobación recomendada por lote
              </p>
            </div>

            {/* Métrica Con Comentarios */}
            <div
              onClick={() => setCommentFilter("has_comments")}
              className={`cursor-pointer rounded-xl border p-4 transition ${commentFilter === "has_comments"
                ? "border-amber-500 bg-amber-50/50 shadow-xs"
                : "border-slate-200 bg-white hover:border-slate-300"
                }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-amber-700">
                <span className="flex items-center gap-1 font-semibold">
                  <span>Con comentarios</span>
                </span>
                <span className="text-base font-bold text-amber-900">
                  {filteredWithComments.length}
                </span>
              </div>
              <p className="mt-1 text-xs text-amber-800">
                Requieren revisión técnica detallada
              </p>
            </div>

            {/* Métrica Seleccionadas en Lote */}
            <div className="rounded-xl border border-indigo-200 bg-gradient-to-br from-indigo-50 to-white p-4">
              <div className="flex items-center justify-between text-xs font-medium text-indigo-700">
                <span>Seleccionadas para Lote</span>
                <span className="text-base font-bold text-indigo-900">
                  {selectedBatchCodes.size}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleOpenBatchModal}
                  disabled={selectedBatchCodes.size === 0}
                  className="w-full rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 active:scale-95 disabled:bg-slate-300 disabled:cursor-not-allowed cursor-pointer"
                >
                  Dar 2da aprobación ({selectedBatchCodes.size})
                </button>
              </div>
            </div>
          </div>

          {/* Barra de Herramientas de Selección por Lote */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-700">Selección:</span>
              <button
                type="button"
                onClick={handleSelectAllNoComments}
                disabled={filteredNoComments.length === 0}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
              >
                <span>Seleccionar sin comentarios</span>
                <span className="rounded-full bg-emerald-200 px-1.5 py-0.2 text-[10px]">
                  {filteredNoComments.length}
                </span>
              </button>

              <button
                type="button"
                onClick={handleSelectAllPending}
                disabled={
                  filteredNoComments.length + filteredWithComments.length === 0
                }
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                Seleccionar todas (
                {filteredNoComments.length + filteredWithComments.length})
              </button>

              {selectedBatchCodes.size > 0 && (
                <button
                  type="button"
                  onClick={handleClearBatchSelection}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Deseleccionar todas
                </button>
              )}
            </div>

            {/* Botón Destacado de Revisión por Lote */}
            {selectedBatchCodes.size > 0 && (
              <button
                type="button"
                onClick={handleOpenBatchModal}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 font-bold text-white shadow-xs transition hover:bg-emerald-700 active:scale-95 cursor-pointer"
              >
                <svg
                  className="h-4 w-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
                Dar 2da Aprobación por Lote ({selectedBatchCodes.size})
              </button>
            )}
          </div>

          {/* Lista de Órdenes */}
          {filteredNoComments.length + filteredWithComments.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-xs space-y-1">
              <p className="font-semibold text-slate-700">
                {hasActiveFilters
                  ? "No hay órdenes pendientes de 2da aprobación que coincidan con los filtros aplicados."
                  : "No hay órdenes pendientes de 2da aprobación en este momento."}
              </p>
              <p className="text-xs text-slate-500">
                Recuerda que solo se muestran órdenes que ya fueron revisadas y validadas por los supervisores.
                {awaitingSupervisorOrders.length > 0 && (
                  <span className="block mt-1 font-medium text-indigo-600">
                    Hay {awaitingSupervisorOrders.length} orden(es) en la pestaña "En Espera de Supervisor".
                  </span>
                )}
              </p>
            </div>
          ) : (
            <div className="space-y-8">
              {/* SECCIÓN 1: ÓRDENES SIN COMENTARIOS */}
              {(commentFilter === "all" || commentFilter === "no_comments") && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">
                        Órdenes Sin Comentarios (2da Aprobación Rápida)
                      </h3>
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                        {filteredNoComments.length}
                      </span>
                    </div>
                    {filteredNoComments.length > 0 && (
                      <button
                        type="button"
                        onClick={handleSelectAllNoComments}
                        className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                      >
                        Marcar todas para lote
                      </button>
                    )}
                  </div>

                  {filteredNoComments.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                      No hay órdenes sin comentarios que coincidan con los filtros.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-3">
                      {filteredNoComments.map((order) => {
                        const isSelected = selectedBatchCodes.has(order.code);
                        const isExpanded = expandedCards.has(order.code);
                        const chkStats = getChecklistSummary(order);
                        const specId = order?.info?.["Especialidad_id"];
                        const specLabel = getSpecialityLabel(specId);
                        const specBadge = getSpecialityBadgeStyle(specId);
                        const sup = order?.info?.checkListDict?.supervisor;

                        return (
                          <div
                            key={`no-comm-${order.code}`}
                            className={`rounded-xl border transition ${isSelected
                              ? "border-emerald-500 bg-emerald-50/20 shadow-sm"
                              : "border-slate-200 bg-white hover:border-slate-300"
                              }`}
                          >
                            <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                              {/* Checkbox y Datos Principales */}
                              <div className="flex items-start gap-3">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => toggleSelectBatch(order.code)}
                                  className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                                />
                                <div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-slate-900 text-sm">
                                      Orden #{order.code}
                                    </span>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold border ${specBadge}`}
                                    >
                                      {specLabel}
                                    </span>
                                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200">
                                      1ra Validación: {sup?.nombre || "Supervisor"} ✓
                                    </span>
                                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                      Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                    </span>
                                    {order?.info?.["Kit de Tareas"] && (
                                      <span className="rounded-full bg-slate-50 px-2 py-0.5 text-[11px] text-slate-500 border border-slate-200">
                                        Kit: {order.info["Kit de Tareas"]}
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1 text-xs text-slate-600 line-clamp-2">
                                    {order?.info?.Descripcion ||
                                      "Sin descripción"}
                                  </p>
                                  <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                                    <span>
                                      Mantenedor:{" "}
                                      <strong className="text-slate-700">
                                        {order?.info?.asignado_a_code || "N/A"} - {order?.info?.asignado_a_name || "N/A"}
                                      </strong>
                                    </span>
                                    <span>
                                      Revisado por Supervisor:{" "}
                                      <strong className="text-emerald-700">
                                        {sup?.nombre || "N/A"} ({sup?.fecha || "N/A"})
                                      </strong>
                                    </span>
                                    {order?.info?.["F inicial"] && (
                                      <span>
                                        F. inicial:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info["F inicial"],
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    {order?.info?.fecha_fin && (
                                      <span>
                                        F. Ejecución:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info.fecha_fin,
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    <span>
                                      Frecuencia:{" "}
                                      <strong className="text-slate-700">
                                        {getFrequencyLabel(order)}
                                      </strong>
                                    </span>
                                    {(() => {
                                      const week = extractOrderWeek(order);
                                      return week ? (
                                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200/70">
                                          Sem. {week}
                                        </span>
                                      ) : null;
                                    })()}
                                    {chkStats && (
                                      <span>
                                        Checklist:{" "}
                                        <span className="font-medium text-emerald-600">
                                          ✓ {chkStats.si} Sí
                                        </span>{" "}
                                        {chkStats.no > 0 && (
                                          <span className="font-medium text-rose-600">
                                            • {chkStats.no} No
                                          </span>
                                        )}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Acciones */}
                              <div className="flex items-center gap-2 self-end sm:self-center">
                                <button
                                  type="button"
                                  onClick={() => toggleExpand(order.code)}
                                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                >
                                  {isExpanded ? "Ocultar" : "Detalles"}
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleOpenIndividualChecklist(order)
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 active:scale-95 cursor-pointer"
                                >
                                  Revisar y Dar 2da Aprobación
                                </button>
                              </div>
                            </div>

                            {/* Acordeón de Detalles Desplegable */}
                            {isExpanded && (
                              <div className="border-t border-slate-100 bg-slate-50/60 p-4 space-y-3">
                                <div className="rounded-lg border border-emerald-100 bg-emerald-50/60 p-2.5 text-xs text-emerald-950 flex items-center justify-between">
                                  <span>
                                    <strong>1ra Aprobación de Supervisor:</strong> {sup?.nombre || "Supervisor"} (Código: {sup?.firma || "N/A"})
                                  </span>
                                  <span className="text-emerald-800 text-[11px]">
                                    Fecha: {sup?.fecha || "N/A"}
                                  </span>
                                </div>
                                <h5 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                                  Tareas de la Orden
                                </h5>
                                <div className="space-y-1.5">
                                  {Array.isArray(order?.tasks?.data) ? (
                                    order.tasks.data.map((task, idx) => (
                                      <div
                                        key={idx}
                                        className="flex items-center justify-between rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs"
                                      >
                                        <span className="text-slate-800">
                                          Tarea {idx + 1}:{" "}
                                          {task?.Descripcion || "Sin título"}
                                        </span>
                                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                          {getTaskStatusLabel(task?.status)}
                                        </span>
                                      </div>
                                    ))
                                  ) : (
                                    <p className="text-xs text-slate-500">
                                      No hay tareas listadas.
                                    </p>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* SECCIÓN 2: ÓRDENES CON COMENTARIOS */}
              {(commentFilter === "all" || commentFilter === "has_comments") && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">
                        Órdenes Con Comentarios / Observaciones (Revisión Detallada)
                      </h3>
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                        {filteredWithComments.length}
                      </span>
                    </div>
                  </div>

                  {filteredWithComments.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                      No hay órdenes con comentarios que coincidan con los filtros.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-3">
                      {filteredWithComments.map((order) => {
                        const isSelected = selectedBatchCodes.has(order.code);
                        const isExpanded = expandedCards.has(order.code);
                        const chkStats = getChecklistSummary(order);
                        const specId = order?.info?.["Especialidad_id"];
                        const specLabel = getSpecialityLabel(specId);
                        const specBadge = getSpecialityBadgeStyle(specId);
                        const sup = order?.info?.checkListDict?.supervisor;

                        return (
                          <div
                            key={`has-comm-${order.code}`}
                            className={`rounded-xl border transition ${isSelected
                              ? "border-amber-500 bg-amber-50/20 shadow-sm"
                              : "border-amber-200 bg-amber-50/10 hover:border-amber-300"
                              }`}
                          >
                            <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                              {/* Checkbox y Datos Principales */}
                              <div className="flex items-start gap-3">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => toggleSelectBatch(order.code)}
                                  className="mt-1 h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 cursor-pointer"
                                />
                                <div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-slate-900 text-sm">
                                      Orden #{order.code}
                                    </span>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold border ${specBadge}`}
                                    >
                                      {specLabel}
                                    </span>
                                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200">
                                      Sup: {sup?.nombre || "Supervisor"} ✓
                                    </span>
                                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 border border-amber-300">
                                      {order.commentsList.length}{" "}
                                      {order.commentsList.length === 1
                                        ? "comentario"
                                        : "comentarios"}
                                    </span>
                                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                      Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                    </span>
                                    {order?.info?.["Kit de Tareas"] && (
                                      <span className="rounded-full bg-slate-50 px-2 py-0.5 text-[11px] text-slate-500 border border-slate-200">
                                        Kit: {order.info["Kit de Tareas"]}
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1 text-xs text-slate-600">
                                    {order?.info?.Descripcion ||
                                      "Sin descripción"}
                                  </p>

                                  <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                                    <span>
                                      Mantenedor:{" "}
                                      <strong className="text-slate-700">
                                        {order?.info?.asignado_a_code || "N/A"} - {order?.info?.asignado_a_name || "N/A"}
                                      </strong>
                                    </span>
                                    <span>
                                      Revisado por Supervisor:{" "}
                                      <strong className="text-emerald-700">
                                        {sup?.nombre || "N/A"} ({sup?.fecha || "N/A"})
                                      </strong>
                                    </span>
                                    {order?.info?.["F inicial"] && (
                                      <span>
                                        F. inicial:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info["F inicial"],
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    {order?.info?.fecha_fin && (
                                      <span>
                                        F. Ejecución:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info.fecha_fin,
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    <span>
                                      Frecuencia:{" "}
                                      <strong className="text-slate-700">
                                        {getFrequencyLabel(order)}
                                      </strong>
                                    </span>
                                    {(() => {
                                      const week = extractOrderWeek(order);
                                      return week ? (
                                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200/70">
                                          Sem. {week}
                                        </span>
                                      ) : null;
                                    })()}
                                    {chkStats && (
                                      <span>
                                        Checklist:{" "}
                                        <span className="font-medium text-emerald-600">
                                          ✓ {chkStats.si} Sí
                                        </span>{" "}
                                        {chkStats.no > 0 && (
                                          <span className="font-medium text-rose-600 font-bold">
                                            • {chkStats.no} No
                                          </span>
                                        )}
                                      </span>
                                    )}
                                  </div>

                                  {/* Resumen Destacado de Comentarios */}
                                  <div className="mt-3 space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                                    <div className="text-[11px] font-bold text-amber-900">
                                      Observaciones registradas en terreno:
                                    </div>
                                    <div className="space-y-1">
                                      {order.commentsList.map((comm, cIdx) => (
                                        <div
                                          key={cIdx}
                                          className="text-xs text-amber-950 flex items-start gap-1.5"
                                        >
                                          <span className="font-semibold text-amber-800 whitespace-nowrap">
                                            [{comm.badge}]:
                                          </span>
                                          <span className="italic">
                                            "{comm.text}"
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                              </div>

                              {/* Acciones */}
                              <div className="flex items-center gap-2 self-end sm:self-start">
                                <button
                                  type="button"
                                  onClick={() => toggleExpand(order.code)}
                                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                >
                                  {isExpanded ? "Ocultar" : "Detalles"}
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleOpenIndividualChecklist(order)
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 active:scale-95 cursor-pointer"
                                >
                                  Revisar y Dar 2da Aprobación
                                </button>
                              </div>
                            </div>

                            {/* Acordeón de Detalles Desplegable */}
                            {isExpanded && (
                              <div className="border-t border-amber-100 bg-white p-4 space-y-3">
                                <div className="rounded-lg border border-emerald-100 bg-emerald-50/60 p-2.5 text-xs text-emerald-950 flex items-center justify-between">
                                  <span>
                                    <strong>1ra Aprobación de Supervisor:</strong> {sup?.nombre || "Supervisor"} (Código: {sup?.firma || "N/A"})
                                  </span>
                                  <span className="text-emerald-800 text-[11px]">
                                    Fecha: {sup?.fecha || "N/A"}
                                  </span>
                                </div>
                                <h5 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                                  Detalles de Tareas y Checklist
                                </h5>
                                <div className="space-y-1.5">
                                  {Array.isArray(order?.tasks?.data) ? (
                                    order.tasks.data.map((task, idx) => (
                                      <div
                                        key={idx}
                                        className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                                      >
                                        <div className="flex items-center justify-between">
                                          <span className="font-medium text-slate-800">
                                            Tarea {idx + 1}:{" "}
                                            {task?.Descripcion || "Sin título"}
                                          </span>
                                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                            {getTaskStatusLabel(task?.status)}
                                          </span>
                                        </div>
                                        {task?.obs_assigned_to && (
                                          <p className="mt-1 text-slate-600 italic">
                                            Obs: {task.obs_assigned_to}
                                          </p>
                                        )}
                                      </div>
                                    ))
                                  ) : (
                                    <p className="text-xs text-slate-500">
                                      No hay tareas listadas.
                                    </p>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* VISTA 2: ÓRDENES APROBADAS POR ADMIN (2DA APROBACIÓN REGISTRADA) */}
      {/* ============================================================== */}
      {activeTab === "approved" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Órdenes con 2da Aprobación Completada
              </h3>
              <p className="text-xs text-slate-500">
                Órdenes que cuentan con la 1ra aprobación de supervisor y la 2da aprobación de administración.
              </p>
            </div>
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
              {filteredApproved.length}
            </span>
          </div>

          {filteredApproved.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              {hasActiveFilters
                ? "No hay órdenes aprobadas que coincidan con los filtros."
                : "No hay órdenes con 2da aprobación registrada aún."}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredApproved.map((order) => {
                const chk = order?.info?.checkListDict;
                const sup = chk?.supervisor;
                const adm = chk?.admin || chk?.administrador;
                const specId = order?.info?.["Especialidad_id"];
                const specLabel = getSpecialityLabel(specId);
                const specBadge = getSpecialityBadgeStyle(specId);

                return (
                  <div
                    key={`appr-${order.code}`}
                    className="flex flex-col gap-3 rounded-xl border border-emerald-100 bg-white p-4 text-xs shadow-xs lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">
                          Orden #{order.code}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${specBadge}`}
                        >
                          {specLabel}
                        </span>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                          ✓ 2da Aprobación Admin
                        </span>
                        <span className="text-slate-500">
                          Unidad: {order?.info?.["N Unidad"] || "N/A"}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-600">
                        {order?.info?.Descripcion || "Sin descripción"}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                        <span>
                          Mantenedor: {order?.info?.asignado_a_code || "N/A"} - {order?.info?.asignado_a_name || "N/A"}
                        </span>
                        {order?.info?.["F inicial"] && (
                          <span>
                            F. inicial:{" "}
                            <strong className="text-slate-700">
                              {formatExecutionDate(order.info["F inicial"])}
                            </strong>
                          </span>
                        )}
                        {order?.info?.fecha_fin && (
                          <span>
                            F. Ejecución:{" "}
                            {formatExecutionDate(order.info.fecha_fin)}
                          </span>
                        )}
                        <span>
                          Frecuencia:{" "}
                          <strong className="text-slate-700">
                            {getFrequencyLabel(order)}
                          </strong>
                        </span>
                        {(() => {
                          const week = extractOrderWeek(order);
                          return week ? (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200/70">
                              Sem. {week}
                            </span>
                          ) : null;
                        })()}
                      </div>
                    </div>

                    {/* Recuadros de firmas de Supervisor y Administrador */}
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      <div className="rounded-lg bg-emerald-50 p-2 text-right text-emerald-950 border border-emerald-200/60 min-w-[170px]">
                        <div className="font-semibold text-emerald-900">
                          1ra Firma: {sup?.nombre || "Supervisor"}
                        </div>
                        <div className="text-emerald-700 text-[10px]">
                          Firma: {sup?.firma || "N/A"} • Fecha: {sup?.fecha || "N/A"}
                        </div>
                      </div>

                      <div className="rounded-lg bg-indigo-50 p-2 text-right text-indigo-950 border border-indigo-200/60 min-w-[170px]">
                        <div className="font-semibold text-indigo-900">
                          2da Firma: {adm?.nombre || "Administrador"}
                        </div>
                        <div className="text-indigo-700 text-[10px]">
                          Firma: {adm?.firma || "ADMIN"} • Fecha: {adm?.fecha || "N/A"}
                        </div>
                        {adm?.observaciones && (
                          <div className="mt-1 text-[10px] text-indigo-800 italic text-left border-t border-indigo-100 pt-0.5">
                            "{adm.observaciones}"
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* VISTA 3: ÓRDENES EN ESPERA DE SUPERVISOR */}
      {/* ============================================================== */}
      {activeTab === "awaiting_supervisor" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Órdenes en Espera de Revisión de Supervisor (1ra Aprobación)
              </h3>
              <p className="text-xs text-slate-500">
                Órdenes finalizadas por mantenedores que aún no han sido revisadas ni firmadas por sus respectivos supervisores.
              </p>
            </div>
            <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-bold text-slate-800">
              {filteredAwaitingSupervisor.length}
            </span>
          </div>

          {filteredAwaitingSupervisor.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              {hasActiveFilters
                ? "No hay órdenes en espera de supervisor que coincidan con los filtros."
                : "No hay órdenes pendientes de revisión de supervisor en este momento."}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredAwaitingSupervisor.map((order) => {
                const specId = order?.info?.["Especialidad_id"];
                const specLabel = getSpecialityLabel(specId);
                const specBadge = getSpecialityBadgeStyle(specId);

                return (
                  <div
                    key={`awaiting-${order.code}`}
                    className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">
                          Orden #{order.code}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${specBadge}`}
                        >
                          {specLabel}
                        </span>
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                          Esperando 1ra Aprobación Supervisor
                        </span>
                        <span className="text-slate-500">
                          Unidad: {order?.info?.["N Unidad"] || "N/A"}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-600">
                        {order?.info?.Descripcion || "Sin descripción"}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                        <span>
                          Mantenedor: {order?.info?.asignado_a_code || "N/A"} - {order?.info?.asignado_a_name || "N/A"}
                        </span>
                        {order?.info?.["F inicial"] && (
                          <span>
                            F. inicial:{" "}
                            <strong className="text-slate-700">
                              {formatExecutionDate(order.info["F inicial"])}
                            </strong>
                          </span>
                        )}
                        {order?.info?.fecha_fin && (
                          <span>
                            F. Ejecución:{" "}
                            {formatExecutionDate(order.info.fecha_fin)}
                          </span>
                        )}
                        <span>
                          Frecuencia:{" "}
                          <strong className="text-slate-700">
                            {getFrequencyLabel(order)}
                          </strong>
                        </span>
                        {(() => {
                          const week = extractOrderWeek(order);
                          return week ? (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200/70">
                              Sem. {week}
                            </span>
                          ) : null;
                        })()}
                      </div>
                    </div>
                    <div className="rounded-lg bg-amber-50 p-2 text-right text-[11px] text-amber-900 border border-amber-200">
                      <div>El supervisor del área debe validar esta orden primero.</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* VISTA: ÓRDENES COMPLETADAS SIN CHECKLIST */}
      {/* ============================================================== */}
      {activeTab === "no_checklist" && (
        <div className="space-y-5">
          {/* Encabezado y Métricas */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-500 font-mono font-black text-white text-xs shadow-2xs">
                  {"{}"}
                </span>
                <h3 className="text-base font-bold text-slate-900">
                  Órdenes Completadas sin CheckList
                </h3>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Órdenes marcadas como completadas que no registran respuestas de CheckList con fecha de ejecución diferente al día de hoy. Puede completar el checklist correspondiente o registrar una revisión administrativa.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800 border border-amber-200">
                Total: {filteredNoChecklist.length}
              </span>
              <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-800 border border-rose-200">
                Sin revisar: {filteredNoChecklistPending.length}
              </span>
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800 border border-emerald-200">
                Revisadas: {filteredNoChecklistReviewed.length}
              </span>
            </div>
          </div>

          {filteredNoChecklist.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              {hasActiveFilters
                ? "No hay órdenes completadas sin checklist que coincidan con los filtros."
                : "No hay órdenes completadas sin checklist en el sistema."}
            </div>
          ) : (
            <div className="space-y-6">
              {/* Barra de Filtro de Sub-Secciones y Selección por Lote */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <div className="flex items-center gap-1.5 rounded-lg bg-white p-1 border border-slate-200 text-xs">
                  <button
                    type="button"
                    onClick={() => setNoChecklistReviewFilter("all")}
                    className={`rounded-md px-3 py-1 font-semibold transition cursor-pointer ${noChecklistReviewFilter === "all"
                      ? "bg-slate-900 text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                      }`}
                  >
                    Todas ({filteredNoChecklist.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoChecklistReviewFilter("pending")}
                    className={`rounded-md px-3 py-1 font-semibold transition cursor-pointer ${noChecklistReviewFilter === "pending"
                      ? "bg-amber-600 text-white shadow-2xs"
                      : "text-slate-600 hover:text-amber-700"
                      }`}
                  >
                    Sin revisar ({filteredNoChecklistPending.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoChecklistReviewFilter("reviewed")}
                    className={`rounded-md px-3 py-1 font-semibold transition cursor-pointer ${noChecklistReviewFilter === "reviewed"
                      ? "bg-emerald-600 text-white shadow-2xs"
                      : "text-slate-600 hover:text-emerald-700"
                      }`}
                  >
                    Revisadas por Admin ({filteredNoChecklistReviewed.length})
                  </button>
                </div>

                {selectedBatchCodes.size > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenBatchModal}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 cursor-pointer"
                    >
                      Revisar seleccionadas ({selectedBatchCodes.size})
                    </button>
                    <button
                      type="button"
                      onClick={handleClearBatchSelection}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      Limpiar
                    </button>
                  </div>
                )}
              </div>

              {/* SECCIÓN A: ÓRDENES SIN CHECKLIST PENDIENTES DE REVISIÓN */}
              {(noChecklistReviewFilter === "all" ||
                noChecklistReviewFilter === "pending") && (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between border-b border-amber-200 pb-2">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-bold text-slate-900">
                          Órdenes Sin Revisión de Administración
                        </h4>
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                          {filteredNoChecklistPending.length}
                        </span>
                      </div>
                      {filteredNoChecklistPending.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedBatchCodes((prev) => {
                              const next = new Set(prev);
                              filteredNoChecklistPending.forEach((o) =>
                                next.add(o.code),
                              );
                              return next;
                            });
                          }}
                          className="text-xs font-medium text-amber-800 hover:underline cursor-pointer"
                        >
                          Marcar todas para lote
                        </button>
                      )}
                    </div>

                    {filteredNoChecklistPending.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        No hay órdenes sin checklist pendientes de revisión.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {filteredNoChecklistPending.map((order) => {
                          const specId = order?.info?.["Especialidad_id"];
                          const specLabel = getSpecialityLabel(specId);
                          const specBadge = getSpecialityBadgeStyle(specId);
                          const isSelected = selectedBatchCodes.has(order.code);
                          const isExpanded = expandedCards.has(order.code);
                          const tasks = Array.isArray(order?.tasks?.data)
                            ? order.tasks.data
                            : Array.isArray(order?.tasks)
                              ? order.tasks
                              : [];

                          return (
                            <div
                              key={`nochecklist-pending-${order.code}`}
                              className={`rounded-xl border transition p-4 text-xs shadow-xs ${isSelected
                                ? "border-amber-500 bg-amber-50/20"
                                : "border-amber-200 bg-white hover:border-amber-300"
                                }`}
                            >
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                <div className="flex items-start gap-3">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => toggleSelectBatch(order.code)}
                                    className="mt-1 h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 cursor-pointer"
                                  />
                                  <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-bold text-slate-900 text-sm">
                                        Orden #{order.code}
                                      </span>
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${specBadge}`}
                                      >
                                        {specLabel}
                                      </span>
                                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 border border-amber-200">
                                        Completada sin CheckList
                                      </span>
                                      <span className="rounded bg-amber-200/70 px-1.5 py-0.2 text-[10px] font-mono font-bold text-amber-900 border border-amber-300">
                                        {"{}"}
                                      </span>
                                      <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-800 border border-rose-200">
                                        Sin revisión Admin
                                      </span>
                                      <span className="text-slate-500">
                                        Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                      </span>
                                    </div>
                                    <p className="mt-1 text-slate-700">
                                      {order?.info?.Descripcion ||
                                        "Sin descripción"}
                                    </p>
                                    <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                                      <span>
                                        Mantenedor:{" "}
                                        <strong className="text-slate-700">
                                          {order?.info?.asignado_a_name || "N/A"}
                                        </strong>
                                      </span>
                                      {order?.info?.["F inicial"] && (
                                        <span>
                                          F. inicial:{" "}
                                          <strong className="text-slate-700">
                                            {formatExecutionDate(
                                              order.info["F inicial"],
                                            )}
                                          </strong>
                                        </span>
                                      )}
                                      {order?.info?.fecha_fin && (
                                        <span>
                                          F. Ejecución:{" "}
                                          <strong className="text-slate-700">
                                            {formatExecutionDate(
                                              order.info.fecha_fin,
                                            )}
                                          </strong>
                                        </span>
                                      )}
                                      <span>
                                        Frecuencia:{" "}
                                        <strong className="text-slate-700">
                                          {getFrequencyLabel(order)}
                                        </strong>
                                      </span>
                                      {(() => {
                                        const week = extractOrderWeek(order);
                                        return week ? (
                                          <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200/70">
                                            Sem. {week}
                                          </span>
                                        ) : null;
                                      })()}
                                    </div>
                                    <div className="mt-2 flex items-center gap-2 rounded-md bg-amber-50 p-2 text-xs text-amber-900 border border-amber-200/70">
                                      <svg
                                        className="h-4 w-4 shrink-0 text-amber-600"
                                        fill="none"
                                        viewBox="0 0 24 24"
                                        stroke="currentColor"
                                      >
                                        <path
                                          strokeLinecap="round"
                                          strokeLinejoin="round"
                                          strokeWidth={2}
                                          d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                                        />
                                      </svg>
                                      <span>
                                        Esta orden figura en Estado 2 pero no registra respuestas de checklist. Puede completar el checklist o certificar una revisión de administración.
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 self-end sm:self-center">
                                  <button
                                    type="button"
                                    onClick={() => toggleExpand(order.code)}
                                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                  >
                                    {isExpanded ? "Ocultar" : "Detalles"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenIndividualChecklist(order)
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 active:scale-95 cursor-pointer whitespace-nowrap"
                                  >
                                    Completar / Editar CheckList
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenNoChecklistReview(order)
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 active:scale-95 cursor-pointer whitespace-nowrap"
                                  >
                                    Revisión Admin
                                  </button>
                                </div>
                              </div>

                              {/* Desplegable de tareas si se expande */}
                              {isExpanded && (
                                <div className="mt-3 border-t border-slate-100 bg-slate-50/60 p-3 rounded-lg space-y-2">
                                  <h5 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                    Tareas de la Orden ({tasks.length})
                                  </h5>
                                  <div className="space-y-1.5">
                                    {tasks.length > 0 ? (
                                      tasks.map((task, idx) => (
                                        <div
                                          key={idx}
                                          className="flex items-center justify-between rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs"
                                        >
                                          <span className="text-slate-800">
                                            Tarea {idx + 1}:{" "}
                                            {task?.Descripcion || "Sin título"}
                                          </span>
                                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                            {getTaskStatusLabel(task?.status)}
                                          </span>
                                        </div>
                                      ))
                                    ) : (
                                      <p className="text-xs text-slate-500">
                                        No hay tareas listadas en esta orden.
                                      </p>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}

              {/* SECCIÓN B: ÓRDENES SIN CHECKLIST REVISADAS POR ADMIN */}
              {(noChecklistReviewFilter === "all" ||
                noChecklistReviewFilter === "reviewed") && (
                  <section className="space-y-3 pt-2">
                    <div className="flex items-center justify-between border-b border-emerald-200 pb-2">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-bold text-slate-900">
                          Órdenes Sin CheckList Revisadas por Administración
                        </h4>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                          {filteredNoChecklistReviewed.length}
                        </span>
                      </div>
                    </div>

                    {filteredNoChecklistReviewed.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        No hay órdenes sin checklist revisadas aún.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {filteredNoChecklistReviewed.map((order) => {
                          const specId = order?.info?.["Especialidad_id"];
                          const specLabel = getSpecialityLabel(specId);
                          const specBadge = getSpecialityBadgeStyle(specId);
                          const isExpanded = expandedCards.has(order.code);
                          const adm =
                            order?.info?.revision_admin ||
                            order?.info?.checkListDict?.admin ||
                            order?.info?.checkListDict?.administrador;
                          const tasks = Array.isArray(order?.tasks?.data)
                            ? order.tasks.data
                            : Array.isArray(order?.tasks)
                              ? order.tasks
                              : [];

                          return (
                            <div
                              key={`nochecklist-reviewed-${order.code}`}
                              className="rounded-xl border border-emerald-200 bg-white p-4 text-xs shadow-xs"
                            >
                              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                                <div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-slate-900 text-sm">
                                      Orden #{order.code}
                                    </span>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${specBadge}`}
                                    >
                                      {specLabel}
                                    </span>
                                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 border border-amber-200">
                                      Completada sin CheckList
                                    </span>
                                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                                      ✓ Revisada por Admin
                                    </span>
                                    <span className="text-slate-500">
                                      Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                    </span>
                                  </div>
                                  <p className="mt-1 text-slate-700">
                                    {order?.info?.Descripcion ||
                                      "Sin descripción"}
                                  </p>
                                  <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                                    <span>
                                      Mantenedor:{" "}
                                      <strong className="text-slate-700">
                                        {order?.info?.asignado_a_name || "N/A"}
                                      </strong>
                                    </span>
                                    {order?.info?.["F inicial"] && (
                                      <span>
                                        F. inicial:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info["F inicial"],
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    {order?.info?.fecha_fin && (
                                      <span>
                                        F. Ejecución:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info.fecha_fin,
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    <span>
                                      Frecuencia:{" "}
                                      <strong className="text-slate-700">
                                        {getFrequencyLabel(order)}
                                      </strong>
                                    </span>
                                    {(() => {
                                      const week = extractOrderWeek(order);
                                      return week ? (
                                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200/70">
                                          Sem. {week}
                                        </span>
                                      ) : null;
                                    })()}
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-3 self-end lg:self-center">
                                  <div className="rounded-lg bg-indigo-50 p-2 text-right text-indigo-950 border border-indigo-200/60 min-w-[170px]">
                                    <div className="font-semibold text-indigo-900">
                                      Revisada por: {adm?.nombre || "Administrador"}
                                    </div>
                                    <div className="text-indigo-700 text-[10px]">
                                      Firma: {adm?.firma || "ADMIN"} • Fecha:{" "}
                                      {adm?.fecha || "N/A"}
                                    </div>
                                    {adm?.observaciones && (
                                      <div className="mt-1 text-slate-600 text-[10px] italic">
                                        "{adm.observaciones}"
                                      </div>
                                    )}
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => toggleExpand(order.code)}
                                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                  >
                                    {isExpanded ? "Ocultar" : "Detalles"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenIndividualChecklist(order)
                                    }
                                    className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                                  >
                                    Ver / Editar CheckList
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenNoChecklistReview(order)
                                    }
                                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                                  >
                                    Ver / Editar Revisión
                                  </button>
                                </div>
                              </div>

                              {/* Desplegable de tareas si se expande */}
                              {isExpanded && (
                                <div className="mt-3 border-t border-slate-100 bg-slate-50/60 p-3 rounded-lg space-y-2">
                                  <h5 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                    Tareas de la Orden ({tasks.length})
                                  </h5>
                                  <div className="space-y-1.5">
                                    {tasks.length > 0 ? (
                                      tasks.map((task, idx) => (
                                        <div
                                          key={idx}
                                          className="flex items-center justify-between rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs"
                                        >
                                          <span className="text-slate-800">
                                            Tarea {idx + 1}:{" "}
                                            {task?.Descripcion || "Sin título"}
                                          </span>
                                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                            {getTaskStatusLabel(task?.status)}
                                          </span>
                                        </div>
                                      ))
                                    ) : (
                                      <p className="text-xs text-slate-500">
                                        No hay tareas listadas en esta orden.
                                      </p>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* VISTA 4: ÓRDENES ANULADAS (ESTADO 3) */}
      {/* ============================================================== */}
      {activeTab === "annulled" && (
        <div className="space-y-5">
          {/* Encabezado y Métricas */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Órdenes Anuladas
              </h3>
              <p className="text-xs text-slate-500">
                Órdenes canceladas con su respectiva justificación y revisión de administración.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-800">
                Total: {filteredAnnulled.length}
              </span>
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                Sin revisar: {filteredAnnulledPending.length}
              </span>
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                Revisadas: {filteredAnnulledReviewed.length}
              </span>
            </div>
          </div>

          {filteredAnnulled.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              {hasActiveFilters
                ? "No hay órdenes截 anuladas que coincidan con los filtros."
                : "No hay órdenes anuladas en el sistema."}
            </div>
          ) : (
            <div className="space-y-6">
              {/* Barra de Filtro de Sub-Secciones y Selección por Lote */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <div className="flex items-center gap-1.5 rounded-lg bg-white p-1 border border-slate-200 text-xs">
                  <button
                    type="button"
                    onClick={() => setAnnulledReviewFilter("all")}
                    className={`rounded-md px-3 py-1 font-semibold transition cursor-pointer ${annulledReviewFilter === "all"
                      ? "bg-slate-900 text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                      }`}
                  >
                    Todas ({filteredAnnulled.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnnulledReviewFilter("pending")}
                    className={`rounded-md px-3 py-1 font-semibold transition cursor-pointer ${annulledReviewFilter === "pending"
                      ? "bg-rose-600 text-white shadow-2xs"
                      : "text-slate-600 hover:text-rose-700"
                      }`}
                  >
                    Sin revisar ({filteredAnnulledPending.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnnulledReviewFilter("reviewed")}
                    className={`rounded-md px-3 py-1 font-semibold transition cursor-pointer ${annulledReviewFilter === "reviewed"
                      ? "bg-emerald-600 text-white shadow-2xs"
                      : "text-slate-600 hover:text-emerald-700"
                      }`}
                  >
                    Revisadas por Admin ({filteredAnnulledReviewed.length})
                  </button>
                </div>

                {selectedBatchCodes.size > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenBatchModal}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 cursor-pointer"
                    >
                      Revisar seleccionadas ({selectedBatchCodes.size})
                    </button>
                    <button
                      type="button"
                      onClick={handleClearBatchSelection}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      Limpiar
                    </button>
                  </div>
                )}
              </div>

              {/* SECCIÓN A: ÓRDENES ANULADAS SIN REVISAR */}
              {(annulledReviewFilter === "all" ||
                annulledReviewFilter === "pending") && (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between border-b border-rose-200 pb-2">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-bold text-slate-900">
                          Órdenes Anuladas Sin Revisar
                        </h4>
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-800">
                          {filteredAnnulledPending.length}
                        </span>
                      </div>
                      {filteredAnnulledPending.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedBatchCodes((prev) => {
                              const next = new Set(prev);
                              filteredAnnulledPending.forEach((o) =>
                                next.add(o.code),
                              );
                              return next;
                            });
                          }}
                          className="text-xs font-medium text-rose-700 hover:underline cursor-pointer"
                        >
                          Marcar todas para lote
                        </button>
                      )}
                    </div>

                    {filteredAnnulledPending.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        No hay órdenes anuladas pendientes de revisión.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {filteredAnnulledPending.map((order) => {
                          const obsAnulada = order?.info?.obs_anulada;
                          const motivo = Array.isArray(obsAnulada)
                            ? obsAnulada.join(" - ")
                            : String(obsAnulada || "Sin motivo registrado");
                          const specId = order?.info?.["Especialidad_id"];
                          const specLabel = getSpecialityLabel(specId);
                          const specBadge = getSpecialityBadgeStyle(specId);
                          const isSelected = selectedBatchCodes.has(order.code);

                          return (
                            <div
                              key={`annulled-pending-${order.code}`}
                              className={`rounded-xl border transition p-4 text-xs shadow-xs ${isSelected
                                ? "border-rose-500 bg-rose-50/20"
                                : "border-rose-200 bg-white hover:border-rose-300"
                                }`}
                            >
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                <div className="flex items-start gap-3">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => toggleSelectBatch(order.code)}
                                    className="mt-1 h-4 w-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                                  />
                                  <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-bold text-slate-900 text-sm">
                                        Orden #{order.code}
                                      </span>
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${specBadge}`}
                                      >
                                        {specLabel}
                                      </span>
                                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-800">
                                        Anulada
                                      </span>
                                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 border border-amber-200">
                                        Sin revisión Admin
                                      </span>
                                      <span className="text-slate-500">
                                        Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                      </span>
                                    </div>
                                    <p className="mt-1 text-slate-700">
                                      {order?.info?.Descripcion ||
                                        "Sin descripción"}
                                    </p>
                                    <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                                      <span>
                                        Mantenedor:{" "}
                                        <strong className="text-slate-700">
                                          {order?.info?.asignado_a_name || "N/A"}
                                        </strong>
                                      </span>
                                      {order?.info?.["F inicial"] && (
                                        <span>
                                          F. inicial:{" "}
                                          <strong className="text-slate-700">
                                            {formatExecutionDate(
                                              order.info["F inicial"],
                                            )}
                                          </strong>
                                        </span>
                                      )}
                                      {order?.info?.fecha_fin && (
                                        <span>
                                          F. Ejecución:{" "}
                                          <strong className="text-slate-700">
                                            {formatExecutionDate(
                                              order.info.fecha_fin,
                                            )}
                                          </strong>
                                        </span>
                                      )}
                                      <span>
                                        Frecuencia:{" "}
                                        <strong className="text-slate-700">
                                          {getFrequencyLabel(order)}
                                        </strong>
                                      </span>
                                      {(() => {
                                        const week = extractOrderWeek(order);
                                        return week ? (
                                          <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200/70">
                                            Sem. {week}
                                          </span>
                                        ) : null;
                                      })()}
                                    </div>
                                    <div className="mt-2 rounded-md bg-rose-50 p-2 text-rose-900 text-xs">
                                      <strong>Motivo de anulación:</strong> {motivo}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 self-end sm:self-center">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenNoChecklistReview(order)
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 active:scale-95 cursor-pointer whitespace-nowrap"
                                  >
                                    Revisar Orden Anulada
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}

              {/* SECCIÓN B: ÓRDENES ANULADAS REVISADAS POR ADMIN */}
              {(annulledReviewFilter === "all" ||
                annulledReviewFilter === "reviewed") && (
                  <section className="space-y-3 pt-2">
                    <div className="flex items-center justify-between border-b border-emerald-200 pb-2">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-bold text-slate-900">
                          Órdenes Anuladas Revisadas por Administración
                        </h4>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                          {filteredAnnulledReviewed.length}
                        </span>
                      </div>
                    </div>

                    {filteredAnnulledReviewed.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        No hay órdenes anuladas revisadas aún.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {filteredAnnulledReviewed.map((order) => {
                          const obsAnulada = order?.info?.obs_anulada;
                          const motivo = Array.isArray(obsAnulada)
                            ? obsAnulada.join(" - ")
                            : String(obsAnulada || "Sin motivo registrado");
                          const specId = order?.info?.["Especialidad_id"];
                          const specLabel = getSpecialityLabel(specId);
                          const specBadge = getSpecialityBadgeStyle(specId);
                          const adm =
                            order?.info?.revision_admin ||
                            order?.info?.checkListDict?.admin ||
                            order?.info?.checkListDict?.administrador;

                          return (
                            <div
                              key={`annulled-reviewed-${order.code}`}
                              className="rounded-xl border border-emerald-200 bg-white p-4 text-xs shadow-xs"
                            >
                              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                                <div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-slate-900 text-sm">
                                      Orden #{order.code}
                                    </span>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${specBadge}`}
                                    >
                                      {specLabel}
                                    </span>
                                    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-800">
                                      Anulada
                                    </span>
                                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                                      ✓ Revisada por Admin
                                    </span>
                                    <span className="text-slate-500">
                                      Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                    </span>
                                  </div>
                                  <p className="mt-1 text-slate-700">
                                    {order?.info?.Descripcion ||
                                      "Sin descripción"}
                                  </p>
                                  <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                                    <span>
                                      Mantenedor:{" "}
                                      <strong className="text-slate-700">
                                        {order?.info?.asignado_a_name || "N/A"}
                                      </strong>
                                    </span>
                                    {order?.info?.["F inicial"] && (
                                      <span>
                                        F. inicial:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info["F inicial"],
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    {order?.info?.fecha_fin && (
                                      <span>
                                        F. Ejecución:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info.fecha_fin,
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    <span>
                                      Frecuencia:{" "}
                                      <strong className="text-slate-700">
                                        {getFrequencyLabel(order)}
                                      </strong>
                                    </span>
                                    {(() => {
                                      const week = extractOrderWeek(order);
                                      return week ? (
                                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200/70">
                                          Sem. {week}
                                        </span>
                                      ) : null;
                                    })()}
                                  </div>
                                  <div className="mt-2 rounded-md bg-rose-50 p-2 text-rose-900 text-xs">
                                    <strong>Motivo de anulación:</strong> {motivo}
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-3 self-end lg:self-center">
                                  <div className="rounded-lg bg-indigo-50 p-2 text-right text-indigo-950 border border-indigo-200/60 min-w-[170px]">
                                    <div className="font-semibold text-indigo-900">
                                      Revisada por: {adm?.nombre || "Administrador"}
                                    </div>
                                    <div className="text-indigo-700 text-[10px]">
                                      Firma: {adm?.firma || "ADMIN"} • Fecha:{" "}
                                      {adm?.fecha || "N/A"}
                                    </div>
                                    {adm?.observaciones && (
                                      <div className="mt-1 text-slate-600 text-[10px] italic">
                                        "{adm.observaciones}"
                                      </div>
                                    )}
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenNoChecklistReview(order)
                                    }
                                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                                  >
                                    Ver / Editar Revisión
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* VISTA 5: ÓRDENES VENCIDAS (ESTADO 4) */}
      {/* ============================================================== */}
      {activeTab === "expired" && (
        <div className="space-y-5">
          {/* Encabezado y Métricas */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Órdenes Vencidas
              </h3>
              <p className="text-xs text-slate-500">
                Órdenes expiradas sin aprobación a tiempo con opción de regularización y revisión por administración.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                Total: {filteredExpired.length}
              </span>
              <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-800">
                Sin revisar: {filteredExpiredPending.length}
              </span>
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                Revisadas: {filteredExpiredReviewed.length}
              </span>
            </div>
          </div>

          {filteredExpired.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              {hasActiveFilters
                ? "No hay órdenes vencidas que coincidan con los filtros."
                : "No hay órdenes vencidas registradas."}
            </div>
          ) : (
            <div className="space-y-6">
              {/* Barra de Filtro de Sub-Secciones y Selección por Lote */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <div className="flex items-center gap-1.5 rounded-lg bg-white p-1 border border-slate-200 text-xs">
                  <button
                    type="button"
                    onClick={() => setExpiredReviewFilter("all")}
                    className={`rounded-md px-3 py-1 font-semibold transition cursor-pointer ${expiredReviewFilter === "all"
                      ? "bg-slate-900 text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                      }`}
                  >
                    Todas ({filteredExpired.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpiredReviewFilter("pending")}
                    className={`rounded-md px-3 py-1 font-semibold transition cursor-pointer ${expiredReviewFilter === "pending"
                      ? "bg-amber-600 text-white shadow-2xs"
                      : "text-slate-600 hover:text-amber-700"
                      }`}
                  >
                    Sin revisar ({filteredExpiredPending.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpiredReviewFilter("reviewed")}
                    className={`rounded-md px-3 py-1 font-semibold transition cursor-pointer ${expiredReviewFilter === "reviewed"
                      ? "bg-emerald-600 text-white shadow-2xs"
                      : "text-slate-600 hover:text-emerald-700"
                      }`}
                  >
                    Revisadas por Admin ({filteredExpiredReviewed.length})
                  </button>
                </div>

                {selectedBatchCodes.size > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenBatchModal}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 cursor-pointer"
                    >
                      Revisar seleccionadas ({selectedBatchCodes.size})
                    </button>
                    <button
                      type="button"
                      onClick={handleClearBatchSelection}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      Limpiar
                    </button>
                  </div>
                )}
              </div>

              {/* SECCIÓN A: ÓRDENES VENCIDAS SIN REVISAR */}
              {(expiredReviewFilter === "all" ||
                expiredReviewFilter === "pending") && (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between border-b border-amber-200 pb-2">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-bold text-slate-900">
                          Órdenes Vencidas Sin Revisar
                        </h4>
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                          {filteredExpiredPending.length}
                        </span>
                      </div>
                      {filteredExpiredPending.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedBatchCodes((prev) => {
                              const next = new Set(prev);
                              filteredExpiredPending.forEach((o) =>
                                next.add(o.code),
                              );
                              return next;
                            });
                          }}
                          className="text-xs font-medium text-amber-700 hover:underline cursor-pointer"
                        >
                          Marcar todas para lote
                        </button>
                      )}
                    </div>

                    {filteredExpiredPending.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        No hay órdenes vencidas pendientes de revisión.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {filteredExpiredPending.map((order) => {
                          const specId = order?.info?.["Especialidad_id"];
                          const specLabel = getSpecialityLabel(specId);
                          const specBadge = getSpecialityBadgeStyle(specId);
                          const isSelected = selectedBatchCodes.has(order.code);

                          return (
                            <div
                              key={`expired-pending-${order.code}`}
                              className={`rounded-xl border transition p-4 text-xs shadow-xs ${isSelected
                                ? "border-amber-500 bg-amber-50/20"
                                : "border-amber-200 bg-white hover:border-amber-300"
                                }`}
                            >
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                <div className="flex items-start gap-3">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => toggleSelectBatch(order.code)}
                                    className="mt-1 h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 cursor-pointer"
                                  />
                                  <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-bold text-slate-900 text-sm">
                                        Orden #{order.code}
                                      </span>
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${specBadge}`}
                                      >
                                        {specLabel}
                                      </span>
                                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                        Vencida
                                      </span>
                                      <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-800 border border-rose-200">
                                        Sin revisión Admin
                                      </span>
                                      <span className="text-slate-500">
                                        Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                      </span>
                                    </div>
                                    <p className="mt-1 text-slate-700">
                                      {order?.info?.Descripcion ||
                                        "Sin descripción"}
                                    </p>
                                    <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                                      <span>
                                        Mantenedor:{" "}
                                        <strong className="text-slate-700">
                                          {order?.info?.asignado_a_name || "N/A"}
                                        </strong>
                                      </span>
                                      {order?.info?.["F inicial"] && (
                                        <span>
                                          F. inicial:{" "}
                                          <strong className="text-slate-700">
                                            {formatExecutionDate(
                                              order.info["F inicial"],
                                            )}
                                          </strong>
                                        </span>
                                      )}
                                      {order?.info?.fecha_fin && (
                                        <span>
                                          F. Ejecución:{" "}
                                          <strong className="text-slate-700">
                                            {formatExecutionDate(
                                              order.info.fecha_fin,
                                            )}
                                          </strong>
                                        </span>
                                      )}
                                      <span>
                                        Frecuencia:{" "}
                                        <strong className="text-slate-700">
                                          {getFrequencyLabel(order)}
                                        </strong>
                                      </span>
                                      {(() => {
                                        const week = extractOrderWeek(order);
                                        return week ? (
                                          <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200/70">
                                            Sem. {week}
                                          </span>
                                        ) : null;
                                      })()}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 self-end sm:self-center">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenNoChecklistReview(order)
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 active:scale-95 cursor-pointer whitespace-nowrap"
                                  >
                                    Revisar Orden Vencida
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}

              {/* SECCIÓN B: ÓRDENES VENCIDAS REVISADAS POR ADMIN */}
              {(expiredReviewFilter === "all" ||
                expiredReviewFilter === "reviewed") && (
                  <section className="space-y-3 pt-2">
                    <div className="flex items-center justify-between border-b border-emerald-200 pb-2">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-bold text-slate-900">
                          Órdenes Vencidas Revisadas por Administración
                        </h4>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                          {filteredExpiredReviewed.length}
                        </span>
                      </div>
                    </div>

                    {filteredExpiredReviewed.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        No hay órdenes vencidas revisadas aún.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {filteredExpiredReviewed.map((order) => {
                          const specId = order?.info?.["Especialidad_id"];
                          const specLabel = getSpecialityLabel(specId);
                          const specBadge = getSpecialityBadgeStyle(specId);
                          const adm =
                            order?.info?.revision_admin ||
                            order?.info?.checkListDict?.admin ||
                            order?.info?.checkListDict?.administrador;

                          return (
                            <div
                              key={`expired-reviewed-${order.code}`}
                              className="rounded-xl border border-emerald-200 bg-white p-4 text-xs shadow-xs"
                            >
                              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                                <div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-slate-900 text-sm">
                                      Orden #{order.code}
                                    </span>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${specBadge}`}
                                    >
                                      {specLabel}
                                    </span>
                                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                      Vencida
                                    </span>
                                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                                      ✓ Revisada por Admin
                                    </span>
                                    <span className="text-slate-500">
                                      Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                    </span>
                                  </div>
                                  <p className="mt-1 text-slate-700">
                                    {order?.info?.Descripcion ||
                                      "Sin descripción"}
                                  </p>
                                  <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                                    <span>
                                      Mantenedor:{" "}
                                      <strong className="text-slate-700">
                                        {order?.info?.asignado_a_name || "N/A"}
                                      </strong>
                                    </span>
                                    {order?.info?.["F inicial"] && (
                                      <span>
                                        F. inicial:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info["F inicial"],
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    {order?.info?.fecha_fin && (
                                      <span>
                                        F. Ejecución:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info.fecha_fin,
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    <span>
                                      Frecuencia:{" "}
                                      <strong className="text-slate-700">
                                        {getFrequencyLabel(order)}
                                      </strong>
                                    </span>
                                    {(() => {
                                      const week = extractOrderWeek(order);
                                      return week ? (
                                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200/70">
                                          Sem. {week}
                                        </span>
                                      ) : null;
                                    })()}
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-3 self-end lg:self-center">
                                  <div className="rounded-lg bg-indigo-50 p-2 text-right text-indigo-950 border border-indigo-200/60 min-w-[170px]">
                                    <div className="font-semibold text-indigo-900">
                                      Revisada por: {adm?.nombre || "Administrador"}
                                    </div>
                                    <div className="text-indigo-700 text-[10px]">
                                      Firma: {adm?.firma || "ADMIN"} • Fecha:{" "}
                                      {adm?.fecha || "N/A"}
                                    </div>
                                    {adm?.observaciones && (
                                      <div className="mt-1 text-slate-600 text-[10px] italic">
                                        "{adm.observaciones}"
                                      </div>
                                    )}
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenNoChecklistReview(order)
                                    }
                                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                                  >
                                    Ver / Editar Revisión
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL 1: REVISIÓN / 2DA APROBACIÓN POR LOTE */}
      {/* ============================================================== */}
      <BatchApprovalModal
        isOpen={batchModalOpen}
        activeTab={activeTab}
        selectedBatchOrders={selectedBatchOrders}
        batchCountWithComments={batchCountWithComments}
        user={user}
        onClose={() => setBatchModalOpen(false)}
        onExecute={handleExecuteBatchChecklist}
        batchProcessing={batchProcessing}
        batchProgress={batchProgress}
      />

      {/* ============================================================== */}
      {/* MODAL: REVISIÓN ADMINISTRATIVA SIN CHECKLIST (ANULADAS Y VENCIDAS) */}
      {/* ============================================================== */}
      <NoChecklistReviewModal
        isOpen={Boolean(reviewingNoChecklistOrder)}
        order={reviewingNoChecklistOrder}
        user={user}
        onClose={handleCloseNoChecklistReview}
        onSave={handleSaveNoChecklistReview}
        saving={savingNoChecklistReview}
        error={noChecklistError}
      />

      {/* ============================================================== */}
      {/* MODAL 2: REVISIÓN INDIVIDUAL (OrderCompletionChecklist) */}
      {/* ============================================================== */}
      <OrderCompletionChecklist
        isOpen={showChecklistModal}
        order={currentSelectedOrder}
        task={null}
        taskIndex={null}
        user={user}
        initialData={currentSelectedOrder?.info?.checkListDict}
        onCancel={handleCloseIndividualChecklist}
        onSubmit={handleSaveIndividualChecklist}
        saving={savingChecklist}
        submitError={checklistError}
      />
    </div>
  );
}

/**
 * Modal aislado para la aprobación / revisión por lote.
 * Mantiene el estado local de la observación para evitar re-renderizados del componente padre.
 */
function BatchApprovalModal({
  isOpen,
  activeTab,
  selectedBatchOrders,
  batchCountWithComments,
  user,
  onClose,
  onExecute,
  batchProcessing,
  batchProgress,
}) {
  if (!isOpen) return null;

  return (
    <BatchApprovalModalContent
      activeTab={activeTab}
      selectedBatchOrders={selectedBatchOrders}
      batchCountWithComments={batchCountWithComments}
      user={user}
      onClose={onClose}
      onExecute={onExecute}
      batchProcessing={batchProcessing}
      batchProgress={batchProgress}
    />
  );
}

function BatchApprovalModalContent({
  activeTab,
  selectedBatchOrders,
  batchCountWithComments,
  user,
  onClose,
  onExecute,
  batchProcessing,
  batchProgress,
}) {
  const [localBatchNote, setLocalBatchNote] = useState("");
  const isNoChecklist =
    activeTab === "annulled" ||
    activeTab === "expired" ||
    activeTab === "no_checklist";

  const handleConfirm = () => {
    onExecute(localBatchNote);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 p-4 backdrop-blur-xs">
      <div className="flex w-full max-w-2xl max-h-[92vh] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Cabecera del Modal */}
        <header className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-6 py-4">
          <div>
            <h4 className="text-lg font-bold text-slate-900">
              {activeTab === "annulled"
                ? "Revisión Administrativa por Lote • Órdenes Anuladas"
                : activeTab === "expired"
                  ? "Revisión Administrativa por Lote • Órdenes Vencidas"
                  : activeTab === "no_checklist"
                    ? "Revisión Administrativa por Lote • Órdenes Sin CheckList"
                    : "2da Aprobación por Lote (Administración)"}
            </h4>
            <p className="text-xs text-slate-600">
              {activeTab === "annulled"
                ? `Registro de revisión y justificación administrativa para ${selectedBatchOrders.length} órdenes anuladas (sin checklist).`
                : activeTab === "expired"
                  ? `Registro de revisión y justificación administrativa para ${selectedBatchOrders.length} órdenes vencidas (sin checklist).`
                  : activeTab === "no_checklist"
                    ? `Registro de revisión administrativa para ${selectedBatchOrders.length} órdenes completadas sin checklist.`
                    : `Registro de la 2da aprobación auxiliar para ${selectedBatchOrders.length} órdenes ya validadas por los supervisores.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => !batchProcessing && onClose()}
            disabled={batchProcessing}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
          >
            ✕
          </button>
        </header>

        {/* Contenido del Modal */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {/* Alerta contextual */}
          {activeTab === "annulled" ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-950">
              <div className="font-bold flex items-center gap-1.5 text-rose-900">
                <span>Órdenes Anuladas Seleccionadas ({selectedBatchOrders.length}):</span>
              </div>
              <p className="mt-1 text-slate-700">
                Estas órdenes no fueron ejecutadas y no requieren checklist operativo de seguridad. Se registrará la firma y observaciones del administrador certificando la revisión administrativa.
              </p>
            </div>
          ) : activeTab === "expired" ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
              <div className="font-bold flex items-center gap-1.5 text-amber-900">
                <span>Órdenes Vencidas Seleccionadas ({selectedBatchOrders.length}):</span>
              </div>
              <p className="mt-1 text-slate-700">
                Estas órdenes vencieron antes de completarse y no requieren checklist operativo de seguridad. Se registrará la firma y observaciones del administrador certificando la revisión administrativa.
              </p>
            </div>
          ) : activeTab === "no_checklist" ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
              <div className="font-bold flex items-center gap-1.5 text-amber-900">
                <span>Órdenes Completadas Sin CheckList ({selectedBatchOrders.length}):</span>
              </div>
              <p className="mt-1 text-slate-700">
                Estas órdenes fueron finalizadas (status 2) pero no registraron checklist del mantenedor. Se registrará la firma y observaciones del administrador certificando la toma de conocimiento y revisión administrativa.
              </p>
            </div>
          ) : batchCountWithComments > 0 ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900">
              <div className="flex items-center gap-2 font-bold text-amber-950">
                <span>Atención:</span>
                <span>
                  Has incluido {batchCountWithComments} órdenes con comentarios u observaciones.
                </span>
              </div>
              <p className="mt-1">
                Se recomienda verificar que dichas observaciones no requieran acciones correctivas adicionales antes de dar la 2da aprobación final.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900">
              <div className="font-bold flex items-center gap-1.5 text-emerald-950">
                <span>✓ Órdenes de rutina validadas:</span>
              </div>
              <p className="mt-1">
                Todas las {selectedBatchOrders.length} órdenes seleccionadas cuentan con firma de supervisor y están sin observaciones pendientes.
              </p>
            </div>
          )}

          {/* Lista de órdenes incluidas */}
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
              Órdenes en este lote ({selectedBatchOrders.length}):
            </div>
            <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-2 space-y-1.5">
              {selectedBatchOrders.map((o) => {
                const comms = extractOrderComments(o);
                const specId = o?.info?.["Especialidad_id"];
                const specLabel = getSpecialityLabel(specId);
                const sup = o?.info?.checkListDict?.supervisor;

                return (
                  <div
                    key={o.code}
                    className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-xs border border-slate-100 shadow-2xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-800">#{o.code}</span>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                        {specLabel}
                      </span>
                      <span className="text-slate-500">- {o?.info?.["N Unidad"] || "Sin unidad"}</span>
                      <span className="text-slate-600 font-medium">
                        {Number(o?.info?.status) === 3
                          ? `(Anulada${sup?.nombre ? ` - Sup: ${sup.nombre}` : ""})`
                          : Number(o?.info?.status) === 4
                            ? `(Vencida${sup?.nombre ? ` - Sup: ${sup.nombre}` : ""})`
                            : `(Sup: ${sup?.nombre || "Supervisor"})`}
                      </span>
                    </div>
                    {comms.length > 0 ? (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        {comms.length} obs.
                      </span>
                    ) : (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                        Sin obs.
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Protocolo de Validación */}
          <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-4 text-xs text-indigo-950 space-y-1.5">
            <span className="font-bold">
              {activeTab === "annulled"
                ? "Declaración de Revisión de Órdenes Anuladas:"
                : activeTab === "expired"
                  ? "Declaración de Revisión de Órdenes Vencidas:"
                  : "Declaración de 2da Aprobación de Administración:"}
            </span>
            <p className="text-[11px] text-slate-600">
              {activeTab === "annulled"
                ? "Al confirmar, se registrará formalmente la toma de conocimiento y justificación administrativa de las órdenes anuladas seleccionadas sin exigir checklist operativo de seguridad."
                : activeTab === "expired"
                  ? "Al confirmar, se registrará formalmente la toma de conocimiento y justificación administrativa de las órdenes vencidas seleccionadas sin exigir checklist operativo de seguridad."
                  : 'Al confirmar la firma, se registrará formalmente una nueva entrada auxiliar "admin" en el checklist de cada orden seleccionada, preservando de forma íntegra la 1ra validación del supervisor correspondiente.'}
            </p>
          </div>

          {/* Datos de Firma de Administrador */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <span className="text-slate-500 block">Administrador:</span>
                <strong className="text-slate-800">
                  {user?.nombre || user?.name || "Administrador"}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">Firma / Código:</span>
                <strong className="text-slate-800">
                  {user?.code || user?.codigo || "ADMIN"}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">Fecha de Revisión:</span>
                <strong className="text-slate-800">{formatChileISODate()}</strong>
              </div>
            </div>

            <div>
              <label htmlFor="batch-modal-note" className="block text-slate-700 font-medium mb-1">
                {activeTab === "annulled"
                  ? "Observación de la administración para la revisión de anulación (opcional):"
                  : activeTab === "expired"
                    ? "Observación de la administración para la revisión de vencimiento (opcional):"
                    : activeTab === "no_checklist"
                      ? "Observación de la administración para la revisión sin checklist (opcional):"
                      : "Observación de la administración para la 2da aprobación (opcional):"}
              </label>
              <input
                id="batch-modal-note"
                type="text"
                placeholder={
                  activeTab === "annulled"
                    ? "Ej: Tomado conocimiento de anulación tras revisión administrativa"
                    : activeTab === "expired"
                      ? "Ej: Tomado conocimiento de vencimiento para reprogramación"
                      : activeTab === "no_checklist"
                        ? "Ej: Tomado conocimiento de orden completada sin checklist"
                        : "Ej: Aprobación final conforme tras revisión del checklist"
                }
                value={localBatchNote}
                onChange={(e) => setLocalBatchNote(e.target.value)}
                disabled={batchProcessing}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* Barra de Progreso durante ejecución */}
          {batchProcessing && (
            <div className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50 p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-indigo-900">
                <span>
                  {isNoChecklist
                    ? "Guardando revisión administrativa de órdenes..."
                    : "Guardando 2da aprobación de órdenes..."}
                </span>
                <span>
                  {batchProgress.current} de {batchProgress.total}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-indigo-200">
                <div
                  className="h-full bg-indigo-600 transition-all duration-200"
                  style={{
                    width: `${(batchProgress.current / (batchProgress.total || 1)) * 100}%`,
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Pie del Modal */}
        <footer className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={batchProcessing}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={batchProcessing || selectedBatchOrders.length === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 active:scale-95 disabled:opacity-50 cursor-pointer"
          >
            {batchProcessing ? (
              <>
                <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                Procesando lote...
              </>
            ) : (
              <>
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                {activeTab === "annulled"
                  ? `Confirmar Revisión de ${selectedBatchOrders.length} Órdenes Anuladas`
                  : activeTab === "expired"
                    ? `Confirmar Revisión de ${selectedBatchOrders.length} Órdenes Vencidas`
                    : activeTab === "no_checklist"
                      ? `Confirmar Revisión de ${selectedBatchOrders.length} Órdenes Sin CheckList`
                      : `Dar 2da Aprobación a ${selectedBatchOrders.length} Órdenes`}
              </>
            )}
          </button>
        </footer>
      </div>
    </div>
  );
}

/**
 * Modal aislado para la revisión administrativa sin checklist.
 * Maneja el estado local del texto de observaciones para evitar que cada pulsación
 * de tecla provoque un re-renderizado completo de la lista de órdenes del administrador.
 */
function NoChecklistReviewModal({
  isOpen,
  order,
  user,
  onClose,
  onSave,
  saving,
  error,
}) {
  if (!isOpen || !order) return null;

  return (
    <NoChecklistReviewModalContent
      order={order}
      user={user}
      onClose={onClose}
      onSave={onSave}
      saving={saving}
      error={error}
    />
  );
}

function NoChecklistReviewModalContent({
  order,
  user,
  onClose,
  onSave,
  saving,
  error,
}) {
  const existingRev =
    order?.info?.revision_admin ||
    order?.info?.checkListDict?.admin ||
    order?.info?.checkListDict?.administrador;

  const [localNote, setLocalNote] = useState(existingRev?.observaciones || "");

  const isAnnulled = Number(order?.info?.status) === 3;
  const isExpired = Number(order?.info?.status) === 4;
  const isNoChecklist = Number(order?.info?.status) === 2;
  const isReviewed = hasAdminReview(order);
  const specId = order?.info?.["Especialidad_id"];
  const specLabel = getSpecialityLabel(specId);
  const specBadge = getSpecialityBadgeStyle(specId);
  const week = extractOrderWeek(order);
  const tasks = Array.isArray(order?.tasks) ? order.tasks : [];

  const handleConfirm = () => {
    onSave(localNote);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
        {/* Cabecera */}
        <header
          className={`flex items-center justify-between border-b px-6 py-4 ${isAnnulled ? "border-rose-100 bg-rose-50/60" : "border-amber-100 bg-amber-50/60"
            }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-xl font-bold text-white shadow-xs ${isAnnulled ? "bg-rose-600" : "bg-amber-600"
                }`}
            >
              {isAnnulled ? (
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              ) : isExpired ? (
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              ) : (
                <span className="font-mono font-black text-sm">{"{}"}</span>
              )}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-slate-900 text-base">
                  Revisión Administrativa • Orden #{order.code}
                </h3>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${isAnnulled
                    ? "bg-rose-100 text-rose-800 border-rose-200"
                    : isExpired
                      ? "bg-amber-100 text-amber-800 border-amber-200"
                      : "bg-amber-100 text-amber-900 border-amber-300 font-bold"
                    }`}
                >
                  {isAnnulled
                    ? "Orden Anulada"
                    : isExpired
                      ? "Orden Vencida"
                      : "Completada sin CheckList"}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {isAnnulled
                  ? "Toma de conocimiento de anulación (no requiere checklist operativo de seguridad)."
                  : isExpired
                    ? "Toma de conocimiento de vencimiento (no requiere checklist operativo de seguridad)."
                    : "Toma de conocimiento y certificación administrativa para orden completada sin checklist operativo registrado."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer disabled:opacity-50"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </header>

        {/* Contenido / Cuerpo */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
          {/* Resumen de la Orden */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-slate-800 text-sm">
                {order?.info?.Descripcion || "Sin descripción"}
              </div>
              <div className="flex items-center gap-1.5">
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${specBadge}`}>
                  {specLabel}
                </span>
                {week ? (
                  <span className="rounded bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200/70">
                    Sem. {week}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-slate-600 pt-1 border-t border-slate-200/60">
              <div>
                <span className="text-slate-400 block">Máquina:</span>
                <strong>{order?.info?.Maquina || "N/A"}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">N° Unidad:</span>
                <strong>{order?.info?.["N Unidad"] || "N/A"}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Frecuencia:</span>
                <strong>{getFrequencyLabel(order)}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Fecha Ejecución:</span>
                <strong>
                  {formatExecutionDate(order?.info?.fecha_fin || order?.info?.["F inicial"])}
                </strong>
              </div>
            </div>
          </div>

          {/* Justificación / Causa de la orden */}
          {isAnnulled ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3.5 text-xs text-rose-950 space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-rose-900">
                <svg className="h-4 w-4 text-rose-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                Motivo de Anulación Registrado:
              </div>
              <p className="text-slate-800 bg-white/80 rounded-md p-2 border border-rose-200/60 text-xs">
                {order?.info?.obs_anulada ||
                  order?.info?.motivo_anulacion ||
                  "No se detalló un motivo explícito al anular la orden."}
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 text-xs text-amber-950 space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-amber-900">
                <svg className="h-4 w-4 text-amber-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Orden Vencida:
              </div>
              <p className="text-slate-700 text-xs">
                Esta orden superó el plazo máximo para su realización según su frecuencia ({getFrequencyLabel(order)}) y no fue completada por el mantenedor.
              </p>
            </div>
          )}

          {/* Mensaje aclaratorio de que no lleva checklist */}
          <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600">
            <svg className="h-5 w-5 shrink-0 text-indigo-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>
              <strong>{isNoChecklist ? "Sin checklist registrado:" : "Sin checklist operativo:"}</strong>{" "}
              {isNoChecklist
                ? "Esta orden fue completada con status 2 pero no cuenta con respuestas de CheckList registradas. Esta revisión certifica la toma de conocimiento del administrador."
                : "Al tratarse de una orden que no fue ejecutada, no aplica el cuestionario de seguridad y entrega de equipo. Esta revisión certifica la toma de conocimiento del administrador."}
            </span>
          </div>

          {/* Tareas asociadas a la pauta */}
          {tasks.length > 0 && (
            <div className="rounded-xl border border-slate-200 p-3 space-y-1.5 bg-white">
              <div className="font-semibold text-slate-700 text-[11px] uppercase tracking-wide">
                Tareas de la pauta ({tasks.length})
              </div>
              <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                {tasks.map((t, idx) => (
                  <div
                    key={`task-${t.id || idx}`}
                    className="flex items-center justify-between text-[11px] py-1 px-2 rounded bg-slate-50 border border-slate-100 text-slate-700"
                  >
                    <span className="truncate pr-2">
                      {idx + 1}. {t.descripcion || t.tarea || "Tarea sin descripción"}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono shrink-0">
                      {getTaskStatusLabel(t.status)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Formulario de Revisión Administrativa */}
          <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <span className="text-slate-500 block text-[11px]">Administrador:</span>
                <strong className="text-slate-800 text-xs">
                  {user?.nombre || user?.name || "Administrador"}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Firma / Código:</span>
                <strong className="text-slate-800 text-xs">
                  {user?.code || user?.codigo || "ADMIN"}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">Fecha de Revisión:</span>
                <strong className="text-slate-800 text-xs">{formatChileISODate()}</strong>
              </div>
            </div>

            <div>
              <label
                htmlFor="no-checklist-notes"
                className="block text-slate-700 font-semibold mb-1 text-xs"
              >
                Observaciones / Justificación de la Administración (opcional):
              </label>
              <textarea
                id="no-checklist-notes"
                rows={3}
                placeholder="Ej: Tomado conocimiento. Reprogramar para la siguiente parada de planta o próxima semana..."
                value={localNote}
                onChange={(e) => setLocalNote(e.target.value)}
                disabled={saving}
                className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-xs focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* Error si ocurre */}
          {error && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 p-2.5 text-rose-800 text-xs">
              {error}
            </div>
          )}
        </div>

        {/* Pie del Modal */}
        <footer className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-indigo-700 active:scale-95 disabled:opacity-50 cursor-pointer"
          >
            {saving ? (
              <>
                <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                Guardando Revisión...
              </>
            ) : (
              <>
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                {isReviewed
                  ? "Actualizar Revisión Administrativa"
                  : "Confirmar Revisión Administrativa"}
              </>
            )}
          </button>
        </footer>
      </div>
    </div>
  );
}

