/** Hacer tareas, checklist, firmas y lo que pasa sin conexión. */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { crearGrabadora } from "../soporte/grabadora.mjs";

const FIRMA = { nombre: "Admin Demo", firma: "100", fecha: "2026-12-24", observaciones: "" };
const CHECKLIST = { meta: { fecha: "2026-12-24", tipo: "GRUPO" }, answers: [{ item: 1, estado: "SI", obs: "" }], otrasObservaciones: "" };
let g;

beforeAll(async () => {
  g = await crearGrabadora({ usuario: 201 });
});
beforeEach(() => g.conectar(true));

const cambiar = async (codigos, accion) => ({ ...(await g.grabar(accion)), base: await g.base(...codigos) });

describe("tareas", () => {
  beforeAll(() => g.entrar(201));

  it.each([
    ["empezar", [3], (api) => api.startOrderTask(3, "0")],
    ["empezar otra vez no cambia la hora", [3], (api) => api.startOrderTask(3, 0)],
    ["terminar", [3], (api) => api.completeOrderTask(3, 0, { obs: "Ruido", medicion: 12, rangoDesde: 1, rangoHasta: 20, completed_by: 201 })],
    ["corregir no suma horas", [3], (api) => api.completeOrderTask(3, "0", { obs: "Sin ruido", accepted: false })],
    ["terminar sin haber empezado", [3], (api) => api.completeOrderTask(3, 4)],
    ["una tarea que no existe", [3], (api) => api.startOrderTask(3, 40)],
    ["una vencida", [6], async (api) => (await api.listOrders(), api.startOrderTask(6, 0))],
    ["una anulada", [12], (api) => api.startOrderTask(12, 0)],
    ["terminar en una anulada", [12], (api) => api.completeOrderTask(12, 0)],
    ["una completada", [8], (api) => api.startOrderTask(8, 0)],
    ["de otra persona", [21], (api) => api.startOrderTask(21, 0)],
  ])("%s", async (_, codigos, accion) => {
    expect(await cambiar(codigos, accion)).toMatchSnapshot();
  });

  it("la última tarea completa la orden", async () => {
    await g.entrar(202);
    expect(await cambiar([5], (api) => api.completeOrderTask(5, 8, { completed_by: 202 }))).toMatchSnapshot();
  });
});

describe("checklist y firmas", () => {
  it("la misma checklist en varias pautas, sin pisar la que ya tenga", async () => {
    await g.entrar(201);
    expect(await cambiar([8, 9, 3], (api) => api.saveChecklistForOrders([8, 9, 3], CHECKLIST))).toMatchSnapshot();
  });

  it("el supervisor completa y firma, y avanza de a una", async () => {
    await g.entrar(101);
    const avance = [];
    const items = [9, 14].map((code) => ({ code, checklistData: { ...CHECKLIST, supervisor: FIRMA } }));
    expect(await cambiar([9, 14], (api) => api.saveBatchOrderChecklists(items, (p) => avance.push([p.current, p.total, p.success]), 1))).toMatchSnapshot();
    expect(avance).toEqual([[1, 2, true], [2, 2, true]]);
  });

  it("el administrador revisa vencidas y anuladas, una y por lote", async () => {
    await g.entrar(100);
    expect(await cambiar([12], (api) => api.saveOrderReview(12, { ...FIRMA, observaciones: "Vista" }))).toMatchSnapshot("una");
    const items = [13, 23, 999].map((code) => ({ code, reviewData: { nombre: "Admin Demo", firma: "100" } }));
    expect(await cambiar([13, 23], (api) => api.saveBatchOrderReviews(items))).toMatchSnapshot("lote");
    expect(await g.grabar((api) => api.saveBatchOrderReviews([]))).toMatchSnapshot("vacío");
  });

  it("marca vencidas solo las que siguen abiertas", async () => {
    expect(await cambiar([1, 10], (api) => api.markOrdersExpired([1, 10, 999]))).toMatchSnapshot();
    expect(await g.grabar((api) => api.markOrdersExpired(null))).toMatchSnapshot("nada");
  });
});

describe("sin conexión", () => {
  it("lo hecho se ve, se guarda en cola y se envía en orden al volver", async () => {
    await g.entrar(203);
    await g.api.fetchOrdersByAssignedUser(203);
    g.conectar(false);
    expect(await cambiar([21], (api) => api.startOrderTask(21, 0))).toMatchSnapshot("empezar");
    expect(await cambiar([21], (api) => api.completeOrderTask(21, 0, { obs: "Listo" }))).toMatchSnapshot("terminar");
    expect(g.pendientes()).toMatchSnapshot("cola");
    expect(g.api.getSyncStatus()).toMatchObject({ pending: 2, rejected: [] });

    g.conectar(true);
    expect(await cambiar([21], (api) => api.flushOfflineQueue())).toMatchSnapshot("enviar");
    expect(await g.grabar((api) => api.flushOfflineQueue())).toMatchSnapshot("sin nada que enviar");
  });

  it("lo que el servidor rechaza queda aparte, se puede reintentar o descartar", async () => {
    await g.entrar(100);
    const cola = [
      { type: "patch-order", payload: { code: 999, patch: { info: { prioridad: 1 }, tasks: {} } }, timestamp: 1 },
      { type: "patch-order", payload: { code: 21, patch: { info: { prioridad: 7 }, tasks: {} } }, timestamp: 2 },
    ];
    localStorage.setItem("sigem_offline_mutations", JSON.stringify(cola));
    expect(await cambiar([21], (api) => api.flushOfflineQueue())).toMatchSnapshot("enviar");
    expect(g.api.getSyncStatus()).toMatchSnapshot("rechazadas");
    expect(await g.grabar((api) => api.retryRejectedChanges())).toMatchSnapshot("reintentar");
    expect(await g.grabar(async (api) => api.discardRejectedChanges())).toMatchSnapshot("descartar");
    expect(g.api.getSyncStatus()).toEqual({ pending: 0, rejected: [] });
  });

  it("entiende las colas que dejaron las versiones anteriores", async () => {
    const { info } = await g.leer(20);
    const cola = [
      { type: "update-order", payload: { code: 20, updates: { info: { ...info, nota: "vieja", asignado_a_code: 999, status: 1 } } } },
      { type: "update-order", payload: { code: 23, updates: { info: { status: 0 } } } },
      { type: "update-order", payload: { code: 999, updates: { info: {} } } },
      { type: "bulk-upsert", payload: [{ code: 77, info: { status: 0 }, tasks: { data: [] }, protocolos: [] }] },
      { type: "bulk-delete-orders", payload: [77, 3] },
      { type: "update-user", payload: { code: 207, updates: { name: "Otro Nombre" } } },
    ];
    localStorage.setItem("sigem_offline_mutations", JSON.stringify(cola));
    expect(await cambiar([3, 20, 23, 77], (api) => api.flushOfflineQueue())).toMatchSnapshot();
    expect((await g.tabla("usuarios", "code")).at(-1).name).toBe("Otro Nombre");
  });
});
