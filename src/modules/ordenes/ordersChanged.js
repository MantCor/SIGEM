const EVENT = "orders:changed";

/**
 * Avisa a las pantallas abiertas que cambiaron órdenes.
 * Con `orders`, cada pantalla actualiza solo esas. Sin `orders` no se sabe qué
 * cambió (una carga masiva, por ejemplo) y hay que volver a pedir la lista.
 */
export function notifyOrdersChanged(reason, orders = null) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(EVENT, {
      detail: {
        reason,
        orders,
        codes: orders ? orders.map((order) => Number(order.code)) : null,
        ts: Date.now(),
      },
    }),
  );
}

export function subscribeToOrdersChanged({ apply, reload }) {
  const handle = ({ detail }) =>
    detail?.orders ? apply(detail.orders) : reload();
  window.addEventListener(EVENT, handle);
  return () => window.removeEventListener(EVENT, handle);
}

/**
 * Lleva los cambios a una lista ya cargada: actualiza las órdenes que tiene,
 * quita las que dejaron de corresponderle y agrega las que ahora le corresponden.
 */
export function applyChangedOrders(list, changed, belongs = () => true) {
  const pending = new Map(changed.map((order) => [Number(order.code), order]));
  const updated = list.flatMap((order) => {
    const change = pending.get(Number(order.code));
    if (!change) return [order];
    pending.delete(Number(order.code));
    const next = { ...order, ...change };
    return belongs(next) ? [next] : [];
  });
  return [...updated, ...[...pending.values()].filter(belongs)];
}
