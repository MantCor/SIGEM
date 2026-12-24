/**
 * Herramientas del administrador: cargar órdenes desde el PDF, hacer y
 * restaurar copias de seguridad, liberar las órdenes asignadas y eliminar las
 * que no tienen asignación.
 */
import { useState, useRef, useCallback, useEffect } from "react";
import ConfirmDialog from "@/shared/ConfirmDialog";
import { useAuth } from "@/core/session";
import { describeRejection } from "@/core/data";
import {
  listAssignedOrdersState01,
  listUnassignedOrders,
  deleteUnassignedOrders,
} from "@/modules/ordenes";
import { releaseAllAssignedOrders } from "@/modules/planificacion";
import { processAndStorePdf } from "./importOrdersPdf";
import { exportDatabaseBackup, importDatabaseBackup } from "./backup";

const LAST = {
  backup: "sigem_last_backup_summary",
  release: "sigem_last_release_summary",
  delete: "sigem_last_delete_unassigned_summary",
};

const readLast = (key) => {
  try {
    return JSON.parse(localStorage.getItem(LAST[key])) || null;
  } catch {
    return null;
  }
};

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const orders = (count) => plural(count, "orden", "órdenes");
const people = (count) => plural(count, "usuario", "usuarios");
const formatMoment = (ts) =>
  new Date(ts).toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short" });

function downloadJson(payload, fileName) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Lee el archivo antes de preguntar, para mostrar qué trae. */
async function readBackup(file) {
  const text = await file.text();
  let backup;
  try {
    backup = JSON.parse(text);
  } catch {
    throw new Error(`"${file.name}" no se puede leer. Elige una copia descargada desde SIGEM.`);
  }
  if (backup?.type !== "SIGEMBackup") {
    throw new Error(`"${file.name}" no es una copia de seguridad de SIGEM.`);
  }
  const made = new Date(backup.exportedAt);
  const count = (key) => (Array.isArray(backup.data?.[key]) ? backup.data[key].length : 0);
  if (!count("orders") && !count("users")) {
    throw new Error(`"${file.name}" no trae órdenes ni usuarios.`);
  }
  return {
    text,
    fileName: file.name,
    made: Number.isNaN(made.getTime()) ? null : formatMoment(made),
    orders: count("orders"),
    users: count("users"),
  };
}

const NOTICE = {
  success: "bg-ok-soft text-ok-ink",
  info: "bg-accent-soft text-accent-ink",
  warning: "bg-warn-soft text-warn-ink",
  error: "bg-bad-soft text-bad-ink",
};

function Tool({ title, description, children }) {
  return (
    <section className="card flex min-w-0 flex-col gap-4 sm:p-5">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="muted mt-0.5">{description}</p>
      </div>
      {children}
    </section>
  );
}

function LastTime({ children }) {
  return children ? <p className="border-t border-line pt-3 text-xs text-ink-2">{children}</p> : null;
}

function Count({ value, loading, label }) {
  return (
    <p className="flex items-baseline gap-2" aria-live="polite">
      <span className="text-3xl font-bold tabular-nums">{loading ? "…" : (value ?? "—")}</span>
      <span className="muted">{value === null && !loading ? "No se pudo contar" : label}</span>
    </p>
  );
}

export default function AdminTools() {
  const { user } = useAuth();
  const [notice, setNotice] = useState(null);
  // Qué se está haciendo: "pdf", "export" o vacío.
  const [working, setWorking] = useState("");
  const [pdfCount, setPdfCount] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [scope, setScope] = useState("all");
  const [backup, setBackup] = useState(null);
  const [asking, setAsking] = useState("");
  const [counts, setCounts] = useState({ assigned: null, unassigned: null });
  const [counting, setCounting] = useState(true);
  const [last, setLast] = useState(() => ({
    backup: readLast("backup"),
    release: readLast("release"),
    delete: readLast("delete"),
  }));
  const pdfInput = useRef(null);
  const backupInput = useRef(null);
  const lastCount = useRef(0);

  const say = (type, message) => setNotice({ type, message });

  const remember = (key, summary) => {
    const entry = { ...summary, executedBy: user?.name || "Administrador", ts: Date.now() };
    setLast((current) => ({ ...current, [key]: entry }));
    try {
      localStorage.setItem(LAST[key], JSON.stringify(entry));
    } catch (error) {
      console.warn("No se pudo recordar la última operación:", error);
    }
  };

  const loadCounts = useCallback(async () => {
    const turn = ++lastCount.current;
    setCounting(true);
    let next = { assigned: null, unassigned: null };
    try {
      const [assigned, unassigned] = await Promise.all([
        listAssignedOrdersState01(),
        listUnassignedOrders(),
      ]);
      next = { assigned: assigned.length, unassigned: unassigned.length };
    } catch (error) {
      console.warn("No se pudieron contar las órdenes:", error);
    }
    if (turn !== lastCount.current) return;
    setCounts(next);
    setCounting(false);
  }, []);

  useEffect(() => {
    loadCounts();
  }, [loadCounts]);

  // Los avisos de error se quedan hasta que se cierran.
  useEffect(() => {
    if (!notice || notice.type === "error" || notice.type === "warning") return undefined;
    const timer = setTimeout(() => setNotice(null), 10000);
    return () => clearTimeout(timer);
  }, [notice]);

  const loadPdf = async (file) => {
    if (!file || working) return;
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      say("error", `"${file.name}" no es un PDF.`);
      return;
    }
    setNotice(null);
    setPdfCount(0);
    setWorking("pdf");
    try {
      const result = await processAndStorePdf(file, setPdfCount);
      const added = typeof result === "number" ? result : (result?.count ?? 0);
      const repeated = result?.existingCount ?? 0;
      const known = repeated ? ` ${orders(repeated)} ya ${repeated === 1 ? "estaba" : "estaban"} en SIGEM y no se ${repeated === 1 ? "tocó" : "tocaron"}.` : "";
      if (added) say("success", `Se ${added === 1 ? "cargó" : "cargaron"} ${orders(added)} de "${file.name}".${known}`);
      else say("info", `"${file.name}" no trae órdenes nuevas.${known}`);
      loadCounts();
    } catch (error) {
      const unreadable = {
        InvalidPDFException: `"${file.name}" está dañado o no es un PDF. Descárgalo otra vez y vuelve a intentar.`,
        PasswordException: `"${file.name}" tiene contraseña. Guárdalo sin contraseña y vuelve a intentar.`,
      }[error?.name];
      say("error", unreadable || error?.message || "No se pudo leer el PDF. Revisa el archivo e intenta otra vez.");
    } finally {
      setWorking("");
    }
  };

  const downloadBackup = async () => {
    setNotice(null);
    setWorking("export");
    try {
      const { fromCache, ...payload } = await exportDatabaseBackup(scope);
      const users = payload.data.users.length;
      const total = payload.data.orders.length;
      if (!users && !total) {
        say("error", "No hay datos para respaldar. Revisa la conexión e intenta otra vez.");
        return;
      }
      const fileName = `SIGEM-backup-${scope}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
      downloadJson(payload, fileName);
      remember("backup", { action: "export", scope, fileName, usersCount: users, ordersCount: total });
      const contents = [scope !== "users" && orders(total), scope !== "orders" && people(users)]
        .filter(Boolean)
        .join(" y ");
      if (fromCache) {
        say(
          "warning",
          `Sin conexión con el servidor: la copia (${contents}) se hizo con lo guardado en este equipo y puede estar incompleta. Repítela cuando vuelva la conexión.`,
        );
      } else {
        say("success", `Copia descargada con ${contents}.`);
      }
    } catch (error) {
      say("error", error?.message || "No se pudo hacer la copia. Intenta otra vez.");
    } finally {
      setWorking("");
    }
  };

  const chooseBackup = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setNotice(null);
    try {
      setBackup(await readBackup(file));
    } catch (error) {
      say("error", error.message);
    }
  };

  const restore = async () => {
    const { text, fileName } = backup;
    const result = await importDatabaseBackup(text).catch((error) => {
      // Se guarda por partes: si falla, puede haber quedado una parte.
      throw new Error(`${describeRejection(error).replace(/\.?$/, ".")} Puede haberse restaurado solo una parte; vuelve a intentarlo.`);
    });
    const usersCount = result?.restored?.users || 0;
    const ordersCount = result?.restored?.orders || 0;
    setBackup(null);
    remember("backup", { action: "import", fileName, usersCount, ordersCount });
    say("success", `Se restauraron ${orders(ordersCount)} y ${people(usersCount)} desde "${fileName}".`);
    loadCounts();
  };

  const release = async () => {
    const { count, failed } = await releaseAllAssignedOrders(user);
    setAsking("");
    if (count) remember("release", { count });
    if (failed) {
      say("warning", `Se liberaron ${orders(count)}, pero ${failed} no ${failed === 1 ? "se pudo" : "se pudieron"}. Intenta otra vez.`);
    } else if (count) {
      say("success", `Se ${count === 1 ? "liberó" : "liberaron"} ${orders(count)}. Ya se pueden volver a asignar.`);
    } else {
      say("info", "No había órdenes asignadas para liberar.");
    }
    loadCounts();
  };

  const removeUnassigned = async () => {
    const { count } = await deleteUnassignedOrders(user);
    setAsking("");
    if (count) {
      remember("delete", { count });
      say("success", `Se ${count === 1 ? "eliminó" : "eliminaron"} ${orders(count)} sin asignar.`);
    } else {
      say("info", "No había órdenes sin asignar para eliminar.");
    }
    loadCounts();
  };

  const ask = (what) => {
    setNotice(null);
    setAsking(what);
    loadCounts();
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4 pb-8">
      <header>
        <h1 className="text-xl font-bold">Herramientas</h1>
        <p className="muted">Carga de órdenes, copias de seguridad y acciones sobre muchas órdenes a la vez.</p>
      </header>

      {notice ? (
        <div
          role={notice.type === "error" ? "alert" : "status"}
          className={`flex items-start justify-between gap-3 rounded-lg p-3 text-sm ${NOTICE[notice.type]}`}
        >
          <p className="min-w-0 py-1 break-words">{notice.message}</p>
          <button type="button" className="btn btn-sm shrink-0" onClick={() => setNotice(null)}>
            Cerrar
          </button>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Tool title="Cargar órdenes desde PDF" description="El archivo de programación de órdenes, tal como lo recibes.">
          <div
            onDragOver={(event) => {
              event.preventDefault();
              if (!working) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              loadPdf(event.dataTransfer.files?.[0]);
            }}
            className={`flex flex-1 flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed p-6 text-center ${
              dragging ? "border-accent bg-accent-soft" : "border-line-strong bg-sunken"
            }`}
          >
            <input
              ref={pdfInput}
              type="file"
              accept="application/pdf"
              className="hidden"
              aria-label="Archivo PDF de órdenes"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                loadPdf(file);
              }}
            />
            {working === "pdf" ? (
              <p role="status" className="text-sm font-medium">
                Leyendo el PDF… {pdfCount ? `${orders(pdfCount)} hasta ahora` : ""}
              </p>
            ) : (
              <>
                <p className="text-sm">Arrastra el PDF hasta aquí o búscalo en el equipo.</p>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={Boolean(working)}
                  onClick={() => pdfInput.current.click()}
                >
                  Elegir archivo PDF
                </button>
              </>
            )}
          </div>
          <p className="muted">
            Solo se agregan las órdenes nuevas. Las que ya están en SIGEM conservan su avance y su checklist.
          </p>
        </Tool>

        <Tool title="Copias de seguridad" description="Guarda los datos en un archivo o vuelve a una copia anterior.">
          <div className="space-y-2">
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Qué guardar</span>
              <select
                className="input min-h-10 w-full text-sm"
                value={scope}
                onChange={(event) => setScope(event.target.value)}
                disabled={Boolean(working)}
              >
                <option value="all">Todo: usuarios y órdenes</option>
                <option value="users">Solo usuarios</option>
                <option value="orders">Solo órdenes</option>
              </select>
            </label>
            <button type="button" className="btn btn-primary w-full" disabled={Boolean(working)} onClick={downloadBackup}>
              {working === "export" ? "Preparando la copia…" : "Descargar copia"}
            </button>
          </div>
          <div className="space-y-2 border-t border-line pt-4">
            <h3 className="text-sm font-medium">Volver a una copia anterior</h3>
            <p className="muted">
              Las órdenes y usuarios del archivo reemplazan a los actuales. Antes de cambiar algo verás qué trae.
            </p>
            <input
              ref={backupInput}
              type="file"
              accept="application/json,.json"
              className="hidden"
              aria-label="Archivo de copia de seguridad"
              onChange={chooseBackup}
            />
            <button
              type="button"
              className="btn w-full"
              disabled={Boolean(working)}
              onClick={() => backupInput.current.click()}
            >
              Elegir copia…
            </button>
          </div>
          <LastTime>
            {last.backup
              ? `Última ${last.backup.action === "import" ? "restauración" : "copia"}: ${formatMoment(last.backup.ts)}, ${orders(last.backup.ordersCount ?? 0)} y ${people(last.backup.usersCount ?? 0)}.`
              : null}
          </LastTime>
        </Tool>

        <Tool
          title="Liberar órdenes asignadas"
          description="Quita el mantenedor y la fecha a todas las órdenes pendientes o en progreso, para volver a planificarlas."
        >
          <Count value={counts.assigned} loading={counting} label="asignadas ahora" />
          <p className="muted">Las completadas, anuladas y vencidas no cambian. Queda registrado en el historial de cada orden.</p>
          <button
            type="button"
            className="btn mt-auto w-full"
            disabled={counting || counts.assigned === 0}
            onClick={() => ask("release")}
          >
            Liberar todas…
          </button>
          <LastTime>
            {last.release
              ? `Última vez: ${formatMoment(last.release.ts)}, ${orders(last.release.count ?? 0)}, por ${last.release.executedBy}.`
              : null}
          </LastTime>
        </Tool>

        <Tool
          title="Eliminar órdenes sin asignar"
          description="Borra para siempre las órdenes pendientes que no tienen mantenedor ni fecha."
        >
          <Count value={counts.unassigned} loading={counting} label="sin asignar ahora" />
          <p className="muted">Solo se pueden recuperar con una copia de seguridad hecha antes.</p>
          <button
            type="button"
            className="btn mt-auto w-full text-bad-ink"
            disabled={counting || counts.unassigned === 0}
            onClick={() => ask("delete")}
          >
            Eliminar todas…
          </button>
          <LastTime>
            {last.delete
              ? `Última vez: ${formatMoment(last.delete.ts)}, ${orders(last.delete.count ?? 0)}, por ${last.delete.executedBy}.`
              : null}
          </LastTime>
        </Tool>
      </div>

      {asking === "release" ? (
        <ConfirmDialog
          title="Liberar todas las órdenes asignadas"
          confirmLabel="Liberar órdenes"
          busyLabel="Liberando…"
          disabled={counting || counts.assigned === 0}
          onConfirm={release}
          onClose={() => setAsking("")}
        >
          <Count value={counts.assigned} loading={counting} label="quedarán sin mantenedor ni fecha" />
          <p>Incluye las que un mantenedor ya empezó. Habrá que asignarlas otra vez.</p>
        </ConfirmDialog>
      ) : null}

      {asking === "delete" ? (
        <ConfirmDialog
          title="Eliminar las órdenes sin asignar"
          word="ELIMINAR"
          danger
          confirmLabel="Eliminar para siempre"
          busyLabel="Eliminando…"
          disabled={counting || counts.unassigned === 0}
          onConfirm={removeUnassigned}
          onClose={() => setAsking("")}
        >
          <Count value={counts.unassigned} loading={counting} label="se borrarán para siempre" />
          <p>Esto no se puede deshacer. Si tienes dudas, descarga antes una copia de seguridad.</p>
        </ConfirmDialog>
      ) : null}

      {backup ? (
        <ConfirmDialog
          title="Volver a esta copia"
          description={backup.fileName}
          word="RESTAURAR"
          danger
          confirmLabel="Restaurar copia"
          busyLabel="Restaurando…"
          onConfirm={restore}
          onClose={() => setBackup(null)}
        >
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-ink-2">Hecha el</dt>
            <dd>{backup.made ?? "Sin fecha"}</dd>
            <dt className="text-ink-2">Trae</dt>
            <dd>
              {orders(backup.orders)} y {people(backup.users)}
            </dd>
          </dl>
          <p>
            Volverán a como estaban en esa copia. Lo que se haya hecho después en ellos se pierde. Lo que no viene en
            el archivo no cambia.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
