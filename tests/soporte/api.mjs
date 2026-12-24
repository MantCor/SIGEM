/**
 * Lo que la página puede pedir o guardar, junto y con sus nombres de siempre. Las
 * pruebas de comportamiento lo usan sin importarles en qué archivo vive cada cosa.
 */
import "@/apps"; // Como en la página: deja registrado cómo se envía cada cambio pendiente.

export * from "@/core/data";
export * from "@/core/people";
export { getUser } from "@/core/people/users";
export * from "@/modules/ordenes";
export * from "@/modules/planificacion";
export * from "@/modules/planificacion/machinePlan";
export * from "@/modules/planificacion/planOrders";
export * from "@/modules/planificacion/requests";
export * from "@/modules/revision";
export * from "@/apps/administracion/backup";
export { saveSpeciality } from "@/apps/administracion/saveSpeciality";
