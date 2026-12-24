/** Máquinas y servicios de la planta, y cómo se reconocen en el código de una unidad. */
export const MACHINES = {
  KBA: "KBA",
  COR: "CORRUGADORA",
  ISW: "ISOWA",
  ET: "ETERNA",
  LAM: "LAMINADORA",
  NT: "MARTIN",
  W1: "WARD",
};

export const SERVICES = {
  SC: "SERVICIOS",
  GRS: "GRUAS",
  DP: "PLANTA",
  EXP: "EXPEDICION",
  TM: "TALLER",
  EDI: "EDIFICIO",
};

export const getMachineLabel = (key) =>
  MACHINES[key] || SERVICES[key] || (key === "OTRAS" ? "Otras" : key);

const regexMachine = /^(?<code>\w+)\s(?<name>[\w-]+)(\s-\s(?<desc>.+))?$/;

/**
 * Parsea el código de unidad (N Unidad) en sus partes componentes:
 * machineCode (ej: "01"), machineName (ej: "KBA" o "FL" o "SC"), machineDesc (ej: "LINEA MARTIN NT")
 */
export const parseMachineCode = (nUnidad) => {
  if (!nUnidad || typeof nUnidad !== "string") {
    return { machineCode: "", machineName: "", machineDesc: "" };
  }
  const match = nUnidad.match(regexMachine);
  if (match && match.groups) {
    return {
      machineCode: match.groups.code || "",
      machineName: match.groups.name || "",
      machineDesc: match.groups.desc || "",
    };
  }
  const upper = nUnidad.toUpperCase();
  for (const [code, val] of Object.entries(MACHINES)) {
    if (upper.includes(val) || upper.startsWith(code)) {
      return { machineCode: code, machineName: code, machineDesc: nUnidad };
    }
  }
  for (const [code, val] of Object.entries(SERVICES)) {
    if (upper.includes(val) || upper.startsWith(code)) {
      return { machineCode: code, machineName: code, machineDesc: nUnidad };
    }
  }
  const parts = nUnidad.split(/[\s-]+/);
  const first = parts[0] || "OTRO";
  return { machineCode: first, machineName: first, machineDesc: nUnidad };
};
