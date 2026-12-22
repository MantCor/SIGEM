/** Lista de especialidades: agregar, cambiar o eliminar las propias. */
import { useEffect, useState } from "react";
import { deleteSpeciality } from "@/utils/APIdb";
import { useSpecialities } from "@/utils/specialities";
import { buttonClass, primaryButtonClass } from "@/components/metricas/controls";
import SpecialityForm from "./SpecialityForm";

export default function SpecialitiesManager({ available, users, onClose }) {
  const specialities = useSpecialities();
  const [editing, setEditing] = useState(null); // null | "new" | especialidad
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

  const open = (value) => {
    setEditing(value);
    setDeletingId(null);
    setError("");
    setNotice("");
  };

  const handleDelete = async (speciality) => {
    setBusy(true);
    setError("");
    try {
      await deleteSpeciality(speciality.id);
      setNotice(`Especialidad "${speciality.name}" eliminada.`);
      setDeletingId(null);
    } catch (err) {
      setError(err?.message || "No se pudo eliminar la especialidad.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/60 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="specialities-title"
    >
      <div className="w-full max-w-2xl rounded-xl bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="specialities-title" className="text-lg font-bold text-slate-900">
              Especialidades
            </h2>
            <p className="text-sm text-slate-600">
              Cada supervisor y mantenedor ve las órdenes de su especialidad.
            </p>
          </div>
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>
            Cerrar
          </button>
        </div>

        <ul className="mt-4 divide-y divide-slate-200 rounded-lg border border-slate-200">
          {specialities.map((speciality) => {
            const count = users.filter((u) => Number(u.speciality) === speciality.id).length;
            return (
              <li key={speciality.id} className="px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900">{speciality.name}</span>
                    <span className="block text-slate-600">
                      {speciality.code ? `Código ${speciality.code}` : "Sin código: no recibe órdenes"} ·{" "}
                      {count === 1 ? "1 persona" : `${count} personas`}
                    </span>
                  </div>
                  {speciality.builtIn ? (
                    <span className="text-slate-600">De fábrica</span>
                  ) : (
                    <div className="flex gap-2">
                      <button type="button" className={buttonClass} disabled={busy} onClick={() => open(speciality)}>
                        Editar
                      </button>
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busy || count > 0}
                        title={count > 0 ? "Cambia primero la especialidad de esas personas" : undefined}
                        onClick={() => {
                          open(null);
                          setDeletingId(speciality.id);
                        }}
                      >
                        Eliminar
                      </button>
                    </div>
                  )}
                </div>
                {deletingId === speciality.id && (
                  <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                    <span className="text-slate-800">¿Eliminar {speciality.name}?</span>
                    <button type="button" className={buttonClass} disabled={busy} onClick={() => setDeletingId(null)}>
                      No
                    </button>
                    <button
                      type="button"
                      className="h-9 cursor-pointer rounded-md bg-rose-700 px-3 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                      disabled={busy}
                      onClick={() => handleDelete(speciality)}
                    >
                      Sí, eliminar
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
            {notice}
          </p>
        )}

        <div className="mt-4">
          {!available ? (
            <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              El servidor todavía no puede guardar especialidades propias. Falta aplicar la
              actualización de base de datos incluida en la carpeta supabase/migraciones.
            </p>
          ) : editing ? (
            <SpecialityForm
              key={editing.id ?? "new"}
              speciality={editing === "new" ? undefined : editing}
              onCancel={() => open(null)}
              onSaved={({ speciality, movedOrders }) => {
                open(null);
                setNotice(
                  `Especialidad "${speciality.name}" guardada.` +
                    (movedOrders ? ` Órdenes ya cargadas que ahora le corresponden: ${movedOrders}.` : ""),
                );
              }}
            />
          ) : (
            <button type="button" className={primaryButtonClass} onClick={() => open("new")}>
              Agregar especialidad
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
