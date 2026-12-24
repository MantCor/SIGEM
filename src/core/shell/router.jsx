/** Arma las direcciones de la página a partir de la lista de aplicaciones. */
import { Fragment } from "react";
import { Navigate, createHashRouter, useLocation, useSearchParams } from "react-router";
import { useAuth } from "@/core/session";
import { AppsContext, HOME_PATH, LOGIN_PATH, getActiveTab, getAppsFor, getHome, useApps } from "./apps";
import CreatePassword from "./CreatePassword";
import Home from "./Home";
import Login from "./Login";
import MainLayout from "./MainLayout";
import ScreenBoundary from "./ScreenBoundary";

/** Pide iniciar sesión y devuelve a su inicio a quien no le corresponde la página. */
function Protected({ allows, children }) {
  const { user, loading } = useAuth();
  const apps = useApps();
  const { pathname, search } = useLocation();
  if (loading) return null;
  if (!user) return <Navigate to={LOGIN_PATH} replace />;
  if (user.hasTemporaryPassword) return <CreatePassword />;
  if (!allows(user.role)) return <Navigate to={getHome(apps, user.role)} replace />;
  return <ScreenBoundary resetKey={pathname + search}>{children}</ScreenBoundary>;
}

function GoHome() {
  const { user, loading } = useAuth();
  const apps = useApps();
  if (loading) return null;
  return <Navigate to={user ? getHome(apps, user.role) : LOGIN_PATH} replace />;
}

function AppPage({ app }) {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const tabId = searchParams.get("tab");
  if (app.movedTabs?.[tabId]) return <Navigate to={app.movedTabs[tabId]} replace />;

  const { Screen } = getActiveTab(app, user.role, tabId);
  const Frame = app.Frame ?? Fragment;
  return (
    <Frame>
      <Screen />
    </Frame>
  );
}

const createAppRoutes = (app) => {
  const allows = (role) => app.roles.includes(role);
  const page = (path, screen) => ({ path, element: <Protected allows={allows}>{screen}</Protected> });
  return [
    page(app.path, <AppPage app={app} />),
    ...(app.routes ?? []).map(({ path, Screen }) => page(`${app.path}/${path}`, <Screen />)),
  ];
};

export const createRoutes = (apps) => [
  {
    element: (
      <AppsContext value={apps}>
        <MainLayout />
      </AppsContext>
    ),
    children: [
      { path: LOGIN_PATH, element: <Login /> },
      {
        path: HOME_PATH,
        element: (
          <Protected allows={(role) => getAppsFor(apps, role).length > 1}>
            <Home />
          </Protected>
        ),
      },
      ...apps.flatMap(createAppRoutes),
      { path: "*", element: <GoHome /> },
    ],
  },
];

export const createAppRouter = (apps) => createHashRouter(createRoutes(apps));
