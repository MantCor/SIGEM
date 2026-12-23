import { useCallback, useEffect, useRef, useState } from "react";
import { listMachinePlan, saveMachinePlan } from "@/utils/APIdb";
import { cellKey, getMachineLabel, splitCellKey } from "@/utils/maintenancePlan";
import { formatDayNumeric } from "@/utils/dateRange";

const SAVE_DELAY = 700;

/**
 * Marcas de máquinas que se guardan solas. Se juntan las que se hacen seguidas
 * y se envían de una vez. No dependen de los días que se estén mirando, así que
 * cambiar de fecha no las borra.
 */
export function useMachineMarks({ states, changes }, user) {
  // key -> { value, saved }: lo que se ve y lo último que tiene el servidor.
  const entries = useRef(new Map());
  const timer = useRef(null);
  const queue = useRef(Promise.resolve());
  const author = useRef(user);
  const [marks, setMarks] = useState(() => new Map());
  const [status, setStatus] = useState("idle"); // "idle" | "pending" | "saving" | "saved" | "error"
  const [error, setError] = useState("");

  useEffect(() => {
    author.current = user;
  }, [user]);

  const show = useCallback(
    () => setMarks(new Map([...entries.current].map(([key, { value }]) => [key, value]))),
    [],
  );
  const getUnsaved = () => [...entries.current].filter(([, { value, saved }]) => value !== saved);

  const send = useCallback(async () => {
    const batch = getUnsaved().map(([key, { value }]) => ({ key, value, ...splitCellKey(key) }));
    if (!batch.length) {
      setStatus((current) => (current === "pending" ? "idle" : current));
      return;
    }
    setStatus("saving");
    setError("");
    try {
      // Si otra persona bloqueó la máquina mientras tanto, vale el bloqueo.
      const dates = batch.map(({ fecha }) => fecha).sort();
      const latest = await listMachinePlan({ from: dates[0], to: dates.at(-1) });
      const current = new Map(
        latest.changes.map((row) => [cellKey(row.fecha, row.maquina), row.estado]),
      );
      const blocked = batch.filter(({ key }) => current.get(key) === "sin");
      const allowed = batch.filter((item) => !blocked.includes(item));
      await saveMachinePlan(
        allowed.map(({ fecha, maquina, value }) => ({
          fecha,
          maquina,
          estado: value ? "con" : "quitada",
        })),
        { by: author.current },
      );
      for (const { key, value } of allowed) {
        const entry = entries.current.get(key);
        if (entry) entry.saved = value;
      }
      if (blocked.length) {
        blocked.forEach(({ key }) => entries.current.delete(key));
        show();
        window.dispatchEvent(new Event("machine-plan:changed"));
        setStatus("error");
        setError(
          `Otra persona bloqueó ${blocked
            .map(({ maquina, fecha }) => `${getMachineLabel(maquina)} el ${formatDayNumeric(fecha)}`)
            .join(", ")}.`,
        );
      } else {
        setStatus("saved");
      }
      // Lo que se tocó mientras se guardaba va en otro envío.
      if (getUnsaved().length) {
        setStatus("pending");
        timer.current = setTimeout(() => flush.current(), SAVE_DELAY);
      }
    } catch (err) {
      setStatus("error");
      setError(err?.message || "No se pudieron guardar las máquinas.");
    }
  }, [show]);

  const flush = useRef(null);
  useEffect(() => {
    flush.current = () => {
      clearTimeout(timer.current);
      queue.current = queue.current.then(send);
      return queue.current;
    };
  }, [send]);

  const save = useCallback(() => flush.current(), []);

  const mark = (keys, value) => {
    for (const key of keys) {
      const saved = entries.current.get(key)?.saved ?? states.get(key) === "con";
      entries.current.set(key, { value, saved });
    }
    show();
    setStatus((current) => (current === "saving" ? current : "pending"));
    clearTimeout(timer.current);
    timer.current = setTimeout(save, SAVE_DELAY);
  };

  const discard = () => {
    clearTimeout(timer.current);
    entries.current.clear();
    show();
    setStatus("idle");
    setError("");
  };

  // Cuando llega el plan del servidor, manda ese y no la marca local.
  useEffect(() => {
    for (const [key, { value, saved }] of entries.current) {
      if (value === saved) entries.current.delete(key);
    }
    show();
  }, [changes, show]);

  // Al salir de la pantalla se guarda lo que esté esperando.
  useEffect(() => {
    const saveNow = () => {
      if (document.visibilityState === "hidden") save();
    };
    const warn = (event) => {
      if (getUnsaved().length) event.preventDefault();
    };
    document.addEventListener("visibilitychange", saveNow);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("visibilitychange", saveNow);
      window.removeEventListener("beforeunload", warn);
      save();
    };
  }, [save]);

  return { marks, status, error, mark, save, discard, hasUnsaved: status === "error" && getUnsaved().length > 0 };
}
