/**
 * Entrada del administrador: elige a qué módulo ir después de iniciar sesión.
 */
import { Link } from "react-router";
import { useAuth } from "@/Context/AuthContext";
import { useUnlockRequests } from "@/Context/UnlockRequestsContext";

const MODULES = [
  {
    to: "/admin",
    title: "Administrar",
    description: "Quién usa SIGEM y con qué datos.",
    items: ["Usuarios, roles y especialidades", "Carga de órdenes", "Respaldos"],
    accent: "text-blue-700 bg-blue-50",
    icon: "M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1M15 4v4M9 10v4M17 16v4",
  },
  {
    to: "/metricas",
    title: "Métricas",
    description: "El plan de mantención y sus resultados.",
    items: ["Planificado", "Órdenes", "Cumplimiento y vencidas", "Generar PDF"],
    accent: "text-emerald-700 bg-emerald-50",
    icon: "M4 20h16M7 16v-5M12 16V6M17 16v-8",
  },
];

export default function Inicio() {
  const { user } = useAuth();
  const { requests } = useUnlockRequests();

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:py-14">
      <h1 className="text-2xl font-bold text-slate-900">Hola, {user?.name}</h1>
      <p className="mt-1 text-slate-600">¿Qué quieres hacer?</p>

      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
        {MODULES.map((module) => (
          <Link
            key={module.to}
            to={module.to}
            className="flex flex-col rounded-xl border border-slate-200 bg-white p-6 transition-colors hover:border-blue-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <span
              className={`flex size-12 items-center justify-center rounded-lg ${module.accent}`}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="size-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <path d={module.icon} />
              </svg>
            </span>
            <span className="mt-4 text-xl font-bold text-slate-900">
              {module.title}
            </span>
            <span className="mt-1 text-sm text-slate-600">
              {module.description}
            </span>
            <ul className="mt-4 space-y-1 text-sm text-slate-700">
              {module.items.map((item) => (
                <li key={item}>
                  {item}
                  {item === "Planificado" && requests.length ? (
                    <span className="tag ml-2 bg-warn-soft text-warn-ink">
                      {requests.length} {requests.length === 1 ? "solicitud" : "solicitudes"} por responder
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </Link>
        ))}
      </div>
    </div>
  );
}
