/** Las reglas que no necesitan servidor, vengan del archivo que vengan. */
import apps from "@/apps";
import { getHome as getHomeAmong } from "@/core/shell/apps";

export * from "@/shared/dateRange";
export * from "@/shared/names";
export * from "@/shared/timezone";
export * from "@/core/people/people";
export * from "@/core/people/specialities";
export * from "@/core/people/views";
export * from "@/modules/ordenes/orderFilters";
export * from "@/modules/ordenes/orderPatch";
export * from "@/modules/indicadores/orderMetrics";
export * from "@/modules/revision/orderReview";
export * from "@/apps/supervision/assignableOrders";
export * from "@/apps/metricas/pdfFormat";
export * as plan from "./plan.mjs";
export * from "@/core/machines";

export const getHome = (role) => getHomeAmong(apps, role);
