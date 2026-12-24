/** Reglas de las órdenes que no necesitan el servidor ni la pantalla. */
export { getOrderExpirationDetails, isAssigned, isOrderExpired } from "./expiration";
export {
  extractOrderFechaFin,
  extractOrderWeek,
  extractOrderWeekInfo,
  formatExecutionDate,
  getAvailableUnits,
  getISOWeekAndYear,
  getOrderAnnexes,
  getOrderAssignmentInfo,
  getOrderAssignments,
  getOrderUnidad,
  isOrderChecklistEmpty,
  isOrderCompletedWithoutChecklist,
  isOrderExecutionDateToday,
  matchesMachine,
  matchesSearchTerm,
  matchesService,
  matchesUnit,
  parseAnyOrderDate,
  parseISODateString,
} from "./orderFilters";
export {
  getFrequency,
  getMachineKey,
  getPlanISO,
  getPlannedISO,
  getSpecialityId,
  getStatus,
  getTitle,
  hasStarted,
  isAssignedOrder,
  isExtra,
  listMachineKeys,
  sumHours,
} from "./orderInfo";
export { calculateOrderStatus } from "./orderPatch";
