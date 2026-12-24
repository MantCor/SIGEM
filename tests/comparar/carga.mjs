/**
 * Casos borde de descargar cada pantalla al abrirla: sin conexión, con una versión
 * que ya no está en el servidor y los PDF, que se bajan recién al pedirlos.
 *
 *   node tests/comparar/carga.mjs --dist <carpeta> [--compilada <dirección con que se compiló>]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { abrirNavegador, entrar, pausa } from "../estres/navegador.mjs";
import { iniciarServidor } from "../estres/servidor.mjs";
import { PERSONAS, crearPlanta } from "../soporte/planta.mjs";
import { crearSupabaseLocal } from "../soporte/supabaseLocal.mjs";

const { values: opciones } = parseArgs({
  options: { dist: { type: "string" }, compilada: { type: "string", default: "http://127.0.0.1:5491" } },
});
const WEB = 5512;

let fallas = 0;
const comprobar = (que, bien, detalle = "") => {
  if (!bien) fallas += 1;
  console.log(`${bien ? "bien " : "FALLA"} ${que}${bien ? "" : ` ${JSON.stringify(detalle).slice(0, 300)}`}`);
};

const servidor = await iniciarServidor({
  supabase: await crearSupabaseLocal({ usuarios: PERSONAS, ordenes: crearPlanta() }),
  dist: opciones.dist, puertoApi: WEB - 1, puertoWeb: WEB, mbps: 1000, latenciaMs: 0, urlCompilada: opciones.compilada,
});

const abrir = async (puerto, code) => {
  const nav = await abrirNavegador(puerto);
  await nav.enviar("Network.enable");
  await nav.enviar("Page.addScriptToEvaluateOnNewDocument", {
    source: "try { sessionStorage.cargas = Number(sessionStorage.cargas || 0) + 1 } catch {}",
  });
  await entrar(nav, WEB, code);
  return Object.assign(nav, {
    ver: async (direccion, texto, maximo = 8000) => {
      await nav.evaluar(`location.hash = ${JSON.stringify(`#${direccion}`)}`);
      return nav.hasta(`${texto}.test(document.querySelector("main")?.innerText)`, maximo).then(() => true, () => false);
    },
    principal: () => nav.evaluar(`document.querySelector("main").innerText.slice(0, 300)`),
    cargas: () => nav.evaluar("Number(sessionStorage.cargas)"),
  });
};

const sinConexion = async () => {
  const nav = await abrir(9671, 100);
  const descargas = fs.mkdtempSync(path.join(os.tmpdir(), "sigem-descargas-"));
  await nav.enviar("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: descargas });
  const esperarPdf = async (minimo) => {
    for (let i = 0; i < 100; i += 1) {
      const listos = fs.readdirSync(descargas).filter((archivo) => archivo.endsWith(".pdf"));
      if (listos.length >= minimo) return listos.map((a) => fs.readFileSync(path.join(descargas, a)));
      await pausa(150);
    }
    return [];
  };
  const esPdf = (archivos) => archivos.length > 0 && archivos.every((a) => a.length > 3000 && a.subarray(0, 5).toString() === "%PDF-");

  await nav.evaluar("navigator.serviceWorker.ready.then(() => true)");
  await nav.enviar("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  // Ninguna de estas pantallas se había abierto con conexión.
  comprobar("sin conexión abre Usuarios", await nav.ver("/admin", "/Usuarios/"), await nav.principal());
  comprobar("sin conexión abre Herramientas", await nav.ver("/admin?tab=adminTools", "/Cargar órdenes desde PDF/"), await nav.principal());
  comprobar("sin conexión abre Órdenes", await nav.ver("/metricas?tab=ordenes", "/Equipo|Filtros|orden/i"), await nav.principal());
  comprobar("sin conexión abre Generar PDF", await nav.ver("/metricas?tab=pdf", "/PDF/"), await nav.principal());
  comprobar("sin conexión abre Planificado", await nav.ver("/metricas?tab=planificado", "/mantenci/i"), await nav.principal());
  comprobar("no volvió a cargar la página", (await nav.cargas()) === 1, await nav.cargas());

  await nav.enviar("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await nav.ver("/admin", "/Usuarios/");
  await nav.ver("/metricas?tab=planificado", "/mantenci/i");
  const REPORTE = `[...document.querySelectorAll("main button")].find((b) => /reporte|informe/i.test(b.innerText + b.title))`;
  await nav.hasta(`${REPORTE} && !${REPORTE}.disabled`, 6000).catch(() => {});
  await nav.evaluar(`${REPORTE}?.click()`);
  comprobar("el reporte diario se descarga y es un PDF", esPdf(await esperarPdf(1)), await nav.principal());
  comprobar("sin errores en la página", nav.errores.length === 0, nav.errores);
  await nav.cerrar();
};

const versionAntigua = async () => {
  const nav = await abrir(9672, 100);
  await nav.enviar("Network.setBypassServiceWorker", { bypass: true });
  await nav.enviar("Network.setCacheDisabled", { cacheDisabled: true });
  await nav.enviar("Network.setBlockedURLs", { urls: ["*AdminTools*"] });
  await nav.ver("/admin", "/Usuarios/");
  const antes = await nav.cargas();

  comprobar("si falta una pantalla, avisa", await nav.ver("/admin?tab=adminTools", "/No se pudo abrir esta pantalla/", 12_000), await nav.principal());
  await pausa(1500);
  comprobar("volvió a cargar una sola vez, sin repetirse", (await nav.cargas()) === antes + 1, [antes, await nav.cargas()]);
  comprobar("el encabezado sigue funcionando", await nav.evaluar(`/Usuarios/.test(document.querySelector("header").innerText)`));
  comprobar("las otras pantallas siguen abriendo", await nav.ver("/admin", "/Nombre|Código/i"), await nav.principal());

  await nav.enviar("Network.setBlockedURLs", { urls: [] });
  await nav.evaluar("location.reload()");
  await pausa(800);
  comprobar("cuando vuelve, abre", await nav.ver("/admin?tab=adminTools", "/Cargar órdenes desde PDF/"), await nav.principal());
  await nav.cerrar();
};

await Promise.all([sinConexion(), versionAntigua()]);
servidor.cerrar();
console.log(fallas ? `${fallas} con problemas` : "Todo bien");
process.exit(fallas ? 1 : 0);
