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
import { getMachineLabel, getUserMachine, listMachineKeys, needsMachine } from "@/utils/maintenancePlan";
import RolesManager from "@/components/administrador/RolesManager";
import RoleForm from "@/components/administrador/RoleForm";
import SpecialitiesManager from "@/components/administrador/SpecialitiesManager";
import ConfirmDialog from "@/components/ConfirmDialog";
import Modal, { ModalError, ModalFooter } from "@/components/Modal";
import SpecialityForm from "@/components/administrador/SpecialityForm";

let Activity = ActivityStable ?? unstable_Activity;
const EMPTY_SIGNATURE = null;

function createEmptyUserForm() {
  return {
    code: "",
    name: "",
    role: "",
    speciality: "",
    machine: "",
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
  // Sin la actualización del servidor, los usuarios llegan sin este dato.
  const canSetMachine = users.some((u) => u.machine !== undefined);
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

  const toggleActive = async () => {
    const { user, activate } = toggling;
    await updateUser(user.code, { active: activate, updatedAt: new Date().toISOString() });
    setToggling(null);
    await refresh();
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4 pb-8">
      <Activity mode={modalState.open ? "visible" : "hidden"}>
        <UserModal
          visible={modalState.open}
          mode={modalState.mode}
          user={modalState.user}
          customRoles={customRoles}
          canAddSpecialities={canAddSpecialities}
          canSetMachine={canSetMachine}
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
          <button type="button" className="btn btn-primary" onClick={handleOpenCreateModal}>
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
                const machine = getUserMachine(user);
                const machineNote =
                  machine === undefined ? null : machine ? (
                    <span className="text-ink-2"> · {getMachineLabel(machine)}</span>
                  ) : (
                    <span className="font-medium text-warn-ink"> · Falta su máquina</span>
                  );
                return (
                  <tr
                    key={user.code}
                    className="max-md:grid max-md:grid-cols-[1fr_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:py-3"
                  >
                    <td className="py-2.5 pr-3 max-md:p-0">
                      <span className="font-semibold break-words">{user.name}</span>
                      {isSelf ? <span className="text-ink-2"> (tú)</span> : null}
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
                          onClick={() => handleOpenEditModal(user)}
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

/**
 * Modal para Crear / Editar Usuario
 */
function UserModal({ visible, mode, user, customRoles, canAddSpecialities, canSetMachine, isSelf, onClose }) {
  const specialities = useSpecialities();
  const [addingSpeciality, setAddingSpeciality] = useState(false);
  const [addingRole, setAddingRole] = useState(false);
  const [nestedBusy, setNestedBusy] = useState(false);
  const [notice, setNotice] = useState("");
  // El rol recién creado se puede elegir antes de que se actualice la lista.
  const [createdRole, setCreatedRole] = useState(null);
  const roles =
    createdRole && !customRoles.roles.some((r) => r.id === createdRole.id)
      ? [...customRoles.roles, createdRole]
      : customRoles.roles;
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
        machine: user?.machine ?? "",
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
      setAddingRole(false);
      setNestedBusy(false);
      setNotice("");
    }
  }, [initialForm, visible]);

  if (!visible) return null;

  const getView = (roleKey) =>
    roles.find((r) => r.id === roleKey)?.view ?? roleKey;
  const view = getView(form.role);
  const isSpecialityRequired = Boolean(VIEWS[view]?.needsSpeciality);
  const isMachineShown = isSpecialityRequired && needsMachine(form.speciality);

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
    if (addingRole || addingSpeciality) {
      setError(
        `Termina o cancela ${addingRole ? "el rol nuevo" : "la especialidad nueva"} antes de guardar el usuario.`,
      );
      return;
    }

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
    if (isMachineShown && canSetMachine && !form.machine) {
      setError("Elige la máquina de esta persona: en Autónomo solo verá las pautas de ella.");
      return;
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
    const machine = canSetMachine ? { machine: isMachineShown ? form.machine : null } : {};

    try {
      setBusy(true);
      if (isEdit) {
        const patch = {
          name: nameValue,
          role: view,
          ...roleId,
          speciality: isSpecialityRequired ? specialityValue : null,
          ...machine,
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
          ...machine,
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
    ? `Editar usuario ${user?.code ?? ""}`
    : "Nuevo usuario";
  const submitLabel = isEdit ? "Guardar cambios" : "Crear usuario";

  return (
    <Modal
      title={modalTitle}
      description={
        isEdit
          ? "Cambia sus datos, su contraseña o su firma."
          : "Con el código y la contraseña podrá entrar a SIGEM."
      }
      busy={busy || nestedBusy}
      onClose={handleClose}
      onSubmit={handleSubmit}
    >
          {/* Grilla de Campos: Código y Nombre */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="user-code"
                className="mb-1 block text-sm font-semibold text-slate-700"
              >
                Código <span className="text-rose-500">*</span>
              </label>
              <input
                id="user-code"
                type="number"
                min="1"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100 disabled:text-slate-500 transition"
                value={form.code}
                onChange={handleFieldChange("code")}
                disabled={busy || isEdit}
                placeholder="Ej: 105"
                required
              />
              {isEdit && (
                <span className="mt-1 block text-xs text-ink-2">
                  El código no puede modificarse una vez creado.
                </span>
              )}
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="user-name"
                className="mb-1 block text-sm font-semibold text-slate-700"
              >
                Nombre completo <span className="text-rose-500">*</span>
              </label>
              <input
                id="user-name"
                type="text"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition"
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
                className="mb-1 block text-sm font-semibold text-slate-700"
              >
                Rol <span className="text-rose-500">*</span>
              </label>
              <select
                id="user-role"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition"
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
                {roles.length ? (
                  <optgroup label="Roles propios">
                    {roles.map((role) => (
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
                    ? view === "metricas"
                      ? `Verá ${VIEWS[view].label.toLowerCase()}.`
                      : `Verá lo mismo que ${VIEWS[view].label}.`
                    : ""}
              </span>
              {customRoles.available && !(isEdit && isSelf) && !addingRole ? (
                <button
                  type="button"
                  className="mt-1 min-h-8 cursor-pointer text-sm font-semibold text-accent-ink hover:underline"
                  disabled={busy}
                  onClick={() => {
                    setNotice("");
                    setAddingSpeciality(false);
                    setAddingRole(true);
                  }}
                >
                  Crear otro rol
                </button>
              ) : null}
            </div>

            <div>
              <label
                htmlFor="user-speciality"
                className="mb-1 block text-sm font-semibold text-slate-700"
              >
                Especialidad {isSpecialityRequired && <span className="text-rose-500">*</span>}
              </label>
              <select
                id="user-speciality"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100 disabled:text-slate-400 transition"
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
                  Solo se pide a quienes ven la página de Supervisor o Mantenedor.
                </span>
              ) : canAddSpecialities && !addingSpeciality ? (
                <button
                  type="button"
                  className="mt-1 min-h-8 cursor-pointer text-sm font-semibold text-accent-ink hover:underline"
                  disabled={busy}
                  onClick={() => {
                    setNotice("");
                    setAddingRole(false);
                    setAddingSpeciality(true);
                  }}
                >
                  Crear otra especialidad
                </button>
              ) : null}
            </div>
          </div>

          {isMachineShown ? (
            <div>
              <label htmlFor="user-machine" className="mb-1 block text-sm font-semibold text-slate-700">
                Máquina {canSetMachine ? <span className="text-rose-500">*</span> : null}
              </label>
              <select
                id="user-machine"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100 disabled:text-slate-400 transition"
                value={form.machine}
                onChange={handleFieldChange("machine")}
                disabled={busy || !canSetMachine}
                required={canSetMachine}
              >
                <option value="">Seleccionar máquina</option>
                {listMachineKeys([]).map((key) => (
                  <option key={key} value={key}>
                    {getMachineLabel(key)}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-xs text-slate-600">
                {!canSetMachine
                  ? "Falta la actualización del servidor para guardar la máquina."
                  : isEdit && user.machine && form.machine !== user.machine
                    ? `Dejará de ver las pautas de ${getMachineLabel(user.machine)}, también las que tenga asignadas.`
                    : "Solo verá las pautas de esta máquina."}
              </span>
            </div>
          ) : null}

          {addingRole ? (
            <RoleForm
              inline
              roles={roles}
              onBusy={setNestedBusy}
              onCancel={() => setAddingRole(false)}
              onSaved={(role) => {
                setCreatedRole(role);
                setForm((prev) => ({
                  ...prev,
                  role: role.id,
                  speciality: VIEWS[role.view]?.needsSpeciality ? prev.speciality : "",
                }));
                setAddingRole(false);
                setNotice(`Rol «${role.name}» creado y elegido.`);
              }}
            />
          ) : null}
          {addingSpeciality && isSpecialityRequired ? (
            <SpecialityForm
              inline
              onBusy={setNestedBusy}
              onCancel={() => setAddingSpeciality(false)}
              onSaved={({ speciality, message }) => {
                setForm((prev) => ({ ...prev, speciality: String(speciality.id) }));
                setAddingSpeciality(false);
                setNotice(message);
              }}
            />
          ) : null}
          {notice ? (
            <p role="status" className="rounded-lg bg-ok-soft p-3 text-sm text-ok-ink">
              {notice}
            </p>
          ) : null}

          {/* Campo Contraseña */}
          <div>
            <label
              htmlFor="user-password"
              className="mb-1 block text-sm font-semibold text-slate-700"
            >
              {isEdit ? "Nueva contraseña" : "Contraseña temporal"} {!isEdit && <span className="text-rose-500">*</span>}
            </label>
            <input
              id="user-password"
              type="password"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition"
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
              <label className="block text-sm font-medium">
                Firma (opcional)
              </label>
              {form.signature && (
                <span className="text-xs font-medium text-emerald-600 flex items-center gap-1">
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
            <p className="mt-1.5 text-xs text-slate-500">
              Dibújala con el mouse o con el dedo. Se usa para firmar las órdenes.
            </p>
          </div>

          <ModalError>{error}</ModalError>
          <ModalFooter>
            <button type="button" className="btn" onClick={handleClose} disabled={busy || nestedBusy}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || nestedBusy}>
              {busy ? "Guardando…" : submitLabel}
            </button>
          </ModalFooter>
    </Modal>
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
          <div className="pointer-events-none absolute inset-px flex items-center justify-center rounded-lg bg-[#fff] text-sm text-black/70 select-none">
            Dibuja tu firma aquí
          </div>
        )}
      </div>

      <div className="mt-2.5 flex items-center justify-end">
        <button
          type="button"
          className="btn btn-sm"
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
