import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { useAuth } from "@/Context/AuthContext";
import { getDailyChecklist } from "@/utils/APIdb";
import { VIEWS, getHome } from "@/utils/views";
import ThemeMenu from "@/Layout/ThemeMenu";

const ROLE_TABS = {
  admin: [
    {
      id: "userManager",
      label: "Usuarios",
      title: "Administración de Usuarios",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0"
        >
          <path d="M10 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM1.49 15.326a.78.78 0 0 1-.358-.442 3 3 0 0 1 4.308-3.516 6.484 6.484 0 0 0-1.905 3.959c-.023.222-.014.442.025.654a4.97 4.97 0 0 1-2.07-.655ZM16.44 15.98a4.97 4.97 0 0 0 2.07-.654.78.78 0 0 0 .357-.442 3 3 0 0 0-4.308-3.517 6.484 6.484 0 0 1 1.907 3.96 2.32 2.32 0 0 1-.026.654ZM18 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM5.304 16.19a.844.844 0 0 1-.277-.71 5 5 0 0 1 9.946 0 .843.843 0 0 1-.277.71A6.975 6.975 0 0 1 10 18a6.974 6.974 0 0 1-4.696-1.81Z" />
        </svg>
      ),
    },
    {
      id: "adminTools",
      label: "Herramientas",
      title: "Herramientas y Respaldos",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0"
        >
          <path
            fillRule="evenodd"
            d="M14.5 10a4.5 4.5 0 0 0 4.284-3.136.75.75 0 0 0-.203-.787l-2.072-2.072a.75.75 0 0 0-.787-.203A4.5 4.5 0 0 0 12.5 8.086V8a4.5 4.5 0 0 0-4.5 4.5c0 .356.042.702.122 1.034l-5.336 5.337a2.25 2.25 0 0 0 3.182 3.182l5.337-5.336c.332.08.678.122 1.034.122a4.5 4.5 0 0 0 4.5-4.5v-.086a4.5 4.5 0 0 0-2.253-2.339ZM13 13.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z"
            clipRule="evenodd"
          />
        </svg>
      ),
    },
  ],
  metricas: [
    {
      id: "resumen",
      label: "Métricas",
      title: "Métricas de Órdenes",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0"
        >
          <path d="M12 3.75a.75.75 0 0 1 .75.75v11a.75.75 0 0 1-1.5 0v-11A.75.75 0 0 1 12 3.75ZM6 8.25a.75.75 0 0 1 .75.75v6.5a.75.75 0 0 1-1.5 0V9a.75.75 0 0 1 .75-.75ZM18 11.25a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0V12a.75.75 0 0 1 .75-.75ZM2 14.25a.75.75 0 0 1 .75.75v.5a.75.75 0 0 1-1.5 0V15a.75.75 0 0 1 .75-.75Z" />
        </svg>
      ),
    },
    {
      id: "planificado",
      onlyAdmin: true,
      label: "Planificado",
      title: "Plan de mantención",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0"
        >
          <path d="M15.5 2A1.5 1.5 0 0 0 14 3.5v13a1.5 1.5 0 0 0 1.5 1.5h1a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 16.5 2h-1ZM9.5 6A1.5 1.5 0 0 0 8 7.5v9A1.5 1.5 0 0 0 9.5 18h1a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 10.5 6h-1ZM3.5 10A1.5 1.5 0 0 0 2 11.5v5A1.5 1.5 0 0 0 3.5 18h1A1.5 1.5 0 0 0 6 16.5v-5A1.5 1.5 0 0 0 4.5 10h-1Z" />
        </svg>
      ),
    },
    {
      id: "ordenes",
      onlyAdmin: true,
      label: "Órdenes",
      title: "Todas las órdenes y su segunda aprobación",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0"
        >
          <path
            fillRule="evenodd"
            d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
            clipRule="evenodd"
          />
        </svg>
      ),
    },
    {
      id: "pdf",
      label: "Generar PDF",
      title: "Generación de PDF",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0"
        >
          <path
            fillRule="evenodd"
            d="M4.5 2A1.5 1.5 0 0 0 3 3.5v13A1.5 1.5 0 0 0 4.5 18h11a1.5 1.5 0 0 0 1.5-1.5V7.621a1.5 1.5 0 0 0-.44-1.06l-4.12-4.122A1.5 1.5 0 0 0 11.378 2H4.5Zm4.75 6.75a.75.75 0 0 1 1.5 0v2.546l.943-1.048a.75.75 0 0 1 1.114 1.004l-2.25 2.5a.75.75 0 0 1-1.114 0l-2.25-2.5a.75.75 0 1 1 1.114-1.004l.943 1.048V8.75Z"
            clipRule="evenodd"
          />
        </svg>
      ),
    },
  ],
  supervisor: [
    {
      id: "assign",
      label: "Asignar",
      title: "Asignación de Órdenes",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0"
        >
          <path d="M11 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM2.615 16.428a1.224 1.224 0 0 1-.569-1.064 5.002 5.002 0 0 1 6.008-4.9 3.5 3.5 0 0 0-.045.562v1.5a3.5 3.5 0 0 0 1.5 2.875 5.02 5.02 0 0 1-6.9.027ZM14.5 10a.75.75 0 0 1 .75.75v2.5h2.5a.75.75 0 0 1 0 1.5h-2.5v2.5a.75.75 0 0 1-1.5 0v-2.5h-2.5a.75.75 0 0 1 0-1.5h2.5v-2.5a.75.75 0 0 1 .75-.75Z" />
        </svg>
      ),
    },
    {
      id: "reassign",
      label: "Reasignar",
      title: "Reasignación de Órdenes",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0"
        >
          <path
            fillRule="evenodd"
            d="M15.312 11.424a5.5 5.5 0 0 1-9.201 2.466l-.312-.311h2.433a.75.75 0 0 0 0-1.5H3.75a.75.75 0 0 0-.75.75v4.482a.75.75 0 0 0 1.5 0v-2.316l.332.332a7 7 0 0 0 11.968-3.413.75.75 0 1 0-1.488-.3l-.001.01Zm1.938-7.306a.75.75 0 0 0-1.5 0v2.316l-.332-.332a7 7 0 0 0-11.968 3.413.75.75 0 1 0 1.488.3 5.5 5.5 0 0 1 9.201-2.466l.312.311H13.5a.75.75 0 0 0 0 1.5h4.482a.75.75 0 0 0 .75-.75V4.118Z"
            clipRule="evenodd"
          />
        </svg>
      ),
    },
    {
      id: "review",
      label: "Revisión",
      title: "Revisión de Órdenes",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0"
        >
          <path
            fillRule="evenodd"
            d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
            clipRule="evenodd"
          />
        </svg>
      ),
    },
    {
      id: "ordersStats",
      label: "Métricas",
      title: "Métricas y Agrupación de Órdenes",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0"
        >
          <path d="M12 3.75a.75.75 0 0 1 .75.75v11a.75.75 0 0 1-1.5 0v-11A.75.75 0 0 1 12 3.75ZM6 8.25a.75.75 0 0 1 .75.75v6.5a.75.75 0 0 1-1.5 0V9a.75.75 0 0 1 .75-.75ZM18 11.25a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0V12a.75.75 0 0 1 .75-.75ZM2 14.25a.75.75 0 0 1 .75.75v.5a.75.75 0 0 1-1.5 0V15a.75.75 0 0 1 .75-.75Z" />
        </svg>
      ),
    },
    {
      id: "planificado",
      label: "Planificado",
      title: "Planificado",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0"
        >
          <path d="M15.5 2A1.5 1.5 0 0 0 14 3.5v13a1.5 1.5 0 0 0 1.5 1.5h1a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 16.5 2h-1ZM9.5 6A1.5 1.5 0 0 0 8 7.5v9A1.5 1.5 0 0 0 9.5 18h1a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 10.5 6h-1ZM3.5 10A1.5 1.5 0 0 0 2 11.5v5A1.5 1.5 0 0 0 3.5 18h1A1.5 1.5 0 0 0 6 16.5v-5A1.5 1.5 0 0 0 4.5 10h-1Z" />
        </svg>
      ),
    },
  ],
  mantenedor: [
    {
      id: "orders",
      label: "Mis órdenes",
      title: "Órdenes de Trabajo Asignadas",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0"
        >
          <path
            fillRule="evenodd"
            d="M5.75 2a.75.75 0 0 1 .75.75V4h7V2.75a.75.75 0 0 1 1.5 0V4h.25A2.75 2.75 0 0 1 18 6.75v8.5A2.75 2.75 0 0 1 15.25 18H4.75A2.75 2.75 0 0 1 2 15.25v-8.5A2.75 2.75 0 0 1 4.75 4H5V2.75A.75.75 0 0 1 5.75 2Zm-1 5.5c-.69 0-1.25.56-1.25 1.25v6.5c0 .69.56 1.25 1.25 1.25h10.5c.69 0 1.25-.56 1.25-1.25v-6.5c0-.69-.56-1.25-1.25-1.25H4.75Z"
            clipRule="evenodd"
          />
        </svg>
      ),
    },
    {
      id: "checklist",
      label: "Checklist diario",
      title: "Checklist Diario de Mantención y Seguridad",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0"
        >
          <path
            fillRule="evenodd"
            d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.857-9.809a.75.75 0 0 0-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 1 0-1.06 1.061l2.5 2.5a.75.75 0 0 0 1.137-.089l4-5.5Z"
            clipRule="evenodd"
          />
        </svg>
      ),
    },
  ],
};

export default function Header() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, logout } = useAuth();
  const [dailyChecklist, setDailyChecklist] = useState(null);

  const loadDailyChecklistData = useCallback(async () => {
    if (user?.role !== "mantenedor") return;
    const mantenedorCode = user?.code ? parseInt(user.code, 10) : null;
    if (!mantenedorCode || isNaN(mantenedorCode)) return;
    try {
      const chk = await getDailyChecklist(mantenedorCode);
      setDailyChecklist(chk);
    } catch (err) {
      console.error("Error al cargar checklist diario en Header:", err);
    }
  }, [user?.role, user?.code]);

  useEffect(() => {
    loadDailyChecklistData();
  }, [loadDailyChecklistData]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleDailyChecklistChanged = () => {
      loadDailyChecklistData();
    };
    window.addEventListener("daily-checklist:changed", handleDailyChecklistChanged);
    return () => {
      window.removeEventListener("daily-checklist:changed", handleDailyChecklistChanged);
    };
  }, [loadDailyChecklistData]);

  const isChecklistCompletedToday = useMemo(() => {
    if (!dailyChecklist) return false;
    const answers = Array.isArray(dailyChecklist.answers) ? dailyChecklist.answers : [];
    if (answers.length === 0) return false;
    return answers.every((a) => {
      const estado = typeof a?.estado === "string" ? a.estado.trim() : "";
      return estado === "SI" || estado === "NO" || estado === "NA";
    });
  }, [dailyChecklist]);

  const [showLogoutWarning, setShowLogoutWarning] = useState(false);

  const handleLogoutClick = () => {
    if (user?.role === "mantenedor" && !isChecklistCompletedToday) {
      setShowLogoutWarning(true);
      return;
    }
    logout();
  };

  const isMetricas = location.pathname === "/metricas";
  const isInicio = location.pathname === "/inicio";

  const handleNavigateHome = () => {
    if (!user) {
      navigate("/login");
      return;
    }
    navigate(getHome(user.role));
  };

  const currentTabs = (() => {
    if (!user?.role || isInicio) return [];
    if (isMetricas) {
      return ROLE_TABS.metricas.filter((tab) => !tab.onlyAdmin || user.role === "admin");
    }
    return ROLE_TABS[user.role] || [];
  })();

  const activeTabId = (() => {
    if (!user) return "";
    const tabParam = searchParams.get("tab");
    if (isMetricas) {
      return tabParam || "resumen";
    }
    if (user.role === "admin") {
      return tabParam || "userManager";
    }
    if (user.role === "supervisor") {
      return tabParam || "assign";
    }
    if (user.role === "mantenedor") {
      if (tabParam === "checklist") return "checklist";
      return "orders";
    }
    return "";
  })();

  // En teléfono las pestañas no siempre caben: deja a la vista la que está abierta.
  const mobileNavRef = useRef(null);
  useEffect(() => {
    mobileNavRef.current
      ?.querySelector("[aria-current]")
      ?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [activeTabId]);

  const handleTabClick = (tabId) => {
    if (!user) return;

    if (user.role === "mantenedor") {
      if (tabId === "checklist") {
        if (location.pathname === "/mantenedor") {
          window.dispatchEvent(new CustomEvent("open-daily-checklist"));
          setSearchParams({ tab: "checklist" });
        } else {
          navigate("/mantenedor?tab=checklist");
        }
      } else {
        // "orders"
        if (location.pathname === "/mantenedor") {
          setSearchParams({});
        } else {
          navigate("/mantenedor");
        }
      }
      return;
    }

    const roleBase = isMetricas
      ? "/metricas"
      : user.role === "admin"
        ? "/admin"
        : getHome(user.role);
    if (location.pathname !== roleBase) {
      navigate(`${roleBase}?tab=${tabId}`);
    } else {
      setSearchParams({ tab: tabId });
    }
  };

  const renderTab = (tab) => {
    const isActive = activeTabId === tab.id;
    const isChecklist = tab.id === "checklist";
    return (
      <button
        key={tab.id}
        type="button"
        onClick={() => handleTabClick(tab.id)}
        title={tab.title}
        aria-current={isActive ? "page" : undefined}
        className={`flex min-h-12 shrink-0 cursor-pointer items-center justify-center gap-2 border-b-2 px-2.5 text-sm whitespace-nowrap transition-colors lg:px-4 ${
          isActive
            ? "border-accent-ink font-semibold text-accent-ink"
            : "border-transparent font-medium text-ink-2 hover:text-ink"
        }`}
      >
        {tab.label}
        {isChecklist ? (
          <span
            className={`tag ${
              isChecklistCompletedToday ? "bg-ok-soft text-ok-ink" : "bg-warn-soft text-warn-ink"
            }`}
          >
            {isChecklistCompletedToday ? "Listo" : "Pendiente"}
          </span>
        ) : null}
      </button>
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

          {currentTabs.length > 0 ? (
            <nav
              className="hidden h-full items-stretch md:flex"
              aria-label="Navegación de módulos"
            >
              {currentTabs.map(renderTab)}
            </nav>
          ) : null}

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {user ? (
              <div className="mr-1 hidden max-w-36 text-right text-xs leading-tight lg:block">
                <div className="truncate font-semibold text-ink" title={user.name}>
                  {user.name}
                </div>
                <div className="truncate text-ink-2">
                  {user.roleName || VIEWS[user.role]?.label || user.role}
                </div>
              </div>
            ) : null}
            <ThemeMenu />
            {user?.role === "admin" && !isInicio ? (
              <button
                type="button"
                className="btn px-3"
                onClick={() => navigate("/inicio")}
                title="Volver a elegir entre Administrar y Métricas"
              >
                <span className="hidden sm:inline">Cambiar módulo</span>
                <span className="sm:hidden">Módulos</span>
              </button>
            ) : null}
            {user ? (
              <button
                type="button"
                className="btn px-3"
                onClick={handleLogoutClick}
                title="Cerrar sesión"
              >
                Salir
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {currentTabs.length > 0 ? (
        <nav
          ref={mobileNavRef}
          className={`flex border-t border-line md:hidden ${
            currentTabs.length > 3 ? "overflow-x-auto px-1" : "*:flex-1"
          }`}
          aria-label="Navegación de módulos móvil"
        >
          {currentTabs.map(renderTab)}
        </nav>
      ) : null}

      {/* Popup de advertencia de Checklist Diario Pendiente al hacer Salir */}
      {showLogoutWarning && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="logout-warning-title"
        >
          <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5">
            <h3 id="logout-warning-title" className="text-lg font-bold text-ink">
              Falta el checklist diario
            </h3>
            <p className="mt-2 text-base text-ink-2">
              Aún no registras el checklist de mantención y seguridad de hoy. Hazlo antes de
              salir para confirmar herramientas, insumos y condiciones seguras.
            </p>
            <div className="mt-5 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setShowLogoutWarning(false);
                  handleTabClick("checklist");
                }}
                className="btn btn-primary btn-lg w-full"
              >
                Completar checklist
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setShowLogoutWarning(false)}
                  className="btn btn-lg"
                >
                  Volver
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowLogoutWarning(false);
                    logout();
                  }}
                  className="btn btn-lg text-bad-ink"
                >
                  Salir igual
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

