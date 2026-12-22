import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { unstable_Activity, Activity as ActivityStable } from "react";
import {
  completeOrderTask,
  getOrderByCode,
} from "@/utils/APIdb";
import { useAuth } from "@/Context/AuthContext";

const Activity = ActivityStable ?? unstable_Activity;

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

const areAllTasksCompleted = (order) => {
  const data = Array.isArray(order?.tasks?.data) ? order.tasks.data : [];
  if (!data.length) return false;
  return data.every((item) => Number(item?.status) === 2);
};

export default function TaskDetail() {
  const { code: codeParam, taskIndex: taskIndexParam } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();

  const taskIndex = useMemo(() => {
    const parsed = Number.parseInt(taskIndexParam ?? "", 10);
    return Number.isNaN(parsed) ? null : parsed;
  }, [taskIndexParam]);

  const initialOrder = location.state?.order ?? null;
  const [order, setOrder] = useState(initialOrder);
  const [loading, setLoading] = useState(!initialOrder);
  const [error, setError] = useState(null);
  const [showFullAnnex, setShowFullAnnex] = useState(false);

  const [form, setForm] = useState({
    checkbox: false,
    obs: "",
    medicion: "0",
    rangoDesde: "",
    rangoHasta: "",
  });
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [finalizeError, setFinalizeError] = useState(null);
  const [finalizeSuccess, setFinalizeSuccess] = useState(false);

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

  useEffect(() => {
    if (!finalizeSuccess) return;
    const timeout = setTimeout(() => setFinalizeSuccess(false), 3000);
    return () => clearTimeout(timeout);
  }, [finalizeSuccess]);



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
      setFinalizeSuccess(false);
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

        setOrder(mergedOrder);
        setFinalizeSuccess(true);

      } else {
        setFinalizeSuccess(true);
      }
    } catch (err) {
      console.error("Failed to complete task", err);
      setFinalizeError(err?.message || "No se pudo finalizar la tarea. Intenta nuevamente.");
    } finally {
      setIsFinalizing(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto p-2 sm:p-3 space-y-3 text-slate-800">
      <Activity mode={loading ? "visible" : "hidden"}>
        <div className="bg-white border border-slate-200 rounded-lg p-6 shadow-xs text-center">
          <p className="text-sm font-medium text-slate-600">Cargando tarea...</p>
        </div>
      </Activity>

      <Activity mode={!loading && error ? "visible" : "hidden"}>
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 shadow-xs">
          <p className="text-sm text-red-700 font-medium">{error}</p>
        </div>
      </Activity>

      <Activity mode={!loading && !error && task ? "visible" : "hidden"}>
        <div className="space-y-3 bg-white border border-slate-200 rounded-xl p-3 sm:p-4 shadow-xs">
          {/* Barra superior de navegación y títulos */}
          <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-blue-600 bg-blue-50 px-2 py-0.5 rounded">
                  Orden #{normalizeValue(order?.code, "N/A")}
                </span>
                <span className="text-xs font-semibold text-slate-500">
                  Tarea #{(taskIndex ?? 0) + 1}
                </span>
              </div>
              <h1 className="text-base font-bold text-slate-900 mt-1 leading-snug">
                {normalizeValue(order?.info?.['N Unidad'], "Sin descripción")}
              </h1>
              <h2 className="text-base font-bold text-slate-900 mt-1 leading-snug">
                {normalizeValue(task?.Descripcion, "Sin descripción")}
              </h2>
            </div>
            <button
              type="button"
              className="btn btn-outline btn-xs px-2.5 py-1 text-xs shrink-0"
              onClick={handleBack}
            >
              Volver
            </button>
          </div>

          {/* Badges de estado compactos */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700">
              Taller: <strong>{normalizeValue(task?.Taller, "-")}</strong>
            </span>
            <span className="rounded-md border border-blue-100 bg-blue-50 px-2 py-1 text-blue-700">
              Hs Est: <strong>{normalizeValue(task?.["Hs Estim"], "-")}</strong>
            </span>
            <span className="rounded-md border border-indigo-100 bg-indigo-50 px-2 py-1 text-indigo-700">
              Estado: <strong>{statusLabel}</strong>
            </span>
          </div>

          {/* Especificaciones de la tarea en cuadrícula compacta de 2 columnas */}
          <section className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 text-xs">
            <div className="flex justify-between items-baseline py-0.5 border-b border-slate-100">
              <span className="font-medium text-slate-500 truncate mr-1">Tarea Std:</span>
              <span className="font-semibold text-slate-800 text-right truncate">
                {normalizeValue(task?.["Tarea Standard"])}
              </span>
            </div>
            <div className="flex justify-between items-baseline py-0.5 border-b border-slate-100">
              <span className="font-medium text-slate-500 truncate mr-1">Sec. Oper.:</span>
              <span className="font-semibold text-slate-800 text-right truncate">
                {normalizeValue(task?.["Numero sec oper"])}
              </span>
            </div>
            <div className="col-span-2 flex justify-between items-baseline pt-1">
              <span className="font-medium text-slate-500">Valor esperado:</span>
              <span className="font-semibold text-slate-900 text-right">
                {normalizeValue(task?.["Valor esperado"])}
              </span>
            </div>
          </section>

          {/* Observaciones cruzadas en tarjetas compactas */}
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg border border-slate-200 bg-white p-2">
              <span className="font-bold text-slate-600 block text-[11px] uppercase tracking-wide">
                Obs. Supervisor
              </span>
              <p className="mt-1 text-slate-800 leading-relaxed max-h-16 overflow-y-auto">
                {normalizeValue(task?.obs_assigned_by, "Sin observaciones")}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2">
              <span className="font-bold text-slate-600 block text-[11px] uppercase tracking-wide">
                Obs. Mantenedor
              </span>
              <p className="mt-1 text-slate-800 leading-relaxed max-h-16 overflow-y-auto">
                {normalizeValue(task?.obs_assigned_to, "Sin observaciones")}
              </p>
            </div>
          </section>

          {/* Sección Anexo Obligatorio (Optimizada para pantalla vertical) */}
          <section className="rounded-lg border border-amber-300 bg-amber-50/50 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-[10px] text-white">
                  !
                </span>
                <span>Anexo y Protocolo de Seguridad</span>
              </div>
              {annex ? (
                <button
                  type="button"
                  className="text-xs text-blue-700 font-semibold underline"
                  onClick={() => setShowFullAnnex(!showFullAnnex)}
                >
                  {showFullAnnex ? "Ocultar documento" : "Ver documento completo"}
                </button>
              ) : null}
            </div>

            <div
              className={`rounded border border-slate-200 bg-white p-2.5 text-xs text-slate-800 transition-all ${showFullAnnex ? "max-h-60 overflow-y-auto" : "max-h-20 overflow-hidden relative"
                }`}
            >
              <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed">
                {normalizeValue(annex, "No hay anexos asociados a esta tarea.")}
              </pre>
              {!showFullAnnex && annex && (
                <div
                  className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-white to-transparent cursor-pointer"
                  onClick={() => setShowFullAnnex(true)}
                />
              )}
            </div>

            <label className="flex items-center gap-2 cursor-pointer pt-0.5 select-none">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                checked={form.checkbox}
                onChange={(event) => handleCheckboxChange(event.target.checked)}
                disabled={isFinalizing}
              />
              <span className="text-xs font-bold text-slate-800">
                {annex
                  ? "Certifico haber leído y comprendido el protocolo de la tarea"
                  : "Revisé que esta tarea no trae anexo de seguridad"}
              </span>
            </label>
          </section>

          {/* Formulario de Cierre de Tarea */}
          <section className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                Registro de Ejecución
              </h2>
              {isTaskCompleted && (
                <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded">
                  ✓ Tarea completada
                </span>
              )}
            </div>

            {finalizeError && (
              <div className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">
                {finalizeError}
              </div>
            )}
            {finalizeSuccess && (
              <div className="rounded border border-emerald-200 bg-emerald-50 p-2 text-xs text-emerald-700">
                Tarea finalizada correctamente.
              </div>
            )}

            {!form.checkbox ? (
              <div className="text-center py-2 text-xs text-slate-500">
                {annex
                  ? "Debes confirmar la lectura del anexo arriba para habilitar el formulario."
                  : "Marca la casilla de arriba para habilitar el formulario."}
              </div>
            ) : (
              <div className="space-y-3">
                {/* Cuadrícula de Mediciones */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-lg border border-emerald-200 bg-emerald-50/40 p-2.5">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="medicion"
                      className="text-xs font-bold text-slate-700"
                    >
                      Medición *
                    </label>
                    <select
                      name="medicion"
                      id="medicion"
                      value={form.medicion}
                      onChange={(event) => handleChange("medicion", event.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs min-h-[38px] focus:outline-none focus:ring-1 focus:ring-blue-500"
                      disabled={isFinalizing}
                    >
                      <option value="0">Seleccionar...</option>
                      <option value="1">Sí</option>
                      <option value="2">No</option>
                      <option value="3">No aplica</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-medium text-slate-600">
                      Rango desde
                    </label>
                    <input
                      type="text"
                      value={form.rangoDesde}
                      onChange={(event) => handleChange("rangoDesde", event.target.value)}
                      placeholder="Desde"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs min-h-[38px] focus:outline-none focus:ring-1 focus:ring-blue-500"
                      disabled={isFinalizing}
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-medium text-slate-600">
                      Rango hasta
                    </label>
                    <input
                      type="text"
                      value={form.rangoHasta}
                      onChange={(event) => handleChange("rangoHasta", event.target.value)}
                      placeholder="Hasta"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs min-h-[38px] focus:outline-none focus:ring-1 focus:ring-blue-500"
                      disabled={isFinalizing}
                    />
                  </div>
                </div>

                {/* Observaciones del mantenedor */}
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="SaveObs"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Observaciones del mantenedor
                  </label>
                  <textarea
                    id="SaveObs"
                    value={form.obs}
                    onChange={(event) => handleChange("obs", event.target.value)}
                    placeholder="Escriba sus observaciones sobre la ejecución..."
                    className="w-full rounded border border-slate-300 bg-white p-2 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
                    rows={2}
                    disabled={isFinalizing}
                  />
                </div>

                {/* Botón principal de guardado */}
                <div className="pt-1">
                  <button
                    type="button"
                    className="btn btn-primary w-full min-h-[42px] font-bold text-xs shadow-xs"
                    onClick={handleFinalizar}
                    disabled={!canFinalize}
                  >
                    {isFinalizing
                      ? "Guardando cambios..."
                      : isTaskCompleted
                        ? "Actualizar tarea"
                        : "Finalizar tarea"}
                  </button>
                </div>
              </div>
            )}

            {order?.info?.checkListDict && (
              <div className="pt-2 text-center">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-[11px] font-medium text-slate-600">
                  <span className="text-emerald-600 font-bold">✓</span> Checklist diario adjunto a la orden
                </span>
              </div>
            )}
          </section>
        </div>
      </Activity>
    </div>
  );
}