/**
 * Administracion de usuarios: agregar, editar y cambiar estado.
 * Soporta filtros avanzados por especialidad, rol y estado,
 * búsqueda predictiva por nombres/código, ordenamiento dinámico
 * de columnas y panel de métricas operativas.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listRoles, listUsers, loadSpecialities, updateUser } from "@/utils/APIdb";
import { useAuth } from "@/Context/AuthContext";
import { getSpeciality, getSpecialityName, useSpecialities } from "@/utils/specialities";
import { getMachineLabel } from "@/utils/maintenancePlan";
import { lacksMachines } from "@/utils/people";
import RolesManager from "@/components/administrador/RolesManager";
import SpecialitiesManager from "@/components/administrador/SpecialitiesManager";
import ConfirmDialog from "@/components/ConfirmDialog";
import UserForm from "@/components/administrador/UserForm";

const ROLES = {
  admin: "Administrador",
  supervisor: "Supervisor",
  mantenedor: "Mantenedor",
};

// Un rol propio se identifica por su id; los de fábrica, por su vista.
const getRoleKey = (user) => user?.role_id || user?.role || "";

export default function UserManager() {
  const { user: currentUser } = useAuth();
  const [customRoles, setCustomRoles] = useState({ available: true, roles: [] });
  const [showRoles, setShowRoles] = useState(false);
  const specialities = useSpecialities();
  const [canAddSpecialities, setCanAddSpecialities] = useState(true);
  const [showSpecialities, setShowSpecialities] = useState(false);
  const roleLabels = useMemo(
    () => ({
      ...ROLES,
      ...Object.fromEntries(customRoles.roles.map((r) => [r.id, r.name])),
    }),
    [customRoles],
  );
  const [editing, setEditing] = useState(null); // { user }, sin persona si es nueva
  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [usersError, setUsersError] = useState(null);
  // A quién se va a activar o desactivar
  const [toggling, setToggling] = useState(null);

  // Filtros
  const [searchTerm, setSearchTerm] = useState("");
  const [chosenSpeciality, setSpecialityFilter] = useState("all");
  const [chosenRole, setRoleFilter] = useState("all");
  // Si se eliminó lo que se estaba filtrando, se vuelve a mostrar todo.
  const specialityFilter =
    chosenSpeciality === "none" || specialities.some((s) => String(s.id) === chosenSpeciality)
      ? chosenSpeciality
      : "all";
  const roleFilter = roleLabels[chosenRole] ? chosenRole : "all";
  const [statusFilter, setStatusFilter] = useState("all");

  // Ordenamiento de columnas
  const [sortConfig, setSortConfig] = useState({
    key: "name",
    direction: "asc",
  });

  const lastRefresh = useRef(0);
  const refresh = useCallback(async () => {
    // Si llega tarde una respuesta anterior, no reemplaza a la más nueva.
    const turn = ++lastRefresh.current;
    setUsersError(null);
    try {
      setLoadingUsers(true);
      const [list, roles, { available }] = await Promise.all([
        listUsers(),
        listRoles(),
        loadSpecialities(),
      ]);
      if (turn !== lastRefresh.current) return;
      setCanAddSpecialities(available);
      setUsers(Array.isArray(list) ? list : []);
      setCustomRoles(roles);
    } catch (error) {
      if (turn !== lastRefresh.current) return;
      setUsersError(
        error?.message || "No se pudieron obtener los usuarios registrados."
      );
    } finally {
      if (turn === lastRefresh.current) setLoadingUsers(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener("users:changed", refresh);
    return () => window.removeEventListener("users:changed", refresh);
  }, [refresh]);

  // Manejo de ordenamiento por columnas
  const handleSort = (key) => {
    setSortConfig((prev) => {
      if (prev.key === key) {
        return {
          key,
          direction: prev.direction === "asc" ? "desc" : "asc",
        };
      }
      return { key, direction: "asc" };
    });
  };

  // Restablecer todos los filtros
  const handleResetFilters = () => {
    setSearchTerm("");
    setSpecialityFilter("all");
    setRoleFilter("all");
    setStatusFilter("all");
  };

  const hasActiveFilters =
    searchTerm.trim() !== "" ||
    specialityFilter !== "all" ||
    roleFilter !== "all" ||
    statusFilter !== "all";

  // Métricas y KPIs
  const stats = useMemo(() => {
    const total = users.length;
    const active = users.filter((u) => u.active !== false).length;
    const inactive = total - active;
    return { total, active, inactive };
  }, [users]);

  // Filtrado y ordenamiento interactivo
  const processedUsers = useMemo(() => {
    // 1. Filtrado
    const filtered = users.filter((user) => {
      // Búsqueda por nombre, código o rol
      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase().trim();
        const nameMatch = String(user.name || "").toLowerCase().includes(query);
        const codeMatch = String(user.code || "").includes(query);
        const roleLabel = (roleLabels[getRoleKey(user)] || "").toLowerCase();
        const roleMatch = roleLabel.includes(query);
        if (!nameMatch && !codeMatch && !roleMatch) {
          return false;
        }
      }

      // Filtro por especialidad
      if (specialityFilter !== "all") {
        if (specialityFilter === "none") {
          const spec = user?.speciality;
          if (spec !== null && spec !== undefined && String(spec).trim() !== "" && spec !== "0") {
            return false;
          }
        } else {
          if (String(user?.speciality) !== String(specialityFilter)) {
            return false;
          }
        }
      }

      // Filtro por rol
      if (roleFilter !== "all") {
        if (getRoleKey(user) !== roleFilter) {
          return false;
        }
      }

      // Filtro por estado
      if (statusFilter !== "all") {
        const isActive = user.active !== false;
        if (statusFilter === "active" && !isActive) return false;
        if (statusFilter === "inactive" && isActive) return false;
      }

      return true;
    });

    // 2. Ordenamiento dinámico
    return [...filtered].sort((a, b) => {
      const { key, direction } = sortConfig;
      let comparison = 0;

      if (key === "code") {
        const codeA = Number.parseInt(a?.code, 10) || 0;
        const codeB = Number.parseInt(b?.code, 10) || 0;
        comparison = codeA - codeB;
      } else if (key === "name") {
        const nameA = String(a?.name || "").trim().toLowerCase();
        const nameB = String(b?.name || "").trim().toLowerCase();
        comparison = nameA.localeCompare(nameB, "es", { sensitivity: "base" });
      } else if (key === "role") {
        const roleA = roleLabels[getRoleKey(a)] || "";
        const roleB = roleLabels[getRoleKey(b)] || "";
        comparison = roleA.localeCompare(roleB, "es");
      } else if (key === "speciality") {
        const specA = getSpecialityName(a?.speciality) || "Z_SIN_ESPECIALIDAD";
        const specB = getSpecialityName(b?.speciality) || "Z_SIN_ESPECIALIDAD";
        comparison = specA.localeCompare(specB, "es");
      } else if (key === "status") {
        const statusA = a?.active === false ? 0 : 1;
        const statusB = b?.active === false ? 0 : 1;
        comparison = statusA - statusB;
      } else if (key === "signature") {
        const sigA = a?.signature ? 1 : 0;
        const sigB = b?.signature ? 1 : 0;
        comparison = sigA - sigB;
      }

      return direction === "asc" ? comparison : -comparison;
    });
  }, [users, roleLabels, searchTerm, specialityFilter, roleFilter, statusFilter, sortConfig]);

  const toggleActive = async () => {
    const { user, activate } = toggling;
    await updateUser(user.code, { active: activate, updatedAt: new Date().toISOString() });
    setToggling(null);
    await refresh();
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4 pb-8">
      {editing ? (
        <UserForm
          user={editing.user}
          users={users}
          customRoles={customRoles}
          canAddSpecialities={canAddSpecialities}
          isSelf={Number(editing.user?.code) === Number(currentUser?.code)}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {showRoles ? (
        <RolesManager
          roles={customRoles.roles}
          available={customRoles.available}
          users={users}
          currentRoleId={
            users.find((u) => Number(u.code) === Number(currentUser?.code))?.role_id
          }
          onClose={() => setShowRoles(false)}
        />
      ) : null}

      {showSpecialities && (
        <SpecialitiesManager
          available={canAddSpecialities}
          users={users}
          onClose={() => setShowSpecialities(false)}
        />
      )}

      {toggling ? (
        <ConfirmDialog
          title={toggling.activate ? `Activar a ${toggling.user.name}` : `Desactivar a ${toggling.user.name}`}
          confirmLabel={toggling.activate ? "Activar" : "Desactivar"}
          danger={!toggling.activate}
          onConfirm={toggleActive}
          onClose={() => setToggling(null)}
        >
          <p>
            {toggling.activate
              ? "Podrá volver a entrar a SIGEM con su clave de siempre."
              : "No podrá entrar a SIGEM. Sus órdenes y su historial se conservan, y puedes volver a activarlo cuando quieras."}
          </p>
        </ConfirmDialog>
      ) : null}

      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Usuarios</h1>
          <p className="muted">
            {loadingUsers && !users.length
              ? "Cargando…"
              : `${stats.total} en total, ${stats.active} ${stats.active === 1 ? "activo" : "activos"}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={() => setShowRoles(true)}>
            Roles
          </button>
          <button type="button" className="btn" onClick={() => setShowSpecialities(true)}>
            Especialidades
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setEditing({ user: null })}>
            Agregar usuario
          </button>
        </div>
      </header>

      <section className="card space-y-4">
        <div className="grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-[2fr_1fr_1fr_1fr]">
          <Filter label="Buscar" className="sm:col-span-3 lg:col-span-1">
            <input
              type="search"
              className="input min-h-10 w-full text-sm"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Nombre, código o rol"
            />
          </Filter>
          <Filter label="Especialidad">
            <select
              className="input min-h-10 w-full text-sm"
              value={specialityFilter}
              onChange={(e) => setSpecialityFilter(e.target.value)}
            >
              <option value="all">Todas</option>
              {specialities.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name} ({users.filter((u) => Number(u?.speciality) === id).length})
                </option>
              ))}
              <option value="none">Sin especialidad</option>
            </select>
          </Filter>
          <Filter label="Rol">
            <select
              className="input min-h-10 w-full text-sm"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
            >
              <option value="all">Todos</option>
              {Object.entries(roleLabels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </Filter>
          <Filter label="Estado">
            <select
              className="input min-h-10 w-full text-sm"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">Todos</option>
              <option value="active">Activos</option>
              <option value="inactive">Inactivos</option>
            </select>
          </Filter>
        </div>

        {usersError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
            {usersError}
            <button type="button" className="btn btn-sm" onClick={refresh}>
              Reintentar
            </button>
          </div>
        ) : null}

        <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
          <p className="muted" role="status">
            {hasActiveFilters
              ? `${processedUsers.length} de ${users.length} usuarios`
              : `${users.length} usuarios`}
          </p>
          <div className="flex gap-1">
            {hasActiveFilters ? (
              <button type="button" className="btn btn-sm btn-ghost text-accent-ink" onClick={handleResetFilters}>
                Quitar filtros
              </button>
            ) : null}
            <button type="button" className="btn btn-sm btn-ghost" onClick={refresh} disabled={loadingUsers}>
              {loadingUsers ? "Actualizando…" : "Actualizar"}
            </button>
          </div>
        </div>

        {processedUsers.length ? (
          <table className="w-full text-left text-sm max-md:block">
            <thead className="border-b border-line text-ink-2 max-md:hidden">
              <tr>
                {COLUMNS.map(({ key, label, className }) => {
                  const sorted = sortConfig.key === key;
                  return (
                    <th
                      key={key}
                      scope="col"
                      className={`py-1 pr-3 font-medium ${className ?? ""}`}
                      aria-sort={sorted ? (sortConfig.direction === "asc" ? "ascending" : "descending") : undefined}
                    >
                      <button
                        type="button"
                        className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded hover:text-ink"
                        onClick={() => handleSort(key)}
                      >
                        {label}
                        <span aria-hidden="true" className={sorted ? "text-accent-ink" : ""}>
                          {sorted ? (sortConfig.direction === "asc" ? "↑" : "↓") : "↕"}
                        </span>
                      </button>
                    </th>
                  );
                })}
                <th scope="col">
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line max-md:block">
              {processedUsers.map((user) => {
                const isActive = user.active !== false;
                const isSelf = Number(user.code) === Number(currentUser?.code);
                const speciality = getSpeciality(user?.speciality);
                const machineNote = lacksMachines(user) ? (
                  <span className="font-medium text-warn-ink"> · Faltan sus máquinas</span>
                ) : user.machines?.length ? (
                  <span className="text-ink-2"> · {user.machines.map(getMachineLabel).join(", ")}</span>
                ) : null;
                const accountNote = [
                  user.vinculo === "externo" ? "Externo" : null,
                  isActive && user.clave_temporal ? "Falta su primer ingreso" : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <tr
                    key={user.code}
                    className="max-md:grid max-md:grid-cols-[1fr_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:py-3"
                  >
                    <td className="py-2.5 pr-3 max-md:p-0">
                      <span className="font-semibold break-words">{user.name}</span>
                      {isSelf ? <span className="text-ink-2"> (tú)</span> : null}
                      {accountNote ? <span className="block text-ink-2">{accountNote}</span> : null}
                    </td>
                    <td className="py-2.5 pr-3 text-ink-2 tabular-nums max-md:p-0 max-md:text-right">
                      <span className="md:hidden">Código </span>
                      {user.code}
                    </td>
                    <td className="py-2.5 pr-3 max-md:p-0">
                      {roleLabels[getRoleKey(user)] || user.role || "Sin rol"}
                      {speciality ? (
                        <span className="md:hidden">
                          <span className="text-ink-2"> · {speciality.name}</span>
                          {machineNote}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2.5 pr-3 max-md:hidden">
                      {speciality ? (
                        <>
                          <span className={`tag border ${speciality.badge}`}>{speciality.name}</span>
                          {machineNote}
                        </>
                      ) : (
                        <span className="text-ink-2">—</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-ink-2 max-lg:hidden">{user.signature ? "Registrada" : "Sin firma"}</td>
                    <td className="py-2.5 pr-3 max-md:p-0 max-md:text-right">
                      <span className={`tag ${isActive ? "bg-ok-soft text-ok-ink" : "bg-hover text-ink-2"}`}>
                        {isActive ? "Activo" : "Inactivo"}
                      </span>
                    </td>
                    <td className="py-1.5 max-md:col-span-2 max-md:p-0 max-md:pt-1">
                      <div className="flex gap-1 md:justify-end">
                        <button
                          type="button"
                          className="btn btn-sm"
                          aria-label={`Editar a ${user.name}`}
                          onClick={() => setEditing({ user })}
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm btn-ghost md:w-24 ${isActive ? "text-bad-ink" : "text-ok-ink"}`}
                          aria-label={`${isActive ? "Desactivar" : "Activar"} a ${user.name}`}
                          title={isSelf && isActive ? "No puedes desactivar tu propia cuenta" : undefined}
                          disabled={isSelf && isActive}
                          onClick={() => setToggling({ user, activate: !isActive })}
                        >
                          {isActive ? "Desactivar" : "Activar"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="rounded-lg bg-sunken px-4 py-10 text-center text-sm">
            {loadingUsers ? (
              <p className="text-ink-2">Cargando usuarios…</p>
            ) : hasActiveFilters ? (
              <>
                <p className="font-medium">Ningún usuario coincide</p>
                <button type="button" className="btn btn-sm mt-3" onClick={handleResetFilters}>
                  Quitar filtros
                </button>
              </>
            ) : usersError ? (
              <p className="text-ink-2">No se pudo cargar la lista.</p>
            ) : (
              <p className="font-medium">Aún no hay usuarios</p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

const COLUMNS = [
  { key: "name", label: "Nombre" },
  { key: "code", label: "Código" },
  { key: "role", label: "Rol" },
  { key: "speciality", label: "Especialidad" },
  { key: "signature", label: "Firma", className: "max-lg:hidden" },
  { key: "status", label: "Estado" },
];

function Filter({ label, className = "", children }) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
    </label>
  );
}
