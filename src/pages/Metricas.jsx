/** Módulo de Métricas: indicadores, plan de mantención, órdenes y PDF. */
import { useLocation, useNavigate, useSearchParams } from "react-router";
import OrdersMetrics from "@/components/metricas/OrdersMetrics";
import OrdersPdf from "@/components/metricas/OrdersPdf";
import OrdersManager from "@/components/administrador/component_ordersManager";
import Planificado from "@/components/Planificado";
import { useAuth } from "@/Context/AuthContext";
import { listOrders } from "@/utils/APIdb";

export default function Metricas() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const tab = searchParams.get("tab");

  // El rol "Solo métricas y PDF" no puede cambiar órdenes: no ve estas pestañas.
  if (user?.role === "admin" && tab === "planificado") return <Planificado />;
  if (user?.role === "admin" && tab === "ordenes") {
    return (
      <div className="p-4">
        <OrdersManager />
      </div>
    );
  }
  if (tab === "pdf") {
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
