/**
 * La base de datos es una sola para todas las aplicaciones. Aquí se comprueba, con
 * un PostgreSQL de verdad, que ninguna tabla quede abierta y que la plantilla para
 * aplicaciones nuevas respete a cada rol.
 */
import fs from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { crearPlanta, PERSONAS } from "../soporte/planta.mjs";
import { crearSupabaseLocal } from "../soporte/supabaseLocal.mjs";

const PLANTILLA = fs.readFileSync("supabase/plantillas/aplicacion_nueva.sql", "utf8");
// La protección de estas dos vive en el servidor real; el de prueba solo la imita.
const ANTERIORES = ["orders", "usuarios"];

let db;
let como;
const uid = (code) => PERSONAS.find((persona) => persona.code === code).id;

beforeAll(async () => {
  ({ db, como } = await crearSupabaseLocal({ usuarios: PERSONAS, ordenes: crearPlanta() }));
  await db.exec(PLANTILLA);
  await db.exec(PLANTILLA); // Se puede aplicar más de una vez.
});

const filas = async (sql) => (await db.query(sql)).rows;
/** Lo que responde el servidor a una persona: sus filas, o el rechazo. */
const pedir = (code, sql) =>
  como(code && uid(code), sql).then(
    ({ rows, affectedRows }) => (rows.length ? rows : affectedRows),
    (error) => `rechazado: ${error.code}`,
  );

describe("ninguna tabla queda abierta", () => {
  it("todas tienen permisos por fila", async () => {
    const tablas = await filas(
      `select c.relname tabla, c.relrowsecurity protegida from pg_class c
       join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'`,
    );
    expect(tablas.length).toBeGreaterThan(5);
    expect(tablas.filter(({ tabla, protegida }) => !protegida && !ANTERIORES.includes(tabla))).toEqual([]);
  });

  it("sin iniciar sesión no se puede escribir en ninguna", async () => {
    expect(
      await filas(
        `select table_name, privilege_type from information_schema.role_table_grants
         where grantee in ('anon', 'PUBLIC') and table_schema = 'public' and privilege_type <> 'SELECT'`,
      ),
    ).toEqual([]);
  });

  it("sin iniciar sesión solo se lee lo que necesita la pantalla de ingreso", async () => {
    const visibles = await filas(
      `select table_name from information_schema.role_table_grants
       where grantee in ('anon', 'PUBLIC') and table_schema = 'public' and privilege_type = 'SELECT' order by 1`,
    );
    expect(visibles.map(({ table_name: tabla }) => tabla)).toEqual(["especialidades", "usuarios"]);
  });

  it("las funciones con permisos especiales no se pueden engañar ni usar sin cuenta", async () => {
    const funciones = await filas(
      `select p.proname nombre, p.proconfig config, has_function_privilege('anon', p.oid, 'execute') anonima
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prosecdef`,
    );
    expect(funciones.length).toBeGreaterThan(5);
    expect(funciones.filter(({ config }) => !config?.some((c) => c.startsWith("search_path=")))).toEqual([]);
    expect(funciones.filter(({ anonima }) => anonima)).toEqual([]);
  });
});

describe("plantilla de una aplicación nueva", () => {
  const agregar = (maquina, extra = "") =>
    `insert into ejemplo_registros (fecha, maquina, detalle${extra && ", por_code, por_name"})
     values ('2026-12-24', '${maquina}', 'Cambio de turno'${extra})`;
  const maquinas = async (code) => {
    const respuesta = await pedir(code, "select maquina from ejemplo_registros order by maquina");
    return Array.isArray(respuesta) ? respuesta.map(({ maquina }) => maquina) : respuesta;
  };

  beforeAll(async () => {
    for (const maquina of ["KBA", "ISW", "ET"]) await pedir(100, agregar(maquina));
  });

  it("cada rol lee lo que le corresponde", async () => {
    expect(await maquinas(100)).toEqual(["ET", "ISW", "KBA"]); // administrador
    expect(await maquinas(101)).toEqual(["ET", "ISW", "KBA"]); // supervisor
    expect(await maquinas(104)).toEqual(["ET", "ISW", "KBA"]); // solo métricas
    expect(await maquinas(201)).toEqual(["ET", "ISW", "KBA"]); // mantenedor
    expect(await maquinas(103)).toEqual(["ISW", "KBA"]); // Producción: sus dos máquinas
    expect(await maquinas(205)).toEqual(["KBA"]); // Producción: una
    expect(await maquinas(105)).toBe(0); // Producción sin máquinas
    expect(await maquinas(207)).toBe(0); // cuenta desactivada
    expect(await maquinas(null)).toBe("rechazado: 42501"); // sin iniciar sesión
  });

  it("solo agregan el administrador y los supervisores, en las máquinas que ven", async () => {
    expect(await pedir(101, agregar("NT"))).toBe(1);
    expect(await pedir(103, agregar("KBA"))).toBe(1);
    for (const [code, maquina] of [[103, "ET"], [105, "KBA"], [104, "ET"], [201, "ET"], [205, "KBA"], [207, "ET"], [null, "ET"]]) {
      expect([code, maquina, await pedir(code, agregar(maquina))]).toEqual([code, maquina, "rechazado: 42501"]);
    }
  });

  it("quién lo hizo lo pone el servidor, no la página", async () => {
    await pedir(101, agregar("LAM", ", 100, 'Admin Demo'"));
    const buscar = () => filas("select por_code, por_name, detalle from ejemplo_registros where maquina = 'LAM'");
    expect(await buscar()).toEqual([{ por_code: 101, por_name: "Supervisor Eléctrico", detalle: "Cambio de turno" }]);
    await pedir(100, "update ejemplo_registros set detalle = 'Corregido', por_code = 999 where maquina = 'LAM'");
    expect(await buscar()).toEqual([{ por_code: 101, por_name: "Supervisor Eléctrico", detalle: "Corregido" }]);
  });

  it("solo el administrador cambia y borra", async () => {
    for (const code of [101, 103, 104, 201, 205, 207]) {
      expect([code, await pedir(code, "update ejemplo_registros set detalle = 'x'")]).toEqual([code, 0]);
      expect([code, await pedir(code, "delete from ejemplo_registros")]).toEqual([code, 0]);
    }
    expect(await pedir(100, "delete from ejemplo_registros where maquina = 'LAM'")).toBe(1);
  });

  it("el servidor rechaza datos incompletos", async () => {
    expect(await pedir(100, agregar("   "))).toBe("rechazado: 23514");
    expect(await pedir(100, "insert into ejemplo_registros (maquina, detalle) values ('KBA', 'x')")).toBe("rechazado: 23502");
  });

  it("aplicarla no cambia los permisos de lo compartido", async () => {
    const permisos = (base) =>
      base.query(
        `select tablename, policyname, cmd, qual, with_check from pg_policies
         where tablename not like 'ejemplo%' order by 1, 2`,
      );
    const sinPlantilla = await crearSupabaseLocal({ usuarios: PERSONAS, ordenes: crearPlanta().slice(0, 1) });
    expect((await permisos(db)).rows).toEqual((await permisos(sinPlantilla.db)).rows);
  });
});
