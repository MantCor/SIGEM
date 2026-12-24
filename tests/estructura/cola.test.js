/** La cola sin conexión no pierde nada, aunque cambien los módulos que la usan. */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { crearGrabadora } from "../soporte/grabadora.mjs";
import { crearPlanta } from "../soporte/planta.mjs";

let g;
let datos;

beforeAll(async () => {
  g = await crearGrabadora({ usuario: 100, ordenes: crearPlanta() });
  datos = await import("@/core/data");
});

beforeEach(() => {
  localStorage.removeItem("sigem_offline_mutations");
  localStorage.removeItem("sigem_rejected_changes");
  g.conectar(true);
});

describe("cola sin conexión", () => {
  it("un cambio que esta versión no conoce queda a la vista, no se descarta", async () => {
    datos.enqueueMutation("de-una-aplicacion-que-se-quito", { code: 1 });
    await datos.flushOfflineQueue();
    const { pending, rejected } = datos.getSyncStatus();
    expect(pending).toBe(0);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({ type: "de-una-aplicacion-que-se-quito", payload: { code: 1 } });
    expect(rejected[0].reason).toContain("no sabe enviar");
  });

  it("si la aplicación vuelve, el cambio se envía al reintentar", async () => {
    datos.enqueueMutation("de-una-aplicacion-nueva", { code: 7 });
    await datos.flushOfflineQueue();
    const enviados = [];
    datos.registerMutations({ "de-una-aplicacion-nueva": async (payload) => enviados.push(payload) });
    await datos.retryRejectedChanges();
    expect(enviados).toEqual([{ code: 7 }]);
    expect(datos.getSyncStatus()).toEqual({ pending: 0, rejected: [] });
  });

  it("un cambio rechazado no detiene a los que siguen, y se envían en orden", async () => {
    const enviados = [];
    datos.registerMutations({ "prueba-orden": async ({ n }) => enviados.push(n) });
    datos.enqueueMutation("prueba-orden", { n: 1 });
    datos.enqueueMutation("desconocido", {});
    datos.enqueueMutation("prueba-orden", { n: 2 });
    await datos.flushOfflineQueue();
    expect(enviados).toEqual([1, 2]);
    expect(datos.getSyncStatus().rejected).toHaveLength(1);
  });

  it("si se corta la red a la mitad, guarda desde el que falló", async () => {
    let cortada = true;
    const enviados = [];
    datos.registerMutations({
      "prueba-corte": async ({ n }) => {
        if (n === 2 && cortada) throw new TypeError("Failed to fetch");
        enviados.push(n);
      },
    });
    [1, 2, 3].forEach((n) => datos.enqueueMutation("prueba-corte", { n }));
    await datos.flushOfflineQueue();
    expect(enviados).toEqual([1]);
    expect(datos.getOfflineQueue().map(({ payload }) => payload.n)).toEqual([2, 3]);
    cortada = false;
    await datos.flushOfflineQueue();
    expect(enviados).toEqual([1, 2, 3]);
  });

  it("avisa una sola vez cuando terminó de enviar todo", async () => {
    let avisos = 0;
    datos.onQueueSent(() => (avisos += 1));
    datos.registerMutations({ "prueba-aviso": async () => {} });
    await datos.flushOfflineQueue();
    expect(avisos).toBe(0);
    datos.enqueueMutation("prueba-aviso", {});
    datos.enqueueMutation("prueba-aviso", {});
    await Promise.all([datos.flushOfflineQueue(), datos.flushOfflineQueue()]);
    expect(avisos).toBe(1);
  });

  it("al volver la conexión se envía sola", async () => {
    const [{ code }] = await g.api.listOrders(); // Deja las órdenes guardadas en el equipo
    g.conectar(false);
    await g.api.changeOrder(code, (order) => ({ info: { ...order.info, nota_prueba: "sin red" } }));
    expect(datos.getSyncStatus().pending).toBe(1);
    g.conectar(true);
    window.dispatchEvent(new Event("online"));
    await expect.poll(() => datos.getSyncStatus().pending, { timeout: 5000 }).toBe(0);
    expect((await g.leer(code)).info.nota_prueba).toBe("sin red");
  });
});
