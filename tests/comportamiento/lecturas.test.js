/** Qué órdenes ve cada persona, con y sin conexión. */
import { beforeAll, describe, expect, it } from "vitest";
import { crearGrabadora } from "../soporte/grabadora.mjs";

let g;
beforeAll(async () => {
  g = await crearGrabadora();
});

const LECTURAS = {
  "todas las órdenes": (api) => api.listOrders(),
  "las de una especialidad": (api) => api.listOrdersSupervisor(1),
  "sin especialidad no hay nada": (api) => api.listOrdersSupervisor(null),
  "plan completo": (api) => api.listOrdersPlanificado(),
  "plan de una especialidad": (api) => api.listOrdersPlanificado("3"),
  "por aprobar": (api) => api.listOrdersReview(),
  "por revisar de una especialidad": (api) => api.fetchOrdersBySpecialityReview(1),
  "calendario del supervisor": (api) => api.listOrdersCalendar(3),
  "las de un mantenedor": (api) => api.fetchOrdersByAssignedUser(201),
  "las de nadie": (api) => api.fetchOrdersByAssignedUser(undefined),
  "checklist del mantenedor": (api) => api.listChecklistWork("201"),
  "checklist de quien no tiene código": (api) => api.listChecklistWork(null),
  "varias por código": (api) => api.getOrdersByCodes([10, 12, 999]),
  "una por código": (api) => api.getOrderByCode("8"),
  "una que no existe": (api) => api.getOrderByCode(999),
  "asignadas y abiertas": (api) => api.listAssignedOrdersState01(),
  "sin asignar": (api) => api.listUnassignedOrders(),
  "códigos que ya existen": (api) => api.getExistingOrderCodes([1, "2", 999, "x", null]),
  "sin especialidad reconocida": (api) => api.listOrdersWithoutSpeciality(),
  "personas": (api) => api.listUsers(),
  "mantenedores activos": (api) => api.listActiveMaintainers(),
  "una persona": (api) => api.getUser("205"),
  "una persona que no existe": (api) => api.getUser(999),
};

describe.each([
  [100, "administrador"],
  [101, "supervisor de Mantenimiento"],
  [103, "supervisor de Producción: solo sus máquinas"],
  [105, "supervisor de Producción sin máquinas"],
  [104, "solo métricas"],
  [201, "mantenedor"],
  [205, "mantenedor de Producción"],
])("%i, %s", (code) => {
  it("entra con su perfil", async () => {
    g.conectar(true);
    expect(await g.grabar(() => g.entrar(code))).toMatchSnapshot();
  });

  it.each(Object.entries(LECTURAS))("%s", async (_, leer) => {
    expect(await g.grabar(leer)).toMatchSnapshot();
  });

  it("sin conexión responde con lo guardado en el equipo", async () => {
    g.conectar(false);
    const sinConexion = {};
    // Esta solo se usa al crear una especialidad, que necesita conexión.
    const { "sin especialidad reconocida": _, ...lecturas } = LECTURAS;
    for (const [nombre, leer] of Object.entries(lecturas)) {
      const { responde, pide } = await g.grabar(leer);
      expect(pide).toEqual([]);
      sinConexion[nombre] = responde;
    }
    g.conectar(true);
    expect(sinConexion).toMatchSnapshot();
  });
});

describe("perfil", () => {
  it("sin conexión usa el último perfil de esa misma cuenta", async () => {
    g.conectar(false);
    const [conocida, otra] = [201, 202].map((c) => `00000000-0000-4000-8000-${String(c).padStart(12, "0")}`);
    const grabado = {
      conocida: await g.grabar((api) => api.getUserById(conocida)),
      "de la lista": await g.grabar((api) => api.getUserById(otra)),
      desconocida: await g.grabar((api) => api.getUserById("otra-cuenta")),
      vacía: await g.grabar((api) => api.getUserById(null)),
    };
    g.conectar(true);
    expect(grabado).toMatchSnapshot();
  });
});
