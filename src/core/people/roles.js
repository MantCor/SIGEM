/** Roles que crea el administrador. */
import { cleanName } from "@/shared/names";
import {
  bulkUpsertInChunks,
  supabase,
  setCacheItem,
  isMissingInDatabase,
  getCacheItem,
  MIGRATION_HINT,
  toRejection,
  requireConnection,
} from "@/core/data";
import { runCatalogQuery, checkCatalog, requireSavedRow } from "./catalog";
import { BUILT_IN_ROLES, VIEWS } from "./views";
import { notifyUsersChanged } from "./users";

const CACHE_ROLES_KEY = "sigem_cache_roles";

/**
 * Roles creados por el administrador. Cada uno usa una de las vistas de la
 * página; la vista se guarda también en usuarios.role, que es lo que revisan
 * los permisos. `available` es falso si el servidor aún no tiene la tabla.
 */
export async function listRoles() {
  if (navigator.onLine) {
    try {
      const roles = await runCatalogQuery(
        supabase.from("roles").select("*").order("name", { ascending: true }),
      );
      await setCacheItem(CACHE_ROLES_KEY, roles);
      return { available: true, roles };
    } catch (err) {
      if (isMissingInDatabase(err)) return { available: false, roles: [] };
      console.warn("[SIGEM] No se pudieron leer los roles, se usa la caché.", err);
    }
  }
  return { available: true, roles: (await getCacheItem(CACHE_ROLES_KEY)) || [] };
}

const explainRoleError = (error) => {
  if (error?.isExplained) return error;
  if (isMissingInDatabase(error)) return new Error(MIGRATION_HINT);
  if (["23505", "23514"].includes(error?.code)) {
    return new Error("Ya existe un rol con ese nombre.");
  }
  if (["23503", "23001"].includes(error?.code)) {
    return new Error("Hay usuarios con este rol. Cámbialos a otro antes de eliminarlo.");
  }
  return toRejection(error);
};

/** Crea un rol o, si trae id, lo modifica. */
export async function saveRole({ id, name, view }) {
  requireConnection("guardar un rol");
  const values = { name: cleanName(name), view };
  const table = supabase.from("roles");
  try {
    await checkCatalog("roles", {
      id,
      name: values.name,
      builtInNames: BUILT_IN_ROLES.map((key) => VIEWS[key].label),
    });
    return requireSavedRow(
      await runCatalogQuery(
        id ? table.update(values).eq("id", id).select() : table.insert(values).select(),
      ),
    );
  } catch (err) {
    throw explainRoleError(err);
  } finally {
    // También si falló: la lista en pantalla puede estar atrasada.
    notifyUsersChanged("roles-updated");
  }
}

export async function deleteRole(id) {
  requireConnection("eliminar un rol");
  try {
    await checkCatalog("roles", { id });
    requireSavedRow(await runCatalogQuery(supabase.from("roles").delete().eq("id", id).select()));
  } catch (err) {
    throw explainRoleError(err);
  } finally {
    notifyUsersChanged("roles-updated");
  }
}

/** Vuelve a cargar los roles de un respaldo. */
export const restoreRoles = (roles) =>
  bulkUpsertInChunks("roles", roles.map(({ id, name, view }) => ({ id, name, view })), { onConflict: "id" });
