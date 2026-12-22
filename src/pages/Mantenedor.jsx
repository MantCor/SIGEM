import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import ListOrder from "@/components/mantenedor/component_listOrder";
import { useAuth } from "@/Context/AuthContext";
import {
  fetchOrdersByAssignedUser,
  markOrdersExpired,
  getOrderExpirationDetails,
  getDailyChecklist,
  saveDailyChecklist,
} from "@/utils/APIdb";
import OrderCompletionChecklist from "@/components/OrderCompletionChecklist";
import { startOfChileDay, formatChileDate } from "@/utils/timezone";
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

export default function Mantenedor() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selectMachine, setSelectMachine] = useState(() => getSavedFilters().machine);
  const [selectService, setSelectService] = useState(() => getSavedFilters().service);
  const [selectUnit, setSelectUnit] = useState(() => getSavedFilters().unit);
  const [showChecklistModal, setShowChecklistModal] = useState(false);
  const [dailyChecklist, setDailyChecklist] = useState(null);
  const [isSavingChecklist, setIsSavingChecklist] = useState(false);
  const [checklistError, setChecklistError] = useState(null);
  const [checklistSuccessMsg, setChecklistSuccessMsg] = useState(null);

  useEffect(() => {
    if (tabParam === "checklist") {
      setChecklistError(null);
      setShowChecklistModal(true);
    } else {
      setShowChecklistModal(false);
    }
  }, [tabParam]);

  useEffect(() => {
    const handleOpenDailyChecklist = () => {
      setChecklistError(null);
      setShowChecklistModal(true);
    };
    window.addEventListener("open-daily-checklist", handleOpenDailyChecklist);
    return () => {
      window.removeEventListener("open-daily-checklist", handleOpenDailyChecklist);
    };
  }, []);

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

  const loadDailyChecklistData = useCallback(async () => {
    const mantenedorCode = user?.code ? parseInt(user.code, 10) : null;
    if (!mantenedorCode || isNaN(mantenedorCode)) return;
    try {
      const chk = await getDailyChecklist(mantenedorCode);
      setDailyChecklist(chk);
    } catch (err) {
      console.error("Error al cargar checklist diario:", err);
    }
  }, [user?.code]);

  useEffect(() => {
    loadDailyChecklistData();
  }, [loadDailyChecklistData]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleDailyChecklistChanged = () => {
      loadDailyChecklistData();
    };
    window.addEventListener("daily-checklist:changed", handleDailyChecklistChanged);
    return () => {
      window.removeEventListener("daily-checklist:changed", handleDailyChecklistChanged);
    };
  }, [loadDailyChecklistData]);

  const handleCloseChecklistModal = () => {
    setChecklistError(null);
    setShowChecklistModal(false);
    if (searchParams.get("tab") === "checklist") {
      setSearchParams({}, { replace: true });
    }
  };

  const handleSaveDailyChecklist = async (payload) => {
    const mantenedorCode = user?.code ? parseInt(user.code, 10) : null;
    if (!mantenedorCode) return;
    try {
      setIsSavingChecklist(true);
      setChecklistError(null);
      await saveDailyChecklist(mantenedorCode, payload);
      setDailyChecklist(payload);
      handleCloseChecklistModal();
      setChecklistSuccessMsg("Checklist diario guardado y adjuntado a todas tus órdenes.");
      setTimeout(() => setChecklistSuccessMsg(null), 5000);
      await loadAssignedOrders();
    } catch (err) {
      console.error("Error al guardar checklist diario:", err);
      setChecklistError(err?.message || "No se pudo guardar el checklist diario.");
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

  return (
    <div className="max-w-6xl mx-auto p-4">
      {checklistSuccessMsg && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800 flex items-center justify-between">
          <span>{checklistSuccessMsg}</span>
          <button
            onClick={() => setChecklistSuccessMsg(null)}
            className="text-emerald-600 hover:text-emerald-900 font-bold ml-2"
          >
            ✕
          </button>
        </div>
      )}

      {/* BLOQUE DE FILTROS */}
      <div className="bg-white border border-slate-200 rounded-lg shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-3 mb-4 flex flex-col justify-between gap-2">
        {/* Cabecera compacta */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
              Filtros
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-[11px] font-semibold text-rose-600 hover:text-rose-800 hover:underline cursor-pointer"
              >
                Limpiar filtros
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={loadAssignedOrders}
            disabled={loading}
            className="h-6 px-2 text-[11px] font-medium text-slate-600 border border-slate-300 rounded hover:bg-slate-100 disabled:opacity-50 transition-colors"
            title="Recargar órdenes desde el servidor"
          >
            {loading ? "Actualizando..." : "Actualizar"}
          </button>
        </div>

        {/* Fila ultra-compacta de selectores */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
          <select
            className={`input w-full text-xs font-medium py-0.5 h-8 px-1.5 bg-slate-50/50 border-slate-300 focus:bg-white ${selectMachine
              ? "border-blue-500 bg-blue-50/50 text-blue-900 font-semibold"
              : ""
              }`}
            value={selectMachine}
            onChange={handleChangeMachine}
          >
            <option value="">Máquina: Todas</option>
            {Object.entries(MACHINES).map(([key, value]) => {
              const count = machineCounts[key] || 0;
              return (
                <option key={key} value={key}>
                  {value} ({key}) {count > 0 ? `(${count})` : "(0)"}
                </option>
              );
            })}
          </select>

          <select
            className={`input w-full text-xs font-medium py-0.5 h-8 px-1.5 bg-slate-50/50 border-slate-300 focus:bg-white ${selectService
              ? "border-blue-500 bg-blue-50/50 text-blue-900 font-semibold"
              : ""
              }`}
            value={selectService}
            onChange={handleChangeService}
          >
            <option value="">Servicio: Todos</option>
            {Object.entries(SERVICES).map(([key, value]) => {
              const count = serviceCounts[key] || 0;
              return (
                <option key={key} value={key}>
                  {value} {count > 0 ? `(${count})` : "(0)"}
                </option>
              );
            })}
          </select>

          <select
            className={`input w-full text-xs font-medium py-0.5 h-8 px-1.5 bg-slate-50/50 border-slate-300 focus:bg-white ${selectUnit
              ? "border-blue-500 bg-blue-50/50 text-blue-900 font-semibold"
              : ""
              }`}
            value={selectUnit}
            onChange={handleChangeUnit}
          >
            <option value="">
              Unidad: Todas{availableUnits.length > 0 ? ` (${availableUnits.length})` : ""}
            </option>
            {availableUnits.map(({ unit, total }) => (
              <option key={unit} value={unit}>
                {unit} {total > 0 ? `(${total})` : "(0)"}
              </option>
            ))}
          </select>
        </div>
      </div>

      <Activity mode={hasOrders ? "visible" : "hidden"}>
        <ListOrder orders={filteredOrders} />
      </Activity>

      {noMatches ? (
        <div className="mt-6 rounded-md border border-slate-200 bg-white p-6 text-center text-sm text-slate-600 space-y-2">
          <p>No se encontraron órdenes que coincidan con los filtros aplicados.</p>
          {hasActiveFilters && (
            <button
              onClick={handleResetFilters}
              className="btn btn-outline btn-sm text-blue-600 border-blue-400 mt-2"
            >
              Restablecer filtros
            </button>
          )}
        </div>
      ) : null}

      {!hasOrders && !loading ? (
        <div className="mt-6 rounded-md border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-500">
          No tienes órdenes de trabajo asignadas en este momento.
        </div>
      ) : null}

      <OrderCompletionChecklist
        isOpen={showChecklistModal}
        user={user}
        isDaily={true}
        initialData={dailyChecklist}
        onCancel={handleCloseChecklistModal}
        onSubmit={handleSaveDailyChecklist}
        saving={isSavingChecklist}
        submitError={checklistError}
      />
    </div>
  );
}