import { Fragment, useEffect, useRef } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { getMachineLabel } from "@/core/machines";
import { VIEWS, getMachineLimit } from "@/core/people";
import { useAuth } from "@/core/session";
import { HOME_PATH, LOGIN_PATH, findApp, getActiveTab, getAppsFor, getHome, getTabs, useApps } from "./apps";
import ThemeMenu from "./ThemeMenu";

const listTitles = (apps) =>
  new Intl.ListFormat("es", { type: "conjunction" }).format(apps.map(({ title }) => title));

// Una aplicación puede preguntar algo antes de cerrar la sesión (ver ExitGuard).
const ExitNow = ({ onExit, children }) => children(onExit);

export default function Header() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const { user, logout } = useAuth();
  const apps = useApps();

  const isHome = pathname === HOME_PATH;
  const ownApps = getAppsFor(apps, user?.role);
  const app = findApp(ownApps, pathname) ?? ownApps[0];
  const tabs = !app || user.hasTemporaryPassword || isHome ? [] : getTabs(app, user.role);
  const activeTabId = app ? getActiveTab(app, user.role, searchParams.get("tab")).id : "";
  const ExitGuard = ownApps.find((own) => own.ExitGuard)?.ExitGuard ?? ExitNow;

  const handleNavigateHome = () => navigate(user ? getHome(apps, user.role) : LOGIN_PATH);

  const accountText = user
    ? [
        user.roleName || VIEWS[user.role]?.label || user.role,
        getMachineLimit(user)?.map(getMachineLabel).join(", "),
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  // En teléfono las pestañas no siempre caben: deja a la vista la que está abierta.
  const mobileNavRef = useRef(null);
  useEffect(() => {
    mobileNavRef.current
      ?.querySelector("[aria-current]")
      ?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [activeTabId]);

  const renderTab = ({ id, label, title, Badge, Gate = Fragment }) => {
    const isActive = activeTabId === id;
    return (
      <Gate key={id}>
        <button
          type="button"
          onClick={() => navigate(`${app.path}?tab=${id}`)}
          title={title}
          aria-current={isActive ? "page" : undefined}
          className={`flex min-h-12 shrink-0 cursor-pointer items-center justify-center gap-2 border-b-2 px-2.5 text-sm whitespace-nowrap transition-colors lg:px-4 ${
            isActive
              ? "border-accent-ink font-semibold text-accent-ink"
              : "border-transparent font-medium text-ink-2 hover:text-ink"
          }`}
        >
          {label}
          {Badge ? <Badge /> : null}
        </button>
      </Gate>
    );
  };

  return (
    <header className="relative z-30 w-full shrink-0 border-b border-line bg-surface">
      <div className="px-3 sm:px-5">
        <div className="flex h-14 items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleNavigateHome}
            className="btn btn-ghost shrink-0 px-2 text-lg font-bold text-ink"
            title="Ir al inicio"
          >
            <svg
              aria-hidden="true"
              className="size-5 text-accent-ink"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 10.5 12 3l9 7.5" />
              <path d="M5 10v10h14V10" />
              <path d="M9 20v-6h6v6" />
            </svg>
            SIGEM
          </button>

          {tabs.length > 0 ? (
            <nav
              className="hidden h-full items-stretch md:flex"
              aria-label="Navegación de módulos"
            >
              {tabs.map(renderTab)}
            </nav>
          ) : null}

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {user ? (
              <div className="mr-1 hidden max-w-36 text-right text-xs leading-tight lg:block">
                <div className="truncate font-semibold text-ink" title={user.name}>
                  {user.name}
                </div>
                <div className="truncate text-ink-2" title={accountText}>
                  {accountText}
                </div>
              </div>
            ) : null}
            <ThemeMenu />
            {ownApps.length > 1 && !user.hasTemporaryPassword && !isHome ? (
              <button
                type="button"
                className="btn px-3"
                onClick={() => navigate(HOME_PATH)}
                title={`Volver a elegir entre ${listTitles(ownApps)}`}
              >
                <span className="hidden sm:inline">Cambiar módulo</span>
                <span className="sm:hidden">Módulos</span>
              </button>
            ) : null}
            {user ? (
              <ExitGuard onExit={logout}>
                {(exit) => (
                  <button type="button" className="btn px-3" onClick={exit} title="Cerrar sesión">
                    Salir
                  </button>
                )}
              </ExitGuard>
            ) : null}
          </div>
        </div>
      </div>

      {tabs.length > 0 ? (
        <nav
          ref={mobileNavRef}
          className={`flex border-t border-line md:hidden ${
            tabs.length > 3 ? "overflow-x-auto px-1" : "*:flex-1"
          }`}
          aria-label="Navegación de módulos móvil"
        >
          {tabs.map(renderTab)}
        </nav>
      ) : null}
    </header>
  );
}
