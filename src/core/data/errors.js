/** Errores del servidor: cuáles se reintentan y cómo se le explican a la persona. */
export const throwIfError = (response) => {
  if (!response?.error) return response?.data;
  const error = new Error(response.error.message || "Error del servidor.");
  error.status = response.status;
  error.code = response.error.code;
  throw error;
};

// Solo tiene sentido reintentar lo que falló por la conexión o por el servidor.
// Un rechazo (permisos, datos inválidos) va a fallar siempre igual.
export const isTransientError = (error) => {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  const status = Number(error?.status) || 0;
  if (status) return status >= 500 || [401, 408, 429].includes(status);
  return /fetch|network|load failed|timeout|abort/i.test(error?.message || "");
};

export const describeRejection = (error) => {
  if (error?.status === 403 || error?.code === "42501") {
    return "El servidor no permite que tu usuario haga este cambio.";
  }
  if (Number(error?.status) === 401) {
    return "Tu sesión venció. Sal, vuelve a entrar e intenta de nuevo.";
  }
  if (isTransientError(error)) {
    return "El servidor no respondió. Revisa la conexión e intenta de nuevo.";
  }
  return `El servidor rechazó el cambio: ${error?.message || "motivo desconocido"}`;
};

export const toRejection = (error) =>
  Object.assign(new Error(describeRejection(error)), {
    status: error?.status,
    code: error?.code,
  });

export const MIGRATION_HINT =
  "Falta aplicar en el servidor la actualización de base de datos (supabase/migraciones).";

export const isMissingInDatabase = (error) =>
  ["42P01", "42883", "PGRST202", "PGRST205"].includes(error?.code);

export const requireConnection = (action) => {
  if (!navigator.onLine) throw new Error(`Necesitas conexión para ${action}.`);
};
