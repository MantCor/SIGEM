/**
 * Órdenes inventadas para pruebas. Tienen la forma y el peso de las reales
 * (unos 3,5 KB cada una), pero ningún dato proviene de la planta.
 */
const DIA = 86_400_000;
const dos = (n) => String(n).padStart(2, "0");
const iso = (fecha) => fecha.toISOString();
const latina = (fecha) =>
  `${dos(fecha.getUTCDate())}/${dos(fecha.getUTCMonth() + 1)}/${String(fecha.getUTCFullYear()).slice(-2)}`;

const UNIDADES = [
  "01 KBA - ALIMENTADOR",
  "02 COR - EMPALMADOR",
  "03 LAM - CABEZAL",
  "04 NT - TRANSPORTE",
  "05 W1 - TROQUEL",
  "06 ISW - SECADOR",
  "07 ET - PLEGADOR",
  "08 SC - COMPRESOR",
  "09 FL - LINEA MARTIN NT",
  "10 GRS - GRUA HORQUILLA",
];
const TRABAJOS = [
  "INSPECCION DE TABLERO",
  "CAMBIO DE RODAMIENTOS",
  "LUBRICACION GENERAL",
  "AJUSTE DE SENSORES",
  "REVISION DE CADENA",
];
const TAREAS = [
  "REVISAR CONEXIONES Y APRIETE DE BORNES",
  "MEDIR CONSUMO DE MOTOR PRINCIPAL",
  "LIMPIAR Y ROTULAR TABLERO",
];
const PERSONAS = {
  1: { supervisor: [101, "Supervisor Demo"], mantenedor: [201, "Mantenedor Uno"] },
  2: { supervisor: [102, "Supervisora Prueba"], mantenedor: [203, "Mantenedor Tres"] },
};

/** Reparto parecido al real: 8.474 cerradas de 9.368. */
export const REPARTO = [
  ["aprobada", 6900],
  ["pendiente", 120],
  ["espera", 280],
  ["sinChecklist", 100],
  ["anulada", 500],
  ["vencida", 574],
  ["abierta", 894],
];

const ESTADO = { anulada: 3, vencida: 4, abierta: 0 };

function crearChecklist(tipo, n, fecha, { supervisor }) {
  if (["sinChecklist", "anulada", "vencida", "abierta"].includes(tipo)) return {};
  const conObservacion = n % 5 === 0;
  return {
    meta: { fecha, tipo: "ORDEN", order_id: n },
    answers: [1, 2, 3, 4, 5, 6, 7].map((item) => ({
      item,
      estado: "SI",
      obs: conObservacion && item === 3 ? "Observación de prueba" : "",
    })),
    otrasObservaciones: "",
    ...(tipo !== "espera" && {
      supervisor: { nombre: supervisor[1], firma: String(supervisor[0]), fecha },
    }),
    ...(tipo === "aprobada" && {
      admin: { nombre: "Admin Demo", firma: "100", fecha, observaciones: null },
    }),
  };
}

export function crearOrden(code, tipo, n, hoy = new Date()) {
  const especialidad = (n % 2) + 1;
  const { supervisor, mantenedor } = PERSONAS[especialidad];
  const inicio = new Date(hoy.getTime() - (8 + (n % 420)) * DIA);
  const fin = new Date(inicio.getTime() + 5 * DIA);
  const hecha = ["aprobada", "pendiente", "espera", "sinChecklist"].includes(tipo);
  const unidad = UNIDADES[n % UNIDADES.length];
  const asignacion = {
    asignado_a_code: mantenedor[0],
    asignado_a_name: mantenedor[1],
    asignado_por_code: supervisor[0],
    asignado_por_name: supervisor[1],
    fecha_asignacion: iso(inicio),
    accion: "asignar",
  };
  return {
    code,
    info: {
      "Numero orden": String(code),
      Descripcion: `${TRABAJOS[n % TRABAJOS.length]} ${unidad.split(" - ")[1]}`,
      "N Unidad": unidad,
      Especialidad: especialidad === 1 ? "ELP ELECTRICO DE PLANTA" : "MEP MECANICO DE PLANTA",
      Especialidad_id: especialidad,
      "F inicial": latina(inicio),
      "Frec. Dias": [7, 15, 30, 90][n % 4],
      "Proximo Venc.": latina(fin),
      "Kit de Tareas": `KIT ${100 + (n % 5)}`,
      Planta: "PLANTA DEMO",
      Clase: "PREVENTIVO",
      Tipo: "PM",
      prioridad: (n % 3) + 1,
      h_estimadas: 4.5,
      status: hecha ? 2 : ESTADO[tipo],
      ...asignacion,
      Fecha_Asignada: iso(inicio).slice(0, 10),
      historial_asignaciones: [asignacion, { ...asignacion, accion: "reasignar" }],
      ...(hecha && { fecha_inicio: iso(inicio), fecha_fin: iso(fin), hs_reales: 1 + (n % 5) }),
      ...(tipo === "anulada" && { obs_anulada: ["FALTA REPUESTO", "Sin stock (demo)"] }),
      checkListDict: crearChecklist(tipo, n, iso(fin).slice(0, 10), { supervisor }),
    },
    tasks: {
      Tasks_N: 9,
      h_estimadas: 4.5,
      data: Array.from({ length: 9 }, (_, t) => ({
        Taller: especialidad === 1 ? "ELP" : "MEP",
        Descripcion: `${TAREAS[t % 3]} ${t + 1}`,
        "Hs Estim": 0.5,
        status: hecha ? 2 : 0,
        init_task: hecha ? iso(inicio) : null,
        end_task: hecha ? iso(fin) : null,
        completed_at: hecha ? iso(fin) : null,
        obs_assigned_to: "",
      })),
    },
    protocolos: ["T1 SEGURIDAD: BLOQUEAR EL EQUIPO", "T2 SEGURIDAD: USAR EPP DIELECTRICO"],
    created_at: iso(inicio),
    updated_at: iso(fin),
  };
}

/** Órdenes mezcladas, como en la base real: los tipos no quedan juntos por código. */
export function crearOrdenes(total = 9368, hoy = new Date()) {
  const suma = REPARTO.reduce((acc, [, cantidad]) => acc + cantidad, 0);
  const tipos = REPARTO.flatMap(([tipo, cantidad]) =>
    Array.from({ length: Math.round((cantidad * total) / suma) }, () => tipo),
  );
  // Paso primo con el total: recorre todas las posiciones una sola vez.
  let paso = 7919;
  const mcd = (a, b) => (b ? mcd(b, a % b) : a);
  while (mcd(paso, tipos.length) !== 1) paso += 2;
  return tipos.map((_, i) =>
    crearOrden(800_001 + i, tipos[(i * paso) % tipos.length], i, hoy),
  );
}

export const USUARIOS = [
  [100, "Admin Demo", "admin", null],
  [101, "Supervisor Demo", "supervisor", 1],
  [102, "Supervisora Prueba", "supervisor", 2],
  [201, "Mantenedor Uno", "mantenedor", 1],
  [203, "Mantenedor Tres", "mantenedor", 2],
].map(([code, name, role, speciality]) => ({
  id: `00000000-0000-4000-8000-${String(code).padStart(12, "0")}`,
  code,
  name,
  role,
  speciality,
  state: true,
}));
