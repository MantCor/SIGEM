/** Cambia los textos de una orden solo para el PDF; la orden no se modifica. */
import {
  FIELD_GROUPS,
  INLINE_FIELDS,
  TASK_COLUMNS,
  getDocument,
} from "./pdfFormat";
import { Field, buttonClass, inputClass } from "./controls";

const areaClass = `${inputClass} h-auto min-h-9 py-1.5`;

export default function PdfOrderEditor({ order, format, edit, onChange }) {
  const doc = getDocument(order, edit);
  const hidden = new Set(format.hiddenFields);
  const fields = [...FIELD_GROUPS.flatMap((g) => g.fields), ...INLINE_FIELDS].filter(
    (f) => !hidden.has(f.key) && !f.locked,
  );
  const columns = TASK_COLUMNS.filter((c) => !format.hiddenColumns.includes(c.key));
  const update = (patch) => onChange({ ...edit, ...patch });

  const setField = ({ key, value }, text) => {
    const next = { ...edit?.fields, [key]: text };
    // Si vuelve a quedar como en SIGEM, deja de contar como editado.
    if (text === String(value(order) ?? "")) delete next[key];
    update({ fields: next });
  };
  const setTask = (index, key, text) =>
    update({ tasks: doc.tasks.map((t, i) => (i === index ? { ...t, [key]: text } : t)) });
  const moveTask = (index, step) => {
    const tasks = [...doc.tasks];
    [tasks[index], tasks[index + step]] = [tasks[index + step], tasks[index]];
    update({ tasks });
  };

  return (
    <div className="space-y-5 pt-3">
      <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">
        Lo que cambies aquí solo afecta al PDF. La orden guardada en SIGEM no se modifica, y
        el documento lo indicará al pie. El estado, las fechas de ejecución y las firmas no
        se pueden reescribir.
      </p>

      <Field label="Observación para esta orden">
        <textarea
          className={`${areaClass} min-h-16`}
          value={doc.note}
          onChange={(event) => update({ note: event.target.value })}
        />
      </Field>

      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-slate-900">Datos</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {fields.map((field) => (
            <Field key={field.key} label={field.label}>
              <input
                type="text"
                className={inputClass}
                value={doc.fields[field.key]}
                onChange={(event) => setField(field, event.target.value)}
              />
            </Field>
          ))}
        </div>
      </fieldset>

      {format.sections.tareas ? (
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-slate-900">Tareas</legend>
          <ol className="space-y-3">
            {doc.tasks.map((task, index) => (
              <li key={index} className="rounded-lg border border-slate-200 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-900">Tarea {index + 1}</span>
                  <span className="flex gap-1">
                    <button
                      type="button"
                      className={`${buttonClass} h-8`}
                      disabled={index === 0}
                      onClick={() => moveTask(index, -1)}
                    >
                      Subir
                    </button>
                    <button
                      type="button"
                      className={`${buttonClass} h-8`}
                      disabled={index === doc.tasks.length - 1}
                      onClick={() => moveTask(index, 1)}
                    >
                      Bajar
                    </button>
                    <button
                      type="button"
                      className={`${buttonClass} h-8`}
                      onClick={() => update({ tasks: doc.tasks.filter((_, i) => i !== index) })}
                    >
                      Quitar
                    </button>
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {columns.map(({ key, title }) => {
                    const isLong = key === "descripcion" || key === "observacion";
                    const Tag = isLong ? "textarea" : "input";
                    return (
                      <div key={key} className={isLong ? "col-span-full" : ""}>
                        <Field label={title.replace("\n", " ")}>
                          <Tag
                            className={isLong ? areaClass : inputClass}
                            value={task[key] ?? ""}
                            onChange={(event) => setTask(index, key, event.target.value)}
                          />
                        </Field>
                      </div>
                    );
                  })}
                </div>
              </li>
            ))}
          </ol>
          <button
            type="button"
            className={`${buttonClass} mt-3`}
            onClick={() => update({ tasks: [...doc.tasks, {}] })}
          >
            Agregar tarea
          </button>
        </fieldset>
      ) : null}

      {format.sections.protocolos ? (
        <Field label="Protocolos de seguridad (uno por línea)">
          <textarea
            className={`${areaClass} min-h-28`}
            value={doc.protocols.join("\n")}
            onChange={(event) => update({ protocols: event.target.value.split("\n") })}
          />
        </Field>
      ) : null}
    </div>
  );
}
