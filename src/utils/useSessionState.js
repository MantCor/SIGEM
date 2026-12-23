import { useEffect, useState } from "react";
import { formatChileISODate } from "@/utils/timezone";

/**
 * Como useState, pero el valor sigue ahí al salir de la pantalla y volver, o
 * al recargar. Dura lo que la pestaña del navegador y solo por el día.
 * `isValid` descarta lo guardado que ya no sirve.
 */
export function useSessionState(key, initial, isValid = () => true) {
  const [value, setValue] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key));
      if (saved?.day === formatChileISODate() && isValid(saved.value)) return saved.value;
    } catch {
      // Sin almacenamiento o con datos dañados se parte de cero.
    }
    return typeof initial === "function" ? initial() : initial;
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify({ day: formatChileISODate(), value }));
    } catch {
      // Sin almacenamiento solo se pierde al salir de la pantalla.
    }
  }, [key, value]);

  return [value, setValue];
}
