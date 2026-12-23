/**
 * Máquinas con mantención: el calendario elige los días y son las columnas de la
 * tabla. Se arma de a poco: se agrega una máquina y se tocan sus días, que se
 * guardan solos.
 *
 * Con «Anular por no mantención» la tabla cambia de modo: tocar una casilla la
 * elige para anular, y nada se guarda hasta confirmar.
 */
import { useEffect, useState } from "react";
import { formatDayNumeric, formatDayShort, formatRange, isWeekend } from "@/utils/dateRange";
import { getMachineLabel } from "@/utils/maintenancePlan";
import { useSessionState } from "@/utils/useSessionState";

const STATUS_TEXT = {
  pending: "Guardando…",
  saving: "Guardando…",
  saved: "Cambios guardados",
};
const ICONS = {
  lock: "M7 11V8a5 5 0 0 1 10 0v3M5 11h14v9H5z",
  check: "m5 13 4 4L19 7",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6 6 18",
  clock: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
};

function Icon({ name, className = "size-4" }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d={ICONS[name]} />
    </svg>
  );
}

const toggleAll = (selection, keys) => {
  const next = new Set(selection);
  const remove = keys.every((key) => next.has(key));
  for (const key of keys) {
    if (remove) next.delete(key);
    else next.add(key);
  }
  return next;
};

function StepTitle({ number, children }) {
  return (
    <h3 className="flex items-start gap-2 font-semibold">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-bold text-accent-ink">
        {number}
      </span>
      <span className="min-w-0">{children}</span>
    </h3>
  );
}

const formatPeriod = (days) => {
  const text = formatRange({ from: days[0], to: days.at(-1) });
  return days.length === 1 ? `del ${text}` : text.replace(/^D/, "d");
};

export default function MachineBoard({
  calendar,
  days,
  machines,
  getCell,
  plan,
  machineMarks,
  storageKey,
  isAdmin,
  blocking,
  onBlockingChange,
  onBlock,
  onUnlock,
  onChange,
}) {
  const { status, error, mark, save, discard, hasUnsaved } = machineMarks;
  // Máquinas que alguien agregó, en el orden en que las fue poniendo.
  const [added, setAdded] = useSessionState(`${storageKey}_maquinas`, [], Array.isArray);
  const [lastAdded, setLastAdded] = useState("");
  const isBlocking = blocking !== null;

  // Las que ya tienen algo esos días aparecen solas; el resto, cuando se agregan.
  const isInUse = (machine) =>
    days.some((day) => {
      const cell = getCell(day, machine);
      return cell.on || cell.locked;
    });
  const inBoard = added.filter((machine) => machines.includes(machine));
  const rows = [
    ...machines.filter((machine) => !inBoard.includes(machine) && isInUse(machine)),
    ...inBoard,
  ];
  const available = machines.filter((machine) => !rows.includes(machine));

  const canEdit = plan.available && !plan.offline && !plan.loading;
  // Sin la tabla de máquinas igual se pueden anular las pautas de esos días.
  const canBlock = !plan.offline && !plan.loading;

  const add = (list) => {
    setAdded([...rows, ...list]);
    setLastAdded(list.at(-1));
  };
  const remove = (machine) => {
    const on = days.map((day) => getCell(day, machine)).filter((cell) => cell.on);
    if (on.length) mark(on.map((cell) => cell.key), false);
    setAdded(rows.filter((key) => key !== machine));
  };
  // Al desmarcar, mover o desbloquear su último día, la máquina sigue en la tabla.
  const keepRows = () => setAdded(rows);
  const markCells = (keys, value) => {
    keepRows();
    mark(keys, value);
  };

  useEffect(() => {
    if (!isBlocking) return undefined;
    const handleKey = (event) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) onBlockingChange(null);
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [isBlocking, onBlockingChange]);

  const unlockText = isAdmin ? "Quitar la anulación" : "Pedir que se quite la anulación";
  const hasRequests = rows.some((machine) => days.some((day) => getCell(day, machine).requested));
  const hasWeekend = days.some(isWeekend);
  const chosenText = `${blocking?.size} ${blocking?.size === 1 ? "casilla" : "casillas"}`;

  return (
    <section aria-labelledby="machine-board-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h2 id="machine-board-title" className="text-xl font-bold">
            Máquinas con mantención
          </h2>
          <p className="muted">
            {isBlocking
              ? "Estás anulando: nada cambia hasta que confirmes."
              : "Los días que elijas en el calendario son las columnas de la tabla. Se guarda solo."}
          </p>
        </div>
        <button
          type="button"
          className={`btn ${isBlocking ? "border-bad bg-bad-soft text-bad-ink ring-2 ring-bad" : ""}`}
          aria-pressed={isBlocking}
          disabled={!isBlocking && (!canBlock || !rows.length)}
          title={rows.length ? undefined : "Agrega primero una máquina"}
          onClick={() => onBlockingChange(isBlocking ? null : new Set())}
        >
          {isBlocking ? <Icon name="close" /> : <Icon name="lock" />}
          {isBlocking ? "Salir sin anular" : "Anular por no mantención"}
        </button>
      </div>

      <div className={`card mt-4 grid p-0 lg:grid-cols-[18rem_minmax(0,1fr)] ${isBlocking ? "border-bad" : ""}`}>
        <section
          className="border-b border-line p-4 lg:border-r lg:border-b-0"
          aria-label="Días del plan"
        >
          <StepTitle number={1}>Elige los días</StepTitle>
          <div className="mt-3">{calendar}</div>
        </section>

        <div className="min-w-0">
          <div className="p-4">
            <StepTitle number={2}>
              {isBlocking ? "Toca lo que se anula" : "Marca las máquinas"} {formatPeriod(days)}
            </StepTitle>
          </div>

          {!plan.available ? (
            <p className="mx-4 mb-4 rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
              Para guardar las máquinas falta aplicar en el servidor la actualización de base de datos
              «plan_de_maquinas». Planificar y anular pautas funciona igual.
            </p>
          ) : null}
          {plan.offline ? (
            <p className="mx-4 mb-4 rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
              Sin conexión no se pueden ver ni cambiar las máquinas de estos días.
            </p>
          ) : null}
          {plan.error ? (
            <p role="alert" className="mx-4 mb-4 rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
              {plan.error}
            </p>
          ) : null}

          {!isBlocking && available.length ? (
            <div className="flex flex-wrap items-center gap-1.5 px-4 pb-4" role="group" aria-label="Agregar máquina">
              <span className="mr-1 text-sm font-medium">Agregar máquina:</span>
              {available.map((machine) => (
                <button key={machine} type="button" className="chip" disabled={plan.loading} onClick={() => add([machine])}>
                  <Icon name="plus" className="size-3.5" />
                  {getMachineLabel(machine)}
                </button>
              ))}
              {available.length > 1 ? (
                <button type="button" className="btn btn-sm btn-ghost" disabled={plan.loading} onClick={() => add(available)}>
                  Todas
                </button>
              ) : null}
            </div>
          ) : null}

          {isBlocking ? (
            <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-t border-bad bg-bad-soft px-4 py-3 text-bad-ink">
              <p className="min-w-0 flex-1 basis-52 text-sm font-semibold" role="status">
                {blocking.size
                  ? `${chosenText} para anular. Toca otra vez para soltar`
                  : "Toca las casillas que no tendrán mantención"}
              </p>
              <button type="button" className="btn btn-danger" disabled={!blocking.size} onClick={onBlock}>
                {blocking.size ? `Anular ${chosenText}` : "Anular"}
              </button>
            </div>
          ) : null}

          {rows.length === 0 ? (
            <p className="border-t border-line p-8 text-center text-sm text-ink-2">
              {plan.loading ? "Cargando…" : "Todavía no hay máquinas estos días. Agrega la primera arriba."}
            </p>
          ) : (
            <div className="overflow-x-auto border-t border-line" aria-busy={plan.loading}>
              <table className="w-full border-separate border-spacing-0 text-sm">
                <thead>
                  <tr>
                    <th scope="col" className="sticky left-0 z-10 border-b border-line bg-surface px-4 py-2 text-left font-medium text-ink-2">
                      Máquina
                    </th>
                    {days.map((day) => (
                      <th
                        key={day}
                        scope="col"
                        className={`border-b border-line px-1 py-2 whitespace-nowrap ${
                          isWeekend(day)
                          ? "bg-weekend font-bold text-weekend-ink"
                          : "bg-accent-soft font-semibold text-accent-ink"
                        }`}
                      >
                        {formatDayShort(day)}
                      </th>
                    ))}
                    <th scope="col" className="border-b border-line px-3 py-2">
                      <span className="sr-only">Acciones</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((machine) => {
                    const cells = days.map((day) => getCell(day, machine));
                    const open = cells.filter((cell) => !cell.locked);
                    const allOn = open.length > 0 && open.every((cell) => cell.on);
                    // Desmarcar no toca los días con pautas: esos se cambian uno a uno.
                    const target = allOn ? open.filter((cell) => !cell.count) : open.filter((cell) => !cell.on);
                    const canRemove = !cells.some((cell) => cell.locked || cell.count);
                    return (
                      <tr key={machine}>
                        <th
                          scope="row"
                          className={`sticky left-0 z-10 border-b border-line bg-surface px-4 py-1 text-left font-semibold whitespace-nowrap ${
                            machine === lastAdded ? "text-accent-ink" : ""
                          }`}
                        >
                          {getMachineLabel(machine)}
                        </th>
                        {days.map((day, index) => {
                          const { key, count, locked, requested, on } = cells[index];
                          const name = `${getMachineLabel(machine)}, ${formatDayNumeric(day)}`;
                          const chosen = isBlocking && !locked && blocking.has(key);
                          const opens = locked || (!isBlocking && on && count > 0);
                          const state = locked
                            ? `bloqueada por no mantención. ${requested ? "Ya se pidió quitar la anulación" : unlockText}`
                            : isBlocking
                              ? `${chosen ? "elegida para anular" : "elegir para anular"}${count ? `, ${count} planificadas` : ""}`
                              : `${on ? "con mantención" : "sin marcar"}, ${count} planificadas${opens ? ". Cambiar" : ""}`;
                          const tone = requested
                            ? "flex-col border-dashed border-warn bg-warn-soft px-1 text-xs leading-tight text-warn-ink hover:border-solid"
                            : locked
                            ? "flex-col border-dashed border-bad bg-bad-soft text-xs leading-tight text-bad-ink hover:border-solid"
                            : chosen
                              ? "gap-1 border-2 border-bad bg-bad-soft text-bad-ink"
                              : isBlocking
                                ? "gap-1 border-2 border-dashed border-bad bg-surface text-ink hover:bg-bad-soft"
                                : on
                                  ? "gap-1 border-transparent bg-accent text-white hover:bg-accent-hover"
                                  : "gap-1 border-line-strong bg-surface text-ink-2 hover:bg-hover";
                          return (
                            <td key={day} className={`border-b border-line p-1 ${isWeekend(day) ? "bg-weekend" : ""}`}>
                              <button
                                type="button"
                                aria-pressed={locked ? undefined : isBlocking ? chosen : on}
                                aria-haspopup={opens ? "dialog" : undefined}
                                aria-label={`${name}: ${state}`}
                                title={
                                  locked
                                    ? `Bloqueada por no mantención. ${requested ? "Falta que responda el administrador" : unlockText}`
                                    : opens
                                      ? "Cambiar la máquina o el día"
                                      : undefined
                                }
                                disabled={isBlocking ? !canBlock : !canEdit}
                                onClick={() => {
                                  if (opens) keepRows();
                                  if (locked) onUnlock({ day, machine });
                                  else if (isBlocking) onBlockingChange(toggleAll(blocking, [key]));
                                  else if (opens) onChange({ day, machine });
                                  else markCells([key], !on);
                                }}
                                className={`flex h-11 w-full min-w-15 cursor-pointer items-center justify-center rounded-md border text-sm font-semibold tabular-nums disabled:cursor-not-allowed ${tone}`}
                              >
                                {requested ? (
                                  <Icon name="clock" className="size-3.5" />
                                ) : locked || chosen ? (
                                  <Icon name="lock" className="size-3.5" />
                                ) : on ? (
                                  <Icon name="check" />
                                ) : null}
                                {requested ? "Solicitada" : locked ? "Anulada" : count || ""}
                              </button>
                            </td>
                          );
                        })}
                        <td className="border-b border-line px-3 py-1 whitespace-nowrap">
                          {isBlocking ? (
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost text-bad-ink"
                              disabled={!open.length}
                              aria-label={`Elegir todos los días de ${getMachineLabel(machine)}`}
                              onClick={() => onBlockingChange(toggleAll(blocking, open.map((cell) => cell.key)))}
                            >
                              Todos los días
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                disabled={!canEdit || !target.length}
                                title={allOn && !target.length ? "Todos los días tienen pautas: cámbialos uno a uno" : undefined}
                                onClick={() => markCells(target.map((cell) => cell.key), !allOn)}
                              >
                                {allOn ? "Desmarcar" : "Todos los días"}
                              </button>
                              {canRemove ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost btn-icon"
                                  aria-label={`Quitar ${getMachineLabel(machine)} de la tabla`}
                                  title="Quitar de la tabla"
                                  disabled={plan.loading}
                                  onClick={() => remove(machine)}
                                >
                                  <Icon name="close" />
                                </button>
                              ) : null}
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {isBlocking && rows.length > 1 ? (
                  <tfoot>
                    <tr>
                      <th scope="row" className="sticky left-0 z-10 bg-surface px-4 py-1 text-left font-normal text-ink-2">
                        Todas
                      </th>
                      {days.map((day) => {
                        const open = rows.map((machine) => getCell(day, machine)).filter((cell) => !cell.locked);
                        return (
                          <td key={day} className={`p-1 ${isWeekend(day) ? "bg-weekend" : ""}`}>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost w-full px-1 text-bad-ink"
                              disabled={!open.length}
                              aria-label={`Elegir todas las máquinas el ${formatDayNumeric(day)}`}
                              onClick={() => onBlockingChange(toggleAll(blocking, open.map((cell) => cell.key)))}
                            >
                              Todo el día
                            </button>
                          </td>
                        );
                      })}
                      <td />
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
          )}

          {rows.length ? (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-3 text-xs text-ink-2">
              <span className="flex items-center gap-1.5">
                <span aria-hidden="true" className="size-3 rounded-sm bg-accent" /> Con mantención. El número son sus
                pautas: toca para cambiar la máquina o el día
              </span>
              <span className="flex items-center gap-1.5 text-bad-ink">
                <Icon name="lock" className="size-3.5" /> Bloqueada: toca para {isAdmin ? "quitar" : "pedir que se quite"} la
                anulación
              </span>
              {hasRequests ? (
                <span className="flex items-center gap-1.5 text-warn-ink">
                  <Icon name="clock" className="size-3.5" /> Solicitada: falta que responda el administrador
                </span>
              ) : null}
              {hasWeekend ? (
                <span className="flex items-center gap-1.5 text-weekend-ink">
                  <span aria-hidden="true" className="size-3 rounded-sm border border-weekend-ink bg-weekend" /> Sábado y
                  domingo: horario especial
                </span>
              ) : null}
              <span role="status" className="ml-auto font-medium">
                {plan.loading ? "Cargando…" : (STATUS_TEXT[status] ?? "")}
              </span>
            </div>
          ) : null}
          {error ? (
            <div role="alert" className="mx-4 mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
              <p className="min-w-0">{error}</p>
              {hasUnsaved ? (
                <div className="flex gap-2">
                  <button type="button" className="btn btn-sm" onClick={discard}>
                    Descartar
                  </button>
                  <button type="button" className="btn btn-sm" onClick={save}>
                    Reintentar
                  </button>
                </div>
              ) : (
                <button type="button" className="btn btn-sm" onClick={discard}>
                  Cerrar
                </button>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
