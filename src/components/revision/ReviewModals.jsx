/** Ventanas para firmar la revisión de una o varias órdenes. */
import { useState } from "react";
import Modal, { ModalError, ModalFooter } from "@/components/Modal";
import { formatChileDate } from "@/utils/timezone";

function Signature({ user }) {
  return (
    <p className="muted">
      Firma {user?.nombre || user?.name || "Sin nombre"} (código {user?.code ?? user?.codigo ?? "sin código"}),{" "}
      {formatChileDate(new Date())}.
    </p>
  );
}

function Note({ value, onChange, disabled, placeholder }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">Observación (opcional)</span>
      <textarea
        className="input w-full"
        rows={2}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

/**
 * Firma varias órdenes a la vez.
 * `rows`: { code, detail, notes } con la cantidad de comentarios de cada una.
 * Con `loading` todavía se están trayendo.
 */
export function BatchReviewModal({ title, meaning, rows, loading = false, user, busy, progress, confirmLabel, placeholder, onConfirm, onClose }) {
  const [note, setNote] = useState("");
  const withNotes = rows.filter((row) => row.notes > 0).length;
  return (
    <Modal title={title} description={meaning} busy={busy} onClose={onClose} onSubmit={() => onConfirm(note)}>
      {withNotes ? (
        <p className="rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
          {withNotes === 1 ? "1 orden tiene comentarios" : `${withNotes} órdenes tienen comentarios`}. Léelos antes de
          firmar.
        </p>
      ) : null}
      {rows.length ? null : (
        <p role="status" className="text-sm text-ink-2">
          {loading ? "Cargando las órdenes…" : "Ninguna de las marcadas sigue por revisar."}
        </p>
      )}
      <ul className="max-h-56 divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm empty:hidden" tabIndex={0} aria-label="Órdenes marcadas">
        {rows.map((row) => (
          <li key={row.code} className="flex items-start justify-between gap-3 px-3 py-2">
            <span className="min-w-0 break-words">
              <span className="font-medium tabular-nums">{row.code}</span>
              <span className="text-ink-2"> · {row.detail}</span>
            </span>
            {row.notes ? (
              <span className="tag shrink-0 bg-warn-soft text-warn-ink">
                {row.notes} {row.notes === 1 ? "comentario" : "comentarios"}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <Note value={note} onChange={setNote} disabled={busy} placeholder={placeholder} />
      <Signature user={user} />
      {busy ? (
        <div className="space-y-1 text-sm" role="status">
          <p>
            Guardando {progress.current} de {progress.total}…
          </p>
          <progress
            className="h-2 w-full accent-accent-ink"
            value={progress.current}
            max={progress.total || 1}
            aria-label="Avance"
          />
        </div>
      ) : null}
      <ModalFooter>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Cancelar
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || !rows.length}>
          {busy ? "Guardando…" : confirmLabel}
        </button>
      </ModalFooter>
    </Modal>
  );
}

const KINDS = {
  2: { label: "completada sin checklist", reason: "Se completó, pero nadie respondió su checklist." },
  3: { label: "anulada", reason: "" },
  4: { label: "vencida", reason: "Superó su plazo sin que se completara." },
};

/** Revisión de administración para una orden que no tiene checklist que firmar. */
export function OrderReviewModal({ order, facts, reviewed, note: savedNote, user, busy, error, onConfirm, onClose }) {
  const [note, setNote] = useState(savedNote || "");
  const info = order.info ?? {};
  const kind = KINDS[Number(info.status)] ?? KINDS[2];
  const cancelled = Number(info.status) === 3;
  const reason = cancelled
    ? [info.obs_anulada, info.motivo_anulacion].flat().filter(Boolean).join(": ") || "No se escribió un motivo."
    : kind.reason;
  const tasks = Array.isArray(order.tasks?.data) ? order.tasks.data : [];
  return (
    <Modal
      title={`Revisar la orden ${order.code}`}
      description={`Orden ${kind.label}. Tu firma deja constancia de que administración la vio.`}
      busy={busy}
      onClose={onClose}
      onSubmit={() => onConfirm(note)}
    >
      <div className="text-sm">
        <p className="font-semibold break-words">{info.Descripcion || "Sin descripción"}</p>
        <p className="mt-0.5 text-ink-2">{facts.filter(Boolean).join(" · ")}</p>
      </div>
      <div className={`rounded-lg p-3 text-sm ${cancelled ? "bg-bad-soft text-bad-ink" : "bg-warn-soft text-warn-ink"}`}>
        <p className="font-medium">{cancelled ? "Motivo de la anulación" : "Por qué está aquí"}</p>
        <p className="break-words">{reason}</p>
      </div>
      {tasks.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer py-1 font-medium">Tareas ({tasks.length})</summary>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-ink-2">
            {tasks.map((task, index) => (
              <li key={index}>{task.Descripcion || "Sin descripción"}</li>
            ))}
          </ol>
        </details>
      ) : null}
      <Note
        value={note}
        onChange={setNote}
        disabled={busy}
        placeholder="Por ejemplo: reprogramar para la próxima semana"
      />
      <Signature user={user} />
      <ModalError>{error}</ModalError>
      <ModalFooter>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Cancelar
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Guardando…" : reviewed ? "Actualizar revisión" : "Firmar revisión"}
        </button>
      </ModalFooter>
    </Modal>
  );
}
