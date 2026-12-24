/** Reglas de personas, roles y especialidades que no necesitan el servidor. */
export {
  AREAS,
  MAINTENANCE,
  MIN_PASSWORD_LENGTH,
  PRODUCTION,
  canSeeMachine,
  createTemporaryPassword,
  getArea,
  getDefaultSpeciality,
  getMachineLimit,
  getPasswordRules,
  isInTeam,
  isSpecialityOf,
  lacksMachines,
} from "./people";
export {
  findSpecialityId,
  getPdfCode,
  getSpecialities,
  getSpeciality,
  getSpecialityName,
  normalizeSpeciality,
  useSpecialities,
} from "./specialities";
export { BUILT_IN_ROLES, VIEWS } from "./views";
