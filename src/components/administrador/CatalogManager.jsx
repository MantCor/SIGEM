/**
 * Ventana para mantener una lista propia (roles o especialidades). Muestra la
 * lista o el formulario, nunca los dos a la vez.
 */
import { useEffect, useRef, useState } from "react";
import Modal, { ModalError, ModalFooter } from "@/components/Modal";

export default function CatalogManager({
  title,
  description,
  items, // { id, name, detail, count, builtIn }
  labels, // { add, create, edit, inUse, unavailable }
  available,
  onDelete,
  onClose,
  renderForm, // ({ item, onBusy, onSaved(mensaje), onCancel })
}) {
  const [editing, setEditing] = useState(null); // null | "new" | id
  const [deletingId, setDeletingId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const addButton = useRef(null);
  const wasEditing = useRef(false);

  const item = items.find((other) => other.id === editing);

  // Al volver a la lista, el foco no se pierde.
  useEffect(() => {
    if (wasEditing.current && !editing) addButton.current?.focus();
    wasEditing.current = Boolean(editing);
  }, [editing]);

  const open = (value) => {
    setEditing(value);
    setDeletingId(null);
    setError("");
    setNotice("");
  };

  const remove = async (target) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onDelete(target.id);
      setNotice(`«${target.name}» se eliminó.`);
    } catch (err) {
      setError(err?.message || "No se pudo eliminar.");
    } finally {
      setDeletingId(null);
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <Modal
        title={editing === "new" ? labels.create : labels.edit}
        busy={busy}
        onClose={onClose}
      >
        {editing === "new" || item ? (
          renderForm({
            item,
            onBusy: setBusy,
            onCancel: () => open(null),
            onSaved: (message) => {
              open(null);
              setNotice(message);
            },
          })
        ) : (
          <>
            <ModalError>Ya no existe: otra persona lo eliminó.</ModalError>
            <ModalFooter>
              <button type="button" className="btn" onClick={() => open(null)}>
                Volver
              </button>
            </ModalFooter>
          </>
        )}
      </Modal>
    );
  }

  return (
    <Modal title={title} description={description} busy={busy} onClose={onClose}>
      {available ? null : (
        <p role="alert" className="rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
          {labels.unavailable}
        </p>
      )}
      <ModalError>{error}</ModalError>
      {notice ? (
        <p role="status" className="rounded-lg bg-ok-soft p-3 text-sm text-ok-ink">
          {notice}
        </p>
      ) : null}
      <ul className="divide-y divide-line rounded-lg border border-line">
        {items.map((entry) => (
          <li key={entry.id} className="px-3 py-2.5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1 basis-48">
                <p className="font-semibold break-words">{entry.name}</p>
                <p className="text-ink-2">
                  {entry.detail} {entry.count === 1 ? "1 persona" : `${entry.count} personas`}
                </p>
              </div>
              {entry.builtIn ? (
                <span className="tag bg-hover text-ink-2">Fijo</span>
              ) : (
                <div className="flex gap-1">
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Editar ${entry.name}`}
                    disabled={busy || !available}
                    onClick={() => open(entry.id)}
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost text-bad-ink"
                    aria-label={`Eliminar ${entry.name}`}
                    disabled={busy || !available}
                    onClick={() => {
                      open(null);
                      setDeletingId(entry.id);
                    }}
                  >
                    Eliminar
                  </button>
                </div>
              )}
            </div>
            {deletingId === entry.id ? (
              <div className="mt-2 flex flex-wrap items-center justify-end gap-2 rounded-lg bg-sunken p-2">
                <p className="min-w-0 flex-1 basis-48">
                  {entry.count ? labels.inUse(entry.count) : `¿Eliminar «${entry.name}»?`}
                </p>
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setDeletingId(null)}>
                  {entry.count ? "Entendido" : "No"}
                </button>
                {entry.count ? null : (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    disabled={busy}
                    onClick={() => remove(entry)}
                  >
                    {busy ? "Eliminando…" : "Sí, eliminar"}
                  </button>
                )}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <ModalFooter>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Cerrar
        </button>
        <button
          ref={addButton}
          type="button"
          className="btn btn-primary"
          onClick={() => open("new")}
          disabled={busy || !available}
        >
          {labels.add}
        </button>
      </ModalFooter>
    </Modal>
  );
}
