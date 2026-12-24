import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router";
import { unstable_Activity, Activity as ActivityStable } from "react";
import { getOrderRequest, startOrderTask } from "@/utils/APIdb";
import { getOrderAnnexes } from "@/utils/orderFilters";

let Activity = ActivityStable ?? unstable_Activity;

const TASK_STATUS = { 0: "Sin iniciar", 1: "En curso", 2: "Terminada", 3: "Anulada" };

export default function ListOrder({ orders: initialOrders }) {

  const navigate = useNavigate();

  // Sincronizamos las órdenes en un estado local para poder actualizar
  // la UI en caliente de forma instantánea al trabajar offline
  const [localOrders, setLocalOrders] = useState(initialOrders);
  const [hiddenTasks, setHiddenTasks] = useState(false);
  const [actualOrder, setActualOrder] = useState(null);
  const [hiddenProtocolos, setHiddenProtocolos] = useState(false);
  const [selectedProtocolIndex, setSelectedProtocolIndex] = useState(0);
  const [taskActionError, setTaskActionError] = useState(null);
  const [taskPending, setTaskPending] = useState({
    orderCode: null,
    index: null,
  });

  // Mantener el estado local sincronizado si el padre descarga nuevas órdenes
  useEffect(() => {
    setLocalOrders(initialOrders);
  }, [initialOrders]);

  if (!localOrders || localOrders.length === 0) return null;

  const selectTask = (orderCode) => {
    if (actualOrder == orderCode) {
      setHiddenTasks(!hiddenTasks);
      setHiddenProtocolos(false);
      setTaskActionError(null);
      setTaskPending({ orderCode: null, index: null });
      return;
    }
    setActualOrder(orderCode);
    setHiddenTasks(true);
    setHiddenProtocolos(false);
    setTaskActionError(null);
    setTaskPending({ orderCode: null, index: null });
  };

  const selectProtocol = (orderCode) => {
    setSelectedProtocolIndex(0);
    if (actualOrder == orderCode) {
      setHiddenProtocolos(!hiddenProtocolos);
      setHiddenTasks(false);
      setTaskActionError(null);
      setTaskPending({ orderCode: null, index: null });
      return;
    }
    setActualOrder(orderCode);
    setHiddenProtocolos(true);
    setHiddenTasks(false);
  };

  const handleViewOrder = (order) => {
    if (!order?.code) return;
    const payload = order.fullOrder ?? order;
    navigate(`/mantenedor/orden/${order.code}`, {
      state: { order: payload },
    });
  };

  const getTaskActionLabel = (task) => {
    const status = Number(task?.status);
    if (status === 2) return "Ver tarea";
    if (status === 1) return "Continuar";
    if (status === 3) return "Anulada";
    return "Iniciar";
  };

  const handleTaskAction = async (orderWrapper, task, index) => {
    if (!orderWrapper?.code) return;
    if (Number(task?.status) === 3) return;

    const hasStarted = Boolean(task?.init_task);
    const isCompleted = Number(task?.status) === 2;

    try {
      setTaskActionError(null);
      setTaskPending({ orderCode: orderWrapper.code, index });

      let payload = orderWrapper.fullOrder ?? orderWrapper;

      // Si la tarea no ha iniciado, disparamos la mutación híbrida
      if (!hasStarted && !isCompleted) {
        const { order: updatedOrder } = await startOrderTask(
          orderWrapper.code,
          index,
        );

        // Mapeamos el payload actualizado para la navegación
        payload = updatedOrder;

        // Actualizamos de forma reactiva e inmutable el estado local de la lista
        setLocalOrders((prevOrders) =>
          prevOrders.map((item) => {
            if (item.code !== orderWrapper.code) return item;

            const nextTasksData = Array.isArray(updatedOrder?.tasks?.data)
              ? updatedOrder.tasks.data
              : item.tasks.data;

            return {
              ...item,
              tasks: {
                ...item.tasks,
                data: nextTasksData,
                Tasks_N: updatedOrder?.tasks?.Tasks_N ?? item.tasks.Tasks_N,
              },
              info: updatedOrder?.info ?? item.info,
              fullOrder: updatedOrder,
            };
          }),
        );
      }

      // Viajamos a la vista de ejecución con la orden blindada
      navigate(`/mantenedor/orden/${orderWrapper.code}/tarea/${index}`, {
        state: { order: payload, taskIndex: index },
      });
    } catch (error) {
      console.error("Failed to start task", error);
      setTaskActionError(error?.message || "No se pudo iniciar la tarea. Inténtalo nuevamente.");
    } finally {
      setTaskPending({ orderCode: null, index: null });
    }
  };

  return (
    <ul className="mt-4 space-y-3">
      {localOrders.map((order) => {
        const info = order.info ?? {};
        const description =
          order.description || info["Descripcion"] || info["descripcion"] || "Sin descripción";
        const unidad = order.unidad || info["Unidad"] || info["unidad"] || "Sin unidad";
        const frequency = info["Frec. Dias"] || info["FrecDias"];
        const tasks = order.tasks?.data ?? [];
        const totalTasks = order.tasks?.Tasks_N || tasks.length;
        const doneTasks = tasks.filter((task) => Number(task.status) === 2).length;
        const annexes = getOrderAnnexes(order);
        const annexCount = annexes.length;
        const isCurrent = actualOrder == order.code;
        const showTasks = hiddenTasks && isCurrent;
        const showAnnexes = hiddenProtocolos && isCurrent;

        return (
          <li
            key={order.code}
            className={`card p-0 ${order.isNearDue ? "border-bad" : ""}`}
          >
            <div className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-2 font-semibold tabular-nums text-ink-2">
                  Orden {order.code}
                  {info.trabajo_extra ? (
                    <span className="tag bg-accent-soft text-accent-ink">Extra</span>
                  ) : null}
                  {getOrderRequest(order) ? (
                    <span className="tag bg-warn-soft text-warn-ink">Solicitud enviada</span>
                  ) : null}
                </span>
                <span
                  className={`tag text-sm ${
                    order.isNearDue ? "bg-bad-soft text-bad-ink" : "bg-hover text-ink-2"
                  }`}
                >
                  {info.trabajo_extra && !info["Proximo Venc."] ? (
                    `Para el ${info.Fecha_Asignada}`
                  ) : (
                    <>
                      {order.isNearDue ? "Vence pronto: " : "Vence: "}
                      {info["Proximo Venc."] || "sin fecha"}
                    </>
                  )}
                </span>
              </div>
              <h2 className="mt-2 text-lg leading-snug font-bold">{unidad}</h2>
              <p className="text-base leading-snug">{description}</p>

              <div className="mt-3 flex items-center gap-3 text-sm text-ink-2">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-hover" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-ok"
                    style={{ width: `${totalTasks ? (doneTasks / totalTasks) * 100 : 0}%` }}
                  />
                </div>
                <span className="tabular-nums">
                  {doneTasks} de {totalTasks} tareas
                </span>
                {frequency ? <span>Cada {frequency} días</span> : null}
              </div>

              <button
                type="button"
                className="btn btn-primary btn-lg mt-4 w-full"
                aria-expanded={showTasks}
                onClick={() => selectTask(order.code)}
              >
                {showTasks ? "Ocultar tareas" : "Ver tareas"}
              </button>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className="btn btn-lg px-2"
                  onClick={() => handleViewOrder(order)}
                >
                  Orden completa
                </button>
                <button
                  type="button"
                  className="btn btn-lg px-2"
                  aria-expanded={showAnnexes}
                  disabled={!annexCount}
                  onClick={() => selectProtocol(order.code)}
                >
                  {annexCount ? `Anexos (${annexCount})` : "Sin anexos"}
                </button>
              </div>
            </div>

            <Activity mode={showTasks ? "visible" : "hidden"}>
              <div className="border-t border-line">
                {taskActionError ? (
                  <p role="alert" className="m-4 rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad-ink">
                    {taskActionError}
                  </p>
                ) : null}
                <ol className="divide-y divide-line">
                  {tasks.map((task, index) => {
                    const status = Number(task?.status);
                    const isPending =
                      taskPending.orderCode === order.code && taskPending.index === index;
                    return (
                      <li key={index} className="flex items-center gap-3 px-4 py-3">
                        <span className="min-w-0 flex-1 text-base leading-snug">
                          {task.Descripcion || task.descripcion}
                          <span className="block text-sm text-ink-2">
                            {[TASK_STATUS[status] ?? TASK_STATUS[0], task.Taller]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                        <button
                          type="button"
                          className={`btn btn-lg min-w-28 px-3 ${status === 2 ? "" : "btn-primary"}`}
                          onClick={() => handleTaskAction(order, task, index)}
                          disabled={isPending || status === 3}
                        >
                          {isPending ? "Abriendo…" : getTaskActionLabel(task)}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </Activity>

            <Activity mode={showAnnexes ? "visible" : "hidden"}>
              <div className="space-y-3 border-t border-line p-4">
                {annexCount > 1 ? (
                  <select
                    aria-label="Anexo"
                    className="input min-h-12 w-full text-base"
                    value={selectedProtocolIndex}
                    onChange={(e) => setSelectedProtocolIndex(Number(e.target.value))}
                  >
                    {annexes.map((protocolo, index) => (
                      <option key={index} value={index}>
                        Anexo {index + 1} de {annexCount}
                      </option>
                    ))}
                  </select>
                ) : null}
                <p className="rounded-lg bg-sunken p-4 text-base whitespace-pre-wrap">
                  {annexCount
                    ? annexes[selectedProtocolIndex]
                    : "Esta orden no tiene anexos."}
                </p>
              </div>
            </Activity>
          </li>
        );
      })}
    </ul>
  );
}
