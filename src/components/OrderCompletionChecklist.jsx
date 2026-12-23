import { useCallback, useEffect, useMemo, useState } from "react";
import Modal, { ModalError, ModalFooter } from "@/components/Modal";
import { useAuth } from "@/Context/AuthContext";
import { getOrderUnidad } from "@/utils/orderFilters";
import { formatChileDate, formatChileISODate } from "@/utils/timezone";
import { CHECKLIST_ITEMS } from "@/utils/checklistItems";


const buildInitialChecklist = ({
  order,
  task,
  taskIndex,
  user,
  initialData,
  isDaily = false,
}) => {
  const baseMeta = {
    tipo: isDaily || !order ? "DIARIO" : "ORDEN",
    order_id: order?.code ?? null,
    task_id:
      task?.Codigo ??
      task?.code ??
      task?.task_id ??
      (typeof taskIndex === "number" ? taskIndex + 1 : null),
    task_index: typeof taskIndex === "number" ? taskIndex : null,
    detalle_mant:
      task?.Descripcion ??
      order?.info?.Descripcion ??
      order?.info?.detalle_mant ??
      (isDaily || !order ? "Checklist de Mantención y Seguridad" : ""),
    mantenedor_code: user?.code ?? "",
    mantenedor_name: user?.name ?? "",
    fecha: formatChileISODate(),
  };

  const baseAnswers = CHECKLIST_ITEMS.map(({ item }) => ({
    item,
    si: false,
    no: false,
    na: false,
    obs: "",
  }));

  const baseSupervisor = {
    nombre: user?.role === "supervisor" ? user.name : null,
    fecha: user?.role === "supervisor" ? formatChileISODate() : null,
    firma: user?.role === "supervisor" ? String(user.code) : null,
  };

  const baseAdmin = {
    nombre: user?.role === "admin" ? user.name : null,
    fecha: user?.role === "admin" ? formatChileISODate() : null,
    firma: user?.role === "admin" ? String(user.code) : null,
    observaciones: "",
  };

  if (!initialData) {
    return {
      meta: baseMeta,
      answers: baseAnswers,
      otrasObservaciones: "",
      supervisor: baseSupervisor,
      admin: user?.role === "admin" ? baseAdmin : null,
    };
  }

  const hydrateAnswer = (item) => {
    const existing = initialData?.answers?.find(
      (answer) => answer.item === item,
    );
    if (!existing) return baseAnswers.find((answer) => answer.item === item);
    const estado = String(existing.estado || "").toUpperCase();
    return {
      item,
      si: estado === "SI",
      no: estado === "NO",
      na: estado === "NA" || estado === "N/A",
      obs: existing.obs ?? "",
    };
  };

  return {
    meta: {
      ...baseMeta,
      ...(initialData.meta || {}),
      fecha: initialData?.meta?.fecha || baseMeta.fecha,
    },
    answers: baseAnswers.map(({ item }) => hydrateAnswer(item)),
    otrasObservaciones: initialData?.otrasObservaciones || "",
    supervisor: {
      nombre: initialData?.supervisor?.nombre || baseSupervisor.nombre,
      fecha: initialData?.supervisor?.fecha || baseSupervisor.fecha,
      firma: initialData?.supervisor?.firma || baseSupervisor.firma,
    },
    admin: initialData?.admin
      ? {
          nombre: initialData.admin.nombre || (user?.role === "admin" ? user.name : null),
          fecha: initialData.admin.fecha || (user?.role === "admin" ? formatChileISODate() : null),
          firma: initialData.admin.firma || (user?.role === "admin" ? String(user.code) : null),
          observaciones: initialData.admin.observaciones || "",
        }
      : (user?.role === "admin" ? baseAdmin : null),
  };
};

const serializeChecklist = (checklist) => {
  const payload = {
    meta: {
      ...checklist.meta,
      fecha: checklist.meta?.fecha || formatChileISODate(),
    },
    answers: checklist.answers.map((answer) => ({
      item: answer.item,
      estado: answer.si ? "SI" : answer.no ? "NO" : answer.na ? "NA" : "",
      obs: (answer.obs || "").trim(),
    })),
    otrasObservaciones: (checklist.otrasObservaciones || "").trim(),
    supervisor: {
      nombre: (checklist.supervisor?.nombre || "").trim() || null,
      fecha: checklist.supervisor?.fecha || null,
      firma: (checklist.supervisor?.firma || "").trim() || null,
    },
  };

  if (checklist.admin && (checklist.admin.nombre || checklist.admin.firma)) {
    payload.admin = {
      nombre: (checklist.admin?.nombre || "").trim() || null,
      fecha: checklist.admin?.fecha || formatChileISODate(),
      firma: (checklist.admin?.firma || "").trim() || null,
      observaciones: (checklist.admin?.observaciones || "").trim() || null,
    };
  }

  return payload;
};

export default function OrderCompletionChecklist({
  isOpen,
  order,
  task,
  taskIndex,
  user: propUser,
  initialData,
  onCancel,
  onSubmit,
  saving = false,
  submitError = null,
  isDaily = false,
  orders,
  openCount = 0,
}) {
  const { user: currentUser } = useAuth();
  const user = propUser || currentUser;
  const isDailyMode = Boolean(isDaily || !order);

  const createInitialState = useCallback(
    () =>
      buildInitialChecklist({
        order,
        task,
        taskIndex,
        user,
        initialData,
        isDaily: isDailyMode,
      }),
    [order, task, taskIndex, user, initialData, isDailyMode],
  );

  const [checklist, setChecklist] = useState(createInitialState);

  useEffect(() => {
    setChecklist(createInitialState());
  }, [createInitialState]);

  useEffect(() => {
    if (user?.role === "supervisor" && checklist.supervisor) {
      const needsAutoFill =
        !checklist.supervisor.nombre ||
        !checklist.supervisor.fecha ||
        !checklist.supervisor.firma;
      if (needsAutoFill) {
        setChecklist((prev) => ({
          ...prev,
          supervisor: {
            nombre: user.name,
            fecha: formatChileISODate(),
            firma: String(user.code),
          },
        }));
      }
    } else if (user?.role === "admin") {
      const needsAutoFill =
        !checklist.admin?.nombre ||
        !checklist.admin?.fecha ||
        !checklist.admin?.firma;
      if (needsAutoFill) {
        setChecklist((prev) => ({
          ...prev,
          admin: {
            nombre: prev.admin?.nombre || user.name,
            fecha: prev.admin?.fecha || formatChileISODate(),
            firma: prev.admin?.firma || String(user.code),
            observaciones: prev.admin?.observaciones || "",
          },
        }));
      }
    }
  }, [user, checklist.supervisor, checklist.admin]);

  const answeredCount = useMemo(
    () => checklist.answers.filter((a) => a.si || a.no || a.na).length,
    [checklist.answers]
  );

  // Un "No" necesita su motivo. Los que ya venían guardados sin motivo no bloquean.
  const missingNotes = useMemo(() => {
    const saved = createInitialState().answers;
    return checklist.answers.filter(
      (answer, index) => answer.no && !answer.obs.trim() && !saved[index]?.no,
    ).length;
  }, [checklist.answers, createInitialState]);

  const canFinalize = useMemo(() => {
    if (answeredCount !== checklist.answers.length || missingNotes) return false;
    if (user?.role === "admin") {
      const firma = checklist.admin?.firma;
      return typeof firma === "string" && firma.trim().length > 0;
    }
    if (user?.role === "supervisor") {
      const firma = checklist.supervisor?.firma;
      return typeof firma === "string" && firma.trim().length > 0;
    }
    return true;
  }, [answeredCount, missingNotes, checklist.answers.length, checklist.admin, checklist.supervisor, user]);

  const toggleAnswer = useCallback((index, field) => {
    setChecklist((prev) => {
      const answers = prev.answers.map((answer, idx) => {
        if (idx !== index) return answer;
        return {
          ...answer,
          si: field === "si" ? !answer.si : false,
          no: field === "no" ? !answer.no : false,
          na: field === "na" ? !answer.na : false,
        };
      });
      return { ...prev, answers };
    });
  }, []);

  const updateAnswerObs = useCallback((index, value) => {
    setChecklist((prev) => {
      const answers = prev.answers.map((answer, idx) =>
        idx === index ? { ...answer, obs: value } : answer,
      );
      return { ...prev, answers };
    });
  }, []);

  const updateSupervisor = useCallback((field, value) => {
    setChecklist((prev) => ({
      ...prev,
      supervisor: { ...prev.supervisor, [field]: value },
    }));
  }, []);

  const updateAdmin = useCallback((field, value) => {
    setChecklist((prev) => ({
      ...prev,
      admin: { ...(prev.admin || {}), [field]: value },
    }));
  }, []);

  const updateObservaciones = useCallback((value) => {
    setChecklist((prev) => ({ ...prev, otrasObservaciones: value }));
  }, []);

  const handleSubmit = async () => {
    if (!canFinalize || saving) return;
    const payload = serializeChecklist(checklist);
    try {
      await onSubmit?.(payload);
    } catch { }
  };

  if (!isOpen) return null;

  const pending = CHECKLIST_ITEMS.length - answeredCount;
  const problem = pending
    ? `${pending === 1 ? "Falta 1 respuesta" : `Faltan ${pending} respuestas`}.`
    : missingNotes
      ? 'Escribe el motivo de cada "No".'
      : canFinalize
        ? ""
        : "Falta tu código en la firma.";
  const pautas = orders ?? (Array.isArray(checklist.meta.pautas) ? checklist.meta.pautas : []);
  const facts = [
    checklist.meta.mantenedor_name || (isDailyMode ? user?.name : null),
    checklist.meta.mantenedor_code || (isDailyMode ? user?.code : null),
    formatChileDate(checklist.meta.fecha || Date.now()),
  ].filter(Boolean);

  return (
    <Modal
      title={isDailyMode ? "Checklist de mis pautas" : `Checklist de la orden ${order?.code ?? ""}`}
      description={
        isDailyMode
          ? facts.join(" · ")
          : [checklist.meta.detalle_mant, ...facts].filter(Boolean).join(" · ")
      }
      busy={saving}
      onClose={onCancel}
      onSubmit={handleSubmit}
    >
      <ol className="divide-y divide-line">
        {CHECKLIST_ITEMS.map(({ item, text }) => {
          const index = item - 1;
          const answer = checklist.answers[index];
          return (
            <li key={item} className="space-y-2 py-3 first:pt-0">
              <p id={`checklist-${item}`} className="flex gap-2 text-sm font-medium">
                <span className="text-ink-2 tabular-nums">{item}.</span>
                <span className="min-w-0">{text}</span>
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1.5" role="group" aria-labelledby={`checklist-${item}`}>
                  {ANSWERS.map(({ field, label, active }) => (
                    <button
                      key={field}
                      type="button"
                      aria-pressed={answer[field]}
                      className={`btn min-w-16 ${answer[field] ? active : ""}`}
                      onClick={() => toggleAnswer(index, field)}
                      disabled={saving}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {!answer.no && !answer.obs && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => updateAnswerObs(index, " ")}
                    disabled={saving}
                  >
                    Agregar observación
                  </button>
                )}
              </div>
              {(answer.no || answer.obs.length > 0) && (
                <textarea
                  rows={2}
                  className="input w-full text-sm"
                  aria-label={`Observación de la pregunta ${item}`}
                  placeholder={answer.no ? "Por qué no (obligatorio)" : "Observación"}
                  value={answer.obs}
                  onChange={(e) => updateAnswerObs(index, e.target.value)}
                  disabled={saving}
                />
              )}
            </li>
          );
        })}
      </ol>

      <label className="block text-sm">
        <span className="mb-1 block font-medium">Otras observaciones (opcional)</span>
        <textarea
          rows={2}
          className="input w-full"
          value={checklist.otrasObservaciones}
          onChange={(e) => updateObservaciones(e.target.value)}
          disabled={saving}
        />
      </label>

      <Signature
        title="Firma del supervisor"
        value={checklist.supervisor}
        editable={user?.role === "supervisor"}
        disabled={saving}
        onChange={updateSupervisor}
      />
      {(user?.role === "admin" || checklist.admin?.firma) && (
        <Signature
          title="Firma de administración"
          value={checklist.admin}
          editable={user?.role === "admin"}
          disabled={saving}
          onChange={updateAdmin}
          withNote
        />
      )}

      {pautas.length ? (
        <PautaList title={`Pautas asociadas a esta checklist (${pautas.length})`} orders={pautas}>
          {openCount ? (
            <p className="muted mt-2">
              {openCount === 1
                ? "Te queda 1 pauta por hacer: irá en la próxima checklist."
                : `Te quedan ${openCount} pautas por hacer: irán en la próxima checklist.`}
            </p>
          ) : null}
        </PautaList>
      ) : null}

      <ModalError>{submitError}</ModalError>
      <ModalFooter>
        <p className="mr-auto self-center text-sm text-ink-2" role="status">
          {problem}
        </p>
        <button type="button" className="btn" onClick={onCancel} disabled={saving}>
          Cancelar
        </button>
        <button type="submit" className="btn btn-primary" disabled={!canFinalize || saving}>
          {saving ? "Guardando…" : "Guardar checklist"}
        </button>
      </ModalFooter>
    </Modal>
  );
}

/** Pautas que cubre una checklist. Acepta órdenes o el resumen guardado en ella. */
export function PautaList({ title, orders, children }) {
  return (
    <section>
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
        {orders.map((item) => {
          const end = item.fecha_fin ?? item.info?.fecha_fin;
          return (
            <li key={item.code} className="px-3 py-2.5 text-sm">
              <p className="break-words">
                <span className="font-semibold tabular-nums">{item.code}</span>{" "}
                {item.descripcion ?? item.info?.Descripcion ?? "Sin descripción"}
              </p>
              <p className="text-xs text-ink-2">
                {[item.unidad ?? getOrderUnidad(item), end && `completada el ${formatChileDate(new Date(end))}`]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </li>
          );
        })}
      </ul>
      {children}
    </section>
  );
}

const ANSWERS = [
  { field: "si", label: "Sí", active: "border-ok-ink bg-ok-soft font-semibold text-ok-ink" },
  { field: "no", label: "No", active: "border-bad-ink bg-bad-soft font-semibold text-bad-ink" },
  { field: "na", label: "N/A", active: "border-ink bg-hover font-semibold text-ink" },
];

/** Datos de quien firma. Solo los cambia la persona a la que le toca. */
function Signature({ title, value, editable, disabled, onChange, withNote }) {
  if (!editable) {
    return (
      <div className="rounded-lg bg-sunken p-3 text-sm">
        <p className="font-medium">{title}</p>
        <p className="text-ink-2">
          {value?.firma
            ? [value.nombre, `código ${value.firma}`, value.fecha && formatChileDate(value.fecha)].filter(Boolean).join(" · ")
            : "Todavía no firma."}
        </p>
        {value?.observaciones ? <p className="mt-1 break-words">{value.observaciones}</p> : null}
      </div>
    );
  }
  const field = (key, label, type = "text") => (
    <label className="block min-w-0 text-sm">
      <span className="mb-1 block">{label}</span>
      <input
        type={type}
        className="input min-h-10 w-full"
        value={value?.[key] || ""}
        onChange={(e) => onChange(key, e.target.value)}
        disabled={disabled}
      />
    </label>
  );
  return (
    <fieldset className="grid min-w-0 gap-3 rounded-lg bg-sunken p-3 sm:grid-cols-3">
      <legend className="sr-only">{title}</legend>
      <p className="text-sm font-medium sm:col-span-3" aria-hidden="true">
        {title}
      </p>
      {field("nombre", "Nombre")}
      {field("firma", "Código")}
      {field("fecha", "Fecha", "date")}
      {withNote ? (
        <label className="block text-sm sm:col-span-3">
          <span className="mb-1 block">Observación (opcional)</span>
          <textarea
            rows={2}
            className="input w-full"
            value={value?.observaciones || ""}
            onChange={(e) => onChange("observaciones", e.target.value)}
            disabled={disabled}
          />
        </label>
      ) : null}
    </fieldset>
  );
}
