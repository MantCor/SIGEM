import { beforeAll, describe, expect, it } from "vitest";
import {
  REVIEW_SECTIONS,
  countReviewSections,
  extractOrderComments,
  getReviewOptions,
  getReviewSections,
  matchesReviewFilters,
} from "@/modules/revision/orderReview";
import { USUARIOS, crearOrdenes } from "./soporte/ordenesFicticias.mjs";
import { crearOrdenesRaras } from "./soporte/ordenesRaras.mjs";
import { crearSupabaseLocal } from "./soporte/supabaseLocal.mjs";

const ADMIN = USUARIOS[0].id;
let servidor;
let ordenes;

const consultar = async (sql, uid = ADMIN) => (await servidor.como(uid, sql)).rows;
const json = (valor) => `'${JSON.stringify(valor).replaceAll("'", "''")}'`;
const sinCeros = (conteo) => Object.fromEntries(Object.entries(conteo).filter(([, n]) => n > 0));

beforeAll(async () => {
  const normales = crearOrdenes(600).map((o, i) => ({ ...o, code: 100_000 + i }));
  servidor = await crearSupabaseLocal({ ordenes: [...crearOrdenesRaras(4000), ...normales] });
  // La app trabaja con lo que devuelve el servidor, así que se compara contra eso.
  ordenes = await consultar(
    "select code, info, tasks from orders where info->>'status' in ('2','3','4') order by code",
  );
});

describe("el servidor decide lo mismo que la app", () => {
  it("en qué sección va cada orden", async () => {
    const filas = await consultar("select code, secciones from ordenes_revision order by code");
    const enServidor = Object.fromEntries(filas.map((f) => [f.code, f.secciones]));
    const enApp = Object.fromEntries(ordenes.map((o) => [o.code, getReviewSections(o)]));
    expect(enServidor).toEqual(enApp);

    const usadas = new Set(Object.values(enApp).flat());
    expect([...usadas].toSorted()).toEqual(REVIEW_SECTIONS.toSorted());
  });

  it("los comentarios que muestra cada resumen", async () => {
    const filas = await consultar(
      "select code, info, tareas_con_observacion from ordenes_revision order by code",
    );
    const comentarios = (lista) => lista.map((o) => [o.code, extractOrderComments(o)]);
    expect(comentarios(filas)).toEqual(comentarios(ordenes));
  });

  it("las semanas y unidades disponibles", async () => {
    const [{ r }] = await consultar("select abrir_ordenes_revision('{}', '{}', true) as r");
    const porNombre = (a, b) => b.total - a.total || a.unit.localeCompare(b.unit);
    expect({ ...r.options, units: r.options.units.toSorted(porNombre) }).toEqual(
      getReviewOptions(ordenes),
    );
  });

  it.each([
    [{ especialidad: 1 }, { speciality: "1" }],
    [{ semana: 1 }, { week: "1" }],
    [{ semana: 53 }, { week: "53" }],
    [{ fecha: "2026-02-03" }, { date: "2026-02-03" }],
    [{ unidades: ["01 KBA - ALIMENTADOR"] }, { unit: "01 KBA - ALIMENTADOR" }],
    [{ unidades: [] }, { unit: "no existe" }],
    [{ texto: "ÁREA" }, { search: " ÁREA " }],
    [{ texto: "última" }, { search: "última" }],
    [{ texto: "mantenedor #205" }, { search: "Mantenedor #205" }],
    [{ texto: "kit 100" }, { search: "kit 100" }],
    [{ texto: "10%_" }, { search: "10%_" }],
    [{ texto: "123", especialidad: 2 }, { search: "123", speciality: 2 }],
  ])("el filtro %j", async (enSql, enApp) => {
    const [{ r }] = await consultar(`select abrir_ordenes_revision('{}', ${json(enSql)}) as r`);
    expect(r.counts).toEqual(sinCeros(countReviewSections(ordenes, enApp)));
  });
});

it("una fecha imposible queda sin semana y no interrumpe la consulta", async () => {
  // La app la lee como noviembre de 1899: es la única diferencia, y es a propósito.
  const [fila] = await consultar("select sigem_fecha('0000-00-00') as a, sigem_fecha('99/99/26')::text as b");
  expect(fila).toEqual({ a: null, b: "2034-06-07" });
});

describe("páginas", () => {
  const SECCION = "expired:pending";
  const esperadas = () =>
    ordenes.filter((o) => getReviewSections(o).includes(SECCION)).map((o) => o.code);
  const pagina = async (despuesDe) =>
    (await consultar(`select code from listar_ordenes_revision('${SECCION}', '{}', ${despuesDe}, 50)`))
      .map((f) => Number(f.code));

  it("la primera página de abrir es la misma que la de listar", async () => {
    const [{ r }] = await consultar(`select abrir_ordenes_revision('{${SECCION}}') as r`);
    expect(r.pages[SECCION].map((o) => o.code)).toEqual(await pagina(0));
    expect(r.pages[SECCION]).toHaveLength(50);
  });

  it("no salta ni repite órdenes aunque se aprueben mientras se avanza", async () => {
    const total = esperadas();
    const vistas = [];
    let ultima = 0;
    for (let lote = await pagina(0); lote.length; lote = await pagina(ultima)) {
      vistas.push(...lote);
      ultima = lote.at(-1);
      await servidor.db.exec(
        `update orders set info = jsonb_set(info, '{revision_admin}', '{"firma":"100"}')
         where code in (${lote.slice(0, 20).join(",")})`,
      );
    }
    expect(vistas).toEqual(total);
  });

  it("los códigos para seleccionar todas respetan el filtro", async () => {
    const [{ c }] = await consultar(
      `select codigos_ordenes_revision('annulled:pending', '{"especialidad": 2}') as c`,
    );
    expect(c.map(Number)).toEqual(
      ordenes
        .filter((o) => getReviewSections(o).includes("annulled:pending"))
        .filter((o) => matchesReviewFilters(o, { speciality: 2 }))
        .map((o) => o.code),
    );
  });
});

describe("permisos", () => {
  const total = async (uid) =>
    (await consultar("select count(*)::int as n from ordenes_revision", uid))[0].n;

  it("cada persona ve por la vista lo mismo que por la tabla", async () => {
    const vistos = [];
    for (const { id } of USUARIOS) {
      const [{ n }] = await consultar(
        "select count(*)::int as n from orders where info->>'status' in ('2','3','4')",
        id,
      );
      expect(await total(id)).toBe(n);
      vistos.push(n);
    }
    expect(vistos[1]).toBeGreaterThan(0);
    expect(vistos[1]).toBeLessThan(vistos[0]);
  });

  it("sin iniciar sesión no se puede consultar", async () => {
    await expect(total(null)).rejects.toThrow(/permission denied/);
    await expect(consultar("select abrir_ordenes_revision('{}')", null)).rejects.toThrow(/permission denied/);
  });

  it("no se puede escribir por la vista", async () => {
    await expect(consultar("delete from ordenes_revision")).rejects.toThrow();
  });
});

describe("la migración", () => {
  it("se puede repetir y deshacer sin dejar rastro", async () => {
    const { readFileSync } = await import("node:fs");
    const leer = (r) => readFileSync(`supabase/migraciones/${r}2026-12-22_revisar_ordenes_por_paginas.sql`, "utf8");
    const limpio = await crearSupabaseLocal({
      migraciones: ["2026-12-22_roles_claves_y_especialidades.sql"],
    });
    const inventario = async () =>
      (await limpio.db.query(`
        select proname::text as n from pg_proc where pronamespace = 'public'::regnamespace
        union all select relname::text from pg_class where relnamespace = 'public'::regnamespace
        order by 1`)).rows.map((f) => f.n);
    const antes = await inventario();
    await limpio.db.exec(leer(""));
    await limpio.db.exec(leer(""));
    expect((await inventario()).length).toBeGreaterThan(antes.length);
    await limpio.db.exec(leer("deshacer/"));
    expect(await inventario()).toEqual(antes);
  });
});
