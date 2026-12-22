/**
 * Vista de Supervisor
 * funciona como modulo central para supervisores y acceso a otras vistas.
 */

import React, { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router";
import AssignOrden from "@/components/supervisor/component_assignOrden";
import ReviewOrder from "@/components/supervisor/component_reviewOrder";
import ReassignOrder from "@/components/supervisor/component_reassignOrder";
import OrdersMetrics from "@/components/metricas/OrdersMetrics";
//import Dashboard from "@/pages/Dashboard";
import Planificado from "@/components/Planificado";
import { useAuth } from "@/Context/AuthContext";
import { listOrdersSupervisor } from "@/utils/APIdb";

function SupervisorMetrics() {
  const { user } = useAuth();
  const speciality = Number(user?.speciality);
  const loadOrders = useCallback(
    () => listOrdersSupervisor(speciality),
    [speciality],
  );
  return <OrdersMetrics loadOrders={loadOrders} showSpeciality={false} />;
}

export default function Supervisor() {
  const [searchParams] = useSearchParams();
  const tabs = useMemo(
    () => [
      {
        id: "assign",
        label: "Asignar",
        content: <AssignOrden />,
      },
      {
        id: "reassign",
        label: "Reasignar",
        content: <ReassignOrder />,
      },
      {
        id: "review",
        label: "Revisión",
        content: <ReviewOrder />,
      },
      {
        id: "ordersStats",
        label: "Métricas",
        content: <SupervisorMetrics />,
      },
      {
        id: "planificado",
        label: "Planificado",
        content: <Planificado />,
      },
    ],
    []
  );

  const activeTab = searchParams.get("tab") || tabs[0].id;
  const currentTab = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];

  return (
    <div className="max-w-8xl">
      {currentTab.content}
    </div>
  );
}

