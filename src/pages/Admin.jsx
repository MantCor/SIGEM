/**
 * Vista de Administrador
 * funciona como modulo central para administradores y acceso a otras vistas.
 */

import React, { useMemo } from "react";
import { Navigate, useSearchParams } from "react-router";
import UserManager from "@/components/administrador/component_userManager";
import OrdersManager from "@/components/administrador/component_ordersManager";
import Planificado from "@/components/Planificado";
import AdminTools from "@/components/administrador/component_adminTools";

// Enlaces guardados de cuando estas pestañas vivían aquí
const MOVED_TABS = {
  ordersStats: "/metricas",
  ordersPDF: "/metricas?tab=pdf",
};

export default function Admin() {
  const tabs = useMemo(
    () => [
      {
        id: "userManager",
        label: "Administración de Usuarios",
        content: <UserManager />,
      },
      {
        id: "ordersManager",
        label: "Órdenes",
        content: <OrdersManager />,
      },
      {
        id: "planificado",
        label: "Planificado",
        content: <Planificado />,
      },
      {
        id: "adminTools",
        label: "Herramientas",
        content: <AdminTools />,
      },
    ],
    []
  );

  const [searchParams] = useSearchParams();
  const activeTab = searchParams.get("tab") || tabs[0].id;
  const currentTab = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];

  if (MOVED_TABS[activeTab]) {
    return <Navigate to={MOVED_TABS[activeTab]} replace />;
  }

  return (
    <div className="max-w-8xl">
      {/* Planificado trae su propio margen */}
      <div className={currentTab.id === "planificado" ? "" : "p-4"}>{currentTab.content}</div>
    </div>
  );
}
