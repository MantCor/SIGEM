import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import {
  completeOrderTask,
  getOrderByCode,
} from "@/utils/APIdb";
import { isOrderChecklistEmpty } from "@/utils/orderFilters";

const TASK_STATUS_LABEL = {
  0: "Pendiente",
  1: "En progreso",
  2: "Completada",
  3: "Anulada",
};

const normalizeValue = (value, fallback = "N/A") => {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string" && value.trim().length === 0) return fallback;
  return value;
};

export default function TaskDetail() {
  const { code: codeParam, taskIndex: taskIndexParam } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const taskIndex = useMemo(() => {
    const parsed = Number.parseInt(taskIndexParam ?? "", 10);
    return Number.isNaN(parsed) ? null : parsed;
  }, [taskIndexParam]);

  const initialOrder = location.state?.order ?? null;
  const [order, setOrder] = useState(initialOrder);
  const [loading, setLoading] = useState(!initialOrder);
  const [error, setError] = useState(null);

  const [form, setForm] = useState({
    checkbox: false,
    obs: "",
    medicion: "0",
    rangoDesde: "",
    rangoHasta: "",
  });
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [finalizeError, setFinalizeError] = useState(null);
  // null: abierto mientras falte leerlo.
  const [annexOpen, setAnnexOpen] = useState(null);

  useEffect(() => {
    let canceled = false;

    async function loadOrder() {
      const orderCodeNum = parseInt(codeParam, 10);
      if (isNaN(orderCodeNum)) {
        setError("Código de orden inválido");
        setLoading(false);
        return;
      }
      if (taskIndex === null || taskIndex < 0) {
        setError("Índice de tarea inválido");
        setLoading(false);
        return;
      }
      if (order) {
        setLoading(false);
        return;
      }
      try {
        setLoading(true);
        const fetched = await getOrderByCode(orderCodeNum);
        if (canceled) return;
        if (!fetched) {
          setError("No se encontró la orden solicitada.");
        } else {
          setOrder(fetched);
        }
      } catch {
        if (!canceled) setError("No se pudo cargar la orden.");
      } finally {
        if (!canceled) setLoading(false);
      }
    }

    loadOrder();

    return () => {
      canceled = true;
    };
  }, [codeParam, taskIndex, order]);

  const task = useMemo(() => {
    if (!order || taskIndex === null) return null;
    const data = Array.isArray(order?.tasks?.data) ? order.tasks.data : [];
    return data[taskIndex] ?? null;
  }, [order, taskIndex]);

  const annex = useMemo(() => {
    if (!order || taskIndex === null) return null;
    return Array.isArray(order.protocolos) ? order.protocolos[taskIndex] : null;
  }, [order, taskIndex]);

  useEffect(() => {
    if (!task) return;
    setForm((prev) => ({
      checkbox:
        typeof task.accepted_protocol === "boolean"
          ? task.accepted_protocol
          : Number(task?.status) === 2
            ? true
            : prev.checkbox,
      obs:
        typeof task.obs_assigned_to === "string"
          ? task.obs_assigned_to
          : (prev.obs ?? ""),
      medicion:
        task.medicion_result !== undefined && task.medicion_result !== null
          ? String(task.medicion_result)
          : (prev.medicion ?? "0"),
      rangoDesde:
        typeof task.medicion_range_from === "string"
          ? task.medicion_range_from
          : (prev.rangoDesde ?? ""),
      rangoHasta:
        typeof task.medicion_range_to === "string"
          ? task.medicion_range_to
          : (prev.rangoHasta ?? ""),
    }));
  }, [task]);

  const statusLabel = useMemo(() => {
    if (!task) return "N/A";
    const key = Number(task.status);
    return TASK_STATUS_LABEL[key] ?? normalizeValue(task.status, "N/A");
  }, [task]);

  const isTaskCompleted = useMemo(() => Number(task?.status) === 2, [task]);
  const canFinalize =
    form.checkbox &&
    form.medicion !== "0" &&
    !isFinalizing &&
    !loading &&
    !error;

  const handleBack = () => {
    navigate(`/mantenedor/orden/${codeParam}`, {
      state: order ? { order } : undefined,
    });
  };

  const handleCheckboxChange = (checked) => {
    setAnnexOpen(null);
    setForm((prev) => ({
      ...prev,
      checkbox: checked,
    }));
  };

  const handleChange = (field, value) => {
    setForm((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const handleFinalizar = async () => {
    if (!order || taskIndex === null || !task) return;
    const orderCode = parseInt(order?.code ?? codeParam, 10);
    if (isNaN(orderCode)) return;
    if (!canFinalize) return;

    try {
      setIsFinalizing(true);
      setFinalizeError(null);
      const payload = {
        accepted: true,
        obs: form.obs?.trim?.() ?? "",
        medicion: parseInt(form.medicion, 10),
        rangoDesde: form.rangoDesde?.trim?.() ?? "",
        rangoHasta: form.rangoHasta?.trim?.() ?? "",
      };

      const { order: persistedOrder } = await completeOrderTask(
        orderCode,
        taskIndex,
        payload,
      );

      let nextOrderSnapshot = persistedOrder;

      if (!nextOrderSnapshot) {
        try {
          nextOrderSnapshot = await getOrderByCode(orderCode);
        } catch { }
      }

      if (nextOrderSnapshot) {
        const normalizedTasks = Array.isArray(nextOrderSnapshot?.tasks?.data)
          ? nextOrderSnapshot.tasks.data.map((taskItem, index) => {
            if (index === taskIndex) {
              return {
                ...taskItem,
                status: 2,
              };
            }
            const numericStatus = Number(taskItem?.status);
            return Number.isFinite(numericStatus)
              ? { ...taskItem, status: numericStatus }
              : { ...taskItem };
          })
          : [];

        const mergedOrder = {
          ...nextOrderSnapshot,
          tasks: {
            ...(nextOrderSnapshot.tasks || {}),
            data: normalizedTasks,
          },
        };

        nextOrderSnapshot = mergedOrder;
      }
      // De vuelta a la lista de tareas para seguir con las que faltan.
      navigate(`/mantenedor/orden/${orderCode}`, {
        replace: true,
        state: { order: nextOrderSnapshot ?? undefined, savedTask: taskIndex, wasEdit: isTaskCompleted },
      });
    } catch (err) {
      console.error("Failed to complete task", err);
      setFinalizeError(err?.message || "No se pudo finalizar la tarea. Intenta nuevamente.");
    } finally {
      setIsFinalizing(false);
    }
  };

  if (loading || error || !task) {
    return (
      <div className="mx-auto max-w-2xl space-y-2 px-2 py-3 sm:px-4">
        <button type="button" className="btn btn-sm btn-ghost" onClick={handleBack}>
          Volver a la orden
        </button>
        <p
          role={loading ? "status" : "alert"}
          className={`card text-sm ${loading ? "text-ink-2" : "text-bad-ink"}`}
        >
          {loading ? "Cargando tarea…" : error || "Esta orden no tiene esa tarea."}
        </p>
      </div>
    );
  }

  // Ya leído se contrae solo y deja a la vista el registro del trabajo.
  const isAnnexOpen = annexOpen ?? !form.checkbox;

  const facts = [
    ["Taller", task.Taller],
    ["Horas estimadas", task["Hs Estim"]],
    ["Valor esperado", task["Valor esperado"]],
    ["Tarea estándar", task["Tarea Standard"]],
    ["Secuencia", task["Numero sec oper"]],
  ].filter(([, value]) => normalizeValue(value, null) !== null);

  return (
    <div className="mx-auto max-w-2xl space-y-2 px-2 py-3 sm:px-4">
      <button type="button" className="btn btn-sm btn-ghost" onClick={handleBack}>
        Volver a la orden
      </button>
      <div className="card space-y-5">
        <header className="space-y-1">
          <p className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
            Orden {normalizeValue(order?.code, "sin código")}, tarea {taskIndex + 1}
            <span className={`tag ${isTaskCompleted ? "bg-ok-soft text-ok-ink" : "bg-accent-soft text-accent-ink"}`}>
              {statusLabel}
            </span>
          </p>
          <h1 className="text-xl leading-snug font-bold break-words">
            {normalizeValue(task.Descripcion, "Sin descripción")}
          </h1>
          <p className="break-words">{normalizeValue(order?.info?.["N Unidad"], "Sin unidad")}</p>
        </header>

        {facts.length ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
            {facts.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-ink-2">{label}</dt>
                <dd className="font-medium break-words">{value}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        {normalizeValue(task.obs_assigned_by, null) ? (
          <div className="text-sm">
            <h2 className="font-semibold">Observación del supervisor</h2>
            <p className="break-words whitespace-pre-wrap">{task.obs_assigned_by}</p>
          </div>
        ) : null}

        <section className="space-y-2">
          <h2 className="text-base font-semibold">Anexo de seguridad</h2>
          {annex ? (
            <div className="rounded-lg bg-sunken text-sm">
              <button
                type="button"
                className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 text-left font-medium hover:bg-hover"
                aria-expanded={isAnnexOpen}
                aria-controls="annex-text"
                onClick={() => setAnnexOpen(!isAnnexOpen)}
              >
                {isAnnexOpen ? "Contraer anexo" : "Ver anexo"}
                <svg aria-hidden="true" className={`size-5 shrink-0 transition-transform ${isAnnexOpen ? "rotate-180" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
              <p id="annex-text" hidden={!isAnnexOpen} className="px-3 pt-1 pb-3 break-words whitespace-pre-wrap">
                {annex}
              </p>
            </div>
          ) : (
            <p className="text-sm text-ink-2">Esta tarea no trae anexo.</p>
          )}
          <label className="flex min-h-10 cursor-pointer items-center gap-3 text-sm font-medium">
            <input
              type="checkbox"
              className="size-5 shrink-0"
              checked={form.checkbox}
              onChange={(event) => handleCheckboxChange(event.target.checked)}
              disabled={isFinalizing}
            />
            {annex ? "Leí y comprendí el anexo de esta tarea" : "Revisé que esta tarea no trae anexo"}
          </label>
        </section>

        <section className="space-y-3">
          <h2 className="text-base font-semibold">Registro del trabajo</h2>
          {!form.checkbox ? (
            <p className="text-sm text-ink-2">Marca la casilla de arriba para registrar el trabajo.</p>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                handleFinalizar();
              }}
            >
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <label className="col-span-2 block text-sm sm:col-span-1">
                  <span className="mb-1 block font-medium">Medición</span>
                  <select
                    name="medicion"
                    className="input min-h-11 w-full"
                    value={form.medicion}
                    onChange={(event) => handleChange("medicion", event.target.value)}
                    disabled={isFinalizing}
                  >
                    <option value="0">Elegir…</option>
                    <option value="1">Sí</option>
                    <option value="2">No</option>
                    <option value="3">No aplica</option>
                  </select>
                </label>
                {[
                  ["rangoDesde", "Rango desde"],
                  ["rangoHasta", "Rango hasta"],
                ].map(([key, label]) => (
                  <label key={key} className="block min-w-0 text-sm">
                    <span className="mb-1 block font-medium">{label}</span>
                    <input
                      type="text"
                      className="input min-h-11 w-full"
                      value={form[key]}
                      onChange={(event) => handleChange(key, event.target.value)}
                      disabled={isFinalizing}
                    />
                  </label>
                ))}
              </div>
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Observaciones (opcional)</span>
                <textarea
                  className="input w-full"
                  rows={3}
                  value={form.obs}
                  onChange={(event) => handleChange("obs", event.target.value)}
                  disabled={isFinalizing}
                />
              </label>
              {finalizeError ? (
                <p role="alert" className="rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
                  {finalizeError}
                </p>
              ) : null}
              <button type="submit" className="btn btn-lg btn-primary w-full" disabled={!canFinalize}>
                {isFinalizing ? "Guardando…" : isTaskCompleted ? "Guardar cambios" : "Finalizar tarea"}
              </button>
              {form.medicion === "0" ? <p className="muted">Elige una medición para poder guardar.</p> : null}
            </form>
          )}
          {isOrderChecklistEmpty(order) ? null : <p className="muted">Esta orden ya tiene su checklist.</p>}
        </section>
      </div>
    </div>
  );
}
