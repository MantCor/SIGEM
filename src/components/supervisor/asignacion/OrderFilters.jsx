/** Filtros de las pautas de un día, con cuántas hay en cada opción. */
import MultiSelect from "@/components/MultiSelect";

export default function OrderFilters({ values, options, onChange, active, onReset }) {
  const { machines, frequencies, units } = options;
  // Si la máquina elegida se quedó sin pautas, igual se ve en la lista.
  const shown =
    !values.machine || machines.some((option) => option.value === values.machine)
      ? machines
      : [...machines, { value: values.machine, label: values.machine, count: 0 }];
  return (
    <section className="card space-y-2" aria-label="Filtros">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <label className="block min-w-0">
          <span className="mb-1 block text-sm font-medium">Máquina</span>
          <select
            className="input min-h-10 w-full text-sm"
            value={values.machine}
            onChange={(event) => onChange("machine", event.target.value)}
          >
            <option value="">Todas</option>
            {shown.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label} ({option.count})
              </option>
            ))}
          </select>
        </label>
        <MultiSelect
          label="Unidad"
          values={values.unit}
          options={units.map((item) => ({ value: item.unit, label: item.unit, count: item.count }))}
          onChange={(value) => onChange("unit", value)}
        />
        <MultiSelect
          label="Frecuencia"
          values={values.frequency}
          options={frequencies}
          onChange={(value) => onChange("frequency", value)}
        />
        <label className="block min-w-0">
          <span className="mb-1 block text-sm font-medium">Buscar</span>
          <input
            type="search"
            className="input min-h-10 w-full text-sm"
            value={values.search}
            placeholder="Código o texto"
            onChange={(event) => onChange("search", event.target.value)}
          />
        </label>
      </div>
      {active ? (
        <button type="button" className="btn btn-sm btn-ghost text-accent-ink" onClick={onReset}>
          Quitar filtros
        </button>
      ) : null}
    </section>
  );
}
