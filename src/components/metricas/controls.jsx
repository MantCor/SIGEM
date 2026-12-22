/** Piezas de formulario compartidas por Métricas y Generar PDF. */
import { useMemo } from "react";
import { MACHINES, SERVICES } from "@/utils/orderFilters";
import { STATUS_INFO, getBucket, matchesEquipment } from "@/utils/orderMetrics";

const inputBase =
  "h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-2 focus:outline-blue-200 disabled:bg-slate-100";

export const inputClass = `${inputBase} w-full`;
export const compactInputClass = `${inputBase} max-w-full`;

export const buttonClass =
  "inline-flex h-9 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";

export const primaryButtonClass =
  "inline-flex h-9 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50";

export function Field({ label, children }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-medium text-slate-600">{label}</span>
      {children}
    </label>
  );
}

export function EquipmentSelect({ value, onChange }) {
  return (
    <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Todos</option>
      <optgroup label="Máquinas">
        {Object.entries(MACHINES).map(([key, name]) => (
          <option key={key} value={`m:${key}`}>{name}</option>
        ))}
      </optgroup>
      <optgroup label="Servicios">
        {Object.entries(SERVICES).map(([key, name]) => (
          <option key={key} value={`s:${key}`}>{name}</option>
        ))}
      </optgroup>
    </select>
  );
}

/** Solo ofrece las unidades que pertenecen al equipo elegido. */
export function UnitSelect({ rows, equipment, value, onChange }) {
  const units = useMemo(() => {
    const counts = new Map();
    for (const row of rows) {
      if (!matchesEquipment(row.order, equipment)) continue;
      counts.set(row.unit, (counts.get(row.unit) || 0) + 1);
    }
    return [...counts].sort((a, b) => a[0].localeCompare(b[0], "es"));
  }, [rows, equipment]);

  return (
    <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Todos</option>
      {units.map(([unit, count]) => (
        <option key={unit} value={unit}>{unit} ({count})</option>
      ))}
    </select>
  );
}

/** Período de las órdenes según su fecha de inicio. */
export function PeriodFields({ rows, filters, onChange }) {
  const weeks = useMemo(() => {
    const found = new Map();
    for (const row of rows) {
      if (!row.startDate) continue;
      const bucket = getBucket(row, "week");
      found.set(bucket.key, bucket.title);
    }
    return [...found].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [rows]);

  return (
    <>
      <Field label="Período (fecha de inicio)">
        <select
          className={inputClass}
          value={filters.period}
          onChange={(e) => {
            const period = e.target.value;
            onChange({
              period,
              week: period === "week" ? weeks[0]?.[0] || "" : "",
              from: "",
              to: "",
            });
          }}
        >
          <option value="week">Una semana</option>
          <option value="month">Este mes</option>
          <option value="30">Últimos 30 días</option>
          <option value="90">Últimos 90 días</option>
          <option value="year">Este año</option>
          <option value="all">Todo</option>
          <option value="custom">Entre fechas</option>
        </select>
      </Field>
      {filters.period === "week" && (
        <Field label="Semana">
          <select
            className={inputClass}
            value={filters.week}
            onChange={(e) => onChange({ week: e.target.value })}
          >
            {weeks.map(([key, title]) => (
              <option key={key} value={key}>{title}</option>
            ))}
          </select>
        </Field>
      )}
      {filters.period === "custom" && (
        <>
          <Field label="Desde">
            <input type="date" className={inputClass} value={filters.from} max={filters.to || undefined}
              onChange={(e) => onChange({ from: e.target.value })} />
          </Field>
          <Field label="Hasta">
            <input type="date" className={inputClass} value={filters.to} min={filters.from || undefined}
              onChange={(e) => onChange({ to: e.target.value })} />
          </Field>
        </>
      )}
    </>
  );
}

export function StatusLabel({ status }) {
  const info = STATUS_INFO[status];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span
        aria-hidden="true"
        className="size-2.5 rounded-full"
        style={{ background: info.color }}
      />
      {info.label}
    </span>
  );
}

export function DataNotice({ error, onRetry }) {
  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800">
        {error}
        <button type="button" className={buttonClass} onClick={onRetry}>Reintentar</button>
      </div>
    );
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return (
      <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        Sin conexión. Se muestran los últimos datos guardados en este equipo y pueden estar incompletos.
      </div>
    );
  }
  return null;
}
