/**
 * Estado de Revisar Órdenes: contadores, opciones de filtro y las páginas ya
 * pedidas de cada sección. No depende de React para poder probarlo solo.
 */
import {
  REVIEW_PAGE_SIZE,
  getReviewSections,
  matchesReviewFilters,
} from "@/utils/orderReview";
import { openReview } from "@/utils/reviewSources";

// Si al aprobar quedan menos que estas en pantalla, se pide la página siguiente.
const MIN_VISIBLE = 10;

const toList = (orders) => ({
  orders,
  cursor: orders.length ? Number(orders.at(-1).code) : 0,
  hasMore: orders.length === REVIEW_PAGE_SIZE,
  loading: false,
});

export function createReviewStore({ sections = [], filters = {} } = {}) {
  let state = {
    mode: null,
    loading: false,
    error: null,
    counts: {},
    options: { weeks: [], units: [] },
    lists: {},
  };
  let source = null;
  let visible = sections;
  let current = filters;
  // Una respuesta solo vale si nadie cambió los filtros ni recargó entretanto.
  let version = 0;
  let countsVersion = 0;
  // Cambios guardados mientras hay consultas en camino: su respuesta puede ser
  // anterior al cambio y hay que volver a aplicarlo encima.
  let running = 0;
  let recentChanges = [];
  const listeners = new Set();

  const update = (partial) => {
    state = { ...state, ...partial };
    listeners.forEach((listener) => listener());
  };

  const patchList = (section, list, changed) => {
    const codes = new Set(changed.map((order) => Number(order.code)));
    const belongs = (order) =>
      getReviewSections(order).includes(section) &&
      matchesReviewFilters(order, current) &&
      // Más allá de lo cargado llegará con su página.
      (!list.hasMore || Number(order.code) <= list.cursor);
    return {
      ...list,
      orders: [
        ...list.orders.filter((order) => !codes.has(Number(order.code))),
        ...changed.filter(belongs),
      ].sort((a, b) => Number(a.code) - Number(b.code)),
    };
  };

  /** Ejecuta una consulta y entrega el resultado solo si sigue siendo vigente. */
  const run = async (query, apply) => {
    const started = version;
    running += 1;
    try {
      const result = await query();
      if (started === version) apply(result);
    } catch (error) {
      if (started === version) {
        console.error("[Revisar Órdenes] No se pudo consultar:", error);
        update({
          loading: false,
          error: error?.message || "No se pudieron obtener las órdenes para revisión.",
        });
      }
    } finally {
      running -= 1;
      if (!running) recentChanges = [];
    }
  };

  const showResult = ({ counts, options, pages }) => {
    const isOutdated = recentChanges.length > 0;
    update({
      mode: source.mode,
      loading: false,
      error: null,
      counts,
      options: options || state.options,
      lists: Object.fromEntries(
        Object.entries(pages).map(([section, orders]) => [
          section,
          patchList(section, toList(orders), recentChanges),
        ]),
      ),
    });
    if (isOutdated) refreshCounts();
    loadMissing();
  };

  const refreshCounts = () => {
    countsVersion += 1;
    const started = countsVersion;
    return run(
      () => source.open([], current),
      ({ counts }) => started === countsVersion && update({ counts }),
    );
  };

  const setList = (section, list) =>
    update({ lists: { ...state.lists, [section]: list } });

  const loadPage = (section) => {
    const list = state.lists[section] || { ...toList([]), hasMore: true };
    if (!source || !list.hasMore || list.loading) return undefined;
    setList(section, { ...list, loading: true });
    return run(
      () => source.list(section, current, list.cursor),
      (orders) => {
        const next = toList(orders);
        const known = state.lists[section].orders;
        const merged = {
          ...next,
          cursor: next.cursor || list.cursor,
          orders: [...known, ...orders],
        };
        setList(section, patchList(section, merged, recentChanges));
      },
    ).finally(() => {
      const latest = state.lists[section];
      if (latest?.loading && latest.cursor === list.cursor) {
        setList(section, { ...latest, loading: false });
      }
    });
  };

  const loadMissing = () => {
    if (state.loading) return;
    visible.filter((section) => !state.lists[section]).forEach(loadPage);
  };

  const reload = () => {
    version += 1;
    update({ loading: true, error: null });
    return run(
      () => openReview(visible, current),
      ({ source: next, result }) => {
        source = next;
        showResult(result);
      },
    );
  };

  return {
    getState: () => state,
    getFilters: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reload,
    loadMore: loadPage,
    setFilters(next) {
      current = next;
      if (!source) return reload();
      version += 1;
      update({ loading: true, error: null });
      return run(() => source.open(visible, current), showResult);
    },
    /** Indica qué secciones se están viendo; pide las que falten. */
    show(next) {
      visible = next;
      if (source) loadMissing();
    },
    /** Lleva a la pantalla órdenes recién guardadas, sin volver a pedir la lista. */
    apply(changed) {
      if (running) recentChanges.push(...changed);
      if (!source) return;
      source.apply(changed);
      const lists = Object.fromEntries(
        Object.entries(state.lists).map(([section, list]) => [
          section,
          patchList(section, list, changed),
        ]),
      );
      update({ lists });
      refreshCounts();
      visible
        .filter((section) => lists[section]?.orders.length < MIN_VISIBLE)
        .forEach(loadPage);
    },
    /** Todos los códigos que cumplen el filtro, aunque no estén en pantalla. */
    async getCodes(wanted) {
      if (!source) return [];
      return (
        await Promise.all(wanted.map((section) => source.codes(section, current)))
      ).flat();
    },
  };
}
