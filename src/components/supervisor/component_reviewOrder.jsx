/**
 * Vista de Supervisor - Revisión de Órdenes
 * Permite gestionar órdenes con estado != 0|1 (Completadas, Anuladas, Vencidas y Aprobadas),
 * separadas por presencia de comentarios/observaciones, e incluye la revisión y firma por lote del checklist.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useAuth } from "@/Context/AuthContext";
import {
  fetchOrdersBySpecialityReview,
  markOrdersExpired,
  saveOrderChecklist,
  saveBatchOrderChecklists,
} from "@/utils/APIdb";
import { formatChileISODate } from "@/utils/timezone";
import {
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

const hasSupervisorSignature = (checklist) => {
  if (!checklist?.supervisor) return false;
  const firma = checklist.supervisor?.firma;
  return typeof firma === "string" && firma.trim().length > 0;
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
 * Extrae todos los comentarios y observaciones de una orden:
 * - Observaciones de tareas (obs_assigned_to)
 * - Observaciones en respuestas de checklist (obs)
 * - Ítems marcados con 'NO' en checklist
 * - Observaciones generales del checklist (otrasObservaciones)
 * - Observaciones generales de la orden (observaciones)
 * - Observaciones de anulación (obs_anulada)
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

const normalizeCommentText = (text) =>
  String(text || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

/**
 * Genera una firma canónica única para los comentarios y observaciones de una orden.
 * Permite identificar órdenes con comentarios/observaciones idénticos.
 */
const getOrderCommentsSignature = (order) => {
  const comments = order?.commentsList || extractOrderComments(order);
  if (!comments || comments.length === 0) return "";

  const parts = comments.map((c) => {
    const textNorm = normalizeCommentText(c.text);
    let keyType = c.type || "comm";
    if (c.id && c.id.startsWith("chk-")) {
      keyType = c.id;
    }
    const isWarning = c.isWarning ? "warn" : "ok";
    return `${keyType}:${isWarning}:${textNorm}`;
  });

  parts.sort();
  return parts.join("|||");
};

/**
 * Construye el objeto de checklist firmado por supervisor para aprobación en lote
 */
const buildBatchSignedChecklist = (order, supervisorUser, customBatchNote = "") => {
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

  const currentOtrasObs = (existing?.otrasObservaciones || "").trim();
  const trimmedBatchNote = (customBatchNote || "").trim();
  let finalOtrasObs = currentOtrasObs;
  if (trimmedBatchNote) {
    finalOtrasObs = currentOtrasObs
      ? `${currentOtrasObs}\n[Supervisor ${supervisorUser?.name || ""}]: ${trimmedBatchNote}`
      : `[Supervisor ${supervisorUser?.name || ""}]: ${trimmedBatchNote}`;
  }

  const result = {
    meta: baseMeta,
    answers,
    otrasObservaciones: finalOtrasObs,
    supervisor: {
      nombre: (supervisorUser?.name || "Supervisor").trim(),
      fecha: fechaChile,
      firma: String(supervisorUser?.code || "").trim(),
    },
  };

  if (existing?.admin) {
    result.admin = existing.admin;
  }

  return result;
};

/**
 * Extrae la fecha de ejecución (fecha_fin en formato YYYY-MM-DD) de una orden
 */
const extractOrderFechaFin = (order) => {
  const raw =
    order?.info?.fecha_fin ||
    order?.info?.["F Real Ejecucion"] ||
    order?.info?.["F_Real_Ejecucion"] ||
    order?.info?.["F Real"];
  if (!raw) return null;
  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  const d = new Date(raw);
  if (!isNaN(d.getTime())) {
    return formatChileISODate(d);
  }
  return null;
};

/**
 * Formatea la fecha de ejecución para visualización amigable en la tarjeta
 */
const formatExecutionDate = (rawDate) => {
  if (!rawDate) return "Sin fecha";
  try {
    const d = new Date(rawDate);
    if (!isNaN(d.getTime())) {
      return d.toLocaleDateString("es-CL", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        timeZone: "America/Santiago",
      });
    }
    if (typeof rawDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(rawDate)) {
      const [y, m, day] = rawDate.slice(0, 10).split("-");
      return `${day}/${m}/${y}`;
    }
  } catch {
    // fallback
  }
  return String(rawDate);
};

export default function ReviewOrder() {
  const { user } = useAuth();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Navegación por estado principal: "pending" (Estado 2 sin firma), "approved" (Estado 2 firmado), "annulled" (Estado 3), "expired" (Estado 4)
  const [activeTab, setActiveTab] = useState("pending");

  // Filtro secundario de comentarios en órdenes pendientes: "all", "no_comments", "has_comments"
  const [commentFilter, setCommentFilter] = useState("all");

  // Filtros: Búsqueda de texto y Fecha de ejecución (fecha_fin)
  const [searchTerm, setSearchTerm] = useState("");
  const [filterDate, setFilterDate] = useState("");

  // Selección individual para detalles / checklist
  const [selectedOrderCode, setSelectedOrderCode] = useState(null);
  const [expandedCards, setExpandedCards] = useState(() => new Set());
  const [showChecklistModal, setShowChecklistModal] = useState(false);
  const [savingChecklist, setSavingChecklist] = useState(false);
  const [checklistError, setChecklistError] = useState(null);

  // Selección múltiple para revisión por lote
  const [selectedBatchCodes, setSelectedBatchCodes] = useState(() => new Set());
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchNote, setBatchNote] = useState("");
  const [batchProcessing, setBatchProcessing] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0 });
  const [batchMessage, setBatchMessage] = useState(null);

  // Manejo de conjuntos con observaciones idénticas
  const [expandedGroups, setExpandedGroups] = useState(() => new Set());
  const [groupProcessingId, setGroupProcessingId] = useState(null);

  // Carga de órdenes
  const loadOrders = useCallback(async () => {
    const supervisorSpeciality = user?.speciality
      ? parseInt(user.speciality, 10)
      : null;

    if (!supervisorSpeciality || isNaN(supervisorSpeciality)) {
      setOrders([]);
      return;
    }

    setLoading(true);
    setError(null);

    const fetchAndMaybeRevalidate = async (shouldRevalidate = true) => {
      const data = await fetchOrdersBySpecialityReview(supervisorSpeciality);
      setOrders(Array.isArray(data) ? data : []);

      if (!shouldRevalidate) return;

      const statusFourCodes = (Array.isArray(data) ? data : [])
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
  }, [user]);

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

  // 1. Filtrar solo órdenes con estado != 0 && estado != 1
  const relevantOrders = useMemo(() => {
    if (!Array.isArray(orders)) return [];
    return orders.filter((o) => {
      const status = Number(o?.info?.status);
      return status !== 0 && status !== 1;
    });
  }, [orders]);

  // 2. Separación por Estado:
  // - Estado 2 Pendientes: Completada, tareas listas, checklist listo y SIN firma de supervisor
  const pendingOrders = useMemo(() => {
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

  // - Estado 2 Completadas sin CheckList: Status 2, CheckList vacío ({}) y Fecha de ejecución != hoy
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

  // - Estado 2 Aprobadas: Completada con firma registrada del supervisor
  const approvedOrders = useMemo(() => {
    return relevantOrders.filter((order) => {
      const status = Number(order?.info?.status);
      const checklist = order?.info?.checkListDict;
      return status === 2 && hasSupervisorSignature(checklist);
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

  // 3. Clasificación de órdenes pendientes entre Con Comentarios vs Sin Comentarios
  const pendingClassified = useMemo(() => {
    const withoutComments = [];
    const withComments = [];

    pendingOrders.forEach((order) => {
      const comments = extractOrderComments(order);
      const orderWithMeta = { ...order, commentsList: comments };
      if (comments.length > 0) {
        withComments.push(orderWithMeta);
      } else {
        withoutComments.push(orderWithMeta);
      }
    });

    return { withoutComments, withComments };
  }, [pendingOrders]);

  // Orden seleccionada para modal individual
  const currentSelectedOrder = useMemo(() => {
    if (!selectedOrderCode) return null;
    return (
      orders.find((o) => Number(o.code) === Number(selectedOrderCode)) || null
    );
  }, [orders, selectedOrderCode]);

  // Filtro de búsqueda de texto y fecha de ejecución (fecha_fin) sobre la lista activa
  const applyFilters = useCallback(
    (orderList) => {
      let result = orderList;

      // Filtro por fecha de ejecución (fecha_fin)
      if (filterDate) {
        result = result.filter((order) => {
          const orderDate = extractOrderFechaFin(order);
          return orderDate === filterDate;
        });
      }

      // Filtro por texto de búsqueda
      const q = searchTerm.trim().toLowerCase();
      if (q) {
        result = result.filter((order) => {
          const code = String(order.code || "").toLowerCase();
          const desc = String(order?.info?.Descripcion || "").toLowerCase();
          const unit = String(order?.info?.["N Unidad"] || "").toLowerCase();
          const mant = String(order?.info?.asignado_a_name || "").toLowerCase();
          return (
            code.includes(q) ||
            desc.includes(q) ||
            unit.includes(q) ||
            mant.includes(q)
          );
        });
      }

      return result;
    },
    [searchTerm, filterDate],
  );

  // Listas filtradas de órdenes pendientes
  const filteredNoComments = useMemo(
    () => applyFilters(pendingClassified.withoutComments),
    [applyFilters, pendingClassified.withoutComments],
  );

  const filteredWithComments = useMemo(
    () => applyFilters(pendingClassified.withComments),
    [applyFilters, pendingClassified.withComments],
  );

  // 4. Agrupación de órdenes con comentarios/observaciones idénticos por fecha de ejecución y mantenedor
  const groupedCommentsData = useMemo(() => {
    const groupsMap = new Map();

    filteredWithComments.forEach((order) => {
      const fechaKey = extractOrderFechaFin(order) || "sin-fecha";
      const fechaDisplay = formatExecutionDate(order?.info?.fecha_fin);

      const mantCode = String(
        order?.info?.asignado_a ||
        order?.info?.checkListDict?.meta?.mantenedor_code ||
        "",
      ).trim();
      const mantName = String(
        order?.info?.asignado_a_name ||
        order?.info?.checkListDict?.meta?.mantenedor_name ||
        (mantCode ? `Mantenedor ${mantCode}` : "Sin mantenedor"),
      ).trim();
      const mantKey = (mantCode || mantName).toLowerCase();

      const commentsSig = getOrderCommentsSignature(order);
      const groupKey = `${fechaKey}___${mantKey}___${commentsSig}`;

      if (!groupsMap.has(groupKey)) {
        groupsMap.set(groupKey, {
          id: groupKey,
          fechaKey,
          fechaDisplay,
          maintainerCode: mantCode,
          maintainerName: mantName,
          commentsSignature: commentsSig,
          commentsList: order.commentsList || extractOrderComments(order),
          orders: [],
        });
      }

      groupsMap.get(groupKey).orders.push(order);
    });

    const identicalGroups = [];
    const singleOrders = [];

    groupsMap.forEach((group) => {
      if (group.orders.length > 1) {
        identicalGroups.push(group);
      } else {
        singleOrders.push(group.orders[0]);
      }
    });

    return { identicalGroups, singleOrders };
  }, [filteredWithComments]);

  const filteredNoChecklist = useMemo(
    () => applyFilters(noChecklistOrders),
    [applyFilters, noChecklistOrders],
  );

  const filteredApproved = useMemo(
    () => applyFilters(approvedOrders),
    [applyFilters, approvedOrders],
  );

  const filteredAnnulled = useMemo(
    () => applyFilters(annulledOrders),
    [applyFilters, annulledOrders],
  );

  const filteredExpired = useMemo(
    () => applyFilters(expiredOrders),
    [applyFilters, expiredOrders],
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

  // Apertura de modal individual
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
        err?.message || "No se pudo guardar el checklist de la orden.",
      );
    } finally {
      setSavingChecklist(false);
    }
  };

  // Apertura y ejecución de revisión por lote
  const selectedBatchOrders = useMemo(() => {
    if (activeTab === "no_checklist") {
      return filteredNoChecklist.filter((o) => selectedBatchCodes.has(o.code));
    }
    return pendingOrders.filter((o) => selectedBatchCodes.has(o.code));
  }, [activeTab, filteredNoChecklist, pendingOrders, selectedBatchCodes]);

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
    setBatchNote("");
    setBatchModalOpen(true);
  };

  const handleExecuteBatchChecklist = async () => {
    if (selectedBatchOrders.length === 0 || !user) return;

    setBatchProcessing(true);
    setBatchMessage(null);
    const total = selectedBatchOrders.length;
    setBatchProgress({ current: 0, total });

    const batchItems = selectedBatchOrders.map((order) => ({
      code: order.code,
      existingOrder: order,
      checklistData: buildBatchSignedChecklist(order, user, batchNote),
    }));

    try {
      const { successful, failed } = await saveBatchOrderChecklists(
        batchItems,
        ({ current }) => {
          setBatchProgress({ current, total });
        },
        6,
      );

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

      setBatchMessage({
        type: failedCount === 0 ? "success" : "warning",
        text:
          failedCount === 0
            ? `¡Éxito! Se revisaron y aprobaron ${successCount} órdenes por lote correctamente.`
            : `Proceso completado: ${successCount} órdenes aprobadas, ${failedCount} con error.`,
      });
    } catch (err) {
      console.error("Error en ejecución de checklist por lote:", err);
      setBatchMessage({
        type: "warning",
        text: "Ocurrió un error inesperado al procesar el lote de checklists.",
      });
    } finally {
      setBatchProcessing(false);
    }
  };

  // Manejo de despliegue y selección de conjuntos de órdenes
  const toggleExpandGroup = (groupId) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const toggleSelectGroup = (group) => {
    setSelectedBatchCodes((prev) => {
      const next = new Set(prev);
      const allSelected = group.orders.every((o) => next.has(o.code));
      if (allSelected) {
        group.orders.forEach((o) => next.delete(o.code));
      } else {
        group.orders.forEach((o) => next.add(o.code));
      }
      return next;
    });
  };

  // Revisar y aprobar formalmente un conjunto completo de órdenes con un solo clic
  const handleApproveGroup = async (group) => {
    if (!user || !group || !Array.isArray(group.orders) || group.orders.length === 0) return;

    setGroupProcessingId(group.id);
    setBatchMessage(null);

    const batchItems = group.orders.map((order) => ({
      code: order.code,
      existingOrder: order,
      checklistData: buildBatchSignedChecklist(order, user, ""),
    }));

    try {
      const { successful, failed } = await saveBatchOrderChecklists(
        batchItems,
        undefined,
        6,
      );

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

      // Desmarcar órdenes aprobadas de la selección de lote
      setSelectedBatchCodes((prev) => {
        const next = new Set(prev);
        group.orders.forEach((o) => next.delete(o.code));
        return next;
      });

      setBatchMessage({
        type: failedCount === 0 ? "success" : "warning",
        text:
          failedCount === 0
            ? `¡Éxito! Se revisó y aprobó el conjunto de ${successCount} órdenes (${group.maintainerName} - ${group.fechaDisplay}) con un solo clic.`
            : `Conjunto procesado: ${successCount} órdenes aprobadas, ${failedCount} con error.`,
      });
    } catch (err) {
      console.error("Error al aprobar conjunto de órdenes:", err);
      setBatchMessage({
        type: "warning",
        text: "Ocurrió un error inesperado al procesar la revisión del conjunto.",
      });
    } finally {
      setGroupProcessingId(null);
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

  if (!user) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-center shadow-xs">
        <p className="text-sm font-medium text-slate-700">
          Debes iniciar sesión como supervisor para revisar órdenes.
        </p>
      </div>
    );
  }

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
            className="text-xs font-medium hover:underline opacity-80"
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

      {/* Pestañas de Estado (Separación por estado != 0|1) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-2">
        <nav className="flex flex-wrap gap-2" aria-label="Estados">
          {/* Tab 1: Pendientes de Revisión (Estado 2 sin firma) */}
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
            <span>Pendientes de Revisión</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${activeTab === "pending"
                ? "bg-white text-indigo-700"
                : "bg-indigo-100 text-indigo-800"
                }`}
            >
              {pendingOrders.length}
            </span>
          </button>

          {/* Tab 2: Completadas sin CheckList (Estado 2 sin checklist) */}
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
            >
              {filteredNoChecklist.length}
            </span>
            {filteredNoChecklist.length > 0 && activeTab !== "no_checklist" && (
              <span
                className="h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white animate-pulse"
                title={`${filteredNoChecklist.length} órdenes completadas sin checklist`}
              />
            )}
          </button>

          {/* Tab 3: Aprobadas / Firmadas (Estado 2 firmado) */}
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
            <span>Aprobadas / Firmadas</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${activeTab === "approved"
                ? "bg-white text-emerald-700"
                : "bg-emerald-100 text-emerald-800"
                }`}
            >
              {approvedOrders.length}
            </span>
          </button>

          {/* Tab 4: Anuladas (Estado 3) */}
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
            >
              {annulledOrders.length}
            </span>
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
            >
              {expiredOrders.length}
            </span>
          </button>
        </nav>

        {/* Filtros: Fecha de Ejecución (fecha_fin) y Búsqueda rápida */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Filtro por Fecha de Ejecución */}
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs shadow-2xs">
            <label htmlFor="filter-fecha-fin" className="text-slate-500 font-medium whitespace-nowrap">
              F. Ejecución:
            </label>
            <input
              id="filter-fecha-fin"
              type="date"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              className="text-xs text-slate-800 bg-transparent focus:outline-none cursor-pointer"
            />
            {filterDate && (
              <button
                type="button"
                onClick={() => setFilterDate("")}
                title="Limpiar fecha de ejecución"
                className="rounded-full bg-slate-100 px-1 text-slate-400 hover:bg-slate-200 hover:text-slate-600 transition font-bold"
              >
                ✕
              </button>
            )}
          </div>

          {/* Búsqueda rápida */}
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <input
              type="text"
              placeholder="Buscar orden, unidad, mantenedor..."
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
          {/* Botón Refrescar */}
          <button
            type="button"
            className="inline-flex items-center gap-2 rounded-lg border border-green-500/20 bg-green-500/10 px-3 py-1.5 text-xs font-medium text-green-600 shadow-2xs transition hover:bg-green-500 hover:text-white active:scale-95 disabled:opacity-50 cursor-pointer"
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

      {/* ============================================================== */}
      {/* VISTA 1: ÓRDENES PENDIENTES DE REVISIÓN (ESTADO 2 SIN FIRMA) */}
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
                <span>Total Pendientes</span>
                <span className="text-base font-bold text-slate-900">
                  {pendingOrders.length}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Listas para revisión de checklist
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
                  {pendingClassified.withoutComments.length}
                </span>
              </div>
              <p className="mt-1 text-xs text-emerald-800">
                Aprobación recomendada por lote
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
                  {pendingClassified.withComments.length}
                </span>
              </div>
              <p className="mt-1 text-xs text-amber-800">
                Requieren revisión individual detallada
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
                  className="w-full rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 active:scale-95 disabled:bg-slate-300 disabled:cursor-not-allowed"
                >
                  Revisar lote ({selectedBatchCodes.size})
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
                className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
              >
                <span>Seleccionar todas sin comentarios</span>
                <span className="rounded-full bg-emerald-200 px-1.5 py-0.2 text-[10px]">
                  {filteredNoComments.length}
                </span>
              </button>

              <button
                type="button"
                onClick={handleSelectAllPending}
                disabled={filteredNoComments.length + filteredWithComments.length === 0}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                Seleccionar todas ({filteredNoComments.length + filteredWithComments.length})
              </button>

              {selectedBatchCodes.size > 0 && (
                <button
                  type="button"
                  onClick={handleClearBatchSelection}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-slate-600 hover:text-slate-900"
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
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 font-bold text-white shadow-xs transition hover:bg-emerald-700 active:scale-95"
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
                Revisar checklist completo por lote ({selectedBatchCodes.size})
              </button>
            )}
          </div>

          {/* Lista de Órdenes: Si el filtro es "all", se muestran en 2 secciones visuales claras */}
          {pendingOrders.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-xs">
              No hay órdenes completadas pendientes de revisión en este momento.
            </div>
          ) : (
            <div className="space-y-8">
              {/* SECCIÓN 1: ÓRDENES SIN COMENTARIOS */}
              {(commentFilter === "all" || commentFilter === "no_comments") && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">
                        Órdenes Sin Comentarios (Aprobación Rápida)
                      </h3>
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                        {filteredNoComments.length}
                      </span>
                    </div>
                    {filteredNoComments.length > 0 && (
                      <button
                        type="button"
                        onClick={handleSelectAllNoComments}
                        className="text-xs font-medium text-emerald-700 hover:underline"
                      >
                        Marcar todas para lote
                      </button>
                    )}
                  </div>

                  {filteredNoComments.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                      No hay órdenes sin comentarios que coincidan con la búsqueda.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-3">
                      {filteredNoComments.map((order) => {
                        const isSelected = selectedBatchCodes.has(order.code);
                        const isExpanded = expandedCards.has(order.code);
                        const chkStats = getChecklistSummary(order);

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
                                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200">
                                      Sin comentarios
                                    </span>
                                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                      Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                    </span>
                                  </div>
                                  <p className="mt-1 text-xs text-slate-600 line-clamp-2">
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
                                    {order?.info?.fecha_fin && (
                                      <span>
                                        F. Ejecución:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(order.info.fecha_fin)}
                                        </strong>
                                      </span>
                                    )}
                                    <span>
                                      Frecuencia:{" "}
                                      <strong className="text-slate-700">
                                        {getFrequencyLabel(order)}
                                      </strong>
                                    </span>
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
                                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                >
                                  {isExpanded ? "Ocultar" : "Detalles"}
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleOpenIndividualChecklist(order)
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 active:scale-95"
                                >
                                  Revisar checklist completo
                                </button>
                              </div>
                            </div>

                            {/* Acordeón de Detalles Desplegable */}
                            {isExpanded && (
                              <div className="border-t border-slate-100 bg-slate-50/60 p-4 space-y-3">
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
                <section className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">
                        Órdenes Con Comentarios / Observaciones
                      </h3>
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                        {filteredWithComments.length}
                      </span>
                      {groupedCommentsData.identicalGroups.length > 0 && (
                        <span className="rounded-full bg-amber-500/10 border border-amber-500/30 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                          {groupedCommentsData.identicalGroups.length}{" "}
                          {groupedCommentsData.identicalGroups.length === 1
                            ? "conjunto agrupado"
                            : "conjuntos agrupados"}
                        </span>
                      )}
                    </div>
                  </div>

                  {filteredWithComments.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                      No hay órdenes con comentarios que coincidan con la búsqueda.
                    </p>
                  ) : (
                    <div className="space-y-6">
                      {/* 1. CONJUNTOS DE ÓRDENES CON OBSERVACIONES IDÉNTICAS */}
                      {groupedCommentsData.identicalGroups.length > 0 && (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                            <span className="flex items-center gap-1.5 text-amber-900 font-bold">
                              <span>⚡</span>
                              <span>
                                Conjuntos con observaciones idénticas ({groupedCommentsData.identicalGroups.length}):
                              </span>
                            </span>
                            <span className="text-[11px] text-slate-500">
                              Misma fecha de ejecución, mismo mantenedor y observaciones idénticas
                            </span>
                          </div>

                          <div className="grid grid-cols-1 gap-4">
                            {groupedCommentsData.identicalGroups.map((group) => {
                              const isGroupExpanded = expandedGroups.has(group.id);
                              const isProcessingThisGroup = groupProcessingId === group.id;
                              const isAllSelected = group.orders.every((o) =>
                                selectedBatchCodes.has(o.code),
                              );
                              const isSomeSelected =
                                !isAllSelected &&
                                group.orders.some((o) => selectedBatchCodes.has(o.code));
                              const sampleChkStats = getChecklistSummary(group.orders[0]);

                              return (
                                <div
                                  key={`group-${group.id}`}
                                  className="rounded-2xl border-2 border-amber-300 bg-gradient-to-br from-amber-50/40 via-white to-amber-50/20 p-5 shadow-xs transition hover:border-amber-400"
                                >
                                  {/* Encabezado del Conjunto */}
                                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                                    <div className="flex items-start gap-3">
                                      <input
                                        type="checkbox"
                                        checked={isAllSelected}
                                        ref={(el) => {
                                          if (el) el.indeterminate = isSomeSelected;
                                        }}
                                        onChange={() => toggleSelectGroup(group)}
                                        title="Seleccionar todas las órdenes de este conjunto para revisión por lote"
                                        className="mt-1 h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 cursor-pointer"
                                      />
                                      <div>
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="rounded-full bg-amber-500 px-2.5 py-0.5 text-xs font-bold text-white shadow-2xs">
                                            Conjunto ({group.orders.length} órdenes)
                                          </span>
                                          <span className="font-bold text-slate-900 text-sm">
                                            {group.maintainerName}
                                          </span>
                                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                            📅 F. Ejecución: {group.fechaDisplay}
                                          </span>
                                          {sampleChkStats && (
                                            <span className="text-[11px] text-slate-500">
                                              Checklist:{" "}
                                              <span className="font-semibold text-emerald-600">
                                                ✓ {sampleChkStats.si} Sí
                                              </span>{" "}
                                              {sampleChkStats.no > 0 && (
                                                <span className="font-bold text-rose-600">
                                                  • {sampleChkStats.no} No
                                                </span>
                                              )}
                                            </span>
                                          )}
                                        </div>

                                        <p className="mt-1 text-xs text-slate-600">
                                          {group.orders.length} órdenes de trabajo ejecutadas en la misma fecha con observaciones idénticas registradas.
                                        </p>
                                      </div>
                                    </div>

                                    {/* Acciones del Conjunto: Revisión en 1 solo clic */}
                                    <div className="flex flex-wrap items-center gap-2 self-end lg:self-center">
                                      <button
                                        type="button"
                                        onClick={() => toggleExpandGroup(group.id)}
                                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition cursor-pointer"
                                      >
                                        {isGroupExpanded
                                          ? "Ocultar órdenes"
                                          : `Ver ${group.orders.length} órdenes`}
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleOpenIndividualChecklist(group.orders[0])
                                        }
                                        className="rounded-lg border border-indigo-200 bg-indigo-50/80 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 transition cursor-pointer"
                                        title="Inspeccionar el checklist completo de este conjunto"
                                      >
                                        Inspeccionar checklist
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() => handleApproveGroup(group)}
                                        disabled={isProcessingThisGroup}
                                        className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 active:scale-95 disabled:opacity-50 transition cursor-pointer"
                                        title="Revisar y firmar todas las órdenes de este conjunto con un solo clic"
                                      >
                                        {isProcessingThisGroup ? (
                                          <>
                                            <svg
                                              className="h-4 w-4 animate-spin"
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
                                            <span>Aprobando conjunto...</span>
                                          </>
                                        ) : (
                                          <>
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
                                                d="M5 13l4 4L19 7"
                                              />
                                            </svg>
                                            <span>
                                              Revisar y Aprobar Conjunto ({group.orders.length})
                                            </span>
                                          </>
                                        )}
                                      </button>
                                    </div>
                                  </div>

                                  {/* Resumen de Observaciones Compartidas */}
                                  <div className="mt-3 rounded-xl border border-amber-200/80 bg-white/95 p-3 shadow-2xs">
                                    <div className="flex items-center justify-between text-[11px] font-bold text-amber-900 mb-2">
                                      <span className="flex items-center gap-1.5">
                                        <span>📋</span>
                                        <span>
                                          Comentarios / Observaciones idénticos registrados ({group.commentsList.length}):
                                        </span>
                                      </span>
                                      <span className="text-[10px] text-amber-700 font-medium">
                                        Compartido en las {group.orders.length} órdenes
                                      </span>
                                    </div>
                                    <div className="space-y-1.5">
                                      {group.commentsList.map((comm, cIdx) => (
                                        <div
                                          key={cIdx}
                                          className="text-xs text-amber-950 flex items-start gap-2 rounded-md bg-amber-50/60 p-2 border border-amber-100"
                                        >
                                          <span className="font-semibold text-amber-800 text-[11px] whitespace-nowrap">
                                            [{comm.badge}]:
                                          </span>
                                          <span className="italic font-medium">
                                            "{comm.text}"
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>

                                  {/* Chips de Órdenes Incluidas en el Conjunto */}
                                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                                    <span className="font-semibold text-slate-500 text-[11px]">
                                      Órdenes incluidas:
                                    </span>
                                    {group.orders.map((ord) => (
                                      <span
                                        key={ord.code}
                                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-700 shadow-2xs"
                                      >
                                        <strong className="text-slate-900">#{ord.code}</strong>
                                        <span className="text-slate-500">
                                          ({ord?.info?.["N Unidad"] || "N/A"})
                                        </span>
                                      </span>
                                    ))}
                                  </div>

                                  {/* Acordeón Desplegable con Tarjetas de Órdenes */}
                                  {isGroupExpanded && (
                                    <div className="mt-4 pt-4 border-t border-amber-200/80 space-y-3">
                                      <h5 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                                        Detalle individual de órdenes en este conjunto:
                                      </h5>
                                      <div className="grid grid-cols-1 gap-2.5">
                                        {group.orders.map((order) => {
                                          const isOrderExpanded = expandedCards.has(order.code);
                                          const isSelected = selectedBatchCodes.has(order.code);
                                          return (
                                            <div
                                              key={`group-order-${order.code}`}
                                              className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs"
                                            >
                                              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                                                <div className="flex flex-wrap items-center gap-2">
                                                  <input
                                                    type="checkbox"
                                                    checked={isSelected}
                                                    onChange={() => toggleSelectBatch(order.code)}
                                                    className="h-3.5 w-3.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500 cursor-pointer"
                                                  />
                                                  <span className="font-bold text-slate-900 text-xs">
                                                    Orden #{order.code}
                                                  </span>
                                                  <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 font-medium">
                                                    Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                                  </span>
                                                  <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 font-medium">
                                                    Frecuencia: {getFrequencyLabel(order)}
                                                  </span>
                                                  <span className="text-[11px] text-slate-600 line-clamp-1 max-w-sm">
                                                    {order?.info?.Descripcion || "Sin descripción"}
                                                  </span>
                                                </div>
                                                <div className="flex items-center gap-2 self-end sm:self-center">
                                                  <button
                                                    type="button"
                                                    onClick={() => toggleExpand(order.code)}
                                                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-100"
                                                  >
                                                    {isOrderExpanded ? "Ocultar tareas" : "Ver tareas"}
                                                  </button>
                                                  <button
                                                    type="button"
                                                    onClick={() =>
                                                      handleOpenIndividualChecklist(order)
                                                    }
                                                    className="rounded-md bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                                                  >
                                                    Revisar individual
                                                  </button>
                                                </div>
                                              </div>

                                              {isOrderExpanded && (
                                                <div className="mt-2.5 pt-2 border-t border-slate-100 text-xs space-y-1.5">
                                                  <span className="font-semibold text-slate-600 text-[11px]">
                                                    Tareas ({Array.isArray(order?.tasks?.data) ? order.tasks.data.length : 0}):
                                                  </span>
                                                  {Array.isArray(order?.tasks?.data) &&
                                                    order.tasks.data.map((task, tIdx) => (
                                                      <div
                                                        key={tIdx}
                                                        className="flex items-center justify-between rounded-md bg-slate-50 px-2.5 py-1 text-[11px]"
                                                      >
                                                        <span className="text-slate-700">
                                                          Tarea {tIdx + 1}:{" "}
                                                          {task?.Descripcion || "Sin título"}
                                                        </span>
                                                        <span className="text-emerald-700 font-medium">
                                                          {getTaskStatusLabel(task?.status)}
                                                        </span>
                                                      </div>
                                                    ))}
                                                </div>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* 2. ÓRDENES CON OBSERVACIONES INDIVIDUALES (NO AGRUPADAS) */}
                      {groupedCommentsData.singleOrders.length > 0 && (
                        <div className="space-y-3">
                          {groupedCommentsData.identicalGroups.length > 0 && (
                            <div className="pt-2 border-t border-slate-200">
                              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                                Órdenes con Observaciones Individuales ({groupedCommentsData.singleOrders.length}):
                              </h4>
                            </div>
                          )}

                          <div className="grid grid-cols-1 gap-3">
                            {groupedCommentsData.singleOrders.map((order) => {
                              const isSelected = selectedBatchCodes.has(order.code);
                              const isExpanded = expandedCards.has(order.code);
                              const chkStats = getChecklistSummary(order);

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
                                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 border border-amber-300">
                                            {order.commentsList.length}{" "}
                                            {order.commentsList.length === 1
                                              ? "comentario"
                                              : "comentarios"}
                                          </span>
                                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                            Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                          </span>
                                        </div>
                                        <p className="mt-1 text-xs text-slate-600">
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
                                          {order?.info?.fecha_fin && (
                                            <span>
                                              F. Ejecución:{" "}
                                              <strong className="text-slate-700">
                                                {formatExecutionDate(order.info.fecha_fin)}
                                              </strong>
                                            </span>
                                          )}
                                          <span>
                                            Frecuencia:{" "}
                                            <strong className="text-slate-700">
                                              {getFrequencyLabel(order)}
                                            </strong>
                                          </span>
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
                                            Observaciones registradas por el mantenedor:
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
                                        className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                      >
                                        {isExpanded ? "Ocultar" : "Detalles"}
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleOpenIndividualChecklist(order)
                                        }
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 active:scale-95"
                                      >
                                        Revisar checklist completo
                                      </button>
                                    </div>
                                  </div>

                                  {/* Acordeón de Detalles Desplegable */}
                                  {isExpanded && (
                                    <div className="border-t border-amber-100 bg-white p-4 space-y-3">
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
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* VISTA 2: ÓRDENES COMPLETADAS SIN CHECKLIST */}
      {/* ============================================================== */}
      {activeTab === "no_checklist" && (
        <div className="space-y-6">
          {/* Tarjeta Informativa / Encabezado */}
          <div className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between shadow-xs">
            <div>
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500 font-black text-white text-sm shadow-2xs">
                  {"{}"}
                </span>
                <div>
                  <h3 className="font-bold text-amber-900 text-sm">
                    Órdenes Completadas sin CheckList
                  </h3>
                  <p className="text-amber-800 text-[11px]">
                    Órdenes marcadas como completadas que no registran respuestas de CheckList, cuya fecha de ejecución no corresponde al día de hoy.
                  </p>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-amber-200 px-3 py-1 text-xs font-bold text-amber-900 border border-amber-300">
                {filteredNoChecklist.length} {filteredNoChecklist.length === 1 ? "orden" : "órdenes"}
              </span>
            </div>
          </div>

          {/* Barra de Herramientas de Selección por Lote */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-700">Selección:</span>
              <button
                type="button"
                onClick={() => {
                  setSelectedBatchCodes((prev) => {
                    const next = new Set(prev);
                    filteredNoChecklist.forEach((o) => next.add(o.code));
                    return next;
                  });
                }}
                disabled={filteredNoChecklist.length === 0}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                Seleccionar todas ({filteredNoChecklist.length})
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
                Revisar y generar checklist por lote ({selectedBatchCodes.size})
              </button>
            )}
          </div>

          {/* Lista de Órdenes */}
          {filteredNoChecklist.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-xs">
              No hay órdenes completadas sin checklist en este momento.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {filteredNoChecklist.map((order) => {
                const isSelected = selectedBatchCodes.has(order.code);
                const isExpanded = expandedCards.has(order.code);
                const tasks = Array.isArray(order?.tasks?.data)
                  ? order.tasks.data
                  : Array.isArray(order?.tasks)
                    ? order.tasks
                    : [];
                const completedTasksCount = tasks.filter(
                  (t) => Number(t?.status) === 2,
                ).length;

                return (
                  <div
                    key={`no-chk-${order.code}`}
                    className={`rounded-xl border transition ${isSelected
                      ? "border-amber-500 bg-amber-50/20 shadow-sm"
                      : "border-amber-200 bg-white hover:border-amber-300"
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
                            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900 border border-amber-300 flex items-center gap-1">
                              <span className="size-1.5 rounded-full bg-amber-500 animate-pulse" />
                              Completada sin CheckList
                            </span>
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-600 border border-slate-200">
                              {"{}"} Vacío
                            </span>
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                              Unidad: {order?.info?.["N Unidad"] || "N/A"}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-slate-700">
                            {order?.info?.Descripcion || order?.info?.Parte || "Sin descripción"}
                          </p>

                          <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                            <span>
                              Mantenedor:{" "}
                              <strong className="text-slate-700">
                                {order?.info?.asignado_a_name ||
                                  (order?.info?.asignado_a ? `Mantenedor #${order.info.asignado_a}` : "Sin asignar")}
                              </strong>
                            </span>
                            {order?.info?.["F inicial"] && (
                              <span>
                                F. Inicial:{" "}
                                <strong className="text-slate-700">
                                  {formatExecutionDate(order.info["F inicial"])}
                                </strong>
                              </span>
                            )}
                            {order?.info?.fecha_fin && (
                              <span>
                                F. Ejecución:{" "}
                                <strong className="text-slate-700">
                                  {formatExecutionDate(order.info.fecha_fin)}
                                </strong>
                              </span>
                            )}
                            <span>
                              Frecuencia:{" "}
                              <strong className="text-slate-700">
                                {getFrequencyLabel(order)}
                              </strong>
                            </span>
                            {tasks.length > 0 && (
                              <span>
                                Tareas:{" "}
                                <strong className="text-slate-700">
                                  {completedTasksCount}/{tasks.length} listas
                                </strong>
                              </span>
                            )}
                          </div>

                          {/* Alerta contextual */}
                          <div className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50/80 p-2.5 text-xs text-amber-900">
                            <span className="font-semibold">Atención:</span> Esta orden está finalizada pero no tiene respuestas de CheckList registradas. Puedes revisarla y generar el checklist formalmente con tu firma.
                          </div>
                        </div>
                      </div>

                      {/* Acciones */}
                      <div className="flex items-center gap-2 self-end sm:self-start">
                        {tasks.length > 0 && (
                          <button
                            type="button"
                            onClick={() => toggleExpand(order.code)}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            {isExpanded ? "Ocultar tareas" : `Tareas (${tasks.length})`}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleOpenIndividualChecklist(order)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-amber-700 active:scale-95 cursor-pointer"
                        >
                          <svg
                            className="h-3.5 w-3.5"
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
                          Completar / Revisar CheckList
                        </button>
                      </div>
                    </div>

                    {/* Desglose de Tareas si está expandido */}
                    {isExpanded && tasks.length > 0 && (
                      <div className="border-t border-amber-100 bg-slate-50/50 p-4">
                        <div className="text-xs font-bold text-slate-700 mb-2">
                          Tareas de la orden:
                        </div>
                        <div className="space-y-1.5">
                          {tasks.map((task, tIdx) => (
                            <div
                              key={tIdx}
                              className="flex items-center justify-between rounded-lg border border-slate-200 bg-white p-2.5 text-xs"
                            >
                              <div>
                                <span className="font-semibold text-slate-800">
                                  {task?.Descripcion || `Tarea #${tIdx + 1}`}
                                </span>
                                {task?.obs_assigned_to && (
                                  <div className="mt-0.5 text-slate-500 italic">
                                    Obs: "{task.obs_assigned_to}"
                                  </div>
                                )}
                              </div>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${Number(task?.status) === 2
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-slate-100 text-slate-600"
                                  }`}
                              >
                                {getTaskStatusLabel(task?.status)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* VISTA 3: ÓRDENES APROBADAS / FIRMADAS (HISTORIAL) */}
      {/* ============================================================== */}
      {activeTab === "approved" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Órdenes Aprobadas y Firmadas por Supervisor
              </h3>
              <p className="text-xs text-slate-500">
                Órdenes de tu especialidad que ya cuentan con aprobación formal.
              </p>
            </div>
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
              {filteredApproved.length}
            </span>
          </div>

          {filteredApproved.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              No hay órdenes aprobadas en el registro actual.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredApproved.map((order) => {
                const sup = order?.info?.checkListDict?.supervisor;
                return (
                  <div
                    key={`appr-${order.code}`}
                    className="flex flex-col gap-2 rounded-xl border border-emerald-100 bg-white p-4 text-xs shadow-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">
                          Orden #{order.code}
                        </span>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                          ✓ Aprobada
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
                          Mantenedor: {order?.info?.asignado_a_name || "N/A"}
                        </span>
                        {order?.info?.fecha_fin && (
                          <span>
                            F. Ejecución: {formatExecutionDate(order.info.fecha_fin)}
                          </span>
                        )}
                        <span>
                          Frecuencia:{" "}
                          <strong className="text-slate-700">
                            {getFrequencyLabel(order)}
                          </strong>
                        </span>
                      </div>
                    </div>
                    <div className="rounded-lg bg-emerald-50 p-2 text-right text-[11px] text-emerald-900">
                      <div>
                        Firmado por: <strong>{sup?.nombre || "Supervisor"}</strong>
                      </div>
                      <div className="text-emerald-700">
                        Fecha: {sup?.fecha || "N/A"}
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
      {/* VISTA 3: ÓRDENES ANULADAS (ESTADO 3) */}
      {/* ============================================================== */}
      {activeTab === "annulled" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Órdenes Anuladas
              </h3>
              <p className="text-xs text-slate-500">
                Órdenes canceladas con su respectiva justificación.
              </p>
            </div>
            <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-800">
              {filteredAnnulled.length}
            </span>
          </div>

          {filteredAnnulled.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              No hay órdenes anuladas en tu especialidad.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredAnnulled.map((order) => {
                const obsAnulada = order?.info?.obs_anulada;
                const motivo = Array.isArray(obsAnulada)
                  ? obsAnulada.join(" - ")
                  : String(obsAnulada || "Sin motivo registrado");

                return (
                  <div
                    key={`annulled-${order.code}`}
                    className="flex flex-col gap-2 rounded-xl border border-rose-200 bg-white p-4 text-xs shadow-xs"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">
                          Orden #{order.code}
                        </span>
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-800">
                          Anulada
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-slate-500">
                        {order?.info?.fecha_fin && (
                          <span>
                            F. Ejecución: {formatExecutionDate(order.info.fecha_fin)}
                          </span>
                        )}
                        <span>
                          Frecuencia:{" "}
                          <strong className="text-slate-700">
                            {getFrequencyLabel(order)}
                          </strong>
                        </span>
                        <span>
                          Unidad: {order?.info?.["N Unidad"] || "N/A"}
                        </span>
                      </div>
                    </div>
                    <p className="text-slate-700">
                      {order?.info?.Descripcion || "Sin descripción"}
                    </p>
                    <div className="rounded-md bg-rose-50 p-2 text-rose-900">
                      <strong>Motivo de anulación:</strong> {motivo}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* VISTA 4: ÓRDENES VENCIDAS (ESTADO 4) */}
      {/* ============================================================== */}
      {activeTab === "expired" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Órdenes Vencidas
              </h3>
              <p className="text-xs text-slate-500">
                Órdenes expiradas sin aprobación a tiempo.
              </p>
            </div>
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
              {filteredExpired.length}
            </span>
          </div>

          {filteredExpired.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              No hay órdenes vencidas en tu especialidad.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredExpired.map((order) => (
                <div
                  key={`expired-${order.code}`}
                  className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-white p-4 text-xs shadow-xs"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 text-sm">
                        Orden #{order.code}
                      </span>
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        Vencida
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-slate-500">
                      {order?.info?.fecha_fin && (
                        <span>
                          F. Ejecución: {formatExecutionDate(order.info.fecha_fin)}
                        </span>
                      )}
                      <span>
                        Frecuencia:{" "}
                        <strong className="text-slate-700">
                          {getFrequencyLabel(order)}
                        </strong>
                      </span>
                      <span>
                        Unidad: {order?.info?.["N Unidad"] || "N/A"}
                      </span>
                    </div>
                  </div>
                  <p className="text-slate-700">
                    {order?.info?.Descripcion || "Sin descripción"}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL 1: REVISIÓN DE CHECKLIST POR LOTE */}
      {/* ============================================================== */}
      {batchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 p-4 backdrop-blur-xs">
          <div className="flex w-full max-w-2xl max-h-[92vh] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            {/* Cabecera del Modal */}
            <header className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-6 py-4">
              <div>
                <h4 className="text-lg font-bold text-slate-900">
                  Revisar Checklist Completo por Lote
                </h4>
                <p className="text-xs text-slate-600">
                  Aprobación y firma simultánea de {selectedBatchOrders.length}{" "}
                  órdenes seleccionadas.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !batchProcessing && setBatchModalOpen(false)}
                disabled={batchProcessing}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
              >
                ✕
              </button>
            </header>

            {/* Contenido del Modal */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {/* Alerta si hay órdenes con comentarios */}
              {batchCountWithComments > 0 ? (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900">
                  <div className="flex items-center gap-2 font-bold text-amber-950">
                    <span>Atención:</span>
                    <span>
                      Has incluido {batchCountWithComments} órdenes con
                      comentarios u observaciones.
                    </span>
                  </div>
                  <p className="mt-1">
                    Se recomienda verificar que dichas observaciones no impidan
                    la puesta en marcha antes de aprobarlas por lote.
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900">
                  <div className="font-bold flex items-center gap-1.5 text-emerald-950">
                    <span>✓ Órdenes 100% de rutina:</span>
                  </div>
                  <p className="mt-1">
                    Todas las {selectedBatchOrders.length} órdenes seleccionadas
                    están sin comentarios ni observaciones negativas.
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
                    return (
                      <div
                        key={o.code}
                        className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-xs border border-slate-100 shadow-2xs"
                      >
                        <div>
                          <span className="font-bold text-slate-800">
                            Orden #{o.code}
                          </span>{" "}
                          <span className="text-slate-500">
                            - {o?.info?.["N Unidad"] || "Sin unidad"}
                          </span>
                          <span className="text-slate-400 ml-2">
                            ({o?.info?.asignado_a_name || "N/A"})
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

              {/* Protocolo de Verificación Validado */}
              <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-4 text-xs text-indigo-950 space-y-1.5">
                <span className="font-bold">
                  Declaración de Validación del Supervisor:
                </span>
                <p className="text-[11px] text-slate-600">
                  Al confirmar la firma, se registrará formalmente la aprobación
                  del supervisor para cada orden, certificando que los trabajos
                  concluyeron de acuerdo con las normativas de mantención y
                  seguridad (herramientas e insumos retirados, protecciones
                  puestas, áreas limpias, lockout retirado y equipo probado).
                </p>
              </div>

              {/* Datos de Firma de Supervisor */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <span className="text-slate-500 block">Supervisor:</span>
                    <strong className="text-slate-800">{user.name}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Firma / Código:</span>
                    <strong className="text-slate-800">{user.code}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Fecha de Revisión:</span>
                    <strong className="text-slate-800">{formatChileISODate()}</strong>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="batch-note"
                    className="block text-slate-700 font-medium mb-1"
                  >
                    Observación general del supervisor para el lote (opcional):
                  </label>
                  <input
                    id="batch-note"
                    type="text"
                    placeholder="Ej: Aprobadas por lote conforme a revisión en terreno"
                    value={batchNote}
                    onChange={(e) => setBatchNote(e.target.value)}
                    disabled={batchProcessing}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {/* Barra de Progreso durante ejecución */}
              {batchProcessing && (
                <div className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50 p-4">
                  <div className="flex items-center justify-between text-xs font-semibold text-indigo-900">
                    <span>Firmando y actualizando órdenes...</span>
                    <span>
                      {batchProgress.current} de {batchProgress.total}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-indigo-200">
                    <div
                      className="h-full bg-indigo-600 transition-all duration-200"
                      style={{
                        width: `${(batchProgress.current /
                          (batchProgress.total || 1)) *
                          100
                          }%`,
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
                onClick={() => setBatchModalOpen(false)}
                disabled={batchProcessing}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleExecuteBatchChecklist}
                disabled={batchProcessing || selectedBatchOrders.length === 0}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 active:scale-95 disabled:opacity-50"
              >
                {batchProcessing ? (
                  <>
                    <svg
                      className="h-4 w-4 animate-spin"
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
                    Aprobando lote...
                  </>
                ) : (
                  <>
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
                        d="M5 13l4 4L19 7"
                      />
                    </svg>
                    Firmar y Aprobar {selectedBatchOrders.length} Órdenes
                  </>
                )}
              </button>
            </footer>
          </div>
        </div>
      )}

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
