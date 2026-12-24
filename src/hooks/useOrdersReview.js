import { useEffect, useState, useSyncExternalStore } from "react";
import { subscribeToOrdersChanged } from "@/utils/ordersChanged";
import { createReviewStore } from "@/utils/reviewStore";

const FILTER_DELAY_MS = 300;

/** `sections` y `filters` tienen que venir memorizados: cada cambio consulta. */
export function useOrdersReview(sections, filters) {
  const [store] = useState(() => createReviewStore({ sections, filters }));
  const state = useSyncExternalStore(store.subscribe, store.getState);

  useEffect(() => {
    store.reload();
    // Sin conexión solo se ve lo guardado en el equipo: al volver se pide el resto.
    window.addEventListener("online", store.reload);
    const unsubscribe = subscribeToOrdersChanged(store);
    return () => {
      window.removeEventListener("online", store.reload);
      unsubscribe();
    };
  }, [store]);

  useEffect(() => {
    store.show(sections);
  }, [store, sections]);

  useEffect(() => {
    if (filters === store.getFilters()) return undefined;
    // Espera a que se termine de escribir antes de consultar.
    const timer = setTimeout(() => store.setFilters(filters), FILTER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [store, filters]);

  return { ...state, reload: store.reload, loadMore: store.loadMore, getCodes: store.getCodes };
}
