/**
 * Rangos de días en formato ISO ("2026-12-22"). Se calcula en UTC sobre el texto
 * para que el cambio de hora no mueva un día.
 */
export const MAX_RANGE_DAYS = 14;

const DAY = 86400000;
const toTime = (iso) => Date.parse(`${iso}T00:00:00Z`);
const toISO = (time) => new Date(time).toISOString().slice(0, 10);

export const addDaysISO = (iso, days) => toISO(toTime(iso) + days * DAY);

/** Cantidad de días del rango, contando el primero y el último. */
export const countDays = ({ from, to }) => Math.round((toTime(to) - toTime(from)) / DAY) + 1;

export const listDays = ({ from, to }) =>
  Array.from({ length: Math.max(0, countDays({ from, to })) }, (_, i) => addDaysISO(from, i));

export const isInRange = (iso, { from, to }) => Boolean(iso) && iso >= from && iso <= to;

/** Sábado o domingo. */
export const isWeekend = (iso) => [0, 6].includes(new Date(toTime(iso)).getUTCDay());

/** Lunes a domingo de la semana de ese día. */
export const getWeekRange = (iso) => {
  const weekday = (new Date(toTime(iso)).getUTCDay() + 6) % 7;
  const from = addDaysISO(iso, -weekday);
  return { from, to: addDaysISO(from, 6) };
};

export const addMonthsISO = (month, amount) => {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + amount, 1)).toISOString().slice(0, 7);
};

/** Semanas completas (lunes a domingo) que cubren un mes "2026-12". */
export const getMonthDays = (month) => {
  const first = `${month}-01`;
  const last = addDaysISO(`${addMonthsISO(month, 1)}-01`, -1);
  return listDays({ from: getWeekRange(first).from, to: getWeekRange(last).to });
};

export const formatISO = (iso, options) =>
  new Intl.DateTimeFormat("es-CL", { timeZone: "UTC", ...options }).format(new Date(toTime(iso)));

/** "mar 22" */
export const formatDayShort = (iso) =>
  `${formatISO(iso, { weekday: "short" }).replace(".", "")} ${Number(iso.slice(8))}`;

/** "22/12/2026" */
export const formatDayNumeric = (iso) => iso.split("-").reverse().join("/");

/** "Del 21 al 27 de diciembre de 2026" */
export const formatRange = ({ from, to }) => {
  const full = { day: "numeric", month: "long", year: "numeric" };
  if (from === to) return formatISO(from, { weekday: "long", ...full });
  if (from.slice(0, 7) === to.slice(0, 7)) {
    return `Del ${Number(from.slice(8))} al ${formatISO(to, full)}`;
  }
  const start = from.slice(0, 4) === to.slice(0, 4) ? { day: "numeric", month: "long" } : full;
  return `Del ${formatISO(from, start)} al ${formatISO(to, full)}`;
};
