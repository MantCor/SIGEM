import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/Context/AuthContext";
import { formatChileDate, formatChileISODate } from "@/utils/timezone";

const CHECKLIST_ITEMS = [
  {
    item: 1,
    text: "¿Verificó que retiró todas las herramientas utilizadas en la mantención y limpió antes de guardar?",
  },
  {
    item: 2,
    text: "¿Verificó que retiró todos los insumos utilizados en la máquina? (Ej: grasas, trapos, envases, cartón, etc.)",
  },
  {
    item: 3,
    text: "¿Verificó que retiró todos los repuestos de la máquina y los dejó en el lugar correcto?",
  },
  {
    item: 4,
    text: "¿Verificó que se encuentran puestas todas las tapas y protecciones?",
  },
  {
    item: 5,
    text: "¿Dejó limpios y ordenados los sectores donde trabajó?",
  },
  {
    item: 6,
    text: "¿Retiró todos los dispositivos de bloqueo y/o lockout?",
  },
  {
    item: 7,
    text: "¿Probó el equipo antes de la puesta en marcha?",
  },
];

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
      (isDaily || !order ? "Checklist Diario de Mantención y Seguridad" : ""),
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

  const canFinalize = useMemo(() => {
    if (answeredCount !== checklist.answers.length) return false;
    if (user?.role === "admin") {
      const firma = checklist.admin?.firma;
      return typeof firma === "string" && firma.trim().length > 0;
    }
    if (user?.role === "supervisor") {
      const firma = checklist.supervisor?.firma;
      return typeof firma === "string" && firma.trim().length > 0;
    }
    return true;
  }, [answeredCount, checklist.answers.length, checklist.admin, checklist.supervisor, user]);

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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 p-2 sm:p-4 backdrop-blur-xs">
      <div className="flex w-full max-w-2xl max-h-[96vh] flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        {/* Encabezado compacto */}
        <header className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div>
            <div className="flex items-center gap-2">
              {isDailyMode ? (
                <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                  Checklist Diario
                </span>
              ) : (
                <span className="rounded bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-800">
                  Orden #{order?.code ?? "-"}
                </span>
              )}
              <span className="text-xs font-semibold text-slate-500">
                Progreso: {answeredCount}/{CHECKLIST_ITEMS.length}
              </span>
            </div>
            <h2 className="text-base font-bold text-slate-900 mt-0.5">
              {isDailyMode
                ? "Checklist Diario del Mantenedor"
                : "Checklist de Término"}
            </h2>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-xs px-2.5 py-1 text-xs"
            onClick={onCancel}
            disabled={saving}
          >
            Cerrar
          </button>
        </header>

        {/* Cuerpo con scroll optimizado */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
          {submitError && (
            <div className="rounded-md border border-red-200 bg-red-50 p-2.5 text-xs font-medium text-red-700">
              {submitError}
            </div>
          )}

          {/* Metadata en 2 columnas muy compacta */}
          <section className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg border border-slate-200 bg-slate-50/70 p-2 text-xs">
            {isDailyMode ? (
              <>
                <div className="overflow-hidden">
                  <span className="text-[11px] font-medium text-slate-500 block truncate">
                    Mantenedor:
                  </span>
                  <span className="font-semibold text-slate-900 truncate block">
                    {checklist.meta.mantenedor_name || user?.name || "-"}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-medium text-slate-500 block">
                    Código:
                  </span>
                  <span className="font-semibold text-slate-900 block">
                    {checklist.meta.mantenedor_code || user?.code || "-"}
                  </span>
                </div>
                <div className="pt-1 border-t border-slate-200/60">
                  <span className="text-[11px] font-medium text-slate-500 block">
                    Fecha:
                  </span>
                  <span className="font-semibold text-slate-900 block">
                    {formatChileDate(checklist.meta.fecha || Date.now())}
                  </span>
                </div>
                <div className="pt-1 border-t border-slate-200/60">
                  <span className="text-[11px] font-medium text-slate-500 block truncate">
                    Aplicación:
                  </span>
                  <span className="font-semibold text-emerald-700 truncate block">
                    Se adjuntará a tus órdenes
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="overflow-hidden">
                  <span className="text-[11px] font-medium text-slate-500 block truncate">
                    Máquina / Descripción:
                  </span>
                  <span className="font-semibold text-slate-900 truncate block">
                    {checklist.meta.detalle_mant || "-"}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-medium text-slate-500 block">
                    Fecha:
                  </span>
                  <span className="font-semibold text-slate-900 block">
                    {formatChileDate(checklist.meta.fecha || Date.now())}
                  </span>
                </div>
                <div className="pt-1 border-t border-slate-200/60">
                  <span className="text-[11px] font-medium text-slate-500 block truncate">
                    Mantenedor:
                  </span>
                  <span className="font-semibold text-slate-900 truncate block">
                    {checklist.meta.mantenedor_name || "-"}
                  </span>
                </div>
                <div className="pt-1 border-t border-slate-200/60">
                  <span className="text-[11px] font-medium text-slate-500 block">
                    Código:
                  </span>
                  <span className="font-semibold text-slate-900 block">
                    {checklist.meta.mantenedor_code || "-"}
                  </span>
                </div>
              </>
            )}
          </section>

          {/* Lista de preguntas táctiles tipo tarjeta */}
          <section className="space-y-2">
            <div className="rounded-md bg-blue-50/80 border border-blue-100 px-2.5 py-1.5 text-[11px] text-blue-900 font-medium leading-tight">
              Seleccione Sí, No o N/A para cada ítem. Si marca <strong>No</strong>, es obligatorio registrar la observación correspondiente.
            </div>

            <div className="space-y-2">
              {CHECKLIST_ITEMS.map(({ item, text }) => {
                const index = item - 1;
                const answer = checklist.answers[index];
                const isSelected = answer.si || answer.no || answer.na;

                return (
                  <div
                    key={item}
                    className={`rounded-lg border p-2.5 transition-colors ${isSelected
                      ? "border-slate-200 bg-white"
                      : "border-amber-200 bg-amber-50/30"
                      }`}
                  >
                    <div className="flex items-start gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-700">
                        {item}
                      </span>
                      <p className="flex-1 text-xs font-semibold leading-snug text-slate-800">
                        {text}
                      </p>
                    </div>

                    {/* Botonera segmentada táctil Sí / No / N/A */}
                    <div className="mt-2 flex items-center gap-2">
                      <div className="grid grid-cols-3 gap-1.5 w-full max-w-xs">
                        <button
                          type="button"
                          className={`min-h-[36px] rounded-md text-xs font-bold transition-all ${answer.si
                            ? "bg-emerald-600 text-white shadow-2xs"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                            }`}
                          onClick={() => toggleAnswer(index, "si")}
                          disabled={saving}
                        >
                          Sí
                        </button>
                        <button
                          type="button"
                          className={`min-h-[36px] rounded-md text-xs font-bold transition-all ${answer.no
                            ? "bg-rose-600 text-white shadow-2xs"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                            }`}
                          onClick={() => toggleAnswer(index, "no")}
                          disabled={saving}
                        >
                          No
                        </button>
                        <button
                          type="button"
                          className={`min-h-[36px] rounded-md text-xs font-bold transition-all ${answer.na
                            ? "bg-slate-700 text-white shadow-2xs"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                            }`}
                          onClick={() => toggleAnswer(index, "na")}
                          disabled={saving}
                        >
                          N/A
                        </button>
                      </div>

                      {/* Botón rápido para abrir observación si responde Sí o N/A */}
                      {!answer.no && !answer.obs && (
                        <button
                          type="button"
                          className="text-[11px] text-slate-500 underline ml-auto"
                          onClick={() => updateAnswerObs(index, " ")}
                        >
                          + Observación
                        </button>
                      )}
                    </div>

                    {/* Campo de observación (obligatorio/visible cuando es No o ya tiene texto) */}
                    {(answer.no || answer.obs.length > 0) && (
                      <div className="mt-2 pt-1 border-t border-slate-100">
                        <textarea
                          rows={2}
                          className={`w-full rounded-md border p-2 text-xs focus:outline-none focus:ring-1 ${answer.no && !answer.obs.trim()
                            ? "border-rose-300 bg-rose-50/40 focus:ring-rose-500"
                            : "border-slate-300 bg-white focus:ring-blue-500"
                            }`}
                          placeholder={
                            answer.no
                              ? "Describa el motivo del 'No' (Obligatorio)..."
                              : "Observación opcional..."
                          }
                          value={answer.obs}
                          onChange={(e) => updateAnswerObs(index, e.target.value)}
                          disabled={saving}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Otras observaciones */}
          <section className="rounded-lg border border-slate-200 bg-white p-2.5">
            <label
              htmlFor="otras-observaciones"
              className="text-xs font-bold uppercase tracking-wider text-slate-600 block mb-1"
            >
              Otras observaciones generales
            </label>
            <textarea
              id="otras-observaciones"
              rows={2}
              className="w-full rounded-md border border-slate-300 p-2 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
              placeholder="Detalles adicionales sobre la mantención..."
              value={checklist.otrasObservaciones}
              onChange={(e) => updateObservaciones(e.target.value)}
              disabled={saving}
            />
          </section>

          {/* Sección 1ra Validación Supervisor */}
          <section className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold uppercase tracking-wider text-slate-700">
                1ra Validación - Supervisor
              </span>
              {checklist.supervisor?.firma ? (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                  ✓ Validado por Supervisor
                </span>
              ) : (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                  Pendiente de Supervisor
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-slate-600">Nombre</span>
                <input
                  type="text"
                  className="rounded border border-slate-300 bg-white p-1.5 text-xs disabled:bg-slate-100 disabled:text-slate-600"
                  value={checklist.supervisor?.nombre || ""}
                  onChange={(e) => updateSupervisor("nombre", e.target.value)}
                  disabled={saving || user?.role !== "supervisor"}
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-slate-600">Fecha</span>
                <input
                  type="date"
                  className="rounded border border-slate-300 bg-white p-1.5 text-xs disabled:bg-slate-100 disabled:text-slate-600"
                  value={checklist.supervisor?.fecha || ""}
                  onChange={(e) => updateSupervisor("fecha", e.target.value)}
                  disabled={saving || user?.role !== "supervisor"}
                />
              </label>
              <label className="col-span-2 flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-slate-600">Firma / Código</span>
                <input
                  type="text"
                  className="rounded border border-slate-300 bg-white p-1.5 text-xs disabled:bg-slate-100 disabled:text-slate-600"
                  value={checklist.supervisor?.firma || ""}
                  onChange={(e) => updateSupervisor("firma", e.target.value)}
                  disabled={saving || user?.role !== "supervisor"}
                />
              </label>
            </div>
          </section>

          {/* Sección 2da Aprobación Administrador (Entrada auxiliar) */}
          {(user?.role === "admin" || checklist.admin?.firma) && (
            <section className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-2.5 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold uppercase tracking-wider text-indigo-900">
                  2da Aprobación - Administrador (Entrada Auxiliar)
                </span>
                {checklist.admin?.firma ? (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                    ✓ 2da Aprobación Registrada
                  </span>
                ) : (
                  <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-800">
                    Pendiente de 2da Aprobación
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-slate-600">Nombre Administrador</span>
                  <input
                    type="text"
                    className="rounded border border-slate-300 bg-white p-1.5 text-xs disabled:bg-slate-100 disabled:text-slate-600"
                    value={checklist.admin?.nombre || ""}
                    onChange={(e) => updateAdmin("nombre", e.target.value)}
                    disabled={saving || user?.role !== "admin"}
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-slate-600">Fecha Aprobación</span>
                  <input
                    type="date"
                    className="rounded border border-slate-300 bg-white p-1.5 text-xs disabled:bg-slate-100 disabled:text-slate-600"
                    value={checklist.admin?.fecha || ""}
                    onChange={(e) => updateAdmin("fecha", e.target.value)}
                    disabled={saving || user?.role !== "admin"}
                  />
                </label>
                <label className="col-span-2 flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-slate-600">Firma / Código Administrador</span>
                  <input
                    type="text"
                    className="rounded border border-slate-300 bg-white p-1.5 text-xs disabled:bg-slate-100 disabled:text-slate-600"
                    value={checklist.admin?.firma || ""}
                    onChange={(e) => updateAdmin("firma", e.target.value)}
                    disabled={saving || user?.role !== "admin"}
                  />
                </label>
                <label className="col-span-2 flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-slate-600">Observaciones Administrador (Opcional)</span>
                  <textarea
                    rows={2}
                    className="rounded border border-slate-300 bg-white p-1.5 text-xs focus:ring-1 focus:ring-indigo-500 disabled:bg-slate-100"
                    placeholder="Observaciones de la 2da aprobación..."
                    value={checklist.admin?.observaciones || ""}
                    onChange={(e) => updateAdmin("observaciones", e.target.value)}
                    disabled={saving || user?.role !== "admin"}
                  />
                </label>
              </div>
            </section>
          )}
        </div>

        {/* Barra inferior de acciones ergonómica */}
        <footer className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-3">
          <button
            type="button"
            className="btn btn-outline btn-sm min-h-[38px] px-3 text-xs"
            onClick={onCancel}
            disabled={saving}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm min-h-[38px] px-4 font-bold text-xs shadow-xs"
            onClick={handleSubmit}
            disabled={!canFinalize || saving}
          >
            {saving
              ? "Guardando..."
              : canFinalize
                ? isDailyMode
                  ? "Guardar checklist diario"
                  : "Guardar checklist"
                : `Faltan respuestas (${answeredCount}/${CHECKLIST_ITEMS.length})`}
          </button>
        </footer>
      </div>
    </div>
  );
}