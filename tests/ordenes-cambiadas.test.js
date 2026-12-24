import { describe, expect, it } from "vitest";
import { applyChangedOrders } from "@/modules/ordenes/ordersChanged";

const orden = (code, status, extra = {}) => ({ code, info: { status, ...extra } });
const cerrada = (o) => o.info.status >= 2;

describe("applyChangedOrders", () => {
  const lista = [orden(1, 2), orden(2, 3), orden(3, 2)];

  it("cambia solo la orden indicada y no toca las demás", () => {
    const resultado = applyChangedOrders(lista, [orden(2, 3, { nota: "ok" })], cerrada);
    expect(resultado.map((o) => o.code)).toEqual([1, 2, 3]);
    expect(resultado[1].info.nota).toBe("ok");
    expect(resultado[0]).toBe(lista[0]);
  });

  it("conserva las columnas que el cambio no trae", () => {
    const [conTareas] = applyChangedOrders([{ ...orden(1, 2), tasks: { data: [1] } }], [orden(1, 3)]);
    expect(conTareas.tasks).toEqual({ data: [1] });
  });

  it("quita la que dejó de corresponder y agrega la que ahora corresponde", () => {
    const resultado = applyChangedOrders(lista, [orden(1, 0), orden(9, 4), orden(8, 1)], cerrada);
    expect(resultado.map((o) => o.code)).toEqual([2, 3, 9]);
  });

  it("reconoce el código aunque llegue como texto", () => {
    expect(applyChangedOrders(lista, [orden("2", 4)], cerrada)).toHaveLength(3);
  });
});
