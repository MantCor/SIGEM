import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { useAuth } from "@/Context/AuthContext";
import { getDailyChecklist } from "@/utils/APIdb";
import { VIEWS, getHome } from "@/utils/views";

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
      id: "ordersManager",
      label: "Revisar Órdenes",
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
      label: "Mis Órdenes",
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
      label: "Checklist Diario",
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

const ROLE_BADGE_STYLE = {
  admin: "bg-purple-50 text-purple-700 border-purple-200",
  supervisor: "bg-blue-50 text-blue-700 border-blue-200",
  mantenedor: "bg-emerald-50 text-emerald-700 border-emerald-200",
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
    if (isMetricas) return ROLE_TABS.metricas;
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

  return (
    <header className="shrink-0 w-full bg-white border-b border-slate-200 shadow-xs z-30 transition-all">
      <div className="max-w-8xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="h-14 flex items-center justify-between gap-2 sm:gap-4">
          {/* Logo / Inicio */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleNavigateHome}
              className="btn btn-outline flex items-center gap-2 text-base font-bold cursor-pointer hover:bg-blue-50 transition-colors"
              title="Ir al inicio"
            >
              <svg
                aria-hidden="true"
                focusable="false"
                className="h-5 w-5 text-blue-600"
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
              <span className="leading-none tracking-tight font-extrabold text-blue-900">
                SIGEM
              </span>
            </button>
          </div>

          {/* Tabs para Escritorio (md y superior) */}
          {user && currentTabs.length > 0 && (
            <nav
              className="hidden md:flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200/80 shadow-xs"
              aria-label="Navegación de módulos"
            >
              {currentTabs.map((tab) => {
                const isActive = activeTabId === tab.id;
                const isChecklistTab = tab.id === "checklist" && user.role === "mantenedor";

                if (isChecklistTab) {
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => handleTabClick(tab.id)}
                      title={tab.title}
                      className={`flex items-center gap-2 px-3 py-1.5 text-xs lg:text-sm font-semibold rounded-lg transition-all cursor-pointer ${isActive
                        ? isChecklistCompletedToday
                          ? "bg-white text-emerald-800 shadow-xs border border-emerald-300 font-bold"
                          : "bg-amber-50 text-amber-900 shadow-xs border border-amber-300 font-bold"
                        : isChecklistCompletedToday
                          ? "text-emerald-800 hover:text-emerald-900 hover:bg-emerald-50/70 border border-transparent"
                          : "text-amber-900 bg-amber-50/70 hover:bg-amber-100/80 border border-amber-300/80"
                        }`}
                    >
                      {isChecklistCompletedToday ? (
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 20 20"
                          fill="currentColor"
                          className="size-4 shrink-0 text-emerald-600"
                        >
                          <path
                            fillRule="evenodd"
                            d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.857-9.809a.75.75 0 0 0-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 1 0-1.06 1.061l2.5 2.5a.75.75 0 0 0 1.137-.089l4-5.5Z"
                            clipRule="evenodd"
                          />
                        </svg>
                      ) : (
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 20 20"
                          fill="currentColor"
                          className="size-4 shrink-0 text-amber-600"
                        >
                          <path
                            fillRule="evenodd"
                            d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 5a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 5Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
                            clipRule="evenodd"
                          />
                        </svg>
                      )}
                      <span className="hidden xl:inline">Checklist Diario de Mantención</span>
                      <span className="xl:hidden">Checklist Diario</span>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold transition-colors ${isChecklistCompletedToday
                          ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                          : "bg-amber-100 text-amber-900 border border-amber-300 animate-pulse"
                          }`}
                      >
                        {isChecklistCompletedToday ? "✓ Realizado hoy" : "⚠️ Pendiente"}
                      </span>
                    </button>
                  );
                }

                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleTabClick(tab.id)}
                    title={tab.title}
                    className={`flex items-center gap-2 px-3 py-1.5 text-xs lg:text-sm font-semibold rounded-lg transition-all cursor-pointer ${isActive
                      ? "bg-white text-blue-700 shadow-xs border border-slate-200/90 font-bold"
                      : "text-slate-600 hover:text-slate-900 hover:bg-white/60 border border-transparent"
                      }`}
                  >
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>
          )}

          {/* Información de Usuario y Botón Salir */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {user ? (
              <>
                <div
                  className={`hidden sm:flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg border ${ROLE_BADGE_STYLE[user.role] ||
                    "bg-slate-50 text-slate-700 border-slate-200"
                    }`}
                >
                  <div className="flex flex-col items-center gap-1">
                    <span className="max-w-[100px] truncate text-slate-800">
                      {user.name}
                    </span>
                    <span className="font-bold">
                      {user.roleName || VIEWS[user.role]?.label || user.role}
                    </span>
                  </div>
                </div>
                {user.role === "admin" && !isInicio && (
                  <button
                    type="button"
                    className="btn btn-sm border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    onClick={() => navigate("/inicio")}
                    title="Volver a elegir entre Administrar y Métricas"
                  >
                    Cambiar módulo
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outline btn-sm text-xs font-semibold hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 transition-colors"
                  onClick={handleLogoutClick}
                  title="Cerrar sesión"
                >
                  Salir
                </button>
              </>
            ) : null}
          </div>
        </div>

        {/* Tabs para Dispositivos Móviles (debajo de la fila principal) */}
        {user && currentTabs.length > 0 && (
          <nav
            className="md:hidden flex items-center gap-1.5 overflow-x-auto py-2 border-t border-slate-100 scrollbar-none"
            aria-label="Navegación de módulos móvil"
          >
            {currentTabs.map((tab) => {
              const isActive = activeTabId === tab.id;
              const isChecklistTab = tab.id === "checklist" && user.role === "mantenedor";

              if (isChecklistTab) {
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleTabClick(tab.id)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg shrink-0 transition-all cursor-pointer ${isActive
                      ? isChecklistCompletedToday
                        ? "bg-emerald-600 text-white shadow-xs font-bold"
                        : "bg-amber-600 text-white shadow-xs font-bold"
                      : isChecklistCompletedToday
                        ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                        : "bg-amber-50 text-amber-900 border border-amber-300"
                      }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold ${isActive
                        ? "bg-white/20 text-white"
                        : isChecklistCompletedToday
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-amber-100 text-amber-900"
                        }`}
                    >
                      {isChecklistCompletedToday ? "✓ Realizado" : "⚠️ Pendiente"}
                    </span>
                  </button>
                );
              }

              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleTabClick(tab.id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg shrink-0 transition-all cursor-pointer ${isActive
                    ? "bg-blue-600 text-white shadow-xs font-bold"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                >
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {/* Popup de advertencia de Checklist Diario Pendiente al hacer Salir */}
      {showLogoutWarning && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="logout-warning-title"
        >
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden transform transition-all">
            <div className="p-6 text-center space-y-4">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-600 shadow-inner">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-7 w-7"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                  />
                </svg>
              </div>

              <div className="space-y-2">
                <h3
                  id="logout-warning-title"
                  className="text-lg font-bold text-slate-900"
                >
                  ¡Tienes el Checklist Diario pendiente!
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Aún no has registrado tu <strong>Checklist Diario de Mantención y Seguridad</strong> de hoy. Recuerda que es importante realizarlo antes de salir para verificar herramientas, insumos y condiciones seguras de trabajo.
                </p>
              </div>

              <div className="pt-2 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowLogoutWarning(false);
                    handleTabClick("checklist");
                  }}
                  className="w-full btn btn-primary bg-amber-600 hover:bg-amber-700 border-amber-600 text-white font-bold text-sm shadow-sm"
                >
                  Completar Checklist Ahora
                </button>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowLogoutWarning(false)}
                    className="flex-1 btn btn-ghost text-slate-600 hover:bg-slate-100 text-xs font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowLogoutWarning(false);
                      logout();
                    }}
                    className="flex-1 btn btn-outline border-slate-300 text-rose-600 hover:bg-rose-50 hover:border-rose-400 text-xs font-semibold"
                  >
                    Salir de todas formas
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

