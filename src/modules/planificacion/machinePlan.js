/** Máquinas con y sin mantención cada día. */
import { formatChileISODate } from "@/shared/timezone";
import {
  fetchAllInChunks,
  supabase,
  isMissingInDatabase,
  toRejection,
  requireConnection,
  throwIfError,
  MIGRATION_HINT,
} from "@/core/data";
import { canReadMachine } from "@/core/people";
import { getMachineLabel } from "@/core/machines";
import { getMachineStates, splitCellKey, getMachineRequests, isBlocked } from "./maintenancePlan";
import { requireAdmin } from "./requireAdmin";

// Máquinas bloqueadas por no mantención ese día. Si no se puede saber (sin
// conexión o sin la tabla), no se impide planificar.
export const listBlockedMachines = async (day) => {
  try {
    const { changes } = await listMachinePlan({ from: day, to: day });
    return new Set(
      [...getMachineStates(changes)]
        .filter(([, state]) => state === "sin")
        .map(([key]) => splitCellKey(key).maquina),
    );
  } catch {
    return new Set();
  }
};

/**
 * Cada cambio es una fila nueva: vale la última de cada día y máquina, y las
 * anteriores quedan como historial. `available` es falso si el servidor aún no
 * tiene la tabla.
 */
export async function listMachinePlan({ from, to }) {
  if (!navigator.onLine) return { available: true, offline: true, changes: [] };
  try {
    const changes = await fetchAllInChunks((start, end) =>
      supabase
        .from("plan_maquinas")
        .select("*")
        .gte("fecha", from)
        .lte("fecha", to)
        .order("id", { ascending: true })
        .range(start, end),
    );
    return { available: true, changes: changes.filter(({ maquina }) => canReadMachine(maquina)) };
  } catch (err) {
    if (isMissingInDatabase(err)) return { available: false, changes: [] };
    throw toRejection(err);
  }
}

// Solicitudes de máquinas de hoy en adelante, con el plan de esos días.
export async function listMachineRequests() {
  const asked = await fetchAllInChunks((start, end) =>
    supabase
      .from("plan_maquinas")
      .select("*")
      .eq("estado", "solicitada")
      .gte("fecha", formatChileISODate())
      .order("id", { ascending: true })
      .range(start, end),
  ).catch((err) => {
    if (isMissingInDatabase(err)) return [];
    throw err;
  });
  if (!asked.length) return { requests: [], changes: [] };
  const dates = asked.map((row) => row.fecha).sort();
  const { changes } = await listMachinePlan({ from: dates[0], to: dates.at(-1) });
  const states = getMachineStates(changes);
  const groups = new Map();
  for (const [key, row] of getMachineRequests(changes).pending) {
    // Sobre una máquina bloqueada se pide quitar la anulación; sobre otra, anularla.
    const kind = states.get(key) === "sin" ? "unlock" : "block";
    const id = [kind, row.created_at, row.por_code, row.motivo].join("|");
    const group = groups.get(id) ?? { id, kind, by: row.por_name, at: row.created_at, reason: row.motivo, keys: [] };
    group.keys.push(key);
    groups.set(id, group);
  }
  return { requests: [...groups.values()], changes };
}

/**
 * Antes de pedir o responder: otra persona pudo cambiar esas máquinas mientras
 * tanto. `blocked` y `asked` son cómo tienen que estar todavía.
 */
export async function assertMachineCells(keys, { blocked, asked }) {
  const dates = keys.map((key) => splitCellKey(key).fecha).sort();
  const { changes } = await listMachinePlan({ from: dates[0], to: dates.at(-1) });
  const states = getMachineStates(changes);
  const { pending } = getMachineRequests(changes);
  const isSame = (key) =>
    (states.get(key) === "sin") === blocked && (asked === undefined || pending.has(key) === asked);
  if (keys.every(isSame)) return;
  window.dispatchEvent(new Event("machine-plan:changed"));
  throw new Error("Otra persona cambió esto recién. Cierra la ventana para ver cómo quedó.");
}

/**
 * Una máquina bloqueada solo cambia con `unlock`: así una pantalla que quedó
 * atrasada no quita sin querer una anulación.
 *
 * @param {Array<{ fecha: string, maquina: string, estado: "con"|"sin"|"quitada"|"solicitada"|"rechazada", motivo?: string }>} changes
 */
export async function saveMachinePlan(changes, { reason, by, unlock = false } = {}) {
  if (!changes.length) return;
  if (changes.some(({ estado }) => estado !== "solicitada")) {
    requireAdmin(by, "cambiar las máquinas con mantención");
  }
  requireConnection("guardar las máquinas de la semana");
  const opening = changes.filter(({ estado }) => ["con", "quitada"].includes(estado));
  if (opening.length && !unlock) {
    const dates = opening.map(({ fecha }) => fecha).sort();
    const states = getMachineStates(
      (await listMachinePlan({ from: dates[0], to: dates.at(-1) })).changes,
    );
    const blocked = opening.find(({ fecha, maquina }) => isBlocked({ states }, fecha, maquina));
    if (blocked) {
      window.dispatchEvent(new Event("machine-plan:changed"));
      throw new Error(
        `${getMachineLabel(blocked.maquina)} se bloqueó por no mantención mientras tanto. Antes hay que quitar la anulación.`,
      );
    }
  }
  try {
    throwIfError(
      await supabase.from("plan_maquinas").insert(
        changes.map((change) => ({
          ...change,
          motivo: (change.motivo || reason || "").slice(0, 200) || null,
          por_code: by?.code ?? null,
          por_name: by?.name ?? null,
        })),
      ),
    );
  } catch (err) {
    throw isMissingInDatabase(err) ? new Error(MIGRATION_HINT) : toRejection(err);
  }
  window.dispatchEvent(new Event("machine-plan:changed"));
}

const PLAN_REFRESH = 60000;

/**
 * Llama a `refresh` cuando el plan de máquinas pudo cambiar: aquí mismo, o por
 * otra persona al volver a la pestaña y cada minuto. Devuelve cómo detenerlo.
 */
export function watchMachinePlan(refresh) {
  const whenVisible = () => {
    if (document.visibilityState === "visible") refresh();
  };
  const timer = setInterval(whenVisible, PLAN_REFRESH);
  window.addEventListener("machine-plan:changed", refresh);
  window.addEventListener("online", refresh);
  document.addEventListener("visibilitychange", whenVisible);
  return () => {
    clearInterval(timer);
    window.removeEventListener("machine-plan:changed", refresh);
    window.removeEventListener("online", refresh);
    document.removeEventListener("visibilitychange", whenVisible);
  };
}
