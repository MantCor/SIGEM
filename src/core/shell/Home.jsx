/** Entrada de quien tiene más de una aplicación: elige a cuál ir. */
import { Link } from "react-router";
import { useAuth } from "@/core/session";
import { getAppsFor, useApps } from "./apps";

export default function Home() {
  const { user } = useAuth();
  const apps = getAppsFor(useApps(), user?.role);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:py-14">
      <h1 className="text-2xl font-bold text-slate-900">Hola, {user?.name}</h1>
      <p className="mt-1 text-slate-600">¿Qué quieres hacer?</p>

      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
        {apps.map(({ id, path, title, card }) => (
          <Link
            key={id}
            to={path}
            className="flex flex-col rounded-xl border border-slate-200 bg-white p-6 transition-colors hover:border-blue-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <span
              className={`flex size-12 items-center justify-center rounded-lg ${card.accent}`}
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
                <path d={card.icon} />
              </svg>
            </span>
            <span className="mt-4 text-xl font-bold text-slate-900">{title}</span>
            <span className="mt-1 text-sm text-slate-600">{card.description}</span>
            <ul className="mt-4 space-y-1 text-sm text-slate-700">
              {card.items.map(({ text, Badge }) => (
                <li key={text}>
                  {text}
                  {Badge ? <Badge /> : null}
                </li>
              ))}
            </ul>
          </Link>
        ))}
      </div>
    </div>
  );
}
