/**
 * Ventana de la página. El título y los botones quedan siempre a la vista: si
 * el contenido no cabe, se desplaza solo la parte del medio.
 *
 * Usa <dialog>, así el navegador mantiene el foco adentro y cierra con Escape.
 */
import { createContext, useContext, useId, useRef, useState, useEffect } from "react";
import { createPortal } from "react-dom";

const FooterContext = createContext(null);

/** Botones de la ventana. Se puede usar en cualquier parte de su contenido. */
export function ModalFooter({ children }) {
  const target = useContext(FooterContext);
  return target ? createPortal(children, target) : null;
}

// En una ventana larga, el aviso podría aparecer fuera de lo que se está viendo.
const bringIntoView = (element) => element?.scrollIntoView({ block: "nearest" });

export function ModalError({ children }) {
  return children ? (
    <p ref={bringIntoView} role="alert" className="rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
      {children}
    </p>
  ) : null;
}

const SIZES = { md: "max-w-lg", lg: "max-w-2xl" };

export default function Modal({
  title,
  description,
  size = "lg",
  busy = false,
  onClose,
  onSubmit,
  children,
}) {
  const titleId = useId();
  const dialog = useRef(null);
  const body = useRef(null);
  const submitting = useRef(false);
  const [footer, setFooter] = useState(null);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    (element.querySelector("[data-autofocus]") ?? element).focus();
    // El fondo no se mueve mientras la ventana está abierta.
    const { overflow } = document.documentElement.style;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = overflow;
      element.close();
    };
  }, []);

  // Al cambiar de contenido se parte desde arriba.
  useEffect(() => {
    body.current.scrollTop = 0;
  }, [title]);

  // Dos envíos seguidos no guardan dos veces.
  const submit = async (event) => {
    if (busy || submitting.current) return;
    submitting.current = true;
    try {
      await onSubmit(event);
    } finally {
      submitting.current = false;
    }
  };

  const Box = onSubmit ? "form" : "div";

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-labelledby={titleId}
      className={`m-auto max-h-none w-[calc(100%-1rem)] rounded-xl border border-line bg-surface p-0 text-ink outline-none backdrop:bg-black/60 ${SIZES[size]}`}
      onCancel={(event) => {
        if (event.target !== dialog.current) return;
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClose={(event) => {
        // El navegador puede cerrarla igual al insistir con Escape.
        if (event.target !== dialog.current || dialog.current.open) return;
        onClose();
        // Si quien la usa decidió no cerrarla, vuelve a quedar a la vista.
        requestAnimationFrame(() => {
          if (dialog.current && !dialog.current.open) dialog.current.showModal();
        });
      }}
    >
      <Box
        className="flex max-h-[calc(100dvh-1rem)] flex-col sm:max-h-[calc(100dvh-3rem)]"
        onSubmit={
          onSubmit
            ? (event) => {
                event.preventDefault();
                submit(event);
              }
            : undefined
        }
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line py-3 pr-2 pl-4 sm:pl-5">
          <div className="min-w-0 py-1">
            <h2 id={titleId} className="text-lg leading-snug font-bold break-words">
              {title}
            </h2>
            {description ? <p className="muted mt-0.5">{description}</p> : null}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon shrink-0"
            aria-label="Cerrar"
            onClick={onClose}
            disabled={busy}
          >
            <svg aria-hidden="true" className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </header>
        <div ref={body} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
          <FooterContext value={footer}>{children}</FooterContext>
        </div>
        <footer
          ref={setFooter}
          className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line px-4 py-3 empty:hidden sm:px-5"
        />
      </Box>
    </dialog>
  );
}
