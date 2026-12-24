/** Mes con las máquinas que el administrador dejó con mantención cada día. */
import { useRef } from "react";
import { MonthButton, WeekdayNames } from "@/components/planificacion/RangeCalendar";
import { addDaysISO, addMonthsISO, formatISO, getMonthDays, isWeekend } from "@/utils/dateRange";
import { getMachineLabel } from "@/utils/maintenancePlan";
import { formatChileISODate } from "@/utils/timezone";

const SHOWN = 3;
const ARROWS = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/** `getMachines(iso)` devuelve { on, blocked }: máquinas de ese día. */
export default function MonthPlan({ day, onPick, getMachines, loading }) {
  const today = formatChileISODate();
  const month = day.slice(0, 7);
  const grid = useRef(null);

  const goToMonth = (amount) => {
    const next = addMonthsISO(month, amount);
    onPick(today.startsWith(next) ? today : `${next}-01`);
  };
  const handleKeyDown = (event) => {
    const step = ARROWS[event.key];
    const current = event.target.dataset?.day;
    if (!step || !current) return;
    event.preventDefault();
    grid.current.querySelector(`[data-day="${addDaysISO(current, step)}"]`)?.focus();
  };

  return (
    <section className="card p-3" aria-label="Calendario de mantenciones">
      <div className="flex items-center justify-between gap-1">
        <MonthButton label="Mes anterior" onClick={() => goToMonth(-1)} />
        <p className="inline-block font-semibold first-letter:uppercase" aria-live="polite">
          {formatISO(`${month}-01`, { month: "long", year: "numeric" })}
        </p>
        <MonthButton label="Mes siguiente" next onClick={() => goToMonth(1)} />
      </div>
      <WeekdayNames />
      <div
        ref={grid}
        role="group"
        aria-label="Días"
        aria-busy={loading}
        className="grid grid-cols-7 gap-1"
        onKeyDown={handleKeyDown}
      >
        {getMonthDays(month).map((iso) => {
          const { on, blocked } = getMachines(iso);
          const machines = [...on, ...blocked];
          const selected = iso === day;
          const outside = iso.slice(0, 7) !== month;
          const tone = selected
            ? "border-transparent bg-accent text-white"
            : on.length
              ? "border-transparent bg-accent-soft text-accent-ink hover:border-accent-ink"
              : `border-transparent hover:bg-hover ${isWeekend(iso) ? "bg-weekend text-weekend-ink" : outside ? "text-ink-2" : ""}`;
          const names = [
            on.length ? `mantención de ${on.map(getMachineLabel).join(", ")}` : "sin mantenciones",
            blocked.length ? `anulada ${blocked.map(getMachineLabel).join(", ")}` : null,
          ].filter(Boolean);
          return (
            <button
              key={iso}
              type="button"
              data-day={iso}
              aria-pressed={selected}
              aria-current={iso === today ? "date" : undefined}
              aria-label={`${formatISO(iso, { weekday: "long", day: "numeric", month: "long" })}: ${names.join(". ")}`}
              onClick={() => onPick(iso, true)}
              className={`flex min-h-17 min-w-0 cursor-pointer flex-col items-center rounded-lg border px-0.5 py-1 text-sm leading-none tabular-nums ${tone}`}
            >
              <span className={`font-semibold ${iso === today ? "underline decoration-2 underline-offset-2" : ""}`}>
                {Number(iso.slice(8))}
              </span>
              <span className="mt-1 flex w-full flex-wrap justify-center gap-x-1.5 gap-y-0.5 text-xs">
                {machines.slice(0, SHOWN).map((key) => (
                  <span
                    key={key}
                    className={`max-w-full truncate ${on.includes(key) ? "" : `line-through ${selected ? "" : "text-bad-ink"}`}`}
                  >
                    {key}
                  </span>
                ))}
                {machines.length > SHOWN ? <span>+{machines.length - SHOWN}</span> : null}
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-ink-2">
        {loading ? "Cargando…" : "Máquinas con mantención cada día. Toca un día para ver sus pautas."}
      </p>
      {today === day ? null : (
        <button type="button" className="btn btn-sm mt-2" onClick={() => onPick(today)}>
          Ir a hoy
        </button>
      )}
    </section>
  );
}
