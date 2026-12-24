/** Ventana para crear o modificar a una persona. */
import { useRef, useState } from "react";
import Modal, { ModalError, ModalFooter } from "@/components/Modal";
import { inputClass } from "@/components/metricas/controls";
import RoleForm from "@/components/administrador/RoleForm";
import SignaturePad from "@/components/administrador/SignaturePad";
import SpecialityForm from "@/components/administrador/SpecialityForm";
import { addUser, updateUser } from "@/utils/APIdb";
import { getMachineLabel, listMachineKeys } from "@/utils/maintenancePlan";
import { getNameKey } from "@/utils/names";
import {
  AREAS,
  MAINTENANCE,
  MIN_PASSWORD_LENGTH,
  PRODUCTION,
  createTemporaryPassword,
  getArea,
  getDefaultSpeciality,
  isSpecialityOf,
} from "@/utils/people";
import { useSpecialities } from "@/utils/specialities";
import { BUILT_IN_ROLES, VIEWS } from "@/utils/views";

const LINKS = [
  { id: "planta", name: "Planta" },
  { id: "externo", name: "Externo" },
];

const getInitialForm = (user) => ({
  code: String(user?.code ?? ""),
  name: user?.name ?? "",
  role: user ? user.role_id || user.role || "" : "mantenedor",
  area: user ? getArea(user) : MAINTENANCE,
  speciality: String(user?.speciality ?? ""),
  machines: user?.machines ?? [],
  link: user?.vinculo ?? "planta",
  password: user ? "" : createTemporaryPassword(),
  signature: user?.signature ?? null,
});

function Field({ id, label, optional = false, error, hint, children }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">
        {label}
        {optional ? <span className="font-normal text-ink-2"> (opcional)</span> : null}
      </label>
      {children}
      <FieldNote id={id} error={error} hint={hint} />
    </div>
  );
}

function FieldNote({ id, error, hint }) {
  if (error) {
    return (
      <p id={`${id}-note`} role="alert" className="mt-1 text-sm text-bad-ink">
        {error}
      </p>
    );
  }
  return hint ? (
    <p id={`${id}-note`} className="mt-1 text-sm text-ink-2">
      {hint}
    </p>
  ) : null;
}

function LinkButton({ children, ...props }) {
  return (
    <button
      type="button"
      className="mt-1 min-h-8 cursor-pointer text-sm font-semibold text-accent-ink hover:underline"
      {...props}
    >
      {children}
    </button>
  );
}

/** Lo que hay que entregarle a la persona. La contraseña no se guarda a la vista. */
function LoginDetails({ name, code, password, isTemporary, onClose }) {
  return (
    <Modal key="details" title="Datos para ingresar" size="md" onClose={onClose}>
      <p>
        Entrégale estos datos a <strong>{name}</strong>.
        {isTemporary ? " Al entrar deberá crear su propia contraseña." : ""}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg bg-sunken p-3">
        <dt className="text-ink-2">Código</dt>
        <dd className="font-semibold tabular-nums">{code}</dd>
        <dt className="text-ink-2">Contraseña temporal</dt>
        <dd className="font-semibold break-all">{password}</dd>
      </dl>
      <p className="muted">No se vuelve a mostrar. Si se pierde, crea otra desde «Editar».</p>
      <ModalFooter>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Listo
        </button>
      </ModalFooter>
    </Modal>
  );
}

export default function UserForm({ user, users, customRoles, canAddSpecialities, isSelf, onClose }) {
  const isEdit = Boolean(user);
  const specialities = useSpecialities();
  const [form, setForm] = useState(() => getInitialForm(user));
  const [checked, setChecked] = useState(false);
  const [signatureTouched, setSignatureTouched] = useState(false);
  const [adding, setAdding] = useState(null); // "role" o "speciality"
  const [createdRole, setCreatedRole] = useState(null);
  const [nestedBusy, setNestedBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [details, setDetails] = useState(null);
  const fields = useRef(null);

  // Sin la actualización del servidor, los usuarios llegan sin estos datos.
  const hasWorkData = users.some((other) => other.machines !== undefined);
  const hasTemporary = users.some((other) => other.clave_temporal !== undefined);

  // El rol recién creado se puede elegir antes de que se actualice la lista.
  const roles =
    createdRole && !customRoles.roles.some((role) => role.id === createdRole.id)
      ? [...customRoles.roles, createdRole]
      : customRoles.roles;
  const getView = (roleKey) => roles.find((role) => role.id === roleKey)?.view ?? roleKey;
  const view = getView(form.role);
  const isTechnical = Boolean(VIEWS[view]?.needsSpeciality);
  const isProduction = hasWorkData && form.area === PRODUCTION;
  const machineKeys = [...new Set([...listMachineKeys([]), ...form.machines])];

  const name = form.name.trim().replace(/\s+/g, " ");
  const password = form.password.trim();
  const code = /^\d{1,9}$/.test(form.code.trim()) ? Number(form.code) : 0;
  const codeOwner = isEdit ? null : users.find((other) => Number(other.code) === code);
  const sameName =
    !isEdit && name ? users.find((other) => getNameKey(other.name ?? "") === getNameKey(name)) : null;

  const problems = {
    name: !name
      ? "Escribe el nombre."
      : !isEdit && !name.includes(" ")
        ? "Escribe nombre y apellido."
        : "",
    code: isEdit
      ? ""
      : !code
        ? "Escribe el código, solo con números."
        : codeOwner
          ? `Ese código es de ${codeOwner.name}.`
          : "",
    role: form.role ? "" : "Elige un rol.",
    speciality: isTechnical && !form.speciality ? "Elige una especialidad." : "",
    machines: isTechnical && isProduction && !form.machines.length ? "Elige al menos una máquina." : "",
    password:
      (!isEdit || password) && password.length < MIN_PASSWORD_LENGTH
        ? `Usa al menos ${MIN_PASSWORD_LENGTH} caracteres.`
        : "",
  };
  const shown = checked ? problems : {};
  // Un código repetido se avisa de inmediato.
  const codeError = shown.code || (codeOwner ? problems.code : "");

  const update = (changes) => {
    setForm((prev) => ({ ...prev, ...changes }));
    setError("");
  };
  const setField = (field) => (event) => update({ [field]: event.target.value });
  const setArea = (area) =>
    update({
      area,
      ...(form.speciality && isSpecialityOf(form.speciality, area)
        ? {}
        : { speciality: getDefaultSpeciality(area) }),
    });
  const toggleMachine = (key) =>
    update({
      machines: machineKeys.filter((other) => form.machines.includes(other) !== (other === key)),
    });
  const openNested = (kind) => {
    setNotice("");
    setAdding(kind);
  };

  const removed = (user?.machines ?? []).filter((key) => !form.machines.includes(key));
  const machinesHint = !isProduction
    ? "Solo como referencia: en Mantenimiento se ven las pautas de todas las máquinas."
    : removed.length && getArea(user) === PRODUCTION
      ? `Dejará de ver las pautas de ${removed.map(getMachineLabel).join(", ")}, también las que tenga asignadas.`
      : "Solo verá las pautas de estas máquinas.";

  const save = async () => {
    setError("");
    if (adding) {
      setError(
        `Termina o cancela ${adding === "role" ? "el rol nuevo" : "la especialidad nueva"} antes de guardar.`,
      );
      return;
    }
    setChecked(true);
    const firstProblem = Object.keys(problems).find((field) => problems[field]);
    if (firstProblem) {
      fields.current
        ?.querySelector(firstProblem === "machines" ? "[name=machines]" : `#user-${firstProblem}`)
        ?.focus();
      return;
    }

    const data = {
      name,
      role: view,
      speciality: isTechnical ? Number(form.speciality) : null,
      // Sin la tabla de roles en el servidor no existe la columna role_id.
      ...(customRoles.available ? { roleId: view === form.role ? null : form.role } : {}),
      ...(hasWorkData
        ? {
            area: isTechnical ? form.area : null,
            machines: isTechnical && form.machines.length ? form.machines : null,
            link: isTechnical ? form.link : null,
          }
        : {}),
    };

    setBusy(true);
    try {
      if (isEdit) {
        await updateUser(user.code, {
          ...data,
          ...(password ? { password } : {}),
          ...(signatureTouched ? { signature: form.signature } : {}),
        });
      } else {
        await addUser({ ...data, code, password, signature: form.signature });
      }
      if (password && !isSelf) setDetails({ name, code: user?.code ?? code, password });
      else onClose();
    } catch (err) {
      setError(err?.message || "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  };

  if (details) return <LoginDetails {...details} isTemporary={hasTemporary} onClose={onClose} />;

  return (
    <Modal
      key="form"
      title={isEdit ? `Editar a ${user.name}` : "Nuevo usuario"}
      size="md"
      busy={busy || nestedBusy}
      onClose={onClose}
      onSubmit={save}
    >
      <div ref={fields} className="space-y-4">
        <Field
          id="user-name"
          label="Nombre completo"
          error={shown.name}
          hint={
            sameName
              ? `Ya existe ${sameName.name} (${sameName.code}${sameName.active === false ? ", inactivo" : ""}). Revisa que no sea la misma persona.`
              : ""
          }
        >
          <input
            id="user-name"
            data-autofocus={isEdit ? undefined : true}
            className={inputClass}
            autoComplete="off"
            maxLength={80}
            value={form.name}
            onChange={setField("name")}
            disabled={busy}
            aria-invalid={Boolean(shown.name)}
            aria-describedby="user-name-note"
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="user-code"
            label="Código"
            error={codeError}
            hint={isEdit ? "No se puede cambiar." : "Con él entra a SIGEM."}
          >
            <input
              id="user-code"
              inputMode="numeric"
              className={inputClass}
              autoComplete="off"
              value={form.code}
              onChange={setField("code")}
              disabled={busy || isEdit}
              aria-invalid={Boolean(codeError)}
              aria-describedby="user-code-note"
            />
          </Field>

          <div>
            <Field
              id="user-role"
              label="Rol"
              error={shown.role}
              hint={
                isSelf
                  ? "No puedes cambiar tu propio rol."
                  : view !== form.role && VIEWS[view]
                    ? `Verá lo mismo que ${VIEWS[view].label}.`
                    : ""
              }
            >
              <select
                id="user-role"
                className={inputClass}
                value={form.role}
                onChange={setField("role")}
                disabled={busy || isSelf}
                aria-describedby="user-role-note"
              >
                {form.role ? null : <option value="">Elegir…</option>}
                {BUILT_IN_ROLES.map((key) => (
                  <option key={key} value={key}>
                    {VIEWS[key].label}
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
            </Field>
            {customRoles.available && !isSelf && adding !== "role" ? (
              <LinkButton disabled={busy} onClick={() => openNested("role")}>
                Crear otro rol
              </LinkButton>
            ) : null}
          </div>
        </div>

        {adding === "role" ? (
          <RoleForm
            inline
            roles={roles}
            onBusy={setNestedBusy}
            onCancel={() => setAdding(null)}
            onSaved={(role) => {
              setCreatedRole(role);
              update({ role: role.id });
              setAdding(null);
              setNotice(`Rol «${role.name}» creado y elegido.`);
            }}
          />
        ) : null}

        {isTechnical ? (
          <>
            <div className={hasWorkData ? "grid gap-4 sm:grid-cols-2" : ""}>
              {hasWorkData ? (
                <Field id="user-area" label="Área">
                  <select
                    id="user-area"
                    className={inputClass}
                    value={form.area}
                    onChange={(event) => setArea(event.target.value)}
                    disabled={busy}
                  >
                    {AREAS.map((area) => (
                      <option key={area.id} value={area.id}>
                        {area.name}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}
              <div>
                <Field id="user-speciality" label="Especialidad" error={shown.speciality}>
                  <select
                    id="user-speciality"
                    className={inputClass}
                    value={form.speciality}
                    onChange={setField("speciality")}
                    disabled={busy}
                    aria-invalid={Boolean(shown.speciality)}
                    aria-describedby="user-speciality-note"
                  >
                    {form.speciality ? null : <option value="">Elegir…</option>}
                    {specialities
                      .filter(({ id }) => !hasWorkData || isSpecialityOf(id, form.area))
                      .map(({ id, name: label }) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                  </select>
                </Field>
                {canAddSpecialities && adding !== "speciality" ? (
                  <LinkButton disabled={busy} onClick={() => openNested("speciality")}>
                    Crear otra especialidad
                  </LinkButton>
                ) : null}
              </div>
            </div>

            {adding === "speciality" ? (
              <SpecialityForm
                inline
                onBusy={setNestedBusy}
                onCancel={() => setAdding(null)}
                onSaved={({ speciality, message }) => {
                  update({ speciality: String(speciality.id) });
                  setAdding(null);
                  setNotice(message);
                }}
              />
            ) : null}

            {hasWorkData ? (
              <>
                <fieldset disabled={busy} aria-describedby="user-machines-note">
                  <legend className="mb-1 text-sm font-semibold">
                    Máquinas asociadas
                    {isProduction ? null : <span className="font-normal text-ink-2"> (opcional)</span>}
                  </legend>
                  <div className="grid grid-cols-2 gap-x-4">
                    {machineKeys.map((key) => (
                      <label key={key} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-11">
                        <input
                          type="checkbox"
                          name="machines"
                          value={key}
                          className="size-5 shrink-0"
                          checked={form.machines.includes(key)}
                          onChange={() => toggleMachine(key)}
                        />
                        {getMachineLabel(key)}
                      </label>
                    ))}
                  </div>
                  <FieldNote id="user-machines" error={shown.machines} hint={machinesHint} />
                </fieldset>

                <div role="group" aria-labelledby="user-link-label">
                  <span id="user-link-label" className="mb-1 block text-sm font-semibold">
                    Vínculo
                  </span>
                  <div className="segmented">
                    {LINKS.map((link) => (
                      <button
                        key={link.id}
                        type="button"
                        aria-pressed={form.link === link.id}
                        disabled={busy}
                        onClick={() => update({ link: link.id })}
                      >
                        {link.name}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <p className="rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
                Falta la actualización del servidor para guardar el área, las máquinas y el vínculo.
              </p>
            )}
          </>
        ) : null}

        {notice ? (
          <p role="status" className="rounded-lg bg-ok-soft p-3 text-sm text-ok-ink">
            {notice}
          </p>
        ) : null}

        <Field
          id="user-password"
          label={!isEdit ? "Contraseña temporal" : isSelf ? "Nueva contraseña" : "Nueva contraseña temporal"}
          optional={isEdit}
          error={shown.password}
          hint={
            isEdit && !password
              ? "Déjala en blanco para conservar la actual."
              : hasTemporary && !isSelf
                ? "Sirve para el primer ingreso. Después la persona crea la suya."
                : ""
          }
        >
          <div className="flex gap-2">
            <input
              id="user-password"
              className={inputClass}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={form.password}
              onChange={setField("password")}
              disabled={busy}
              aria-invalid={Boolean(shown.password)}
              aria-describedby="user-password-note"
            />
            {isSelf ? null : (
              <button
                type="button"
                className="btn shrink-0"
                disabled={busy}
                onClick={() => update({ password: createTemporaryPassword() })}
              >
                {form.password ? "Generar otra" : "Generar"}
              </button>
            )}
          </div>
        </Field>

        <details className="rounded-lg border border-line">
          <summary className="min-h-10 cursor-pointer px-3 py-2 text-sm font-semibold">
            Firma <span className="font-normal text-ink-2">({form.signature ? "registrada" : "opcional"})</span>
          </summary>
          <div className="space-y-2 px-3 pb-3">
            <p className="muted">Se dibuja con el mouse o con el dedo. Se usa para firmar las órdenes.</p>
            <SignaturePad
              value={form.signature}
              disabled={busy}
              onChange={(signature) => {
                setSignatureTouched(true);
                update({ signature: signature || null });
              }}
            />
          </div>
        </details>

        <ModalError>{error}</ModalError>
      </div>
      <ModalFooter>
        <button type="button" className="btn" onClick={onClose} disabled={busy || nestedBusy}>
          Cancelar
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || nestedBusy}>
          {busy ? "Guardando…" : isEdit ? "Guardar cambios" : "Crear usuario"}
        </button>
      </ModalFooter>
    </Modal>
  );
}
