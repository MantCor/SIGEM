/**
 * Pautas de un día: las que faltan por asignar (`mode` "free") o las que ya
 * tienen a alguien ("taken"). El supervisor elige quién las hace; cualquier otro
 * cambio se lo pide al administrador.
 */
import { useState, useRef } from "react";
import { formatDayNumeric } from "@/shared/dateRange";
import { Empty } from "@/shared/Empty";
import { canSeeMachine } from "@/core/people";
import { getMachineLabel } from "@/core/machines";
import { getOrderRequest, planOrders, withdrawOrderRequest } from "@/modules/planificacion";
import { getMachineKey, getStatus, sumHours } from "@/modules/ordenes";
import { useOrderSelection } from "./useOrderSelection";
import { getMaintainerCode, getOrderHours, maintainerLabel } from "../assignableOrders";
import OrderFilters from "./OrderFilters";
import { SelectionButtons, Pager } from "./pieces";
import OrderCard from "./OrderCard";
import ChangeRequestDialog from "./ChangeRequestDialog";

const countText = (count) => `${count} ${count === 1 ? "pauta" : "pautas"}`;

function RequestNote({ order, user, onWithdraw, busy }) {
  const request = getOrderRequest(order);
  const saved = order.info?.solicitud;
  if (!request) {
    return saved?.estado === "rechazada" ? (
      <p className="rounded-lg bg-bad-soft px-3 py-2 text-bad-ink">
        {saved.respondida_por || "El administrador"} rechazó {saved.tipo === "mover" ? "cambiarla de día" : "anularla"}
        {saved.respuesta ? `: ${saved.respuesta}` : "."}
      </p>
    ) : null;
  }
  const mine = Number(request.por_code) === Number(user?.code);
  const what = request.tipo === "mover" ? `moverla al ${formatDayNumeric(request.fecha)}` : "anularla";
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warn-soft px-3 py-2 text-warn-ink">
      <p className="min-w-0 flex-1 basis-48 break-words">
        {mine ? "Pediste" : `${request.por_name || "Alguien"} pidió`} {what}: {request.detalle}. Falta que el
        administrador responda.
      </p>
      {mine ? (
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onWithdraw(order, request)}>
          Retirar
        </button>
      ) : null}
    </div>
  );
}

export default function DayPautas({ mode, day, orders, people, person, onPersonChange, checkDay, emptyText, user, onDone }) {
  const free = mode === "free";
  const list = useOrderSelection(orders);
  const { selected } = list;
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [extra, setExtra] = useState(false);
  const running = useRef(false); // Dos pulsaciones seguidas guardan una sola vez
  const [error, setError] = useState("");

  const chosen = orders.filter((order) => selected.includes(Number(order.code)));
  const target = people.find((item) => String(item.code) === person) ?? null;
  const moving = target ? chosen.filter((order) => free || getMaintainerCode(order) !== target.code) : [];
  const foreign = target
    ? [...new Set(moving.map(getMachineKey))].filter((machine) => !canSeeMachine(target.maintainer, machine))
    : [];
  const problem = chosen.some((order) => getStatus(order) === 4)
    ? "Hay pautas vencidas: pide cambiarlas de día."
    : target && !moving.length
      ? `Ya las tiene ${target.name}.`
      : foreign.length
        ? `${target.name} no trabaja en ${foreign.map(getMachineLabel).join(", ")}.`
        : "";

  const run = async (action) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err?.message || "No se pudo guardar.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const assign = () =>
    run(async () => {
      if (free) await checkDay(moving);
      const { successful, failed } = await planOrders(
        moving.map((order) => order.code),
        { maintainer: target.maintainer, by: user, ...(free ? { date: day, onlyFree: true, extra } : {}) },
      );
      if (successful.length) {
        onDone(`${countText(successful.length)} para ${target.name}, el ${formatDayNumeric(day)}.`, successful);
      }
      list.select(failed.map(({ code }) => Number(code)));
      if (failed.length) {
        // Quizás otra persona las cambió: se vuelven a leer.
        window.dispatchEvent(new Event("orders:changed"));
        throw new Error(`${countText(failed.length)} sin asignar: ${failed[0].error.message}`);
      }
    });
  const withdraw = (order, request) =>
    run(async () => {
      onDone("Solicitud retirada.", [await withdrawOrderRequest(order.code, request.at)]);
    });

  const problemNotice = error ? (
    <p role="alert" className="rounded-lg bg-bad-soft p-3 text-sm text-bad-ink">
      {error}
    </p>
  ) : null;
  if (!orders.length) {
    return (
      <div className="space-y-3">
        {problemNotice}
        <Empty title={emptyText} />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <OrderFilters
        values={list.filters}
        options={list.options}
        onChange={list.change}
        active={list.active}
        onReset={list.reset}
      />
      {!list.filtered.length ? (
        <Empty title="Ninguna pauta coincide">
          <button type="button" className="btn mt-2" onClick={list.reset}>
            Quitar filtros
          </button>
        </Empty>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-semibold">
                {countText(list.filtered.length)} {free ? "por asignar" : list.filtered.length === 1 ? "asignada" : "asignadas"}
              </h2>
              <p className="muted">
                {free
                  ? "Marca las pautas y elige a quién de tu equipo se las asignas."
                  : "Marca las que quieras pasar a otra persona de tu equipo."}
              </p>
            </div>
            {list.allCodes.length ? <SelectionButtons list={list} /> : null}
          </div>
          <ul className="space-y-2">
            {list.visibleOrders.map((order) => {
              const code = Number(order.code);
              return (
                <OrderCard
                  key={code}
                  order={order}
                  hours={getOrderHours(order)}
                  person={free ? "" : order.info.asignado_a_name || "sin nombre"}
                  locked={!list.canSelect(order)}
                  selected={selected.includes(code)}
                  onToggle={() => list.toggle(code)}
                  note={<RequestNote order={order} user={user} onWithdraw={withdraw} busy={busy} />}
                />
              );
            })}
          </ul>
          <Pager page={list.page} pages={list.pages} onChange={list.setPage} />
        </>
      )}

      {problemNotice}
      {chosen.length ? (
        <div className="sticky bottom-0 z-20 space-y-2 rounded-t-xl border border-line-strong bg-surface p-3 shadow-lg">
          <p className="text-sm font-semibold" role="status">
            {countText(chosen.length)} · {sumHours(chosen).toLocaleString("es-CL")} h estimadas
          </p>
          <div className="grid grid-cols-2 items-end gap-2 sm:flex">
            <label className="col-span-2 block min-w-0 flex-1 text-sm">
              <span className="mb-1 block font-medium">{free ? "Asignar a" : "Pasar a"}</span>
              <select
                className="input min-h-10 w-full"
                value={target ? person : ""}
                disabled={busy}
                onChange={(event) => onPersonChange(event.target.value)}
              >
                <option value="">Elegir…</option>
                {people.map((item) => (
                  <option key={item.code} value={item.code}>
                    {maintainerLabel(item)}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="btn" disabled={busy} onClick={() => setAsking(chosen)}>
              Pedir cambio
            </button>
            <button type="button" className="btn btn-primary" disabled={busy || !target || Boolean(problem)} onClick={assign}>
              {busy ? "Guardando…" : free ? "Asignar" : "Pasar"}
            </button>
          </div>
          {free ? (
            <label className="inline-flex min-h-8 cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-5"
                checked={extra}
                disabled={busy}
                onChange={(event) => setExtra(event.target.checked)}
              />
              Es trabajo extra
            </label>
          ) : null}
          {problem ? <p className="text-sm text-warn-ink">{problem}</p> : null}
        </div>
      ) : null}

      {asking ? (
        <ChangeRequestDialog
          orders={asking}
          user={user}
          onClose={() => setAsking(null)}
          onDone={(message, changed) => {
            setAsking(null);
            list.select([]);
            onDone(message, changed);
          }}
        />
      ) : null}
    </div>
  );
}
