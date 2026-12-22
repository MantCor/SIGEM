/** Botón del encabezado para elegir el tema de la página en este dispositivo. */
import { useEffect, useRef, useState } from "react";
import { THEMES, setThemeChoice, useThemeChoice } from "@/utils/theme";

const ICONS = {
  light: "M12 3v2m0 14v2M5.6 5.6 7 7m10 10 1.4 1.4M3 12h2m14 0h2M5.6 18.4 7 17M17 7l1.4-1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  dark: "M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z",
  system: "M4 5h16v11H4zM9 20h6m-3-4v4",
};

function Icon({ id }) {
  return (
    <svg
      aria-hidden="true"
      className="size-5 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICONS[id]} />
    </svg>
  );
}

export default function ThemeMenu() {
  const choice = useThemeChoice();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const label = THEMES.find(({ id }) => id === choice).label;

  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        className="btn btn-ghost btn-icon"
        aria-label={`Tema: ${label}`}
        title={`Tema: ${label}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon id={choice} />
      </button>
      {open ? (
        <div
          role="group"
          aria-label="Tema de la página"
          className="absolute right-0 top-full z-50 mt-1 w-52 rounded-xl border border-line bg-surface p-1 shadow-lg"
        >
          {THEMES.map(({ id, label: name }) => (
            <button
              key={id}
              type="button"
              aria-pressed={choice === id}
              onClick={() => {
                setThemeChoice(id);
                setOpen(false);
              }}
              className={`flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-left text-sm ${
                choice === id
                  ? "bg-accent-soft font-semibold text-accent-ink"
                  : "text-ink hover:bg-hover"
              }`}
            >
              <Icon id={id} />
              {name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
