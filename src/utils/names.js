/** Nombres que escribe el administrador (roles y especialidades). */

export const MAX_NAME_LENGTH = 40;

/** Quita espacios de más y caracteres invisibles que llegan al copiar y pegar. */
export const cleanName = (text) =>
  String(text ?? "")
    .normalize("NFC")
    .replace(/[\p{Cf}\p{Cc}]/gu, (char) => (/\s/.test(char) ? " " : ""))
    .replace(/\s+/g, " ")
    .trim();

/**
 * Dos nombres con la misma clave son el mismo: no cuentan mayúsculas, tildes,
 * signos ni el plural ("Mantenedores" es "Mantenedor"). La base de datos usa la
 * misma regla en sigem_clave_nombre().
 */
export const getNameKey = (text) =>
  cleanName(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/([a-z]{3})(es|s|e)(?= |$)/g, "$1");

/** Devuelve el problema del nombre, o "" si se puede usar. */
export function getNameError(text, takenNames, what) {
  const name = cleanName(text);
  if (!name) return `Escribe el nombre ${what}.`;
  if (name.length > MAX_NAME_LENGTH) return `Usa ${MAX_NAME_LENGTH} caracteres o menos.`;
  if (!/[a-z]{2}/i.test(name.normalize("NFD").replace(/[\u0300-\u036f]/g, ""))) {
    return "El nombre debe tener letras.";
  }
  const taken = takenNames.find((other) => getNameKey(other) === getNameKey(name));
  return taken ? `Ya existe «${taken}». Usa otro nombre.` : "";
}
