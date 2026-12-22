import OrderPdfWorker from './orderPdfWorker.jsx?worker';
/**
 * Transformar ordenes de mantenimiento en un PDF descargable.
 * Renderiza la vista previa generando un blob embebido en el sitio.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Page, Text, View, Document, pdf, Font, Image } from "@react-pdf/renderer";
import { listOrders, listUsers } from "@/utils/APIdb";
import {
  MACHINES,
  SERVICES,
  matchesMachine,
  matchesService,
  matchesUnit,
  matchesSearchTerm,
  getAvailableUnits,
  extractOrderWeekInfo,
  extractOrderWeek,
  extractOrderFechaFin,
} from "@/utils/orderFilters";
import LoraRegular from "@/fonts/Lora.ttf";
import LoraItalic from "@/fonts/Lora-Italic.ttf";
import { createTw } from "react-pdf-tailwind";

let fontsRegistered = false;

const STATUS_LABELS = {
  0: "Sin asignar",
  1: "Pendiente",
  2: "Completada",
  3: "Anulada",
  4: "Vencida",
};

const SPECIALITY_LABELS = {
  1: "Eléctrico",
  2: "Mecánico",
  3: "Autónomo",
};

const PREVIEW_LIMIT = 1;


/**
 * Comparador para ordenar órdenes por código ascendente (o.code)
 */
const compareOrderCodes = (a, b) => {
  const codeA = Number(a?.code);
  const codeB = Number(b?.code);
  if (Number.isFinite(codeA) && Number.isFinite(codeB)) {
    return codeA - codeB;
  }
  return String(a?.code ?? "").localeCompare(String(b?.code ?? ""), undefined, {
    numeric: true,
  });
};

const sanitizeIsoOffset = (value) => {
  if (typeof value !== "string") return value;
  return value.replace(
    /([+-])(\d{2}):(\d{1,2})(\.[0-9]+)/g,
    (_, sign, hourPart, minutePart, fractional) => {
      const minutesNumber = Number(`${minutePart}${fractional}`);
      const sanitizedMinutes = Number.isFinite(minutesNumber)
        ? Math.max(0, Math.min(59, Math.round(minutesNumber)))
        : Math.max(0, Math.min(59, Number.parseInt(minutePart, 10) || 0));
      return `${sign}${hourPart}:${String(sanitizedMinutes).padStart(2, "0")}`;
    }
  );
};

const formatFallbackDate = (value) => {
  if (!value) return "";
  const datePart = String(value).split(/[ T]/)[0];
  if (/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    const [year, month, day] = datePart.split("-");
    return `${day}/${month}/${year}`;
  }
  return value;
};

function normalizeCode(value) {
  return String(value ?? "").trim();
}

function getStatusInfo(info) {
  const statusCode = Number(info?.status);
  if (Number.isFinite(statusCode)) {
    return {
      code: statusCode,
      label: STATUS_LABELS[statusCode] || `Estado #${statusCode}`,
    };
  }
  const fallback = normalizeCode(info?.status);
  return { code: null, label: fallback || "Sin estado" };
}

function getSpecialityLabel(info) {
  const rawId = Number(info?.["Especialidad_id"]);
  if (Number.isFinite(rawId)) {
    return SPECIALITY_LABELS[rawId] || `Especialidad #${rawId}`;
  }
  const fallback =
    info?.Especialidad ??
    info?.especialidad ??
    info?.speciality ??
    info?.Speciality;
  const label = normalizeCode(fallback);
  return label || "Sin especialidad";
}

function getUnitLabel(info) {
  const value =
    info?.["N Unidad"] ??
    info?.N_Unidad ??
    info?.Unidad ??
    info?.unidad ??
    info?.unit;
  const label = normalizeCode(value);
  return label || "Sin unidad";
}

function getDescription(info) {
  const value =
    info?.Descripcion ??
    info?.descripcion ??
    info?.description ??
    info?.Description;
  const label = normalizeCode(value);
  return label || "Sin descripcion";
}

function getStartDate(info) {
  const value = info["F inicial"];
  const label = normalizeCode(value);
  return label || "Sin fecha";
}

function generatePdfInWorker(orders, supervisorSignatures) {
  return new Promise((resolve, reject) => {
    try {
      const worker = new OrderPdfWorker();
      const id = Date.now() + Math.random();

      worker.onmessage = (e) => {
        const data = e.data;
        if (data?.id === id) {
          worker.terminate();
          if (data.status === "SUCCESS") {
            resolve(data.blob);
          } else {
            reject(new Error(data.error || "Error en el worker de PDF"));
          }
        }
      };

      worker.onerror = (err) => {
        worker.terminate();
        reject(
          err instanceof Error
            ? err
            : new Error(String(err?.message || err || "Error en Web Worker"))
        );
      };

      worker.postMessage({ id, orders, supervisorSignatures });
    } catch (err) {
      reject(err);
    }
  });
}

async function generatePdfBlob(orders, supervisorSignatures) {
  if (typeof Worker !== "undefined") {
    try {
      return await generatePdfInWorker(orders, supervisorSignatures);
    } catch (workerErr) {
      console.error("Error al procesar PDF en Web Worker:", workerErr);
      throw workerErr;
    }
  }

  // En caso excepcional sin soporte para Web Worker
  const doc = pdfLayout(orders, {
    signaturesByUserCode: supervisorSignatures || {},
  });
  return await pdf(doc).toBlob();
}

export default function OrderPDF() {
  const [orders, setOrders] = useState([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [specialityFilter, setSpecialityFilter] = useState("");
  const [machineFilter, setMachineFilter] = useState("");
  const [serviceFilter, setServiceFilter] = useState("");
  const [unitFilter, setUnitFilter] = useState("");
  const [filterWeek, setFilterWeek] = useState("");
  const [filterDate, setFilterDate] = useState("");
  const [selectedCodes, setSelectedCodes] = useState(() => new Set());
  const [previewUrl, setPreviewUrl] = useState("");
  const [isRendering, setIsRendering] = useState(false);
  const [renderError, setRenderError] = useState("");
  const [supervisorSignatures, setSupervisorSignatures] = useState({});
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [downloadStatus, setDownloadStatus] = useState("");
  const [downloadPercent, setDownloadPercent] = useState(0);
  const [downloadStep, setDownloadStep] = useState("");
  const [previewNeedsUpdate, setPreviewNeedsUpdate] = useState(false);

  const previewUrlRef = useRef("");

  const loadOrders = useCallback(async () => {
    setLoadingOrders(true);
    setLoadError("");
    try {
      const result = await listOrders();
      if (Array.isArray(result)) {
        setOrders([...result].sort(compareOrderCodes));
      } else {
        setOrders([]);
      }
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : String(error || "")
      );
      setOrders([]);
    } finally {
      setLoadingOrders(false);
    }
  }, []);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  useEffect(() => {
    let cancelled = false;
    listUsers()
      .then((users) => {
        if (cancelled) return;
        const map = {};
        if (Array.isArray(users)) {
          users.forEach((user) => {
            const code = Number(user?.code);
            if (Number.isFinite(code) && user?.signature) {
              map[code] = user.signature;
            }
          });
        }
        setSupervisorSignatures(map);
      })
      .catch(() => {
        if (!cancelled) {
          setSupervisorSignatures({});
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const validCodes = new Set(
      orders.map((order) => normalizeCode(order?.code))
    );
    setSelectedCodes((prev) => {
      const next = new Set();
      prev.forEach((code) => {
        if (validCodes.has(code)) {
          next.add(code);
        }
      });
      return next.size === prev.size ? prev : next;
    });
  }, [orders]);

  const statusOptions = useMemo(() => {
    const map = new Map();
    orders.forEach((order) => {
      const { code, label } = getStatusInfo(order?.info || {});
      if (code != null) {
        map.set(String(code), label);
      }
    });
    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, "es"));
  }, [orders]);

  // Semanas disponibles identificadas en las órdenes cargadas para consulta rápida
  const availableWeeks = useMemo(() => {
    if (!Array.isArray(orders) || orders.length === 0) return [];
    const weekMap = new Map();

    orders.forEach((order) => {
      const weekInfo = extractOrderWeekInfo(order);
      if (weekInfo && Number.isFinite(weekInfo.week)) {
        const key = `${weekInfo.year}-${weekInfo.week}`;
        if (!weekMap.has(key)) {
          weekMap.set(key, {
            week: weekInfo.week,
            year: weekInfo.year,
            count: 0,
          });
        }
        weekMap.get(key).count += 1;
      }
    });

    return Array.from(weekMap.values()).sort((a, b) => {
      if (a.year !== b.year) return b.year - a.year;
      return b.week - a.week;
    });
  }, [orders]);

  const hasMultipleYearsInWeeks = useMemo(() => {
    const years = new Set(availableWeeks.map((w) => w.year).filter(Boolean));
    return years.size > 1;
  }, [availableWeeks]);

  const filteredOrders = useMemo(() => {
    if (!orders.length) return [];
    let result = orders;

    // Filtro por Máquina
    if (machineFilter) {
      result = result.filter((order) => matchesMachine(order, machineFilter));
    }

    // Filtro por Servicio
    if (serviceFilter) {
      result = result.filter((order) => matchesService(order, serviceFilter));
    }

    // Filtro por N° Unidad
    if (unitFilter) {
      result = result.filter((order) => matchesUnit(order, unitFilter));
    }

    // Filtro por Estado
    if (statusFilter) {
      result = result.filter((order) => {
        const { code: statusCode } = getStatusInfo(order?.info || {});
        return String(statusCode ?? "") === statusFilter;
      });
    }

    // Filtro por Especialidad
    if (specialityFilter) {
      const specNum = Number(specialityFilter);
      result = result.filter((order) => {
        const rawId = Number(order?.info?.["Especialidad_id"]);
        if (Number.isFinite(rawId) && Number.isFinite(specNum)) {
          return rawId === specNum;
        }
        const label = getSpecialityLabel(order?.info || {});
        if (specNum === 1 && label.toLowerCase().includes("eléctric")) return true;
        if (specNum === 2 && label.toLowerCase().includes("mecánic")) return true;
        return label === specialityFilter;
      });
    }

    // Filtro por Número de Semana
    if (filterWeek) {
      const targetWeek = Number(filterWeek);
      result = result.filter((order) => {
        const week = extractOrderWeek(order);
        return week === targetWeek;
      });
    }

    // Filtro por Fecha de Ejecución (fecha_fin)
    if (filterDate) {
      result = result.filter((order) => {
        const orderDate = extractOrderFechaFin(order);
        return orderDate === filterDate;
      });
    }

    // Filtro por texto de búsqueda
    if (searchTerm) {
      result = result.filter((order) => matchesSearchTerm(order, searchTerm));
    }

    return [...result].sort(compareOrderCodes);
  }, [
    orders,
    machineFilter,
    serviceFilter,
    unitFilter,
    statusFilter,
    specialityFilter,
    filterWeek,
    filterDate,
    searchTerm,
  ]);

  const selectedOrders = useMemo(() => {
    if (!selectedCodes.size) return [];
    return orders.filter((order) =>
      selectedCodes.has(normalizeCode(order?.code))
    );
  }, [orders, selectedCodes]);

  const targetOrdersForDownload = useMemo(() => {
    if (selectedOrders.length) return selectedOrders;
    if (filteredOrders.length) return filteredOrders;
    return [];
  }, [selectedOrders, filteredOrders]);

  const previewOrders = useMemo(() => {
    if (selectedOrders.length) return selectedOrders.slice(0, PREVIEW_LIMIT);
    if (filteredOrders.length) return filteredOrders.slice(0, PREVIEW_LIMIT);
    return [];
  }, [selectedOrders, filteredOrders]);

  // Si la vista previa ya está abierta y cambian los filtros/selección, marcarla para actualización
  useEffect(() => {
    if (previewUrlRef.current) {
      setPreviewNeedsUpdate(true);
    }
  }, [previewOrders, supervisorSignatures]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  const handleGeneratePreview = async () => {
    if (!previewOrders.length || isRendering) return;

    setIsRendering(true);
    setRenderError("");
    setPreviewNeedsUpdate(false);

    // Ceder el hilo para que el navegador pinte el indicador de carga inmediatamente
    await new Promise((resolve) => setTimeout(resolve, 40));

    try {
      const blob = await generatePdfBlob(previewOrders, supervisorSignatures);

      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }

      const newUrl = URL.createObjectURL(blob);
      previewUrlRef.current = newUrl;
      setPreviewUrl(newUrl);
    } catch (error) {
      console.error("Error al generar vista previa del PDF:", error);
      setRenderError(
        error instanceof Error ? error.message : String(error || "")
      );
    } finally {
      setIsRendering(false);
    }
  };

  const handleDownloadPdf = async () => {
    const count = targetOrdersForDownload.length;
    if (isDownloading || count === 0) return;

    setIsDownloading(true);
    setDownloadError("");
    setDownloadPercent(5);
    setDownloadStep("Iniciando preparación...");

    // Ceder el hilo principal para que React pinte el modal con la barra inmediatamente
    await new Promise((resolve) => setTimeout(resolve, 80));

    // Temporizador suave para actualizar la barra mientras el Web Worker compila en un hilo secundario independiente
    let currentPercent = 10;
    setDownloadPercent(currentPercent);
    setDownloadStep("Verificando firmas y datos de órdenes...");

    const progressTimer = setInterval(() => {
      currentPercent = Math.min(
        92,
        currentPercent + (currentPercent < 40 ? 7 : currentPercent < 70 ? 4 : 2)
      );
      setDownloadPercent(currentPercent);
      if (currentPercent < 30) {
        setDownloadStep("Construyendo páginas y tablas...");
      } else if (currentPercent < 60) {
        setDownloadStep("Compilando tipografías y diseño...");
      } else if (currentPercent < 85) {
        setDownloadStep("Generando archivo PDF en segundo plano...");
      } else {
        setDownloadStep("Finalizando empaquetado del documento...");
      }
    }, 180);

    try {
      // El Web Worker procesa todo en un hilo secundario independiente (0 bloqueo en la UI)
      const blob = await generatePdfBlob(
        targetOrdersForDownload,
        supervisorSignatures
      );

      clearInterval(progressTimer);
      setDownloadPercent(96);
      setDownloadStep("Iniciando descarga en el navegador...");
      await new Promise((resolve) => setTimeout(resolve, 80));

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const today = new Date().toISOString().slice(0, 10);
      link.download = `Ordenes_SIGEM_${count}_OT_${today}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      setDownloadPercent(100);
      setDownloadStep("¡Descarga completada!");
      await new Promise((resolve) => setTimeout(resolve, 350));

      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setDownloadStatus("¡Descarga completada con éxito!");
      setTimeout(() => setDownloadStatus(""), 4000);
    } catch (error) {
      clearInterval(progressTimer);
      console.error("Error al descargar PDF:", error);
      setDownloadError(
        error instanceof Error
          ? error.message
          : "Error al generar el archivo PDF para descarga"
      );
    } finally {
      clearInterval(progressTimer);
      setIsDownloading(false);
      setDownloadPercent(0);
      setDownloadStep("");
    }
  };

  const frameStyle = useMemo(
    () => ({
      width: "100%",
      minHeight: "600px",
      border: "1px solid #e2e8f0",
      borderRadius: "0.75rem",
    }),
    []
  );

  const availableUnits = useMemo(() => {
    return getAvailableUnits(orders, {
      selectMachine: machineFilter,
      selectServices: serviceFilter,
      sortBy: "total",
    });
  }, [orders, machineFilter, serviceFilter]);

  const hasActiveFilters = useMemo(
    () =>
      Boolean(
        machineFilter ||
        serviceFilter ||
        unitFilter ||
        statusFilter ||
        specialityFilter ||
        filterWeek ||
        filterDate ||
        searchTerm.trim()
      ),
    [
      machineFilter,
      serviceFilter,
      unitFilter,
      statusFilter,
      specialityFilter,
      filterWeek,
      filterDate,
      searchTerm,
    ]
  );

  const handleClearFilters = () => {
    setMachineFilter("");
    setServiceFilter("");
    setUnitFilter("");
    setStatusFilter("");
    setSpecialityFilter("");
    setFilterWeek("");
    setFilterDate("");
    setSearchTerm("");
  };

  const handleMachineFilterChange = (val) => {
    setServiceFilter("");
    setUnitFilter("");
    const value = typeof val === "string" ? val : val?.target?.value ?? "";
    setMachineFilter(value);
  };

  const handleServiceFilterChange = (val) => {
    setMachineFilter("");
    setUnitFilter("");
    const value = typeof val === "string" ? val : val?.target?.value ?? "";
    setServiceFilter(value);
  };

  const toggleSelection = (code) => {
    setSelectedCodes((prev) => {
      const next = new Set(prev);
      if (next.has(code)) {
        next.delete(code);
      } else {
        next.add(code);
      }
      return next;
    });
  };

  const selectAllFiltered = () => {
    const next = new Set(
      filteredOrders.map((order) => normalizeCode(order?.code))
    );
    setSelectedCodes(next);
  };

  const clearSelection = () => {
    setSelectedCodes(new Set());
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Barra de Filtros: Buscador de órdenes */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-4">
        <header className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            Buscador y Filtros de Órdenes
          </h2>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition active:scale-95 cursor-pointer"
            >
              <span>Limpiar filtros</span>
              <span className="text-slate-400">✕</span>
            </button>
          )}
        </header>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {/* Filtro por Máquina */}
          <div>
            <label
              htmlFor="order-machine-filter"
              className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
            >
              Máquina
            </label>
            <select
              id="order-machine-filter"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
              value={machineFilter}
              onChange={(e) => handleMachineFilterChange(e.target.value)}
              disabled={loadingOrders}
            >
              <option value="">Todas las máquinas</option>
              {Object.entries(MACHINES).map(([key, label]) => (
                <option key={key} value={key}>
                  {label} ({key})
                </option>
              ))}
            </select>
          </div>

          {/* Filtro por Especialidad */}
          <div>
            <label
              htmlFor="order-speciality-filter"
              className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
            >
              Especialidad
            </label>
            <select
              id="order-speciality-filter"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
              value={specialityFilter}
              onChange={(e) => setSpecialityFilter(e.target.value)}
              disabled={loadingOrders}
            >
              <option value="">Todas las especialidades</option>
              <option value="1">Eléctrico</option>
              <option value="2">Mecánico</option>
              <option value="3">Autónomo</option>
            </select>
          </div>

          {/* Filtro por Estado */}
          <div>
            <label
              htmlFor="order-status-filter"
              className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
            >
              Estado
            </label>
            <select
              id="order-status-filter"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              disabled={loadingOrders}
            >
              <option value="">Todos los estados</option>
              {statusOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          {/* Filtro por Servicio */}
          <div>
            <label
              htmlFor="order-service-filter"
              className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
            >
              Servicio
            </label>
            <select
              id="order-service-filter"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
              value={serviceFilter}
              onChange={(e) => handleServiceFilterChange(e.target.value)}
              disabled={loadingOrders}
            >
              <option value="">Todos los servicios</option>
              {Object.entries(SERVICES).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          {/* Filtro por N° Unidad */}
          <div>
            <label
              htmlFor="order-unit-filter"
              className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center justify-between"
            >
              <span>N° Unidad</span>
              {availableUnits.length > 0 && (
                <span className="text-[10px] text-slate-400 font-normal">
                  {availableUnits.length} disp.
                </span>
              )}
            </label>
            <select
              id="order-unit-filter"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
              value={unitFilter}
              onChange={(e) => setUnitFilter(e.target.value)}
              disabled={loadingOrders}
            >
              <option value="">Todas las unidades</option>
              {availableUnits.map(({ unit, total }) => (
                <option key={unit} value={unit}>
                  {unit} ({total})
                </option>
              ))}
            </select>
          </div>

          {/* Filtro por Semana (Número de Semana de F inicial) */}
          <div>
            <label
              htmlFor="order-filter-week"
              className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
              title="Filtrar por número de semana de la Fecha Inicial (F inicial)"
            >
              Semana (F. Inicial)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="order-filter-week-input"
                type="number"
                min="1"
                max="53"
                placeholder="Nº"
                value={filterWeek}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) {
                    setFilterWeek("");
                  } else {
                    const num = parseInt(val, 10);
                    if (isNaN(num)) setFilterWeek("");
                    else setFilterWeek(String(Math.min(53, Math.max(1, num))));
                  }
                }}
                disabled={loadingOrders}
                className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 text-center"
                title="Escribir número de semana (1 a 53)"
              />
              <select
                id="order-filter-week"
                aria-label="Seleccionar semana"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                value={filterWeek}
                onChange={(e) => setFilterWeek(e.target.value)}
                disabled={loadingOrders}
              >
                <option value="">Todas las semanas</option>
                {availableWeeks.length > 0 && (
                  <optgroup label="Semanas disponibles">
                    {availableWeeks.map((item) => (
                      <option
                        key={`act-${item.year}-${item.week}`}
                        value={item.week}
                      >
                        Semana {item.week}
                        {hasMultipleYearsInWeeks ? ` (${item.year})` : ""} (
                        {item.count} {item.count === 1 ? "orden" : "órdenes"})
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Semanas del año (1 a 52)">
                  {Array.from({ length: 52 }, (_, i) => i + 1).map((w) => (
                    <option key={`all-w-${w}`} value={w}>
                      Semana {w}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>
          </div>

          {/* Filtro por Fecha de Ejecución */}
          <div>
            <label
              htmlFor="order-filter-fecha-fin"
              className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
            >
              F. Ejecución
            </label>
            <input
              id="order-filter-fecha-fin"
              type="date"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              disabled={loadingOrders}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
            />
          </div>

          {/* Búsqueda rápida */}
          <div>
            <label
              htmlFor="order-search-term"
              className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
            >
              Buscar
            </label>
            <div className="relative">
              <input
                id="order-search-term"
                type="text"
                placeholder="Código, descripción, unidad..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                disabled={loadingOrders}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 pl-8 text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
              <svg
                className="absolute left-2.5 top-2 h-4 w-4 text-slate-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
            </div>
          </div>

          {/* Botón Refrescar */}
          <div>
            <span
              className="mb-1 block text-xs font-semibold uppercase tracking-wide text-transparent select-none"
              aria-hidden="true"
            >
              &nbsp;
            </span>
            <button
              type="button"
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-green-500/20 bg-green-500/10 px-3 py-1.5 text-xs font-medium text-green-600 transition hover:bg-green-500 hover:text-white active:scale-95 disabled:opacity-50 cursor-pointer"
              onClick={loadOrders}
              disabled={loadingOrders}
              title="Recargar órdenes de trabajo"
            >
              <svg
                className={`h-4 w-4 ${loadingOrders ? "animate-spin" : ""}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                />
              </svg>
              <span>{loadingOrders ? "Actualizando..." : "Refrescar"}</span>
            </button>
          </div>
        </div>

        {/* Acciones de selección por lote y descarga */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition active:scale-95 disabled:opacity-50 cursor-pointer"
              onClick={selectAllFiltered}
              disabled={!filteredOrders.length}
            >
              Seleccionar filtradas ({filteredOrders.length})
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition active:scale-95 disabled:opacity-50 cursor-pointer"
              onClick={clearSelection}
              disabled={!selectedCodes.size}
            >
              Limpiar selección
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium text-slate-600">
              {selectedCodes.size} de {filteredOrders.length} orden(es) seleccionada(s)
            </span>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isDownloading || targetOrdersForDownload.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 transition active:scale-95 disabled:opacity-50 cursor-pointer"
              title="Descargar las órdenes seleccionadas o filtradas en un documento PDF"
            >
              {isDownloading ? (
                <>
                  <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                  </svg>
                  <span>Generando PDF...</span>
                </>
              ) : (
                <>
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  <span>
                    Descargar ({targetOrdersForDownload.length})
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Resultados y lista de selección */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
        <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-base font-semibold text-slate-900">
            Resultados ({filteredOrders.length})
          </h3>
          {loadingOrders ? (
            <span className="text-xs text-slate-500">Cargando órdenes...</span>
          ) : loadError ? (
            <span className="text-xs text-red-600">{loadError}</span>
          ) : (
            <span className="text-xs text-slate-500">
              {selectedCodes.size} seleccionada(s)
            </span>
          )}
        </header>
        {loadError ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            No se pudieron cargar las órdenes: {loadError}
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
            {loadingOrders
              ? "Cargando información..."
              : "No hay órdenes que coincidan con los filtros."}
          </div>
        ) : (
          <ul className="divide-y divide-slate-200 h-64 overflow-y-auto">
            {filteredOrders.map((order) => {
              const info = order?.info || {};
              const code = normalizeCode(order?.code) || "N/D";
              const status = getStatusInfo(info);
              const specialityLabel = getSpecialityLabel(info);
              const isChecked = selectedCodes.has(code);
              return (
                <li key={code} className="py-3">
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      className="checkbox mt-1"
                      checked={isChecked}
                      onChange={() => toggleSelection(code)}
                    />
                    <div className="flex flex-1 flex-col gap-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-sm text-slate-700">
                          #{code}
                        </span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                          {status.label}
                        </span>
                      </div>
                      <p className="text-sm text-slate-800">
                        {order?.info?.Descripcion || "Sin descripción"}
                      </p>
                      <div className="flex flex-wrap gap-4 text-xs text-slate-500">
                        <span>Unidad: {getUnitLabel(info)}</span>
                        <span>Especialidad: {specialityLabel}</span>
                        <span>Fecha inicio: {getStartDate(info)}</span>
                      </div>
                    </div>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Vista previa y descarga de PDF */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs flex flex-col gap-3">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-semibold text-slate-900">
                Vista previa del PDF
              </h3>
              {previewNeedsUpdate && previewUrl && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse"></span>
                  Filtros modificados
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {previewOrders.length > 0 ? (
                selectedOrders.length > 0 ? (
                  <>
                    Vista previa de 1 orden (#{previewOrders[0]?.code}) de {selectedOrders.length} seleccionada(s).
                  </>
                ) : (
                  <>
                    Vista previa de 1 orden (#{previewOrders[0]?.code}) de {filteredOrders.length} filtrada(s).
                  </>
                )
              ) : (
                "Selecciona o filtra órdenes para generar la vista previa."
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleGeneratePreview}
              disabled={isRendering || previewOrders.length === 0}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition active:scale-95 disabled:opacity-50 cursor-pointer ${
                previewNeedsUpdate
                  ? "border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-100 ring-2 ring-amber-300/40"
                  : "border-slate-300 bg-white text-slate-700 shadow-xs hover:bg-slate-50"
              }`}
              title="Generar la vista previa para verificar el formato antes de descargar"
            >
              {isRendering ? (
                <>
                  <svg className="h-3.5 w-3.5 animate-spin text-indigo-600" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                  </svg>
                  <span>Generando...</span>
                </>
              ) : (
                <>
                  <svg className="h-3.5 w-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </svg>
                  <span>{previewUrl ? "Actualizar vista previa" : "Ver vista previa"}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isDownloading || targetOrdersForDownload.length === 0}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 transition active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              {isDownloading ? (
                <>
                  <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                  </svg>
                  <span>{downloadStatus || "Generando..."}</span>
                </>
              ) : (
                <>
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  <span>
                    Descargar PDF ({targetOrdersForDownload.length} OT)
                  </span>
                </>
              )}
            </button>
          </div>
        </header>

        {downloadStatus && !isDownloading && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            {downloadStatus}
          </div>
        )}
        {downloadError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            Error en descarga: {downloadError}
          </div>
        )}

        {previewOrders.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
            Selecciona o filtra órdenes para generar la vista previa y descargar el PDF.
          </div>
        ) : !previewUrl ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-8 text-center flex flex-col items-center justify-center gap-3">
            <div className="rounded-full bg-indigo-50 p-3 text-indigo-600">
              <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
            </div>
            <div className="max-w-sm">
              <h4 className="text-sm font-semibold text-slate-800">Vista previa bajo demanda</h4>
              <p className="mt-1 text-xs text-slate-500">
                La vista previa se genera solo cuando la solicitas para mantener la navegación fluida y sin bloqueos.
              </p>
            </div>
            <button
              type="button"
              onClick={handleGeneratePreview}
              disabled={isRendering || previewOrders.length === 0}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 transition active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              {isRendering ? (
                <>
                  <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                  </svg>
                  <span>Generando vista previa...</span>
                </>
              ) : (
                <>
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </svg>
                  <span>Generar vista previa</span>
                </>
              )}
            </button>
          </div>
        ) : renderError ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            No se pudo generar la vista previa: {renderError}
          </div>
        ) : (
          <div className="relative">
            <iframe
              title="Vista previa de órdenes"
              style={frameStyle}
              src={previewUrl || "about:blank"}
            />
            {isRendering && (
              <div className="absolute inset-0 bg-white/60 backdrop-blur-[1px] flex items-center justify-center rounded-xl">
                <div className="inline-flex items-center gap-2 bg-white px-4 py-2.5 rounded-lg shadow-lg border border-slate-200 text-xs font-semibold text-slate-700">
                  <svg className="h-4 w-4 animate-spin text-indigo-600" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                  </svg>
                  <span>Actualizando vista previa...</span>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Modal de progreso con barra y porcentaje durante descarga */}
      {isDownloading && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="flex flex-col items-center gap-4 rounded-2xl bg-white p-6 sm:p-7 shadow-2xl border border-slate-100 max-w-sm w-full mx-4 text-center animate-in fade-in zoom-in-95 duration-200">
            <div className="relative flex h-14 w-14 items-center justify-center">
              <div className="absolute h-14 w-14 rounded-full bg-indigo-100 animate-ping opacity-75"></div>
              <div className="relative flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 border border-indigo-200 text-indigo-600 shadow-xs">
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </div>
            </div>

            <div className="w-full">
              <h4 className="text-base font-bold text-slate-800">
                Generando documento PDF
              </h4>
              <p className="mt-1 text-xs text-slate-500">
                Compilando {targetOrdersForDownload.length} orden{targetOrdersForDownload.length === 1 ? "" : "es"} de trabajo
              </p>
            </div>

            {/* Barra de progreso y porcentaje */}
            <div className="w-full space-y-2 pt-1">
              <div className="flex justify-between items-center text-xs font-semibold">
                <span className="text-slate-500 font-normal truncate max-w-[200px] text-left">
                  {downloadStep || "Procesando..."}
                </span>
                <span className="text-indigo-600 font-mono text-sm font-bold">
                  {downloadPercent}%
                </span>
              </div>

              {/* Track visual de la barra de progreso */}
              <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100 border border-slate-200/90 p-0.5 shadow-inner">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-indigo-600 transition-all duration-300 ease-out relative overflow-hidden"
                  style={{ width: `${downloadPercent}%` }}
                >
                  <div className="absolute inset-0 bg-white/30 animate-pulse"></div>
                </div>
              </div>
            </div>

            <p className="text-[11px] text-slate-400">
              Por favor espera unos momentos mientras se descarga el archivo.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

if (!fontsRegistered) {
  Font.register({
    family: "Lora",
    fonts: [
      {
        src: LoraRegular,
        fontWeight: 400,
        fontStyle: "normal",
        format: "truetype",
      },
      {
        src: LoraRegular,
        fontWeight: 700,
        fontStyle: "normal",
        format: "truetype",
      },
      {
        src: LoraItalic,
        fontWeight: 400,
        fontStyle: "italic",
        format: "truetype",
      },
    ],
  });
  fontsRegistered = true;
}

const tw = createTw({
  theme: {
    fontWeight: {
      normal: 700,
      bold: 700,
    },
  },
  fontFamily: {
    serif: ["Lora"],
  },
});

const pdfLayout = (orders, options = {}) => {
  const signaturesByUserCode = options.signaturesByUserCode || {};
  const renderSignatureBlock = ({
    signature,
    rolePrefix,
    name,
    completionDate,
  }) => (
    <View style={tw("items-center")}>
      {signature ? (
        <Image
          src={signature}
          style={{ width: 180, height: 80, objectFit: "contain" }}
        />
      ) : (
        <View
          style={{
            width: 180,
            height: 80,
            borderWidth: 1,
            borderStyle: "dashed",
            borderColor: "#94a3b8",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text>Sin firma</Text>
        </View>
      )}
      <Text style={tw("mt-2 text-center font-bold")}>
        {name ? `${rolePrefix} ${name}` : rolePrefix}
      </Text>
      {completionDate ? (
        <Text style={tw("text-center text-[6px] text-slate-500")}>
          Fecha de realización: {completionDate}
        </Text>
      ) : null}
    </View>
  );

  return (
    <Document>
      {orders.map((order) => {
        const statusInfo = getStatusInfo(order?.info || {});
        const supervisorCode = Number(order?.info?.asignado_por_code);
        const supervisorSignature = Number.isFinite(supervisorCode)
          ? signaturesByUserCode[supervisorCode]
          : null;
        const supervisorName = order?.info?.asignado_por_name || "";
        const maintainerCode = Number(order?.info?.asignado_a_code);
        const maintainerSignature = Number.isFinite(maintainerCode)
          ? signaturesByUserCode[maintainerCode]
          : null;
        const maintainerName = order?.info?.asignado_a_name || "";
        const rawCompletionDate =
          order?.info?.["F. Real de Ejecucion"] ||
          order?.info?.["F. Real de Ejecución"] ||
          order?.info?.fecha_fin ||
          order?.info?.fecha_fin_estimada ||
          "";

        const completionDate = (() => {
          if (!rawCompletionDate) return "";
          const sanitized = sanitizeIsoOffset(String(rawCompletionDate).trim());
          const parsed = new Date(sanitized);
          if (Number.isNaN(parsed.getTime()))
            return formatFallbackDate(sanitized);
          return parsed.toLocaleDateString("es-CL", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
          });
        })();

        const showSignaturesSection =
          statusInfo.code === 2 || statusInfo.code === 3;

        return (
          <Page
            size="A4"
            style={tw("m-5 font-serif pb-6 text-[7px] gap-y-6")}
            wrap
            key={order?.code}
            orientation="landscape"
            pdfVersion="1.7"
          >
            <View>
              <View style={tw("text-center mb-4 font-bold")}>
                <View style={tw("flex flex-row justify-between pr-10")}>
                  <Text>R5980027</Text>
                  <View style={tw("flex flex-col items-center")}>
                    <Text>GRUPO ARCOR</Text>
                    <Text>Rpte. Impresión OT</Text>
                  </View>
                  <Text>
                    {new Date()
                      .toLocaleString("es-CL", {
                        day: "2-digit",
                        month: "2-digit",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })
                      .replaceAll("-", "/")
                      .replaceAll("p.", "")
                      .replaceAll("a.", "")
                      .replaceAll("m.", "")
                      .split(",")
                      .join("   ")}
                  </Text>
                </View>
              </View>

              <View style={tw("mb-4 flex flex-row gap-x-10")}>
                <Text>Número orden</Text>
                <Text>{order?.code}</Text>
              </View>

              <View style={tw("flex flex-row justify-between pr-10")}>
                <View style={tw("flex flex-row gap-x-5")}>
                  <View style={tw("gap-y-3")}>
                    <Text>Descripcion</Text>
                    <Text>N° Unidad</Text>
                    <Text>Especialidad</Text>
                    <Text>Originador</Text>
                    <Text>Linea</Text>
                    <Text>N° de Serie</Text>
                  </View>
                  <View style={tw("gap-y-3")}>
                    <Text> {order?.info?.Descripcion || ""}</Text>
                    <Text> {order?.info?.["N Unidad"] || ""}</Text>
                    <Text> {order?.info?.Especialidad || ""}</Text>
                    <Text> {order?.info?.Originador || ""} </Text>
                    <Text> {order?.info?.Linea || ""} </Text>
                    <Text>
                      {order?.info?.["N Serie"] ? order.info["N Serie"] : ""}
                    </Text>
                  </View>
                </View>

                <View style={tw("flex flex-row gap-x-5")}>
                  <View style={tw("gap-y-3")}>
                    <Text>Clase</Text>
                    <Text>Tipo</Text>
                    <Text>Parte</Text>
                    <Text>Elemento</Text>
                    <Text>Modo</Text>
                    <Text>Incidencia</Text>
                    <Text>Kit de Tareas</Text>
                    <Text>Planta</Text>
                  </View>
                  <View style={tw("gap-y-3")}>
                    <Text> {order?.info?.Clase || ""}</Text>
                    <Text> {order?.info?.Tipo || ""}</Text>
                    <Text> {order?.info?.Parte || ""}</Text>
                    <Text> {order?.info?.Elemento || ""} </Text>
                    <Text> {order?.info?.Modo || ""} </Text>
                    <Text> {order?.info?.Incidencia || ""} </Text>
                    <Text> {order?.info?.["Kit de Tareas"] || ""} </Text>
                    <Text> {order?.info?.Planta || ""}</Text>
                  </View>
                </View>

                <View style={tw("flex flex-row gap-x-5")}>
                  <View style={tw("gap-y-3")}>
                    <Text>Asignado a</Text>
                    <Text>Estado</Text>
                    <Text>F inicial</Text>
                    <Text>F. Real Ejecucion</Text>
                    <Text>Fecha Venc.</Text>
                    <Text>Proximo Venc.</Text>
                    <Text>Tipo servici</Text>
                  </View>
                  <View style={tw("gap-y-3")}>
                    <Text>
                      {order?.info?.asignado_a_code
                        ? " " +
                        order.info.asignado_a_code +
                        " " +
                        order.info.asignado_a_name
                        : " "}
                    </Text>
                    <Text> {order?.info?.Estado || ""}</Text>
                    <Text> {order?.info?.["F inicial"] || ""}</Text>
                    <Text> {order?.info?.["F. Real de Ejecucion"] || ""}</Text>
                    <Text> {order?.info?.["Fecha Venc."] || ""}</Text>
                    <Text> {order?.info?.["Proximo Venc."] || ""}</Text>
                    <Text> {order?.info?.["Tipo servici"] || ""}</Text>
                  </View>
                </View>

                <View style={tw("flex flex-row gap-x-5")}>
                  <View style={tw("gap-y-3")}>
                    <Text>Frec. Dias</Text>
                    <Text>Frec. Comb.</Text>
                    <Text>Frec. Km</Text>
                    <Text>Frec. Horas</Text>
                    <Text>Ultima Realiz.</Text>
                    <Text>Fecha Prox Emisión</Text>
                  </View>
                  <View style={tw("gap-y-3")}>
                    <Text> {order?.info?.["Frec. Dias"] || ""}</Text>
                    <Text> {order?.info?.["Frec. Comb."] || ""}</Text>
                    <Text> {order?.info?.["Frec. Km"] || ""}</Text>
                    <Text> {order?.info?.["Frec. Horas"] || ""}</Text>
                    <Text> {order?.info?.["Ultima Realiz."] || ""} </Text>
                    <Text> {order?.info?.["Fecha Prox Emision"] || ""}</Text>
                  </View>
                </View>
              </View>

              <View style={tw("mt-6 flex flex-row justify-between pr-10")}>
                <Text>
                  Seg. y Medio Ambiente{" "}
                  {order?.info?.["Seg. y Medio Ambiente"] || ""}
                </Text>
                <Text>Calidad {order?.info?.Calidad || ""}</Text>
                <Text>Operacion {order?.info?.Operacion || ""}</Text>
                <Text>Mantenimiento {order?.info?.Mantenimiento || ""}</Text>
                <Text>Categorizacion {order?.info?.Categorizacion || ""}</Text>
                <Text>
                  Tipo de Servicio {order?.info?.["Tipo de Servicio"] || ""}
                </Text>
              </View>

              <View style={tw("mt-6 pr-10 mb-4")}>
                {TaskTable(order?.tasks?.data)}
              </View>

              {Array.isArray(order?.protocolos)
                ? order.protocolos.map((protocolo, index) => (
                  <View key={index} style={tw("pr-10")}>
                    <Text wrap>{protocolo}</Text>
                  </View>
                ))
                : null}

              {showSignaturesSection ? (
                <View style={tw("pr-8 flex flex-row justify-end")}>
                  <View style={tw("flex flex-row gap-x-8")}>
                    {renderSignatureBlock({
                      signature: maintainerSignature,
                      rolePrefix: "Mantenedor",
                      name: maintainerName,
                      completionDate,
                    })}
                    {renderSignatureBlock({
                      signature: supervisorSignature,
                      rolePrefix: "Supervisor",
                      name: supervisorName,
                      completionDate,
                    })}
                  </View>
                </View>
              ) : null}
            </View>
          </Page>
        );
      })}
    </Document>
  );
};
const TaskTable = (tasks) => {
  if (!tasks || !Array.isArray(tasks)) {
    return (
      <View style={tw("pt-2 border-t-[0.5px] border-solid")}>
        <Text style={tw("text-slate-500 italic")}>
          No hay tareas registradas en esta orden.
        </Text>
      </View>
    );
  }

  let dictTask = {
    0: [],
    1: [],
    2: [],
    3: [],
    4: [],
    5: [],
    6: [],
    7: [],
    8: [],
  };

  tasks.forEach((task) => {
    dictTask[0].push(task?.["Taller"] ?? "");
    dictTask[1].push(task?.["Numero sec oper"] ?? "");
    dictTask[2].push(task?.["Tarea Standard"] ?? "");
    dictTask[3].push(task?.["Descripcion"] ?? "");
    dictTask[4].push(task?.["Hs Estim"] ?? "");
    dictTask[5].push(task?.["Valor esperado"] ?? "");
    dictTask[6].push(task?.["medicion_result"] ?? "");
    dictTask[7].push(task?.["medicion_range_from"] ?? "");
    dictTask[8].push(task?.["medicion_range_to"] ?? "");
  });

  return (
    <View style={tw("flex flex-row justify-between flex-wrap")}>
      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Taller</Text>
          <Text style={tw("text-center")}>{"  "}</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[0].map((item, index) => (
            <Text key={index} style={tw("text-center")}>
              {item}
            </Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>N° sec</Text>
          <Text style={tw("text-slate-500 text-center")}>oper</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[1].map((item, index) => (
            <Text key={index} style={tw("text-center")}>
              {item}
            </Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Tarea</Text>
          <Text style={tw("text-center")}>Standard</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[2].map((item, index) => (
            <Text key={index}>{item}</Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Descripcion</Text>
          <Text style={tw("text-center")}>{"  "}</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[3].map((item, index) => (
            <Text key={index}>{item}</Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Hs</Text>
          <Text style={tw("text-center")}>Estim</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[4].map((item, index) => (
            <Text key={index}>{item}</Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Medición</Text>
          <Text style={tw("text-center")}>Encontrada</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[6].map((item, index) => (
            <Text key={index}>
              {item == 1
                ? "Si"
                : item == 2
                  ? "NO"
                  : item == 3
                    ? "NO APLICA"
                    : ""}
            </Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Rango</Text>
          <Text style={tw("text-center")}>Desde</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[7].map((item, index) => (
            <Text key={index}>{item}</Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Rango</Text>
          <Text style={tw("text-center")}>Hasta</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[8].map((item, index) => (
            <Text key={index}>{item}</Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Valor</Text>
          <Text style={tw("text-center")}>Esperado</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[8].map((item, index) => (
            <Text key={index}>{""}</Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Descripcion</Text>
          <Text style={tw("text-center")}>Unidad de Medida</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[5].map((item, index) => (
            <Text key={index}>{item}</Text>
          ))}
        </View>
      </View>
    </View>
  );
};
