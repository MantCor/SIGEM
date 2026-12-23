/**
 * Tareas de un trabajo extra. Cada una puede llevar su anexo, que el mantenedor
 * lee al abrir esa tarea.
 */
import { useRef, useState } from "react";
import { inputClass } from "@/components/metricas/controls";
import { newTask, splitTaskLines } from "./extraTasks";

export default function TaskListEditor({ tasks, onChange }) {
  const addButton = useRef(null);
  const [focusId, setFocusId] = useState(null);
  const [removed, setRemoved] = useState(null);

  const change = (next) => {
    setRemoved(null);
    onChange(next);
  };
  const update = (id, patch) => change(tasks.map((task) => (task.id === id ? { ...task, ...patch } : task)));
  const insertAfter = (index, added) => {
    setFocusId(added.at(-1).id);
    change([...tasks.slice(0, index + 1), ...added, ...tasks.slice(index + 1)]);
  };
  const remove = (message, next) => {
    onChange(next);
    setRemoved({ message, tasks });
    addButton.current?.focus();
  };

  const paste = (event, task, index) => {
    const lines = splitTaskLines(event.clipboardData.getData("text"));
    if (lines.length < 2) return;
    event.preventDefault();
    if (task.text.trim()) {
      insertAfter(index, lines.map(newTask));
      return;
    }
    const added = lines.slice(1).map(newTask);
    setFocusId(added.at(-1).id);
    change([
      ...tasks.slice(0, index),
      { ...task, text: lines[0] },
      ...added,
      ...tasks.slice(index + 1),
    ]);
  };

  return (
    <div role="group" aria-labelledby="extra-tasks-title" className="space-y-3">
      <div>
        <h3 id="extra-tasks-title" className="text-sm font-semibold">
          Tareas
        </h3>
        <p className="muted">
          Escribe una por casilla. Si no pones ninguna, la tarea será el trabajo de arriba.
        </p>
      </div>

      <ol className="space-y-2">
        {tasks.map((task, index) => {
          const number = index + 1;
          // Con el anexo en blanco, ofrece copiar el primero que ya esté escrito.
          const source = task.annex?.trim() ? -1 : tasks.findIndex((other) => other.annex?.trim());
          return (
            <li key={task.id} className="rounded-lg border border-line p-2">
              <div className="flex items-center gap-2">
                <span aria-hidden="true" className="w-5 shrink-0 text-right text-sm text-ink-2 tabular-nums">
                  {number}.
                </span>
                <input
                  type="text"
                  aria-label={`Tarea ${number}`}
                  className={inputClass}
                  value={task.text}
                  placeholder={index ? "Otra tarea" : "Ej.: Soltar la correa antigua"}
                  autoFocus={task.id === focusId}
                  autoComplete="off"
                  enterKeyHint="next"
                  onChange={(event) => update(task.id, { text: event.target.value })}
                  onPaste={(event) => paste(event, task, index)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    // Enter pasa a la tarea siguiente, no crea el trabajo.
                    event.preventDefault();
                    if (task.text.trim()) insertAfter(index, [newTask()]);
                  }}
                />
                {tasks.length > 1 ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    aria-label={`Quitar tarea ${number}`}
                    onClick={() => {
                      const next = tasks.filter(({ id }) => id !== task.id);
                      if (task.text.trim() || task.annex?.trim()) remove(`Quitaste la tarea ${number}.`, next);
                      else change(next);
                    }}
                  >
                    <svg aria-hidden="true" className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <path d="M6 6l12 12M18 6 6 18" />
                    </svg>
                  </button>
                ) : null}
              </div>

              {task.annex === null ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm mt-1 ml-7"
                  aria-label={`Agregar anexo a la tarea ${number}`}
                  onClick={() => update(task.id, { annex: "" })}
                >
                  + Agregar anexo
                </button>
              ) : (
                <div className="mt-2 ml-7 space-y-1">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-ink-2">Anexo de la tarea {number}</span>
                    <textarea
                      className={inputClass}
                      rows={3}
                      value={task.annex}
                      placeholder="Medidas de seguridad o instrucciones que hay que leer antes de empezar"
                      autoFocus
                      onChange={(event) => update(task.id, { annex: event.target.value })}
                    />
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {source >= 0 ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => update(task.id, { annex: tasks[source].annex })}
                      >
                        Usar el de la tarea {source + 1}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Quitar anexo de la tarea ${number}`}
                      onClick={() => {
                        const next = tasks.map((item) => (item.id === task.id ? { ...item, annex: null } : item));
                        if (task.annex.trim()) remove(`Quitaste el anexo de la tarea ${number}.`, next);
                        else change(next);
                      }}
                    >
                      Quitar anexo
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button
          ref={addButton}
          type="button"
          className="btn"
          onClick={() => insertAfter(tasks.length - 1, [newTask()])}
        >
          + Agregar tarea
        </button>
        <p role="status" className="text-sm text-ink-2">
          {removed ? (
            <>
              {removed.message}{" "}
              <button
                type="button"
                className="min-h-8 font-medium text-accent-ink underline"
                onClick={() => change(removed.tasks)}
              >
                Deshacer
              </button>
            </>
          ) : null}
        </p>
      </div>
    </div>
  );
}
