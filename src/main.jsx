import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { ensurePersistentStorage } from "@/core/data";
import { reloadOnMissingScreen } from "@/core/shell";
import "@/style/style.css";
import App from "./App.jsx";

reloadOnMissingScreen();

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    updateSW(true).catch((error) => {
      console.error("No se pudo actualizar el Service Worker de SIGEM", error);
    });
  },
  onOfflineReady() {
    console.info("SIGEM está listo para funcionar sin conexión.");
  },
  onRegisterError(error) {
    console.error("Error al registrar el Service Worker de SIGEM", error);
  },
});

ensurePersistentStorage().then(({ persisted, reason }) => {
  if (!persisted) {
    console.warn(
      `SIGEM: el navegador podría borrar los datos guardados sin conexión (${reason}).`,
    );
  }
});

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
