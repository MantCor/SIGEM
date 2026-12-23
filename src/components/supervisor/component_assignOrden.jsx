/** Supervisor: reparte entre los mantenedores las órdenes que nadie tiene. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/Context/AuthContext";
import {
  fetchMantOrdersBySpecialityAssign,
  fetchOrdersBySpecialityAssign,
  planOrders,
} from "@/utils/APIdb";
import {
  addExpiration,
  getOrderHours,
  getWorkloads,
  maintainerLabel,
  onlyOpen,
  ordersText,
} from "@/utils/assignableOrders";
import { MACHINES } from "@/utils/orderFilters";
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

export default function AssignOrden() {
  const { user } = useAuth();
  const ownSpeciality = parseInt(user?.speciality, 10) || null;
  const [chosenSpeciality, setChosenSpeciality] = useState(1);
  const speciality = ownSpeciality ?? chosenSpeciality;
  const [orders, setOrders] = useState([]);
  const [assigned, setAssigned] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const { maintainers, error: peopleError, reload: reloadPeople } = useMaintainers(speciality);
  const [chosenCode, setChosenCode] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false); // Dos pulsaciones seguidas guardan una sola vez
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [cancelCodes, setCancelCodes] = useState(null);
  const picker = useRef(null);

  const list = useOrderSelection(orders);
  const { selected } = list;
  // Si la persona se desactivó mientras tanto, deja de estar elegida.
  const maintainer = maintainers.find((item) => String(item.code) === chosenCode) ?? null;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [free, taken] = await Promise.all([
        fetchOrdersBySpecialityAssign(speciality),
        fetchMantOrdersBySpecialityAssign(speciality),
      ]);
      setOrders(addExpiration(Array.isArray(free) ? free : []));
      setAssigned(addExpiration(onlyOpen(taken)));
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
    () => getWorkloads(maintainers, assigned, machine).sort((a, b) => b.hours - a.hours),
    [maintainers, assigned, machine],
  );
  const totals = useMemo(() => getWorkloads(maintainers, assigned, ""), [maintainers, assigned]);

  const pick = (code) => {
    setChosenCode(String(code));
    setError("");
  };

  const assign = async (codes) => {
    if (running.current || !codes.length) return;
    setSuccess("");
    if (!maintainer) {
      setError("Elige primero a quién se las asignas.");
      picker.current?.scrollIntoView({ block: "center" });
      picker.current?.focus({ preventScroll: true });
      return;
    }
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const { successful, failed } = await planOrders(codes, {
        maintainer,
        date: new Date(),
        by: user,
      });
      if (successful.length) {
        setSuccess(
          `${ordersText(successful.length)} para ${maintainer.name}, con fecha de hoy.`,
        );
      }
      if (failed.length) {
        setError(`No se asignaron ${ordersText(failed.length)}: ${failed[0].error.message}`);
      }
      list.select(selected.filter((code) => failed.some((item) => Number(item.code) === code)));
      await load();
    } catch (err) {
      setError(err?.message || "No se pudieron asignar las órdenes.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const loads = (
    <MaintainerList
      people={people}
      scope={MACHINES[machine]}
      getMark={(code) => (String(code) === chosenCode ? "Elegido" : "")}
      onPick={(person) => pick(String(person.code) === chosenCode ? "" : person.code)}
      empty="No hay mantenedores activos en tu especialidad."
    />
  );

  return (
    <div className="space-y-3">
      <div className="grid items-start gap-3 lg:grid-cols-12">
        <aside className="card space-y-4 lg:sticky lg:top-1 lg:order-last lg:col-span-4 lg:max-h-[calc(100dvh-9rem)] lg:overflow-y-auto">
          <div className="space-y-3">
            <h1 className="text-lg font-semibold">Asignar órdenes</h1>
            {ownSpeciality ? null : (
              <SpecialityPicker value={speciality} onChange={setChosenSpeciality} disabled={busy} />
            )}
            {peopleError ? <LoadError message={peopleError} onRetry={reloadPeople} /> : null}
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Mantenedor</span>
              <select
                ref={picker}
                className="input min-h-10 w-full"
                value={maintainer ? chosenCode : ""}
                disabled={busy}
                onChange={(event) => pick(event.target.value)}
              >
                <option value="">Elegir…</option>
                {totals.map((person) => (
                  <option key={person.code} value={person.code}>
                    {maintainerLabel(person)}
                  </option>
                ))}
              </select>
            </label>
            <Notice error={error} success={success} onClose={() => setSuccess("")} />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-primary min-w-40 flex-1"
                disabled={busy || !selected.length}
                onClick={() => assign(selected)}
              >
                {busy ? "Asignando…" : selected.length ? `Asignar ${ordersText(selected.length)}` : "Asignar"}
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
              {selected.length
                ? "Quedan planificadas para hoy."
                : "Marca en la lista las órdenes que quieres asignar."}
            </p>
          </div>
          <div className="hidden lg:block">{loads}</div>
        </aside>

        <div className="min-w-0 space-y-3 lg:col-span-8">
          <OrderFilters
            values={list.filters}
            options={list.options}
            onChange={list.change}
            active={list.active}
            onReset={list.reset}
            loading={loading}
            onRefresh={load}
          />
          {loadError ? <LoadError message={loadError} onRetry={load} /> : null}
          {loading && !orders.length ? (
            <p role="status" className="card py-10 text-center text-sm text-ink-2">
              Cargando órdenes…
            </p>
          ) : !list.filtered.length ? (
            loadError ? null : (
              <Empty title={list.active ? "Ninguna orden coincide" : "No hay órdenes por asignar"}>
                {list.active ? (
                  <button type="button" className="btn mt-2" onClick={list.reset}>
                    Quitar filtros
                  </button>
                ) : (
                  "Todas las órdenes de tu especialidad ya tienen mantenedor."
                )}
              </Empty>
            )
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">{ordersText(list.filtered.length)} sin asignar</h2>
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
                      selected={selected.includes(code)}
                      onToggle={() => list.toggle(code)}
                    >
                      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setCancelCodes([code])}>
                        Anular
                      </button>
                      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => assign([code])}>
                        Asignar
                      </button>
                    </OrderCard>
                  );
                })}
              </ul>
              <Pager page={list.page} pages={list.pages} onChange={list.setPage} />
            </>
          )}
        </div>
      </div>

      <section className="card lg:hidden">{loads}</section>

      <SelectionBar count={selected.length}>
        <button type="button" className="btn btn-primary min-w-0" disabled={busy} onClick={() => assign(selected)}>
          <span className="truncate">
            {busy ? "Asignando…" : maintainer ? `Asignar a ${maintainer.name}` : "Elegir mantenedor"}
          </span>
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
