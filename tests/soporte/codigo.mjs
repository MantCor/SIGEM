/** Lee src/ y arma el mapa de quién importa a quién, para vigilar la estructura. */
import fs from "node:fs";
import path from "node:path";

const RAIZ = path.resolve("src");
const EXTENSIONES = ["", ".js", ".jsx", "/index.js", "/index.jsx"];
const IMPORTS =
  /(?:^|\n)\s*(?:import|export)\s(?:[^"';]*?\sfrom\s)?["']([^"']+)["']|(\bimport\(|new URL\()\s*["']([^"']+)["']/g;

const relativo = (ruta) => path.relative(RAIZ, ruta).replaceAll("\\", "/");

const buscarArchivo = (ruta) =>
  EXTENSIONES.map((fin) => ruta + fin).find((r) => fs.existsSync(r) && fs.statSync(r).isFile());

/** `core/people`, `modules/ordenes`, `apps/metricas`, `shared` o el nombre de un archivo suelto. */
export const unidadDe = (archivo) => {
  const [capa, nombre, resto] = archivo.split("/");
  if (capa === "shared") return "shared";
  return resto ? `${capa}/${nombre}` : archivo;
};
export const capaDe = (archivo) => archivo.split("/")[0];

export const archivos = fs
  .readdirSync(RAIZ, { recursive: true })
  .map((nombre) => nombre.replaceAll("\\", "/"))
  .filter((nombre) => /\.jsx?$/.test(nombre));

export const texto = Object.fromEntries(
  archivos.map((archivo) => [archivo, fs.readFileSync(path.join(RAIZ, archivo), "utf8")]),
);

const sinComentarios = (codigo) => codigo.replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/[^\n]*/g, "$1");

/** Cada importación: `{ desde, pide, hacia, diferida }`. `hacia` es null si es una librería. */
export const importaciones = archivos.flatMap((desde) =>
  [...sinComentarios(texto[desde]).matchAll(IMPORTS)].map(([, fija, tipo, otra]) => {
    const [pide, uso] = (fija ?? otra).split("?");
    // Los estilos y las letras no son código: no cuentan para la estructura.
    const propia = /^(@\/|\.)/.test(pide) && !/\.(css|ttf)$/.test(pide);
    const ruta = pide.startsWith("@/")
      ? path.join(RAIZ, pide.slice(2))
      : path.resolve(RAIZ, path.dirname(desde), pide);
    const encontrada = propia ? buscarArchivo(ruta) : null;
    return { desde, pide, propia, hacia: encontrada ? relativo(encontrada) : null, diferida: Boolean(tipo) || uso === "worker" };
  }),
);

/** Primer ciclo de un grafo `{ nodo: [vecinos] }`, o null. */
export function buscarCiclo(grafo) {
  const estado = new Map();
  const camino = [];
  const visitar = (nodo) => {
    if (estado.get(nodo) === "listo") return null;
    if (estado.get(nodo) === "abierto") return [...camino.slice(camino.indexOf(nodo)), nodo].join(" → ");
    estado.set(nodo, "abierto");
    camino.push(nodo);
    for (const vecino of grafo[nodo] ?? []) {
      const ciclo = visitar(vecino);
      if (ciclo) return ciclo;
    }
    camino.pop();
    estado.set(nodo, "listo");
    return null;
  };
  for (const nodo of Object.keys(grafo)) {
    const ciclo = visitar(nodo);
    if (ciclo) return ciclo;
  }
  return null;
}

export const agrupar = (pares) => {
  const grupos = {};
  pares.forEach(([clave, valor]) => (grupos[clave] ??= new Set()).add(valor));
  return grupos;
};

/** Todo lo que se descarga junto con un archivo: sus importaciones que no son diferidas. */
export function alcance(inicio) {
  const vistos = new Set();
  const librerias = new Set();
  const visitar = (archivo) => {
    if (vistos.has(archivo)) return;
    vistos.add(archivo);
    importaciones
      .filter(({ desde, diferida }) => desde === archivo && !diferida)
      .forEach(({ propia, hacia, pide }) => (propia ? hacia && visitar(hacia) : librerias.add(pide)));
  };
  visitar(inicio);
  return { archivos: vistos, librerias };
}
