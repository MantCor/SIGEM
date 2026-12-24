/** Conexión con Supabase. Es el único archivo que crea clientes. */
import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = createClient(url, anonKey);

let isolatedAuthClient = null;

/** Cliente aparte para crear cuentas: así el administrador no pierde su propia sesión. */
export function getIsolatedAuthClient() {
  isolatedAuthClient ??= createClient(url || "http://localhost:8000", anonKey || "", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      storageKey: "sigem-isolated-admin-storage",
    },
  });
  return isolatedAuthClient;
}
