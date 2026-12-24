/** Personas: área, máquinas asociadas, equipo y contraseña temporal. */

const ELECTRICAL = 1;
const MECHANICAL = 2;
const AUTONOMOUS = 3;

export const MAINTENANCE = "mantenimiento";
export const PRODUCTION = "produccion";
export const AREAS = [
  { id: MAINTENANCE, name: "Mantenimiento" },
  { id: PRODUCTION, name: "Producción" },
];

/** Área de una persona. Las pautas autónomas las hace la gente de Producción. */
export const getArea = (user) =>
  Number(user?.speciality) === AUTONOMOUS ? PRODUCTION : user?.area || MAINTENANCE;

/** Las especialidades que crea el administrador sirven en las dos áreas. */
export const isSpecialityOf = (id, area) => {
  if ([ELECTRICAL, MECHANICAL].includes(Number(id))) return area === MAINTENANCE;
  return Number(id) !== AUTONOMOUS || area === PRODUCTION;
};

/** Especialidad que se propone al elegir el área. */
export const getDefaultSpeciality = (area) => (area === PRODUCTION ? String(AUTONOMOUS) : "");

/**
 * Máquinas a las que se limita lo que ve una persona, o undefined si no tiene
 * límite: en Mantenimiento atienden todas, y un servidor sin actualizar no
 * guarda las máquinas.
 */
export const getMachineLimit = (user) =>
  ["supervisor", "mantenedor"].includes(user?.role) &&
  getArea(user) === PRODUCTION &&
  user.machines !== undefined
    ? user.machines ?? []
    : undefined;

export const canSeeMachine = (user, machine) => getMachineLimit(user)?.includes(machine) ?? true;

/** Si le falta la máquina no puede ver nada: hay que explicárselo. */
export const lacksMachines = (user) => getMachineLimit(user)?.length === 0;

/** Equipo de quien supervisa: su especialidad y, si ambos tienen límite, alguna máquina en común. */
export const isInTeam = (person, supervisor) => {
  const own = getMachineLimit(supervisor);
  const theirs = getMachineLimit(person);
  return (
    Number(person?.speciality) === Number(supervisor?.speciality) &&
    (!own || !theirs || own.some((machine) => theirs.includes(machine)))
  );
};

const WORDS = [
  "Bobina", "Carton", "Equipo", "Molino", "Planta", "Papel", "Rodillo", "Tablero",
  "Motor", "Cadena", "Prensa", "Taller", "Turbina", "Valvula", "Correa", "Sensor",
];

export const createTemporaryPassword = () => {
  const [word, number] = crypto.getRandomValues(new Uint32Array(2));
  return `${WORDS[word % WORDS.length]}-${1000 + (number % 9000)}`;
};

export const MIN_PASSWORD_LENGTH = 8;

/** Requisitos de la contraseña propia: [texto, se cumple]. */
export const getPasswordRules = (password) => [
  [`Al menos ${MIN_PASSWORD_LENGTH} caracteres`, password.length >= MIN_PASSWORD_LENGTH],
  ["Una letra y un número", /\p{L}/u.test(password) && /\d/.test(password)],
];
