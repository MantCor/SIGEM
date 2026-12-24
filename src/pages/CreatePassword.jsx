/** Primer ingreso: cambia la contraseña temporal por una propia antes de seguir. */
import { useRef, useState } from "react";
import { useAuth } from "@/Context/AuthContext";
import { getPasswordRules } from "@/utils/people";

export default function CreatePassword() {
  const { user, createPassword } = useAuth();
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);

  const rules = getPasswordRules(password);
  const type = visible ? "text" : "password";
  const change = (set) => (event) => {
    set(event.target.value);
    setError("");
  };

  const save = async (event) => {
    event.preventDefault();
    if (running.current) return;
    if (rules.some(([, met]) => !met)) {
      setError("Falta cumplir los requisitos de la contraseña.");
      return;
    }
    if (password !== repeated) {
      setError("Las dos contraseñas no coinciden.");
      return;
    }
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await createPassword(password);
    } catch (err) {
      setError(err?.message || "No se pudo guardar la contraseña.");
      setBusy(false);
    } finally {
      running.current = false;
    }
  };

  return (
    <div className="mx-auto max-w-md px-3 py-6 sm:py-12">
      <section className="card p-5 sm:p-6">
        <h1 className="text-2xl font-bold">Crea tu contraseña</h1>
        <p className="muted mt-1">
          Hola, {user.name.split(" ")[0]}. Cambia la contraseña temporal por una que solo conozcas tú.
        </p>
        <form onSubmit={save} className="mt-5 space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Contraseña nueva</span>
            <input
              id="new-password"
              type={type}
              autoComplete="new-password"
              className="input min-h-12 w-full text-lg"
              value={password}
              onChange={change(setPassword)}
              disabled={busy}
              required
            />
          </label>
          <ul className="space-y-1 text-sm">
            {rules.map(([text, met]) => (
              <li key={text} className={met ? "text-ok-ink" : "text-ink-2"}>
                <span aria-hidden="true">{met ? "✓" : "–"}</span> {text}
                {met ? <span className="sr-only"> (listo)</span> : null}
              </li>
            ))}
          </ul>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Repite la contraseña</span>
            <input
              id="repeat-password"
              type={type}
              autoComplete="new-password"
              className="input min-h-12 w-full text-lg"
              value={repeated}
              onChange={change(setRepeated)}
              disabled={busy}
              required
            />
          </label>
          <label className="inline-flex min-h-8 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-5"
              checked={visible}
              onChange={(event) => setVisible(event.target.checked)}
            />
            Mostrar contraseña
          </label>
          {error ? (
            <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm font-medium text-bad-ink">
              {error}
            </p>
          ) : null}
          <button type="submit" className="btn btn-primary btn-lg w-full" disabled={busy}>
            {busy ? "Guardando…" : "Guardar y entrar"}
          </button>
        </form>
      </section>
    </div>
  );
}
