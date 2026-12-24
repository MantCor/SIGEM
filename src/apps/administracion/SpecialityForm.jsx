/** Agrega o modifica una especialidad. Se usa en su ventana y en la de usuario. */
import { useId, useRef, useState, useEffect } from "react";
import { getNameError, cleanName, MAX_NAME_LENGTH } from "@/shared/names";
import { inputClass } from "@/shared/form";
import { ModalError, ModalFooter } from "@/shared/Modal";
import { getPdfCode, normalizeSpeciality, useSpecialities } from "@/core/people";
import { listOrdersWithoutSpeciality } from "@/modules/ordenes";
import { saveSpeciality } from "./saveSpeciality";

function getCodeError(code, others) {
  if (!code) return "";
  if (getPdfCode(code) !== code || code.length < 2 || code.length > 10) {
    return "Usa entre 2 y 10 letras o números, sin espacios ni signos.";
  }
  const owner = others.find((speciality) => speciality.code === code);
  return owner ? `Ya existe: el código ${code} es de «${owner.name}».` : "";
}

export default function SpecialityForm({ speciality, inline = false, onBusy, onSaved, onCancel }) {
  const id = useId();
  const nameInput = useRef(null);
  const codeInput = useRef(null);
  const saving = useRef(false);
  const specialities = useSpecialities();
  const [name, setName] = useState(speciality?.name ?? "");
  const [code, setCode] = useState(speciality?.code ?? "");
  const [checked, setChecked] = useState(false);
  const [unknown, setUnknown] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listOrdersWithoutSpeciality()
      .then((groups) => active && setUnknown(groups))
      .catch(() => {}); // Es solo una ayuda: sin ella se puede guardar igual.
    return () => {
      active = false;
    };
  }, []);

  const others = specialities.filter((other) => other.id !== speciality?.id);
  const cleanCode = normalizeSpeciality(code);
  const nameProblem = getNameError(name, others.map((other) => other.name), "de la especialidad");
  const codeProblem = getCodeError(cleanCode, others);
  const show = (problem) => (checked || problem.startsWith("Ya existe") ? problem : "");
  const nameError = show(nameProblem);
  const codeError = show(codeProblem);

  const save = async () => {
    if (saving.current) return;
    setChecked(true);
    setError("");
    if (nameProblem) return nameInput.current?.focus();
    if (codeProblem) return codeInput.current?.focus();

    saving.current = true;
    setBusy(true);
    onBusy?.(true);
    try {
      const result = await saveSpeciality({
        id: speciality?.id,
        name: cleanName(name),
        code: cleanCode,
      });
      onBusy?.(false);
      const { speciality: saved, movedOrders } = result;
      onSaved({
        speciality: saved,
        message:
          `Especialidad «${saved.name}» guardada.` +
          (movedOrders
            ? ` Ahora le corresponden ${movedOrders} órdenes que estaban sin especialidad.`
            : ""),
      });
    } catch (err) {
      setError(err?.message || "No se pudo guardar la especialidad.");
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
        {busy ? "Guardando…" : speciality ? "Guardar cambios" : "Crear especialidad"}
      </button>
    </>
  );

  return (
    <div className={inline ? "space-y-4 rounded-lg border border-line-strong p-3" : "space-y-4"}>
      <div>
        <label htmlFor={`${id}-name`} className="mb-1 block text-sm font-semibold">
          {inline ? "Nombre de la especialidad nueva" : "Nombre"}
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
          placeholder="Ej.: Lubricación"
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

      <div>
        <label htmlFor={`${id}-code`} className="mb-1 block text-sm font-semibold">
          Código en el PDF de órdenes (opcional)
        </label>
        <input
          ref={codeInput}
          id={`${id}-code`}
          type="text"
          className={`${inputClass} uppercase placeholder:normal-case`}
          value={code}
          maxLength={10}
          autoComplete="off"
          placeholder="Ej.: LUB"
          aria-invalid={Boolean(codeError)}
          aria-describedby={codeError ? `${id}-code-error` : `${id}-code-help`}
          disabled={busy}
          onChange={(event) => {
            setCode(event.target.value);
            setError("");
          }}
          onKeyDown={handleKeyDown}
        />
        {codeError ? (
          <p id={`${id}-code-error`} role="alert" className="mt-1 text-sm text-bad-ink">
            {codeError}
          </p>
        ) : null}
        <p id={`${id}-code-help`} className="muted mt-1">
          Es la primera palabra de la especialidad en el PDF (ELP es Eléctrico). Sin código se puede
          asignar a personas, pero no recibe órdenes.
        </p>
        {unknown.length ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-ink-2">Códigos cargados que nadie tiene:</span>
            {unknown.map((group) => (
              <button
                key={group.code}
                type="button"
                className="chip"
                aria-pressed={cleanCode === group.code}
                title={group.text}
                disabled={busy}
                onClick={() => {
                  setCode(group.code);
                  setError("");
                }}
              >
                {group.code} ({group.count} {group.count === 1 ? "orden" : "órdenes"})
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <ModalError>{error}</ModalError>
      {inline ? <div className="flex flex-wrap justify-end gap-2">{actions}</div> : <ModalFooter>{actions}</ModalFooter>}
    </div>
  );
}
