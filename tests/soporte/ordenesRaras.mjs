/**
 * Órdenes con datos incompletos, mal escritos o con formatos antiguos. Se arman
 * combinando variantes de cada campo, para comparar las reglas de la app con las
 * del servidor justo donde es más fácil que difieran.
 */
import { formatChileISODate } from "@/shared/timezone";

const HOY = formatChileISODate();
const respuestas = (...estados) => estados.map((estado, i) => ({ item: i + 1, estado, obs: "" }));
const firma = (valor) => ({ nombre: "Alguien", firma: valor, fecha: HOY });

const VARIANTES = {
  status: [2, 2, 2, 2, 3, 4, "2", "3", "4", 0, 1, null],
  checkListDict: [
    undefined, null, {}, [], "", "{}", "[]", " ", "no es json", "null", 5,
    { answers: [] }, { answers: null }, { answers: "x" }, '{"answers":[]}', '{"answers":[1]}', '{"a":1}',
    { supervisor: firma("101") },
    { supervisor: firma("101"), admin: firma("100") },
    { admin: firma("100") },
    { answers: respuestas("SI", "SI") },
    { answers: respuestas("SI", " ") },
    { answers: respuestas("SI", null) },
    { answers: respuestas("SI", 1) },
    { answers: [null] },
    { answers: respuestas("SI"), supervisor: firma("101") },
    { answers: respuestas("SI"), supervisor: firma(101) },
    { answers: respuestas("SI"), supervisor: firma("  ") },
    { answers: respuestas("SI"), supervisor: "101" },
    { answers: respuestas("si", "no"), supervisor: firma("101") },
    { answers: [{ item: 1, estado: "SI", obs: "Ruido" }], supervisor: firma("101") },
    { answers: respuestas("SI"), supervisor: firma("101"), otrasObservaciones: "Revisar" },
    { answers: respuestas("SI"), supervisor: firma("101"), otrasObservaciones: "  " },
    { answers: respuestas("SI"), supervisor: firma("101"), admin: firma("100") },
    { answers: respuestas("SI"), supervisor: firma("101"), administrador: firma("100") },
    { answers: respuestas("SI"), supervisor: firma("101"), admin: {}, administrador: firma("100") },
    { answers: respuestas("SI"), supervisor: firma("101"), admin: "", administrador: firma("100") },
    { answers: respuestas("SI"), supervisor: firma("101"), admin: { firma: "", observaciones: "Falta algo" } },
    { answers: respuestas("SI"), supervisor: firma("101"), admin: { firma: null, observaciones: "" } },
  ],
  tasks: [
    { data: [{ status: 2 }, { status: "2" }] },
    { data: [{ status: 2 }, { status: 2, Descripcion: "Medir", obs_assigned_to: "Quedó pendiente" }] },
    { data: [{ status: 2, obs_assigned_to: "  " }] },
    { data: [{ status: 2 }, { status: 2 }, { status: 2 }] },
    { data: [{ status: 2 }, { status: 1 }] },
    { data: [{ status: 2 }, {}] },
    { data: [] },
    {},
    null,
    [],
  ],
  revision_admin: [undefined, undefined, null, {}, firma("100"), firma(100), firma(" "), "100"],
  observaciones: [undefined, undefined, undefined, "", "  ", "Con observación", 5, null],
  obs_anulada: [undefined, undefined, undefined, "", [], [""], [null], ["", ""], ["FALTA", "detalle"], "Texto", false, 0, 7, {}],
  "N Unidad": [
    "01 KBA - ALIMENTADOR", "09 FL - LINEA MARTIN NT", "09 FL - LINEA CORRUGADORA", "02 COR", "ISOWA sin código",
    "TALLER central", "Ñandú - máquina", "10 GRS - GRÚA", "05  W1 - DOBLE", "03 LAM-2 - CABEZAL", "", null, undefined,
  ],
  Unidad: [undefined, undefined, "04 NT - SOLO UNIDAD", ""],
  Especialidad_id: [1, 2, "1", "2", null, undefined],
  "F inicial": [
    "01/12/25", "1/1/2026", "31-12-24", "2025-06-15", "2025/6/5", "2026-01-01T03:00:00Z", "31/02/26", "29/12/25",
    "", null, undefined, "sin fecha", " 15/03/26",
  ],
  F_inicial: [undefined, "15/07/25"],
  fecha_fin: [undefined, "", null, HOY, `${HOY}T10:00:00-03:00`, "2026-02-03T23:59:00Z", "03/02/26", "3-2-2026", "pendiente"],
  "F Real": [undefined, undefined, "10/10/25", HOY],
  Descripcion: ["CAMBIO DE CORREA", "Lubricación ÁREA húmeda", "", undefined, null],
  descripcion: [undefined, "descripción antigua"],
  "Kit de Tareas": [undefined, "KIT 100", "", null],
  asignado_a_name: [undefined, "Persona Uno", null, ""],
  asignado_a_code: [undefined, 201, "203", 0, null],
  historial_asignaciones: [
    undefined, [], null,
    [{ asignado_a_code: 201, asignado_a_name: "Primera" }, { asignado_a_code: 203, asignado_a_name: "Última" }],
    [{ asignado_a_code: 205 }],
    [{ asignado_a_code: 0, asignado_a_name: null }],
    [{ asignado_a_name: "" }],
  ],
  asignaciones: [undefined, [{ asignado_a_code: 207, asignado_a_name: "Heredada" }]],
};

export function crearOrdenesRaras(total) {
  let semilla = 20_261_222;
  const azar = (n) => {
    semilla = (semilla * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((semilla / 2_147_483_648) * n);
  };
  return Array.from({ length: total }, (_, i) => {
    const { tasks, ...info } = Object.fromEntries(
      Object.entries(VARIANTES).map(([campo, valores]) => [campo, valores[azar(valores.length)]]),
    );
    return { code: i + 1, info, tasks, protocolos: [], updated_at: new Date().toISOString() };
  });
}
