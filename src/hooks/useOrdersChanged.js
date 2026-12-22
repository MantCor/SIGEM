import { useEffect, useEffectEvent } from "react";
import { applyChangedOrders, subscribeToOrdersChanged } from "@/utils/ordersChanged";

/**
 * Mantiene al día una lista de órdenes sin volver a descargarla.
 * `belongs` dice si una orden corresponde a esa lista.
 */
export function useOrdersChanged({ setOrders, reload, belongs }) {
  const apply = useEffectEvent((changed) =>
    setOrders((current) => applyChangedOrders(current, changed, belongs)),
  );
  const onReload = useEffectEvent(() => reload());

  useEffect(
    () => subscribeToOrdersChanged({ apply: (changed) => apply(changed), reload: () => onReload() }),
    [],
  );
}
