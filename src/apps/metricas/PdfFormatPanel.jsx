/** Formato del PDF: se aplica por igual a todas las órdenes elegidas. */
import { useState } from "react";
import { inputClass, Field, buttonClass } from "@/shared/form";
import {
  SECTIONS,
  FIELD_GROUPS,
  INLINE_FIELDS,
  TASK_COLUMNS,
  saveFormat,
  DEFAULT_FORMAT,
} from "./pdfFormat";

const toggleIn = (list, key) =>
  list.includes(key) ? list.filter((k) => k !== key) : [...list, key];

function Check({ checked, onChange, children }) {
  return (
    <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-800">
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-blue-600"
        checked={checked}
        onChange={onChange}
      />
      {children}
    </label>
  );
}

function Group({ title, children }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-semibold text-slate-900">{title}</legend>
      {children}
    </fieldset>
  );
}

export default function PdfFormatPanel({ format, onChange }) {
  const [notice, setNotice] = useState("");
  const update = (patch) => {
    setNotice("");
    onChange({ ...format, ...patch });
  };
  const text = (key) => ({
    className: inputClass,
    value: format[key],
    onChange: (event) => update({ [key]: event.target.value }),
  });

  return (
    <div className="space-y-5 pt-3">
      <Group title="Encabezado">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Título"><input type="text" {...text("title")} /></Field>
          <Field label="Subtítulo"><input type="text" {...text("subtitle")} /></Field>
          <Field label="Código del documento"><input type="text" {...text("documentCode")} /></Field>
        </div>
      </Group>

      <Group title="Hoja">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Orientación">
            <select {...text("orientation")}>
              <option value="landscape">Horizontal</option>
              <option value="portrait">Vertical</option>
            </select>
          </Field>
          <Field label="Tamaño de letra">
            <select
              className={inputClass}
              value={format.fontSize}
              onChange={(event) => update({ fontSize: Number(event.target.value) })}
            >
              <option value={7}>Normal</option>
              <option value={8.5}>Grande</option>
              <option value={10}>Muy grande</option>
            </select>
          </Field>
          <Field label="Firmas">
            <select {...text("signatures")}>
              <option value="auto">Las registradas en SIGEM</option>
              <option value="blank">Espacio para firmar a mano</option>
              <option value="none">Sin firmas</option>
            </select>
          </Field>
        </div>
      </Group>

      <Group title="Partes que se imprimen">
        <div className="grid grid-cols-2 gap-2">
          {Object.entries(SECTIONS).map(([key, label]) => (
            <Check
              key={key}
              checked={format.sections[key]}
              onChange={() =>
                update({ sections: { ...format.sections, [key]: !format.sections[key] } })
              }
            >
              {label}
            </Check>
          ))}
        </div>
      </Group>

      <Group title="Datos de la orden">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {[...FIELD_GROUPS.flatMap((g) => g.fields), ...INLINE_FIELDS].map(({ key, label }) => (
            <Check
              key={key}
              checked={!format.hiddenFields.includes(key)}
              onChange={() => update({ hiddenFields: toggleIn(format.hiddenFields, key) })}
            >
              {label}
            </Check>
          ))}
        </div>
      </Group>

      <Group title="Columnas de las tareas">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {TASK_COLUMNS.map(({ key, title }) => (
            <Check
              key={key}
              checked={!format.hiddenColumns.includes(key)}
              onChange={() => update({ hiddenColumns: toggleIn(format.hiddenColumns, key) })}
            >
              {title.replace("\n", " ")}
            </Check>
          ))}
        </div>
      </Group>

      <Field label="Observación para todas las órdenes">
        <textarea
          className={`${inputClass} h-20 py-2`}
          value={format.note}
          onChange={(event) => update({ note: event.target.value })}
        />
      </Field>

      <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
        <button
          type="button"
          className={buttonClass}
          onClick={() => {
            saveFormat(format);
            setNotice("Guardado. Este equipo usará este formato la próxima vez.");
          }}
        >
          Guardar como formato habitual
        </button>
        <button type="button" className={buttonClass} onClick={() => update(DEFAULT_FORMAT)}>
          Volver al original
        </button>
        <span role="status" className="text-sm text-emerald-800">{notice}</span>
      </div>
    </div>
  );
}
