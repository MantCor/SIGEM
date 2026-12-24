import { useMemo, useState, useRef, useEffect } from "react";
import { useNavigate, Link } from "react-router";
import Modal, { ModalError, ModalFooter } from "@/shared/Modal";
import { formatExecutionDate, startOrderTask, isOrderChecklistEmpty } from "@/modules/ordenes";
import { getOrderRequest, requestOrderChange } from "@/modules/planificacion";

const TASK_STATUS_META = {
  0: { label: "Pendiente", tag: "bg-hover text-ink-2" },
  1: { label: "En progreso", tag: "bg-accent-soft text-accent-ink" },
  2: { label: "Completada", tag: "bg-ok-soft text-ok-ink" },
  3: { label: "Anulada", tag: "bg-bad-soft text-bad-ink" },
};

const normalizeValue = (value, fallback = "N/A") => {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string" && value.trim().length === 0) return fallback;
  return value;
};

export default function ViewOrder({ orden, onUpdateOrder, user, savedTask = null, wasEdit = false }) {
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

  const estimatedHours = orden?.tasks?.h_estimadas ?? info?.h_estimadas ?? info?.["Hs Estim"];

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
  const taskList = useRef(null);

  // Al volver de una tarea se parte por la lista, no por los datos de la orden.
  useEffect(() => {
    if (savedTask === null) return undefined;
    // Un cuadro después: al entrar, la página se lleva sola al comienzo.
    const frame = requestAnimationFrame(() => taskList.current?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [savedTask]);

  useEffect(() => {
    setSelectedProtocolIndex(0);
  }, [protocolos.length]);

  useEffect(() => {
    if (!protocolos.length) {
      setShowProtocolModal(false);
    }
  }, [protocolos.length]);

  const deadline = info["Fecha Venc."] ?? info["F Venc."] ?? info["Proximo Venc."];
  const date = (value) => (value ? formatExecutionDate(value) : null);
  const person = (name, code) => [name, code && `(${code})`].filter(Boolean).join(" ");
  const withValue = (rows) =>
    rows.filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== "");

  const mainFacts = withValue([
    ["Vence", date(deadline)],
    ["Planificada", date(info.Fecha_Asignada ?? info.fecha_asignacion)],
    ["Horas estimadas", estimatedHours],
    ["Prioridad", info.prioridad ?? info["Prioridad"]],
    [
      "Asignada a",
      person(
        info.asignado_a_name ?? info.assigned_to_name ?? info["Asignado a"],
        info.asignado_a_code ?? info.assigned_to ?? info["Asignado a Code"],
      ),
    ],
    ["Asignada por", person(info.asignado_por_name, info.asignado_por_code)],
  ]);

  const moreFacts = withValue([
    ["Especialidad", info["Especialidad"]],
    ["Inicio", date(info["F inicial"] ?? info["Fecha Inicio"])],
    ["Realizada", date(info["F Real Ejecucion"])],
    ["Próxima emisión", date(info["Fecha Prox Emision"])],
    ["Frecuencia (días)", info["Frec. Dias"]],
    ["Frecuencia (horas)", info["Frec. Horas"]],
    ["Frecuencia (km)", info["Frec. Km"]],
    ["Frecuencia (combustible)", info["Frec. Comb."]],
    ["Kit de tareas", info["Kit de Tareas"]],
    ["Planta", info["Planta"]],
    ["Línea", info["Linea"]],
    ["Parte", info["Parte"]],
    ["Elemento", info["Elemento"]],
    ["N° de serie", info["N de Serie"]],
    ["Clase", info["Clase"]],
    ["Tipo", info["Tipo"]],
    ["Modo", info["Modo"]],
    ["Incidencia", info["Incidencia"]],
    ["Originador", info["Originador"]],
    ["Tipo de servicio", info["Tipo de Servicio"] ?? info["Tipo servici"]],
    ["Seguridad y medio ambiente", info["Seg. y Medio Ambiente"]],
    ["Calidad", info["Calidad"]],
    ["Operación", info["Operacion"]],
    ["Mantenimiento", info["Mantenimiento"]],
    ["Categorización", info["Categorizacion"]],
  ]);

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
  const request = getOrderRequest(orden);
  const rejected = info?.solicitud?.estado === "rechazada" ? info.solicitud : null;
  // Lo que ya se hizo no se anula: el trabajo y sus horas quedan registrados.
  const isOrderDone =
    !isOrderCancelled &&
    (Number(info?.status) === 2 || (tasks.length > 0 && completedTasks === tasks.length));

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
      setCancelError("Elige un motivo.");
      return;
    }
    if (trimmedDetail.length === 0) {
      setCancelError("Describe el motivo con más detalle.");
      return;
    }
    try {
      setIsCancelling(true);
      setCancelError(null);
      const { successful, failed } = await requestOrderChange([orden.code], {
        type: "anular",
        reason: cancelReason,
        detail: trimmedDetail,
        by: user,
      });
      if (failed.length) throw failed[0].error;
      onUpdateOrder?.(successful[0]);
      setShowCancelModal(false);
    } catch (error) {
      console.error("Failed to request cancellation", error);
      setCancelError(error?.message || "No se pudo enviar la solicitud. Inténtalo nuevamente.");
    } finally {
      setIsCancelling(false);
    }
  };

  const observations = Array.isArray(info.observaciones)
    ? info.observaciones.filter(Boolean).join(". ")
    : normalizeValue(info.observaciones, "");

  if (!orden) return null;

  const remaining = tasks.length - completedTasks;

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <p className="text-sm text-ink-2">
          Orden {normalizeValue(orden.code, "sin código")}
          {isOrderCancelled ? <span className="tag ml-2 bg-bad-soft text-bad-ink">Anulada</span> : null}
          {info.trabajo_extra ? <span className="tag ml-2 bg-accent-soft text-accent-ink">Extra</span> : null}
        </p>
        <h1 className="text-xl leading-snug font-bold break-words">
          {normalizeValue(info.Descripcion, "Sin descripción")}
        </h1>
        <p className="break-words">{normalizeValue(info["N Unidad"], "Sin unidad")}</p>
      </header>

      {isOrderCancelled && cancellationNotes?.length ? (
        <div className="rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
          <p className="font-medium">Motivo de la anulación</p>
          <p className="break-words">{cancellationNotes.join(": ")}</p>
        </div>
      ) : null}

      {request ? (
        <p role="status" className="rounded-lg bg-warn-soft p-3 text-sm break-words text-warn-ink">
          {Number(request.por_code) === Number(user?.code) ? "Pediste" : `${request.por_name || "Alguien"} pidió`}{" "}
          {request.tipo === "mover" ? "cambiar el día de esta orden" : "anular esta orden"}: {request.detalle}. Sigue
          pendiente hasta que el administrador responda.
        </p>
      ) : null}
      {rejected && !isOrderCancelled && !isOrderDone ? (
        <p className="rounded-lg bg-bad-soft p-3 text-sm break-words text-bad-ink">
          {rejected.respondida_por || "El administrador"} rechazó{" "}
          {rejected.tipo === "mover" ? "cambiarla de día" : "anularla"}
          {rejected.respuesta ? `: ${rejected.respuesta}` : ". Hay que hacerla."}
        </p>
      ) : null}

      <Facts rows={mainFacts} />

      {observations ? (
        <div className="text-sm">
          <h2 className="font-semibold">Observaciones</h2>
          <p className="break-words whitespace-pre-wrap">{observations}</p>
        </div>
      ) : null}

      <section ref={taskList} className="scroll-mt-3 space-y-2">
        {savedTask !== null ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-ok-soft p-3 text-sm text-ok-ink">
            <p>
              <strong>{wasEdit ? `Cambios de la tarea ${savedTask + 1} guardados.` : `Tarea ${savedTask + 1} guardada.`}</strong>{" "}
              {remaining > 0
                ? `${remaining === 1 ? "Queda 1 tarea" : `Quedan ${remaining} tareas`} por hacer.`
                : "No quedan tareas en esta orden."}
            </p>
            {remaining > 0 ? null : (
              <span className="flex flex-wrap gap-2">
                <Link to="/mantenedor" className="btn btn-sm">
                  Ir a mis órdenes
                </Link>
                {isOrderChecklistEmpty(orden) ? (
                  <Link to="/mantenedor?tab=checklist" className="btn btn-sm btn-primary">
                    Hacer checklist
                  </Link>
                ) : null}
              </span>
            )}
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Tareas</h2>
          <span className="text-sm text-ink-2 tabular-nums">
            {completedTasks} de {totalTasks} listas
          </span>
        </div>
        <ModalError>{taskActionError}</ModalError>
        {tasks.length === 0 ? (
          <p className="rounded-lg bg-sunken p-3 text-sm text-ink-2">Esta orden no trae tareas.</p>
        ) : (
          <ol className="divide-y divide-line rounded-lg border border-line">
            {tasks.map((task, index) => {
              const status = TASK_STATUS_META[Number(task?.status)];
              const isCompleted = Number(task?.status) === 2;
              const actionLabel = isCompleted ? "Ver" : task?.init_task ? "Continuar" : "Iniciar";
              return (
                <li key={index} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
                  <div className="min-w-0 flex-1 basis-48 text-sm">
                    <p className="font-medium break-words">
                      <span className="text-ink-2 tabular-nums">{index + 1}. </span>
                      {normalizeValue(task?.Descripcion, "Sin descripción")}
                    </p>
                    <p className="text-ink-2">
                      {[task?.Taller, task?.["Hs Estim"] && `${task["Hs Estim"]} h`].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <div className="ml-auto flex items-center gap-2">
                    {status ? <span className={`tag ${status.tag}`}>{status.label}</span> : null}
                    <button
                      type="button"
                      className={`btn min-w-24 ${isCompleted || isOrderCancelled ? "" : "btn-primary"}`}
                      onClick={() => handleTaskNavigation(task, index)}
                      disabled={pendingTaskIndex !== null || (isOrderCancelled && !isCompleted)}
                      aria-label={`${actionLabel} tarea ${index + 1}`}
                    >
                      {pendingTaskIndex === index ? "Abriendo…" : actionLabel}
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {moreFacts.length ? (
        <details>
          <summary className="cursor-pointer py-2 text-sm font-medium">Más datos de la orden</summary>
          <Facts rows={moreFacts} />
        </details>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-4">
        <button type="button" className="btn" onClick={() => setShowProtocolModal(true)} disabled={!protocolos.length}>
          {protocolos.length ? `Anexos (${protocolos.length})` : "Sin anexos"}
        </button>
        {isOrderDone ? (
          <p id="cancel-blocked" className="order-last w-full text-right text-sm text-ink-2 sm:order-none sm:ml-auto sm:w-auto">
            No se puede anular: esta pauta ya se realizó.
          </p>
        ) : null}
        {isOrderCancelled || request ? null : (
          <button
            type="button"
            className={`btn ml-auto ${isOrderDone ? "sm:ml-0" : "text-bad-ink"}`}
            disabled={isOrderDone}
            aria-describedby={isOrderDone ? "cancel-blocked" : undefined}
            onClick={() => {
              setShowCancelModal(true);
              setCancelError(null);
            }}
          >
            Pedir anulación
          </button>
        )}
      </div>

      {protocolos.length > 0 && showProtocolModal && (
        <Modal title="Anexos de seguridad" onClose={() => setShowProtocolModal(false)}>
          {protocolos.length > 1 && (
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Anexo</span>
              <select
                className="input min-h-10 w-full"
                value={selectedProtocolIndex}
                onChange={(e) => setSelectedProtocolIndex(Number(e.target.value))}
              >
                {protocolos.map((_, idx) => (
                  <option key={idx} value={idx}>
                    Anexo {idx + 1}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p className="text-sm break-words whitespace-pre-wrap">
            {normalizeValue(protocolos[selectedProtocolIndex], "Sin contenido")}
          </p>
        </Modal>
      )}

      {showCancelModal && !isOrderDone && (
        <Modal
          title={`Pedir que se anule la orden ${orden.code}`}
          description="Lo decide el administrador. Mientras tanto, sigue entre tus órdenes."
          size="md"
          busy={isCancelling}
          onClose={() => setShowCancelModal(false)}
          onSubmit={handleCancelOrder}
        >
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Motivo</span>
            <select
              className="input min-h-10 w-full"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              disabled={isCancelling}
            >
              <option value="Falta pieza">Falta pieza</option>
              <option value="Otro">Otro</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Qué pasó</span>
            <textarea
              className="input w-full"
              rows={3}
              value={cancelDetail}
              onChange={(e) => setCancelDetail(e.target.value)}
              disabled={isCancelling}
            />
          </label>
          <ModalError>{cancelError}</ModalError>
          <ModalFooter>
            <button type="button" className="btn" onClick={() => setShowCancelModal(false)} disabled={isCancelling}>
              Volver
            </button>
            <button type="submit" className="btn btn-primary" disabled={isCancelling}>
              {isCancelling ? "Enviando…" : "Enviar solicitud"}
            </button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}

function Facts({ rows }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-ink-2">{label}</dt>
          <dd className="font-medium break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
