import { lazy } from "react";
import { NoMachine, useAuth } from "@/core/session";
import { lacksMachines } from "@/core/people";
import { Planificado } from "@/modules/planificacion";
import { Empty } from "@/shared/Empty";

function Frame({ children }) {
  const { user } = useAuth();
  // Todo lo que ve es de su especialidad: sin una, no hay nada que mostrar.
  if (!parseInt(user?.speciality, 10)) {
    return (
      <Empty title="Tu cuenta no tiene especialidad">
        Pídele al administrador que te asigne una para ver tus pautas.
      </Empty>
    );
  }
  if (lacksMachines(user)) return <NoMachine />;
  return <div className="max-w-8xl">{children}</div>;
}

export default {
  id: "supervision",
  path: "/supervisor",
  title: "Supervisión",
  roles: ["supervisor"],
  card: {
    description: "Las pautas de tu especialidad y tu equipo.",
    items: [{ text: "Asignar" }, { text: "Revisión" }, { text: "Métricas" }, { text: "Planificado" }],
    accent: "text-amber-700 bg-amber-50",
    icon: "M5 5h14v15H5zM8 3v4M16 3v4M5 10h14M9 15l2 2 4-4",
  },
  tabs: [
    {
      id: "assign",
      label: "Asignar",
      title: "Asignar las pautas de cada día al equipo",
      Screen: lazy(() => import("./SupervisorCalendar")),
    },
    {
      id: "review",
      label: "Revisión",
      title: "Revisión de Órdenes",
      Screen: lazy(() => import("./ReviewOrder")),
    },
    {
      id: "ordersStats",
      label: "Métricas",
      title: "Métricas y Agrupación de Órdenes",
      Screen: lazy(() => import("./SupervisorMetrics")),
    },
    {
      id: "planificado",
      label: "Planificado",
      title: "Planificado",
      Screen: Planificado,
    },
  ],
  Frame,
};
