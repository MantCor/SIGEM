/**
 * Una planta inventada y pequeña, con al menos un caso de cada situación que la
 * página trata distinto. La usan las pruebas de tests/comportamiento.
 */
import { crearOrden } from "./ordenesFicticias.mjs";

/** Todas esas pruebas ocurren en este momento. */
export const AHORA = new Date("2026-12-24T12:00:00-03:00");

export const PERSONAS = [
  { code: 100, name: "Admin Demo", role: "admin" },
  { code: 101, name: "Supervisor Eléctrico", role: "supervisor", speciality: 1 },
  { code: 102, name: "Supervisora Mecánica", role: "supervisor", speciality: 2 },
  { code: 103, name: "Supervisor Autónomo", role: "supervisor", speciality: 3, machines: ["KBA", "ISW"] },
  { code: 104, name: "Consulta Métricas", role: "metricas" },
  { code: 105, name: "Autónomo Sin Máquinas", role: "supervisor", speciality: 3 },
  { code: 201, name: "Eléctrica Uno", role: "mantenedor", speciality: 1 },
  { code: 202, name: "Eléctrico Dos", role: "mantenedor", speciality: 1 },
  { code: 203, name: "Mecánica Tres", role: "mantenedor", speciality: 2 },
  { code: 205, name: "Autónomo KBA", role: "mantenedor", speciality: 3, machines: ["KBA"] },
  { code: 206, name: "Autónoma ISOWA", role: "mantenedor", speciality: 3, machines: ["ISW", "NT"] },
  { code: 207, name: "Eléctrico Inactivo", role: "mantenedor", speciality: 1, state: false },
].map((persona) => ({
  id: `00000000-0000-4000-8000-${String(persona.code).padStart(12, "0")}`,
  speciality: null,
  state: true,
  machines: null,
  area: persona.speciality === 3 ? "produccion" : persona.speciality ? "mantenimiento" : null,
  clave_temporal: false,
  ...persona,
}));

const UNIDAD = {
  KBA: "01 KBA - ALIMENTADOR",
  ISW: "06 ISW - SECADOR",
  NT: "09 FL - LINEA MARTIN NT",
  GRS: "10 GRS - GRUA HORQUILLA",
};
const ESPECIALIDAD = {
  1: "ELP ELECTRICO DE PLANTA",
  2: "MEP MECANICO DE PLANTA",
  3: "AUT AUTONOMO",
};
const nombreDe = (code) => PERSONAS.find((persona) => persona.code === code)?.name ?? null;
const RESPONSABLE = [
  "asignado_a_code", "asignado_a_name", "asignado_por_code", "asignado_por_name", "Fecha_Asignada",
  "fecha_asignacion", "historial_asignaciones", "accion",
];

function orden(code, tipo, { esp, maquina, persona, dia, inicio = "22/12/26", frec = 7, info = {}, hechas }) {
  const base = crearOrden(code, tipo, code, AHORA);
  for (const campo of RESPONSABLE) delete base.info[campo];
  if (persona) {
    const asignacion = {
      asignado_a_code: persona,
      asignado_a_name: nombreDe(persona),
      asignado_por_code: 100 + esp,
      asignado_por_name: nombreDe(100 + esp),
      fecha_asignacion: dia,
    };
    Object.assign(base.info, asignacion, {
      Fecha_Asignada: dia,
      historial_asignaciones: [{ ...asignacion, timestamp: "2026-12-20T12:00:00.000Z" }],
    });
  }
  Object.assign(base.info, {
    "N Unidad": UNIDAD[maquina],
    Especialidad: ESPECIALIDAD[esp],
    Especialidad_id: esp,
    "F inicial": inicio,
    "Frec. Dias": frec,
    ...info,
  });
  if (hechas !== undefined) {
    base.info.status = 1;
    base.tasks.data = base.tasks.data.map((tarea, i) =>
      i < hechas ? { ...tarea, status: 2, init_task: "2026-12-24T08:00:00.000-03:00", end_task: "2026-12-24T08:30:00.000-03:00" }
        : i === hechas ? { ...tarea, status: 1, init_task: "2026-12-24T09:00:00.000-03:00" } : tarea,
    );
  }
  return base;
}

const HOY = "24/12/2026";
const EN_3_DIAS = "27/12/2026";

export const crearPlanta = () => [
  // Eléctricas
  orden(1, "abierta", { esp: 1, maquina: "KBA" }),
  orden(2, "abierta", { esp: 1, maquina: "ISW", frec: 30 }),
  orden(3, "abierta", { esp: 1, maquina: "KBA", persona: 201, dia: HOY }),
  orden(4, "abierta", { esp: 1, maquina: "NT", persona: 201, dia: EN_3_DIAS, hechas: 2 }),
  orden(5, "abierta", { esp: 1, maquina: "GRS", persona: 202, dia: HOY, hechas: 8 }),
  // Asignada y con el plazo pasado: al leerla queda vencida
  orden(6, "abierta", { esp: 1, maquina: "ISW", persona: 201, dia: "01/12/2026", inicio: "01/12/26" }),
  // Con el plazo pasado y sin nadie: no se marca
  orden(7, "abierta", { esp: 1, maquina: "KBA", inicio: "01/11/26" }),
  orden(8, "sinChecklist", { esp: 1, maquina: "KBA", persona: 201, dia: "23/12/2026", info: { fecha_fin: "2026-12-23T15:00:00.000-03:00" } }),
  orden(9, "espera", { esp: 1, maquina: "ISW", persona: 201, dia: "22/12/2026" }),
  orden(10, "pendiente", { esp: 1, maquina: "KBA", persona: 202, dia: "21/12/2026" }),
  orden(11, "aprobada", { esp: 1, maquina: "NT", persona: 202, dia: "20/12/2026" }),
  orden(12, "anulada", { esp: 1, maquina: "KBA", persona: 201, dia: HOY, info: { obs_anulada: ["NO MANTENCION", ""] } }),
  orden(13, "vencida", { esp: 1, maquina: "ISW", persona: 202, dia: "02/12/2026", inicio: "01/12/26" }),
  // Completada hace más de una semana, sin checklist: ya no se le pide al mantenedor
  orden(14, "sinChecklist", { esp: 1, maquina: "KBA", persona: 201, dia: "01/12/2026", info: { fecha_fin: "2026-12-02T15:00:00.000-03:00" } }),
  // Mecánicas
  orden(20, "abierta", { esp: 2, maquina: "KBA" }),
  orden(21, "abierta", { esp: 2, maquina: "ISW", persona: 203, dia: HOY, frec: 90 }),
  orden(22, "pendiente", { esp: 2, maquina: "GRS", persona: 203, dia: "20/12/2026" }),
  orden(23, "anulada", { esp: 2, maquina: "NT" }),
  // Autónomas: cada persona ve solo las de sus máquinas
  orden(30, "abierta", { esp: 3, maquina: "KBA", frec: 1, inicio: "23/12/26" }),
  orden(31, "abierta", { esp: 3, maquina: "ISW" }),
  orden(32, "abierta", { esp: 3, maquina: "NT" }),
  orden(33, "abierta", { esp: 3, maquina: "KBA", persona: 205, dia: HOY }),
  orden(34, "sinChecklist", { esp: 3, maquina: "ISW", persona: 206, dia: "23/12/2026", info: { fecha_fin: "2026-12-23T10:00:00.000-03:00" } }),
  // Con una especialidad que la página no conoce
  { ...orden(40, "abierta", { esp: 1, maquina: "KBA" }), info: { ...crearOrden(40, "abierta", 40, AHORA).info, asignado_a_code: null, asignado_a_name: null, Fecha_Asignada: null, fecha_asignacion: null, historial_asignaciones: [], Especialidad: "INS INSTRUMENTISTA", Especialidad_id: null } },
];
