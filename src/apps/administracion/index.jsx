import { lazy } from "react";

const Frame = ({ children }) => (
  <div className="max-w-8xl">
    <div className="p-4">{children}</div>
  </div>
);

export default {
  id: "administracion",
  path: "/admin",
  title: "Administrar",
  roles: ["admin"],
  card: {
    description: "Quién usa SIGEM y con qué datos.",
    items: [
      { text: "Usuarios, roles y especialidades" },
      { text: "Carga de órdenes" },
      { text: "Respaldos" },
    ],
    accent: "text-blue-700 bg-blue-50",
    icon: "M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1M15 4v4M9 10v4M17 16v4",
  },
  tabs: [
    {
      id: "userManager",
      label: "Usuarios",
      title: "Administración de Usuarios",
      Screen: lazy(() => import("./UserManager")),
    },
    {
      id: "adminTools",
      label: "Herramientas",
      title: "Herramientas y Respaldos",
      Screen: lazy(() => import("./AdminTools")),
    },
  ],
  // Enlaces guardados de cuando estas pestañas vivían aquí.
  movedTabs: {
    ordersManager: "/metricas?tab=ordenes",
    planificado: "/metricas?tab=planificado",
    ordersStats: "/metricas",
    ordersPDF: "/metricas?tab=pdf",
  },
  Frame,
};
