/**
 * Roles creados por el administrador: un nombre y la versión de la página que
 * verán las personas con ese rol.
 */
import { useEffect, useState } from "react";
import { deleteRole, saveRole } from "@/utils/APIdb";
import { VIEWS } from "@/utils/views";
import {
  Field,
  buttonClass,
  inputClass,
  primaryButtonClass,
} from "@/components/metricas/controls";

const BUILT_IN = ["admin", "supervisor", "mantenedor"];
const EMPTY = { id: null, name: "", view: "" };

const normalize = (text) => text.trim().toLocaleLowerCase("es");

export default function RolesManager({ roles, available, users, currentRoleId, onClose }) {
  const [form, setForm] = useState(EMPTY);
  const [deletingId, setDeletingId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [busy, onClose]);

  const usersWith = (roleId) => users.filter((u) => u.role_id === roleId);

  const run = async (action, message) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(message);
      setForm(EMPTY);
      setDeletingId(null);
    } catch (err) {
      setError(err?.message || "No se pudo guardar el rol.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    const name = form.name.trim();
    const taken = [
      ...BUILT_IN.map((view) => VIEWS[view].label),
      ...roles.filter((r) => r.id !== form.id).map((r) => r.name),
    ].some((other) => normalize(other) === normalize(name));

    if (!name) return setError("Escribe un nombre para el rol.");
    if (taken) return setError("Ya existe un rol con ese nombre.");
    if (!form.view) return setError("Elige qué versión de la página verá.");

    const previous = roles.find((r) => r.id === form.id);
    if (previous && previous.id === currentRoleId && previous.view !== form.view) {
      return setError(
        "Es tu propio rol. Si cambias su vista podrías perder el acceso de administrador.",
      );
    }

    const missing = VIEWS[form.view].needsSpeciality
      ? usersWith(form.id).filter((u) => !u.speciality)
      : [];
    return run(
      () => saveRole({ ...form, name }),
      missing.length
        ? `Rol guardado. Falta elegir la especialidad de: ${missing.map((u) => u.name).join(", ")}.`
        : `Rol "${name}" guardado.`,
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/60 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="roles-title"
    >
      <div className="w-full max-w-3xl rounded-xl bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="roles-title" className="text-lg font-bold text-slate-900">
              Roles
            </h2>
            <p className="text-sm text-slate-600">
              Crea los roles que necesites y elige qué versión de la página ve cada uno.
            </p>
          </div>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>
            Cerrar
          </button>
        </div>

        {!available ? (
          <p role="alert" className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            El servidor todavía no puede guardar roles propios. Falta aplicar la
            actualización de base de datos incluida en la carpeta supabase/migraciones.
          </p>
        ) : null}

        <ul className="mt-4 divide-y divide-slate-200 rounded-lg border border-slate-200">
          {BUILT_IN.map((view) => (
            <li key={view} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="font-semibold text-slate-900">{VIEWS[view].label}</span>
              <span className="text-slate-600">Rol de fábrica</span>
            </li>
          ))}
          {roles.map((role) => {
            const count = usersWith(role.id).length;
            return (
              <li key={role.id} className="px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900">{role.name}</span>
                    <span className="block text-slate-600">
                      Ve la página de {VIEWS[role.view]?.label ?? role.view} ·{" "}
                      {count === 1 ? "1 persona" : `${count} personas`}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy}
                      onClick={() => {
                        setForm({ id: role.id, name: role.name, view: role.view });
                        setError("");
                        setNotice("");
                      }}
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy || count > 0}
                      title={count > 0 ? "Cambia primero el rol de esas personas" : undefined}
                      onClick={() => setDeletingId(role.id)}
                    >
                      Eliminar
                    </button>
                  </div>
                </div>
                {deletingId === role.id ? (
                  <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                    <span className="text-slate-800">¿Eliminar el rol {role.name}?</span>
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() => setDeletingId(null)}
                      disabled={busy}
                    >
                      No
                    </button>
                    <button
                      type="button"
                      className="h-9 cursor-pointer rounded-md bg-rose-700 px-3 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                      onClick={() =>
                        run(() => deleteRole(role.id), `Rol "${role.name}" eliminado.`)
                      }
                      disabled={busy}
                    >
                      Sí, eliminar
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>

        <form onSubmit={handleSubmit} className="mt-5">
          <h3 className="text-sm font-bold text-slate-900">
            {form.id ? "Editar rol" : "Nuevo rol"}
          </h3>
          <fieldset disabled={busy || !available} className="mt-2 space-y-3 disabled:opacity-60">
            <Field label="Nombre">
              <input
                type="text"
                className={inputClass}
                value={form.name}
                maxLength={40}
                placeholder="Ej.: Jefe de planta"
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
              />
            </Field>
            <div>
              <span className="mb-1 block text-xs font-medium text-slate-600">
                Versión de la página que verá
              </span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {Object.entries(VIEWS).map(([view, { label, description }]) => (
                  <label
                    key={view}
                    className={`flex cursor-pointer gap-2 rounded-lg border p-3 text-sm ${
                      form.view === view
                        ? "border-blue-600 bg-blue-50"
                        : "border-slate-200 hover:border-slate-400"
                    }`}
                  >
                    <input
                      type="radio"
                      name="role-view"
                      className="mt-0.5 scheme-light"
                      value={view}
                      checked={form.view === view}
                      onChange={() => setForm((prev) => ({ ...prev, view }))}
                    />
                    <span>
                      <span className="block font-semibold text-slate-900">{label}</span>
                      <span className="text-slate-600">{description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </fieldset>

          {error ? (
            <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
              {notice}
            </p>
          ) : null}

          <div className="mt-4 flex justify-end gap-2">
            {form.id ? (
              <button
                type="button"
                className={buttonClass}
                onClick={() => setForm(EMPTY)}
                disabled={busy}
              >
                Cancelar edición
              </button>
            ) : null}
            <button type="submit" className={primaryButtonClass} disabled={busy || !available}>
              {busy ? "Guardando…" : form.id ? "Guardar cambios" : "Crear rol"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
