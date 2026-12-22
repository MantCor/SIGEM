/**
 * Administracion de usuarios: agregar, editar y cambiar estado.
 * Soporta filtros avanzados por especialidad, rol y estado,
 * búsqueda predictiva por nombres/código, ordenamiento dinámico
 * de columnas y panel de métricas operativas.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { unstable_Activity, Activity as ActivityStable } from "react";
import { addUser, listRoles, listUsers, loadSpecialities, updateUser } from "@/utils/APIdb";
import { useAuth } from "@/Context/AuthContext";
import { VIEWS } from "@/utils/views";
import { getSpeciality, getSpecialityName, useSpecialities } from "@/utils/specialities";
import RolesManager from "@/components/administrador/RolesManager";
import SpecialitiesManager from "@/components/administrador/SpecialitiesManager";
import SpecialityForm from "@/components/administrador/SpecialityForm";

let Activity = ActivityStable ?? unstable_Activity;
const EMPTY_SIGNATURE = null;

function createEmptyUserForm() {
  return {
    code: "",
    name: "",
    role: "",
    speciality: "",
    password: "",
    signature: EMPTY_SIGNATURE,
  };
}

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
  const [modalState, setModalState] = useState({
    open: false,
    mode: "create",
    user: null,
  });
  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [usersError, setUsersError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [togglingUser, setTogglingUser] = useState(null);

  // Filtros
  const [searchTerm, setSearchTerm] = useState("");
  const [specialityFilter, setSpecialityFilter] = useState("all");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  // Ordenamiento de columnas
  const [sortConfig, setSortConfig] = useState({
    key: "name",
    direction: "asc",
  });

  const refresh = useCallback(async () => {
    setUsersError(null);
    setActionError(null);
    try {
      setLoadingUsers(true);
      const [list, roles, { available }] = await Promise.all([
        listUsers(),
        listRoles(),
        loadSpecialities(),
      ]);
      setCanAddSpecialities(available);
      setUsers(Array.isArray(list) ? list : []);
      setCustomRoles(roles);
    } catch (error) {
      setUsersError(
        error?.message || "No se pudieron obtener los usuarios registrados."
      );
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener("users:changed", refresh);
    return () => window.removeEventListener("users:changed", refresh);
  }, [refresh]);

  const handleOpenCreateModal = () =>
    setModalState({ open: true, mode: "create", user: null });
  const handleOpenEditModal = (user) =>
    setModalState({ open: true, mode: "edit", user });
  const handleCloseModal = () =>
    setModalState({ open: false, mode: "create", user: null });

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

  const handleToggleUserActive = useCallback(
    async (user) => {
      if (!user) return;
      if (togglingUser !== null) return;

      const numericCode = Number(user.code);
      if (!Number.isFinite(numericCode)) {
        setActionError("El usuario seleccionado no tiene un código válido.");
        return;
      }

      const nextActive = user.active === false;
      const promptMessage = nextActive
        ? `¿Deseas reactivar al usuario ${user.name} (#${user.code})?`
        : `¿Deseas dar de baja / desactivar al usuario ${user.name} (#${user.code})?`;

      const confirmed =
        typeof window !== "undefined" && typeof window.confirm === "function"
          ? window.confirm(promptMessage)
          : true;

      if (!confirmed) return;

      setActionError(null);
      setTogglingUser(numericCode);
      try {
        await updateUser(user.code, {
          active: nextActive,
          updatedAt: new Date().toISOString(),
        });
        await refresh();
      } catch (error) {
        setActionError(
          error?.message ||
          "No se pudo actualizar el estado del usuario seleccionado."
        );
      } finally {
        setTogglingUser(null);
      }
    },
    [refresh, togglingUser]
  );

  return (
    <div className="space-y-6">
      <Activity mode={modalState.open ? "visible" : "hidden"}>
        <UserModal
          visible={modalState.open}
          mode={modalState.mode}
          user={modalState.user}
          customRoles={customRoles}
          canAddSpecialities={canAddSpecialities}
          isSelf={Number(modalState.user?.code) === Number(currentUser?.code)}
          onClose={handleCloseModal}
        />
      </Activity>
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

      {/* Cabecera Principal y KPIs */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth="1.8"
                  stroke="currentColor"
                  className="size-6"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M15 19.128a9.38 9.38 0 0 0 2.625.372 9.337 9.337 0 0 0 4.121-.952 4.125 4.125 0 0 0-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 0 1 8.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0 1 11.964-3.07M12 6.375a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0Zm8.25 2.25a2.625 2.625 0 1 1-5.25 0 2.625 2.625 0 0 1 5.25 0Z"
                  />
                </svg>
              </span>
              <div>
                <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                  Gestión de Usuarios
                </h1>
                <p className="text-xs text-slate-500">
                  Cuentas, roles y firmas digitales
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 active:bg-slate-100 disabled:opacity-50"
              onClick={refresh}
              disabled={loadingUsers}
              title="Actualizar listado de usuarios"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth="2"
                stroke="currentColor"
                className={`size-4 text-slate-500 ${loadingUsers ? "animate-spin text-blue-600" : ""}`}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"
                />
              </svg>
              <span>{loadingUsers ? "Cargando..." : "Actualizar"}</span>
            </button>

            <button
              type="button"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 active:bg-slate-100"
              onClick={() => setShowRoles(true)}
            >
              Roles
            </button>

            <button
              type="button"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 active:bg-slate-100"
              onClick={() => setShowSpecialities(true)}
            >
              Especialidades
            </button>

            <button
              type="button"
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-500 active:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2"
              onClick={handleOpenCreateModal}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth="2"
                stroke="currentColor"
                className="size-4"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
              </svg>
              <span>Agregar Usuario</span>
            </button>
          </div>
        </div>

        {/* Tarjetas de Métricas / KPIs */}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <div className="rounded-lg border border-slate-200/80 bg-slate-50/60 p-3.5 transition hover:bg-slate-50">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Total Usuarios</span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-slate-900">{stats.total}</span>
              <span className="text-xs text-slate-500">registrados</span>
            </div>
          </div>

          <div
            onClick={() => setStatusFilter(statusFilter === "active" ? "all" : "active")}
            className={`cursor-pointer rounded-lg border p-3.5 transition ${statusFilter === "active"
              ? "border-emerald-300 bg-emerald-50/80 ring-2 ring-emerald-200"
              : "border-slate-200/80 bg-slate-50/60 hover:bg-emerald-50/40"
              }`}
            title="Filtrar usuarios activos"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-emerald-700">Usuarios Activos</span>
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500"></span>
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-emerald-900">{stats.active}</span>
              <span className="text-xs text-slate-500">
                ({stats.inactive} inactivos)
              </span>
            </div>
          </div>

          {specialities.map(({ id, name, text }) => {
            const isActive = specialityFilter === String(id);
            return (
              <button
                key={id}
                type="button"
                aria-pressed={isActive}
                onClick={() => setSpecialityFilter(isActive ? "all" : String(id))}
                className={`cursor-pointer rounded-lg border p-3.5 text-left transition ${isActive
                  ? "border-blue-300 bg-blue-50/80 ring-2 ring-blue-200"
                  : "border-slate-200/80 bg-slate-50/60 hover:bg-slate-100"
                  }`}
              >
                <span className={`block truncate text-xs font-medium ${text}`}>{name}</span>
                <span className="mt-2 block text-2xl font-bold text-slate-900">
                  {users.filter((u) => Number(u?.speciality) === id).length}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Panel de Contenido, Filtros y Tabla */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        {/* Barra de Búsqueda y Filtros */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Input de Búsqueda por Nombres */}
          <div className="relative flex-1 min-w-[260px] max-w-md">
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-400">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth="2"
                stroke="currentColor"
                className="size-4"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z"
                />
              </svg>
            </div>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por nombre, código o rol..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-9 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition"
            />
            {searchTerm ? (
              <button
                type="button"
                onClick={() => setSearchTerm("")}
                className="absolute inset-y-0 right-0 flex items-center pr-2.5 text-slate-400 hover:text-slate-600"
                title="Limpiar búsqueda"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth="2"
                  stroke="currentColor"
                  className="size-4"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                </svg>
              </button>
            ) : null}
          </div>

          {/* Grupo de Filtros Selectores */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Filtro por Especialidad */}
            <div className="flex items-center gap-1.5">
              <label htmlFor="filter-speciality" className="text-xs font-medium text-slate-500 whitespace-nowrap">
                Especialidad:
              </label>
              <select
                id="filter-speciality"
                value={specialityFilter}
                onChange={(e) => setSpecialityFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="all">Todas las especialidades</option>
                {specialities.map(({ id, name }) => (
                  <option key={id} value={id}>{name}</option>
                ))}
                <option value="none">Sin especialidad / Admin</option>
              </select>
            </div>

            {/* Filtro por Rol */}
            <div className="flex items-center gap-1.5">
              <label htmlFor="filter-role" className="text-xs font-medium text-slate-500 whitespace-nowrap">
                Rol:
              </label>
              <select
                id="filter-role"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="all">Todos los roles</option>
                {Object.entries(roleLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {/* Filtro por Estado */}
            <div className="flex items-center gap-1.5">
              <label htmlFor="filter-status" className="text-xs font-medium text-slate-500 whitespace-nowrap">
                Estado:
              </label>
              <select
                id="filter-status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="all">Todos los estados</option>
                <option value="active">Activos</option>
                <option value="inactive">Inactivos</option>
              </select>
            </div>

            {/* Botón Reset de Filtros */}
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200 transition"
                title="Restablecer filtros"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth="2"
                  stroke="currentColor"
                  className="size-3.5"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                </svg>
                <span>Limpiar</span>
              </button>
            )}
          </div>
        </div>

        {/* Indicador de Conteo de Resultados */}
        <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500">
          <div>
            Mostrando <span className="font-semibold text-slate-800">{processedUsers.length}</span> de{" "}
            <span className="font-semibold text-slate-800">{users.length}</span> usuarios
            {hasActiveFilters && " (filtrados)"}
          </div>
          <div className="text-[11px] text-slate-400">
            Haz clic en los encabezados de columna para ordenar
          </div>
        </div>

        {/* Notificaciones de Error */}
        {usersError ? (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth="2"
              stroke="currentColor"
              className="size-4 shrink-0 text-red-600"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z" />
            </svg>
            <span>{usersError}</span>
          </div>
        ) : null}

        {actionError ? (
          <div className="flex items-center gap-2 rounded-lg border border-yellow-200 bg-yellow-50 p-3 text-xs text-yellow-800">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth="2"
              stroke="currentColor"
              className="size-4 shrink-0 text-yellow-600"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" />
            </svg>
            <span>{actionError}</span>
          </div>
        ) : null}

        {/* Tabla de Usuarios */}
        {loadingUsers ? (
          <div className="flex flex-col items-center justify-center py-12 text-slate-500">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth="1.5"
              stroke="currentColor"
              className="size-8 animate-spin text-blue-600"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"
              />
            </svg>
            <p className="mt-2 text-xs font-medium">Cargando usuarios registrados...</p>
          </div>
        ) : processedUsers.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth="1.5"
                stroke="currentColor"
                className="size-6"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z"
                />
              </svg>
            </div>
            <h3 className="mt-3 text-sm font-semibold text-slate-800">
              No se encontraron usuarios
            </h3>
            <p className="mt-1 max-w-sm text-xs text-slate-500">
              {hasActiveFilters
                ? "No hay resultados que coincidan con los criterios de búsqueda o filtros seleccionados."
                : "Aún no hay usuarios creados en la base de datos local."}
            </p>
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={handleResetFilters}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50"
              >
                Restablecer filtros
              </button>
            ) : (
              <button
                type="button"
                onClick={handleOpenCreateModal}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-500"
              >
                + Crear el primer usuario
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50/90 text-slate-600 font-semibold select-none">
                <tr>
                  {/* Columna: Código */}
                  <th
                    scope="col"
                    onClick={() => handleSort("code")}
                    className="cursor-pointer px-4 py-3 hover:bg-slate-100/80 transition-colors"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>CÓDIGO</span>
                      <SortIcon active={sortConfig.key === "code"} direction={sortConfig.direction} />
                    </div>
                  </th>

                  {/* Columna: Nombre */}
                  <th
                    scope="col"
                    onClick={() => handleSort("name")}
                    className="cursor-pointer px-4 py-3 hover:bg-slate-100/80 transition-colors"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>NOMBRE / USUARIO</span>
                      <SortIcon active={sortConfig.key === "name"} direction={sortConfig.direction} />
                    </div>
                  </th>

                  {/* Columna: Rol */}
                  <th
                    scope="col"
                    onClick={() => handleSort("role")}
                    className="cursor-pointer px-4 py-3 hover:bg-slate-100/80 transition-colors"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>ROL</span>
                      <SortIcon active={sortConfig.key === "role"} direction={sortConfig.direction} />
                    </div>
                  </th>

                  {/* Columna: Especialidad */}
                  <th
                    scope="col"
                    onClick={() => handleSort("speciality")}
                    className="cursor-pointer px-4 py-3 hover:bg-slate-100/80 transition-colors"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>ESPECIALIDAD</span>
                      <SortIcon active={sortConfig.key === "speciality"} direction={sortConfig.direction} />
                    </div>
                  </th>

                  {/* Columna: Firma */}
                  <th
                    scope="col"
                    onClick={() => handleSort("signature")}
                    className="cursor-pointer px-3 py-3 text-center hover:bg-slate-100/80 transition-colors"
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <span>FIRMA</span>
                      <SortIcon active={sortConfig.key === "signature"} direction={sortConfig.direction} />
                    </div>
                  </th>

                  {/* Columna: Estado */}
                  <th
                    scope="col"
                    onClick={() => handleSort("status")}
                    className="cursor-pointer px-4 py-3 hover:bg-slate-100/80 transition-colors"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>ESTADO</span>
                      <SortIcon active={sortConfig.key === "status"} direction={sortConfig.direction} />
                    </div>
                  </th>

                  {/* Acciones */}
                  <th scope="col" className="px-4 py-3 text-right">
                    <span>ACCIONES</span>
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100 bg-white text-slate-700">
                {processedUsers.map((user) => {
                  const numericCode = Number(user.code);
                  const isBusy = togglingUser === numericCode;
                  const isActive = user.active !== false;
                  const roleLabel = roleLabels[getRoleKey(user)] || user.role || "Sin rol";
                  const speciality = getSpeciality(user?.speciality);
                  const hasSignature = Boolean(user.signature);

                  // Iniciales del usuario para el avatar
                  const initials = getInitials(user.name);

                  return (
                    <tr
                      key={user.code}
                      className={`transition-colors hover:bg-slate-50/70 ${!isActive ? "bg-slate-50/40 opacity-75" : ""
                        }`}
                    >
                      {/* Código */}
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 border border-slate-200">
                          #{user.code}
                        </span>
                      </td>

                      {/* Nombre con Avatar */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white shadow-xs ${user.role === "admin"
                              ? "bg-purple-600"
                              : user.role === "supervisor"
                                ? "bg-blue-600"
                                : "bg-teal-600"
                              }`}
                          >
                            {initials}
                          </div>
                          <div>
                            <div className="font-semibold text-slate-900">
                              {user.name}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Rol */}
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${user.role === "admin"
                            ? "bg-purple-50 text-purple-700 border-purple-200"
                            : user.role === "supervisor"
                              ? "bg-blue-50 text-blue-700 border-blue-200"
                              : "bg-teal-50 text-teal-700 border-teal-200"
                            }`}
                        >
                          {roleLabel}
                        </span>
                      </td>

                      {/* Especialidad */}
                      <td className="px-4 py-3">
                        {speciality ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${speciality.badge}`}
                          >
                            <span>{speciality.name}</span>
                          </span>
                        ) : (
                          <span className="text-slate-400 italic text-[11px]">—</span>
                        )}
                      </td>

                      {/* Firma */}
                      <td className="px-3 py-3 text-center">
                        {hasSignature ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200"
                            title="Firma digital guardada"
                          >
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 20 20"
                              fill="currentColor"
                              className="size-3"
                            >
                              <path
                                fillRule="evenodd"
                                d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
                                clipRule="evenodd"
                              />
                            </svg>
                            <span>Registrada</span>
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500"
                            title="Sin firma digital"
                          >
                            Sin firma
                          </span>
                        )}
                      </td>

                      {/* Estado */}
                      <td className="px-4 py-3">
                        {isActive ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200">
                            <span className="size-1.5 rounded-full bg-emerald-500"></span>
                            <span>Activo</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-500 border border-slate-200">
                            <span className="size-1.5 rounded-full bg-slate-400"></span>
                            <span>Inactivo</span>
                          </span>
                        )}
                      </td>

                      {/* Acciones */}
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Botón Editar */}
                          <button
                            type="button"
                            onClick={() => handleOpenEditModal(user)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-slate-700 shadow-2xs transition hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700 focus:outline-none"
                            title={`Editar datos de ${user.name}`}
                          >
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              fill="none"
                              viewBox="0 0 24 24"
                              strokeWidth="1.8"
                              stroke="currentColor"
                              className="size-3.5"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10"
                              />
                            </svg>
                            <span>Editar</span>
                          </button>

                          {/* Botón Activar / Desactivar */}
                          <button
                            type="button"
                            onClick={() => handleToggleUserActive(user)}
                            disabled={isBusy}
                            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 shadow-2xs transition focus:outline-none disabled:opacity-50 ${isActive
                              ? "border-slate-200 bg-white text-rose-600 hover:border-rose-300 hover:bg-rose-50/60 hover:text-rose-700"
                              : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                              }`}
                            title={isActive ? "Desactivar usuario" : "Activar usuario"}
                          >
                            {isBusy ? (
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                fill="none"
                                viewBox="0 0 24 24"
                                strokeWidth="2"
                                stroke="currentColor"
                                className="size-3.5 animate-spin"
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"
                                />
                              </svg>
                            ) : isActive ? (
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                fill="none"
                                viewBox="0 0 24 24"
                                strokeWidth="1.8"
                                stroke="currentColor"
                                className="size-3.5"
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  d="M22 10.5h-6m-2.25-4.125a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0ZM4 19.235v-.11a6.375 6.375 0 0 1 12.75 0v.109A12.318 12.318 0 0 1 10.374 21c-2.331 0-4.512-.645-6.374-1.766Z"
                                />
                              </svg>
                            ) : (
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                fill="none"
                                viewBox="0 0 24 24"
                                strokeWidth="1.8"
                                stroke="currentColor"
                                className="size-3.5"
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  d="M18 7.5v3m0 0v3m0-3h3m-3 0h-3m-2.25-4.125a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0ZM3 19.235v-.11a6.375 6.375 0 0 1 12.75 0v.109A12.318 12.318 0 0 1 9.374 21c-2.331 0-4.512-.645-6.374-1.766Z"
                                />
                              </svg>
                            )}
                            <span>{isActive ? "Desactivar" : "Activar"}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

/**
 * Icono visual de ordenamiento de columnas
 */
function SortIcon({ active, direction }) {
  if (!active) {
    return (
      <span className="text-slate-300 group-hover:text-slate-400">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-3.5"
        >
          <path
            fillRule="evenodd"
            d="M10 3a.75.75 0 0 1 .55.24l3.25 3.5a.75.75 0 1 1-1.1 1.02L10 4.852 7.3 7.76a.75.75 0 0 1-1.1-1.02l3.25-3.5A.75.75 0 0 1 10 3Zm-3.75 9.24a.75.75 0 0 1 1.1-1.02L10 14.148l2.7-2.928a.75.75 0 0 1 1.1 1.02l-3.25 3.5a.75.75 0 0 1-1.1 0l-3.25-3.5Z"
            clipRule="evenodd"
          />
        </svg>
      </span>
    );
  }

  return (
    <span className="text-blue-600 font-bold">
      {direction === "asc" ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-3.5"
        >
          <path
            fillRule="evenodd"
            d="M10 3a.75.75 0 0 1 .75.75v10.638l3.96-4.158a.75.75 0 1 1 1.08 1.04l-5.25 5.5a.75.75 0 0 1-1.08 0l-5.25-5.5a.75.75 0 1 1 1.08-1.04l3.96 4.158V3.75A.75.75 0 0 1 10 3Z"
            clipRule="evenodd"
            transform="rotate(180 10 10)"
          />
        </svg>
      ) : (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-3.5"
        >
          <path
            fillRule="evenodd"
            d="M10 3a.75.75 0 0 1 .75.75v10.638l3.96-4.158a.75.75 0 1 1 1.08 1.04l-5.25 5.5a.75.75 0 0 1-1.08 0l-5.25-5.5a.75.75 0 1 1 1.08-1.04l3.96 4.158V3.75A.75.75 0 0 1 10 3Z"
            clipRule="evenodd"
          />
        </svg>
      )}
    </span>
  );
}

/**
 * Obtener iniciales de un nombre (ej: "Juan Pérez" => "JP")
 */
function getInitials(name) {
  if (!name || typeof name !== "string") return "U";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * Modal para Crear / Editar Usuario
 */
function UserModal({ visible, mode, user, customRoles, canAddSpecialities, isSelf, onClose }) {
  const specialities = useSpecialities();
  const [addingSpeciality, setAddingSpeciality] = useState(false);
  const [specialityNotice, setSpecialityNotice] = useState("");
  const isEdit = mode === "edit" && user;
  const initialForm = useMemo(() => {
    if (isEdit) {
      const specialityRaw = user?.speciality;
      const hasSpeciality =
        specialityRaw !== null &&
        specialityRaw !== undefined &&
        String(specialityRaw).trim() !== "";
      return {
        code: String(user?.code ?? ""),
        name: user?.name ?? "",
        role: getRoleKey(user),
        speciality: hasSpeciality ? String(specialityRaw) : "",
        password: "",
        signature: user?.signature ?? EMPTY_SIGNATURE,
      };
    }
    return createEmptyUserForm();
  }, [isEdit, user]);

  const [form, setForm] = useState(initialForm);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [signatureTouched, setSignatureTouched] = useState(false);

  useEffect(() => {
    if (visible) {
      setForm(initialForm);
      setError(null);
      setBusy(false);
      setSignatureTouched(false);
      setAddingSpeciality(false);
      setSpecialityNotice("");
    }
  }, [initialForm, visible]);

  if (!visible) return null;

  const getView = (roleKey) =>
    customRoles.roles.find((r) => r.id === roleKey)?.view ?? roleKey;
  const view = getView(form.role);
  const isSpecialityRequired = Boolean(VIEWS[view]?.needsSpeciality);

  const handleFieldChange = (field) => (event) => {
    const value = event.target.value;
    setForm((prev) => ({
      ...prev,
      [field]: value,
      ...(field === "role"
        ? {
          speciality: VIEWS[getView(value)]?.needsSpeciality
            ? prev.speciality
            : "",
        }
        : {}),
    }));
  };

  const handleSignatureChange = (value) => {
    setSignatureTouched(true);
    setForm((prev) => ({
      ...prev,
      signature: value || EMPTY_SIGNATURE,
    }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy) return;

    setError(null);

    const numericCode = Number.parseInt(form.code, 10);
    if (!Number.isFinite(numericCode) || numericCode <= 0) {
      setError("Ingresa un código numérico válido.");
      return;
    }

    const nameValue = form.name.trim();
    if (!nameValue) {
      setError("El nombre es obligatorio.");
      return;
    }

    if (!form.role) {
      setError("Selecciona un rol para el usuario.");
      return;
    }

    let specialityValue = null;
    if (isSpecialityRequired) {
      const parsedSpeciality = Number.parseInt(form.speciality, 10);
      if (!Number.isFinite(parsedSpeciality)) {
        setError("Selecciona una especialidad válida para el personal técnico.");
        return;
      }
      specialityValue = parsedSpeciality;
    }

    const passwordValue = form.password.trim();
    if (passwordValue && passwordValue.length < 6) {
      setError("La contraseña debe tener al menos 6 caracteres.");
      return;
    }
    if (!isEdit && !passwordValue) {
      setError("Define una contraseña temporal para el nuevo usuario.");
      return;
    }

    // Sin la tabla de roles en el servidor no existe la columna role_id.
    const roleId = customRoles.available
      ? { roleId: view === form.role ? null : form.role }
      : {};

    try {
      setBusy(true);
      if (isEdit) {
        const patch = {
          name: nameValue,
          role: view,
          ...roleId,
          speciality: isSpecialityRequired ? specialityValue : null,
          updatedAt: new Date().toISOString(),
        };
        if (passwordValue) {
          patch.password = passwordValue;
        }
        if (signatureTouched) {
          patch.signature = form.signature ?? EMPTY_SIGNATURE;
        }
        await updateUser(user.code, patch);
      } else {
        await addUser({
          code: numericCode,
          name: nameValue,
          role: view,
          ...roleId,
          speciality: specialityValue,
          active: true,
          password: passwordValue,
          signature: form.signature ?? EMPTY_SIGNATURE,
        });
      }
      onClose();
    } catch (err) {
      setError(
        err?.message ||
        (isEdit
          ? "No se pudieron guardar los cambios del usuario."
          : "No se pudo crear el usuario.")
      );
    } finally {
      setBusy(false);
    }
  };

  const handleClose = () => {
    if (!busy) {
      onClose();
    }
  };

  const modalTitle = isEdit
    ? `Editar Usuario #${user?.code ?? ""}`
    : "Agregar Nuevo Usuario";
  const submitLabel = isEdit ? "Guardar cambios" : "Crear usuario";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
      <div className="w-full max-w-xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
        {/* Cabecera del Modal */}
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-100 text-blue-600">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth="2"
                stroke="currentColor"
                className="size-5"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z"
                />
              </svg>
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {modalTitle}
              </h2>
              <p className="text-xs text-slate-500">
                {isEdit
                  ? "Actualiza los datos del usuario y gestiona su firma digital"
                  : "Completa la información requerida para dar de alta el perfil"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={busy}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-600 transition"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth="2"
              stroke="currentColor"
              className="size-5"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Formulario */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[calc(85vh-5rem)] overflow-y-auto">
          {error ? (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth="2"
                stroke="currentColor"
                className="size-4 shrink-0 text-red-600"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z" />
              </svg>
              <span>{error}</span>
            </div>
          ) : null}

          {/* Grilla de Campos: Código y Nombre */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="user-code"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Código / Legajo <span className="text-rose-500">*</span>
              </label>
              <input
                id="user-code"
                type="number"
                min="1"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100 disabled:text-slate-500 transition"
                value={form.code}
                onChange={handleFieldChange("code")}
                disabled={busy || isEdit}
                placeholder="Ej: 105"
                required
              />
              {isEdit && (
                <span className="mt-1 block text-[10px] text-slate-400">
                  El código no puede modificarse una vez creado.
                </span>
              )}
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="user-name"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Nombre Completo <span className="text-rose-500">*</span>
              </label>
              <input
                id="user-name"
                type="text"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition"
                value={form.name}
                onChange={handleFieldChange("name")}
                disabled={busy}
                placeholder="Nombre y Apellido"
                required
              />
            </div>
          </div>

          {/* Grilla de Roles y Especialidad */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="user-role"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Rol Asignado <span className="text-rose-500">*</span>
              </label>
              <select
                id="user-role"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition"
                value={form.role}
                onChange={handleFieldChange("role")}
                disabled={busy || (isEdit && isSelf)}
                required
              >
                <option value="">Seleccionar rol</option>
                {Object.entries(ROLES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
                {customRoles.roles.length ? (
                  <optgroup label="Roles propios">
                    {customRoles.roles.map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
              <span className="mt-1 block text-xs text-slate-600">
                {isEdit && isSelf
                  ? "No puedes cambiar tu propio rol."
                  : VIEWS[view]
                    ? `Verá la página de ${VIEWS[view].label}.`
                    : ""}
              </span>
            </div>

            <div>
              <label
                htmlFor="user-speciality"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Especialidad {isSpecialityRequired && <span className="text-rose-500">*</span>}
              </label>
              <select
                id="user-speciality"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100 disabled:text-slate-400 transition"
                value={form.speciality}
                onChange={handleFieldChange("speciality")}
                disabled={busy || !isSpecialityRequired}
                required={isSpecialityRequired}
              >
                <option value="">
                  {isSpecialityRequired
                    ? "Seleccionar especialidad"
                    : "No aplica"}
                </option>
                {specialities.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              {!isSpecialityRequired ? (
                <span className="mt-1 block text-xs text-slate-600">
                  Solo se pide para las vistas de Supervisor y Mantenedor.
                </span>
              ) : canAddSpecialities && !addingSpeciality ? (
                <button
                  type="button"
                  className="mt-1 cursor-pointer text-xs font-semibold text-blue-700 hover:underline"
                  disabled={busy}
                  onClick={() => {
                    setSpecialityNotice("");
                    setAddingSpeciality(true);
                  }}
                >
                  + Agregar otra especialidad
                </button>
              ) : null}
            </div>
          </div>

          {addingSpeciality && isSpecialityRequired && (
            <SpecialityForm
              onCancel={() => setAddingSpeciality(false)}
              onSaved={({ speciality, movedOrders }) => {
                setForm((prev) => ({ ...prev, speciality: String(speciality.id) }));
                setAddingSpeciality(false);
                setSpecialityNotice(
                  `"${speciality.name}" quedó guardada y elegida.` +
                    (movedOrders ? ` Órdenes ya cargadas que ahora le corresponden: ${movedOrders}.` : ""),
                );
              }}
            />
          )}
          {specialityNotice && (
            <p role="status" className="rounded-lg bg-emerald-50 p-2 text-sm text-emerald-900">
              {specialityNotice}
            </p>
          )}

          {/* Campo Contraseña */}
          <div>
            <label
              htmlFor="user-password"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              {isEdit ? "Actualizar Contraseña" : "Contraseña Temporal"} {!isEdit && <span className="text-rose-500">*</span>}
            </label>
            <input
              id="user-password"
              type="password"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition"
              value={form.password}
              onChange={handleFieldChange("password")}
              disabled={busy}
              placeholder={
                isEdit
                  ? "Dejar en blanco para conservar la contraseña actual"
                  : "Ingresa una contraseña para el usuario"
              }
              {...(isEdit ? {} : { required: true })}
            />
          </div>

          {/* Firma Digital */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="block text-xs font-semibold text-slate-700">
                Firma Digitalizada (Opcional)
              </label>
              {form.signature && (
                <span className="text-[11px] font-medium text-emerald-600 flex items-center gap-1">
                  <span className="size-1.5 rounded-full bg-emerald-500"></span>
                  Firma presente
                </span>
              )}
            </div>
            <SignaturePad
              value={form.signature}
              onChange={handleSignatureChange}
              disabled={busy}
            />
            <p className="mt-1.5 text-[11px] text-slate-500">
              Dibuja la firma en el recuadro con el mouse o en pantalla táctil. Quedará guardada en el perfil local para su uso en firmas de órdenes.
            </p>
          </div>

          {/* Pie de Acciones */}
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
            <button
              type="button"
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition"
              onClick={handleClose}
              disabled={busy}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-500 active:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-1 transition disabled:opacity-50"
              disabled={busy}
            >
              {busy ? (
                <>
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth="2"
                    stroke="currentColor"
                    className="size-3.5 animate-spin"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"
                    />
                  </svg>
                  <span>Guardando...</span>
                </>
              ) : (
                <span>{submitLabel}</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * Lienzo de Digitalización de Firmas
 */
function SignaturePad({ value, onChange, disabled = false }) {
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);

  const resetCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.save();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#0f172a";
  }, []);

  useEffect(() => {
    resetCanvas();
    if (!value) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = new Image();
    img.onload = () => {
      resetCanvas();
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    img.src = value;
  }, [resetCanvas, value]);

  const getPoint = (event) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ratioX = canvas.width / rect.width;
    const ratioY = canvas.height / rect.height;
    return {
      x: (event.clientX - rect.left) * ratioX,
      y: (event.clientY - rect.top) * ratioY,
    };
  };

  const commitStroke = () => {
    const canvas = canvasRef.current;
    if (!canvas || !onChange) return;
    onChange(canvas.toDataURL("image/png"));
  };

  const handlePointerDown = (event) => {
    if (disabled) return;
    event.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture?.(event.pointerId);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const point = getPoint(event);
    if (!point) return;
    ctx.beginPath();
    ctx.moveTo(point.x, point.y);
    drawingRef.current = true;
  };

  const handlePointerMove = (event) => {
    if (disabled || !drawingRef.current) return;
    event.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const point = getPoint(event);
    if (!point) return;
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
  };

  const handlePointerUp = (event) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    event.preventDefault();
    commitStroke();
    const canvas = canvasRef.current;
    canvas?.releasePointerCapture?.(event.pointerId);
  };

  const handlePointerLeave = (event) => {
    if (!drawingRef.current) return;
    handlePointerUp(event);
  };

  const handleClear = () => {
    if (disabled) return;
    resetCanvas();
    onChange?.(EMPTY_SIGNATURE);
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="relative">
        <canvas
          ref={canvasRef}
          width={640}
          height={200}
          className={`h-40 w-full touch-none rounded-lg border border-dashed border-slate-300 bg-white shadow-2xs ${disabled ? "opacity-60" : "cursor-crosshair"
            }`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={handlePointerLeave}
        />
        {!value && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-300 select-none">
            Dibuja tu firma aquí
          </div>
        )}
      </div>

      <div className="mt-2.5 flex items-center justify-between">
        <span className="text-[10px] text-slate-400">
          Formato digital PNG transparente
        </span>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-800 transition disabled:opacity-50"
          onClick={handleClear}
          disabled={disabled || !value}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
            strokeWidth="1.8"
            stroke="currentColor"
            className="size-3.5 text-slate-500"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"
            />
          </svg>
          <span>Limpiar firma</span>
        </button>
      </div>
    </div>
  );
}
