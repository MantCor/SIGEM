let lastId = 0;

/** Tarea en blanco del formulario. `annex` es null mientras no se agrega uno. */
export const newTask = (text = "") => ({ id: (lastId += 1), text, annex: null });

/** Separa una lista copiada. Quita viñetas y números: SIGEM ya numera las tareas. */
export const splitTaskLines = (text) =>
  text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-•*·]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
