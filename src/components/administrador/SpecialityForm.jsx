/** Agrega o modifica una especialidad. Se usa en el usuario nuevo y en la lista. */
import { useEffect, useState } from "react";
import { listOrdersWithoutSpeciality, saveSpeciality } from "@/utils/APIdb";
import { getPdfCode, getSpecialities, normalizeSpeciality } from "@/utils/specialities";
import { Field, buttonClass, inputClass, primaryButtonClass } from "@/components/metricas/controls";

export default function SpecialityForm({ speciality, onSaved, onCancel }) {
  const [name, setName] = useState(speciality?.name ?? "");
  const [code, setCode] = useState(speciality?.code ?? "");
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

  const handleSave = async () => {
    if (busy) return;
    const cleanName = name.trim();
    const cleanCode = normalizeSpeciality(code);
    const others = getSpecialities().filter((s) => s.id !== speciality?.id);

    if (!cleanName) return setError("Escribe un nombre para la especialidad.");
    if (others.some((s) => normalizeSpeciality(s.name) === normalizeSpeciality(cleanName))) {
      return setError("Ya existe una especialidad con ese nombre.");
    }
    if (cleanCode && (getPdfCode(cleanCode) !== cleanCode || cleanCode.length < 2 || cleanCode.length > 10)) {
      return setError("El código debe tener entre 2 y 10 letras o números, sin espacios.");
    }
    const sameCode = cleanCode && others.find((s) => s.code === cleanCode);
    if (sameCode) return setError(`El código ${cleanCode} ya es de ${sameCode.name}.`);

    setBusy(true);
    setError("");
    try {
      onSaved(await saveSpeciality({ id: speciality?.id, name: cleanName, code: cleanCode }));
    } catch (err) {
      setError(err?.message || "No se pudo guardar la especialidad.");
      setBusy(false);
    }
  };

  // No es un <form>: puede ir dentro del formulario del usuario.
  const handleKeyDown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      handleSave();
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={speciality ? "Nombre" : "Nueva especialidad"}>
          <input
            type="text"
            className={inputClass}
            value={name}
            maxLength={40}
            autoFocus
            placeholder="Ej.: Mantenedores"
            disabled={busy}
            onChange={(e) => {
              setName(e.target.value);
              setError("");
            }}
            onKeyDown={handleKeyDown}
          />
        </Field>
        <Field label="Código en el PDF de órdenes (opcional)">
          <input
            type="text"
            className={`${inputClass} uppercase placeholder:normal-case`}
            value={code}
            maxLength={10}
            placeholder="Ej.: ELP es Eléctrico"
            disabled={busy}
            onChange={(e) => {
              setCode(e.target.value);
              setError("");
            }}
            onKeyDown={handleKeyDown}
          />
        </Field>
      </div>
      <p className="text-xs text-slate-600">
        Con el código, SIGEM reconoce las órdenes de esta especialidad. Sin él, se puede
        asignar a personas, pero no recibirá órdenes.
      </p>
      {unknown.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
          <span>Órdenes cargadas sin especialidad:</span>
          {unknown.map((group) => (
            <button
              key={group.code}
              type="button"
              className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 font-semibold hover:bg-slate-100"
              title={`Usar el código ${group.code}: ${group.text}`}
              disabled={busy}
              onClick={() => {
                setCode(group.code);
                setError("");
              }}
            >
              {group.code} ({group.count})
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-rose-50 p-2 text-sm text-rose-800">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className={buttonClass} disabled={busy} onClick={onCancel}>
          Cancelar
        </button>
        <button type="button" className={primaryButtonClass} disabled={busy} onClick={handleSave}>
          {busy ? "Guardando…" : speciality ? "Guardar especialidad" : "Agregar especialidad"}
        </button>
      </div>
    </div>
  );
}
