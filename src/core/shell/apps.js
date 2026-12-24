/**
 * Qué aplicaciones ve cada persona. Cada aplicación se describe en su propio
 * index.jsx y se agrega a la lista de src/apps/index.js; aquí no se nombra ninguna.
 */
import { createContext, useContext } from "react";

export const HOME_PATH = "/inicio";
export const LOGIN_PATH = "/login";

export const AppsContext = createContext([]);
export const useApps = () => useContext(AppsContext);

/** Aplicaciones de un rol, en el orden de la lista. */
export const getAppsFor = (apps, role) => apps.filter((app) => app.roles.includes(role));

/** A dónde entra: directo si tiene una sola aplicación, o a elegir si tiene varias. */
export function getHome(apps, role) {
  const [first, ...others] = getAppsFor(apps, role);
  if (!first) return LOGIN_PATH;
  return others.length ? HOME_PATH : first.path;
}

export const findApp = (apps, pathname) =>
  apps.find(({ path }) => pathname === path || pathname.startsWith(`${path}/`));

/** Una pestaña sin `roles` la ven todos los que pueden abrir la aplicación. */
export const getTabs = (app, role) => app.tabs.filter(({ roles }) => !roles || roles.includes(role));

/** Una pestaña que no existe, o que no le corresponde, abre la primera. */
export const getActiveTab = (app, role, tabId) => {
  const tabs = getTabs(app, role);
  return tabs.find(({ id }) => id === tabId) ?? tabs[0];
};
