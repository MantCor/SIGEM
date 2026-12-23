/**
 * Pregunta antes de una acción que cambia muchos datos o no se puede deshacer.
 *
 * Con `word`, además hay que escribir esa palabra para que se active el botón.
 * Si la acción falla, el error se ve en la misma ventana y se puede reintentar.
 */
import { useState } from "react";
import Modal, { ModalError, ModalFooter } from "@/components/Modal";

export default function ConfirmDialog({
  title,
  description,
  word,
  confirmLabel,
  busyLabel = "Guardando…",
  danger = false,
  disabled = false,
  onConfirm,
  onClose,
  children,
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready = !disabled && (!word || typed.trim().toUpperCase() === word);

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      await onConfirm();
    } catch (err) {
      setError(err?.message || "No se pudo completar. Intenta otra vez.");
      setBusy(false);
    }
  };

  return (
    <Modal title={title} description={description} size="md" busy={busy} onClose={onClose} onSubmit={submit}>
      <div className="space-y-3 text-sm">{children}</div>
      {word ? (
        <label className="block text-sm">
          <span className="mb-1 block font-medium">
            Escribe <strong>{word}</strong> para confirmar
          </span>
          <input
            data-autofocus
            className="input min-h-10 w-full"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
      ) : null}
      <ModalError>{error}</ModalError>
      <ModalFooter>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Volver
        </button>
        <button
          type="submit"
          className={`btn ${danger ? "btn-danger" : "btn-primary"}`}
          disabled={busy || !ready}
        >
          {busy ? busyLabel : confirmLabel}
        </button>
      </ModalFooter>
    </Modal>
  );
}
