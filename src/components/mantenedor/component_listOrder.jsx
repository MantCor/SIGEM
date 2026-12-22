import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router";
import { unstable_Activity, Activity as ActivityStable } from "react";
import { startOrderTask } from "@/utils/APIdb";

let Activity = ActivityStable ?? unstable_Activity;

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
    <div>
      {localOrders.map((order) => {
        // PARCHE CRUCIAL 1: Extraemos las variables desde order.info con alternativas tolerantes
        const description =
          order.description ||
          order.info?.["Descripcion"] ||
          order.info?.["descripcion"] ||
          "Sin Descripción";
        const unidad =
          order.unidad ||
          order.info?.["Unidad"] ||
          order.info?.["unidad"] ||
          "N/A";

        return (
          <div
            key={order.code}
            className={`border mb-5 rounded-lg shadow ${order.isNearDue
                ? "border-red-500 ring-1 ring-red-300 bg-red-50"
                : "border-gray-200"
              }`}
          >
            <div className="space-x-reverse flex justify-between items-center top-0">
              <span className="border rounded-tl-md rounded-br-md px-1 py-1 text-sm font-mono font-semibold">
                {order.code}
              </span>
              <span className="border rounded-tr-md rounded-bl-md px-1 py-1 text-sm font-mono font-semibold">
                {(order.tasks?.data
                  ? order.tasks.data.filter((task) => Number(task.status) === 2)
                    .length
                  : 0) +
                  "/" +
                  (order.tasks?.Tasks_N || order.tasks?.data?.length || 0)}
              </span>
            </div>

            {/* PARCHE CRUCIAL 2: Renderizamos los valores extraídos correctamente */}
            <div className="flex justify-between flex-col">
              <span className="mb-2 px-2 font-semibold text-lg text-gray-700">
                Descripción: {description}
              </span>
              <span className="mb-2 px-2 font-semibold text-lg text-gray-700">
                Unidad: {unidad}
              </span>
              <span className="mb-2 px-2 font-semibold text-md text-gray-700">
                <p>
                  Frec. Días:{" "}
                  {order.info?.["Frec. Dias"] ||
                    order.info?.["FrecDias"] ||
                    "N/D"}{" "}
                  | Próximo Venc.:{" "}
                  {order.info?.["Proximo Venc."]}
                </p>
              </span>
            </div>

            <div className="relative flex justify-between items-center border-b border-gray-500 rounded-b-md">
              <button
                className="m-0 px-2 py-2 bg-blue-600 text-white hover:bg-blue-700 cursor-pointer rounded-tr-md rounded-bl-md"
                onClick={() => selectTask(order.code)}
              >
                Tareas |{" "}
                {order.tasks?.data?.length > 0
                  ? [
                    ...new Set(
                      order.tasks.data
                        .map((task) => task.Taller)
                        .filter((taller) => taller),
                    ),
                  ].join("- ")
                  : "N/A"}
              </button>
              <button
                className="m-0 px-2 py-2 bg-blue-600 text-white hover:bg-blue-700 cursor-pointer rounded-t-md"
                onClick={() => handleViewOrder(order)}
              >
                VER ORDEN COMPLETA
              </button>

              <button
                className="m-0 px-2 py-2 bg-blue-600 text-white hover:bg-blue-700 cursor-pointer rounded-tl-md rounded-br-md"
                onClick={() => selectProtocol(order.code)}
              >
                Anexos: {order.protocolos?.length || 0}
              </button>
            </div>
            <Activity
              mode={
                hiddenTasks && actualOrder == order.code ? "visible" : "hidden"
              }
            >
              <div>
                {taskActionError && actualOrder == order.code && hiddenTasks ? (
                  <div className="mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-1 text-sm text-red-700">
                    {taskActionError}
                  </div>
                ) : null}
                <ul className="px-2 list-inside">
                  {order.tasks?.data?.map((task, index) => (
                    <li
                      key={index}
                      className="flex justify-between border-b border-gray-300 py-1"
                    >
                      <span>{task.Descripcion || task.descripcion}</span>
                      <div>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm min-w-[7rem] justify-center"
                          onClick={() => handleTaskAction(order, task, index)}
                          disabled={
                            (taskPending.orderCode === order.code &&
                              taskPending.index === index) ||
                            Number(task?.status) === 3
                          }
                        >
                          {getTaskActionLabel(task)}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </Activity>
            <Activity
              mode={
                hiddenProtocolos && actualOrder == order.code
                  ? "visible"
                  : "hidden"
              }
            >
              <div>
                {(order.protocolos?.length || 0) > 1 ? (
                  <select
                    className="m-2 p-2 border rounded w-1/2 justify-center text-center align-middle relative left-1/2 -translate-x-1/2"
                    value={selectedProtocolIndex}
                    onChange={(e) =>
                      setSelectedProtocolIndex(Number(e.target.value))
                    }
                  >
                    {order.protocolos.map((protocolo, index) => (
                      <option key={index} value={index}>
                        Anexo {index + 1}
                      </option>
                    ))}
                  </select>
                ) : null}

                <div className="bg-gray-50 p-4 rounded-md mt-2 border ">
                  <pre className="whitespace-pre-wrap text-sm font-mono text-gray-800">
                    {(order.protocolos?.length || 0) > 0
                      ? order.protocolos[selectedProtocolIndex]
                      : "No hay protocolos de seguridad definidos para esta orden."}
                  </pre>
                </div>
              </div>
            </Activity>
          </div>
        );
      })}
    </div>
  );
}
