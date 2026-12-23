/** Filtros de Asignar y Reasignar, con cuántas órdenes hay en cada opción. */
import MultiSelect from "@/components/MultiSelect";
import { MACHINES, SERVICES } from "@/utils/orderFilters";

function Select({ label, value, allLabel, options, onChange }) {
  // Si lo elegido se quedó sin órdenes, igual se ve en la lista.
  const shown =
    !value || options.some((option) => option.value === value)
      ? options
      : [...options, { value, label: value, count: 0 }];
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      <select className="input min-h-10 w-full text-sm" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{allLabel}</option>
        {shown.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label} ({option.count})
          </option>
        ))}
      </select>
    </label>
  );
}

const withCounts = (names, counts) =>
  Object.entries(names)
    .map(([value, label]) => ({ value, label, count: counts[value] || 0 }))
    .sort((a, b) => (b.count > 0) - (a.count > 0) || a.label.localeCompare(b.label, "es"));

export default function OrderFilters({
  values,
  options,
  onChange,
  active,
  onReset,
  loading,
  onRefresh,
}) {
  const { weeks, frequencies, machineCounts, serviceCounts, units } = options;
  const manyYears = new Set(weeks.map((item) => item.year)).size > 1;
  return (
    <section className="card space-y-3" aria-label="Filtros">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <label className="col-span-2 block min-w-0 md:col-span-1">
          <span className="mb-1 block text-sm font-medium">Buscar</span>
          <input
            type="search"
            className="input min-h-10 w-full text-sm"
            value={values.search}
            placeholder="Código, unidad o texto"
            onChange={(e) => onChange("search", e.target.value)}
          />
        </label>
        <Select
          label="Máquina"
          value={values.machine}
          allLabel="Todas"
          options={withCounts(MACHINES, machineCounts)}
          onChange={(value) => onChange("machine", value)}
        />
        <Select
          label="Servicio"
          value={values.service}
          allLabel="Todos"
          options={withCounts(SERVICES, serviceCounts)}
          onChange={(value) => onChange("service", value)}
        />
        <MultiSelect
          label="Unidad"
          values={values.unit}
          options={units.map((item) => ({ value: item.unit, label: item.unit, count: item.count }))}
          onChange={(value) => onChange("unit", value)}
        />
        <Select
          label="Semana de inicio"
          value={values.week === "all" ? "" : values.week}
          allLabel="Todas"
          options={weeks.map((item) => ({
            value: item.key,
            label: `Semana ${item.week}${manyYears ? ` de ${item.year}` : ""}`,
            count: item.count,
          }))}
          onChange={(value) => onChange("week", value || "all")}
        />
        <MultiSelect
          label="Frecuencia"
          values={values.frequency}
          options={frequencies}
          onChange={(value) => onChange("frequency", value)}
        />
      </div>
      <div className="flex min-h-8 flex-wrap items-center justify-end gap-1">
        {active ? (
          <button type="button" className="btn btn-sm btn-ghost text-accent-ink" onClick={onReset}>
            Quitar filtros
          </button>
        ) : null}
        <button type="button" className="btn btn-sm btn-ghost" onClick={onRefresh} disabled={loading}>
          {loading ? "Actualizando…" : "Actualizar"}
        </button>
      </div>
    </section>
  );
}
