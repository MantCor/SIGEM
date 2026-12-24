import { lazy } from "react";
import { Planificado, RequestsProvider, useRequests } from "@/modules/planificacion";

function RequestsBadge() {
  const { requests } = useRequests();
  if (!requests.length) return null;
  return (
    <span className="tag bg-warn-soft text-warn-ink" title="Solicitudes por responder">
      {requests.length}
      <span className="sr-only"> por responder</span>
    </span>
  );
}

function RequestsNotice() {
  const { requests } = useRequests();
  if (!requests.length) return null;
  return (
    <span className="tag ml-2 bg-warn-soft text-warn-ink">
      {requests.length} {requests.length === 1 ? "solicitud" : "solicitudes"} por responder
    </span>
  );
}

export default {
  id: "metricas",
  path: "/metricas",
  title: "Métricas",
  roles: ["admin", "metricas"],
  card: {
    description: "El plan de mantención y sus resultados.",
    items: [
      { text: "Planificado", Badge: RequestsNotice },
      { text: "Órdenes" },
      { text: "Cumplimiento y vencidas" },
      { text: "Generar PDF" },
    ],
    accent: "text-emerald-700 bg-emerald-50",
    icon: "M4 20h16M7 16v-5M12 16V6M17 16v-8",
  },
  tabs: [
    {
      id: "resumen",
      label: "Métricas",
      title: "Métricas de Órdenes",
      Screen: lazy(() => import("./Summary")),
    },
    // El rol "Solo métricas y PDF" no puede cambiar órdenes: no ve las dos que siguen.
    {
      id: "planificado",
      label: "Planificado",
      title: "Plan de mantención",
      roles: ["admin"],
      Badge: RequestsBadge,
      Screen: Planificado,
    },
    {
      id: "ordenes",
      label: "Órdenes",
      title: "Todas las órdenes y su segunda aprobación",
      roles: ["admin"],
      Screen: lazy(() => import("./OrdersManager")),
    },
    {
      id: "pdf",
      label: "Generar PDF",
      title: "Generación de PDF",
      Screen: lazy(() => import("./PdfScreen")),
    },
  ],
  Provider: RequestsProvider,
};
