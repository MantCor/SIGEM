import { useEffect, useRef } from "react";
import { Outlet, useLocation, useSearchParams } from "react-router";
import { useApps } from "./apps";
import Footer from "./Footer";
import Header from "./Header";
import SyncStatus from "./SyncStatus";

// Los datos que una aplicación comparte entre sus pantallas y el encabezado.
const withProviders = (apps, content) =>
  apps.reduceRight(
    (inner, { id, Provider }) => (Provider ? <Provider key={id}>{inner}</Provider> : inner),
    content,
  );

export default function MainLayout() {
  const apps = useApps();
  const mainRef = useRef(null);
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const currentTab = searchParams.get("tab");

  // Al cambiar de ruta o de pestaña activa dentro del módulo, resetear el scroll de main
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [location.pathname, currentTab]);

  return withProviders(
    apps,
    <div className="h-dvh max-h-dvh w-full flex flex-col overflow-hidden bg-canvas">
      <Header />
      <SyncStatus />
      <main
        ref={mainRef}
        id="main-content"
        className="flex-1 min-h-0 w-full overflow-y-auto focus:outline-none"
      >
        <div className="m-1 overflow-clip">
          <Outlet />
        </div>
      </main>
      <Footer />
    </div>,
  );
}
