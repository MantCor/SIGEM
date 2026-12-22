import { Fragment, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { cancelOrder, startOrderTask } from "@/utils/APIdb";
import { LedTicker } from "@/components/LedTickerText";

const TASK_STATUS_META = {
  0: {
    label: "Pendiente",
    chipClass:
      "inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800",
  },
  1: {
    label: "En progreso",
    chipClass:
      "inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800",
  },
  2: {
    label: "Completada",
    chipClass:
      "inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800",
  },
  3: {
    label: "Anulada",
    chipClass:
      "inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-xs font-medium text-rose-800",
  },
};

const normalizeValue = (value, fallback = "N/A") => {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string" && value.trim().length === 0) return fallback;
  return value;
};

export default function ViewOrder({ orden, onUpdateOrder, userCode }) {
  const info = orden?.info ?? {};
  const protocolos = useMemo(() => {
    if (!Array.isArray(orden?.protocolos)) return [];
    return orden.protocolos.filter((p) => typeof p === "string" && p.trim());
  }, [orden]);

  const tasks = useMemo(() => {
    if (!Array.isArray(orden?.tasks?.data)) return [];
    return orden.tasks.data;
  }, [orden]);

  const totalTasks = useMemo(() => {
    const declared = Number.parseInt?.(orden?.tasks?.Tasks_N, 10);
    if (Number.isFinite(declared)) return declared;
    return tasks.length;
  }, [orden, tasks]);

  const completedTasks = useMemo(() => {
    return tasks.filter((task) => Number(task?.status) === 2).length;
  }, [tasks]);

  const estimatedHours = normalizeValue(
    orden?.tasks?.h_estimadas ?? info?.h_estimadas ?? info?.["Hs Estim"],
    "N/A"
  );

  const [showProtocolModal, setShowProtocolModal] = useState(false);
  const [selectedProtocolIndex, setSelectedProtocolIndex] = useState(0);
  const [taskActionError, setTaskActionError] = useState(null);
  const [pendingTaskIndex, setPendingTaskIndex] = useState(null);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState("Falta pieza");
  const [cancelDetail, setCancelDetail] = useState("");
  const [cancelError, setCancelError] = useState(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    setSelectedProtocolIndex(0);
  }, [protocolos.length]);

  useEffect(() => {
    if (!protocolos.length) {
      setShowProtocolModal(false);
    }
  }, [protocolos.length]);

  const assignedName =
    info.asignado_a_name ??
    info.assigned_to_name ??
    info["Asignado a"] ??
    null;
  const assignedCode =
    info.asignado_a_code ??
    info.assigned_to ??
    info["Asignado a Code"] ??
    null;
  const assignedDisplay = normalizeValue(
    [assignedName, assignedCode].filter(Boolean).join(" ") || assignedName,
    "N/A"
  );

  const assignedByDisplay = normalizeValue(
    [info.asignado_por_name, info.asignado_por_code].filter(Boolean).join(" "),
    "Sin asignar"
  );

  const priority = normalizeValue(info.prioridad ?? info["Prioridad"], "N/A");
  const deadline = normalizeValue(
    info["Fecha Venc."] ?? info["F Venc."] ?? info["Proximo Venc."],
    "N/A"
  );
  const startDate = normalizeValue(
    info["F inicial"] ?? info["Fecha Inicio"],
    "N/A"
  );
  const finishDate = normalizeValue(info["F Real Ejecucion"], "N/A");
  const nextEmission = normalizeValue(
    info["Fecha Prox Emision"] ?? info["Proximo Venc."],
    "N/A"
  );

  const baseLeftDetails = [
    { label: "Descripción", value: info.Descripcion },
    { label: "Unidad", value: info["N Unidad"] },
    { label: "Especialidad", value: info["Especialidad"] },
  ];

  const baseRightDetails = [
    { label: "Asignado a", value: assignedDisplay },
    { label: "Asignado por", value: assignedByDisplay },
  ];

  const detailCandidates = [
    { label: "Originador", value: info["Originador"], preferred: "left" },
    { label: "Línea", value: info["Linea"], preferred: "left" },
    { label: "N° Serie", value: info["N de Serie"], preferred: "left" },
    { label: "Clase", value: info["Clase"], preferred: "left" },
    { label: "Tipo", value: info["Tipo"], preferred: "left" },
    { label: "Parte", value: info["Parte"], preferred: "left" },
    { label: "Elemento", value: info["Elemento"] },
    { label: "Modo", value: info["Modo"] },
    { label: "Incidencia", value: info["Incidencia"] },
    { label: "Kit Tareas", value: info["Kit de Tareas"] },
    { label: "Planta", value: info["Planta"] },
    { label: "Tipo Serv.", value: info["Tipo servici"] },
    { label: "Frec. Días", value: info["Frec. Dias"] },
    { label: "Frec. Horas", value: info["Frec. Horas"] },
    { label: "Frec. Km", value: info["Frec. Km"] },
    { label: "F. Inicio", value: startDate, preferred: "right" },
    { label: "F. Real Ejec.", value: finishDate, preferred: "right" },
    { label: "F. Vencimiento", value: deadline, preferred: "right" },
    { label: "Próx. Emisión", value: nextEmission, preferred: "right" },
    {
      label: "Frec. Comb.",
      value: info["Frec. Comb."],
      preferred: "right",
    },
  ];

  const leftDetails = [...baseLeftDetails];
  const rightDetails = [...baseRightDetails];

  const distributeDetail = (entry, preferred) => {
    if (!entry) return;
    const leftCount = leftDetails.length;
    const rightCount = rightDetails.length;

    if (preferred === "left" && leftCount <= rightCount) {
      leftDetails.push(entry);
      return;
    }
    if (preferred === "right" && rightCount <= leftCount) {
      rightDetails.push(entry);
      return;
    }

    if (leftCount <= rightCount) {
      leftDetails.push(entry);
    } else {
      rightDetails.push(entry);
    }
  };

  detailCandidates.forEach(({ preferred, ...entry }) => {
    distributeDetail(entry, preferred);
  });

  const rebalanceColumns = (source, target, protectedCount) => {
    let moved = false;
    while (source.length > target.length) {
      const indexToMove = source.findIndex((_, idx) => idx >= protectedCount);
      if (indexToMove === -1) break;
      target.push(source.splice(indexToMove, 1)[0]);
      moved = true;
    }
    return moved;
  };

  rebalanceColumns(leftDetails, rightDetails, baseLeftDetails.length);
  rebalanceColumns(rightDetails, leftDetails, baseRightDetails.length);

  const rowCount = Math.max(leftDetails.length, rightDetails.length);
  const detailRows = Array.from({ length: rowCount }, (_, index) => ({
    left: leftDetails[index],
    right: rightDetails[index],
  }));

  useEffect(() => {
    setTaskActionError(null);
    setPendingTaskIndex(null);
    setShowCancelModal(false);
    setCancelReason("Falta pieza");
    setCancelDetail("");
    setCancelError(null);
    setIsCancelling(false);
  }, [orden?.code]);

  const isOrderCancelled = Number(info?.status) === 3;

  const cancellationNotes = useMemo(() => {
    const raw = info?.obs_anulada;
    if (Array.isArray(raw)) {
      return raw.filter((entry) =>
        typeof entry === "string" ? entry.trim().length > 0 : false
      );
    }
    if (typeof raw === "string" && raw.trim().length > 0) {
      return [raw.trim()];
    }
    return null;
  }, [info?.obs_anulada]);

  const handleTaskNavigation = async (task, index) => {
    if (!orden?.code && orden?.code !== 0) return;
    const hasStarted = Boolean(task?.init_task);
    const isCompleted = Number(task?.status) === 2;
    const shouldStart = !hasStarted && !isCompleted;
    try {
      setPendingTaskIndex(index);
      setTaskActionError(null);
      let updatedOrder = orden;

      if (shouldStart) {
        const { order: nextOrder } = await startOrderTask(orden.code, index);
        updatedOrder = nextOrder;
        onUpdateOrder?.(nextOrder);
      }

      navigate(`/mantenedor/orden/${orden.code}/tarea/${index}`, {
        state: {
          order: updatedOrder,
          taskIndex: index,
        },
      });
    } catch (error) {
      console.error("Failed to start task", error);
      setTaskActionError(error?.message || "No se pudo iniciar la tarea. Inténtalo nuevamente.");
    } finally {
      setPendingTaskIndex(null);
    }
  };

  const handleCancelOrder = async () => {
    if (!orden?.code && orden?.code !== 0) return;
    const trimmedDetail = cancelDetail.trim();
    if (!cancelReason) {
      setCancelError("Selecciona un motivo para anular la orden.");
      return;
    }
    if (trimmedDetail.length === 0) {
      setCancelError("Describe el motivo con más detalle.");
      return;
    }
    try {
      setIsCancelling(true);
      setCancelError(null);
      const updatedOrder = await cancelOrder(
        orden.code,
        cancelReason,
        trimmedDetail,
        userCode
      );
      onUpdateOrder?.(updatedOrder);
      setShowCancelModal(false);
    } catch (error) {
      console.error("Failed to cancel order", error);
      setCancelError(error?.message || "No se pudo anular la orden. Inténtalo nuevamente.");
    } finally {
      setIsCancelling(false);
    }
  };

  const qualityInfo = [
    { label: "Seg. / Medio Amb.", value: info["Seg. y Medio Ambiente"] },
    { label: "Calidad", value: info["Calidad"] },
    { label: "Operación", value: info["Operacion"] },
    { label: "Mantenimiento", value: info["Mantenimiento"] },
    { label: "Categorización", value: info["Categorizacion"] },
    { label: "Tipo Servicio", value: info["Tipo de Servicio"] },
  ];

  const observations = normalizeValue(info.observaciones, "Sin observaciones registradas.");

  if (!orden) return null;

  return (
    <div className="space-y-4 px-1 py-1 text-slate-800">
      {/* Encabezado compacto */}
      <section className="flex flex-col gap-2.5 border-b border-slate-200 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold tracking-tight text-slate-900">
              Orden #{normalizeValue(orden.code, "N/A")}
            </h2>
            <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
              {normalizeValue(info["Estado"], "N/A")}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
          <span className="rounded-md border border-slate-200 bg-white px-2 py-1 text-slate-700 shadow-2xs">
            Tareas: <strong className="text-slate-900">{completedTasks}/{totalTasks}</strong>
          </span>
          <span className="rounded-md border border-blue-100 bg-blue-50 px-2 py-1 text-blue-700">
            Hs Estimadas: <strong>{estimatedHours}</strong>
          </span>
          <span className="rounded-md border border-indigo-100 bg-indigo-50 px-2 py-1 text-indigo-700">
            Prioridad: <strong>{priority}</strong>
          </span>
        </div>
      </section>

      {/* Grid de especificaciones con marquesina en ambas columnas */}
      <section className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-2xs">
        {detailRows.map(({ left, right }, index) => (
          <Fragment key={`row-${index}`}>
            <div className="flex items-center gap-1.5 overflow-hidden py-0.5 border-b border-slate-50 last:border-0">
              <span className="w-24 shrink-0 font-medium text-slate-500 truncate">
                {left?.label ? `${left.label}:` : ""}
              </span>
              <div className="min-w-0 flex-1 overflow-hidden">
                <LedTicker
                  text={normalizeValue(left?.value)}
                  className="font-semibold text-slate-800"
                />
              </div>
            </div>
            <div className="flex items-center gap-1.5 overflow-hidden py-0.5 border-b border-slate-50 last:border-0">
              <span className="w-24 shrink-0 font-medium text-slate-500 truncate">
                {right?.label ? `${right.label}:` : ""}
              </span>
              <div className="min-w-0 flex-1 overflow-hidden">
                <LedTicker
                  text={normalizeValue(right?.value)}
                  className="font-semibold text-slate-800"
                />
              </div>
            </div>
          </Fragment>
        ))}
      </section>

      {/* Quality Info compacto con marquesina */}
      <section className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {qualityInfo.map(({ label, value }) => (
          <div
            key={label}
            className="flex flex-col justify-center rounded-md border border-slate-200/80 bg-slate-50/70 px-2 py-1.5 text-center overflow-hidden"
          >
            <span className="truncate text-[10px] font-medium tracking-tight text-slate-500 uppercase">
              {label}
            </span>
            <div className="min-w-0 w-full overflow-hidden mt-0.5">
              <LedTicker
                text={normalizeValue(value, "-")}
                className="text-xs font-bold text-slate-800 justify-center"
              />
            </div>
          </div>
        ))}
      </section>

      {/* Observaciones y Acciones Rápidas */}
      <section className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-3 shadow-2xs">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold tracking-wide uppercase text-slate-500">
            Observaciones
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn btn-outline btn-xs text-xs px-2.5 py-1"
              onClick={() => protocolos.length && setShowProtocolModal(true)}
              disabled={!protocolos.length}
            >
              {protocolos.length ? `Anexos (${protocolos.length})` : "Sin anexos"}
            </button>
            <button
              type="button"
              className="btn btn-danger btn-xs text-xs px-2.5 py-1"
              onClick={() => {
                setShowCancelModal(true);
                setCancelError(null);
              }}
              disabled={isOrderCancelled}
            >
              {isOrderCancelled ? "Anulada" : "Anular Orden"}
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-700 bg-slate-50 rounded border border-slate-100 p-2 leading-relaxed max-h-24 overflow-y-auto">
          {observations}
        </p>

        {isOrderCancelled && cancellationNotes?.length ? (
          <div className="rounded border border-rose-200 bg-rose-50/60 p-2 text-xs text-rose-800">
            <span className="font-bold uppercase tracking-tight block">Motivo de Anulación:</span>
            <ul className="mt-0.5 list-disc pl-4 space-y-0.5">
              {cancellationNotes.map((entry, idx) => (
                <li key={idx}>{entry}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      {/* Tareas de la orden con marquesina en descripción y taller */}
      <section className="space-y-2 pt-1">
        <div className="flex items-center justify-between px-0.5">
          <h3 className="text-sm font-bold tracking-tight text-slate-900 uppercase">
            Tareas ({tasks.length})
          </h3>
          {taskActionError && (
            <span className="text-xs font-medium text-rose-600">
              {taskActionError}
            </span>
          )}
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xs">
          <table className="w-full table-fixed divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="w-8 px-2 py-2 text-center">#</th>
                <th className="px-3 py-2">Detalle de la Tarea</th>
                <th className="w-24 px-2 py-2 text-center">Estado</th>
                <th className="w-24 px-3 py-2 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {tasks.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-xs text-slate-500">
                    No hay tareas registradas para esta orden.
                  </td>
                </tr>
              ) : (
                tasks.map((task, index) => {
                  const statusKey = Number.isFinite(Number(task?.status))
                    ? Number(task.status)
                    : null;
                  const status = statusKey !== null ? TASK_STATUS_META[statusKey] : null;
                  const hasStarted = Boolean(task?.init_task);
                  const isCompleted = Number(task?.status) === 2;

                  const actionLabel = isCompleted
                    ? "Ver"
                    : hasStarted
                      ? "Continuar"
                      : "Iniciar";

                  const actionButtonClasses = isCompleted
                    ? "btn-outline border-slate-300 text-slate-700"
                    : hasStarted
                      ? "btn-primary bg-indigo-600 hover:bg-indigo-700 text-white"
                      : "btn-primary bg-blue-600 hover:bg-blue-700 text-white";

                  return (
                    <tr
                      key={index}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      {/* Índice */}
                      <td className="px-2 py-2.5 text-center font-mono font-bold text-slate-400">
                        {index + 1}
                      </td>

                      {/* Descripción y Taller con LedTicker */}
                      <td className="px-3 py-2.5 overflow-hidden">
                        <div className="w-full overflow-hidden">
                          <LedTicker
                            text={normalizeValue(task?.Descripcion, "Sin descripción")}
                            className="font-semibold text-slate-900 text-xs sm:text-sm"
                          />
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500 overflow-hidden">
                          <div className="max-w-[130px] overflow-hidden rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600 shrink-0">
                            <LedTicker
                              text={`Taller: ${normalizeValue(task?.Taller, "-")}`}
                              className="text-[11px]"
                            />
                          </div>
                          <span className="shrink-0">•</span>
                          <span className="shrink-0">
                            Est: <strong className="text-slate-700">{normalizeValue(task?.["Hs Estim"], "-")}h</strong>
                          </span>
                        </div>
                      </td>

                      {/* Estado */}
                      <td className="px-2 py-2.5 text-center whitespace-nowrap">
                        {status ? (
                          <span className={status.chipClass}>
                            {status.label}
                          </span>
                        ) : (
                          <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                            -
                          </span>
                        )}
                      </td>

                      {/* Botón táctil ergonómico */}
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          className={`btn btn-sm min-h-[36px] w-full px-2 font-semibold rounded-md shadow-2xs active:scale-95 transition-all ${actionButtonClasses}`}
                          onClick={() => handleTaskNavigation(task, index)}
                          disabled={pendingTaskIndex === index}
                        >
                          {pendingTaskIndex === index ? "Abriendo..." : actionLabel}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modal Protocolos */}
      {protocolos.length > 0 && showProtocolModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="relative max-h-[85vh] w-full max-w-lg overflow-hidden rounded-xl bg-white shadow-xl flex flex-col">
            <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3 bg-slate-50">
              <h3 className="text-sm font-bold text-slate-900">
                Protocolos y Anexos
              </h3>
              <button
                type="button"
                className="btn btn-outline btn-xs"
                onClick={() => setShowProtocolModal(false)}
              >
                Cerrar
              </button>
            </header>
            <div className="p-4 space-y-3 overflow-hidden flex flex-col flex-1">
              {protocolos.length > 1 && (
                <select
                  className="w-full rounded-md border border-slate-300 p-2 text-xs focus:ring-1 focus:ring-blue-500"
                  value={selectedProtocolIndex}
                  onChange={(e) => setSelectedProtocolIndex(Number(e.target.value))}
                >
                  {protocolos.map((_, idx) => (
                    <option key={idx} value={idx}>
                      Anexo {idx + 1}
                    </option>
                  ))}
                </select>
              )}
              <div className="flex-1 overflow-auto rounded border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-800">
                <pre className="whitespace-pre-wrap font-sans">
                  {normalizeValue(protocolos[selectedProtocolIndex], "Sin contenido")}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Cancelar */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-sm rounded-xl bg-white shadow-xl overflow-hidden">
            <header className="border-b border-slate-200 px-4 py-3 bg-slate-50 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Anular Orden</h3>
              <button
                type="button"
                className="btn btn-outline btn-xs"
                onClick={() => setShowCancelModal(false)}
                disabled={isCancelling}
              >
                ✕
              </button>
            </header>
            <div className="p-4 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Motivo</label>
                <select
                  className="w-full rounded border border-slate-300 p-2 focus:ring-1 focus:ring-blue-500"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  disabled={isCancelling}
                >
                  <option value="Falta pieza">Falta pieza</option>
                  <option value="Otro">Otro</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Detalle obligatorio</label>
                <textarea
                  className="w-full h-20 rounded border border-slate-300 p-2 focus:ring-1 focus:ring-blue-500"
                  placeholder="Describe la razón..."
                  value={cancelDetail}
                  onChange={(e) => setCancelDetail(e.target.value)}
                  disabled={isCancelling}
                />
              </div>
              {cancelError && (
                <div className="rounded bg-rose-50 border border-rose-200 p-2 text-rose-700">
                  {cancelError}
                </div>
              )}
            </div>
            <footer className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-2.5 bg-slate-50">
              <button
                type="button"
                className="btn btn-outline btn-sm text-xs"
                onClick={() => setShowCancelModal(false)}
                disabled={isCancelling}
              >
                Volver
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm text-xs"
                onClick={handleCancelOrder}
                disabled={isCancelling}
              >
                {isCancelling ? "Anulando..." : "Confirmar"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}