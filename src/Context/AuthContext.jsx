import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useCallback,
} from "react";
import { supabase } from "@/utils/supabase";
import { getUserById } from "@/utils/APIdb";

const AuthContext = createContext(null);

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
      active: profile.active ?? profile.state,
    };
  }, []);

  useEffect(() => {
    const bootstrapAuth = async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (session?.user?.id) {
          const profile = await getUserById(session.user.id);

          if (profile) {
            const mappedUser = mapProfile(profile);
            setUser(mappedUser);
            localStorage.setItem(
              "sigem_active_user",
              JSON.stringify(mappedUser),
            );
            emitAuthUserChanged(mappedUser);
          }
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

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === "SIGNED_IN" && session?.user?.id) {
        const profile = await getUserById(session.user.id);

        if (profile) {
          const mappedUser = mapProfile(profile);
          setUser(mappedUser);
          localStorage.setItem("sigem_active_user", JSON.stringify(mappedUser));
          emitAuthUserChanged(mappedUser);
        }
      } else if (event === "SIGNED_OUT") {
        setUser(null);
        localStorage.removeItem("sigem_active_user");
        emitAuthUserChanged(null);
      }
    });

    return () => subscription.unsubscribe();
  }, [emitAuthUserChanged, mapProfile]);

  const login = useCallback(
    async ({ code, password }) => {
      try {
        const fakeEmail = `${code}@sistema.local`;

        const { data, error } = await supabase.auth.signInWithPassword({
          email: fakeEmail,
          password: password,
        });

        if (error) throw error;

        const profile = await getUserById(data.user.id);

        if (!profile) {
          throw new Error("El usuario no tiene un perfil asignado.");
        }

        const isActive = profile.active ?? profile.state;
        if (!isActive) {
          await supabase.auth.signOut();
          throw new Error("Usuario deshabilitado. Contacte al administrador.");
        }

        const mappedUser = mapProfile(profile);
        localStorage.setItem("sigem_active_user", JSON.stringify(mappedUser));

        return { ok: true, user: mappedUser };
      } catch (err) {
        return { ok: false, error: err.message || "Credenciales inválidas" };
      }
    },
    [mapProfile],
  );

  const logout = useCallback(async () => {
    await supabase.auth.signOut();
    setUser(null);
    localStorage.removeItem("sigem_active_user");
    emitAuthUserChanged(null);
  }, [emitAuthUserChanged]);

  const value = useMemo(
    () => ({ user, loading, login, logout }),
    [user, loading, login, logout],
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
