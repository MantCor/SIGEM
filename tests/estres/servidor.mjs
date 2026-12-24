/**
 * Sirve una compilación de SIGEM y un Supabase de prueba, con un enlace de
 * velocidad limitada y compartida, como el túnel por el que sale la Raspberry.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

const TIPOS = {
  ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webmanifest": "application/json",
};

const leerCuerpo = async (req) => {
  let texto = "";
  for await (const parte of req) texto += parte;
  return texto;
};

export async function iniciarServidor({ supabase, dist, puertoApi, puertoWeb, mbps, latenciaMs, urlCompilada }) {
  let registro = [];
  let enlaceLibre = 0;

  // Las respuestas salen una detrás de otra por el mismo enlace.
  const esperarEnlace = (bytes) => {
    const inicio = Math.max(performance.now(), enlaceLibre);
    enlaceLibre = inicio + (bytes * 8) / (mbps * 1000);
    return new Promise((r) => setTimeout(r, Math.max(0, enlaceLibre - performance.now() + latenciaMs)));
  };

  const api = http.createServer(async (req, res) => {
    const cabeceras = {
      "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "*",
      "Access-Control-Allow-Headers": req.headers["access-control-request-headers"] || "*",
      "Access-Control-Expose-Headers": "*", "Content-Type": "application/json",
    };
    if (req.method === "OPTIONS") return res.writeHead(204, cabeceras).end();
    const body = await leerCuerpo(req);
    const inicio = performance.now();
    const { status, body: respuesta } = await supabase.responder({ method: req.method, url: req.url, headers: req.headers, body });
    const servidorMs = performance.now() - inicio;
    const bytes = Buffer.byteLength(respuesta);
    await esperarEnlace(bytes);
    if (req.url.startsWith("/rest/v1/")) {
      registro.push({ method: req.method, url: req.url, headers: { authorization: req.headers.authorization, prefer: req.headers.prefer, accept: req.headers.accept }, body, status, bytes, servidorMs, inicio, fin: performance.now() });
    }
    res.writeHead(status, cabeceras).end(respuesta);
  });

  const web = http.createServer((req, res) => {
    const raiz = path.resolve(dist);
    let archivo = path.join(raiz, decodeURIComponent(req.url.split("?")[0]).replace(/^\/SIGEM/, ""));
    if (!archivo.startsWith(raiz) || !fs.existsSync(archivo) || fs.statSync(archivo).isDirectory()) archivo = path.join(raiz, "index.html");
    res.writeHead(200, { "Content-Type": TIPOS[path.extname(archivo)] || "application/octet-stream" });
    // Una compilación trae fija la dirección del servidor: se cambia por la de esta prueba.
    if (urlCompilada && archivo.endsWith(".js")) {
      res.end(fs.readFileSync(archivo, "utf8").replaceAll(urlCompilada, `http://127.0.0.1:${puertoApi}`));
      return;
    }
    fs.createReadStream(archivo).pipe(res);
  });

  await Promise.all([
    new Promise((r) => api.listen(puertoApi, "127.0.0.1", r)),
    new Promise((r) => web.listen(puertoWeb, "127.0.0.1", r)),
  ]);

  return {
    tomarRegistro: () => { const actual = registro; registro = []; return actual; },
    cerrar: () => { api.closeAllConnections(); web.closeAllConnections(); api.close(); web.close(); },
  };
}
