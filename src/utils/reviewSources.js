/**
 * De dónde salen las órdenes de Revisar Órdenes. Las dos fuentes responden a lo
 * mismo (open, list, codes), así la pantalla no necesita saber cuál está usando:
 *
 * - servidor: pide solo lo que se ve.
 * - memoria: trabaja sobre órdenes ya descargadas. Se usa sin conexión, con lo
 *   guardado en el equipo, o si al servidor le falta la migración.
 */
import {
  flushOfflineQueue,
  hasStatus,
  isTransientError,
  listOrdersReview,
  throwIfError,
  toRejection,
} from "@/utils/APIdb";
import { matchesMachine, matchesService, matchesUnit } from "@/utils/orderFilters";
import {
  REVIEW_PAGE_SIZE,
  countReviewSections,
  getReviewOptions,
  getReviewSections,
  matchesReviewFilters,
} from "@/utils/orderReview";
import { applyChangedOrders } from "@/utils/ordersChanged";
import { supabase } from "@/utils/supabase";

const byCode = (a, b) => Number(a.code) - Number(b.code);

/** La máquina y el servicio se deducen de la unidad, así que viajan como unidades. */
const toServerFilters = (filters, units) => {
  const { machine, service, unit, speciality, week, date } = filters;
  const search = filters.search?.trim();
  const result = {};
  if (machine || service || unit) {
    result.unidades = units
      .map((option) => option.unit)
      .filter(
        (name) =>
          matchesMachine(name, machine) &&
          matchesService(name, service) &&
          matchesUnit(name, unit),
      );
  }
  if (speciality) result.especialidad = Number(speciality);
  if (week) result.semana = Number(week);
  if (date) result.fecha = date;
  if (search) result.texto = search;
  return result;
};

const toSummary = (row) => ({ ...row, code: Number(row.code), resumen: true });

export function createServerSource() {
  let units = [];
  const call = async (name, args) => throwIfError(await supabase.rpc(name, args));

  return {
    mode: "server",
    async open(sections, filters, { withOptions = false } = {}) {
      const data = await call("abrir_ordenes_revision", {
        p_secciones: sections,
        p_filtros: toServerFilters(filters, units),
        p_opciones: withOptions,
        p_limite: REVIEW_PAGE_SIZE,
      });
      if (withOptions) units = data.options.units;
      return {
        counts: data.counts,
        options: data.options,
        pages: Object.fromEntries(
          sections.map((section) => [section, (data.pages[section] || []).map(toSummary)]),
        ),
      };
    },
    async list(section, filters, after) {
      const rows = await call("listar_ordenes_revision", {
        p_seccion: section,
        p_filtros: toServerFilters(filters, units),
        p_despues_de: after,
        p_limite: REVIEW_PAGE_SIZE,
      });
      return rows.map(toSummary);
    },
    async codes(section, filters) {
      const codes = await call("codigos_ordenes_revision", {
        p_seccion: section,
        p_filtros: toServerFilters(filters, units),
      });
      return codes.map(Number);
    },
    apply() {},
  };
}

export function createMemorySource(initialOrders, mode) {
  let orders = initialOrders.toSorted(byCode);
  const select = (section, filters) =>
    orders.filter(
      (order) =>
        getReviewSections(order).includes(section) && matchesReviewFilters(order, filters),
    );
  const list = async (section, filters, after) =>
    select(section, filters)
      .filter((order) => Number(order.code) > after)
      .slice(0, REVIEW_PAGE_SIZE);

  return {
    mode,
    async open(sections, filters, { withOptions = false } = {}) {
      const pages = await Promise.all(sections.map((section) => list(section, filters, 0)));
      return {
        counts: countReviewSections(orders, filters),
        options: withOptions ? getReviewOptions(orders) : null,
        pages: Object.fromEntries(sections.map((section, i) => [section, pages[i]])),
      };
    },
    list,
    codes: async (section, filters) =>
      select(section, filters).map((order) => Number(order.code)),
    apply(changed) {
      orders = applyChangedOrders(orders, changed, hasStatus(2, 3, 4)).sort(byCode);
    },
  };
}

// PostgREST responde así cuando la función no existe: falta aplicar la migración.
const isMissingMigration = (error) => ["PGRST202", "42883"].includes(error?.code);
const isDisconnected = (error) => !navigator.onLine || (!error?.status && isTransientError(error));

/** Abre la pantalla con la mejor fuente disponible. */
export async function openReview(sections, filters) {
  const open = async (source) => ({
    source,
    result: await source.open(sections, filters, { withOptions: true }),
  });
  let mode = "offline";
  if (navigator.onLine) {
    await flushOfflineQueue();
    try {
      return await open(createServerSource());
    } catch (error) {
      if (isMissingMigration(error)) mode = "complete";
      else if (!isDisconnected(error)) throw isTransientError(error) ? error : toRejection(error);
    }
  }
  return open(createMemorySource(await listOrdersReview(), mode));
}
