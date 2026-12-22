/** Módulo de Métricas del administrador: indicadores y generación de PDF. */
import { useLocation, useNavigate, useSearchParams } from "react-router";
import OrdersMetrics from "@/components/metricas/OrdersMetrics";
import OrdersPdf from "@/components/metricas/OrdersPdf";
import { listOrders } from "@/utils/APIdb";

export default function Metricas() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  if (searchParams.get("tab") === "pdf") {
    return (
      <OrdersPdf
        key={location.key}
        loadOrders={listOrders}
        initialCodes={location.state?.codes}
      />
    );
  }
  return (
    <OrdersMetrics
      loadOrders={listOrders}
      onSendToPdf={(codes) => navigate("/metricas?tab=pdf", { state: { codes } })}
    />
  );
}
