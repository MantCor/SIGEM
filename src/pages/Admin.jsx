/**
 * Vista de Administrador
 * funciona como modulo central para administradores y acceso a otras vistas.
 */

import React, { useMemo } from "react";
import { useSearchParams } from "react-router";
import UserManager from "@/components/administrador/component_userManager";
import OrdersManager from "@/components/administrador/component_ordersManager";
import OrdersStats from "@/components/administrador/component_ordersStats";
import OrderPDF from "@/components/administrador/component_orderPDF";
import Planificado from "@/components/Planificado";
import AdminTools from "@/components/administrador/component_adminTools";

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
        label: "Revisar Órdenes",
        content: <OrdersManager />,
      },
      {
        id: "ordersStats",
        label: "Métricas de Órdenes",
        content: <OrdersStats />,
      },
      {
        id: "ordersPDF",
        label: "Generar PDF",
        content: <OrderPDF />,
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

  return (
    <div className="max-w-8xl">
      <div className="p-4">{currentTab.content}</div>
    </div>
  );
}
