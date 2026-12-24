/** Personas, roles, especialidades, carga y borrado de órdenes, y respaldos. */
import { beforeAll, describe, expect, it } from "vitest";
import { crearGrabadora } from "../soporte/grabadora.mjs";

let g;
let grabar;
beforeAll(async () => {
  g = await crearGrabadora();
  ({ grabar } = g);
  await g.entrar(100);
});

const conTabla = async (tabla, orden, accion) => ({ ...(await grabar(accion)), [tabla]: await g.tabla(tabla, orden) });
const idDe = async (tabla, name) =>
  (await g.servidor.db.query(`select id from ${tabla} where name = $1`, [name])).rows[0]?.id;

describe("roles", () => {
  it("se crean, se renombran, cambian de vista y se eliminan", async () => {
    const roles = (accion) => conTabla("roles", "name", accion);
    expect(await roles((api) => api.saveRole({ name: "  Jefe   de Planta ", view: "admin" }))).toMatchSnapshot("crear");
    expect(await roles((api) => api.saveRole({ name: "jefes de planta", view: "admin" }))).toMatchSnapshot("repetido");
    expect(await roles((api) => api.saveRole({ name: "Supervisores", view: "admin" }))).toMatchSnapshot("de los de siempre");
    const id = await idDe("roles", "Jefe de Planta");
    expect(await roles((api) => api.saveRole({ id, name: "Analista", view: "metricas" }))).toMatchSnapshot("modificar");
    await g.api.updateUser(104, { roleId: id, role: "metricas" });
    expect(await roles((api) => api.deleteRole(id))).toMatchSnapshot("en uso");
    await g.api.updateUser(104, { roleId: null });
    expect(await roles((api) => api.deleteRole(id))).toMatchSnapshot("eliminar");
    expect(await roles((api) => api.deleteRole(id))).toMatchSnapshot("ya no existe");
    expect(await grabar((api) => api.listRoles())).toMatchSnapshot("lista");
  });
});

describe("especialidades", () => {
  it("al crearla recoge las órdenes que nadie veía", async () => {
    const especialidades = (accion) => conTabla("especialidades", "id", accion);
    expect(await especialidades((api) => api.saveSpeciality({ name: "Instrumentista", code: "INS" }))).toMatchSnapshot("crear");
    expect(await g.base(40)).toMatchSnapshot("la orden que nadie veía");
    expect(await especialidades((api) => api.saveSpeciality({ name: "Otra", code: "INS" }))).toMatchSnapshot("código repetido");
    expect(await especialidades((api) => api.saveSpeciality({ name: "eléctricos" }))).toMatchSnapshot("nombre de las de siempre");
    expect(await especialidades((api) => api.deleteSpeciality(4))).toMatchSnapshot("en uso");
    expect(await especialidades((api) => api.saveSpeciality({ name: "Soldadores" }))).toMatchSnapshot("sin código");
    expect(await especialidades((api) => api.deleteSpeciality(5))).toMatchSnapshot("eliminar");
  });
});

describe("personas", () => {
  const personas = async (accion) => ({
    ...(await grabar(accion)),
    personas: (await g.tabla("usuarios", "code")).filter((p) => [106, 207, 210].includes(p.code)),
  });
  const nueva = { code: "210", name: " Nueva Persona ", role: "mantenedor", speciality: "3", area: "produccion", machines: ["KBA"], link: "planta", password: "Temporal-1234" };

  it("se crean con contraseña temporal y no se pisan", async () => {
    expect(await personas((api) => api.addUser(nueva))).toMatchSnapshot("crear");
    expect(await personas((api) => api.addUser({ ...nueva, name: "Encima" }))).toMatchSnapshot("código usado");
  });

  it("una cuenta que quedó sin perfil se recupera solo con su contraseña", async () => {
    await g.servidor.db.query("delete from usuarios where code = 210");
    expect(await personas((api) => api.addUser({ ...nueva, password: "otra-clave-1" }))).toMatchSnapshot("otra contraseña");
    expect(await personas((api) => api.addUser(nueva))).toMatchSnapshot("la misma");
  });

  it("se modifican, y sin conexión queda en cola", async () => {
    expect(await personas((api) => api.updateUser(207, { name: " Eléctrico Activo ", active: true, speciality: "2", machines: null, area: "mantenimiento", link: "externo" }))).toMatchSnapshot("datos");
    expect(await personas((api) => api.updateUser(999, { name: "Nadie" }))).toMatchSnapshot("no existe");
    expect(await personas((api) => api.updateUser(207, { password: "Nueva-1234" }))).toMatchSnapshot("contraseña");
    expect(await personas((api) => api.updateUser(207, { password: "123" }))).toMatchSnapshot("contraseña corta");
    g.conectar(false);
    expect(await personas((api) => api.updateUser(207, { active: false }))).toMatchSnapshot("sin conexión");
    expect(await personas((api) => api.addUser({ ...nueva, code: 211 }))).toMatchSnapshot("crear sin conexión");
    expect(await personas((api) => api.updateUser(207, { password: "Nueva-1234" }))).toMatchSnapshot("contraseña sin conexión");
    g.conectar(true);
    expect(await personas((api) => api.flushOfflineQueue())).toMatchSnapshot("al volver");
  });

  it("cada persona reemplaza su contraseña temporal", async () => {
    await g.servidor.db.query("update auth.users set encrypted_password = extensions.crypt('demo210', extensions.gen_salt('bf', 4)) where email = '210@sistema.local'");
    await g.entrar(210);
    expect(await personas((api) => api.createOwnPassword("corta1"))).toMatchSnapshot("no cumple");
    expect(await personas((api) => api.createOwnPassword("Propia-2026"))).toMatchSnapshot("cumple");
    expect(await personas((api) => api.createOwnPassword("Propia-2027"))).toMatchSnapshot("solo una vez");
    await g.entrar(100);
  });
});

describe("carga y borrado de órdenes", () => {
  const nuevas = [
    { code: "801", info: { "N Unidad": "01 KBA - A" }, tasks: { data: [{ status: 0 }, { status: 0 }] }, protocolos: ["T1"] },
    { info: { "Numero orden": "802" }, tasks: { data: [{ status: 2 }, { status: 0 }] } },
    { info: { Descripcion: "sin número" } },
  ];

  it("carga las que tienen número y calcula su estado", async () => {
    expect(await grabar((api) => api.bulkUpsertOrders(nuevas))).toMatchSnapshot("cargar");
    expect(await g.base(801, 802)).toMatchSnapshot("en la base");
    expect(await grabar((api) => api.bulkUpsertOrders([]))).toMatchSnapshot("nada");
    expect(await grabar((api) => api.bulkUpsertOrders(null))).toMatchSnapshot("inválido");
    g.conectar(false);
    expect(await grabar((api) => api.bulkUpsertOrders([{ ...nuevas[0], code: 803 }]))).toMatchSnapshot("sin conexión");
    expect(await grabar((api) => api.getExistingOrderCodes([801, 803, 804]))).toMatchSnapshot("ya existen");
    g.conectar(true);
    await g.api.flushOfflineQueue();
    expect(await g.base(803)).toMatchSnapshot("al volver");
  });

  it("borra solo las que nadie tiene", async () => {
    expect(await grabar((api) => api.deleteUnassignedOrders())).toMatchSnapshot("borrar");
    expect(await grabar((api) => api.deleteUnassignedOrders())).toMatchSnapshot("ninguna");
    expect((await g.servidor.db.query("select code from orders order by code")).rows.map((o) => o.code)).toMatchSnapshot("quedan");
  });
});

describe("respaldo", () => {
  it("se puede descargar y volver a cargar en una base vacía", async () => {
    const antes = {};
    for (const [tabla, orden] of [["orders", "code"], ["usuarios", "code"], ["especialidades", "id"], ["roles", "name"]]) antes[tabla] = await g.tabla(tabla, orden);
    const respaldo = await g.api.exportDatabaseBackup("all");
    expect(Object.fromEntries(Object.entries(respaldo.data).map(([k, v]) => [k, v.length]))).toMatchSnapshot("contenido");
    expect({ ...respaldo, data: Object.keys(respaldo.data) }).toMatchSnapshot("formato");

    await g.servidor.db.exec("delete from orders; delete from usuarios where code > 100; delete from especialidades;");
    expect(await grabar((api) => api.importDatabaseBackup(JSON.stringify(respaldo)))).toMatchSnapshot("cargar");
    const sinHora = (filas) => filas.map(({ updated_at: _, clave_temporal: _t, ...fila }) => fila);
    for (const tabla of Object.keys(antes)) {
      const orden = { orders: "code", usuarios: "code", especialidades: "id", roles: "name" }[tabla];
      expect(sinHora(await g.tabla(tabla, orden))).toEqual(sinHora(antes[tabla]));
    }
  });

  it("exporta por partes y sin conexión lo dice", async () => {
    const partes = async (scope) => {
      const { data, fromCache } = await g.api.exportDatabaseBackup(scope);
      return { fromCache, ...Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])) };
    };
    expect({ users: await partes("users"), orders: await partes("orders") }).toMatchSnapshot();
    g.conectar(false);
    expect(await partes("all")).toMatchSnapshot("sin conexión");
    g.conectar(true);
  });

  it.each([["vacío", ""], ["dañado", "{"], ["de otro sistema", '{"type":"otro"}']])("rechaza un archivo %s", async (_, texto) => {
    expect(await grabar((api) => api.importDatabaseBackup(texto))).toMatchSnapshot();
  });
});
