/** Calendario para elegir desde qué día hasta qué día, con un máximo de días. */
import { useEffect, useRef, useState } from "react";
import {
  MAX_RANGE_DAYS,
  addDaysISO,
  addMonthsISO,
  countDays,
  formatDayNumeric,
  formatISO,
  getMonthDays,
  getWeekRange,
  isInRange,
  isWeekend,
} from "@/utils/dateRange";
import { formatChileISODate } from "@/utils/timezone";

const WEEKDAYS = [
  ["L", "Lunes"],
  ["M", "Martes"],
  ["M", "Miércoles"],
  ["J", "Jueves"],
  ["V", "Viernes"],
  ["S", "Sábado"],
  ["D", "Domingo"],
];
const ARROWS = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

export function WeekdayNames() {
  return (
    <div className="mt-1 grid grid-cols-7 text-center text-xs text-ink-2">
      {WEEKDAYS.map(([letter, name], index) => (
        <abbr key={name} title={name} className={`py-1 no-underline ${index > 4 ? "font-bold text-weekend-ink" : ""}`}>
          {letter}
        </abbr>
      ))}
    </div>
  );
}

export function MonthButton({ label, onClick, next }) {
  return (
    <button
      type="button"
      className="btn btn-ghost btn-icon"
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <svg
        aria-hidden="true"
        className={`size-5 ${next ? "" : "rotate-180"}`}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m9 5 7 7-7 7" />
      </svg>
    </button>
  );
}

/**
 * El primer toque elige el día inicial (y ya filtra por él); el segundo, el
 * final. `counts` es un Map opcional de día a cantidad de órdenes.
 */
export default function RangeCalendar({ value, onChange, onComplete, counts }) {
  const today = formatChileISODate();
  const [month, setMonth] = useState(value.to.slice(0, 7));
  const [anchor, setAnchor] = useState(null);
  const grid = useRef(null);
  const focusTarget = useRef(null);

  // Si el rango cambia desde fuera (Hoy, limpiar filtros), el mes lo sigue.
  useEffect(() => setMonth(value.to.slice(0, 7)), [value.to]);

  useEffect(() => {
    if (!focusTarget.current) return;
    grid.current?.querySelector(`[data-day="${focusTarget.current}"]`)?.focus();
    focusTarget.current = null;
  });

  const isTooFar = (iso) => {
    if (!anchor) return false;
    const [from, to] = iso < anchor ? [iso, anchor] : [anchor, iso];
    return countDays({ from, to }) > MAX_RANGE_DAYS;
  };

  const complete = (range) => {
    setAnchor(null);
    setMonth(range.to.slice(0, 7));
    onChange(range);
    onComplete?.();
  };

  const pick = (iso) => {
    if (!anchor) {
      setAnchor(iso);
      onChange({ from: iso, to: iso });
      return;
    }
    complete(iso < anchor ? { from: iso, to: anchor } : { from: anchor, to: iso });
  };

  const handleKeyDown = (event) => {
    const step = ARROWS[event.key];
    const current = event.target.dataset?.day;
    if (!step || !current) return;
    event.preventDefault();
    const next = addDaysISO(current, step);
    focusTarget.current = next;
    setMonth(next.slice(0, 7));
  };

  const shortcuts = [
    ["Hoy", { from: today, to: today }],
    ["Esta semana", getWeekRange(today)],
    [`${MAX_RANGE_DAYS} días`, { from: value.from, to: addDaysISO(value.from, MAX_RANGE_DAYS - 1) }],
  ];

  return (
    <div>
      <div className="flex items-center justify-between gap-1">
        <MonthButton label="Mes anterior" onClick={() => setMonth(addMonthsISO(month, -1))} />
        <p className="inline-block font-semibold first-letter:uppercase" aria-live="polite">
          {formatISO(`${month}-01`, { month: "long", year: "numeric" })}
        </p>
        <MonthButton label="Mes siguiente" next onClick={() => setMonth(addMonthsISO(month, 1))} />
      </div>

      <WeekdayNames />
      <div
        ref={grid}
        role="group"
        aria-label="Días"
        className="grid grid-cols-7 gap-y-1.5"
        onKeyDown={handleKeyDown}
      >
        {getMonthDays(month).map((iso) => {
          const count = counts?.get(iso) ?? 0;
          const selected = isInRange(iso, value);
          const isEdge = iso === value.from || iso === value.to;
          const tone = isEdge
            ? "bg-accent font-semibold text-white"
            : selected
              ? `bg-accent-soft font-semibold ${isWeekend(iso) ? "text-weekend-ink" : "text-accent-ink"}`
              : `hover:bg-hover ${isWeekend(iso) ? "bg-weekend" : ""} ${
                  iso.slice(0, 7) !== month ? "text-ink-2" : isWeekend(iso) ? "text-weekend-ink" : ""
                }`;
          const corners = selected
            ? `${iso === value.from ? "rounded-l-lg" : ""} ${iso === value.to ? "rounded-r-lg" : ""}`
            : "rounded-lg";
          return (
            <button
              key={iso}
              type="button"
              data-day={iso}
              disabled={isTooFar(iso)}
              aria-pressed={selected}
              aria-current={iso === today ? "date" : undefined}
              aria-label={`${formatISO(iso, { weekday: "long", day: "numeric", month: "long" })}${
                counts ? `, ${count} ${count === 1 ? "orden" : "órdenes"}` : ""
              }`}
              onClick={() => pick(iso)}
              className={`flex min-h-10 cursor-pointer flex-col items-center justify-center text-sm leading-none tabular-nums disabled:cursor-not-allowed disabled:opacity-35 ${tone} ${corners}`}
            >
              <span className={iso === today ? "underline decoration-2 underline-offset-4" : ""}>
                {Number(iso.slice(8))}
              </span>
              {counts ? (
                <span className="mt-1 h-3 text-xs font-normal">{count || ""}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      <p className="mt-2 text-xs text-ink-2" role="status">
        {anchor
          ? `Desde el ${formatDayNumeric(anchor)}. Ahora elige hasta qué día, máximo ${MAX_RANGE_DAYS}.`
          : `Elige el primer día y luego el último, máximo ${MAX_RANGE_DAYS} días.`}
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {shortcuts.map(([label, range]) => (
          <button key={label} type="button" className="btn btn-sm" onClick={() => complete(range)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Campo «Desde - Hasta» que abre el calendario. */
export function DateRangeField({ label = "Desde - Hasta", value, onChange, counts }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const handlePointer = (event) => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    const handleKey = (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative min-w-0">
      <span className="mb-1 block text-xs font-medium text-ink-2">{label}</span>
      <button
        ref={trigger}
        type="button"
        className="input flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 py-1 text-left text-sm tabular-nums"
        aria-expanded={open}
        aria-label={`${label}: ${formatDayNumeric(value.from)} a ${formatDayNumeric(value.to)}`}
        onClick={() => setOpen((current) => !current)}
      >
        <span>
          {formatDayNumeric(value.from)} - {formatDayNumeric(value.to)}
        </span>
        <svg
          aria-hidden="true"
          className="size-4 shrink-0 text-ink-2"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <path d="M4 7h16v13H4zM4 11h16M8 4v4M16 4v4" />
        </svg>
      </button>
      {open ? (
        <div className="absolute top-full left-0 z-30 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface p-3 text-ink shadow-xl">
          <RangeCalendar
            value={value}
            onChange={onChange}
            counts={counts}
            onComplete={() => {
              setOpen(false);
              trigger.current?.focus();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
