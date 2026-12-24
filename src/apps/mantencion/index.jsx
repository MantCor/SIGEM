import { lazy } from "react";
import { ChecklistProvider, useChecklistWork } from "./ChecklistContext";
import ExitGuard from "./ExitGuard";

// Las dos pestañas son la misma pantalla: así no se pierden sus filtros al cambiar.
const Mantenedor = lazy(() => import("./Mantenedor"));

const WhenThereIsWork = ({ children }) => (useChecklistWork().isVisible ? children : null);

const PendingBadge = () =>
  useChecklistWork().completed.length ? (
    <span className="tag bg-warn-soft text-warn-ink">Pendiente</span>
  ) : null;

export default {
  id: "mantencion",
  path: "/mantenedor",
  title: "Mantención",
  roles: ["mantenedor"],
  card: {
    description: "Las pautas que tienes asignadas.",
    items: [{ text: "Mis órdenes" }, { text: "Checklist" }],
    accent: "text-violet-700 bg-violet-50",
    icon: "M9 5h11M9 12h11M9 19h11M4 5h1M4 12h1M4 19h1",
  },
  tabs: [
    {
      id: "orders",
      label: "Mis órdenes",
      title: "Órdenes de Trabajo Asignadas",
      Screen: Mantenedor,
    },
    {
      id: "checklist",
      label: "Checklist",
      title: "Checklist de las pautas que completaste",
      Gate: WhenThereIsWork,
      Badge: PendingBadge,
      Screen: Mantenedor,
    },
  ],
  routes: [
    { path: "orden/:code", Screen: lazy(() => import("./OrderDetail")) },
    { path: "orden/:code/tarea/:taskIndex", Screen: lazy(() => import("./TaskDetail")) },
  ],
  Provider: ChecklistProvider,
  ExitGuard,
};
