/**
 * Supabase mínimo para pruebas: PostgreSQL real (PGlite, en memoria) detrás de
 * la parte de la API que usa SIGEM. No sirve para producción.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { USUARIOS } from "./ordenesFicticias.mjs";

const MIGRACIONES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../supabase/migraciones",
);

const lit = (valor) => (valor === null ? "null" : `'${String(valor).replaceAll("'", "''")}'`);
const id = (nombre) => `"${nombre.replaceAll('"', "")}"`;

const ESQUEMA = `
  create role anon; create role authenticated;
  create schema auth; create schema extensions;
  create table auth.users (id uuid primary key, email text, encrypted_password text, updated_at timestamptz);
  create table auth.sessions (id uuid, user_id uuid);
  create function auth.jwt() returns jsonb language sql stable
    as $$ select '{"session_id": "prueba"}'::jsonb $$;
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
  create table public.usuarios (
    id uuid primary key, code int unique, name text, role text, speciality int,
    state boolean, signature text, created_at timestamptz, updated_at timestamptz
  );
  create table public.orders (
    code int primary key, info jsonb, tasks jsonb, protocolos jsonb,
    created_at timestamptz default now(), updated_at timestamptz default now()
  );
  create index idx_orders_status on public.orders ((info->>'status'));
  create index idx_orders_speciality on public.orders ((info->>'Especialidad_id'));
  create index idx_orders_assigned_to on public.orders ((info->>'asignado_a_code'));
  create index idx_orders_info_gin on public.orders using gin (info);
  grant usage on schema public, auth, extensions to anon, authenticated;
  grant select on public.usuarios to anon;
  grant all on public.usuarios, public.orders to authenticated;
  alter table public.orders enable row level security;
`;

// Los permisos reales no se conocen. Estos sirven para comprobar que lo nuevo
// respeta los que haya: cada rol ve una parte distinta.
const PERMISOS = `
  create policy prueba_orders on public.orders for all to authenticated using (
    case (select public.sigem_vista())
      when 'admin' then true
      when 'supervisor' then info->>'Especialidad_id' =
        (select u.speciality::text from public.usuarios u where u.id = (select auth.uid()))
      when 'mantenedor' then info->>'asignado_a_code' =
        (select u.code::text from public.usuarios u where u.id = (select auth.uid()))
      else false
    end
  );
`;

export async function crearSupabaseLocal({ ordenes = [], usuarios = USUARIOS, migraciones } = {}) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(ESQUEMA);
  const archivos = migraciones ?? fs.readdirSync(MIGRACIONES).filter((f) => f.endsWith(".sql")).sort();
  for (const archivo of archivos) {
    await db.exec(fs.readFileSync(path.join(MIGRACIONES, archivo), "utf8"));
  }
  await db.exec(PERMISOS);
  await insertar("usuarios", usuarios);
  await db.exec(`insert into auth.users (id, email, encrypted_password)
    select id, code || '@sistema.local', extensions.crypt('demo' || code, extensions.gen_salt('bf', 4)) from public.usuarios`);
  for (let i = 0; i < ordenes.length; i += 1000) await insertar("orders", ordenes.slice(i, i + 1000));
  await db.exec("analyze");

  function insertar(tabla, filas, sufijo = "") {
    const columnas = Object.keys(filas[0]).map(id).join(",");
    return db.query(
      `insert into ${id(tabla)} (${columnas}) select ${columnas}
       from json_populate_recordset(null::${id(tabla)}, ${lit(JSON.stringify(filas))}) ${sufijo}`,
    );
  }

  /** Ejecuta como lo haría la API: con el rol y el usuario de quien consulta. */
  async function como(uid, sql) {
    return db.transaction(async (tx) => {
      await tx.exec(`set local role ${uid ? "authenticated" : "anon"}; set local request.uid = ${lit(uid ?? "")}`);
      return tx.query(sql);
    });
  }

  return { db, como, insertar, responder: crearApi({ db, como, cuentas: usuarios.map(({ id, code }) => ({ id, code })) }) };
}

function columna(expresion) {
  const json = expresion.match(/^(\w+)((?:->\w+)*)->>"?([^"]+)"?$/);
  if (!json) return id(expresion);
  const camino = json[2].split("->").filter(Boolean).map((clave) => `->${lit(clave)}`).join("");
  return `${id(json[1])}${camino}->>${lit(json[3])}`;
}

function condicion(expresion, filtro) {
  if (filtro.startsWith("not.")) return `not (${condicion(expresion, filtro.slice(4))})`;
  const corte = filtro.indexOf(".");
  const operador = filtro.slice(0, corte);
  const valor = filtro.slice(corte + 1);
  const col = columna(expresion);
  if (operador === "is") return `${col} is ${valor}`;
  if (operador === "in") {
    const lista = valor.slice(1, -1).match(/"[^"]*"|[^,]+/g) || [];
    return lista.length
      ? `${col} in (${lista.map((v) => lit(v.replace(/^"|"$/g, ""))).join(",")})`
      : "false";
  }
  if (operador === "cs") return `${col} @> ${lit(valor)}`;
  const signo = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" }[operador];
  if (!signo) throw new Error(`Filtro sin soporte en las pruebas: ${expresion}=${filtro}`);
  return `${col} ${signo} ${lit(valor)}`;
}

const RESERVADOS = ["select", "order", "limit", "offset", "on_conflict", "columns"];

const donde = (params) => {
  const partes = [...params].filter(([k]) => !RESERVADOS.includes(k)).map(([k, v]) => condicion(k, v));
  return partes.length ? `where ${partes.join(" and ")}` : "";
};

const seleccion = (params) => {
  const pedido = params.get("select");
  return !pedido || pedido === "*" ? "*" : pedido.split(",").map((c) => id(c.trim())).join(",");
};

function lectura(origen, params) {
  const orden = params.get("order");
  const limite = Math.min(Number(params.get("limit") ?? 1000), 1000);
  return `select ${seleccion(params)} from ${origen} ${donde(params)}
    ${orden ? `order by ${orden.split(",").map((o) => { const [c, d] = o.split("."); return `${columna(c)} ${d === "desc" ? "desc" : "asc"}`; }).join(",")}` : ""}
    limit ${limite} offset ${Number(params.get("offset") ?? 0)}`;
}

const enJson = (sql) => `select coalesce(json_agg(t), '[]')::text as body from (${sql}) t`;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function sesion(usuario) {
  const expires_at = Math.floor(Date.now() / 1000) + 36_000;
  const user = { id: usuario.id, aud: "authenticated", role: "authenticated", email: `${usuario.code}@sistema.local`, app_metadata: {}, user_metadata: {} };
  return {
    access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: usuario.id, exp: expires_at, role: "authenticated" })}.prueba`,
    token_type: "bearer", expires_in: 36_000, expires_at, refresh_token: `r${usuario.code}`, user,
  };
}

const uidDe = (headers) => {
  const token = (headers.authorization || "").replace(/^Bearer /, "").split(".")[1];
  try {
    return token ? JSON.parse(Buffer.from(token, "base64url")).sub ?? null : null;
  } catch {
    return null;
  }
};

const ESTADO_HTTP = { 42501: 403, 23505: 409, 23503: 409, 42883: 404, 22023: 400 };

function crearApi({ db, como, cuentas }) {
  const json = (status, body) => ({ status, body: body === undefined ? "" : JSON.stringify(body) });

  async function funcion(nombre, args, params, uid) {
    const { rows } = await db.query(
      `select proretset, coalesce(proargnames, '{}') as nombres, string_to_array(oidvectortypes(proargtypes), ', ') as tipos from pg_proc where proname = ${lit(nombre)} and pronamespace = 'public'::regnamespace`,
    );
    if (!rows.length) return json(404, { code: "PGRST202", message: `Could not find the function public.${nombre}` });
    // Como PostgREST: cada argumento se convierte al tipo que declara la función.
    const { nombres, tipos } = rows[0];
    const lista = Object.keys(args ?? {})
      .map((k) => {
        const campo = `${id(k)} ${tipos[nombres.indexOf(k)]}`;
        return `${id(k)} => (select ${id(k)} from json_to_record(${lit(JSON.stringify(args))}) as a (${campo}))`;
      })
      .join(",");
    const llamada = `public.${id(nombre)}(${lista})`;
    const { rows: [fila] } = await como(
      uid,
      rows[0].proretset
        ? enJson(lectura(llamada, params))
        : `select coalesce(to_json(${llamada})::text, 'null') as body`,
    );
    return { status: 200, body: fila.body };
  }

  async function tabla(nombre, method, params, cuerpo, headers, uid) {
    const devolver = (headers.prefer || "").includes("return=representation");
    const t = id(nombre);
    if (method === "GET") {
      const { rows } = await como(uid, enJson(lectura(t, params)));
      return { status: 200, body: rows[0].body };
    }
    if (method === "PATCH") {
      const cambios = Object.keys(cuerpo).map(id);
      const { rows } = await como(uid, `
        with c as (update ${t} set (${cambios.join(",")}) =
          (select ${cambios.join(",")} from json_populate_record(null::${t}, ${lit(JSON.stringify(cuerpo))}))
          ${donde(params)} returning ${t}.*)
        select coalesce(json_agg(c), '[]')::text as body from c`);
      return { status: 200, body: devolver ? rows[0].body : "" };
    }
    if (method === "POST") {
      const filas = [].concat(cuerpo);
      const columnas = Object.keys(filas[0]).map(id);
      const clave = params.get("on_conflict");
      const { rows } = await como(uid, `
        with c as (insert into ${t} (${columnas.join(",")}) select ${columnas.join(",")}
          from json_populate_recordset(null::${t}, ${lit(JSON.stringify(filas))})
          ${clave ? `on conflict (${id(clave)}) do update set ${columnas.map((k) => `${k} = excluded.${k}`).join(",")}` : ""}
          returning *)
        select coalesce(json_agg(c), '[]')::text as body from c`);
      return { status: 201, body: devolver ? rows[0].body : "" };
    }
    const { rows } = await como(uid, `
      with c as (delete from ${t} ${donde(params)} returning *)
      select coalesce(json_agg(c), '[]')::text as body from c`);
    return { status: 200, body: devolver ? rows[0].body : "" };
  }

  return async function responder({ method, url, headers = {}, body = "" }) {
    const { pathname, searchParams } = new URL(url, "http://local");
    try {
      const cuerpo = body ? JSON.parse(body) : null;
      if (pathname === "/auth/v1/token") {
        const usuario = cuentas.find((u) =>
          searchParams.get("grant_type") === "refresh_token"
            ? cuerpo.refresh_token === `r${u.code}`
            : cuerpo.email === `${u.code}@sistema.local`,
        );
        const { rows: [clave] } = cuerpo.password && usuario
          ? await db.query(`select encrypted_password = extensions.crypt(${lit(cuerpo.password)}, encrypted_password) as vale from auth.users where id = ${lit(usuario.id)}`)
          : { rows: [{ vale: !cuerpo.password }] };
        return usuario && clave.vale ? json(200, sesion(usuario)) : json(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
      }
      if (pathname === "/auth/v1/signup") {
        const code = Number.parseInt(cuerpo.email, 10);
        if (cuentas.some((u) => u.code === code)) return json(422, { error_code: "user_already_exists", msg: "User already registered" });
        const usuario = { id: `00000000-0000-4000-8000-${String(code).padStart(12, "0")}`, code };
        cuentas.push(usuario);
        await db.query(`insert into auth.users (id, email, encrypted_password)
          values (${lit(usuario.id)}, ${lit(cuerpo.email)}, extensions.crypt(${lit(cuerpo.password)}, extensions.gen_salt('bf', 4)))`);
        return json(200, sesion(usuario));
      }
      if (pathname === "/auth/v1/user") {
        const usuario = cuentas.find((u) => u.id === uidDe(headers));
        return usuario ? json(200, sesion(usuario).user) : json(401, { msg: "sin sesión" });
      }
      if (pathname.startsWith("/auth/v1/")) return json(204);

      const uid = uidDe(headers);
      const rpc = pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
      const recurso = pathname.match(/^\/rest\/v1\/(\w+)$/);
      const respuesta = rpc
        ? await funcion(rpc[1], cuerpo, searchParams, uid)
        : await tabla(recurso[1], method, searchParams, cuerpo, headers, uid);
      if ((headers.accept || "").includes("pgrst.object") && respuesta.status < 300) {
        const filas = JSON.parse(respuesta.body || "[]");
        return filas.length === 1
          ? json(200, filas[0])
          : json(406, { code: "PGRST116", message: "0 rows", details: `The result contains ${filas.length} rows` });
      }
      return respuesta;
    } catch (error) {
      return json(ESTADO_HTTP[error.code] ?? 400, { code: error.code, message: error.message });
    }
  };
}
