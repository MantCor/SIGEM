/** Asignar, mover, anular, reactivar, pedir cambios y bloquear máquinas. */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { crearGrabadora } from "../soporte/grabadora.mjs";
import { PERSONAS } from "../soporte/planta.mjs";

const [admin, electrico, , autonomo] = PERSONAS;
const persona = (code) => PERSONAS.find((p) => p.code === code);
let g;
let grabar;

beforeAll(async () => {
  g = await crearGrabadora();
  ({ grabar } = g);
});

/** Graba la acción y cómo quedaron las órdenes en el servidor. */
const cambiar = async (codigos, accion) => ({
  ...(await grabar((api) => accion(api, codigos))),
  base: await g.base(...codigos),
});

describe("asignar es del supervisor, dentro de su especialidad y sus máquinas", () => {
  beforeAll(() => g.entrar(101));

  it.each([
    ["una libre", [1, 2], { maintainer: persona(201), by: electrico, date: "2026-12-26" }],
    ["la misma otra vez no cambia nada", [1], { maintainer: persona(201), by: electrico, date: "2026-12-26" }],
    ["a otra persona, el mismo día", [3], { maintainer: persona(202), by: electrico }],
    ["trabajo extra", [7], { maintainer: persona(202), by: electrico, date: "24/12/2026", extra: true, reason: "Urgente" }],
    ["de otra especialidad", [20], { maintainer: persona(203), by: electrico, date: "2026-12-26" }],
    ["a alguien de otro equipo", [1], { maintainer: persona(203), by: electrico }],
    ["una terminada, una anulada y una que no existe", [10, 12, 999], { maintainer: persona(201), by: electrico }],
    ["solo si sigue libre", [3], { maintainer: persona(201), by: electrico, onlyFree: true }],
    ["cambiar el día no le corresponde", [3], { date: "2026-12-30", by: electrico }],
    ["sin responsable ni nadie elegido", [1], { by: { ...electrico }, date: null, maintainer: null }],
    ["el administrador no asigna", [31], { maintainer: persona(206), by: admin }],
  ])("%s", async (_, codigos, plan) => {
    expect(await cambiar(codigos, (api, c) => api.planOrders(c, plan))).toMatchSnapshot();
  });

  it("en Producción, solo sus máquinas y las de la otra persona", async () => {
    await g.entrar(103);
    const asignar = (code, a) => (api, c) => api.planOrders(c, { maintainer: persona(a), by: autonomo, date: "2026-12-26" });
    expect(await cambiar([30], asignar(30, 205))).toMatchSnapshot("de ambos");
    expect(await cambiar([31], asignar(31, 205))).toMatchSnapshot("la máquina no es de la otra persona");
    expect(await cambiar([32], asignar(32, 206))).toMatchSnapshot("la máquina no es de quien asigna");
  });
});

describe("mover, anular y reactivar es del administrador", () => {
  beforeAll(() => g.entrar(100));

  it.each([
    ["mover", [3, 4], (api, c) => api.planOrders(c, { date: "2026-12-28", by: admin, reason: "Parada" })],
    ["mover una sin responsable", [32], (api, c) => api.planOrders(c, { date: "2026-12-28", by: admin })],
    ["volver a planificar una vencida", [13], (api, c) => api.planOrders(c, { date: "2026-12-28", by: admin })],
    ["quitar del plan conserva lo terminado", [4, 5], (api, c) => api.releaseOrders(c, { reason: "Sin repuesto", by: admin })],
    ["quitar una terminada", [10], (api, c) => api.releaseOrders(c, { by: admin })],
    ["quitar sin ser administrador", [21], (api, c) => api.releaseOrders(c, { by: electrico })],
    ["anular", [21, 31], (api, c) => api.cancelOrders(c, { reason: "NO MANTENCION", detail: " feriado ", by: admin })],
    ["anular una completada", [10], (api, c) => api.cancelOrders(c, { reason: "ERROR", by: admin })],
    ["anular sin ser administrador", [33], (api, c) => api.cancelOrders(c, { reason: "ERROR", by: autonomo })],
    ["reactivar conserva día y persona", [21], (api, [c]) => api.restoreOrder(c, { reason: "Sí habrá", by: admin })],
    ["reactivar una que no está anulada", [21], (api, [c]) => api.restoreOrder(c, { by: admin })],
    ["reactivar una que no existe", [999], (api, [c]) => api.restoreOrder(c, { by: admin })],
  ])("%s", async (_, codigos, accion) => {
    expect(await cambiar(codigos, accion)).toMatchSnapshot();
  });
});

describe("solicitudes", () => {
  const pide = (type, extra) => (api, c) => api.requestOrderChange(c, { type, reason: "FALTA REPUESTO", detail: " no llegó ", by: electrico, ...extra });
  const hora = () => g.leer(3).then(({ info }) => info.solicitud?.at);

  it("el supervisor pide, repite, retira y vuelve a pedir", async () => {
    await g.entrar(101);
    expect(await cambiar([3, 10], pide("anular"))).toMatchSnapshot("pide");
    expect(await cambiar([3], pide("mover", { date: "2026-12-29" }))).toMatchSnapshot("ya tenía una");
    expect(await cambiar([3], async (api, [c]) => api.withdrawOrderRequest(c, "otra hora"))).toMatchSnapshot("retira otra");
    const at = await hora();
    expect(await cambiar([3], (api, [c]) => api.withdrawOrderRequest(c, at))).toMatchSnapshot("retira");
    expect(await cambiar([3], pide("mover", { date: "2026-12-29" }))).toMatchSnapshot("vuelve a pedir");
  });

  it("el administrador las ve juntas y responde", async () => {
    await g.entrar(100);
    expect(await grabar((api) => api.listRequests())).toMatchSnapshot("lista");
    const at = await hora();
    expect(await cambiar([3], (api, c) => api.rejectOrderRequests(c, { note: "No", by: electrico, requestAt: at }))).toMatchSnapshot("no le corresponde a un supervisor");
    expect(await cambiar([3], (api, c) => api.rejectOrderRequests(c, { note: "Hay repuesto", by: admin, requestAt: at }))).toMatchSnapshot("rechaza");
    expect(await cambiar([3], (api, c) => api.planOrders(c, { date: "2026-12-29", by: admin, requestAt: at }))).toMatchSnapshot("ya respondida");
    expect(await cambiar([3], (api, c) => api.planOrders(c, { date: "2026-12-29", by: admin }))).toMatchSnapshot("mover limpia la respuesta");
  });

  it("una solicitud de una orden ya terminada no cuenta", async () => {
    const con = (status) => ({ code: 1, info: { status, solicitud: { estado: "pendiente", at: "x" } } });
    expect([0, 1, 2, 3, 4, "0", undefined].map((s) => Boolean(g.api.getOrderRequest(con(s))))).toMatchSnapshot();
    expect(g.api.getOrderRequest(null)).toBeNull();
  });
});

describe("máquinas con mantención", () => {
  const rango = { from: "2026-12-20", to: "2027-01-10" };
  const celda = (maquina, estado, fecha = "2027-01-04") => ({ fecha, maquina, estado });
  const guardar = async (cambios, opciones) => ({
    ...(await grabar((api) => api.saveMachinePlan(cambios, opciones))),
    plan: (await g.tabla("plan_maquinas")).map((f) => [f.maquina, f.estado, f.motivo, f.por_code].join(" · ")),
  });

  it("el administrador marca, bloquea y solo desbloquea a propósito", async () => {
    await g.entrar(100);
    expect(await guardar([], { by: admin })).toMatchSnapshot("nada");
    expect(await guardar([celda("KBA", "con"), celda("ISW", "sin")], { by: admin, reason: "Parada" })).toMatchSnapshot("marca y bloquea");
    expect(await guardar([celda("ISW", "con")], { by: admin })).toMatchSnapshot("bloqueada");
    expect(await guardar([celda("ISW", "quitada")], { by: admin, unlock: true })).toMatchSnapshot("desbloquea");
    expect(await guardar([celda("ISW", "sin")], { by: admin })).toMatchSnapshot("bloquea otra vez");
    expect(await grabar((api) => api.listMachinePlan(rango))).toMatchSnapshot("plan");
  });

  it("no se planifica en una máquina bloqueada, pero sí se cambia a la persona", async () => {
    await g.entrar(101);
    expect(await cambiar([2], (api, c) => api.planOrders(c, { maintainer: persona(202), by: electrico, date: "2027-01-04" }))).toMatchSnapshot();
  });

  it("el supervisor solo puede pedir", async () => {
    expect(await guardar([celda("KBA", "sin")], { by: electrico })).toMatchSnapshot("cambiar");
    expect(await guardar([celda("KBA", "solicitada"), celda("ISW", "solicitada")], { by: electrico, reason: "Feriado" })).toMatchSnapshot("pedir");
    expect(await grabar((api) => api.assertMachineCells(["2027-01-04|KBA"], { blocked: false, asked: true }))).toMatchSnapshot("sigue igual");
    expect(await grabar((api) => api.assertMachineCells(["2027-01-04|KBA"], { blocked: true }))).toMatchSnapshot("cambió");
  });

  it("en Producción solo se ve el plan de sus máquinas", async () => {
    await g.entrar(205);
    expect(await grabar((api) => api.listMachinePlan(rango))).toMatchSnapshot();
  });

  it("el administrador ve las solicitudes de máquinas y de órdenes", async () => {
    await g.entrar(100);
    expect(await grabar((api) => api.listRequests())).toMatchSnapshot();
  });

  it("sin conexión no se guarda y no se inventa un plan", async () => {
    g.conectar(false);
    const grabado = {
      guardar: await grabar((api) => api.saveMachinePlan([celda("KBA", "con")], { by: admin })),
      leer: await grabar((api) => api.listMachinePlan(rango)),
      solicitudes: await grabar((api) => api.listRequests()),
    };
    g.conectar(true);
    expect(grabado).toMatchSnapshot();
  });

  it("avisa cuando el plan pudo cambiar, y deja de avisar", () => {
    vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
    const refrescar = vi.fn();
    const detener = g.api.watchMachinePlan(refrescar);
    window.dispatchEvent(new Event("machine-plan:changed"));
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
    document.visibilityState = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(refrescar).toHaveBeenCalledTimes(3);
    detener();
    window.dispatchEvent(new Event("machine-plan:changed"));
    expect(refrescar).toHaveBeenCalledTimes(3);
    vi.unstubAllGlobals();
  });
});

describe("dejar libres todas las asignadas", () => {
  it("quita del plan las abiertas y conserva las cerradas", async () => {
    await g.entrar(100);
    expect(await grabar((api) => api.releaseAllAssignedOrders(admin))).toMatchSnapshot();
    expect(await grabar((api) => api.releaseAllAssignedOrders(admin))).toMatchSnapshot("sin ninguna asignada");
  });
});
