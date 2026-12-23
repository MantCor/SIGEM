import { useRef, useEffect } from "react";
import { Outlet, useLocation, useSearchParams } from "react-router";
import Header from "@/Layout/Header";
import Footer from "@/Layout/Footer";
import SyncStatus from "@/Layout/SyncStatus";
import { ChecklistProvider } from "@/Context/ChecklistContext";
import { UnlockRequestsProvider } from "@/Context/UnlockRequestsContext";

export default function MainLayout() {
  const mainRef = useRef(null);
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const currentTab = searchParams.get("tab");

  // Al cambiar de ruta o de pestaña activa dentro del módulo, resetear el scroll de main
  useEffect(() => {
    if (mainRef.current) {
      mainRef.current.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [location.pathname, currentTab]);

  return (
    <ChecklistProvider>
      <UnlockRequestsProvider>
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
        </div>
      </UnlockRequestsProvider>
    </ChecklistProvider>
  );
}
