/** Generar PDF: elegir órdenes, revisar cómo quedan y descargar. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useOrdersData } from "@/hooks/useOrdersData";
import { downloadBlob } from "@/utils/download";
import { generateOrdersPdf } from "@/utils/generateOrdersPdf";
import {
  EMPTY_FILTERS,
  STATUS_INFO,
  filterRows,
  formatShortDate,
  toISODate,
} from "@/utils/orderMetrics";
import { useSpecialities } from "@/utils/specialities";
import {
  DataNotice,
  EquipmentSelect,
  Field,
  StatusLabel,
  UnitSelect,
  buttonClass,
  inputClass,
  primaryButtonClass,
} from "./controls";
import { DateRangeField } from "@/components/planificacion/RangeCalendar";
import { MAX_RANGE_DAYS, addDaysISO, isInRange } from "@/utils/dateRange";
import { getPlanISO, getPlannedISO } from "@/utils/maintenancePlan";
import PdfFormatPanel from "./PdfFormatPanel";
import PdfOrderEditor from "./PdfOrderEditor";
import { getDocument, loadFormat } from "./pdfFormat";

const PAGE = 100;
// Las fechas se filtran aparte, por el día planificado.
const PDF_FILTERS = { ...EMPTY_FILTERS, period: "all", status: "" };
const getDefaultDates = () => {
  const to = toISODate(new Date());
  return { from: addDaysISO(to, 1 - MAX_RANGE_DAYS), to };
};
const panel = "rounded-xl border border-slate-200 bg-white p-4";
const STEPS = { orders: "Elegir órdenes", format: "Formato", content: "Editar textos" };
const PREVIEW_DELAY = 500;

const SORTS = {
  code: { label: "Número de orden", value: (r) => Number(r.code) },
  start: { label: "Fecha de inicio", value: (r) => r.start || "" },
  unit: { label: "Equipo", value: (r) => r.unit || "" },
  assignee: { label: "Mantenedor", value: (r) => r.assignee || "" },
};
const compareBy = (key) => (a, b) => {
  const [x, y] = [SORTS[key].value(a), SORTS[key].value(b)];
  const order = typeof x === "string" ? x.localeCompare(String(y), "es") : x - y;
  return order || Number(a.code) - Number(b.code);
};

const toPdfOrder = (row) => ({ ...row.order, sigemStatus: row.status });

export default function OrdersPdf({ loadOrders, initialCodes }) {
  const specialities = useSpecialities();
  const { rows, users, loading, error, reload } = useOrdersData(loadOrders);
  const [filters, setFilters] = useState(PDF_FILTERS);
  const [dates, setDates] = useState(getDefaultDates);
  const [selected, setSelected] = useState(() => new Set(initialCodes || []));
  const [onlySelected, setOnlySelected] = useState(Boolean(initialCodes?.length));
  const [limit, setLimit] = useState(PAGE);
  const [step, setStep] = useState("orders");
  const [format, setFormat] = useState(loadFormat);
  const [edits, setEdits] = useState({});
  const [sort, setSort] = useState("code");
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState({ code: null, url: "", loading: false, error: "" });
  const [download, setDownload] = useState({ count: 0, error: "", done: "" });
  const previewJob = useRef(null);
  const downloadJob = useRef(null);
  const previewUrl = useRef("");
  const headerCheckbox = useRef(null);
  const previewPanel = useRef(null);

  useEffect(
    () => () => {
      previewJob.current?.cancel();
      downloadJob.current?.cancel();
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    },
    [],
  );

  const signatures = useMemo(
    () =>
      Object.fromEntries(
        users.filter((u) => u.signature).map((u) => [Number(u.code), u.signature]),
      ),
    [users],
  );

  const update = (patch) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setLimit(PAGE);
  };

  const filtered = useMemo(
    () =>
      filterRows(rows, filters)
        .filter(
          (r) =>
            (filters.status === "" || r.status === Number(filters.status)) &&
            isInRange(getPlanISO(r.order), dates),
        )
        .sort((a, b) => Number(a.code) - Number(b.code)),
    [rows, filters, dates],
  );
  // Solo cuentan las que siguen existiendo: otra persona pudo borrar alguna.
  const chosen = useMemo(
    () =>
      rows
        .filter((r) => selected.has(r.code))
        .sort(compareBy(sort)),
    [rows, selected, sort],
  );
  const visible = onlySelected ? chosen : filtered;
  const selectedInView = visible.filter((r) => selected.has(r.code)).length;
  const allInView = visible.length > 0 && selectedInView === visible.length;
  const hiddenSelected = onlySelected ? 0 : chosen.length - selectedInView;

  useEffect(() => {
    if (headerCheckbox.current) {
      headerCheckbox.current.indeterminate = selectedInView > 0 && !allInView;
    }
  }, [selectedInView, allInView]);

  const toggle = (code) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(code)) next.add(code);
      return next;
    });

  const toggleView = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const r of visible) {
        if (allInView) next.delete(r.code);
        else next.add(r.code);
      }
      return next;
    });

  // El aviso «Listo» describe la descarga anterior: se retira al cambiar la selección
  useEffect(() => {
    setDownload((prev) => (prev.done ? { ...prev, done: "" } : prev));
  }, [selected, format, edits]);

  const showPreview = (code) => {
    setPreview((prev) => ({ ...prev, code, loading: true, error: "" }));
    if (window.innerWidth < 1024) {
      previewPanel.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const previewRow = rows.find((r) => r.code === preview.code);
  const previewEdit = edits[preview.code];

  // La vista previa se rehace sola cuando cambia la orden, el formato o un texto.
  useEffect(() => {
    if (!previewRow) return undefined;
    const code = previewRow.code;
    const timer = setTimeout(async () => {
      const job = generateOrdersPdf([toPdfOrder(previewRow)], {
        signatures,
        format,
        edits: { [code]: previewEdit },
      });
      previewJob.current = job;
      setPreview((prev) => ({ ...prev, loading: true, error: "" }));
      try {
        const blob = await job.promise;
        if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
        previewUrl.current = URL.createObjectURL(blob);
        setPreview({ code, url: previewUrl.current, loading: false, error: "" });
      } catch (err) {
        if (err.cancelled) return;
        console.error("Error al generar la vista previa:", err);
        setPreview({ code, url: "", loading: false, error: "No se pudo generar la vista previa de esta orden." });
      }
    }, previewUrl.current ? PREVIEW_DELAY : 0);
    return () => {
      clearTimeout(timer);
      previewJob.current?.cancel();
    };
  }, [previewRow, previewEdit, format, signatures]);

  const openStep = (next) => {
    setStep(next);
    if (next !== "orders" && !preview.code) {
      const first = chosen[0] ?? visible[0];
      if (first) showPreview(first.code);
    }
  };

  const isEdited = (row) => {
    const edit = edits[row.code];
    return Boolean(edit && (edit.note?.trim() || getDocument(row.order, edit).isEdited));
  };
  const editedCount = chosen.filter(isEdited).length;

  const defaultName = `Ordenes_SIGEM_${chosen.length}_OT_${toISODate(new Date())}`;

  const startDownload = async () => {
    const count = chosen.length;
    const job = generateOrdersPdf(chosen.map(toPdfOrder), { signatures, format, edits });
    downloadJob.current = job;
    setDownload({ count, error: "", done: "" });
    try {
      const blob = await job.promise;
      const name = `${fileName.trim().replace(/[\\/:*?"<>|]/g, "-").replace(/\.pdf$/i, "") || defaultName}.pdf`;
      downloadBlob(blob, name);
      setDownload({ count: 0, error: "", done: `Listo: ${name}` });
    } catch (err) {
      if (!err.cancelled) console.error("Error al generar el PDF:", err);
      setDownload({
        count: 0,
        done: "",
        error: err.cancelled ? "" : "No se pudo generar el PDF. Prueba con menos órdenes.",
      });
    }
  };

  const chosenText = chosen.length === 1 ? "1 orden elegida" : `${chosen.length} órdenes elegidas`;

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4">
      <header>
        <h1 className="text-xl font-bold text-slate-900">Generar PDF</h1>
        <p className="text-sm text-slate-600">
          Marca las órdenes, ajusta el formato o los textos si hace falta y descarga todo en un solo archivo.
        </p>
      </header>

      <DataNotice error={error} onRetry={reload} />

      {step === "orders" && (
      <section aria-label="Filtros" className={`${panel} grid grid-cols-2 items-end gap-3 md:grid-cols-4`}>
        <DateRangeField
          value={dates}
          onChange={(range) => {
            setDates(range);
            setLimit(PAGE);
          }}
        />
        <Field label="Estado">
          <select className={inputClass} value={filters.status} onChange={(e) => update({ status: e.target.value })}>
            <option value="">Todos</option>
            {Object.entries(STATUS_INFO).map(([id, s]) => (
              <option key={id} value={id}>{s.label}</option>
            ))}
          </select>
        </Field>
        <Field label="Especialidad">
          <select className={inputClass} value={filters.speciality} onChange={(e) => update({ speciality: e.target.value })}>
            <option value="">Todas</option>
            {specialities.map(({ id, name }) => (
              <option key={id} value={id}>{name}</option>
            ))}
          </select>
        </Field>
        <Field label="Máquina o servicio">
          <EquipmentSelect value={filters.equipment} onChange={(equipment) => update({ equipment, unit: "" })} />
        </Field>
        <Field label="Equipo">
          <UnitSelect rows={rows} equipment={filters.equipment} value={filters.unit} onChange={(unit) => update({ unit })} />
        </Field>
        <Field label="Buscar">
          <input type="search" className={inputClass} placeholder="N° de orden, texto, mantenedor" value={filters.search} onChange={(e) => update({ search: e.target.value })} />
        </Field>
        <button type="button" className={buttonClass} onClick={() => { update(PDF_FILTERS); setDates(getDefaultDates()); }}>
          Limpiar filtros
        </button>
      </section>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section className={`${panel} flex min-w-0 flex-col`}>
          <div role="tablist" aria-label="Preparar el PDF" className="mb-3 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
            {Object.entries(STEPS).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={step === id}
                className={`cursor-pointer rounded-md px-2 py-1.5 text-sm font-medium ${step === id ? "bg-white text-blue-700 shadow-sm" : "text-slate-700 hover:bg-white/60"}`}
                onClick={() => openStep(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {step === "format" && <PdfFormatPanel format={format} onChange={setFormat} />}
          {step === "content" &&
            (previewRow ? (
              <>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Field label="Orden">
                      <select className={inputClass} value={preview.code} onChange={(e) => showPreview(Number(e.target.value))}>
                        {(chosen.some((r) => r.code === preview.code) ? chosen : [previewRow, ...chosen]).map((r) => (
                          <option key={r.code} value={r.code}>
                            {r.code} {r.title}{isEdited(r) ? " (editada)" : ""}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={!previewEdit}
                    onClick={() => setEdits(({ [preview.code]: _discarded, ...rest }) => rest)}
                  >
                    Deshacer cambios
                  </button>
                </div>
                <PdfOrderEditor
                  key={preview.code}
                  order={previewRow.order}
                  format={format}
                  edit={previewEdit}
                  onChange={(edit) => {
                    setEdits((prev) => ({ ...prev, [preview.code]: edit }));
                    // Editar una orden implica que se quiere en el PDF.
                    setSelected((prev) => (prev.has(preview.code) ? prev : new Set(prev).add(preview.code)));
                  }}
                />
              </>
            ) : (
              <p className="py-10 text-center text-sm text-slate-600">Primero elige una orden.</p>
            ))}
          {step === "orders" && (<>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-900">
              <input ref={headerCheckbox} type="checkbox" className="size-4 accent-blue-600" checked={allInView} disabled={!visible.length} onChange={toggleView} />
              {allInView ? "Quitar" : "Marcar"} las {visible.length} de la lista
            </label>
            {(chosen.length > 0 || onlySelected) && (
              <button type="button" className="cursor-pointer text-sm font-medium text-blue-700 hover:underline" onClick={() => { setOnlySelected((v) => !v); setLimit(PAGE); }}>
                {onlySelected ? "Ver todas las del filtro" : "Ver solo las elegidas"}
              </button>
            )}
          </div>
          {loading && rows.length === 0 ? (
            <p role="status" className="py-10 text-center text-sm text-slate-600">Cargando órdenes…</p>
          ) : visible.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-600">
              {onlySelected ? "No has elegido ninguna orden." : "No hay órdenes planificadas en estas fechas con estos filtros."}
            </p>
          ) : (
            <ul className="max-h-[32rem] flex-1 divide-y divide-slate-100 overflow-y-auto">
              {visible.slice(0, limit).map((r) => (
                <li key={r.code} className={`flex items-start gap-3 px-1 py-2.5 ${preview.code === r.code ? "bg-blue-50" : ""}`}>
                  <label className="flex min-w-0 flex-1 cursor-pointer gap-3">
                    <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-blue-600" checked={selected.has(r.code)} onChange={() => toggle(r.code)} />
                    <span className="min-w-0 text-sm">
                      <span className="block text-slate-900">
                        <span className="font-semibold tabular-nums">{r.code}</span> {r.title}
                      </span>
                      <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-600">
                        <StatusLabel status={r.status} />
                        {isEdited(r) && <span className="font-semibold text-blue-700">Editada para el PDF</span>}
                        <span>{r.unit}</span>
                        <span>{r.assignee}</span>
                        <span>
                          {getPlannedISO(r.order)
                            ? `Planificada ${formatShortDate(getPlannedISO(r.order))}`
                            : `Sin planificar, inicio ${formatShortDate(r.start)}`}
                        </span>
                      </span>
                    </span>
                  </label>
                  <button type="button" className={`${buttonClass} h-8 shrink-0`} aria-label={`Vista previa de la orden ${r.code}`} onClick={() => showPreview(r.code)}>
                    Ver
                  </button>
                </li>
              ))}
              {visible.length > limit && (
                <li className="py-3 text-center">
                  <button type="button" className={buttonClass} onClick={() => setLimit((n) => n + PAGE)}>
                    Mostrar más ({visible.length - limit} restantes)
                  </button>
                </li>
              )}
            </ul>
          )}
          </>)}
        </section>

        <section ref={previewPanel} aria-label="Vista previa" className={`${panel} flex min-h-96 flex-col lg:sticky lg:top-4 lg:h-[calc(100dvh-13rem)] lg:min-h-[32rem]`}>
          <h2 className="border-b border-slate-200 pb-3 text-base font-semibold text-slate-900">
            {preview.code ? `Vista previa de la orden ${preview.code}` : "Vista previa"}
            {preview.url && preview.loading ? <span className="ml-2 text-sm font-normal text-slate-600">Actualizando…</span> : null}
          </h2>
          {preview.url ? (
            <iframe title={`Orden ${preview.code}`} src={preview.url} className="mt-3 min-h-[28rem] w-full flex-1 rounded border border-slate-200" />
          ) : (
            <p role="status" className="m-auto max-w-xs text-center text-sm text-slate-600">
              {preview.loading
                ? "Preparando la vista previa…"
                : preview.error || "Pulsa «Ver» en una orden para revisar cómo quedará impresa."}
            </p>
          )}
        </section>
      </div>

      <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-300 bg-white p-3 shadow-lg">
        <div className="text-sm" aria-live="polite">
          {download.count > 0 ? (
            <span className="text-slate-900">
              Generando el PDF con {download.count} {download.count === 1 ? "orden" : "órdenes"}. Puedes seguir en esta página.
            </span>
          ) : download.error ? (
            <span className="text-rose-700">{download.error}</span>
          ) : (
            <span className="text-slate-900">
              <strong>{chosen.length ? chosenText : "Ninguna orden elegida"}</strong>
              {hiddenSelected > 0 && ` (${hiddenSelected} fuera del filtro actual)`}
              {editedCount > 0 && `, ${editedCount} con textos editados`}
              {download.done && <span className="text-emerald-800"> · {download.done}</span>}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {chosen.length > 0 && download.count === 0 && (
            <>
              {chosen.length > 1 && (
                <Field label="Ordenar por">
                  <select className={inputClass} value={sort} onChange={(e) => setSort(e.target.value)}>
                    {Object.entries(SORTS).map(([id, s]) => (
                      <option key={id} value={id}>{s.label}</option>
                    ))}
                  </select>
                </Field>
              )}
              <Field label="Nombre del archivo">
                <input type="text" className={inputClass} placeholder={defaultName} value={fileName} onChange={(e) => setFileName(e.target.value)} />
              </Field>
            </>
          )}
          {download.count > 0 ? (
            <button type="button" className={buttonClass} onClick={() => downloadJob.current?.cancel()}>
              Cancelar
            </button>
          ) : (
            <>
              <button type="button" className={buttonClass} disabled={!chosen.length} onClick={() => { setSelected(new Set()); setOnlySelected(false); }}>
                Vaciar selección
              </button>
              <button type="button" className={primaryButtonClass} disabled={!chosen.length} onClick={startDownload}>
                Descargar PDF
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
