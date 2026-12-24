/** Especialidades que crea el administrador, guardadas en el servidor. */
import { cleanName } from "@/shared/names";
import {
  bulkUpsertInChunks,
  supabase,
  isMissingInDatabase,
  MIGRATION_HINT,
  toRejection,
  requireConnection,
} from "@/core/data";
import { getSpecialities, setCustomSpecialities } from "./specialities";
import { runCatalogQuery, checkCatalog, requireSavedRow } from "./catalog";

/** Lee las especialidades propias y actualiza la lista que usa toda la página. */
export async function loadSpecialities() {
  if (navigator.onLine) {
    try {
      setCustomSpecialities(
        await runCatalogQuery(supabase.from("especialidades").select("id, name, code")),
      );
    } catch (err) {
      if (isMissingInDatabase(err)) {
        setCustomSpecialities([]);
        return { available: false };
      }
      console.warn("[SIGEM] No se pudieron leer las especialidades, se usan las guardadas.", err);
    }
  }
  return { available: true };
}

const explainSpecialityError = (error) => {
  if (error?.isExplained) return error;
  if (isMissingInDatabase(error)) return new Error(MIGRATION_HINT);
  if (["23505", "23514"].includes(error?.code)) {
    return new Error("Ya existe una especialidad con ese nombre o ese código.");
  }
  if (["23503", "23001"].includes(error?.code)) {
    return new Error("Hay personas u órdenes con esta especialidad, así que no se puede eliminar.");
  }
  return toRejection(error);
};

/** Crea una especialidad o, si trae id, la modifica. */
export async function saveSpeciality({ id, name, code }) {
  requireConnection("guardar una especialidad");
  const values = { name: cleanName(name), code: code || null };
  const table = supabase.from("especialidades");
  try {
    await checkCatalog("especialidades", {
      id,
      name: values.name,
      builtInNames: getSpecialities().filter((s) => s.builtIn).map((s) => s.name),
    });
    return requireSavedRow(
      await runCatalogQuery(
        id ? table.update(values).eq("id", id).select() : table.insert(values).select(),
      ),
    );
  } catch (err) {
    throw explainSpecialityError(err);
  } finally {
    await loadSpecialities();
  }
}

export async function deleteSpeciality(id) {
  requireConnection("eliminar una especialidad");
  try {
    await checkCatalog("especialidades", { id });
    requireSavedRow(
      await runCatalogQuery(supabase.from("especialidades").delete().eq("id", id).select()),
    );
  } catch (err) {
    throw explainSpecialityError(err);
  } finally {
    await loadSpecialities();
  }
}

/** Vuelve a cargar las especialidades de un respaldo. */
export async function restoreSpecialities(specialities) {
  if (!specialities.length) return;
  await bulkUpsertInChunks("especialidades", specialities, { onConflict: "id" });
  await loadSpecialities();
}
