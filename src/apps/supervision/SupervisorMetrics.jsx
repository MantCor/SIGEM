import { useCallback } from "react";
import { useAuth } from "@/core/session";
import { OrdersMetrics } from "@/modules/indicadores/ui";
import { listOrdersSupervisor } from "@/modules/ordenes";

export default function SupervisorMetrics() {
  const { user } = useAuth();
  const speciality = Number(user?.speciality);
  const loadOrders = useCallback(() => listOrdersSupervisor(speciality), [speciality]);
  return <OrdersMetrics loadOrders={loadOrders} showSpeciality={false} />;
}
