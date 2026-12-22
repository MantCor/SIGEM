/**
 * Especialidades: las tres de siempre y las que agrega el administrador.
 *
 * Es la única lista de la página. Los componentes usan `useSpecialities()` para
 * actualizarse cuando cambia; el resto del código, `getSpeciality(id)`.
 */
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "sigem_specialities";

const BUILT_IN = [
  { id: 1, name: "Eléctrico", short: "ELÉC", code: "ELP", builtIn: true },
  { id: 2, name: "Mecánico", short: "MEC", code: "MEP", builtIn: true },
  { id: 3, name: "Autónomo", short: "AUT", code: "AUT", builtIn: true },
];

// `pdf` son los mismos tonos para los reportes, que no usan Tailwind.
const PALETTES = [
  { badge: "bg-amber-100 text-amber-800 border-amber-300", barColor: "bg-amber-500", text: "text-amber-800", pdf: ["#fef3c7", "#92400e"] },
  { badge: "bg-blue-100 text-blue-800 border-blue-300", barColor: "bg-blue-600", text: "text-blue-800", pdf: ["#dbeafe", "#1e40af"] },
  { badge: "bg-emerald-100 text-emerald-800 border-emerald-300", barColor: "bg-emerald-600", text: "text-emerald-800", pdf: ["#dcfce7", "#166534"] },
  { badge: "bg-purple-100 text-purple-800 border-purple-300", barColor: "bg-purple-600", text: "text-purple-800", pdf: ["#f3e8ff", "#6b21a8"] },
  { badge: "bg-rose-100 text-rose-800 border-rose-300", barColor: "bg-rose-600", text: "text-rose-800", pdf: ["#ffe4e6", "#9f1239"] },
  { badge: "bg-indigo-100 text-indigo-800 border-indigo-300", barColor: "bg-indigo-600", text: "text-indigo-800", pdf: ["#e0e7ff", "#3730a3"] },
  { badge: "bg-teal-100 text-teal-800 border-teal-300", barColor: "bg-teal-600", text: "text-teal-800", pdf: ["#ccfbf1", "#115e59"] },
  { badge: "bg-cyan-100 text-cyan-800 border-cyan-300", barColor: "bg-cyan-600", text: "text-cyan-800", pdf: ["#cffafe", "#155e75"] },
];

export const normalizeSpeciality = (text) =>
  String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();

/** Primera palabra de la especialidad tal como viene en el PDF: "ELP", "MEP"… */
export const getPdfCode = (text) => normalizeSpeciality(text).match(/^[A-Z0-9]+/)?.[0] ?? "";

const describe = (speciality) => ({
  ...PALETTES[(speciality.id - 1) % PALETTES.length],
  short: speciality.name.slice(0, 5).toUpperCase(),
  ...speciality,
});

const buildList = (custom) => [...BUILT_IN, ...custom].map(describe);

const readStored = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
};

let list = buildList(readStored());
const listeners = new Set();

export function setCustomSpecialities(rows) {
  const custom = rows
    .map(({ id, name, code }) => ({ id: Number(id), name, code: code || null }))
    .sort((a, b) => a.id - b.id);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(custom));
  list = buildList(custom);
  listeners.forEach((listener) => listener());
}

export const getSpecialities = () => list;

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useSpecialities = () => useSyncExternalStore(subscribe, getSpecialities);

/** Nunca falla: un número desconocido se muestra como "Especialidad 9". */
export function getSpeciality(id) {
  const number = Number(id);
  if (id === undefined || id === null || id === "" || !Number.isFinite(number) || number < 1) {
    return null;
  }
  return (
    list.find((s) => s.id === number) ??
    describe({ id: number, name: `Especialidad ${number}`, short: `Esp ${number}` })
  );
}

export const getSpecialityName = (id) => getSpeciality(id)?.name ?? "";

/** Número de especialidad de una orden según el texto de su PDF. */
export function findSpecialityId(text) {
  const code = getPdfCode(text);
  if (!code) return undefined;
  const custom = list.find((s) => !s.builtIn && s.code === code);
  if (custom) return custom.id;

  const normalized = normalizeSpeciality(text);
  if (normalized.startsWith("ELP") || normalized.includes("ELECTRICO")) return 1;
  if (normalized.startsWith("MEP") || normalized.includes("MECANICO")) return 2;
  if (normalized.startsWith("AUT") || normalized.includes("AUTONOMO")) return 3;
  return undefined;
}
