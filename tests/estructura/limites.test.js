/**
 * Vigila la estructura: si alguien cruza un límite, esta prueba dice qué archivo.
 * Las reglas valen para cualquier módulo o aplicación nueva sin tocar este archivo.
 */
import { describe, expect, it } from "vitest";
import {
  agrupar,
  alcance,
  archivos,
  buscarCiclo,
  capaDe,
  importaciones,
  texto,
  unidadDe,
} from "../soporte/codigo.mjs";

const NIVEL = { shared: 0, core: 1, modules: 2, apps: 3, "App.jsx": 4, "main.jsx": 4 };
const PUERTAS = ["index.js", "index.jsx", "rules.js", "ui.js"];

const propias = importaciones.filter(({ propia }) => propia);
const entreUnidades = propias.filter(({ desde, hacia }) => hacia && unidadDe(desde) !== unidadDe(hacia));
const listar = (lista) => lista.map(({ desde, pide }) => `${desde} importa ${pide}`);

describe("límites entre módulos", () => {
  it("se leyó todo el código", () => {
    expect(archivos.length).toBeGreaterThan(100);
    expect(propias.length).toBeGreaterThan(300);
    expect(listar(propias.filter(({ hacia }) => !hacia))).toEqual([]);
  });

  it("cada archivo está en una capa conocida", () => {
    expect(archivos.filter((archivo) => !(capaDe(archivo) in NIVEL))).toEqual([]);
  });

  it("se depende solo hacia abajo: aplicaciones → módulos → núcleo → compartido", () => {
    expect(
      listar(entreUnidades.filter(({ desde, hacia }) => NIVEL[capaDe(hacia)] > NIVEL[capaDe(desde)])),
    ).toEqual([]);
  });

  it("ninguna aplicación depende de otra: se puede quitar sin romper el resto", () => {
    expect(
      listar(
        entreUnidades.filter(
          ({ desde, hacia }) => desde !== "apps/index.js" && capaDe(desde) === "apps" && capaDe(hacia) === "apps",
        ),
      ),
    ).toEqual([]);
  });

  it("a un módulo se entra solo por sus puertas", () => {
    expect(
      listar(
        entreUnidades.filter(
          ({ hacia }) => capaDe(hacia) !== "shared" && !PUERTAS.includes(hacia.split("/").slice(2).join("/")),
        ).filter(({ hacia }) => hacia !== "apps/index.js" && hacia !== "App.jsx"),
      ),
    ).toEqual([]);
  });

  it("no hay dependencias en círculo", () => {
    const fijas = propias.filter(({ hacia, diferida }) => hacia && !diferida);
    expect(buscarCiclo(agrupar(entreUnidades.map(({ desde, hacia }) => [unidadDe(desde), unidadDe(hacia)])))).toBeNull();
    expect(buscarCiclo(agrupar(fijas.map(({ desde, hacia }) => [desde, hacia])))).toBeNull();
  });

  it("solo la página arma el marco: ni módulos ni aplicaciones lo usan", () => {
    expect(
      listar(entreUnidades.filter(({ desde, hacia }) => unidadDe(hacia) === "core/shell" && NIVEL[capaDe(desde)] < 4)),
    ).toEqual([]);
  });
});

describe("base de datos compartida", () => {
  it("solo el núcleo crea conexiones con Supabase", () => {
    expect(
      listar(importaciones.filter(({ desde, pide }) => pide.startsWith("@supabase/") && unidadDe(desde) !== "core/data")),
    ).toEqual([]);
  });

  it("cada tabla la usa un solo módulo", () => {
    const usos = archivos.flatMap((archivo) =>
      [...texto[archivo].matchAll(/\.from\(\s*["']([^"']+)["']/g)].map(([, tabla]) => [tabla, unidadDe(archivo)]),
    );
    const duenos = Object.fromEntries(Object.entries(agrupar(usos)).map(([tabla, lista]) => [tabla, [...lista]]));
    expect(Object.entries(duenos).filter(([, lista]) => lista.length > 1)).toEqual([]);
    expect(duenos).toMatchObject({
      usuarios: ["core/people"],
      roles: ["core/people"],
      especialidades: ["core/people"],
      orders: ["modules/ordenes"],
      plan_maquinas: ["modules/planificacion"],
    });
  });

  it("todo cambio que puede quedar en la cola sabe enviarse", async () => {
    globalThis.window ??= new EventTarget();
    const { canSend } = await import("@/core/data");
    await import("@/apps");
    const tipos = archivos.flatMap((archivo) =>
      [...texto[archivo].matchAll(/enqueueMutation\(\s*["']([^"']+)["']/g)].map(([, tipo]) => tipo),
    );
    expect(tipos.length).toBeGreaterThan(4);
    // "update-order" lo dejaron en la cola versiones anteriores.
    expect([...new Set([...tipos, "update-order"])].filter((tipo) => !canSend(tipo))).toEqual([]);
  });
});

describe("peso de la página", () => {
  const PESADAS = ["@react-pdf/renderer", "react-pdf", "pdfjs-dist"];

  it("al entrar no se descargan los generadores ni lectores de PDF", () => {
    const { librerias } = alcance("main.jsx");
    expect(PESADAS.filter((libreria) => librerias.has(libreria))).toEqual([]);
  });

  it("al entrar no se descarga ninguna pantalla de las aplicaciones", () => {
    const pantallas = importaciones.filter(({ diferida, hacia }) => diferida && hacia).map(({ hacia }) => hacia);
    const inicio = alcance("main.jsx").archivos;
    expect(pantallas.length).toBeGreaterThan(8);
    expect(pantallas.filter((pantalla) => inicio.has(pantalla))).toEqual([]);
  });

  it("las reglas (rules.js) no dependen del servidor, la pantalla ni el navegador", () => {
    const reglas = archivos.filter((archivo) => archivo.endsWith("/rules.js"));
    expect(reglas.length).toBeGreaterThan(2);
    for (const regla of reglas) {
      const { archivos: usa, librerias } = alcance(regla);
      expect([regla, [...librerias].filter((l) => l !== "react")]).toEqual([regla, []]);
      expect([regla, [...usa].filter((archivo) => unidadDe(archivo) === "core/data")]).toEqual([regla, []]);
    }
  });
});
