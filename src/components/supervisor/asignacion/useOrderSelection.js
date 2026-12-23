import { useMemo, useState } from "react";
import { NO_FILTERS, filterOrders, getFilterOptions } from "@/utils/assignableOrders";

const PAGE_SIZE = 15;

/** Filtros, páginas y órdenes marcadas de una lista. */
export function useOrderSelection(orders) {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [marked, setMarked] = useState([]);
  const [wantedPage, setPage] = useState(0);

  const filtered = useMemo(() => filterOrders(orders, filters), [orders, filters]);
  const options = useMemo(() => getFilterOptions(orders, filters), [orders, filters]);

  // Lo que ya no se ve deja de estar marcado: nunca se cambia una orden oculta.
  const allCodes = useMemo(() => filtered.map((order) => Number(order.code)), [filtered]);
  const selected = useMemo(() => {
    const visible = new Set(allCodes);
    return marked.filter((code) => visible.has(code));
  }, [marked, allCodes]);

  const pages = Math.ceil(filtered.length / PAGE_SIZE);
  const page = Math.max(0, Math.min(wantedPage, pages - 1));
  const visibleOrders = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const change = (key, value) => {
    const next = {
      ...filters,
      [key]: value,
      // Una unidad es de una máquina o de un servicio, nunca de los dos.
      ...(key === "machine" ? { service: "", unit: [] } : {}),
      ...(key === "service" ? { machine: "", unit: [] } : {}),
    };
    const visible = new Set(filterOrders(orders, next).map((order) => Number(order.code)));
    setFilters(next);
    // Lo oculto se desmarca aquí para que no reaparezca marcado al quitar el filtro.
    setMarked(selected.filter((code) => visible.has(code)));
    setPage(0);
  };

  return {
    filters,
    change,
    active: Object.keys(NO_FILTERS).some((key) =>
      Array.isArray(filters[key]) ? filters[key].length > 0 : filters[key] !== NO_FILTERS[key],
    ),
    reset: () => {
      setMarked(selected);
      setFilters(NO_FILTERS);
      setPage(0);
    },
    options,
    filtered,
    visibleOrders,
    allCodes,
    pageCodes: visibleOrders.map((order) => Number(order.code)),
    urgentCodes: filtered
      .filter((order) => order.isOverdue || order.isNearDue)
      .map((order) => Number(order.code)),
    selected,
    select: setMarked,
    toggle: (code) =>
      setMarked(
        selected.includes(code) ? selected.filter((item) => item !== code) : [...selected, code],
      ),
    page,
    pages,
    setPage,
  };
}
