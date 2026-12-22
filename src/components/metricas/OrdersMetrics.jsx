/**
 * Página de Métricas. La usan admin (todas las especialidades) y supervisor
 * (solo la suya); lo único que cambia es `loadOrders` y `showSpeciality`.
 */
import { useMemo, useRef, useState } from "react";
import { useOrdersData } from "@/hooks/useOrdersData";
import { downloadBlob } from "@/utils/download";
import {
  DRILL,
  EMPTY_FILTERS,
  STATUS_INFO,
  STATUS_STACK,
  filterRows,
  formatShortDate,
  groupByEntity,
  groupByPeriod,
  summarize,
  toCSV,
  toISODate,
} from "@/utils/orderMetrics";
import { getSpecialityName, useSpecialities } from "@/utils/specialities";
import {
  DataNotice,
  EquipmentSelect,
  Field,
  PeriodFields,
  StatusLabel,
  UnitSelect,
  buttonClass,
  compactInputClass,
  inputClass,
  primaryButtonClass,
} from "./controls";
import { StatusLegend, StatusTrend, TrendTable } from "./StatusTrend";

const PAGE = 25;
const GROUPINGS = {
  unit: { label: "Equipo", key: (r) => r.unit, name: (r) => r.unit },
  assignee: {
    label: "Mantenedor",
    key: (r) => String(r.assigneeCode ?? "none"),
    name: (r) => r.assignee,
  },
};

const panel = "rounded-xl border border-slate-200 bg-white p-4";
const heading = "text-base font-semibold text-slate-900";

function Kpi({ title, value, detail, onClick, active, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`cursor-pointer rounded-xl border bg-white p-4 text-left transition-colors hover:border-blue-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${active ? "border-blue-600" : "border-slate-200"}`}
    >
      <span className="block text-sm text-slate-600">{title}</span>
      <span className="mt-1 block text-3xl font-bold text-slate-900">{value}</span>
      {children}
      <span className="mt-1.5 block text-xs text-slate-600">{detail}</span>
    </button>
  );
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export default function OrdersMetrics({ loadOrders, showSpeciality = true, onSendToPdf }) {
  const specialities = useSpecialities();
  const { rows, loading, error, updatedAt, reload } = useOrdersData(loadOrders);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [grain, setGrain] = useState("");
  const [asTable, setAsTable] = useState(false);
  const [groupBy, setGroupBy] = useState("unit");
  const [allGroups, setAllGroups] = useState(false);
  const [focus, setFocus] = useState({ drill: "all", group: null });
  const [limit, setLimit] = useState(PAGE);
  const detailRef = useRef(null);

  const update = (patch) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setFocus({ drill: "all", group: null });
    setLimit(PAGE);
  };

  const filtered = useMemo(() => filterRows(rows, filters), [rows, filters]);
  const summary = useMemo(() => summarize(filtered), [filtered]);

  const autoGrain =
    filters.period === "week"
      ? "day"
      : ["year", "all"].includes(filters.period)
        ? "month"
        : "week";
  const activeGrain = grain || autoGrain;
  const buckets = useMemo(
    () => groupByPeriod(filtered, activeGrain),
    [filtered, activeGrain],
  );

  const grouping = GROUPINGS[groupBy];
  const groups = useMemo(
    () => groupByEntity(filtered, grouping.key, grouping.name),
    [filtered, grouping],
  );
  const visibleGroups = allGroups ? groups : groups.slice(0, 8);
  const largestGroup = Math.max(1, ...groups.map((g) => g.total));

  const detail = useMemo(
    () =>
      filtered
        .filter(
          (row) =>
            DRILL[focus.drill].test(row) &&
            (!focus.group || GROUPINGS[focus.group.by].key(row) === focus.group.key),
        )
        .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999")),
    [filtered, focus],
  );

  const show = (drill, group = null) => {
    setFocus({ drill, group });
    setLimit(PAGE);
    detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const exportCsv = () => {
    const csv = toCSV(
      ["Orden", "Descripción", "Equipo", "Especialidad", "Mantenedor", "Inicio", "Vence", "Realizada", "Estado", "En plazo", "Checklist", "Aprobada"],
      detail.map((r) => [
        r.code,
        r.title,
        r.unit,
        getSpecialityName(r.speciality),
        r.assignee,
        r.start ? formatShortDate(r.start) : "",
        r.due ? formatShortDate(r.due) : "",
        r.finished ? formatShortDate(r.finished) : "",
        STATUS_INFO[r.status].label,
        r.onTime === null ? "" : r.onTime ? "Sí" : "No",
        r.status === 2 ? (r.noChecklist ? "Falta" : "Sí") : "",
        r.status === 2 ? (r.approved ? "Sí" : "No") : "",
      ]),
    );
    downloadBlob(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
      `SIGEM_metricas_${toISODate(new Date())}.csv`,
    );
  };

  const hasFilters = JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS);

  if (loading && rows.length === 0) {
    return <p role="status" className="p-8 text-center text-slate-600">Cargando métricas…</p>;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 scheme-light">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Métricas</h1>
          <p className="text-sm text-slate-600">
            {plural(filtered.length, "orden", "órdenes")} de {rows.length}
            {updatedAt &&
              ` · Datos de las ${updatedAt.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", hour12: false })}`}
          </p>
        </div>
        <button type="button" className={buttonClass} onClick={reload} disabled={loading}>
          {loading ? "Actualizando…" : "Actualizar"}
        </button>
      </header>

      <DataNotice error={error} onRetry={reload} />

      <section aria-label="Filtros" className={`${panel} grid grid-cols-2 items-end gap-3 md:grid-cols-4 lg:grid-cols-6`}>
        <PeriodFields rows={rows} filters={filters} onChange={update} />
        {showSpeciality && (
          <Field label="Especialidad">
            <select className={inputClass} value={filters.speciality} onChange={(e) => update({ speciality: e.target.value })}>
              <option value="">Todas</option>
              {specialities.map(({ id, name }) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Máquina o servicio">
          <EquipmentSelect value={filters.equipment} onChange={(equipment) => update({ equipment, unit: "" })} />
        </Field>
        <Field label="Equipo">
          <UnitSelect rows={rows} equipment={filters.equipment} value={filters.unit} onChange={(unit) => update({ unit })} />
        </Field>
        <Field label="Buscar">
          <input type="search" className={inputClass} placeholder="N° de orden, texto, mantenedor" value={filters.search} onChange={(e) => update({ search: e.target.value })} />
        </Field>
        <button type="button" className={buttonClass} disabled={!hasFilters} onClick={() => update(EMPTY_FILTERS)}>
          Limpiar filtros
        </button>
      </section>

      {filtered.length === 0 ? (
        <div className={`${panel} py-12 text-center text-slate-600`}>
          <p>No hay órdenes con estos filtros.</p>
          {filters.period !== "all" && rows.length > 0 && (
            <button type="button" className={`${buttonClass} mt-3`} onClick={() => update({ ...EMPTY_FILTERS, period: "all" })}>
              Ver todas las órdenes
            </button>
          )}
        </div>
      ) : (
        <>
          <section aria-label="Indicadores" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi
              title="Cumplimiento"
              value={summary.compliance === null ? "—" : `${summary.compliance}%`}
              detail={
                summary.closed
                  ? `${summary.byStatus[2]} completadas de ${summary.closed} ya cerradas o vencidas`
                  : "Aún no hay órdenes completadas ni vencidas"
              }
              active={focus.drill === "closed"}
              onClick={() => show("closed")}
            />
            <Kpi
              title="Vencidas"
              value={summary.byStatus[4]}
              detail={
                summary.unmarkedExpired
                  ? `${summary.unmarkedExpired} todavía figuran como abiertas en SIGEM`
                  : "Pasaron su plazo sin completarse"
              }
              active={focus.drill === "expired"}
              onClick={() => show("expired")}
            />
            <Kpi
              title="Abiertas"
              value={summary.open}
              detail={`${summary.dueSoon} con plazo hasta 7 días · ${summary.unassigned} sin asignar`}
              active={focus.drill === "open"}
              onClick={() => show("open")}
            />
            <Kpi
              title="Esperan aprobación"
              value={summary.awaitingApproval}
              detail={`${summary.noChecklist} más completadas sin checklist`}
              active={focus.drill === "awaitingApproval"}
              onClick={() => show("awaitingApproval")}
            />
          </section>

          <section className={panel}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className={heading}>Órdenes por fecha de inicio</h2>
              <div className="flex items-center gap-2">
                <select aria-label="Agrupar por" className={compactInputClass} value={activeGrain} onChange={(e) => setGrain(e.target.value)}>
                  <option value="day">Por día</option>
                  <option value="week">Por semana</option>
                  <option value="month">Por mes</option>
                </select>
                <button type="button" className={buttonClass} onClick={() => setAsTable((v) => !v)}>
                  {asTable ? "Ver gráfico" : "Ver tabla"}
                </button>
              </div>
            </div>
            {asTable ? (
              <TrendTable buckets={buckets} />
            ) : (
              <>
                <StatusTrend buckets={buckets} />
                <div className="mt-3"><StatusLegend /></div>
              </>
            )}
          </section>

          <section className={panel}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className={heading}>Dónde están los atrasos</h2>
                <p className="text-xs text-slate-600">Primero los que tienen más vencidas. Pulsa una fila para ver sus órdenes.</p>
              </div>
              <div role="group" aria-label="Agrupar atrasos" className="flex rounded-md border border-slate-300 p-0.5">
                {Object.entries(GROUPINGS).map(([id, g]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={groupBy === id}
                    onClick={() => { setGroupBy(id); setAllGroups(false); }}
                    className={`cursor-pointer rounded px-3 py-1 text-sm ${groupBy === id ? "bg-blue-600 font-semibold text-white" : "text-slate-700 hover:bg-slate-100"}`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead className="text-left text-xs text-slate-600">
                  <tr className="border-b border-slate-200">
                    <th scope="col" className="py-2 pr-3 font-medium">{grouping.label}</th>
                    <th scope="col" className="w-1/3 px-3 py-2 font-medium">Órdenes por estado</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Vencidas</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Abiertas</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Total</th>
                    <th scope="col" className="py-2 pl-3 text-right font-medium">Cumplimiento</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {visibleGroups.map((g) => (
                    <tr
                      key={g.key}
                      className="cursor-pointer border-b border-slate-100 hover:bg-slate-50"
                      onClick={() => show("all", { by: groupBy, key: g.key, label: g.label })}
                    >
                      <th scope="row" className="py-2 pr-3 text-left font-medium text-slate-900">
                        <button type="button" className="cursor-pointer text-left hover:underline">{g.label}</button>
                      </th>
                      <td className="px-3 py-2">
                        <div
                          className="flex h-3 gap-0.5 overflow-hidden rounded-r"
                          style={{ width: `${(g.total / largestGroup) * 100}%` }}
                          title={STATUS_STACK.filter((s) => g.byStatus[s]).map((s) => `${STATUS_INFO[s].plural}: ${g.byStatus[s]}`).join(" · ")}
                        >
                          {STATUS_STACK.map((s) =>
                            g.byStatus[s] ? (
                              <span key={s} style={{ flex: `${g.byStatus[s]} 1 0`, background: STATUS_INFO[s].color }} />
                            ) : null,
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right font-semibold">{g.byStatus[4]}</td>
                      <td className="px-3 py-2 text-right">{g.open}</td>
                      <td className="px-3 py-2 text-right">{g.total}</td>
                      <td className="py-2 pl-3 text-right">{g.compliance === null ? "—" : `${g.compliance}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {groups.length > 8 && (
              <button type="button" className={`${buttonClass} mt-3`} onClick={() => setAllGroups((v) => !v)}>
                {allGroups ? "Ver menos" : `Ver los ${groups.length}`}
              </button>
            )}
          </section>

          <section ref={detailRef} className={`${panel} scroll-mt-4`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className={heading}>
                {focus.group ? focus.group.label : DRILL[focus.drill].label}{" "}
                <span className="font-normal text-slate-600">({detail.length})</span>
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Qué órdenes mostrar"
                  className={compactInputClass}
                  value={focus.drill}
                  onChange={(e) => { setFocus({ ...focus, drill: e.target.value }); setLimit(PAGE); }}
                >
                  {Object.entries(DRILL).map(([id, d]) => (
                    <option key={id} value={id}>{d.label}</option>
                  ))}
                </select>
                {focus.group && (
                  <button type="button" className={buttonClass} onClick={() => setFocus({ ...focus, group: null })}>
                    Quitar «{focus.group.label}»
                  </button>
                )}
                <button type="button" className={buttonClass} disabled={!detail.length} onClick={exportCsv}>
                  Descargar Excel (CSV)
                </button>
                {onSendToPdf && (
                  <button type="button" className={primaryButtonClass} disabled={!detail.length} onClick={() => onSendToPdf(detail.map((r) => r.code))}>
                    Llevar a PDF
                  </button>
                )}
              </div>
            </div>
            {detail.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-600">No hay órdenes en este grupo.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[52rem] text-sm">
                  <thead className="text-left text-xs text-slate-600">
                    <tr className="border-b border-slate-200">
                      {["Orden", "Descripción", "Equipo", "Mantenedor", "Inicio", "Vence", "Estado"].map((h) => (
                        <th key={h} scope="col" className="px-2 py-2 font-medium first:pl-0">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {detail.slice(0, limit).map((r) => (
                      <tr key={r.code} className="border-b border-slate-100 align-top">
                        <th scope="row" className="py-2 pr-2 text-left font-medium tabular-nums">{r.code}</th>
                        <td className="px-2 py-2">{r.title}</td>
                        <td className="px-2 py-2">{r.unit}</td>
                        <td className="px-2 py-2">{r.assignee}</td>
                        <td className="px-2 py-2 whitespace-nowrap tabular-nums">{formatShortDate(r.start)}</td>
                        <td className="px-2 py-2 whitespace-nowrap tabular-nums">{formatShortDate(r.due)}</td>
                        <td className="px-2 py-2"><StatusLabel status={r.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {detail.length > limit && (
              <button type="button" className={`${buttonClass} mt-3`} onClick={() => setLimit((n) => n + 100)}>
                Mostrar más ({detail.length - limit} restantes)
              </button>
            )}
          </section>
        </>
      )}
    </div>
  );
}
