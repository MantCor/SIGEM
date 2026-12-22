import { useState, useEffect, useMemo, useRef } from "react";
import { useAuth } from "@/Context/AuthContext";
import { useNavigate } from "react-router";
import { listActiveMaintainers } from "@/utils/APIdb";
import { getHome } from "@/utils/views";
import { getSpeciality, useSpecialities } from "@/utils/specialities";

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
  const specialities = useSpecialities();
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
      navigate(getHome(res.user.role));
    } else {
      setError(res.error || "Error de autenticación");
    }
  };

  const hasSpecialityFilter = specialityFilter !== "all";

  return (
    <div className="mx-auto max-w-md space-y-4 px-3 py-6 sm:py-12">
      <section className="card p-5 sm:p-6">
        <h1 className="text-2xl font-bold">Iniciar sesión</h1>
        <p className="muted mt-1">Órdenes de mantenimiento</p>

        <form onSubmit={onSubmit} className="mt-5 space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Código</span>
            <input
              type="number"
              className="input min-h-12 w-full text-lg"
              placeholder="Ej.: 537909"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                if (selectedMaintainer && String(selectedMaintainer.code) !== e.target.value) {
                  setSelectedMaintainer(null);
                }
              }}
              required
            />
          </label>
          {selectedMaintainer ? (
            <div className="-mt-2 flex items-center justify-between gap-2 text-sm">
              <span className="text-ink-2">
                Es el código de{" "}
                <strong className="text-ink">{selectedMaintainer.name}</strong>
              </span>
              <button
                type="button"
                className="btn btn-ghost px-2 text-accent-ink"
                onClick={() => {
                  setCode("");
                  setSelectedMaintainer(null);
                }}
              >
                Borrar
              </button>
            </div>
          ) : null}

          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Contraseña</span>
            <input
              ref={passwordInputRef}
              type="password"
              className="input min-h-12 w-full text-lg"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>

          {error ? (
            <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm font-medium text-bad-ink">
              {error}
            </p>
          ) : null}

          <button type="submit" className="btn btn-primary btn-lg w-full">
            Entrar
          </button>
        </form>
      </section>

      <section className="card p-0">
        <button
          type="button"
          aria-expanded={showFinder}
          onClick={() => setShowFinder((prev) => !prev)}
          className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-5 text-left text-base font-semibold sm:px-6"
        >
          ¿No recuerdas tu código?
          <span className="text-sm text-accent-ink">{showFinder ? "Ocultar" : "Buscarlo"}</span>
        </button>

        {showFinder ? (
          <div className="space-y-3 border-t border-line p-5 sm:p-6">
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold">Tu nombre</span>
              <input
                type="search"
                className="input min-h-12 w-full text-base"
                placeholder="Escribe tu nombre"
                value={maintainerSearch}
                onChange={(e) => setMaintainerSearch(e.target.value)}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold">Especialidad</span>
              <select
                value={specialityFilter}
                onChange={(e) => setSpecialityFilter(e.target.value)}
                className="input min-h-12 w-full text-base"
              >
                <option value="all">Todas</option>
                {specialities.map(({ id, name }) => (
                  <option key={id} value={id}>{name}</option>
                ))}
              </select>
            </label>

            {loadingMaintainers ? (
              <p className="muted">Cargando mantenedores…</p>
            ) : maintainersError ? (
              <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad-ink">
                {maintainersError}
              </p>
            ) : filteredMaintainers.length === 0 ? (
              <div className="text-sm text-ink-2">
                <p>Nadie coincide con esa búsqueda.</p>
                {hasSpecialityFilter ? (
                  <button
                    type="button"
                    onClick={() => setSpecialityFilter("all")}
                    className="btn btn-ghost -ml-2 px-2 text-accent-ink"
                  >
                    Buscar en todas las especialidades
                  </button>
                ) : null}
              </div>
            ) : (
              <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-lg border border-line">
                {filteredMaintainers.map((m) => {
                  const isSelected = String(code) === String(m.code);
                  return (
                    <li key={m.code}>
                      <button
                        type="button"
                        onClick={() => handleSelectMaintainer(m)}
                        aria-pressed={isSelected}
                        className={`flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left ${
                          isSelected ? "bg-accent-soft" : "hover:bg-hover"
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-base font-semibold">{m.name}</span>
                          <span className="block text-sm text-ink-2">
                            {getSpeciality(m.speciality)?.name ?? "Sin especialidad"}
                          </span>
                        </span>
                        <span className="shrink-0 text-lg font-bold tabular-nums text-accent-ink">
                          {m.code}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}
      </section>
    </div>
  );
}
