/** Las fichas de las aplicaciones y lo que el marco de la página arma con ellas. */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { RouterProvider, createMemoryRouter } from "react-router";
import { VIEWS } from "@/core/people";
import todas from "@/apps";

// Las cuatro que ya existían. Lo que se compara con antes no cambia al sumar otras.
const apps = todas.filter(({ id }) => ["administracion", "metricas", "supervision", "mantencion"].includes(id));

const sesion = vi.hoisted(() => ({ user: null }));
vi.mock("@/core/session", async (original) => ({
  ...(await original()),
  useAuth: () => ({ user: sesion.user, loading: false, logout: () => {} }),
}));

// No dependen de las aplicaciones y necesitan un navegador de verdad.
vi.mock("@/core/shell/ThemeMenu", () => ({ default: () => null }));
vi.mock("@/core/shell/SyncStatus", () => ({ default: () => null }));
vi.mock("@/core/shell/Login", () => ({ default: () => <p>Pantalla de ingreso</p> }));

const ids = (lista) => lista.map(({ id }) => id);
const repetidos = (lista) => lista.filter((x, i) => lista.indexOf(x) !== i);

let marco;
let abrir;

beforeAll(async () => {
  const nada = () => {};
  globalThis.localStorage = { getItem: () => null, setItem: nada, removeItem: nada };
  globalThis.window = new EventTarget();
  marco = await import("@/core/shell/apps");
  const { createRoutes } = await import("@/core/shell/router");

  /** Lo que se ve al abrir una dirección con un rol, como texto. */
  abrir = (lista, role, direccion, extra = {}) => {
    sesion.user = role && { code: 100, name: "Persona Demo", role, speciality: 1, ...extra };
    const router = createMemoryRouter(createRoutes(lista), { initialEntries: [direccion] });
    const html = renderToString(<RouterProvider router={router} />);
    const nav = html.match(/<nav.*?<\/nav>/s)?.[0] ?? "";
    return {
      html,
      pestanas: [...nav.matchAll(/<button[^>]*title="([^"]*)"[^>]*>([^<]*)/g)].map(([, , nombre]) => nombre),
      abierta: nav.match(/aria-current="page"[^>]*>([^<]*)/)?.[1],
      cambiar: html.match(/title="(Volver a elegir entre [^"]*)"/)?.[1],
      tarjetas: [...html.matchAll(/text-xl font-bold text-slate-900">([^<]*)/g)].map(([, titulo]) => titulo),
    };
  };
});

describe("fichas", () => {
  it("no se repiten nombres ni direcciones", () => {
    expect(repetidos(ids(todas))).toEqual([]);
    expect(repetidos(todas.map(({ path }) => path))).toEqual([]);
    todas.forEach((app) => expect([app.id, repetidos(ids(app.tabs))]).toEqual([app.id, []]));
  });

  it.each(todas.map((app) => [app.id, app]))("%s está completa", (_, app) => {
    expect(app.path).toMatch(/^\/[a-z-]+$/);
    expect(["/inicio", "/login"]).not.toContain(app.path);
    expect(app.title).toBeTruthy();
    expect(app.card).toMatchObject({ description: expect.any(String), accent: expect.any(String), icon: expect.any(String) });
    expect(app.card.items.length).toBeGreaterThan(0);
    expect(app.roles.length).toBeGreaterThan(0);
    expect(app.roles.filter((role) => !VIEWS[role])).toEqual([]);
    app.tabs.forEach((tab) => {
      expect(tab).toMatchObject({ id: expect.any(String), label: expect.any(String), title: expect.any(String) });
      expect(tab.Screen).toBeTruthy();
      expect((tab.roles ?? []).filter((role) => !app.roles.includes(role))).toEqual([]);
    });
    // A cada rol le queda al menos una pestaña.
    app.roles.forEach((role) => expect(marco.getTabs(app, role).length).toBeGreaterThan(0));
  });

  it("los enlaces antiguos llevan a pestañas que existen", () => {
    const destinos = todas.flatMap(({ movedTabs = {} }) => Object.values(movedTabs));
    expect(destinos).toHaveLength(4);
    destinos.forEach((destino) => {
      const { pathname, searchParams } = new URL(destino, "http://sigem");
      const app = marco.findApp(todas, pathname);
      const tab = searchParams.get("tab");
      if (tab) expect(ids(app.tabs)).toContain(tab);
    });
  });
});

describe("lo mismo que veía cada rol antes de separar las aplicaciones", () => {
  const ANTES = [
    ["admin", "/admin", ["Usuarios", "Herramientas"]],
    ["admin", "/metricas", ["Métricas", "Planificado", "Órdenes", "Generar PDF"]],
    ["metricas", "/metricas", ["Métricas", "Generar PDF"]],
    ["supervisor", "/supervisor", ["Asignar", "Revisión", "Métricas", "Planificado"]],
    // La checklist aparece recién cuando hay pautas.
    ["mantenedor", "/mantenedor", ["Mis órdenes"]],
    ["mantenedor", "/mantenedor/orden/920001", ["Mis órdenes"]],
  ];
  it.each(ANTES)("%s en %s", (role, direccion, pestanas) => {
    const pagina = abrir(apps, role, direccion);
    expect(pagina.pestanas).toEqual(pestanas);
    expect(pagina.abierta).toBe(pestanas[0]);
  });

  it("a dónde entra cada uno", () => {
    const entradas = Object.keys(VIEWS).map((role) => [role, marco.getHome(apps, role)]);
    expect(Object.fromEntries(entradas)).toEqual({
      admin: "/inicio",
      metricas: "/metricas",
      supervisor: "/supervisor",
      mantenedor: "/mantenedor",
    });
    expect(marco.getHome(apps, "rol-que-no-existe")).toBe("/login");
    expect(marco.getHome(apps, undefined)).toBe("/login");
  });

  it("solo el administrador elige entre aplicaciones", () => {
    expect(abrir(apps, "admin", "/inicio").tarjetas).toEqual(["Administrar", "Métricas"]);
    expect(abrir(apps, "admin", "/inicio").cambiar).toBeUndefined();
    expect(abrir(apps, "admin", "/admin").cambiar).toBe("Volver a elegir entre Administrar y Métricas");
    expect(abrir(apps, "supervisor", "/supervisor").cambiar).toBeUndefined();
    expect(abrir(apps, "supervisor", "/inicio").tarjetas).toEqual([]);
  });

  it("con contraseña temporal solo puede crear la suya", () => {
    const pagina = abrir(apps, "admin", "/admin", { hasTemporaryPassword: true });
    expect(pagina.pestanas).toEqual([]);
    expect(pagina.cambiar).toBeUndefined();
    expect(pagina.html).toContain("contraseña");
  });
});

describe("casos borde de las direcciones", () => {
  it("una pestaña que no existe abre la primera", () => {
    expect(abrir(apps, "admin", "/admin?tab=cualquiera").abierta).toBe("Usuarios");
  });

  it("una pestaña que no le corresponde abre la primera", () => {
    const pagina = abrir(apps, "metricas", "/metricas?tab=planificado");
    expect(pagina.abierta).toBe("Métricas");
  });

  it("una aplicación ajena no se muestra", () => {
    const [admin] = apps;
    const espia = vi.fn(() => null);
    const vigilada = { ...admin, Frame: undefined, tabs: [{ ...admin.tabs[0], Screen: espia }] };
    abrir([vigilada, ...apps.slice(1)], "supervisor", "/admin");
    abrir([vigilada, ...apps.slice(1)], null, "/admin");
    expect(espia).not.toHaveBeenCalled();
    abrir([vigilada, ...apps.slice(1)], "admin", "/admin");
    expect(espia).toHaveBeenCalled();
  });

  it("una dirección parecida no abre otra aplicación", () => {
    expect(marco.findApp(apps, "/administracion")).toBeUndefined();
    expect(marco.findApp(apps, "/mantenedor/orden/1/tarea/0").id).toBe("mantencion");
  });
});

describe("agregar y quitar aplicaciones", () => {
  const nueva = {
    id: "prueba",
    path: "/prueba",
    title: "Prueba",
    roles: ["admin", "supervisor"],
    card: { description: "Quién trabaja cada día.", items: [{ text: "Calendario" }], accent: "", icon: "M0 0" },
    tabs: [{ id: "mes", label: "Mes", title: "Todo el mes", Screen: () => <p>Pantalla nueva</p> }],
  };

  it("una nueva aparece sola en la entrada, el encabezado y las direcciones", () => {
    const lista = [...apps, nueva];
    expect(abrir(lista, "admin", "/inicio").tarjetas).toEqual(["Administrar", "Métricas", "Prueba"]);
    expect(abrir(lista, "admin", "/prueba").cambiar).toBe("Volver a elegir entre Administrar, Métricas y Prueba");
    expect(abrir(lista, "supervisor", "/prueba").html).toContain("Pantalla nueva");
    // El supervisor ahora tiene dos: entra a elegir.
    expect(marco.getHome(lista, "supervisor")).toBe("/inicio");
    expect(abrir(lista, "supervisor", "/inicio").tarjetas).toEqual(["Supervisión", "Prueba"]);
    // A quien no le corresponde, nada le cambia.
    expect(marco.getHome(lista, "mantenedor")).toBe("/mantenedor");
    expect(abrir(lista, "mantenedor", "/prueba").html).not.toContain("Pantalla nueva");
  });

  it.each(apps.map(({ id }) => [id]))("sin %s, el resto sigue igual", (quitada) => {
    const lista = apps.filter(({ id }) => id !== quitada);
    for (const app of lista) {
      for (const role of app.roles) {
        const pagina = abrir(lista, role, app.path);
        expect(pagina.pestanas).toEqual(abrir(apps, role, app.path).pestanas);
        expect(marco.getHome(lista, role)).not.toBe("/login");
      }
    }
  });

  it("sin ninguna aplicación, la página igual abre", () => {
    expect(marco.getHome([], "admin")).toBe("/login");
    expect(abrir([], null, "/login").html).toContain("Pantalla de ingreso");
    expect(abrir([], "admin", "/inicio").tarjetas).toEqual([]);
  });
});
