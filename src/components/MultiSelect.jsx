/** Filtro donde se pueden marcar varias opciones a la vez. */
import { useLayoutEffect, useRef, useState } from "react";

const SEARCH_FROM = 9; // Con pocas opciones, buscar estorba
const PANEL_WIDTH = 288;
const PANEL_HEIGHT = 380;
const GAP = 8;

export default function MultiSelect({
  label,
  labelClass = "text-sm font-medium",
  values,
  options,
  allLabel = "Todas",
  onChange,
}) {
  const box = useRef(null);
  const button = useRef(null);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState(null);
  const [search, setSearch] = useState("");

  useLayoutEffect(() => {
    if (!open) return undefined;
    // Va fijo en la pantalla para que no lo corte el borde de la página.
    const locate = () => {
      const { left, top, bottom } = button.current.getBoundingClientRect();
      const below = window.innerHeight - bottom - GAP;
      const above = top - GAP;
      const up = below < PANEL_HEIGHT && above > below;
      setPlace({
        left: Math.max(GAP, Math.min(left, window.innerWidth - PANEL_WIDTH - GAP)),
        maxHeight: Math.min(PANEL_HEIGHT, up ? above : below),
        ...(up ? { bottom: window.innerHeight - top + 4 } : { top: bottom + 4 }),
      });
    };
    locate();
    const closeOutside = (event) => {
      if (!box.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("scroll", locate, true);
    window.addEventListener("resize", locate);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
      document.removeEventListener("scroll", locate, true);
      window.removeEventListener("resize", locate);
    };
  }, [open]);

  // Lo elegido que se quedó sin órdenes igual se ve, para poder quitarlo.
  const all = [
    ...options,
    ...values
      .filter((value) => !options.some((option) => option.value === value))
      .map((value) => ({ value, label: value, count: 0 })),
  ];
  const term = search.trim().toLowerCase();
  const shown = all.filter((option) => option.label.toLowerCase().includes(term));
  const summary = !values.length
    ? allLabel
    : values.length === 1
      ? all.find((option) => option.value === values[0]).label
      : `${values.length} elegidas`;

  const toggleOpen = () => {
    setSearch("");
    setOpen(!open);
  };
  const toggle = (value) =>
    onChange(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);

  return (
    <div
      ref={box}
      className="relative min-w-0"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        setOpen(false);
        button.current.focus();
      }}
    >
      <span className={`mb-1 block ${labelClass}`} aria-hidden="true">
        {label}
      </span>
      <button
        ref={button}
        type="button"
        className={`input flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 py-1 text-left text-sm ${
          values.length ? "border-accent font-semibold" : ""
        }`}
        aria-expanded={open}
        aria-label={`${label}: ${summary}`}
        onClick={toggleOpen}
      >
        <span className="truncate">{summary}</span>
        <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open ? (
        <div
          role="group"
          aria-label={label}
          style={{ ...place, width: PANEL_WIDTH }}
          className="fixed z-40 flex flex-col rounded-xl border border-line-strong bg-surface p-1 shadow-lg"
        >
          {all.length >= SEARCH_FROM ? (
            <input
              type="search"
              className="input mb-1 min-h-10 w-full shrink-0 py-1 text-sm"
              placeholder="Buscar"
              aria-label={`Buscar en ${label}`}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          ) : null}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {shown.map((option) => (
              <label key={option.value} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-3 py-1 text-sm hover:bg-hover">
                <input
                  type="checkbox"
                  className="size-5 shrink-0"
                  checked={values.includes(option.value)}
                  onChange={() => toggle(option.value)}
                />
                <span className="min-w-0 flex-1 break-words">{option.label}</span>
                <span className="text-ink-2 tabular-nums">{option.count}</span>
              </label>
            ))}
            {shown.length ? null : <p className="p-3 text-center text-sm text-ink-2">Sin opciones</p>}
          </div>
          {values.length ? (
            <button type="button" className="btn btn-sm btn-ghost mt-1 w-full shrink-0 text-accent-ink" onClick={() => onChange([])}>
              Quitar selección
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
