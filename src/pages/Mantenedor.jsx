import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import ListOrder from "@/components/mantenedor/component_listOrder";
import { useAuth } from "@/Context/AuthContext";
import { useChecklistWork } from "@/Context/ChecklistContext";
import {
  fetchOrdersByAssignedUser,
  markOrdersExpired,
  getOrderExpirationDetails,
  saveChecklistForOrders,
} from "@/utils/APIdb";
import OrderCompletionChecklist, { PautaList } from "@/components/OrderCompletionChecklist";
import Modal, { ModalFooter } from "@/components/Modal";
import NoMachine from "@/components/NoMachine";
import { getUserMachine } from "@/utils/maintenancePlan";
import { startOfChileDay } from "@/utils/timezone";
import { unstable_Activity, Activity as ActivityStable } from "react";

let Activity = ActivityStable ?? unstable_Activity;

import {
  MACHINES,
  SERVICES,
  matchesMachine,
  matchesService,
  matchesUnit,
  getAvailableUnits,
} from "@/utils/orderFilters";

const SESSION_STORAGE_KEY = "sigem_mantenedor_filters";

const getSavedFilters = () => {
  if (typeof window === "undefined" || !window.sessionStorage) {
    return { userCode: null, machine: "", service: "", unit: "" };
  }
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        userCode: parsed?.userCode ?? null,
        machine: typeof parsed?.machine === "string" ? parsed.machine : "",
        service: typeof parsed?.service === "string" ? parsed.service : "",
        unit: typeof parsed?.unit === "string" ? parsed.unit : "",
      };
    }
  } catch (e) {
    console.error("Error al leer filtros de sessionStorage:", e);
  }
  return { userCode: null, machine: "", service: "", unit: "" };
};

const filterClass = (value) =>
  `input min-h-12 w-full text-base sm:min-h-10 sm:text-sm ${value ? "border-accent-ink bg-accent-soft font-semibold" : ""}`;

// Sin crypto.randomUUID: no existe cuando la página se abre por http en la red local.
const newChecklistId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export default function Mantenedor() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selectMachine, setSelectMachine] = useState(() => getSavedFilters().machine);
  const [selectService, setSelectService] = useState(() => getSavedFilters().service);
  const [selectUnit, setSelectUnit] = useState(() => getSavedFilters().unit);
  const [showFilters, setShowFilters] = useState(false);
  const checklist = useChecklistWork();
  const showChecklistModal = tabParam === "checklist" && checklist.isVisible;
  // Identifica la checklist que se está respondiendo. Si alguna pauta no se
  // pudo guardar, el reintento sigue siendo la misma checklist.
  const [checklistId, setChecklistId] = useState(newChecklistId);
  const checklistOrders = useRef(null);
  const [isSavingChecklist, setIsSavingChecklist] = useState(false);
  const [checklistError, setChecklistError] = useState(null);
  const [checklistSuccessMsg, setChecklistSuccessMsg] = useState(null);

  const onloadOrders = (listOrders) => {
    if (!Array.isArray(listOrders) || listOrders.length === 0) {
      setOrders([]);
      return [];
    }
    const toNumberOrMax = (value) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
    };

    const now = new Date();
    const nowMs = now.getTime();
    const todayStart = startOfChileDay(now);
    const todayStartMs = todayStart ? todayStart.getTime() : nowMs;
    const millisecondsPerDay = 1000 * 60 * 60 * 24;
    const expiredOrderCodes = [];

    const ordersData = listOrders
      .filter((order) => {
        if (!order?.code && order?.code !== 0) return false;
        const status = Number(order?.info?.status);
        return status !== 2 && status !== 3;
      })
      .map((order) => {
        const tasks = order?.tasks ?? {};
        const taskData = Array.isArray(tasks?.data) ? tasks.data : [];
        const tasksTotal = Number.isFinite(tasks?.Tasks_N)
          ? tasks.Tasks_N
          : taskData.length;
        const protocolos = Array.isArray(order?.protocolos)
          ? order.protocolos
          : [];
        const priorityValue = toNumberOrMax(
          order?.info?.prioridad ?? order?.info?.Prioridad,
        );

        const frequencyValue = toNumberOrMax(
          order?.info?.["Frec. Dias"] ?? order?.info?.FrecDias,
        );

        const expirationDetails = getOrderExpirationDetails(order);
        const isExpired = expirationDetails
          ? todayStartMs > expirationDetails.expirationDate.getTime()
          : false;

        if (isExpired) {
          expiredOrderCodes.push(order.code);
          return null;
        }

        const frequencyValueRaw = expirationDetails?.frequencyDays ?? null;

        const dueDiffDays = expirationDetails
          ? (expirationDetails.dueDate.getTime() - todayStartMs) /
          millisecondsPerDay
          : Number.POSITIVE_INFINITY;

        const nearDueThreshold =
          frequencyValueRaw !== null ? frequencyValueRaw * 0.3 : null;

        const isNearDue = Boolean(
          nearDueThreshold !== null &&
          Number.isFinite(dueDiffDays) &&
          dueDiffDays >= 0 &&
          dueDiffDays <= nearDueThreshold,
        );

        return {
          code: order.code,
          tasks: { data: taskData, Tasks_N: tasksTotal },
          protocolos,
          description: order?.info?.Descripcion || "",
          unidad: order?.info?.["N Unidad"] || "",
          info: order?.info || {},
          fullOrder: order,
          priorityValue,
          frequencyValue,
          isNearDue,
        };
      })
      .filter(Boolean)
      .sort((orderA, orderB) => {
        if (orderA.isNearDue !== orderB.isNearDue) {
          return orderA.isNearDue ? -1 : 1;
        }

        if (orderA.priorityValue !== orderB.priorityValue) {
          return orderA.priorityValue - orderB.priorityValue;
        }

        if (orderA.frequencyValue !== orderB.frequencyValue) {
          return orderA.frequencyValue - orderB.frequencyValue;
        }

        return String(orderA.code).localeCompare(String(orderB.code));
      });
    setOrders(ordersData);
    return expiredOrderCodes;
  };

  const loadAssignedOrders = useCallback(async () => {
    const mantenedorCode = user?.code ? parseInt(user.code, 10) : null;
    if (!mantenedorCode || isNaN(mantenedorCode)) return;

    setLoading(true);

    try {
      const processLoad = async (shouldMarkExpired) => {
        const assignedOrders = await fetchOrdersByAssignedUser(mantenedorCode);
        const expiredCodes = onloadOrders(assignedOrders);
        if (
          !shouldMarkExpired ||
          !Array.isArray(expiredCodes) ||
          expiredCodes.length === 0
        ) {
          return;
        }

        try {
          const result = await markOrdersExpired(expiredCodes);
          if (result?.expiredMarked > 0 || result?.restored > 0) {
            await processLoad(false);
          }
        } catch (error) {
          console.error("No se pudieron marcar órdenes vencidas", error);
        }
      };

      await processLoad(true);
    } finally {
      setLoading(false);
    }
  }, [user?.code]);

  useEffect(() => {
    loadAssignedOrders();
  }, [loadAssignedOrders]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleOrdersChanged = () => {
      loadAssignedOrders();
    };
    window.addEventListener("orders:changed", handleOrdersChanged);
    return () => {
      window.removeEventListener("orders:changed", handleOrdersChanged);
    };
  }, [loadAssignedOrders]);

  const closeChecklist = useCallback(() => {
    setChecklistError(null);
    setSearchParams({}, { replace: true });
  }, [setSearchParams]);

  // Sin pautas no hay checklist: un enlace antiguo no la abre.
  useEffect(() => {
    if (tabParam === "checklist" && checklist.ready && !checklist.isVisible) closeChecklist();
  }, [tabParam, checklist.ready, checklist.isVisible, closeChecklist]);

  const handleSaveChecklist = async (payload) => {
    const group = checklist.completed;
    if (!group.length) return;
    const before = checklistOrders.current ?? [];
    checklistOrders.current = [
      ...before,
      ...group
        .filter((order) => !before.some(({ code }) => code === order.code))
        .map((order) => ({
          code: order.code,
          descripcion: order.info?.Descripcion || "",
          unidad: order.info?.["N Unidad"] || "",
          fecha_fin: order.info?.fecha_fin || null,
        })),
    ];
    setIsSavingChecklist(true);
    setChecklistError(null);
    try {
      const { failed } = await saveChecklistForOrders(
        group.map((order) => order.code),
        {
          ...payload,
          meta: { ...payload.meta, checklist_id: checklistId, pautas: checklistOrders.current },
        },
      );
      if (failed.length) {
        throw new Error(
          `${failed.length === 1 ? "Falta 1 pauta" : `Faltan ${failed.length} pautas`} por guardar. Toca «Guardar checklist» otra vez. ${failed[0].error?.message ?? ""}`,
        );
      }
      const total = checklistOrders.current.length;
      checklistOrders.current = null;
      setChecklistId(newChecklistId());
      closeChecklist();
      setChecklistSuccessMsg(
        `Checklist guardada en ${total === 1 ? "1 pauta" : `${total} pautas`}.`,
      );
      setTimeout(() => setChecklistSuccessMsg(null), 5000);
    } catch (err) {
      console.error("Error al guardar la checklist:", err);
      setChecklistError(err?.message || "No se pudo guardar la checklist.");
    } finally {
      setIsSavingChecklist(false);
    }
  };

  // Sincronizar filtros si cambia el usuario activo
  const prevUserCodeRef = useRef(user?.code);
  useEffect(() => {
    if (user?.code) {
      const saved = getSavedFilters();
      if (saved.userCode && String(saved.userCode) !== String(user.code)) {
        setSelectMachine("");
        setSelectService("");
        setSelectUnit("");
        try {
          sessionStorage.removeItem(SESSION_STORAGE_KEY);
        } catch {}
      }
      prevUserCodeRef.current = user.code;
    }
  }, [user?.code]);

  // Persistir filtros en sessionStorage durante la sesión
  useEffect(() => {
    if (typeof window === "undefined" || !window.sessionStorage) return;
    try {
      sessionStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({
          userCode: user?.code ?? null,
          machine: selectMachine,
          service: selectService,
          unit: selectUnit,
        }),
      );
    } catch (e) {
      console.error("Error al guardar filtros en sessionStorage:", e);
    }
  }, [selectMachine, selectService, selectUnit, user?.code]);

  const handleChangeMachine = (event) => {
    const val = event.target.value;
    setSelectService("");
    setSelectMachine(val);
    setSelectUnit("");
  };

  const handleChangeService = (event) => {
    const val = event.target.value;
    setSelectMachine("");
    setSelectService(val);
    setSelectUnit("");
  };

  const handleChangeUnit = (event) => {
    setSelectUnit(event.target.value);
  };

  const handleResetFilters = () => {
    setSelectMachine("");
    setSelectService("");
    setSelectUnit("");
    try {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {}
  };

  // Conteos por máquina y por servicio para los selectores
  const { machineCounts, serviceCounts } = useMemo(() => {
    const mCounts = {};
    const sCounts = {};
    orders.forEach((o) => {
      Object.keys(MACHINES).forEach((mKey) => {
        if (matchesMachine(o, mKey)) {
          mCounts[mKey] = (mCounts[mKey] || 0) + 1;
        }
      });

      Object.keys(SERVICES).forEach((sKey) => {
        if (matchesService(o, sKey)) {
          sCounts[sKey] = (sCounts[sKey] || 0) + 1;
        }
      });
    });
    return { machineCounts: mCounts, serviceCounts: sCounts };
  }, [orders]);

  const availableUnits = useMemo(() => {
    return getAvailableUnits(orders, {
      selectMachine,
      selectServices: selectService,
      sortBy: "total",
    });
  }, [orders, selectMachine, selectService]);

  // Si la unidad seleccionada ya no existe en la máquina/servicio actual tras cargar órdenes, resetearla
  useEffect(() => {
    if (
      orders.length > 0 &&
      selectUnit &&
      !availableUnits.some((u) => u.unit === selectUnit)
    ) {
      setSelectUnit("");
    }
  }, [orders.length, availableUnits, selectUnit]);

  const filteredOrders = useMemo(() => {
    return orders.filter((order) => {
      if (!matchesMachine(order, selectMachine)) return false;
      if (!matchesService(order, selectService)) return false;
      if (!matchesUnit(order, selectUnit)) return false;
      return true;
    });
  }, [orders, selectMachine, selectService, selectUnit]);

  const hasActiveFilters = Boolean(
    selectMachine || selectService || selectUnit,
  );

  const hasOrders = orders.length > 0;
  const noMatches = hasOrders && filteredOrders.length === 0 && !loading;

  const activeFilterCount = [selectMachine, selectService, selectUnit].filter(Boolean).length;
  const orderCountLabel =
    loading && !hasOrders
      ? "Cargando órdenes…"
      : `${filteredOrders.length} ${filteredOrders.length === 1 ? "orden" : "órdenes"}`;

  if (getUserMachine(user) === null) return <NoMachine />;

  return (
    <div className="mx-auto max-w-3xl px-2 py-4 sm:px-4">
      {checklistSuccessMsg && (
        <div
          role="status"
          className="mb-4 flex items-center justify-between gap-2 rounded-lg bg-ok-soft py-1 pr-1 pl-4 text-sm font-medium text-ok-ink"
        >
          <span>{checklistSuccessMsg}</span>
          <button
            type="button"
            aria-label="Cerrar aviso"
            onClick={() => setChecklistSuccessMsg(null)}
            className="btn btn-ghost btn-icon text-ok-ink"
          >
            ✕
          </button>
        </div>
      )}

      {checklist.completed.length ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warn-soft p-4 text-warn-ink">
          <p className="min-w-0 flex-1 basis-56 text-base">
            <strong>
              {checklist.completed.length === 1
                ? "Completaste 1 pauta."
                : `Completaste ${checklist.completed.length} pautas.`}
            </strong>{" "}
            {checklist.completed.length === 1 ? "Falta su checklist." : "Falta hacer su checklist."}
          </p>
          <button
            type="button"
            className="btn btn-lg w-full sm:w-auto"
            onClick={() => setSearchParams({ tab: "checklist" })}
          >
            Hacer checklist
          </button>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{orderCountLabel}</h1>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            className="btn px-3 sm:hidden"
            aria-expanded={showFilters}
            onClick={() => setShowFilters((value) => !value)}
          >
            Filtrar{activeFilterCount ? ` (${activeFilterCount})` : ""}
          </button>
          <button
            type="button"
            onClick={loadAssignedOrders}
            disabled={loading}
            className="btn px-3"
            title="Recargar órdenes desde el servidor"
          >
            {loading ? "Actualizando…" : "Actualizar"}
          </button>
        </div>
      </div>

      <div className={`mt-3 gap-2 sm:grid sm:grid-cols-3 ${showFilters ? "grid" : "hidden"}`}>
        <select
          aria-label="Máquina"
          className={filterClass(selectMachine)}
          value={selectMachine}
          onChange={handleChangeMachine}
        >
          <option value="">Todas las máquinas</option>
          {Object.entries(MACHINES).map(([key, value]) => (
            <option key={key} value={key}>
              {value} ({machineCounts[key] || 0})
            </option>
          ))}
        </select>
        <select
          aria-label="Servicio"
          className={filterClass(selectService)}
          value={selectService}
          onChange={handleChangeService}
        >
          <option value="">Todos los servicios</option>
          {Object.entries(SERVICES).map(([key, value]) => (
            <option key={key} value={key}>
              {value} ({serviceCounts[key] || 0})
            </option>
          ))}
        </select>
        <select
          aria-label="Unidad"
          className={filterClass(selectUnit)}
          value={selectUnit}
          onChange={handleChangeUnit}
        >
          <option value="">Todas las unidades</option>
          {availableUnits.map(({ unit, total }) => (
            <option key={unit} value={unit}>
              {unit} ({total})
            </option>
          ))}
        </select>
      </div>
      {hasActiveFilters ? (
        <button
          type="button"
          onClick={handleResetFilters}
          className="btn btn-ghost mt-1 -ml-2 px-2 text-accent-ink"
        >
          Quitar filtros
        </button>
      ) : null}

      <Activity mode={hasOrders ? "visible" : "hidden"}>
        <ListOrder orders={filteredOrders} />
      </Activity>

      {noMatches ? (
        <p className="card mt-4 text-center text-base text-ink-2">
          Ninguna orden coincide con los filtros.
        </p>
      ) : null}

      {!hasOrders && !loading ? (
        <p className="card mt-4 text-center text-base text-ink-2">
          No tienes órdenes asignadas en este momento.
        </p>
      ) : null}

      <OrderCompletionChecklist
        key={checklistId}
        isOpen={showChecklistModal && checklist.completed.length > 0}
        user={user}
        isDaily
        orders={checklist.completed}
        openCount={checklist.open.length}
        onCancel={closeChecklist}
        onSubmit={handleSaveChecklist}
        saving={isSavingChecklist}
        submitError={checklistError}
      />
      {showChecklistModal && !checklist.completed.length ? (
        <Modal title="Todavía no hay pautas completadas" size="md" onClose={closeChecklist}>
          <p className="text-base">
            La checklist se hace al terminar. Cuando completes tu primera pauta aparecerá aquí para
            responderla.
          </p>
          <PautaList
            title={`Te ${checklist.open.length === 1 ? "queda 1 pauta" : `quedan ${checklist.open.length} pautas`}`}
            orders={checklist.open}
          />
          <ModalFooter>
            <button type="button" className="btn btn-primary" onClick={closeChecklist}>
              Ver mis órdenes
            </button>
          </ModalFooter>
        </Modal>
      ) : null}
    </div>
  );
}