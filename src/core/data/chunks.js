import { throwIfError } from "./errors";
import { supabase } from "./supabase";

const SUPABASE_CHUNK_SIZE = 1000;

/**
 * Ejecuta consultas paginadas usando .range(from, to) para obtener la totalidad
 * de los datos sin verse truncado por el límite por defecto de 1000 filas de Supabase/PostgREST.
 *
 * @param {Function} queryBuilderFn Función que recibe (from, to) y retorna la promesa del query de Supabase
 * @param {number} [chunkSize=SUPABASE_CHUNK_SIZE] Tamaño de cada bloque de filas
 * @returns {Promise<Array>} Array con todos los registros consolidados
 */
export async function fetchAllInChunks(queryBuilderFn, chunkSize = SUPABASE_CHUNK_SIZE) {
  const allResults = [];
  let from = 0;
  let hasMore = true;

  while (hasMore) {
    const to = from + chunkSize - 1;
    const data = throwIfError(await queryBuilderFn(from, to));
    if (!data || data.length === 0) {
      break;
    }
    allResults.push(...data);
    if (data.length < chunkSize) {
      hasMore = false;
    } else {
      from += chunkSize;
    }
  }

  return allResults;
}

/**
 * Inserta o actualiza registros por lotes (chunks) para evitar superar límites
 * de tamaño de payload o timeouts en Supabase.
 */
export async function bulkUpsertInChunks(tableName, records, options = {}, chunkSize = 500) {
  if (!Array.isArray(records) || records.length === 0) return;
  for (let i = 0; i < records.length; i += chunkSize) {
    const chunk = records.slice(i, i + chunkSize);
    throwIfError(await supabase.from(tableName).upsert(chunk, options));
  }
}
