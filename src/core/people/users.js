/** Personas que usan SIGEM: consultarlas, crearlas, modificarlas y sus contraseñas. */
import { toInt } from "@/shared/toInt";
import { nowISO } from "@/shared/timezone";
import {
  getCacheItem,
  fetchAllInChunks,
  supabase,
  setCacheItem,
  getIsolatedAuthClient,
  throwIfError,
  describeRejection,
  requireConnection,
  isMissingInDatabase,
  MIGRATION_HINT,
  isTransientError,
  toRejection,
  bulkUpsertInChunks,
  enqueueMutation,
  registerMutations,
} from "@/core/data";

const CACHE_USERS_KEY = "sigem_cache_users";

export function notifyUsersChanged(reason = "users-updated") {
  try {
    window.dispatchEvent(
      new CustomEvent("users:changed", { detail: { reason, ts: Date.now() } }),
    );
  } catch { }
}

/** Todas las personas tal como están en el servidor. */
export const fetchUsers = () =>
  fetchAllInChunks((from, to) =>
    supabase.from("usuarios").select("*").order("code", { ascending: true }).range(from, to),
  );

export const readStoredUsers = async () => (await getCacheItem(CACHE_USERS_KEY)) || [];

export async function listUsers() {
  if (!navigator.onLine) {
    const cached = await readStoredUsers();
    return cached.map((u) => ({ ...u, active: u.state }));
  }

  try {
    const data = await fetchUsers();
    await setCacheItem(CACHE_USERS_KEY, data);
    return data.map((u) => ({ ...u, active: u.state }));
  } catch (err) {
    console.warn("[Offline Mode] Usando base de usuarios local en caché.", err);
    const cached = await readStoredUsers();
    return cached.map((u) => ({ ...u, active: u.state }));
  }
}

export async function listActiveMaintainers() {
  if (!navigator.onLine) {
    const cached = await readStoredUsers();
    return cached
      .filter((u) => u.role === "mantenedor" && (u.active ?? u.state) !== false)
      .map((u) => ({
        code: u.code,
        name: u.name,
        speciality: u.speciality,
      }));
  }

  try {
    const { data, error } = await supabase
      .from("usuarios")
      .select("code, name, speciality, role, state")
      .eq("role", "mantenedor")
      .eq("state", true)
      .order("name", { ascending: true });

    if (error) throw error;
    return (data || []).map((u) => ({
      code: u.code,
      name: u.name,
      speciality: u.speciality,
    }));
  } catch (err) {
    console.warn("[listActiveMaintainers] Error o modo offline, usando caché:", err);
    const cached = await readStoredUsers();
    return cached
      .filter((u) => u.role === "mantenedor" && (u.active ?? u.state) !== false)
      .map((u) => ({
        code: u.code,
        name: u.name,
        speciality: u.speciality,
      }));
  }
}

export async function getUser(code) {
  const numericCode = toInt(code);
  if (!navigator.onLine) {
    const cached = await readStoredUsers();
    const user = cached.find((u) => toInt(u.code) === numericCode);
    return user ? { ...user, active: user.state } : null;
  }

  try {
    const { data, error } = await supabase
      .from("usuarios")
      .select("*")
      .eq("code", numericCode)
      .maybeSingle();
    if (error) throw error;
    return data ? { ...data, active: data.state } : null;
  } catch {
    const cached = await readStoredUsers();
    const user = cached.find((u) => toInt(u.code) === numericCode);
    return user ? { ...user, active: user.state } : null;
  }
}

export async function addUser({
  code,
  name,
  role,
  roleId,
  speciality = null,
  area,
  machines,
  link,
  active = true,
  password,
  signature = null,
}) {
  const numericCode = toInt(code);
  const fakeEmail = `${numericCode}@sistema.local`;
  const timestamp = nowISO();

  if (!navigator.onLine)
    throw new Error(
      "No hay conexión a internet para crear credenciales de autenticación.",
    );

  // Crear encima de un código existente reemplazaría a esa persona.
  if (await getUser(numericCode)) {
    throw new Error(`Ya existe un usuario con el código ${numericCode}.`);
  }

  const authClient = getIsolatedAuthClient();
  let authUserId = null;

  try {
    const { data: authData, error: authError } = await authClient.auth.signUp({
      email: fakeEmail,
      password: password,
    });

    // La cuenta puede haber quedado creada sin perfil en un intento anterior.
    if (authError?.status === 422 || authError?.message?.includes("already")) {
      const { data: signedIn } = await authClient.auth.signInWithPassword({
        email: fakeEmail,
        password,
      });
      authUserId = signedIn?.user?.id;
      if (!authUserId) {
        throw new Error(
          "ese código ya tiene una cuenta antigua con otra contraseña. Usa otro código o la contraseña anterior",
        );
      }
    } else if (authError) {
      throw authError;
    } else {
      authUserId = authData?.user?.id;
    }
  } catch (err) {
    throw new Error(`Error en el registro de credenciales: ${err.message}`);
  }

  if (!authUserId) {
    throw new Error(
      "No se pudo enlazar el perfil con el sistema de autenticación de Supabase.",
    );
  }

  const profile = {
    id: authUserId,
    code: numericCode,
    name: name.trim(),
    role: role.trim(),
    speciality: toInt(speciality) ?? null,
    state: !!active,
    signature: signature ?? null,
    created_at: timestamp,
    updated_at: timestamp,
  };
  if (roleId !== undefined) profile.role_id = roleId;
  if (area !== undefined) profile.area = area;
  if (machines !== undefined) profile.machines = machines;
  if (link !== undefined) profile.vinculo = link;

  try {
    throwIfError(
      await supabase.from("usuarios").upsert(profile, { onConflict: "code" }),
    );
  } catch (err) {
    throw new Error(
      `La cuenta se creó, pero su perfil no: ${describeRejection(err)} Vuelve a guardar para reintentar.`,
    );
  }

  notifyUsersChanged("add-user");
}

/** Reemplaza la contraseña temporal de quien inició sesión por una propia. */
export async function createOwnPassword(password) {
  requireConnection("crear tu contraseña");
  try {
    throwIfError(await supabase.rpc("crear_clave_propia", { p_clave: password }));
  } catch (err) {
    // 22023: el servidor explica qué le falta a la contraseña.
    throw new Error(err?.code === "22023" ? err.message : describeRejection(err));
  }
}

/**
 * Cambia la contraseña de una persona. Solo funciona para administradores; si no
 * es la suya, el servidor la marca como temporal.
 */
async function changeUserPassword(code, password) {
  requireConnection("cambiar una contraseña");
  try {
    throwIfError(
      await supabase.rpc("cambiar_clave_usuario", {
        p_codigo: code,
        p_clave: password,
      }),
    );
  } catch (err) {
    if (isMissingInDatabase(err)) {
      throw new Error(`No se cambió la contraseña. ${MIGRATION_HINT}`);
    }
    throw new Error(`No se cambió la contraseña. ${describeRejection(err)}`);
  }
}

export async function updateUser(code, patch = {}) {
  const numericCode = toInt(code);
  const updates = {};
  if (patch.name !== undefined) updates.name = String(patch.name).trim();
  if (patch.role !== undefined) updates.role = String(patch.role).trim();
  if (patch.roleId !== undefined) updates.role_id = patch.roleId;
  if (patch.area !== undefined) updates.area = patch.area;
  if (patch.machines !== undefined) updates.machines = patch.machines;
  if (patch.link !== undefined) updates.vinculo = patch.link;
  if (patch.active !== undefined) updates.state = !!patch.active;
  if (patch.signature !== undefined) updates.signature = patch.signature;
  if (patch.speciality !== undefined)
    updates.speciality = patch.speciality ? toInt(patch.speciality) : null;
  updates.updated_at = nowISO();

  if (patch.password) await changeUserPassword(numericCode, patch.password);

  let saved = false;
  if (navigator.onLine) {
    try {
      const rows = throwIfError(
        await supabase
          .from("usuarios")
          .update(updates)
          .eq("code", numericCode)
          .select("code"),
      );
      if (!rows?.length) {
        throw Object.assign(new Error("sin permiso"), { status: 403 });
      }
      saved = true;
    } catch (err) {
      if (!isTransientError(err)) throw toRejection(err);
    }
  }
  if (!saved) enqueueMutation("update-user", { code: numericCode, updates });

  const cachedUsers = await readStoredUsers();
  await setCacheItem(
    CACHE_USERS_KEY,
    cachedUsers.map((u) =>
      toInt(u.code) === numericCode ? { ...u, ...updates } : u,
    ),
  );

  notifyUsersChanged("update-user");
}

/** Vuelve a cargar las personas de un respaldo. */
export async function restoreUsers(users, { withRoles }) {
  if (!users.length) return;
  if (navigator.onLine) {
    // Sin la actualización del servidor, los usuarios no tienen área ni máquinas.
    const withWorkData =
      users.some((user) => user.machines !== undefined) &&
      !(await supabase.from("usuarios").select("machines").limit(1)).error;
    await bulkUpsertInChunks(
      "usuarios",
      users.map((user) => ({
        id: user.id,
        code: toInt(user.code),
        name: user.name,
        role: user.role,
        speciality: user.speciality,
        state: user.state ?? user.active ?? true,
        signature: user.signature || null,
        created_at: user.created_at || nowISO(),
        updated_at: nowISO(),
        ...(withRoles ? { role_id: user.role_id ?? null } : {}),
        ...(withWorkData
          ? { area: user.area ?? null, machines: user.machines ?? null, vinculo: user.vinculo ?? null }
          : {}),
      })),
      { onConflict: "code" },
    );
  } else {
    users.forEach((user) => enqueueMutation("update-user", { code: toInt(user.code), updates: user }));
  }

  const stored = new Map((await readStoredUsers()).map((user) => [toInt(user.code), user]));
  users.forEach((user) => stored.set(toInt(user.code), { ...user, state: user.state ?? user.active }));
  await setCacheItem(CACHE_USERS_KEY, [...stored.values()]);
}

// Cómo se envía el cambio de una persona que quedó en la cola sin conexión.
registerMutations({
  "update-user": async ({ code, updates }) =>
    throwIfError(await supabase.from("usuarios").update(updates).eq("code", code)),
});
