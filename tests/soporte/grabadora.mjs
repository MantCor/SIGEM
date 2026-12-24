/**
 * Graba qué hace la página en una acción: qué responde, qué le pide al servidor,
 * qué avisa a las demás pantallas y cómo queda la base. Las grabaciones están en
 * tests/comportamiento/__snapshots__ y se hicieron antes de reestructurar.
 */
import { createHash } from "node:crypto";
import { vi } from "vitest";
import { crearEntorno } from "./entorno.mjs";
import { AHORA, PERSONAS, crearPlanta } from "./planta.mjs";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** Quita lo que cambia en cada ejecución. */
const estable = (valor) =>
  JSON.parse(
    JSON.stringify(valor ?? null, (clave, dato) => (clave === "created_at" || clave === "ts" ? "·" : dato))
      .replace(UUID, (id) => (id.startsWith("00000000") ? id.slice(-3) : "uuid")),
  );

export const huella = (valor) =>
  createHash("sha256").update(JSON.stringify(estable(valor))).digest("hex").slice(0, 12);

const esOrden = (dato) => dato && typeof dato === "object" && dato.info && dato.code !== undefined;
const describir = ({ code, info }) =>
  `${code} · estado ${info.status} · ${info.asignado_a_code ?? "nadie"} · ${info.Fecha_Asignada ?? "sin día"}`;

/** Las órdenes se resumen en una línea; la huella cubre todos sus campos. */
function resumir(valor) {
  if (esOrden(valor)) return `${describir(valor)} · ${huella(valor)}`;
  if (valor instanceof Set || valor instanceof Map) return resumir([...valor]);
  if (valor instanceof Error) return `error: ${valor.message}`;
  if (Array.isArray(valor)) return valor.map(resumir);
  if (valor && typeof valor === "object" && !(valor instanceof Date)) {
    return Object.fromEntries(Object.entries(valor).map(([clave, dato]) => [clave, resumir(dato)]));
  }
  return valor;
}

const ordenarLotes = (resultado) => {
  // Se guardan varias a la vez: el orden en que terminan no importa.
  const porCodigo = (a, b) => Number(a.code) - Number(b.code);
  resultado?.successful?.sort?.(porCodigo);
  resultado?.failed?.sort?.(porCodigo);
  return resultado;
};

export async function crearGrabadora({ usuario = 100, ordenes = crearPlanta() } = {}) {
  vi.useFakeTimers({ now: AHORA, toFake: ["Date"] });
  const entorno = await crearEntorno({ usuario, ordenes, usuarios: PERSONAS });
  const avisos = [];
  for (const evento of ["orders:changed", "users:changed", "sync:changed", "machine-plan:changed"]) {
    window.addEventListener(evento, ({ detail }) =>
      avisos.push([evento, detail?.reason, detail?.codes?.toSorted((a, b) => a - b).join()].filter(Boolean).join(" ")),
    );
  }

  return {
    ...entorno,
    /** Ejecuta la acción y devuelve su grabación. */
    async grabar(accion) {
      entorno.tomarPedidos();
      avisos.length = 0;
      let responde;
      try {
        responde = resumir(ordenarLotes(await accion(entorno.api)));
      } catch (error) {
        responde = `error: ${error.message}`;
      }
      return estable({
        responde,
        pide: entorno.tomarPedidos().map(({ method, url }) => `${method} ${url}`).sort(),
        avisa: avisos.splice(0),
      });
    },
    /** Cómo quedaron esas órdenes en el servidor. */
    async base(...codigos) {
      const { rows } = await entorno.servidor.db.query(
        "select code, info, tasks from orders where code = any($1) order by code", [codigos],
      );
      return estable(rows.map(({ code, info, tasks }) => {
        const { Descripcion: _d, checkListDict, ...resto } = info;
        return { code, info: { ...resto, ...(Object.keys(checkListDict ?? {}).length ? { checkListDict } : {}) }, tareas: tasks.data.map((t) => t.status).join("") };
      }));
    },
    /** Cómo quedaron todas las filas de una tabla. */
    async tabla(nombre, orden = 1) {
      const { rows } = await entorno.servidor.db.query(`select * from ${nombre} order by ${orden}`);
      return estable(rows);
    },
    pendientes: () => estable(JSON.parse(localStorage.getItem("sigem_offline_mutations") || "[]")),
  };
}
