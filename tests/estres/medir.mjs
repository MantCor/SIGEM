/**
 * Prueba de estrés de Revisar Órdenes.
 *
 *   node tests/estres/medir.mjs --dist <carpeta compilada> --nombre antes --salida antes.json
 *
 * 1. Un navegador real abre la pantalla, aprueba una orden y cambia de pestaña.
 * 2. Varias personas abren la pantalla a la vez, repitiendo los mismos pedidos
 *    que hizo el navegador y en el mismo orden.
 */
import fs from "node:fs";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { crearOrdenes } from "../soporte/ordenesFicticias.mjs";
import { crearSupabaseLocal } from "../soporte/supabaseLocal.mjs";
import { iniciarServidor } from "./servidor.mjs";
import { abrirNavegador, entrar, pausa } from "./navegador.mjs";

const { values: opciones } = parseArgs({
  options: {
    dist: { type: "string" }, nombre: { type: "string", default: "medicion" }, salida: { type: "string" },
    ordenes: { type: "string", default: "9368" }, personas: { type: "string", default: "1,5,10" },
    mbps: { type: "string", default: "50" }, latencia: { type: "string", default: "40" },
    api: { type: "string", default: "5491" }, web: { type: "string", default: "5493" }, captura: { type: "string" },
  },
});

const mb = (bytes) => Number((bytes / 1e6).toFixed(3));
const suma = (lista, campo) => lista.reduce((acc, x) => acc + x[campo], 0);
const percentil = (valores, p) => [...valores].sort((a, b) => a - b)[Math.max(0, Math.ceil(valores.length * p) - 1)];

const resumir = (pedidos, ms) => ({
  segundos: Number((ms / 1000).toFixed(2)),
  descargaMB: mb(suma(pedidos, "bytes")),
  pedidos: pedidos.length,
  servidorSegundos: Number((suma(pedidos, "servidorMs") / 1000).toFixed(2)),
});

/** Agrupa los pedidos que salieron a la vez; cada grupo espera al anterior. */
function enOleadas(pedidos) {
  const oleadas = [];
  let fin = -Infinity;
  [...pedidos].sort((a, b) => a.inicio - b.inicio).forEach((pedido) => {
    if (pedido.inicio >= fin) oleadas.push([]);
    oleadas.at(-1).push(pedido);
    fin = Math.max(fin, pedido.fin);
  });
  return oleadas;
}

async function repetir(oleadas, api) {
  const inicio = performance.now();
  for (const oleada of oleadas) {
    await Promise.all(oleada.map(async ({ method, url, headers, body }) => {
      const limpias = Object.fromEntries(Object.entries(headers).filter(([, v]) => v));
      const respuesta = await fetch(`http://127.0.0.1:${api}${url}`, { method, headers: limpias, ...(body && { body }) });
      if (!respuesta.ok) throw new Error(`${respuesta.status} en ${url}`);
      await respuesta.arrayBuffer();
    }));
  }
  return performance.now() - inicio;
}

const supabase = await crearSupabaseLocal({ ordenes: crearOrdenes(Number(opciones.ordenes)) });
const servidor = await iniciarServidor({
  supabase, dist: opciones.dist, puertoApi: Number(opciones.api), puertoWeb: Number(opciones.web),
  mbps: Number(opciones.mbps), latenciaMs: Number(opciones.latencia),
});
const nav = await abrirNavegador();
const resultado = { nombre: opciones.nombre, condiciones: { ordenes: Number(opciones.ordenes), mbps: Number(opciones.mbps), latenciaMs: Number(opciones.latencia) } };

const LISTA = `/Orden #\\d+/.test(document.querySelector("main")?.innerText || "")`;
const QUIETO = `!/Actualizando|Cargando/.test(document.querySelector("main")?.innerText || "")`;

async function medir(accion, condicion) {
  servidor.tomarRegistro();
  const inicio = performance.now();
  await accion();
  await nav.hasta(condicion);
  const ms = performance.now() - inicio;
  await pausa(600);
  const pedidos = servidor.tomarRegistro();
  return { resumen: resumir(pedidos, ms), pedidos };
}

await entrar(nav, Number(opciones.web), 100);
await pausa(800);

const abrir = await medir(() => nav.evaluar(`location.hash = "#/admin?tab=ordersManager"`), `${LISTA} && ${QUIETO}`);
resultado.abrir = abrir.resumen;
if (opciones.captura) await nav.captura(opciones.captura);

const primera = `document.querySelector("main input[type=checkbox]")`;
await nav.evaluar(`${primera}.click()`);
await nav.clic("^Dar 2da aprobación \\(1\\)");
await nav.hasta(`[...document.querySelectorAll("button")].some((b) => /Dar 2da Aprobación a 1/i.test(b.innerText) && !b.disabled)`);
const aprobar = await medir(() => nav.clic("Dar 2da Aprobación a 1"), `/registró la 2da aprobación/.test(document.body.innerText) && ${QUIETO}`);
resultado.aprobar = aprobar.resumen;

const pestana = await medir(() => nav.clic("^Aprobadas \\(2da"), `/con 2da Aprobación Completada/i.test(document.querySelector("main").innerText) && ${LISTA} && ${QUIETO}`);
resultado.verAprobadas = pestana.resumen;
resultado.pantalla = {
  elementos: await nav.evaluar(`document.querySelectorAll("main *").length`),
  memoriaMB: Math.round((await nav.evaluar("performance.memory.usedJSHeapSize")) / 1e6),
};
resultado.errores = nav.errores;
await nav.cerrar();

const oleadas = enOleadas(abrir.pedidos);
resultado.simultaneas = [];
for (const personas of opciones.personas.split(",").map(Number)) {
  servidor.tomarRegistro();
  const inicio = performance.now();
  const tiempos = await Promise.all(Array.from({ length: personas }, () => repetir(oleadas, opciones.api)));
  const total = performance.now() - inicio;
  const pedidos = servidor.tomarRegistro();
  resultado.simultaneas.push({
    personas, mediaSegundos: Number((percentil(tiempos, 0.5) / 1000).toFixed(2)), peorSegundos: Number((Math.max(...tiempos) / 1000).toFixed(2)),
    totalMB: mb(suma(pedidos, "bytes")), pedidos: pedidos.length, duracionSegundos: Number((total / 1000).toFixed(2)),
  });
}
servidor.cerrar();
if (opciones.salida) fs.writeFileSync(opciones.salida, JSON.stringify(resultado, null, 2));
console.log(JSON.stringify(resultado, null, 2));
process.exit();
