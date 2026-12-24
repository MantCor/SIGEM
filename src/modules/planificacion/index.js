import { lazy } from "react";

export { RequestsProvider, useRequests } from "./RequestsContext";
export { assertMachineCells, listMachinePlan, saveMachinePlan } from "./machinePlan";
export { cellKey, countPlanned, getMachineStates, splitCellKey } from "./maintenancePlan";
export { planOrders, releaseAllAssignedOrders } from "./planOrders";
export { getOrderRequest, requestOrderChange, withdrawOrderRequest } from "./requests";
export { useMachinePlan } from "./useMachinePlan";

/** Pantalla del plan: la usan Métricas y Supervisión. */
export const Planificado = lazy(() => import("./Planificado"));
