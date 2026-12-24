/** Antes de cerrar la sesión recuerda la checklist de las pautas ya completadas. */
import { useState } from "react";
import { useNavigate } from "react-router";
import { useChecklistWork } from "./ChecklistContext";

export default function ExitGuard({ onExit, children }) {
  const navigate = useNavigate();
  const { completed } = useChecklistWork();
  const [isAsking, setIsAsking] = useState(false);

  const closeAnd = (action) => () => {
    setIsAsking(false);
    action();
  };

  return (
    <>
      {children(() => (completed.length ? setIsAsking(true) : onExit()))}
      {isAsking ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="logout-warning-title"
        >
          <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5">
            <h3 id="logout-warning-title" className="text-lg font-bold text-ink">
              Falta la checklist
            </h3>
            <p className="mt-2 text-base text-ink-2">
              {completed.length === 1
                ? "Completaste 1 pauta y todavía no haces su checklist."
                : `Completaste ${completed.length} pautas y todavía no haces su checklist.`}{" "}
              Hazla antes de salir para confirmar herramientas, insumos y condiciones seguras.
            </p>
            <div className="mt-5 space-y-2">
              <button
                type="button"
                onClick={closeAnd(() => navigate("/mantenedor?tab=checklist"))}
                className="btn btn-primary btn-lg w-full"
              >
                Completar checklist
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setIsAsking(false)} className="btn btn-lg">
                  Volver
                </button>
                <button
                  type="button"
                  onClick={closeAnd(onExit)}
                  className="btn btn-lg text-bad-ink"
                >
                  Salir igual
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
