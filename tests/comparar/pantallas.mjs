/**
 * Compara dos compilaciones de SIGEM pantalla por pantalla, con las mismas
 * personas, órdenes y fecha. Sirve para comprobar que un cambio de estructura no
 * cambió lo que ve cada quien.
 *
 *   node tests/comparar/pantallas.mjs --antes <carpeta> --ahora <carpeta>
 *
 * Las dos se compilan igual, con cualquier dirección en VITE_SUPABASE_URL:
 *   VITE_SUPABASE_URL=http://127.0.0.1:5491 VITE_SUPABASE_ANON_KEY=prueba pnpm build --outDir <carpeta>
 *
 * Termina con error si alguna pantalla es distinta. No usa datos reales.
 */
import { parseArgs } from "node:util";
import { abrirNavegador, entrar, pausa } from "../estres/navegador.mjs";
import { iniciarServidor } from "../estres/servidor.mjs";
import { AHORA, PERSONAS, crearPlanta } from "../soporte/planta.mjs";
import { crearSupabaseLocal } from "../soporte/supabaseLocal.mjs";

const { values: opciones } = parseArgs({
  options: {
    antes: { type: "string" },
    ahora: { type: "string" },
    compilada: { type: "string", default: "http://127.0.0.1:5491" },
    ver: { type: "boolean", default: false },
  },
});

const ordenes = crearPlanta();
const pautaDe = (code) =>
  ordenes.find(({ info }) => info.asignado_a_code === code && [0, 1].includes(Number(info.status)))?.code;
const mantenedor = (code) => [
  "/mantenedor",
  "/mantenedor?tab=checklist",
  `/mantenedor/orden/${pautaDe(code)}`,
  `/mantenedor/orden/${pautaDe(code)}/tarea/0`,
  "/mantenedor/orden/1",
];
const supervisor = ["/supervisor", "/supervisor?tab=review", "/supervisor?tab=ordersStats", "/supervisor?tab=planificado"];

// Cada persona con las direcciones que abre; las últimas de cada una son ajenas,
// antiguas o no existen.
const RECORRIDO = {
  100: [
    "/inicio", "/admin", "/admin?tab=adminTools", "/metricas", "/metricas?tab=planificado", "/metricas?tab=ordenes",
    "/metricas?tab=pdf", "/admin?tab=ordersManager", "/admin?tab=planificado", "/admin?tab=ordersStats",
    "/admin?tab=ordersPDF", "/supervisor", "/no-existe",
  ],
  101: [...supervisor, "/admin", "/inicio"],
  102: supervisor,
  103: [...supervisor, "/metricas"],
  105: supervisor.slice(0, 2),
  104: ["/metricas", "/metricas?tab=pdf", "/metricas?tab=planificado", "/metricas?tab=ordenes", "/admin"],
  201: [...mantenedor(201), "/supervisor", "/inicio"],
  205: mantenedor(205),
};

// La página cree que es el momento de los datos, sea cuando sea que se ejecute.
const RELOJ = `(() => {
  const Real = Date, corrido = ${AHORA.getTime()} - Real.now();
  window.Date = class extends Real {
    constructor(...a) { a.length ? super(...a) : super(Real.now() + corrido); }
    static now() { return Real.now() + corrido; }
  };
})()`;

// Los identificadores internos de React y las horas cambian en cada apertura.
const LIMPIAR = `((html) => html
  .replace(/_r_\\w+_|«\\w+»/g, "_id_")
  .replace(/\\b\\d{1,2}:\\d{2}(:\\d{2})?\\b/g, "HH:MM")
  .replace(/blob:[^"]+/g, "blob"))`;

const LEER = `(() => {
  const limpiar = ${LIMPIAR};
  const texto = (e) => limpiar((e?.innerText ?? "").replace(/\\s+/g, " ").trim());
  const main = document.querySelector("main");
  return {
    direccion: location.hash,
    encabezado: texto(document.querySelector("header")),
    pestana: texto(document.querySelector("[aria-current]")),
    texto: texto(main),
    html: limpiar(main?.innerHTML ?? "").replace(/<!--[^>]*-->/g, ""),
    alto: main?.scrollHeight,
  };
})()`;

async function recorrer(nombre, dist, puerto) {
  const supabase = await crearSupabaseLocal({ usuarios: PERSONAS, ordenes });
  await supabase.como(
    PERSONAS[0].id,
    `insert into plan_maquinas (fecha, maquina, estado, motivo) values
     ('2026-12-24', 'KBA', 'con', null), ('2026-12-25', 'ISW', 'sin', 'Feriado'), ('2026-12-26', 'KBA', 'solicitada', 'Producción')`,
  );
  const servidor = await iniciarServidor({
    supabase, dist, puertoApi: puerto, puertoWeb: puerto + 1, mbps: 1000, latenciaMs: 0, urlCompilada: opciones.compilada,
  });
  const nav = await abrirNavegador(puerto + 2);
  await nav.enviar("Page.addScriptToEvaluateOnNewDocument", { source: RELOJ });

  // Quieta: sin pedidos ni cambios en la pantalla durante un momento.
  const esperarQuieta = async () => {
    let anterior = "";
    for (let iguales = 0, i = 0; iguales < 3 && i < 80; i += 1) {
      await pausa(120);
      const actual = await nav.evaluar(`location.hash + document.body.innerHTML.length + document.body.innerText`);
      const cargando = /Cargando|Actualizando/.test(actual);
      iguales = actual === anterior && !cargando ? iguales + 1 : 0;
      anterior = actual;
    }
  };

  const pantallas = {};
  for (const [code, direcciones] of Object.entries(RECORRIDO)) {
    await entrar(nav, puerto + 1, code);
    await esperarQuieta();
    pantallas[`${code} al entrar`] = { ...(await nav.evaluar(LEER)), pedidos: servidor.tomarRegistro().length };
    for (const direccion of direcciones) {
      await nav.evaluar(`location.hash = ${JSON.stringify(`#${direccion}`)}`);
      await esperarQuieta();
      pantallas[`${code} ${direccion}`] = {
        ...(await nav.evaluar(LEER)),
        pedidos: servidor.tomarRegistro().map(({ method, url }) => `${method} ${decodeURIComponent(url)}`).sort(),
      };
    }
    await nav.evaluar("localStorage.clear(); sessionStorage.clear(); indexedDB.deleteDatabase('SIGEM_DB')");
    await nav.ir("about:blank");
    await pausa(150);
  }
  const { errores } = nav;
  await nav.cerrar();
  servidor.cerrar();
  return { nombre, pantallas, errores };
}

const [antes, ahora] = await Promise.all([
  recorrer("antes", opciones.antes, 5491),
  recorrer("ahora", opciones.ahora, 5501),
]);

/** El primer tramo en que dos textos se separan. */
const separacion = (a, b) => {
  const [x, y] = [a, b].map((valor) => (typeof valor === "string" ? valor : JSON.stringify(valor)));
  let i = 0;
  while (i < x.length && x[i] === y[i]) i += 1;
  return `\n      antes: …${x.slice(Math.max(0, i - 60), i + 160)}\n      ahora: …${y.slice(Math.max(0, i - 60), i + 160)}`;
};

let distintas = 0;
for (const [pantalla, vieja] of Object.entries(antes.pantallas)) {
  const nueva = ahora.pantallas[pantalla];
  const cambios = Object.keys(vieja).filter((campo) => JSON.stringify(vieja[campo]) !== JSON.stringify(nueva[campo]));
  if (cambios.length) distintas += 1;
  if (opciones.ver || cambios.length) {
    console.log(`${cambios.length ? "DISTINTA" : "igual"}  ${pantalla}  (${vieja.texto.length} letras, ${vieja.pedidos.length ?? vieja.pedidos} pedidos)`);
  }
  cambios.forEach((campo) => console.log(`   ${campo}:${separacion(vieja[campo], nueva[campo])}`));
}
const total = Object.keys(antes.pantallas).length;
console.log(`${total - distintas} de ${total} pantallas iguales. Errores: antes ${antes.errores.length}, ahora ${ahora.errores.length}.`);
ahora.errores.forEach((error) => console.log(error));
process.exit(distintas || ahora.errores.length ? 1 : 0);
