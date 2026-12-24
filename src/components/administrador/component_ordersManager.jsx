/**
 * Vista de Administrador - Revisión y Gestión de Órdenes
 * El Administrador solo revisa órdenes que YA fueron revisadas por los supervisores (1ra aprobación).
 * Permite realizar la aprobación al checklist (guardada en el JSON como una entrada auxiliar "admin"),
 * tanto de forma individual como por lote, para todas las especialidades, con filtros por máquina,
 * especialidad, fecha de ejecución y búsqueda de texto.
 */

import { useMemo, useRef, useState } from "react";
import { useAuth } from "@/Context/AuthContext";
import { useOrdersReview } from "@/hooks/useOrdersReview";
import {
  getOrdersByCodes,
  saveOrderChecklist,
  saveBatchOrderChecklists,
  saveOrderReview,
  saveBatchOrderReviews,
} from "@/utils/APIdb";
import { getSpeciality, getSpecialityName, useSpecialities } from "@/utils/specialities";
import { formatChileISODate } from "@/utils/timezone";
import {
  MACHINES,
  SERVICES,
  matchesMachine,
  matchesService,
  extractOrderWeek,
  formatExecutionDate,
} from "@/utils/orderFilters";
import { extractOrderComments, getReviewSections, hasAdminReview } from "@/utils/orderReview";
import OrderCompletionChecklist from "@/components/OrderCompletionChecklist";
import { ReviewMessage, ReviewToolbar, StatusTabs } from "@/components/revision/ReviewBar";
import { BatchReviewModal, OrderReviewModal } from "@/components/revision/ReviewModals";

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

const getSpecialityLabel = (id) => getSpecialityName(id) || "Sin especialidad";

const getSpecialityBadgeStyle = (id) =>
  getSpeciality(id)?.badge ?? "bg-slate-100 text-slate-700 border-slate-200";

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
 * Construye el objeto de checklist con la aprobación del administrador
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

  // Nueva entrada auxiliar para la aprobación del administrador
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
    admin: adminEntry, // Entrada auxiliar de aprobación
  };
};


const getAdminReview = (order) =>
  order?.info?.revision_admin ||
  order?.info?.checkListDict?.admin ||
  order?.info?.checkListDict?.administrador;

// Textos de la ventana para firmar varias órdenes, según la pestaña.
const KNOWN = "Tu firma deja constancia de que administración las vio. No se pide checklist.";
const BATCH_REVIEW = {
  pending: {
    title: "Aprobar órdenes",
    meaning: "Se agrega tu firma a la que ya puso el supervisor.",
    confirmLabel: "Firmar y aprobar",
    placeholder: "Por ejemplo: conforme",
  },
  no_checklist: {
    title: "Revisar órdenes sin checklist",
    meaning: KNOWN,
    confirmLabel: "Firmar revisión",
    placeholder: "Por ejemplo: se pidió completar el checklist",
  },
  annulled: {
    title: "Revisar órdenes anuladas",
    meaning: KNOWN,
    confirmLabel: "Firmar revisión",
    placeholder: "Por ejemplo: anulación conversada con el supervisor",
  },
  expired: {
    title: "Revisar órdenes vencidas",
    meaning: KNOWN,
    confirmLabel: "Firmar revisión",
    placeholder: "Por ejemplo: reprogramar",
  },
};

// Secciones de cada pestaña. La primera es la que se puede firmar por lote.
const TAB_SECTIONS = {
  pending: { no_comments: "pending:no_comments", has_comments: "pending:has_comments" },
  approved: { all: "approved" },
  awaiting_supervisor: { all: "awaiting_supervisor" },
  no_checklist: { pending: "no_checklist:pending", reviewed: "no_checklist:reviewed" },
  annulled: { pending: "annulled:pending", reviewed: "annulled:reviewed" },
  expired: { pending: "expired:pending", reviewed: "expired:reviewed" },
};

const getBatchSections = (tab) =>
  tab === "pending" ? Object.values(TAB_SECTIONS.pending) : [`${tab}:pending`];

/** Las tareas llegan al abrir la orden: el resumen de la lista no las trae. */
const getEmptyTasksText = (order) =>
  order.resumen && !order.tasks ? "Cargando tareas…" : "No hay tareas listadas en esta orden.";

function LoadMore({ list, total, onLoad }) {
  if (!list?.hasMore) return null;
  return (
    <div className="flex items-center justify-center gap-3 py-2 text-sm text-ink-2">
      <span>
        Mostrando {list.orders.length} de {Math.max(total, list.orders.length)}
      </span>
      <button type="button" onClick={onLoad} disabled={list.loading} className="btn btn-sm">
        {list.loading ? "Cargando…" : "Cargar 50 más"}
      </button>
    </div>
  );
}

export default function OrdersManager() {
  const { user } = useAuth();

  // Navegación por estado principal:
  // "pending" (Revisadas por supervisor, esperando aprobación del admin)
  // "approved" (Con aprobación del admin completada)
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
  const specialities = useSpecialities();
  const [selectSpeciality, setSelectSpeciality] = useState("");
  const [filterWeek, setFilterWeek] = useState("");
  const [filterDate, setFilterDate] = useState("");
  const [searchTerm, setSearchTerm] = useState("");

  // Filtros secundarios de revisión para órdenes anuladas, vencidas y sin checklist: "all" | "pending" | "reviewed"
  const [annulledReviewFilter, setAnnulledReviewFilter] = useState("all");
  const [expiredReviewFilter, setExpiredReviewFilter] = useState("all");
  const [noChecklistReviewFilter, setNoChecklistReviewFilter] = useState("all");

  const secondaryFilter = {
    pending: commentFilter,
    no_checklist: noChecklistReviewFilter,
    annulled: annulledReviewFilter,
    expired: expiredReviewFilter,
  }[activeTab];

  const sections = useMemo(() => {
    const options = TAB_SECTIONS[activeTab];
    return options[secondaryFilter] ? [options[secondaryFilter]] : Object.values(options);
  }, [activeTab, secondaryFilter]);

  const filters = useMemo(
    () => ({
      machine: selectMachine,
      service: selectServices,
      unit: selectUnit,
      speciality: selectSpeciality,
      week: filterWeek,
      date: filterDate,
      search: searchTerm,
    }),
    [selectMachine, selectServices, selectUnit, selectSpeciality, filterWeek, filterDate, searchTerm],
  );

  const { mode, loading, error, counts, options, lists, reload, loadMore, getCodes } =
    useOrdersReview(sections, filters);

  const isReady = sections.every(
    (section) => lists[section] && (!lists[section].loading || lists[section].orders.length),
  );

  // Tareas de las tarjetas que se abrieron, por código de orden
  const [openedTasks, setOpenedTasks] = useState(() => new Map());

  const ordersIn = (section) =>
    lists[section].orders.map((order) =>
      order.resumen ? { ...order, tasks: openedTasks.get(order.code) } : order,
    );
  const countIn = (section) => counts[section] ?? 0;
  const loadMoreIn = (section) => (
    <LoadMore list={lists[section]} total={countIn(section)} onLoad={() => loadMore(section)} />
  );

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
  const [currentSelectedOrder, setCurrentSelectedOrder] = useState(null);
  const [openingCode, setOpeningCode] = useState(null);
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
  const [selectedBatchOrders, setSelectedBatchOrders] = useState([]);
  const [selectingAll, setSelectingAll] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);
  const batchRequest = useRef(0);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchProcessing, setBatchProcessing] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0 });
  const [batchMessage, setBatchMessage] = useState(null);

  const { weeks: availableWeeks } = options;

  const hasMultipleYearsInWeeks = useMemo(() => {
    const years = new Set(availableWeeks.map((w) => w.year).filter(Boolean));
    return years.size > 1;
  }, [availableWeeks]);

  const availableUnits = useMemo(
    () =>
      options.units.filter(
        ({ unit }) => matchesMachine(unit, selectMachine) && matchesService(unit, selectServices),
      ),
    [options.units, selectMachine, selectServices],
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

  // Totales por sección según los filtros activos
  const totals = {
    noComments: countIn("pending:no_comments"),
    withComments: countIn("pending:has_comments"),
    approved: countIn("approved"),
    awaitingSupervisor: countIn("awaiting_supervisor"),
    noChecklistPending: countIn("no_checklist:pending"),
    noChecklistReviewed: countIn("no_checklist:reviewed"),
    annulledPending: countIn("annulled:pending"),
    annulledReviewed: countIn("annulled:reviewed"),
    expiredPending: countIn("expired:pending"),
    expiredReviewed: countIn("expired:reviewed"),
  };
  totals.noChecklist = totals.noChecklistPending + totals.noChecklistReviewed;
  totals.annulled = totals.annulledPending + totals.annulledReviewed;
  totals.expired = totals.expiredPending + totals.expiredReviewed;

  // Con el resumen no se puede ni mostrar todo ni guardar. La orden completa queda
  // además guardada en el equipo, disponible sin conexión.
  const openOrder = async (order) => {
    setOpeningCode(order.code);
    try {
      const [full] = await getOrdersByCodes([order.code]);
      if (!full) throw new Error("La orden no está guardada en este equipo.");
      return full;
    } catch (err) {
      setBatchMessage({
        type: "warning",
        text: `No se pudo abrir la orden ${order.code}. ${err?.message || ""}`,
      });
      return null;
    } finally {
      setOpeningCode(null);
    }
  };

  // Toggle expandir tarjeta
  const setExpanded = (code, isExpanded) => {
    setExpandedCards((prev) => {
      const next = new Set(prev);
      if (isExpanded) next.add(code);
      else next.delete(code);
      return next;
    });
  };

  const toggleExpand = async (order) => {
    const { code } = order;
    const isOpening = !expandedCards.has(code);
    setExpanded(code, isOpening);
    if (!isOpening || !order.resumen) return;
    const full = await openOrder(order);
    if (full) setOpenedTasks((prev) => new Map(prev).set(code, full.tasks || {}));
    else setExpanded(code, false);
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

  // Incluye todas las que cumplen el filtro, aunque todavía no estén en pantalla
  const handleSelectAll = async (wanted) => {
    setSelectingAll(true);
    try {
      const codes = await getCodes(wanted);
      setSelectedBatchCodes((prev) => new Set([...prev, ...codes]));
    } catch (err) {
      setBatchMessage({
        type: "warning",
        text: `No se pudieron marcar las órdenes. ${err?.message || ""}`,
      });
    } finally {
      setSelectingAll(false);
    }
  };

  const handleClearBatchSelection = () => {
    setSelectedBatchCodes(new Set());
  };

  // Apertura de modal individual para que el admin dé la aprobación
  const handleOpenIndividualChecklist = async (order) => {
    const full = await openOrder(order);
    if (!full) return;
    setCurrentSelectedOrder(full);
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
      await saveOrderChecklist(
        currentSelectedOrder.code,
        payload,
        { existingOrder: currentSelectedOrder },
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
        err?.message || "No se pudo guardar la aprobación del checklist.",
      );
    } finally {
      setSavingChecklist(false);
    }
  };

  // Apertura y gestión de modal individual de revisión SIN checklist (para órdenes anuladas y vencidas)
  const handleOpenNoChecklistReview = async (order) => {
    const full = await openOrder(order);
    if (!full) return;
    setReviewingNoChecklistOrder(full);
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

      await saveOrderReview(
        reviewingNoChecklistOrder.code,
        reviewPayload,
        { existingOrder: reviewingNoChecklistOrder },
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

  // Apertura y ejecución de revisión por lote (aprobación o revisión sin checklist según pestaña)
  // El lote se firma sobre las órdenes completas y como están ahora: puede que
  // alguien haya revisado alguna desde que se seleccionó.
  const handleOpenBatchModal = async () => {
    if (selectedBatchCodes.size === 0) return;
    // Si se cierra y se abre con otra selección, solo vale la última carga
    batchRequest.current += 1;
    const request = batchRequest.current;
    const isCurrent = () => request === batchRequest.current;
    setBatchMessage(null);
    setSelectedBatchOrders([]);
    setBatchLoading(true);
    setBatchModalOpen(true);
    try {
      const allowed = getBatchSections(activeTab);
      const found = await getOrdersByCodes([...selectedBatchCodes]);
      if (!isCurrent()) return;
      setSelectedBatchOrders(
        found.filter((order) => getReviewSections(order).some((section) => allowed.includes(section))),
      );
    } catch (err) {
      if (!isCurrent()) return;
      setBatchModalOpen(false);
      setBatchMessage({
        type: "warning",
        text: `No se pudieron cargar las órdenes marcadas. ${err?.message || ""}`,
      });
    } finally {
      if (isCurrent()) setBatchLoading(false);
    }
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

      const successCount = successful.length;
      const failedCount = failed.length;

      // Quedan marcadas solo las que fallaron, para reintentar.
      const failedCodes = new Set(failed.map((item) => Number(item.code)));
      setSelectedBatchCodes(
        new Set(selectedBatchOrders.map((o) => o.code).filter((code) => failedCodes.has(Number(code)))),
      );
      setBatchModalOpen(false);

      const actionLabel = isNoChecklistTab
        ? "revisión administrativa"
        : "aprobación";

      setBatchMessage({
        type: failedCount === 0 ? "success" : "warning",
        text:
          failedCount === 0
            ? `Listo: ${actionLabel} de ${successCount === 1 ? "1 orden" : `${successCount} órdenes`}.`
            : `${failedCount} de ${total} no se ${failedCount === 1 ? "guardó y sigue marcada" : "guardaron y siguen marcadas"}: ${failed[0].error?.message || "error desconocido"}`,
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
      <ReviewMessage message={batchMessage} onClose={() => setBatchMessage(null)} />

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
          <p className="min-w-0">{error}</p>
          <button type="button" className="btn btn-sm" onClick={reload}>
            Reintentar
          </button>
        </div>
      )}

      {mode === "offline" && (
        <p role="status" className="rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
          Sin conexión: solo se ven las órdenes guardadas en este equipo, así que los totales pueden estar
          incompletos. Lo que apruebes se enviará al volver la conexión.
        </p>
      )}

      <section className="card space-y-3" aria-label="Filtros">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <label className="col-span-2 block min-w-0 md:col-span-1">
          <span className="mb-1 block text-sm font-medium">Buscar</span>
          <input
            type="search"
            className="input min-h-10 w-full text-sm"
            placeholder="Orden, unidad o mantenedor"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-sm font-medium">Máquina</span>
          <select className="input min-h-10 w-full text-sm" value={selectMachine} onChange={handleChangeMachine}>
            <option value="">Todas</option>
            {Object.entries(MACHINES).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-sm font-medium">Servicio</span>
          <select className="input min-h-10 w-full text-sm" value={selectServices} onChange={handleChangeServices}>
            <option value="">Todos</option>
            {Object.entries(SERVICES).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-sm font-medium">Unidad</span>
          <select className="input min-h-10 w-full text-sm" value={selectUnit} onChange={handleChangeUnit}>
            <option value="">Todas</option>
            {availableUnits.map(({ unit, total }) => (
              <option key={unit} value={unit}>
                {unit} ({total})
              </option>
            ))}
          </select>
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-sm font-medium">Especialidad</span>
          <select
            className="input min-h-10 w-full text-sm"
            value={selectSpeciality}
            onChange={(e) => setSelectSpeciality(e.target.value)}
          >
            <option value="">Todas</option>
            {specialities.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-sm font-medium">Semana de inicio</span>
          <select
            className="input min-h-10 w-full text-sm"
            value={filterWeek}
            onChange={(e) => setFilterWeek(e.target.value)}
          >
            <option value="">Todas</option>
            {availableWeeks.length > 0 && (
              <optgroup label="Con órdenes">
                {availableWeeks.map((item) => (
                  <option key={`${item.year}-${item.week}`} value={item.week}>
                    Semana {item.week}
                    {hasMultipleYearsInWeeks ? ` de ${item.year}` : ""} ({item.count})
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Todas las semanas del año">
              {Array.from({ length: 53 }, (_, i) => i + 1).map((week) => (
                <option key={week} value={week}>
                  Semana {week}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-sm font-medium">Realizada el</span>
          <input
            type="date"
            className="input min-h-10 w-full text-sm"
            value={filterDate}
            onChange={(e) => setFilterDate(e.target.value)}
          />
        </label>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1">
          {hasActiveFilters && (
            <button type="button" className="btn btn-sm btn-ghost text-accent-ink" onClick={handleClearFilters}>
              Quitar filtros
            </button>
          )}
          <button type="button" className="btn btn-sm btn-ghost" onClick={reload} disabled={loading}>
            {loading ? "Actualizando…" : "Actualizar"}
          </button>
        </div>
      </section>

      <StatusTabs
        value={activeTab}
        onChange={(id) => {
          setActiveTab(id);
          setSelectedBatchCodes(new Set());
        }}
        tabs={[
          { id: "pending", label: "Por aprobar", count: totals.noComments + totals.withComments },
          { id: "approved", label: "Aprobadas", count: totals.approved },
          { id: "awaiting_supervisor", label: "Esperan al supervisor", count: totals.awaitingSupervisor },
          { id: "no_checklist", label: "Sin checklist", count: totals.noChecklist, pending: totals.noChecklistPending },
          { id: "annulled", label: "Anuladas", count: totals.annulled, pending: totals.annulledPending },
          { id: "expired", label: "Vencidas", count: totals.expired, pending: totals.expiredPending },
        ]}
      />

      {!isReady && !error && (
        <p role="status" className="card text-center text-sm text-ink-2">
          Cargando órdenes…
        </p>
      )}

      {/* ============================================================== */}
      {/* VISTA 1: ÓRDENES PENDIENTES DE 2DA APROBACIÓN POR ADMIN */}
      {/* ============================================================== */}
      {isReady && activeTab === "pending" && (
        <div className="space-y-6">
          <ReviewToolbar
            filter={{
              value: commentFilter,
              onChange: setCommentFilter,
              without: totals.noComments,
              with: totals.withComments,
            }}
            total={totals.noComments + totals.withComments}
            selected={selectedBatchCodes.size}
            onSelectWithout={() => handleSelectAll(["pending:no_comments"])}
            onSelectAll={() => handleSelectAll(getBatchSections("pending"))}
            onClear={handleClearBatchSelection}
            actionLabel="Aprobar"
            onAction={handleOpenBatchModal}
          />

          {/* Lista de Órdenes */}
          {totals.noComments + totals.withComments === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 space-y-1">
              <p className="font-semibold text-slate-700">
                {hasActiveFilters
                  ? "Ninguna orden por aprobar coincide con los filtros."
                  : "No hay órdenes por aprobar."}
              </p>
              <p className="text-xs text-slate-500">
                Aparecen aquí cuando el supervisor las firma.
                {totals.awaitingSupervisor > 0 && (
                  <span className="block mt-1 font-medium text-accent-ink">
                    Hay {totals.awaitingSupervisor} orden(es) en la pestaña "En Espera de Supervisor".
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
                        Sin comentarios
                      </h3>
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                        {totals.noComments}
                      </span>
                    </div>
                  </div>

                  {totals.noComments === 0 ? (
                    <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                      No hay órdenes sin comentarios que coincidan con los filtros.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-3">
                      {ordersIn("pending:no_comments").map((order) => {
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
                              ? "border-emerald-500 bg-emerald-50/20"
                              : "border-slate-200 bg-white hover:border-slate-300"
                              }`}
                          >
                            <div className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
                              {/* Checkbox y Datos Principales */}
                              <div className="flex min-w-0 items-start gap-3">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => toggleSelectBatch(order.code)}
                                  className="mt-1 size-5 shrink-0 cursor-pointer"
                                />
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-slate-900 text-sm">
                                      Orden #{order.code}
                                    </span>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-xs font-semibold border ${specBadge}`}
                                    >
                                      {specLabel}
                                    </span>
                                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 border border-emerald-200">
                                      Revisó {sup?.nombre || "el supervisor"}
                                    </span>
                                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                                      Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                    </span>
                                    {order?.info?.["Kit de Tareas"] && (
                                      <span className="rounded-full bg-slate-50 px-2 py-0.5 text-xs text-slate-500 border border-slate-200">
                                        Kit: {order.info["Kit de Tareas"]}
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1 text-sm font-medium text-ink">
                                    {order?.info?.Descripcion ||
                                      "Sin descripción"}
                                  </p>
                                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                                    <span>
                                      Mantenedor:{" "}
                                      <strong className="text-slate-700">
                                        {order?.info?.asignado_a_code || "N/A"} - {order?.info?.asignado_a_name || "N/A"}
                                      </strong>
                                    </span>
                                    <span>
                                      Revisado por Supervisor:{" "}
                                      <strong className="text-emerald-700">
                                        {sup?.nombre || "N/A"} ({formatExecutionDate(sup?.fecha)})
                                      </strong>
                                    </span>
                                    {order?.info?.["F inicial"] && (
                                      <span>
                                        Inicio:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info["F inicial"],
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    {order?.info?.fecha_fin && (
                                      <span>
                                        Realizada:{" "}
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
                                        <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent-ink border border-line">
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
                                          <span className="font-medium text-bad-ink">
                                            • {chkStats.no} No
                                          </span>
                                        )}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Acciones */}
                              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 self-end md:self-center">
                                <button
                                  type="button"
                                  onClick={() => toggleExpand(order)}
                                  className="btn btn-sm"
                                >
                                  {isExpanded ? "Ocultar" : "Detalles"}
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleOpenIndividualChecklist(order)
                                  }
                                  disabled={openingCode === order.code}
                                  className="btn btn-sm btn-primary"
                                >
                                  Revisar y aprobar
                                </button>
                              </div>
                            </div>

                            {/* Acordeón de Detalles Desplegable */}
                            {isExpanded && (
                              <div className="border-t border-slate-100 bg-slate-50/60 p-4 space-y-3">
                                <div className="rounded-lg border border-emerald-100 bg-emerald-50/60 p-2.5 text-xs text-emerald-950 flex items-center justify-between">
                                  <span>
                                    <strong>Firmó como supervisor:</strong> {sup?.nombre || "Supervisor"} (Código: {sup?.firma || "N/A"})
                                  </span>
                                  <span className="text-emerald-800 text-xs">
                                    Fecha: {formatExecutionDate(sup?.fecha)}
                                  </span>
                                </div>
                                <h5 className="text-xs font-bold text-slate-500">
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
                                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                                          {getTaskStatusLabel(task?.status)}
                                        </span>
                                      </div>
                                    ))
                                  ) : (
                                    <p className="text-xs text-slate-500">
                                      {getEmptyTasksText(order)}
                                    </p>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {loadMoreIn("pending:no_comments")}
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
                        Con comentarios (Revisión Detallada)
                      </h3>
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                        {totals.withComments}
                      </span>
                    </div>
                  </div>

                  {totals.withComments === 0 ? (
                    <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                      No hay órdenes con comentarios que coincidan con los filtros.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-3">
                      {ordersIn("pending:has_comments").map((order) => {
                        const comments = extractOrderComments(order);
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
                              ? "border-amber-500 bg-amber-50/20"
                              : "border-amber-200 bg-amber-50/10 hover:border-amber-300"
                              }`}
                          >
                            <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                              {/* Checkbox y Datos Principales */}
                              <div className="flex min-w-0 items-start gap-3">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => toggleSelectBatch(order.code)}
                                  className="mt-1 size-5 shrink-0 cursor-pointer"
                                />
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-slate-900 text-sm">
                                      Orden #{order.code}
                                    </span>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-xs font-semibold border ${specBadge}`}
                                    >
                                      {specLabel}
                                    </span>
                                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 border border-emerald-200">
                                      Revisó {sup?.nombre || "el supervisor"}
                                    </span>
                                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 border border-amber-300">
                                      {comments.length}{" "}
                                      {comments.length === 1
                                        ? "comentario"
                                        : "comentarios"}
                                    </span>
                                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                                      Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                    </span>
                                    {order?.info?.["Kit de Tareas"] && (
                                      <span className="rounded-full bg-slate-50 px-2 py-0.5 text-xs text-slate-500 border border-slate-200">
                                        Kit: {order.info["Kit de Tareas"]}
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1 text-sm font-medium text-ink">
                                    {order?.info?.Descripcion ||
                                      "Sin descripción"}
                                  </p>

                                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                                    <span>
                                      Mantenedor:{" "}
                                      <strong className="text-slate-700">
                                        {order?.info?.asignado_a_code || "N/A"} - {order?.info?.asignado_a_name || "N/A"}
                                      </strong>
                                    </span>
                                    <span>
                                      Revisado por Supervisor:{" "}
                                      <strong className="text-emerald-700">
                                        {sup?.nombre || "N/A"} ({formatExecutionDate(sup?.fecha)})
                                      </strong>
                                    </span>
                                    {order?.info?.["F inicial"] && (
                                      <span>
                                        Inicio:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info["F inicial"],
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    {order?.info?.fecha_fin && (
                                      <span>
                                        Realizada:{" "}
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
                                        <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent-ink border border-line">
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
                                          <span className="font-medium text-bad-ink font-bold">
                                            • {chkStats.no} No
                                          </span>
                                        )}
                                      </span>
                                    )}
                                  </div>

                                  {/* Resumen Destacado de Comentarios */}
                                  <div className="mt-3 space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                                    <div className="text-xs font-bold text-amber-900">
                                      Comentarios del mantenedor
                                    </div>
                                    <div className="space-y-1">
                                      {comments.map((comm, cIdx) => (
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
                                  onClick={() => toggleExpand(order)}
                                  className="btn btn-sm"
                                >
                                  {isExpanded ? "Ocultar" : "Detalles"}
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleOpenIndividualChecklist(order)
                                  }
                                  disabled={openingCode === order.code}
                                  className="btn btn-sm btn-primary"
                                >
                                  Revisar y aprobar
                                </button>
                              </div>
                            </div>

                            {/* Acordeón de Detalles Desplegable */}
                            {isExpanded && (
                              <div className="border-t border-amber-100 bg-white p-4 space-y-3">
                                <div className="rounded-lg border border-emerald-100 bg-emerald-50/60 p-2.5 text-xs text-emerald-950 flex items-center justify-between">
                                  <span>
                                    <strong>Firmó como supervisor:</strong> {sup?.nombre || "Supervisor"} (Código: {sup?.firma || "N/A"})
                                  </span>
                                  <span className="text-emerald-800 text-xs">
                                    Fecha: {formatExecutionDate(sup?.fecha)}
                                  </span>
                                </div>
                                <h5 className="text-xs font-bold text-slate-500">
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
                                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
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
                                      {getEmptyTasksText(order)}
                                    </p>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {loadMoreIn("pending:has_comments")}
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
      {isReady && activeTab === "approved" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Aprobadas
              </h3>
              <p className="text-xs text-slate-500">
                Tienen la firma del supervisor y la de administración.
              </p>
            </div>
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
              {totals.approved}
            </span>
          </div>

          {totals.approved === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              {hasActiveFilters
                ? "No hay órdenes aprobadas que coincidan con los filtros."
                : "Todavía no hay órdenes aprobadas."}
            </div>
          ) : (
            <div className="space-y-3">
              {ordersIn("approved").map((order) => {
                const chk = order?.info?.checkListDict;
                const sup = chk?.supervisor;
                const adm = chk?.admin || chk?.administrador;
                const specId = order?.info?.["Especialidad_id"];
                const specLabel = getSpecialityLabel(specId);
                const specBadge = getSpecialityBadgeStyle(specId);

                return (
                  <div
                    key={`appr-${order.code}`}
                    className="flex flex-col gap-3 rounded-xl border border-emerald-100 bg-white p-4 text-xs lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">
                          Orden #{order.code}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold border ${specBadge}`}
                        >
                          {specLabel}
                        </span>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                          ✓ 2da Aprobación Admin
                        </span>
                        <span className="text-slate-500">
                          Unidad: {order?.info?.["N Unidad"] || "N/A"}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-600">
                        {order?.info?.Descripcion || "Sin descripción"}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                        <span>
                          Mantenedor: {order?.info?.asignado_a_code || "N/A"} - {order?.info?.asignado_a_name || "N/A"}
                        </span>
                        {order?.info?.["F inicial"] && (
                          <span>
                            Inicio:{" "}
                            <strong className="text-slate-700">
                              {formatExecutionDate(order.info["F inicial"])}
                            </strong>
                          </span>
                        )}
                        {order?.info?.fecha_fin && (
                          <span>
                            Realizada:{" "}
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
                            <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent-ink border border-line">
                              Sem. {week}
                            </span>
                          ) : null;
                        })()}
                      </div>
                    </div>

                    {/* Recuadros de firmas de Supervisor y Administrador */}
                    <div className="flex flex-wrap gap-2 text-xs">
                      <div className="rounded-lg bg-emerald-50 p-2 text-right text-emerald-950 border border-emerald-200/60 min-w-[170px]">
                        <div className="font-semibold text-emerald-900">
                          Supervisor: {sup?.nombre || "Supervisor"}
                        </div>
                        <div className="text-emerald-700 text-xs">
                          Firma: {sup?.firma || "N/A"} • Fecha: {formatExecutionDate(sup?.fecha)}
                        </div>
                      </div>

                      <div className="rounded-lg bg-accent-soft p-2 text-right text-accent-ink border border-line min-w-[170px]">
                        <div className="font-semibold text-accent-ink">
                          Administración: {adm?.nombre || "Administrador"}
                        </div>
                        <div className="text-accent-ink text-xs">
                          Firma: {adm?.firma || "ADMIN"} • Fecha: {formatExecutionDate(adm?.fecha)}
                        </div>
                        {adm?.observaciones && (
                          <div className="mt-1 text-xs text-accent-ink italic text-left border-t border-line pt-0.5">
                            "{adm.observaciones}"
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {loadMoreIn("approved")}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* VISTA 3: ÓRDENES EN ESPERA DE SUPERVISOR */}
      {/* ============================================================== */}
      {isReady && activeTab === "awaiting_supervisor" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Órdenes en Espera de Revisión de Supervisor (1ra Aprobación)
              </h3>
              <p className="text-xs text-slate-500">
                Los mantenedores las terminaron y falta la firma del supervisor.
              </p>
            </div>
            <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-bold text-slate-800">
              {totals.awaitingSupervisor}
            </span>
          </div>

          {totals.awaitingSupervisor === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              {hasActiveFilters
                ? "No hay órdenes en espera de supervisor que coincidan con los filtros."
                : "No hay órdenes pendientes de revisión de supervisor en este momento."}
            </div>
          ) : (
            <div className="space-y-3">
              {ordersIn("awaiting_supervisor").map((order) => {
                const specId = order?.info?.["Especialidad_id"];
                const specLabel = getSpecialityLabel(specId);
                const specBadge = getSpecialityBadgeStyle(specId);

                return (
                  <div
                    key={`awaiting-${order.code}`}
                    className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-4 text-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">
                          Orden #{order.code}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold border ${specBadge}`}
                        >
                          {specLabel}
                        </span>
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                          Falta el supervisor
                        </span>
                        <span className="text-slate-500">
                          Unidad: {order?.info?.["N Unidad"] || "N/A"}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-600">
                        {order?.info?.Descripcion || "Sin descripción"}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                        <span>
                          Mantenedor: {order?.info?.asignado_a_code || "N/A"} - {order?.info?.asignado_a_name || "N/A"}
                        </span>
                        {order?.info?.["F inicial"] && (
                          <span>
                            Inicio:{" "}
                            <strong className="text-slate-700">
                              {formatExecutionDate(order.info["F inicial"])}
                            </strong>
                          </span>
                        )}
                        {order?.info?.fecha_fin && (
                          <span>
                            Realizada:{" "}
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
                            <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent-ink border border-line">
                              Sem. {week}
                            </span>
                          ) : null;
                        })()}
                      </div>
                    </div>
                    <div className="rounded-lg bg-amber-50 p-2 text-right text-xs text-amber-900 border border-amber-200">
                      <div>El supervisor del área debe validar esta orden primero.</div>
                    </div>
                  </div>
                );
              })}
              {loadMoreIn("awaiting_supervisor")}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* VISTA: ÓRDENES COMPLETADAS SIN CHECKLIST */}
      {/* ============================================================== */}
      {isReady && activeTab === "no_checklist" && (
        <div className="space-y-5">
          {/* Encabezado y Métricas */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  Completadas sin checklist
                </h3>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Se completaron en días anteriores sin responder el checklist. Puedes completarlo o dejar tu firma de que las viste.
              </p>
            </div>
          </div>

          {totals.noChecklist === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              {hasActiveFilters
                ? "No hay órdenes completadas sin checklist que coincidan con los filtros."
                : "No hay órdenes completadas sin checklist en el sistema."}
            </div>
          ) : (
            <div className="space-y-6">
              {/* Barra de Filtro de Sub-Secciones y Selección por Lote */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <div className="segmented max-w-full overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => setNoChecklistReviewFilter("all")}
                    aria-pressed={noChecklistReviewFilter === "all"}
                  >
                    Todas ({totals.noChecklist})
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoChecklistReviewFilter("pending")}
                    aria-pressed={noChecklistReviewFilter === "pending"}
                  >
                    Sin revisar ({totals.noChecklistPending})
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoChecklistReviewFilter("reviewed")}
                    aria-pressed={noChecklistReviewFilter === "reviewed"}
                  >
                    Revisadas ({totals.noChecklistReviewed})
                  </button>
                </div>

                {selectedBatchCodes.size > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenBatchModal}
                      className="btn btn-sm btn-primary"
                    >
                      Firmar {selectedBatchCodes.size} {selectedBatchCodes.size === 1 ? "orden" : "órdenes"}
                    </button>
                    <button
                      type="button"
                      onClick={handleClearBatchSelection}
                      className="btn btn-sm"
                    >
                      Desmarcar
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
                          Sin revisar
                        </h4>
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                          {totals.noChecklistPending}
                        </span>
                      </div>
                      {totals.noChecklistPending > 0 && (
                        <button
                          type="button"
                          onClick={() => handleSelectAll(["no_checklist:pending"])}
                          disabled={selectingAll}
                          className="btn btn-sm btn-ghost text-accent-ink"
                        >
                          Marcar todas
                        </button>
                      )}
                    </div>

                    {totals.noChecklistPending === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        No hay órdenes sin checklist pendientes de revisión.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {ordersIn("no_checklist:pending").map((order) => {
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
                                <div className="flex min-w-0 items-start gap-3">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => toggleSelectBatch(order.code)}
                                    className="mt-1 size-5 shrink-0 cursor-pointer"
                                  />
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-bold text-slate-900 text-sm">
                                        Orden #{order.code}
                                      </span>
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-xs font-semibold border ${specBadge}`}
                                      >
                                        {specLabel}
                                      </span>
                                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 border border-amber-200">
                                        Sin checklist
                                      </span>
                                      <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-800 border border-rose-200">
                                        Sin revisar
                                      </span>
                                      <span className="text-slate-500">
                                        Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                      </span>
                                    </div>
                                    <p className="mt-1 text-slate-700">
                                      {order?.info?.Descripcion ||
                                        "Sin descripción"}
                                    </p>
                                    <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                                      <span>
                                        Mantenedor:{" "}
                                        <strong className="text-slate-700">
                                          {order?.info?.asignado_a_name || "N/A"}
                                        </strong>
                                      </span>
                                      {order?.info?.["F inicial"] && (
                                        <span>
                                          Inicio:{" "}
                                          <strong className="text-slate-700">
                                            {formatExecutionDate(
                                              order.info["F inicial"],
                                            )}
                                          </strong>
                                        </span>
                                      )}
                                      {order?.info?.fecha_fin && (
                                        <span>
                                          Realizada:{" "}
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
                                          <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent-ink border border-line">
                                            Sem. {week}
                                          </span>
                                        ) : null;
                                      })()}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 self-end sm:self-center">
                                  <button
                                    type="button"
                                    onClick={() => toggleExpand(order)}
                                    className="btn btn-sm"
                                  >
                                    {isExpanded ? "Ocultar" : "Detalles"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenIndividualChecklist(order)
                                    }
                                    disabled={openingCode === order.code}
                                    className="btn btn-sm"
                                  >
                                    Completar checklist
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenNoChecklistReview(order)
                                    }
                                    disabled={openingCode === order.code}
                                    className="btn btn-sm btn-primary"
                                  >
                                    Firmar revisión
                                  </button>
                                </div>
                              </div>

                              {/* Desplegable de tareas si se expande */}
                              {isExpanded && (
                                <div className="mt-3 border-t border-slate-100 bg-slate-50/60 p-3 rounded-lg space-y-2">
                                  <h5 className="text-xs font-bold text-slate-500">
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
                                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                                            {getTaskStatusLabel(task?.status)}
                                          </span>
                                        </div>
                                      ))
                                    ) : (
                                      <p className="text-xs text-slate-500">
                                        {getEmptyTasksText(order)}
                                      </p>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                        {loadMoreIn("no_checklist:pending")}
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
                          Ya revisadas
                        </h4>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                          {totals.noChecklistReviewed}
                        </span>
                      </div>
                    </div>

                    {totals.noChecklistReviewed === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        No hay órdenes sin checklist revisadas aún.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {ordersIn("no_checklist:reviewed").map((order) => {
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
                              className="rounded-xl border border-emerald-200 bg-white p-4 text-xs"
                            >
                              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                                <div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-slate-900 text-sm">
                                      Orden #{order.code}
                                    </span>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-xs font-semibold border ${specBadge}`}
                                    >
                                      {specLabel}
                                    </span>
                                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 border border-amber-200">
                                      Sin checklist
                                    </span>
                                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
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
                                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                                    <span>
                                      Mantenedor:{" "}
                                      <strong className="text-slate-700">
                                        {order?.info?.asignado_a_name || "N/A"}
                                      </strong>
                                    </span>
                                    {order?.info?.["F inicial"] && (
                                      <span>
                                        Inicio:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info["F inicial"],
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    {order?.info?.fecha_fin && (
                                      <span>
                                        Realizada:{" "}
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
                                        <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent-ink border border-line">
                                          Sem. {week}
                                        </span>
                                      ) : null;
                                    })()}
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-3 self-end lg:self-center">
                                  <div className="rounded-lg bg-accent-soft p-2 text-right text-accent-ink border border-line min-w-[170px]">
                                    <div className="font-semibold text-accent-ink">
                                      Revisada por: {adm?.nombre || "Administrador"}
                                    </div>
                                    <div className="text-accent-ink text-xs">
                                      Firma: {adm?.firma || "ADMIN"} • Fecha:{" "}
                                      {formatExecutionDate(adm?.fecha)}
                                    </div>
                                    {adm?.observaciones && (
                                      <div className="mt-1 text-slate-600 text-xs italic">
                                        "{adm.observaciones}"
                                      </div>
                                    )}
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => toggleExpand(order)}
                                    className="btn btn-sm"
                                  >
                                    {isExpanded ? "Ocultar" : "Detalles"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenIndividualChecklist(order)
                                    }
                                    disabled={openingCode === order.code}
                                    className="btn btn-sm"
                                  >
                                    Ver checklist
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenNoChecklistReview(order)
                                    }
                                    disabled={openingCode === order.code}
                                    className="btn btn-sm"
                                  >
                                    Ver revisión
                                  </button>
                                </div>
                              </div>

                              {/* Desplegable de tareas si se expande */}
                              {isExpanded && (
                                <div className="mt-3 border-t border-slate-100 bg-slate-50/60 p-3 rounded-lg space-y-2">
                                  <h5 className="text-xs font-bold text-slate-500">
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
                                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                                            {getTaskStatusLabel(task?.status)}
                                          </span>
                                        </div>
                                      ))
                                    ) : (
                                      <p className="text-xs text-slate-500">
                                        {getEmptyTasksText(order)}
                                      </p>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                        {loadMoreIn("no_checklist:reviewed")}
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
      {isReady && activeTab === "annulled" && (
        <div className="space-y-5">
          {/* Encabezado y Métricas */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Anuladas
              </h3>
              <p className="text-xs text-slate-500">
                No se hicieron. Revisa el motivo y deja tu firma.
              </p>
            </div>
          </div>

          {totals.annulled === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              {hasActiveFilters
                ? "No hay órdenes anuladas que coincidan con los filtros."
                : "No hay órdenes anuladas en el sistema."}
            </div>
          ) : (
            <div className="space-y-6">
              {/* Barra de Filtro de Sub-Secciones y Selección por Lote */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <div className="segmented max-w-full overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => setAnnulledReviewFilter("all")}
                    aria-pressed={annulledReviewFilter === "all"}
                  >
                    Todas ({totals.annulled})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnnulledReviewFilter("pending")}
                    aria-pressed={annulledReviewFilter === "pending"}
                  >
                    Sin revisar ({totals.annulledPending})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnnulledReviewFilter("reviewed")}
                    aria-pressed={annulledReviewFilter === "reviewed"}
                  >
                    Revisadas ({totals.annulledReviewed})
                  </button>
                </div>

                {selectedBatchCodes.size > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenBatchModal}
                      className="btn btn-sm btn-primary"
                    >
                      Firmar {selectedBatchCodes.size} {selectedBatchCodes.size === 1 ? "orden" : "órdenes"}
                    </button>
                    <button
                      type="button"
                      onClick={handleClearBatchSelection}
                      className="btn btn-sm"
                    >
                      Desmarcar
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
                          Sin revisar
                        </h4>
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-800">
                          {totals.annulledPending}
                        </span>
                      </div>
                      {totals.annulledPending > 0 && (
                        <button
                          type="button"
                          onClick={() => handleSelectAll(["annulled:pending"])}
                          disabled={selectingAll}
                          className="btn btn-sm btn-ghost text-accent-ink"
                        >
                          Marcar todas
                        </button>
                      )}
                    </div>

                    {totals.annulledPending === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        No hay órdenes anuladas pendientes de revisión.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {ordersIn("annulled:pending").map((order) => {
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
                                <div className="flex min-w-0 items-start gap-3">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => toggleSelectBatch(order.code)}
                                    className="mt-1 size-5 shrink-0 cursor-pointer"
                                  />
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-bold text-slate-900 text-sm">
                                        Orden #{order.code}
                                      </span>
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-xs font-semibold border ${specBadge}`}
                                      >
                                        {specLabel}
                                      </span>
                                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-800">
                                        Anulada
                                      </span>
                                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 border border-amber-200">
                                        Sin revisar
                                      </span>
                                      <span className="text-slate-500">
                                        Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                      </span>
                                    </div>
                                    <p className="mt-1 text-slate-700">
                                      {order?.info?.Descripcion ||
                                        "Sin descripción"}
                                    </p>
                                    <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                                      <span>
                                        Mantenedor:{" "}
                                        <strong className="text-slate-700">
                                          {order?.info?.asignado_a_name || "N/A"}
                                        </strong>
                                      </span>
                                      {order?.info?.["F inicial"] && (
                                        <span>
                                          Inicio:{" "}
                                          <strong className="text-slate-700">
                                            {formatExecutionDate(
                                              order.info["F inicial"],
                                            )}
                                          </strong>
                                        </span>
                                      )}
                                      {order?.info?.fecha_fin && (
                                        <span>
                                          Realizada:{" "}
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
                                          <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent-ink border border-line">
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

                                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 self-end md:self-center">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenNoChecklistReview(order)
                                    }
                                    disabled={openingCode === order.code}
                                    className="btn btn-sm btn-primary"
                                  >
                                    Revisar
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {loadMoreIn("annulled:pending")}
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
                          Ya revisadas
                        </h4>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                          {totals.annulledReviewed}
                        </span>
                      </div>
                    </div>

                    {totals.annulledReviewed === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        No hay órdenes anuladas revisadas aún.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {ordersIn("annulled:reviewed").map((order) => {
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
                              className="rounded-xl border border-emerald-200 bg-white p-4 text-xs"
                            >
                              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                                <div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-slate-900 text-sm">
                                      Orden #{order.code}
                                    </span>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-xs font-semibold border ${specBadge}`}
                                    >
                                      {specLabel}
                                    </span>
                                    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-800">
                                      Anulada
                                    </span>
                                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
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
                                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                                    <span>
                                      Mantenedor:{" "}
                                      <strong className="text-slate-700">
                                        {order?.info?.asignado_a_name || "N/A"}
                                      </strong>
                                    </span>
                                    {order?.info?.["F inicial"] && (
                                      <span>
                                        Inicio:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info["F inicial"],
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    {order?.info?.fecha_fin && (
                                      <span>
                                        Realizada:{" "}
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
                                        <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent-ink border border-line">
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
                                  <div className="rounded-lg bg-accent-soft p-2 text-right text-accent-ink border border-line min-w-[170px]">
                                    <div className="font-semibold text-accent-ink">
                                      Revisada por: {adm?.nombre || "Administrador"}
                                    </div>
                                    <div className="text-accent-ink text-xs">
                                      Firma: {adm?.firma || "ADMIN"} • Fecha:{" "}
                                      {formatExecutionDate(adm?.fecha)}
                                    </div>
                                    {adm?.observaciones && (
                                      <div className="mt-1 text-slate-600 text-xs italic">
                                        "{adm.observaciones}"
                                      </div>
                                    )}
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenNoChecklistReview(order)
                                    }
                                    disabled={openingCode === order.code}
                                    className="btn btn-sm"
                                  >
                                    Ver revisión
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {loadMoreIn("annulled:reviewed")}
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
      {isReady && activeTab === "expired" && (
        <div className="space-y-5">
          {/* Encabezado y Métricas */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Vencidas
              </h3>
              <p className="text-xs text-slate-500">
                Superaron su plazo sin completarse. Revísalas y deja tu firma.
              </p>
            </div>
          </div>

          {totals.expired === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              {hasActiveFilters
                ? "No hay órdenes vencidas que coincidan con los filtros."
                : "No hay órdenes vencidas registradas."}
            </div>
          ) : (
            <div className="space-y-6">
              {/* Barra de Filtro de Sub-Secciones y Selección por Lote */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <div className="segmented max-w-full overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => setExpiredReviewFilter("all")}
                    aria-pressed={expiredReviewFilter === "all"}
                  >
                    Todas ({totals.expired})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpiredReviewFilter("pending")}
                    aria-pressed={expiredReviewFilter === "pending"}
                  >
                    Sin revisar ({totals.expiredPending})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpiredReviewFilter("reviewed")}
                    aria-pressed={expiredReviewFilter === "reviewed"}
                  >
                    Revisadas ({totals.expiredReviewed})
                  </button>
                </div>

                {selectedBatchCodes.size > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenBatchModal}
                      className="btn btn-sm btn-primary"
                    >
                      Firmar {selectedBatchCodes.size} {selectedBatchCodes.size === 1 ? "orden" : "órdenes"}
                    </button>
                    <button
                      type="button"
                      onClick={handleClearBatchSelection}
                      className="btn btn-sm"
                    >
                      Desmarcar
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
                          Sin revisar
                        </h4>
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                          {totals.expiredPending}
                        </span>
                      </div>
                      {totals.expiredPending > 0 && (
                        <button
                          type="button"
                          onClick={() => handleSelectAll(["expired:pending"])}
                          disabled={selectingAll}
                          className="btn btn-sm btn-ghost text-accent-ink"
                        >
                          Marcar todas
                        </button>
                      )}
                    </div>

                    {totals.expiredPending === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        No hay órdenes vencidas pendientes de revisión.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {ordersIn("expired:pending").map((order) => {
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
                                <div className="flex min-w-0 items-start gap-3">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => toggleSelectBatch(order.code)}
                                    className="mt-1 size-5 shrink-0 cursor-pointer"
                                  />
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-bold text-slate-900 text-sm">
                                        Orden #{order.code}
                                      </span>
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-xs font-semibold border ${specBadge}`}
                                      >
                                        {specLabel}
                                      </span>
                                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                                        Vencida
                                      </span>
                                      <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-800 border border-rose-200">
                                        Sin revisar
                                      </span>
                                      <span className="text-slate-500">
                                        Unidad: {order?.info?.["N Unidad"] || "N/A"}
                                      </span>
                                    </div>
                                    <p className="mt-1 text-slate-700">
                                      {order?.info?.Descripcion ||
                                        "Sin descripción"}
                                    </p>
                                    <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                                      <span>
                                        Mantenedor:{" "}
                                        <strong className="text-slate-700">
                                          {order?.info?.asignado_a_name || "N/A"}
                                        </strong>
                                      </span>
                                      {order?.info?.["F inicial"] && (
                                        <span>
                                          Inicio:{" "}
                                          <strong className="text-slate-700">
                                            {formatExecutionDate(
                                              order.info["F inicial"],
                                            )}
                                          </strong>
                                        </span>
                                      )}
                                      {order?.info?.fecha_fin && (
                                        <span>
                                          Realizada:{" "}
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
                                          <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent-ink border border-line">
                                            Sem. {week}
                                          </span>
                                        ) : null;
                                      })()}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 self-end md:self-center">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenNoChecklistReview(order)
                                    }
                                    disabled={openingCode === order.code}
                                    className="btn btn-sm btn-primary"
                                  >
                                    Revisar
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {loadMoreIn("expired:pending")}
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
                          Ya revisadas
                        </h4>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                          {totals.expiredReviewed}
                        </span>
                      </div>
                    </div>

                    {totals.expiredReviewed === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        No hay órdenes vencidas revisadas aún.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {ordersIn("expired:reviewed").map((order) => {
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
                              className="rounded-xl border border-emerald-200 bg-white p-4 text-xs"
                            >
                              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                                <div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-slate-900 text-sm">
                                      Orden #{order.code}
                                    </span>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-xs font-semibold border ${specBadge}`}
                                    >
                                      {specLabel}
                                    </span>
                                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                                      Vencida
                                    </span>
                                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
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
                                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                                    <span>
                                      Mantenedor:{" "}
                                      <strong className="text-slate-700">
                                        {order?.info?.asignado_a_name || "N/A"}
                                      </strong>
                                    </span>
                                    {order?.info?.["F inicial"] && (
                                      <span>
                                        Inicio:{" "}
                                        <strong className="text-slate-700">
                                          {formatExecutionDate(
                                            order.info["F inicial"],
                                          )}
                                        </strong>
                                      </span>
                                    )}
                                    {order?.info?.fecha_fin && (
                                      <span>
                                        Realizada:{" "}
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
                                        <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent-ink border border-line">
                                          Sem. {week}
                                        </span>
                                      ) : null;
                                    })()}
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-3 self-end lg:self-center">
                                  <div className="rounded-lg bg-accent-soft p-2 text-right text-accent-ink border border-line min-w-[170px]">
                                    <div className="font-semibold text-accent-ink">
                                      Revisada por: {adm?.nombre || "Administrador"}
                                    </div>
                                    <div className="text-accent-ink text-xs">
                                      Firma: {adm?.firma || "ADMIN"} • Fecha:{" "}
                                      {formatExecutionDate(adm?.fecha)}
                                    </div>
                                    {adm?.observaciones && (
                                      <div className="mt-1 text-slate-600 text-xs italic">
                                        "{adm.observaciones}"
                                      </div>
                                    )}
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenNoChecklistReview(order)
                                    }
                                    disabled={openingCode === order.code}
                                    className="btn btn-sm"
                                  >
                                    Ver revisión
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {loadMoreIn("expired:reviewed")}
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
      {batchModalOpen && (
        <BatchReviewModal
          {...(BATCH_REVIEW[activeTab] ?? BATCH_REVIEW.pending)}
          loading={batchLoading}
          rows={selectedBatchOrders.map((order) => ({
            code: order.code,
            detail: [
              order.info?.["N Unidad"] || "Sin unidad",
              getSpecialityLabel(order.info?.["Especialidad_id"]),
              order.info?.checkListDict?.supervisor?.nombre &&
                `revisó ${order.info.checkListDict.supervisor.nombre}`,
            ]
              .filter(Boolean)
              .join(" · "),
            notes: extractOrderComments(order).length,
          }))}
          user={user}
          busy={batchProcessing}
          progress={batchProgress}
          onConfirm={handleExecuteBatchChecklist}
          onClose={() => setBatchModalOpen(false)}
        />
      )}

      {/* ============================================================== */}
      {/* MODAL: REVISIÓN ADMINISTRATIVA SIN CHECKLIST (ANULADAS Y VENCIDAS) */}
      {/* ============================================================== */}
      {reviewingNoChecklistOrder && (
        <OrderReviewModal
          order={reviewingNoChecklistOrder}
          facts={[
            reviewingNoChecklistOrder.info?.["N Unidad"],
            getSpecialityLabel(reviewingNoChecklistOrder.info?.["Especialidad_id"]),
            getFrequencyLabel(reviewingNoChecklistOrder),
            reviewingNoChecklistOrder.info?.fecha_fin &&
              `Realizada el ${formatExecutionDate(reviewingNoChecklistOrder.info.fecha_fin)}`,
          ]}
          reviewed={hasAdminReview(reviewingNoChecklistOrder)}
          note={getAdminReview(reviewingNoChecklistOrder)?.observaciones}
          user={user}
          busy={savingNoChecklistReview}
          error={noChecklistError}
          onConfirm={handleSaveNoChecklistReview}
          onClose={handleCloseNoChecklistReview}
        />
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
