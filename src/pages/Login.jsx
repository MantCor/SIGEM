import { useState, useEffect, useMemo, useRef } from "react";
import { useAuth } from "@/Context/AuthContext";
import { useNavigate } from "react-router";
import { listActiveMaintainers } from "@/utils/APIdb";

const SPECIALITY_CONFIG = {
  1: {
    label: "Eléctrico",
    badge: "bg-amber-50 text-amber-800 border-amber-300",
  },
  2: {
    label: "Mecánico",
    badge: "bg-blue-50 text-blue-800 border-blue-300",
  },
  3: {
    label: "Autónomo",
    badge: "bg-emerald-50 text-emerald-800 border-emerald-300",
  },
};

/**
 * Normaliza cadenas de texto eliminando tildes, diacríticos, símbolos y puntuación,
 * convirtiendo todo a minúsculas para una búsqueda flexible e insensible a acentos/símbolos.
 */
function normalizeText(text) {
  if (!text) return "";
  return text
    .toString()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // Remueve tildes y diacríticos
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ") // Remueve símbolos y caracteres especiales
    .replace(/\s+/g, " ") // Colapsa múltiples espacios
    .trim();
}

export default function Login() {
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const { login } = useAuth();
  const navigate = useNavigate();

  // Estados para el buscador de mantenedores
  const [maintainers, setMaintainers] = useState([]);
  const [loadingMaintainers, setLoadingMaintainers] = useState(true);
  const [maintainersError, setMaintainersError] = useState("");
  const [maintainerSearch, setMaintainerSearch] = useState("");
  const [specialityFilter, setSpecialityFilter] = useState("all");
  const [showFinder, setShowFinder] = useState(false);
  const [selectedMaintainer, setSelectedMaintainer] = useState(null);

  const passwordInputRef = useRef(null);

  // Cargar mantenedores activos para el buscador
  useEffect(() => {
    let isCancelled = false;

    async function loadMaintainers() {
      try {
        setLoadingMaintainers(true);
        setMaintainersError("");
        const data = await listActiveMaintainers();
        if (!isCancelled) {
          setMaintainers(Array.isArray(data) ? data : []);
        }
      } catch (err) {
        if (!isCancelled) {
          setMaintainersError(
            err?.message || "No se pudo cargar la lista de mantenedores.",
          );
        }
      } finally {
        if (!isCancelled) {
          setLoadingMaintainers(false);
        }
      }
    }

    loadMaintainers();

    return () => {
      isCancelled = true;
    };
  }, []);

  // Filtrado de mantenedores según especialidad y nombre (ignorando tildes y símbolos)
  const filteredMaintainers = useMemo(() => {
    if (!maintainers || maintainers.length === 0) return [];

    const cleanQuery = normalizeText(maintainerSearch);
    const queryTerms = cleanQuery.split(" ").filter(Boolean);

    return maintainers.filter((m) => {
      // 1. Filtro por especialidad
      if (
        specialityFilter !== "all" &&
        String(m.speciality) !== String(specialityFilter)
      ) {
        return false;
      }

      // 2. Filtro por nombre o código si hay términos de búsqueda
      if (queryTerms.length === 0) {
        return true;
      }

      const normalizedName = normalizeText(m.name);
      const strCode = String(m.code || "");

      // Cada término ingresado debe coincidir con el nombre o código
      return queryTerms.every(
        (term) => normalizedName.includes(term) || strCode.includes(term),
      );
    });
  }, [maintainers, maintainerSearch, specialityFilter]);

  // Selección de mantenedor
  const handleSelectMaintainer = (m) => {
    const codeStr = String(m.code);
    setCode(codeStr);
    setSelectedMaintainer(m);
    setError("");

    // Foco automático en el campo contraseña
    if (passwordInputRef.current) {
      passwordInputRef.current.focus();
    }
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    setError("");
    const res = await login({ code, password });
    if (res.ok) {
      if (res.user.role === "admin") navigate("/admin");
      else if (res.user.role === "supervisor") navigate("/supervisor");
      else if (res.user.role === "mantenedor") navigate("/mantenedor");
      else navigate("/login");
    } else {
      setError(res.error || "Error de autenticación");
    }
  };

  return (
    <div className="max-w-lg mx-auto my-10 px-4 space-y-6">
      {/* Tarjeta de Inicio de Sesión */}
      <div className="bg-white shadow card">
        <h2 className="text-xl font-semibold mb-4 text-gray-800">
          Iniciar sesión
        </h2>

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-1 text-gray-700">
              Código
            </label>
            <input
              type="number"
              className="input w-full text-base"
              placeholder="Ej: 537909"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                if (selectedMaintainer && String(selectedMaintainer.code) !== e.target.value) {
                  setSelectedMaintainer(null);
                }
              }}
              required
            />
          </div>

          <div>
            <label className="block text-sm font-medium mb-1 text-gray-700">
              Contraseña
            </label>
            <input
              ref={passwordInputRef}
              type="password"
              className="input w-full text-base"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          {error ? <p className="text-red-600 text-sm">{error}</p> : null}

          {selectedMaintainer && (
            <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-md text-xs text-blue-800 flex items-center justify-between">
              <span>
                Código asignado: <strong>#{selectedMaintainer.code}</strong> (
                {selectedMaintainer.name})
              </span>
              <button
                type="button"
                onClick={() => {
                  setCode("");
                  setSelectedMaintainer(null);
                }}
                className="text-blue-600 hover:text-blue-900 font-semibold underline ml-2"
              >
                Limpiar
              </button>
            </div>
          )}

          <button type="submit" className="btn btn-primary w-full py-2.5 text-base">
            Entrar
          </button>
        </form>
      </div>

      {/* Buscador de Código para Mantenedores */}
      <div className="bg-white shadow card border border-gray-200">
        <div className="flex items-center justify-between border-b border-gray-100 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <svg
              className="w-5 h-5 text-blue-600"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
              />
            </svg>
            <h3 className="font-semibold text-gray-800 text-sm">
              ¿No recuerdas tu código? Búscalo aquí
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setShowFinder((prev) => !prev)}
            className="text-xs text-blue-600 hover:text-blue-800 font-medium px-2 py-1 rounded hover:bg-blue-50 transition-colors"
          >
            {showFinder ? "Ocultar" : "Mostrar"}
          </button>
        </div>

        {showFinder && (
          <div className="space-y-3.5">
            <p className="text-xs text-gray-500">
              Busca tu nombre para obtener tu código de mantenedor y seleccionarlo directamente.
            </p>

            {/* Controles de Filtro: Especialidad y Buscador de Nombre */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Desplegable de Especialidad */}
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  Especialidad
                </label>
                <select
                  value={specialityFilter}
                  onChange={(e) => setSpecialityFilter(e.target.value)}
                  className="input w-full text-sm bg-white"
                >
                  <option value="all">Todas las especialidades</option>
                  <option value="1">Eléctrico</option>
                  <option value="2">Mecánico</option>
                  <option value="3">Autónomo</option>
                </select>
              </div>

              {/* Input de Búsqueda por Nombre */}
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  Nombre del mantenedor
                </label>
                <div className="relative">
                  <input
                    type="text"
                    className="input w-full text-sm pr-8"
                    placeholder="Escribe tu nombre..."
                    value={maintainerSearch}
                    onChange={(e) => setMaintainerSearch(e.target.value)}
                  />
                  {maintainerSearch && (
                    <button
                      type="button"
                      onClick={() => setMaintainerSearch("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 text-xs"
                      title="Limpiar búsqueda"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Listado de Resultados */}
            <div className="mt-2">
              <div className="flex items-center justify-between text-xs text-gray-500 mb-1.5 px-1">
                <span>
                  {loadingMaintainers
                    ? "Cargando..."
                    : `${filteredMaintainers.length} mantenedor${filteredMaintainers.length === 1 ? "" : "es"} encontrado${filteredMaintainers.length === 1 ? "" : "s"}`}
                </span>
                {specialityFilter !== "all" && (
                  <button
                    type="button"
                    onClick={() => setSpecialityFilter("all")}
                    className="text-blue-600 hover:underline"
                  >
                    Quitar filtro especialidad
                  </button>
                )}
              </div>

              {loadingMaintainers ? (
                <div className="p-4 text-center text-xs text-gray-500 bg-gray-50 rounded-md">
                  Cargando mantenedores...
                </div>
              ) : maintainersError ? (
                <div className="p-3 text-center text-xs text-red-600 bg-red-50 rounded-md">
                  {maintainersError}
                </div>
              ) : filteredMaintainers.length === 0 ? (
                <div className="p-4 text-center text-xs text-gray-500 bg-gray-50 rounded-md">
                  No se encontraron mantenedores con los criterios ingresados.
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                  {filteredMaintainers.map((m) => {
                    const isSelected = String(code) === String(m.code);
                    const spec = SPECIALITY_CONFIG[m.speciality] || {
                      label: `Esp. ${m.speciality || "N/A"}`,
                      badge: "bg-gray-50 text-gray-700 border-gray-200",
                    };

                    return (
                      <div
                        key={m.code}
                        onClick={() => handleSelectMaintainer(m)}
                        className={`group p-2.5 rounded-lg border cursor-pointer transition-all flex items-center justify-between gap-3 text-left ${isSelected
                            ? "bg-blue-50/80 border-blue-400 ring-1 ring-blue-400"
                            : "bg-white border-gray-200 hover:border-blue-300 hover:bg-blue-50/40"
                          }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-sm text-gray-900 truncate">
                              {m.name}
                            </span>
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${spec.badge}`}
                            >
                              {spec.label}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-sm font-bold text-blue-700 bg-blue-100/70 px-2 py-0.5 rounded border border-blue-200">
                            #{m.code}
                          </span>
                          <button
                            type="button"
                            className={`btn btn-sm text-xs ${isSelected ? "btn-primary" : "btn-outline"
                              }`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectMaintainer(m);
                            }}
                          >
                            {isSelected ? "Seleccionado ✓" : "Usar"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
