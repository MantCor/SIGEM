/**
 * Prepara lo que la app espera del navegador y conecta su cliente con el
 * Supabase de prueba. Cuenta cada pedido para poder comprobar cuánto se baja.
 */
import { crearSupabaseLocal } from "./supabaseLocal.mjs";

class Almacen {
  #datos = new Map();
  getItem = (k) => this.#datos.get(k) ?? null;
  setItem = (k, v) => void this.#datos.set(k, String(v));
  removeItem = (k) => void this.#datos.delete(k);
  clear = () => this.#datos.clear();
}

export async function crearEntorno({ usuario = 100, ...opciones } = {}) {
  const servidor = await crearSupabaseLocal(opciones);
  const pedidos = [];
  let conectado = true;
  let antesDeEscribir = null;

  globalThis.window = new EventTarget();
  globalThis.localStorage = new Almacen();
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { get onLine() { return conectado; }, userAgent: "prueba" },
  });
  globalThis.fetch = async (entrada, opcionesFetch = {}) => {
    if (!conectado) throw new TypeError("fetch failed");
    const url = String(entrada.url ?? entrada);
    const method = opcionesFetch.method ?? "GET";
    const headers = Object.fromEntries(new Headers(opcionesFetch.headers));
    if (method === "PATCH" && antesDeEscribir) {
      const accion = antesDeEscribir;
      antesDeEscribir = null;
      await accion();
    }
    const { status, body } = await servidor.responder({ method, url, headers, body: opcionesFetch.body ?? "" });
    pedidos.push({ method, url: decodeURIComponent(url).replace("http://supabase.prueba", ""), bytes: Buffer.byteLength(body) });
    return new Response([204, 304].includes(status) ? null : body, { status, headers: { "Content-Type": "application/json" } });
  };

  const { supabase } = await import("@/utils/supabase");
  const { error } = await supabase.auth.signInWithPassword({
    email: `${usuario}@sistema.local`,
    password: `demo${usuario}`,
  });
  if (error) throw error;
  const api = await import("@/utils/APIdb");

  /** Cierra la sesión y entra con otra persona, como hace la página. */
  const entrar = async (code) => {
    await supabase.auth.signOut();
    const { data, error: rechazo } = await supabase.auth.signInWithPassword({
      email: `${code}@sistema.local`,
      password: `demo${code}`,
    });
    if (rechazo) throw rechazo;
    const perfil = await api.getUserById(data.user.id);
    api.limitToMachinesOf(perfil);
    return perfil;
  };

  return {
    api,
    entrar,
    servidor,
    leer: async (code) =>
      (await servidor.db.query("select * from orders where code = $1", [code])).rows[0],
    tomarPedidos: () => pedidos.splice(0),
    conectar: (valor) => {
      conectado = valor;
    },
    /** Simula que otra persona guarda justo antes que la app. */
    justoAntesDeEscribir: (accion) => {
      antesDeEscribir = accion;
    },
    escucharCambios: () => {
      const avisos = [];
      window.addEventListener("orders:changed", ({ detail }) => avisos.push(detail));
      return avisos;
    },
  };
}
