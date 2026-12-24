/** Lo que comparten las listas que edita el administrador (roles y especialidades). */
import { getNameKey } from "@/shared/names";
import { throwIfError, supabase } from "@/core/data";

// Sin este límite, un servidor que no contesta dejaría la ventana esperando.
const CATALOG_TIMEOUT_MS = 10000;
export const runCatalogQuery = async (query) =>
  throwIfError(await query.abortSignal(AbortSignal.timeout(CATALOG_TIMEOUT_MS)));

const explained = (message) => Object.assign(new Error(message), { isExplained: true });

/**
 * Compara con lo que hay ahora en el servidor: la lista en pantalla puede tener
 * minutos y otra persona pudo crear, renombrar o eliminar algo.
 */
export async function checkCatalog(table, { id, name, builtInNames }) {
  const rows = await runCatalogQuery(supabase.from(table).select("id, name"));
  if (id && !rows.some((row) => row.id === id)) {
    throw explained("Ya no existe: otra persona lo eliminó.");
  }
  if (name === undefined) return;
  const key = getNameKey(name);
  const taken = [...builtInNames, ...rows.filter((row) => row.id !== id).map((row) => row.name)]
    .find((other) => getNameKey(other) === key);
  if (taken) throw explained(`Ya existe «${taken}». Usa otro nombre.`);
}

export const requireSavedRow = (rows) => {
  if (!rows?.length) throw Object.assign(new Error("sin permiso"), { status: 403 });
  return rows[0];
};
