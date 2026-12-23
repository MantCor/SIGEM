/** Supervisor: pasa órdenes de un mantenedor a otro, o las deja sin asignar. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/Context/AuthContext";
import { fetchOrdersBySpecialityReAssign, planOrders, releaseOrders } from "@/utils/APIdb";
import {
  addExpiration,
  getMaintainerCode,
  getOrderHours,
  getWorkloads,
  maintainerLabel,
  onlyOpen,
  ordersText,
} from "@/utils/assignableOrders";
import { MACHINES, getOrderAssignmentInfo } from "@/utils/orderFilters";
import { formatChileDate, formatChileISODate, parseChileDateString } from "@/utils/timezone";
import CancelOrdersModal from "./asignacion/CancelOrdersModal";
import OrderCard from "./asignacion/OrderCard";
import OrderFilters from "./asignacion/OrderFilters";
import {
  Empty,
  LoadError,
  MaintainerList,
  Notice,
  Pager,
  SelectionBar,
  SelectionButtons,
  SpecialityPicker,
} from "./asignacion/pieces";
import { useMaintainers } from "./asignacion/useMaintainers";
import { useOrderSelection } from "./asignacion/useOrderSelection";

const SORTS = [
  { value: "desc", label: "Mayor carga" },
  { value: "asc", label: "Menor carga" },
  { value: "alpha", label: "Nombre" },
];

const byName = (a, b) => (a.name || "").localeCompare(b.name || "", "es", { sensitivity: "base" });
const sortPeople = (people, sort) =>
  [...people].sort((a, b) => {
    if (sort === "alpha") return byName(a, b);
    const factor = sort === "asc" ? -1 : 1;
    return (b.hours - a.hours || b.count - a.count) * factor || byName(a, b);
  });

const getPlannedDate = (order) => {
  const raw = order.info?.Fecha_Asignada || order.info?.fecha_asignacion || getOrderAssignmentInfo(order).date;
  const date = raw instanceof Date ? raw : parseChileDateString(raw);
  return date ? formatChileDate(date) : "";
};

export default function ReassignOrder() {
  const { user } = useAuth();
  const ownSpeciality = parseInt(user?.speciality, 10) || null;
  const [chosenSpeciality, setChosenSpeciality] = useState(1);
  const speciality = ownSpeciality ?? chosenSpeciality;
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const { maintainers, error: peopleError, reload: reloadPeople } = useMaintainers(speciality);
  const [fromCode, setFromCode] = useState("");
  const [toCode, setToCode] = useState("");
  const [release, setRelease] = useState(false);
  const [date, setDate] = useState(""); // Vacía: cada orden conserva la suya
  const [sort, setSort] = useState("desc");
  const [busy, setBusy] = useState(false);
  const running = useRef(false); // Dos pulsaciones seguidas guardan una sola vez
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [cancelCodes, setCancelCodes] = useState(null);

  const from = maintainers.find((item) => String(item.code) === fromCode) ?? null;
  const to = maintainers.find((item) => String(item.code) === toCode && item !== from) ?? null;

  const own = useMemo(
    () => (from ? orders.filter((order) => getMaintainerCode(order) === Number(from.code)) : []),
    [orders, from],
  );
  const list = useOrderSelection(own);
  const { selected } = list;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setOrders(addExpiration(onlyOpen(await fetchOrdersBySpecialityReAssign(speciality))));
      setLoadError("");
    } catch (err) {
      setLoadError(err?.message || "No se pudieron cargar las órdenes.");
    } finally {
      setLoading(false);
    }
  }, [speciality]);

  useEffect(() => {
    load();
  }, [load]);

  const machine = list.filters.machine;
  const people = useMemo(
    () => sortPeople(getWorkloads(maintainers, orders, machine), sort),
    [maintainers, orders, machine, sort],
  );
  const totals = useMemo(() => getWorkloads(maintainers, orders, ""), [maintainers, orders]);

  const pickFrom = (code) => {
    setFromCode(String(code));
    if (String(code) === toCode) setToCode("");
    list.select([]);
    list.setPage(0);
    setError("");
    setSuccess("");
  };

  // Con órdenes marcadas, pulsar a otra persona la elige como destino.
  const pickPerson = ({ code }) => {
    const value = String(code);
    if (value === fromCode) pickFrom("");
    else if (selected.length) {
      setRelease(false);
      setToCode(value === toCode ? "" : value);
      setError("");
    } else pickFrom(value);
  };

  const today = formatChileISODate();
  const problem = !selected.length
    ? "Marca las órdenes que quieres mover."
    : release
      ? ""
      : !to
        ? "Elige a quién se las pasas."
        : date && date < today
          ? "La fecha ya pasó. Elige hoy o un día posterior."
          : "";

  const move = async () => {
    if (running.current || problem) return;
    running.current = true;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const { successful, failed } = release
        ? await releaseOrders(selected, { by: user })
        : await planOrders(selected, { maintainer: to, date: date || undefined, by: user });
      if (successful.length) {
        const count = ordersText(successful.length);
        setSuccess(
          release
            ? `${count} sin mantenedor. Están en Asignar.`
            : `${count} para ${to.name}, ${date ? `el ${formatChileDate(date)}` : "con la fecha que tenían"}.`,
        );
        setDate("");
      }
      if (failed.length) {
        setError(`No se cambiaron ${ordersText(failed.length)}: ${failed[0].error.message}`);
      }
      list.select(selected.filter((code) => failed.some((item) => Number(item.code) === code)));
      await load();
    } catch (err) {
      setError(err?.message || "No se pudieron cambiar las órdenes.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const actionLabel = busy
    ? "Guardando…"
    : release
      ? "Dejar sin mantenedor"
      : to
        ? `Pasar a ${to.name}`
        : "Reasignar";

  const loads = (
    <MaintainerList
      people={people}
      scope={MACHINES[machine]}
      getMark={(code) =>
        String(code) === fromCode ? "Origen" : !release && String(code) === toCode ? "Destino" : ""
      }
      onPick={pickPerson}
      empty="No hay mantenedores activos en tu especialidad."
    >
      <label className="text-sm">
        <span className="sr-only">Ordenar mantenedores</span>
        <select className="input min-h-10 text-sm" value={sort} onChange={(event) => setSort(event.target.value)}>
          {SORTS.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
    </MaintainerList>
  );

  return (
    <div className="space-y-3">
      <div className="grid items-start gap-3 lg:grid-cols-12">
        <aside className="card space-y-4 lg:sticky lg:top-1 lg:order-last lg:col-span-4 lg:max-h-[calc(100dvh-9rem)] lg:overflow-y-auto">
          <div className="space-y-3">
            <h1 className="text-lg font-semibold">Reasignar órdenes</h1>
            {ownSpeciality ? null : (
              <SpecialityPicker value={speciality} onChange={setChosenSpeciality} disabled={busy} />
            )}
            {peopleError ? <LoadError message={peopleError} onRetry={reloadPeople} /> : null}
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Órdenes de</span>
              <select
                className="input min-h-10 w-full"
                value={from ? fromCode : ""}
                disabled={busy}
                onChange={(event) => pickFrom(event.target.value)}
              >
                <option value="">Elegir mantenedor…</option>
                {totals.map((person) => (
                  <option key={person.code} value={person.code}>
                    {maintainerLabel(person)}
                  </option>
                ))}
              </select>
            </label>
            {from ? (
              <>
                <div className="segmented w-full" role="group" aria-label="Qué hacer con las órdenes marcadas">
                  <button type="button" className="flex-1" aria-pressed={!release} disabled={busy} onClick={() => setRelease(false)}>
                    Pasar a otro
                  </button>
                  <button type="button" className="flex-1" aria-pressed={release} disabled={busy} onClick={() => setRelease(true)}>
                    Dejar sin asignar
                  </button>
                </div>
                {release ? (
                  <p className="muted">Vuelven a la lista de Asignar.</p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                    <label className="block min-w-0 text-sm">
                      <span className="mb-1 block font-medium">Pasar a</span>
                      <select
                        className="input min-h-10 w-full"
                        value={to ? toCode : ""}
                        disabled={busy}
                        onChange={(event) => {
                          setToCode(event.target.value);
                          setError("");
                        }}
                      >
                        <option value="">Elegir…</option>
                        {totals
                          .filter((person) => String(person.code) !== fromCode)
                          .map((person) => (
                            <option key={person.code} value={person.code}>
                              {maintainerLabel(person)}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label className="block min-w-0 text-sm">
                      <span className="mb-1 block font-medium">Nueva fecha (opcional)</span>
                      <input
                        type="date"
                        className="input min-h-10 w-full"
                        value={date}
                        min={today}
                        disabled={busy}
                        onChange={(event) => setDate(event.target.value)}
                      />
                    </label>
                  </div>
                )}
              </>
            ) : null}
            <Notice error={error} success={success} onClose={() => setSuccess("")} />
            {from ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-primary min-w-40 flex-1"
                    disabled={busy || Boolean(problem)}
                    onClick={move}
                  >
                    {actionLabel}
                    {!busy && selected.length ? ` (${selected.length})` : ""}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || !selected.length}
                    onClick={() => setCancelCodes(selected)}
                  >
                    Anular
                  </button>
                </div>
                <p className="muted">
                  {problem ||
                    (release || date ? "" : "Sin una fecha nueva, cada orden conserva la que tenía.")}
                </p>
              </>
            ) : null}
          </div>
          <div className="hidden lg:block">{loads}</div>
        </aside>

        <div className="min-w-0 space-y-3 lg:col-span-8">
          {loadError ? <LoadError message={loadError} onRetry={load} /> : null}
          {loading && !orders.length ? (
            <p role="status" className="card py-10 text-center text-sm text-ink-2">
              Cargando órdenes…
            </p>
          ) : !from ? (
            loadError ? null : (
              <Empty title="Elige de quién son las órdenes">
                Aquí aparecerán las que tiene por hacer, para pasarlas a otra persona, cambiarles la fecha o dejarlas sin
                asignar.
              </Empty>
            )
          ) : (
            <>
              <OrderFilters
                values={list.filters}
                options={list.options}
                onChange={list.change}
                active={list.active}
                onReset={list.reset}
                loading={loading}
                onRefresh={load}
              />
              {!list.filtered.length ? (
                <Empty title={list.active ? "Ninguna orden coincide" : `${from.name} no tiene órdenes por hacer`}>
                  {list.active ? (
                    <button type="button" className="btn mt-2" onClick={list.reset}>
                      Quitar filtros
                    </button>
                  ) : null}
                </Empty>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold">
                      {ordersText(list.filtered.length)} de {from.name}
                    </h2>
                    <SelectionButtons list={list} />
                  </div>
                  <ul className="space-y-2">
                    {list.visibleOrders.map((order) => {
                      const code = Number(order.code);
                      return (
                        <OrderCard
                          key={code}
                          order={order}
                          hours={getOrderHours(order)}
                          assignedFor={getPlannedDate(order)}
                          selected={selected.includes(code)}
                          onToggle={() => list.toggle(code)}
                        >
                          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setCancelCodes([code])}>
                            Anular
                          </button>
                        </OrderCard>
                      );
                    })}
                  </ul>
                  <Pager page={list.page} pages={list.pages} onChange={list.setPage} />
                </>
              )}
            </>
          )}
        </div>
      </div>

      <section className="card lg:hidden">{loads}</section>

      <SelectionBar count={selected.length}>
        <button
          type="button"
          className="btn btn-primary min-w-0"
          disabled={busy}
          onClick={() => {
            if (problem) setError(problem);
            else move();
            if (problem) document.getElementById("main-content")?.scrollTo({ top: 0 });
          }}
        >
          <span className="truncate">{problem && !busy ? "Elegir destino" : actionLabel}</span>
        </button>
      </SelectionBar>

      {cancelCodes ? (
        <CancelOrdersModal
          codes={cancelCodes}
          user={user}
          onClose={() => setCancelCodes(null)}
          onDone={(count, finished) => {
            if (finished) setCancelCodes(null);
            setError("");
            setSuccess(count === 1 ? "Se anuló 1 orden." : `Se anularon ${count} órdenes.`);
            load();
          }}
        />
      ) : null}
    </div>
  );
}
