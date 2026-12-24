import { useNavigate } from "react-router";
import { OrdersMetrics } from "@/modules/indicadores/ui";
import { listOrders } from "@/modules/ordenes";

export default function Summary() {
  const navigate = useNavigate();
  return (
    <OrdersMetrics
      loadOrders={listOrders}
      onSendToPdf={(codes) => navigate("/metricas?tab=pdf", { state: { codes } })}
    />
  );
}
