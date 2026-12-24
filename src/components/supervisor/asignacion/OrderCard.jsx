/**
 * Una pauta que se puede marcar, con sus tareas, anexos e historial. Con `locked`
 * no se puede marcar: `note` dice por qué.
 */
import { useId, useState } from "react";
import { getOrderAnnexes, getOrderAssignments } from "@/utils/orderFilters";

const ACTIONS = { liberada: "Liberada", reactivada: "Reactivada", anulada: "Anulada" };

const inDays = (days) => (days === 1 ? "1 día" : `${days} días`);

function DueTag({ order }) {
  const { isOverdue, isNearDue, daysRemaining: days } = order;
  if (!Number.isFinite(days)) return null;
  const text =
    days < 0
      ? `Vencida hace ${inDays(Math.abs(days))}`
      : days === 0
        ? "Vence hoy"
        : `Vence en ${inDays(days)}`;
  const tone = isOverdue
    ? "bg-bad-soft text-bad-ink"
    : isNearDue
      ? "bg-warn-soft text-warn-ink"
      : "bg-hover text-ink-2";
  return <span className={`tag ${tone}`}>{text}</span>;
}

function Tasks({ tasks }) {
  if (!tasks.length) return <p className="text-ink-2">Esta orden no trae el detalle de sus tareas.</p>;
  return (
    <ol className="space-y-2">
      {tasks.map((task, index) => (
        <li key={index} className="flex gap-2">
          <span className="text-ink-2 tabular-nums">{index + 1}.</span>
          <span className="min-w-0 flex-1 break-words">{task.Descripcion || "Sin descripción"}</span>
          <span className="shrink-0 text-ink-2">
            {[task.Taller, task["Hs Estim"] && `${task["Hs Estim"]} h`].filter(Boolean).join(" · ")}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Annexes({ annexes }) {
  if (!annexes.length) return <p className="text-ink-2">Esta orden no trae anexos de seguridad.</p>;
  return (
    <div className="max-h-72 space-y-3 overflow-y-auto">
      {annexes.map((text, index) => (
        <div key={index}>
          {annexes.length > 1 ? <p className="font-medium">Anexo {index + 1}</p> : null}
          <p className="break-words whitespace-pre-wrap">{text}</p>
        </div>
      ))}
    </div>
  );
}

function History({ entries }) {
  return (
    <ol className="space-y-2">
      {[...entries].reverse().map((entry, index) => (
        <li key={index}>
          <p className="font-medium">
            {ACTIONS[entry.accion] ? `${ACTIONS[entry.accion]} · ` : ""}
            {entry.asignado_a_name ||
              (entry.asignado_a_code ? `Mantenedor ${entry.asignado_a_code}` : "Sin mantenedor")}
          </p>
          <p className="text-ink-2">
            {entry.fecha_asignacion || "Sin fecha"}
            {entry.asignado_por_name ? `, por ${entry.asignado_por_name}` : ""}
            {entry.motivo ? `. ${entry.motivo}` : ""}
          </p>
        </li>
      ))}
    </ol>
  );
}

export default function OrderCard({ order, hours, person, selected, locked, note, onToggle }) {
  const [open, setOpen] = useState("");
  const id = useId();
  const info = order.info ?? {};
  const tasks = Array.isArray(order.tasks?.data) ? order.tasks.data : [];
  const annexes = getOrderAnnexes(order);
  const history = getOrderAssignments(order);
  const taskCount = tasks.length || order.tasks?.Tasks_N || 0;
  const frequency = info["Frec. Dias"];
  const facts = [
    frequency ? `Cada ${inDays(Number(frequency) || frequency)}` : null,
    hours > 0 ? `${hours.toLocaleString("es-CL")} h` : null,
    info["F inicial"] ? `Inicio ${info["F inicial"]}` : null,
    info["Proximo Venc."] ? `Vencimiento ${info["Proximo Venc."]}` : null,
  ].filter(Boolean);
  const sections = [
    ["tasks", `Tareas (${taskCount})`],
    ["annexes", `Anexos (${annexes.length})`],
    history.length ? ["history", `Historial (${history.length})`] : null,
  ].filter(Boolean);

  return (
    <li
      className={`rounded-xl border bg-surface ${selected ? "border-accent-ink ring-1 ring-accent-ink" : "border-line"}`}
    >
      <label className={`flex gap-3 p-3 pb-1 sm:p-4 sm:pb-1 ${locked ? "" : "cursor-pointer"}`}>
        <input
          type="checkbox"
          className="mt-0.5 size-5 shrink-0"
          checked={selected}
          disabled={locked}
          onChange={onToggle}
          aria-label={`Orden ${order.code}, ${info.Descripcion || "sin descripción"}`}
        />
        <span className="min-w-0 flex-1 text-sm">
          <span className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <span className="min-w-0 flex-1 basis-52 text-base leading-snug font-semibold break-words">
              {info.Descripcion || "Sin descripción"}
            </span>
            <span className="flex gap-1">
              {info.trabajo_extra ? <span className="tag bg-accent-soft text-accent-ink">Extra</span> : null}
              <DueTag order={order} />
            </span>
          </span>
          <span className="mt-0.5 block break-words">
            <span className="font-medium tabular-nums">{order.code}</span>
            <span className="text-ink-2"> · {info["N Unidad"] || "Sin unidad"}</span>
          </span>
          {person ? (
            <span className="mt-0.5 block font-medium">
              La hace {person}
              {Number(info.status) === 1 ? <span className="tag ml-2 bg-accent-soft text-accent-ink">Empezada</span> : null}
            </span>
          ) : null}
          <span className="mt-0.5 block text-ink-2">{facts.join(" · ")}</span>
        </span>
      </label>
      <div className="px-3 pt-1 text-sm empty:hidden sm:pr-4 sm:pl-12">{note}</div>
      <div className="flex flex-wrap px-2 pb-2 sm:pl-10">
        {sections.map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`btn btn-sm btn-ghost px-2 ${open === key ? "bg-hover text-ink" : ""}`}
            aria-expanded={open === key}
            aria-controls={`${id}-detail`}
            onClick={() => setOpen(open === key ? "" : key)}
          >
            {label}
          </button>
        ))}
      </div>
      {open ? (
        <div id={`${id}-detail`} className="border-t border-line bg-sunken p-3 text-sm last:rounded-b-xl sm:px-4">
          {open === "tasks" ? <Tasks tasks={tasks} /> : null}
          {open === "annexes" ? <Annexes annexes={annexes} /> : null}
          {open === "history" ? <History entries={history} /> : null}
        </div>
      ) : null}
    </li>
  );
}
