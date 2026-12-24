import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { crearEntorno } from "./soporte/entorno.mjs";
import { crearOrden } from "./soporte/ordenesFicticias.mjs";

const FIRMA = { nombre: "Admin Demo", firma: "100", fecha: "2026-12-22" };
const CODIGOS = [1, 2, 3, 4, 5, 6];
let entorno;
let avisos;

beforeAll(async () => {
  entorno = await crearEntorno({ ordenes: CODIGOS.map((n) => crearOrden(n, "pendiente", n)) });
  avisos = entorno.escucharCambios();
});

beforeEach(() => {
  entorno.conectar(true);
  entorno.tomarPedidos();
  avisos.length = 0;
});

const firmar = (orden) => ({ ...orden.info.checkListDict, admin: FIRMA });

describe("guardar una orden", () => {
  it("avisa qué orden cambió y entrega la versión que guardó el servidor", async () => {
    const orden = await entorno.api.getOrderByCode(1);
    await entorno.api.saveOrderChecklist(1, firmar(orden), { existingOrder: orden });

    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ reason: "order-checklist-updated", codes: [1] });
    expect(avisos[0].orders[0]).toEqual(JSON.parse(JSON.stringify(
      await entorno.api.getOrderByCode(1),
    )));
  });

  it("no vuelve a descargar ninguna lista", async () => {
    const orden = await entorno.api.getOrderByCode(2);
    entorno.tomarPedidos();
    await entorno.api.saveOrderChecklist(2, firmar(orden), { existingOrder: orden });

    expect(entorno.tomarPedidos().map((p) => p.method)).toEqual(["PATCH"]);
  });

  it("desde un resumen no borra los campos que el resumen no traía", async () => {
    const antes = await entorno.leer(3);
    const resumen = {
      code: 3,
      resumen: true,
      updated_at: (await entorno.api.getOrderByCode(3)).updated_at,
      info: { status: 2, Descripcion: antes.info.Descripcion, checkListDict: antes.info.checkListDict },
    };
    await entorno.api.saveOrderChecklist(3, firmar(antes), { existingOrder: resumen });

    const despues = await entorno.leer(3);
    expect(despues.info).toEqual({ ...antes.info, checkListDict: firmar(antes) });
    expect(despues.tasks).toEqual(antes.tasks);
  });

  it("conserva lo que otra persona guardó al mismo tiempo", async () => {
    const orden = await entorno.api.getOrderByCode(4);
    entorno.justoAntesDeEscribir(() =>
      entorno.servidor.db.query(
        `update orders set info = info || '{"prioridad": 9}', updated_at = now() where code = 4`,
      ),
    );
    await entorno.api.saveOrderChecklist(4, firmar(orden), { existingOrder: orden });

    const { info } = await entorno.leer(4);
    expect(info.prioridad).toBe(9);
    expect(info.checkListDict.admin).toEqual(FIRMA);
    expect(avisos[0].orders[0].info.prioridad).toBe(9);
  });
});

describe("guardar por lote", () => {
  it("avisa una sola vez, con todas las órdenes, y actualiza la caché", async () => {
    const ordenes = await Promise.all([5, 6].map((c) => entorno.api.getOrderByCode(c)));
    entorno.tomarPedidos();
    await entorno.api.saveBatchOrderChecklists(
      ordenes.map((o) => ({ code: o.code, existingOrder: o, checklistData: firmar(o) })),
    );

    expect(avisos).toHaveLength(1);
    expect(avisos[0].codes.toSorted()).toEqual([5, 6]);
    expect(entorno.tomarPedidos().map((p) => p.method)).toEqual(["PATCH", "PATCH"]);

    entorno.conectar(false);
    expect((await entorno.api.getOrderByCode(5)).info.checkListDict.admin).toEqual(FIRMA);
  });
});

describe("sin conexión", () => {
  it("avisa con la orden cambiada y la envía al volver la conexión", async () => {
    const orden = await entorno.api.getOrderByCode(1);
    entorno.conectar(false);
    const revision = { ...FIRMA, observaciones: "hecho sin conexión", tipo: "vencida" };
    await entorno.api.saveOrderReview(1, revision, { existingOrder: orden });
    expect(avisos[0].orders[0].info.revision_admin.observaciones).toBe("hecho sin conexión");
    expect((await entorno.leer(1)).info.revision_admin).toBeUndefined();

    entorno.conectar(true);
    await entorno.api.flushOfflineQueue();
    expect((await entorno.leer(1)).info.revision_admin.observaciones).toBe("hecho sin conexión");
    expect(avisos.at(-1)).toMatchObject({ reason: "offline-synced", orders: null });
  });
});
