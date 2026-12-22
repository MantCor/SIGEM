/** Crea o modifica un rol. Se usa en la ventana de Roles y en la de usuario. */
import { useId, useRef, useState } from "react";
import { ModalError, ModalFooter } from "@/components/Modal";
import { inputClass } from "@/components/metricas/controls";
import { saveRole } from "@/utils/APIdb";
import { MAX_NAME_LENGTH, cleanName, getNameError } from "@/utils/names";
import { BUILT_IN_ROLES, VIEWS } from "@/utils/views";

export default function RoleForm({
  role,
  roles,
  users = [],
  isOwnRole = false,
  inline = false,
  onBusy,
  onSaved,
  onCancel,
}) {
  const id = useId();
  const nameInput = useRef(null);
  const viewGroup = useRef(null);
  const saving = useRef(false);
  const [name, setName] = useState(role?.name ?? "");
  const [view, setView] = useState(role?.view ?? "");
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const takenNames = [
    ...BUILT_IN_ROLES.map((key) => VIEWS[key].label),
    ...roles.filter((other) => other.id !== role?.id).map((other) => other.name),
  ];
  const problem = getNameError(name, takenNames, "del rol");
  // Mientras escribe solo se avisa si el nombre ya existe; el resto, al guardar.
  const nameError = checked || problem.startsWith("Ya existe") ? problem : "";
  const viewError = checked && !view ? "Elige qué verán las personas con este rol." : "";
  const members = role ? users.filter((user) => user.role_id === role.id) : [];
  const viewChanged = Boolean(role) && view !== role.view;
  const withoutSpeciality = VIEWS[view]?.needsSpeciality
    ? members.filter((user) => !user.speciality)
    : [];
  const unchanged = Boolean(role) && !viewChanged && cleanName(name) === role.name;

  const save = async () => {
    if (saving.current) return;
    setChecked(true);
    setError("");
    if (problem) return nameInput.current?.focus();
    if (!view) return viewGroup.current?.querySelector("input")?.focus();
    if (unchanged) return onCancel();

    saving.current = true;
    setBusy(true);
    onBusy?.(true);
    try {
      const saved = await saveRole({ id: role?.id, name: cleanName(name), view });
      onBusy?.(false);
      onSaved(saved);
    } catch (err) {
      setError(err?.message || "No se pudo guardar el rol.");
      setBusy(false);
      onBusy?.(false);
    } finally {
      saving.current = false;
    }
  };

  // No es un <form>: puede ir dentro del formulario de usuario.
  const handleKeyDown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      save();
    }
  };

  const actions = (
    <>
      <button type="button" className="btn" disabled={busy} onClick={onCancel}>
        {inline ? "Cancelar" : "Volver"}
      </button>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
        {busy ? "Guardando…" : role ? "Guardar cambios" : "Crear rol"}
      </button>
    </>
  );

  return (
    <div className={inline ? "space-y-4 rounded-lg border border-line-strong p-3" : "space-y-4"}>
      <div>
        <label htmlFor={`${id}-name`} className="mb-1 block text-sm font-semibold">
          {inline ? "Nombre del rol nuevo" : "Nombre"}
        </label>
        <input
          ref={nameInput}
          id={`${id}-name`}
          type="text"
          className={inputClass}
          value={name}
          maxLength={MAX_NAME_LENGTH}
          autoFocus
          data-autofocus
          autoComplete="off"
          placeholder="Ej.: Jefe de planta"
          aria-invalid={Boolean(nameError)}
          aria-describedby={nameError ? `${id}-name-error` : undefined}
          disabled={busy}
          onChange={(event) => {
            setName(event.target.value);
            setError("");
          }}
          onKeyDown={handleKeyDown}
        />
        {nameError ? (
          <p id={`${id}-name-error`} role="alert" className="mt-1 text-sm text-bad-ink">
            {nameError}
          </p>
        ) : null}
      </div>

      <fieldset
        ref={viewGroup}
        disabled={busy || isOwnRole}
        aria-describedby={viewError ? `${id}-view-error` : undefined}
      >
        <legend className="mb-1 text-sm font-semibold">Qué verá en la página</legend>
        <div className="divide-y divide-line rounded-lg border border-line-strong">
          {Object.entries(VIEWS).map(([key, { label, description }]) => (
            <label
              key={key}
              className={`flex cursor-pointer items-start gap-3 p-3 text-sm first:rounded-t-lg last:rounded-b-lg ${
                view === key ? "bg-accent-soft" : "hover:bg-hover"
              }`}
            >
              <input
                type="radio"
                name={`${id}-view`}
                className="mt-0.5 size-4 shrink-0"
                value={key}
                checked={view === key}
                onChange={() => setView(key)}
                onKeyDown={handleKeyDown}
              />
              <span>
                <span className="block font-semibold">{BUILT_IN_ROLES.includes(key) ? `Lo mismo que ${label}` : label}
                </span>
                <span className="text-ink-2">{description}</span>
              </span>
            </label>
          ))}
        </div>
        {viewError ? (
          <p id={`${id}-view-error`} role="alert" className="mt-1 text-sm text-bad-ink">
            {viewError}
          </p>
        ) : null}
        {isOwnRole ? (
          <p className="muted mt-1">
            Es tu propio rol: puedes cambiar el nombre, pero no lo que ve, para que no pierdas el acceso.
          </p>
        ) : null}
      </fieldset>

      {viewChanged && members.length ? (
        <p className="rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
          {members.length === 1
            ? `${members[0].name} verá otra página`
            : `${members.length} personas verán otra página`}{" "}
          la próxima vez que entren.
          {withoutSpeciality.length
            ? ` Después tendrás que elegir la especialidad de ${withoutSpeciality.map((user) => user.name).join(", ")}.`
            : ""}
        </p>
      ) : null}
      <ModalError>{error}</ModalError>
      {inline ? <div className="flex flex-wrap justify-end gap-2">{actions}</div> : <ModalFooter>{actions}</ModalFooter>}
    </div>
  );
}
