/**
 * Reglas de Revisar Órdenes (administrador): en qué sección va cada orden y qué
 * filtros cumple.
 *
 * La migración `revisar_ordenes_por_paginas` aplica estas mismas reglas en el
 * servidor. Si cambias una aquí, cámbiala también allá: la prueba
 * tests/revision-paridad.test.js compara las dos.
 */
import {
  isOrderChecklistEmpty,
  isOrderExecutionDateToday,
  matchesMachine,
  matchesService,
  matchesUnit,
  extractOrderWeek,
  extractOrderFechaFin,
  matchesSearchTerm,
  extractOrderWeekInfo,
  getAvailableUnits,
} from "@/modules/ordenes/rules";

export const REVIEW_PAGE_SIZE = 50;

export const REVIEW_SECTIONS = [
  "pending:no_comments",
  "pending:has_comments",
  "approved",
  "awaiting_supervisor",
  "no_checklist:pending",
  "no_checklist:reviewed",
  "annulled:pending",
  "annulled:reviewed",
  "expired:pending",
  "expired:reviewed",
];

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
export const hasAdminReview = (order) => {
  const rev = order?.info?.revision_admin;
  if (rev && typeof rev.firma === "string" && rev.firma.trim().length > 0) {
    return true;
  }
  return hasAdminApproval(order?.info?.checkListDict);
};

/**
 * Extrae comentarios y observaciones de una orden
 */
export const extractOrderComments = (order) => {
  const comments = [];

  // 1. Tareas del mantenedor
  // Un resumen trae solo las tareas con observación, cada una con su posición.
  const tasks = Array.isArray(order?.tasks?.data) ? order.tasks.data : [];
  const observed =
    order?.tareas_con_observacion ?? tasks.map((task, indice) => ({ ...task, indice }));
  observed.forEach((task) => {
    const idx = task.indice;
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

/** Secciones de la pantalla donde aparece una orden. Casi siempre es una sola. */
export const getReviewSections = (order) => {
  const status = Number(order?.info?.status);
  const reviewed = hasAdminReview(order) ? "reviewed" : "pending";
  if (status === 3) return [`annulled:${reviewed}`];
  if (status === 4) return [`expired:${reviewed}`];
  if (status !== 2) return [];

  const checklist = order?.info?.checkListDict;
  const signed = hasSupervisorSignature(checklist);
  const approved = hasAdminApproval(checklist);
  const isDone = () =>
    hasCompletedChecklist(checklist) && areAllTasksCompleted(order);

  const sections = [];
  if (signed && approved) sections.push("approved");
  else if (!signed && isDone()) sections.push("awaiting_supervisor");
  else if (signed && isDone()) {
    const hasComments = extractOrderComments(order).length > 0;
    sections.push(hasComments ? "pending:has_comments" : "pending:no_comments");
  }
  if (isOrderChecklistEmpty(order) && !isOrderExecutionDateToday(order)) {
    sections.push(`no_checklist:${reviewed}`);
  }
  return sections;
};

export const matchesReviewFilters = (order, filters = {}) => {
  const { machine, service, unit, speciality, week, date, search } = filters;
  return (
    matchesMachine(order, machine) &&
    matchesService(order, service) &&
    matchesUnit(order, unit) &&
    (!speciality || Number(order?.info?.Especialidad_id) === Number(speciality)) &&
    (!week || extractOrderWeek(order) === Number(week)) &&
    (!date || extractOrderFechaFin(order) === date) &&
    matchesSearchTerm(order, search)
  );
};

/** Cuántas órdenes hay en cada sección. */
export const countReviewSections = (orders, filters) => {
  const counts = Object.fromEntries(REVIEW_SECTIONS.map((section) => [section, 0]));
  orders.forEach((order) => {
    if (!matchesReviewFilters(order, filters)) return;
    getReviewSections(order).forEach((section) => {
      counts[section] += 1;
    });
  });
  return counts;
};

/** Semanas y unidades que existen, para llenar los filtros. */
export const getReviewOptions = (orders) => {
  const weeks = new Map();
  orders.forEach((order) => {
    const info = extractOrderWeekInfo(order);
    if (!info) return;
    const key = `${info.year}-${info.week}`;
    weeks.set(key, { ...info, count: (weeks.get(key)?.count || 0) + 1 });
  });
  return {
    weeks: [...weeks.values()].sort((a, b) => b.year - a.year || b.week - a.week),
    units: getAvailableUnits(orders, { sortBy: "total" }).map(({ unit, total }) => ({
      unit,
      total,
    })),
  };
};
