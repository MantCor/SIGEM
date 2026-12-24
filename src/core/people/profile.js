/** Perfil de la cuenta que inició sesión, también sin conexión. */
import {
  throwIfError,
  supabase,
  setCacheItem,
  isTransientError,
  toRejection,
  getCacheItem,
} from "@/core/data";
import { listRoles } from "./roles";
import { readStoredUsers } from "./users";

function getSupabaseSessionFallback() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.includes("auth-token") || key.includes("supabase.auth"))) {
        const data = JSON.parse(localStorage.getItem(key));
        const user = data?.user || data?.currentSession?.user;
        if (user?.email) return user;
      }
    }
  } catch (e) {
    console.error("[SIGEM] Error al leer LocalStorage en fallback de emergencia", e);
  }
  return null;
}

const readStoredJson = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return null;
  }
};

/**
 * Busca el perfil de la cuenta que inició sesión. Sin conexión usa lo último
 * que se supo de esa misma cuenta, nunca el perfil de otra persona que haya
 * usado antes el equipo.
 */
export async function getUserById(uuid) {
  if (!uuid) return null;
  const profileKey = `sigem_user_profile_${uuid}`;

  if (navigator.onLine) {
    try {
      const data = throwIfError(
        await supabase.from("usuarios").select("*").eq("id", uuid).maybeSingle(),
      );
      if (!data) return null;

      const { signature: _signature, ...rest } = data;
      const role = rest.role_id
        ? (await listRoles()).roles.find((r) => r.id === rest.role_id)
        : null;
      const profile = {
        ...rest,
        role_name: role?.name ?? null,
        active: data.state,
      };
      await setCacheItem(profileKey, profile);
      return profile;
    } catch (err) {
      if (!isTransientError(err)) throw toRejection(err);
      console.warn("[SIGEM] Sin conexión: se usa el último perfil conocido.", err);
    }
  }

  const stored = (await getCacheItem(profileKey)) || readStoredJson(profileKey);
  if (stored) return stored;

  const cachedUsers = await readStoredUsers();
  const listed = cachedUsers.find((u) => u.id === uuid);
  if (listed) return { ...listed, active: listed.state };

  // Último recurso sin conexión: el código viene en el correo de la sesión. Se
  // entra con la vista de menos permisos.
  const sessionUser = getSupabaseSessionFallback();
  if (sessionUser?.id === uuid && sessionUser.email?.includes("@sistema.local")) {
    const code = parseInt(sessionUser.email.split("@")[0], 10);
    if (Number.isFinite(code)) {
      return {
        code,
        name: "Operario Local",
        role: "mantenedor",
        speciality: null,
        active: true,
      };
    }
  }

  return null;
}
