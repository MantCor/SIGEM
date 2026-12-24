import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useCallback,
} from "react";
import { supabase } from "@/utils/supabase";
import { createOwnPassword, getUserById, limitToMachinesOf, loadSpecialities } from "@/utils/APIdb";

const AuthContext = createContext(null);

const describeLoginError = (error) => {
  if (error.code === "invalid_credentials" || error.status === 400) {
    return "Código o contraseña incorrectos.";
  }
  if (error.status === 429) {
    return "Demasiados intentos. Espera un minuto y vuelve a probar.";
  }
  if (!error.status || error.status >= 500) {
    return "No hay conexión con el servidor. Revisa la red y vuelve a intentar.";
  }
  return "No se pudo iniciar sesión. Vuelve a intentar.";
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const emitAuthUserChanged = useCallback((payload) => {
    try {
      window.dispatchEvent(
        new CustomEvent("auth:user-changed", { detail: payload || null }),
      );
    } catch {}
  }, []);

  const mapProfile = useCallback((profile) => {
    if (!profile) return null;
    return {
      code: profile.code,
      name: profile.name,
      role: profile.role,
      speciality: profile.speciality,
      area: profile.area,
      machines: profile.machines,
      hasTemporaryPassword: profile.clave_temporal === true,
      roleName: profile.role_name ?? null,
      active: profile.active ?? profile.state,
    };
  }, []);

  // Abre la sesión con el perfil dado, o la cierra si la cuenta fue desactivada.
  const openSession = useCallback(
    async (profile) => {
      if (!profile) return null;
      if ((profile.active ?? profile.state) === false) {
        await supabase.auth.signOut();
        setUser(null);
        return null;
      }
      const mappedUser = mapProfile(profile);
      limitToMachinesOf(mappedUser);
      setUser(mappedUser);
      localStorage.setItem("sigem_active_user", JSON.stringify(mappedUser));
      emitAuthUserChanged(mappedUser);
      return mappedUser;
    },
    [emitAuthUserChanged, mapProfile],
  );

  useEffect(() => {
    const bootstrapAuth = async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (session?.user?.id) {
          await openSession(await getUserById(session.user.id));
        }
      } catch (err) {
        console.warn(
          "[AuthContext] Error durante la inicialización de sesión:",
          err,
        );
      } finally {
        setLoading(false);
      }
    };

    bootstrapAuth();
    loadSpecialities();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === "SIGNED_IN" && session?.user?.id) {
        try {
          await openSession(await getUserById(session.user.id));
        } catch (err) {
          console.warn("[AuthContext] No se pudo leer el perfil:", err);
        }
      } else if (event === "SIGNED_OUT") {
        setUser(null);
        localStorage.removeItem("sigem_active_user");
        emitAuthUserChanged(null);
      }
    });

    return () => subscription.unsubscribe();
  }, [emitAuthUserChanged, openSession]);

  const login = useCallback(
    async ({ code, password }) => {
      try {
        const fakeEmail = `${code}@sistema.local`;

        const { data, error } = await supabase.auth.signInWithPassword({
          email: fakeEmail,
          password: password,
        });

        if (error) throw new Error(describeLoginError(error));

        const profile = await getUserById(data.user.id);
        if (!profile) {
          await supabase.auth.signOut();
          throw new Error(
            "Esta cuenta no tiene un perfil en SIGEM. Pide al administrador que la revise.",
          );
        }

        const mappedUser = await openSession(profile);
        if (!mappedUser) {
          throw new Error("Usuario deshabilitado. Contacte al administrador.");
        }
        return { ok: true, user: mappedUser };
      } catch (err) {
        return { ok: false, error: err.message || "No se pudo iniciar sesión." };
      }
    },
    [openSession],
  );

  const createPassword = useCallback(
    async (password) => {
      await createOwnPassword(password);
      const { data } = await supabase.auth.getSession();
      const profile = await getUserById(data.session?.user?.id);
      await openSession(profile && { ...profile, clave_temporal: false });
    },
    [openSession],
  );

  const logout = useCallback(async () => {
    await supabase.auth.signOut();
    setUser(null);
    localStorage.removeItem("sigem_active_user");
    emitAuthUserChanged(null);
  }, [emitAuthUserChanged]);

  const value = useMemo(
    () => ({ user, loading, login, logout, createPassword }),
    [user, loading, login, logout, createPassword],
  );

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center">
        Cargando aplicación...
      </div>
    );
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
