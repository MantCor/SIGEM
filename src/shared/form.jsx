/** Campos y botones de formulario. */
const inputBase = "input min-h-10 py-1 text-sm";

export const inputClass = `${inputBase} w-full`;
export const compactInputClass = `${inputBase} max-w-full`;

export const buttonClass = "btn whitespace-nowrap px-3";

export const primaryButtonClass = "btn btn-primary whitespace-nowrap";

export function Field({ label, children }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-medium text-slate-600">{label}</span>
      {children}
    </label>
  );
}
