/** Maneja un Edge o Chrome sin ventana, sin instalar nada más. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CANDIDATOS = [
  process.env.NAVEGADOR,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);

export const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

export async function abrirNavegador(puerto = 9611) {
  const ejecutable = CANDIDATOS.find((c) => fs.existsSync(c));
  if (!ejecutable) throw new Error("No encontré Edge ni Chrome. Indica la ruta en NAVEGADOR.");
  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), "sigem-estres-"));
  const proceso = spawn(ejecutable, ["--headless=new", `--remote-debugging-port=${puerto}`, `--user-data-dir=${perfil}`, "--no-first-run", "--enable-precise-memory-info", "about:blank"], { stdio: "ignore" });

  let pagina;
  for (let i = 0; i < 80 && !pagina; i += 1) {
    await pausa(250);
    try {
      pagina = (await (await fetch(`http://127.0.0.1:${puerto}/json`)).json()).find((x) => x.type === "page");
    } catch { /* todavía está abriendo */ }
  }
  const ws = new WebSocket(pagina.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  const espera = new Map();
  const errores = [];
  let n = 0;
  const enviar = (method, params = {}) => new Promise((r) => { n += 1; espera.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { espera.get(m.id)?.(m); espera.delete(m.id); }
    else if (m.method === "Runtime.exceptionThrown") errores.push(m.params.exceptionDetails.exception?.description?.slice(0, 300));
    else if (m.method === "Page.javascriptDialogOpening") enviar("Page.handleJavaScriptDialog", { accept: true });
  };
  const evaluar = async (expression) => {
    const { result } = await enviar("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result?.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
    return result?.result?.value;
  };
  await enviar("Page.enable");
  await enviar("Runtime.enable");
  await enviar("Emulation.setDeviceMetricsOverride", { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });

  const hasta = async (condicion, maximo = 60_000) => {
    const inicio = Date.now();
    while (Date.now() - inicio < maximo) {
      if (await evaluar(`Boolean(${condicion})`)) return Date.now() - inicio;
      await pausa(25);
    }
    throw new Error(`No se cumplió a tiempo: ${condicion}`);
  };
  const clic = (texto) => evaluar(`(() => {
    const b = [...document.querySelectorAll("button, a")].find((x) => new RegExp(${JSON.stringify(texto)}, "i").test(x.innerText.replace(/\\s+/g, " ").trim()));
    if (!b || b.disabled) throw new Error("No se puede pulsar: " + ${JSON.stringify(texto)});
    b.click();
  })()`);
  const escribir = async (selector, valor) => {
    await evaluar(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await enviar("Input.insertText", { text: valor });
  };
  return {
    evaluar, hasta, clic, escribir, errores, enviar,
    ir: (url) => enviar("Page.navigate", { url }),
    captura: async (archivo) => fs.writeFileSync(archivo, Buffer.from((await enviar("Page.captureScreenshot", { format: "png" })).result.data, "base64")),
    cerrar: async () => { enviar("Browser.close"); await pausa(500); proceso.kill(); },
  };
}

export async function entrar(nav, puertoWeb, codigo) {
  await nav.ir(`http://127.0.0.1:${puertoWeb}/SIGEM/#/login`);
  await nav.hasta(`document.querySelector("input[type=password]")`);
  await nav.escribir("input[type=number]", String(codigo));
  await nav.escribir("input[type=password]", `demo${codigo}`);
  await nav.evaluar(`document.querySelector("form").requestSubmit()`);
  await nav.hasta(`!location.hash.includes("login")`);
}
