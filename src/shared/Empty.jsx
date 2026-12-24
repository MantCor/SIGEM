/** Aviso de que no hay nada que mostrar, con qué hacer al respecto. */
export function Empty({ title, children }) {
  return (
    <div className="card px-4 py-10 text-center text-sm">
      <p className="text-base font-semibold">{title}</p>
      {children ? <div className="mx-auto mt-1 max-w-md text-ink-2">{children}</div> : null}
    </div>
  );
}
