const RELOADED_KEY = "sigem_reloaded_at";
const MIN_SECONDS_BETWEEN = 30;

/**
 * Después de actualizar SIGEM, una página que quedó abierta pide pantallas que ya
 * no existen: se vuelve a cargar una vez. Si eso no lo arregla, ScreenBoundary avisa.
 */
export function reloadOnMissingScreen() {
  window.addEventListener("vite:preloadError", () => {
    const last = Number(sessionStorage.getItem(RELOADED_KEY)) || 0;
    if (!navigator.onLine || Date.now() - last < MIN_SECONDS_BETWEEN * 1000) return;
    sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
    window.location.reload();
  });
}
