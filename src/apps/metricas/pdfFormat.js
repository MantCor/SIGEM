/**
 * Contenido y formato del PDF de órdenes. Lo comparten la plantilla y los
 * paneles de edición, así lo que se ofrece editar es exactamente lo que se imprime.
 */
import { STATUS_INFO, hasSupervisorApproval } from "@/modules/indicadores/rules";
import { getOrderAnnexes } from "@/modules/ordenes/rules";

export const sanitizeIsoOffset = (value) =>
  String(value).replace(
    /([+-])(\d{2}):(\d{1,2})(\.[0-9]+)/g,
    (_, sign, hour, minute, fraction) =>
      `${sign}${hour}:${String(Math.min(59, Math.round(Number(`${minute}${fraction}`)))).padStart(2, "0")}`,
  );

/** dd/mm/aaaa. Un texto que no es fecha se devuelve igual. */
export const formatDocDate = (value) => {
  if (!value) return "";
  const text = sanitizeIsoOffset(String(value).trim());
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
  // new Date("05/04/2026") lee mes/día: solo se interpretan fechas ISO.
  if (!/^\d{4}-\d{2}-\d{2}T/.test(text)) return text;
  const date = new Date(text);
  return Number.isNaN(date.getTime())
    ? text
    : date
        .toLocaleDateString("es-CL", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          timeZone: "America/Santiago",
        })
        .replaceAll("-", "/");
};

export const getStatus = (order) => Number(order?.sigemStatus ?? order?.info?.status);

export const getCompletionDate = (order) =>
  formatDocDate(
    order?.info?.["F. Real de Ejecucion"] ||
      order?.info?.["F. Real de Ejecución"] ||
      order?.info?.fecha_fin,
  );

const info = (key, label = key) => ({ key, label, value: (o) => o?.info?.[key] });

// Los campos `locked` son la constancia de SIGEM: se pueden ocultar, no reescribir.
export const FIELD_GROUPS = [
  {
    id: "equipo",
    width: { landscape: "32%", portrait: "50%" },
    fields: [
      info("Descripcion"),
      info("N Unidad", "N° Unidad"),
      info("Especialidad"),
      info("Originador"),
      info("Linea"),
      info("N Serie", "N° de Serie"),
    ],
  },
  {
    id: "clase",
    width: { landscape: "21%", portrait: "50%" },
    fields: [
      info("Clase"),
      info("Tipo"),
      info("Parte"),
      info("Elemento"),
      info("Modo"),
      info("Incidencia"),
      info("Kit de Tareas"),
      info("Planta"),
    ],
  },
  {
    id: "estado",
    width: { landscape: "26%", portrait: "50%" },
    fields: [
      {
        key: "asignado",
        label: "Asignado a",
        value: (o) =>
          [o?.info?.asignado_a_code, o?.info?.asignado_a_name].filter(Boolean).join(" "),
      },
      info("Estado"),
      {
        key: "sigem",
        label: "Estado SIGEM",
        locked: true,
        value: (o) => STATUS_INFO[getStatus(o)]?.label,
      },
      info("F inicial"),
      {
        key: "ejecucion",
        label: "F. Real Ejecucion",
        locked: true,
        value: (o) => (getStatus(o) === 2 ? getCompletionDate(o) : ""),
      },
      info("Fecha Venc."),
      info("Proximo Venc."),
      info("Tipo servici"),
    ],
  },
  {
    id: "frecuencia",
    width: { landscape: "21%", portrait: "50%" },
    fields: [
      info("Frec. Dias"),
      info("Frec. Comb."),
      info("Frec. Km"),
      info("Frec. Horas"),
      info("Ultima Realiz."),
      info("Fecha Prox Emision", "Fecha Prox Emisión"),
    ],
  },
];

export const INLINE_FIELDS = [
  info("Seg. y Medio Ambiente"),
  info("Calidad"),
  info("Operacion"),
  info("Mantenimiento"),
  info("Categorizacion"),
  info("Tipo de Servicio"),
];

export const ALL_FIELDS = [...FIELD_GROUPS.flatMap((g) => g.fields), ...INLINE_FIELDS];

const MEASUREMENT = { 1: "SI", 2: "NO", 3: "NO APLICA" };
const cell = (key, title, width, value, extra) => ({ key, title, width, value, ...extra });

export const TASK_COLUMNS = [
  cell("taller", "Taller", 7, (t) => t?.Taller),
  cell("secuencia", "N° sec\noper", 6, (t) => t?.["Numero sec oper"]),
  cell("estandar", "Tarea\nStandard", 9, (t) => t?.["Tarea Standard"]),
  cell("descripcion", "Descripcion", 32, (t) => t?.Descripcion),
  cell("horas", "Hs\nEstim", 6, (t) => t?.["Hs Estim"]),
  cell("medicion", "Medición\nEncontrada", 9, (t) => MEASUREMENT[t?.medicion_result]),
  cell("desde", "Rango\nDesde", 6, (t) => t?.medicion_range_from),
  cell("hasta", "Rango\nHasta", 6, (t) => t?.medicion_range_to),
  cell("esperado", "Valor\nEsperado", 7, () => ""),
  cell("unidad", "Descripcion\nUnidad de Medida", 12, (t) => t?.["Valor esperado"]),
  cell("observacion", "Observación", 20, (t) => t?.obs_assigned_to, { optional: true }),
  cell("termino", "Terminada", 9, (t) => formatDocDate(t?.completed_at), { optional: true }),
];

export const SECTIONS = {
  fecha: "Fecha de impresión",
  tareas: "Tareas",
  protocolos: "Protocolos de seguridad",
  checklist: "Checklist de término",
  anulacion: "Motivo de anulación",
};

export const DEFAULT_FORMAT = {
  title: "GRUPO ARCOR",
  subtitle: "Rpte. Impresión OT",
  documentCode: "R5980027",
  orientation: "landscape",
  fontSize: 7,
  signatures: "auto",
  note: "",
  sections: { fecha: true, tareas: true, protocolos: true, checklist: false, anulacion: true },
  hiddenFields: [],
  hiddenColumns: TASK_COLUMNS.filter((c) => c.optional).map((c) => c.key),
};

const FORMAT_KEY = "sigem_pdf_format";

export const loadFormat = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(FORMAT_KEY));
    return {
      ...DEFAULT_FORMAT,
      ...saved,
      sections: { ...DEFAULT_FORMAT.sections, ...saved?.sections },
    };
  } catch {
    return DEFAULT_FORMAT;
  }
};

export const saveFormat = (format) =>
  localStorage.setItem(FORMAT_KEY, JSON.stringify(format));

const toText = (value) => (value === undefined || value === null ? "" : String(value));

/**
 * Textos de una orden tal como se imprimen, con los cambios hechos para el
 * documento. `edit` nunca toca la orden guardada en SIGEM.
 */
export function getDocument(order, edit = {}) {
  const fields = Object.fromEntries(
    ALL_FIELDS.map(({ key, locked, value }) => [
      key,
      toText((locked ? undefined : edit.fields?.[key]) ?? value(order)),
    ]),
  );
  const tasks =
    edit.tasks ??
    (Array.isArray(order?.tasks?.data) ? order.tasks.data : []).map((task) =>
      Object.fromEntries(TASK_COLUMNS.map((c) => [c.key, toText(c.value(task))])),
    );
  const protocols =
    edit.protocols ?? getOrderAnnexes(order);

  return {
    fields,
    tasks,
    protocols,
    note: edit.note ?? "",
    approval: hasSupervisorApproval(order) ? order.info.checkListDict.supervisor : null,
    isEdited: Boolean(edit.tasks || edit.protocols || Object.keys(edit.fields || {}).length),
  };
}
