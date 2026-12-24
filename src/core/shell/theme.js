/**
 * Tema de la página: claro, oscuro o el del equipo.
 *
 * La elección se guarda en este dispositivo. index.html aplica el tema antes del
 * primer pintado con la misma clave y los mismos colores; si cambian aquí, cambiar allá.
 */
import { useSyncExternalStore } from "react";

export const THEME_KEY = "sigem_theme";

export const THEMES = [
  { id: "light", label: "Claro" },
  { id: "dark", label: "Oscuro" },
  { id: "system", label: "Según el equipo" },
];

const BAR_COLOR = { light: "#ffffff", dark: "#18212f" };
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set();

const readChoice = () => {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return THEMES.some(({ id }) => id === stored) ? stored : "system";
  } catch {
    return "system";
  }
};

let choice = readChoice();

const getActive = () =>
  choice === "system" ? (systemDark.matches ? "dark" : "light") : choice;

function apply() {
  const active = getActive();
  document.documentElement.dataset.theme = active;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", BAR_COLOR[active]);
  listeners.forEach((listener) => listener());
}

export function setThemeChoice(next) {
  choice = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // Sin almacenamiento, el tema dura hasta cerrar la página.
  }
  apply();
}

systemDark.addEventListener("change", apply);
// Otra pestaña cambió el tema.
window.addEventListener("storage", (event) => {
  if (event.key !== THEME_KEY) return;
  choice = readChoice();
  apply();
});
apply();

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useThemeChoice = () => useSyncExternalStore(subscribe, () => choice);
