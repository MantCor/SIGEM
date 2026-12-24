/**
 * Si una pantalla falla, se avisa ahí mismo y el resto de la página sigue
 * funcionando. `resetKey` es la pantalla abierta: al cambiar, se vuelve a intentar.
 */
import { Component, Suspense } from "react";

class ErrorBoundary extends Component {
  state = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error) {
    return { error };
  }

  static getDerivedStateFromProps({ resetKey }, state) {
    return resetKey === state.resetKey ? null : { error: null, resetKey };
  }

  componentDidCatch(error) {
    console.error("Falló la pantalla", error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="card mx-auto mt-6 max-w-lg text-center">
        <p className="text-base font-semibold text-ink">No se pudo abrir esta pantalla</p>
        <p className="mt-1 text-sm text-ink-2">
          Lo que ya guardaste no se pierde. Revisa la conexión y vuelve a cargar la página.
        </p>
        <button type="button" className="btn btn-primary mt-4" onClick={() => window.location.reload()}>
          Volver a cargar
        </button>
      </div>
    );
  }
}

const Loading = () => (
  <p role="status" className="p-6 text-center text-sm text-ink-2">
    Cargando…
  </p>
);

export default function ScreenBoundary({ resetKey, children }) {
  return (
    <ErrorBoundary resetKey={resetKey}>
      <Suspense fallback={<Loading />}>{children}</Suspense>
    </ErrorBoundary>
  );
}
