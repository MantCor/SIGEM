/** Número entero de un código que puede venir como texto, o undefined. */
export const toInt = (v) => {
  const n = parseInt(String(v).trim(), 10);
  return Number.isFinite(n) ? n : undefined;
};
