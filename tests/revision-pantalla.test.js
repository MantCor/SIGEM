import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { countReviewSections, getReviewSections } from "@/modules/revision/orderReview";
import { subscribeToOrdersChanged } from "@/modules/ordenes/ordersChanged";
import { crearEntorno } from "./soporte/entorno.mjs";
import { crearOrdenes } from "./soporte/ordenesFicticias.mjs";

const VENCIDAS = "expired:pending";
const PENDIENTES = ["pending:no_comments", "pending:has_comments"];
const FIRMA = { nombre: "Admin Demo", firma: "100", fecha: "2026-12-22", tipo: "vencida" };
let entorno;
let todas;
let crear;
let dejarDeEscuchar;

beforeAll(async () => {
  entorno = await crearEntorno({ ordenes: crearOrdenes(2000) });
  ({ createReviewStore: crear } = await import("@/modules/revision/reviewStore"));
});

beforeEach(async () => {
  dejarDeEscuchar?.();
  entorno.conectar(true);
  todas = (await entorno.servidor.db.query("select * from orders order by code")).rows;
  entorno.tomarPedidos();
});

const abrir = async (sections, filters = {}) => {
  const store = crear({ sections, filters });
  dejarDeEscuchar = subscribeToOrdersChanged({ apply: store.apply, reload: store.reload });
  await store.reload();
  return store;
};
const codigos = (store, seccion) => store.getState().lists[seccion].orders.map((o) => o.code);
const enApp = (seccion) =>
  todas.filter((o) => getReviewSections(o).includes(seccion)).map((o) => o.code);
const conDatos = (conteo) => Object.fromEntries(Object.entries(conteo).filter(([, n]) => n));
const hasta = (condicion) => expect.poll(condicion, { timeout: 5000 }).toBeTruthy();

describe("abrir la pantalla", () => {
  it("hace un solo pedido, pequeño, y muestra los mismos contadores que hoy", async () => {
    const store = await abrir(PENDIENTES);
    const pedidos = entorno.tomarPedidos();
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0].bytes).toBeLessThan(500_000);
    expect(store.getState().mode).toBe("server");
    expect(store.getState().counts).toEqual(conDatos(countReviewSections(todas)));
    expect(PENDIENTES.flatMap((s) => codigos(store, s))).toEqual(PENDIENTES.flatMap(enApp));
  });

  it("cambiar de pestaña pide solo la nueva, y volver no pide nada", async () => {
    const store = await abrir(PENDIENTES);
    entorno.tomarPedidos();
    store.show([VENCIDAS]);
    await hasta(() => store.getState().lists[VENCIDAS]?.orders.length === 50);
    store.show(PENDIENTES);
    store.show([VENCIDAS]);
    expect(entorno.tomarPedidos()).toHaveLength(1);
  });

  it("no guarda los resúmenes en el equipo", async () => {
    await abrir([VENCIDAS]);
    const guardadas = JSON.parse(localStorage.getItem("sigem_cache_orders") || "[]");
    expect(guardadas.some((o) => o.resumen)).toBe(false);
  });
});

describe("filtros", () => {
  it.each([
    { machine: "KBA" },
    { machine: "NT" },
    { service: "GRS" },
    { machine: "COR", unit: "02 COR - EMPALMADOR" },
    { speciality: "2", search: "rodam" },
    { week: "40" },
  ])("%j da los mismos resultados que hoy", async (filtros) => {
    const store = await abrir([VENCIDAS]);
    await store.setFilters(filtros);
    expect(store.getState().counts).toEqual(conDatos(countReviewSections(todas, filtros)));
  });

  it("si se cambia rápido, vale el último", async () => {
    const store = await abrir([VENCIDAS]);
    await Promise.all([store.setFilters({ search: "rodam" }), store.setFilters({ speciality: "1" })]);
    expect(store.getState().counts).toEqual(
      conDatos(countReviewSections(todas, { speciality: "1" })),
    );
  });
});

describe("aprobar", () => {
  it("saca la orden de la lista, ajusta los contadores y no vuelve a pedir la lista", async () => {
    const store = await abrir([VENCIDAS]);
    const [primera, ...resto] = codigos(store, VENCIDAS);
    const antes = store.getState().counts;
    entorno.tomarPedidos();

    await entorno.api.saveOrderReview(primera, FIRMA);
    expect(codigos(store, VENCIDAS)).toEqual(resto);
    await hasta(() => store.getState().counts["expired:reviewed"] === 1);
    expect(store.getState().counts[VENCIDAS]).toBe(antes[VENCIDAS] - 1);

    const pedidos = entorno.tomarPedidos();
    expect(pedidos.map((p) => p.method)).toEqual(["GET", "PATCH", "POST"]);
    expect(pedidos.reduce((n, p) => n + p.bytes, 0)).toBeLessThan(20_000);
  });

  it("aprobar toda la página trae las siguientes sin saltar ni repetir", async () => {
    const store = await abrir([VENCIDAS]);
    const esperadas = enApp(VENCIDAS);
    const vistas = new Set(codigos(store, VENCIDAS));
    const ordenes = await entorno.api.getOrdersByCodes([...vistas]);
    await entorno.api.saveBatchOrderReviews(
      ordenes.map((o) => ({ code: o.code, existingOrder: o, reviewData: FIRMA })),
    );
    await hasta(() => store.getState().lists[VENCIDAS].orders.length > 0);
    while (store.getState().lists[VENCIDAS].hasMore) await store.loadMore(VENCIDAS);

    const despues = codigos(store, VENCIDAS);
    expect(despues.some((c) => vistas.has(c))).toBe(false);
    expect([...vistas, ...despues]).toEqual(esperadas);
  });

  it("si se guarda mientras llega la lista, no reaparece la versión vieja", async () => {
    const store = await abrir([VENCIDAS]);
    const [codigo] = codigos(store, VENCIDAS);
    const orden = await entorno.api.getOrderByCode(codigo);
    const recarga = store.reload();
    const guardada = { ...orden, info: { ...orden.info, revision_admin: FIRMA } };
    store.apply([guardada]);
    await recarga;
    expect(codigos(store, VENCIDAS)).not.toContain(codigo);
  });
});

describe("seleccionar todas", () => {
  it("incluye las que cumplen el filtro aunque no estén en pantalla", async () => {
    const store = await abrir([VENCIDAS]);
    expect(await store.getCodes([VENCIDAS])).toEqual(enApp(VENCIDAS));
    expect(codigos(store, VENCIDAS).length).toBeLessThan(enApp(VENCIDAS).length);
  });
});

describe("cuando no se puede usar el servidor", () => {
  it("sin conexión muestra lo guardado en el equipo, con los mismos filtros", async () => {
    localStorage.clear();
    await entorno.api.getOrdersByCodes(todas.slice(0, 300).map((o) => o.code));
    entorno.conectar(false);
    const store = await abrir([VENCIDAS], { speciality: "1" });
    expect(store.getState().mode).toBe("offline");
    expect(conDatos(store.getState().counts)).toEqual(
      conDatos(countReviewSections(todas.slice(0, 300), { speciality: "1" })),
    );
  });

  it("una orden abierta sigue disponible completa sin conexión", async () => {
    localStorage.clear();
    const [codigo] = enApp(VENCIDAS);
    const [abierta] = await entorno.api.getOrdersByCodes([codigo]);
    entorno.conectar(false);
    const store = await abrir([VENCIDAS]);
    expect(codigos(store, VENCIDAS)).toEqual([codigo]);
    expect(store.getState().lists[VENCIDAS].orders[0]).toEqual(abierta);
  });

  it("sin la migración carga todo como antes, con los mismos resultados", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = (r) => readFileSync(`supabase/migraciones/${r}2026-12-22_revisar_ordenes_por_paginas.sql`, "utf8");
    await entorno.servidor.db.exec(sql("deshacer/"));
    try {
      const store = await abrir([VENCIDAS]);
      expect(store.getState().mode).toBe("complete");
      expect(conDatos(store.getState().counts)).toEqual(conDatos(countReviewSections(todas)));
      expect(codigos(store, VENCIDAS)).toEqual(enApp(VENCIDAS).slice(0, 50));
    } finally {
      await entorno.servidor.db.exec(sql(""));
    }
  });
});
