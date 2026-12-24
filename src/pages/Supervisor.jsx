/**
 * Vista de Supervisor
 * funciona como modulo central para supervisores y acceso a otras vistas.
 */

import React, { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router";
import SupervisorCalendar from "@/components/supervisor/SupervisorCalendar";
import NoMachine from "@/components/NoMachine";
import { Empty } from "@/components/supervisor/asignacion/pieces";
import ReviewOrder from "@/components/supervisor/component_reviewOrder";
import OrdersMetrics from "@/components/metricas/OrdersMetrics";
//import Dashboard from "@/pages/Dashboard";
import Planificado from "@/components/Planificado";
import { useAuth } from "@/Context/AuthContext";
import { listOrdersSupervisor } from "@/utils/APIdb";
import { getUserMachine } from "@/utils/maintenancePlan";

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
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const tabs = useMemo(
    () => [
      {
        id: "assign",
        label: "Asignar",
        content: <SupervisorCalendar />,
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

  // Todo lo que ve es de su especialidad: sin una, no hay nada que mostrar.
  if (!parseInt(user?.speciality, 10)) {
    return (
      <Empty title="Tu cuenta no tiene especialidad">Pídele al administrador que te asigne una para ver tus pautas.</Empty>
    );
  }
  if (getUserMachine(user) === null) return <NoMachine />;

  return (
    <div className="max-w-8xl">
      {currentTab.content}
    </div>
  );
}

