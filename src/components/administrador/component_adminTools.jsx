/**
 * Componente: AdminTools (component_adminTools.jsx)
 * Pestaña exclusiva de Administrador:
 * - Carga de órdenes desde archivos PDF
 * - Generación y descarga de copias de seguridad (Backup JSON)
 * - Restauración de copias de seguridad de la base de datos
 * - Liberación masiva de órdenes asignadas (estado 0 || 1)
 * - Eliminación masiva de órdenes sin asignar
 */

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useAuth } from "@/Context/AuthContext";
import { processAndStorePdf } from "@/utils/pdfUtils";
import {
  exportDatabaseBackup,
  importDatabaseBackup,
  listAssignedOrdersState01,
  releaseAllAssignedOrders,
  listUnassignedOrders,
  deleteUnassignedOrders,
} from "@/utils/APIdb";

export default function AdminTools() {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [pdfCount, setPdfCount] = useState(null);
  const [uploadNotice, setUploadNotice] = useState(null);
  const [lastPdfSummary, setLastPdfSummary] = useState(null);

  const [backupScope, setBackupScope] = useState("all");
  const [backupExporting, setBackupExporting] = useState(false);
  const [backupImporting, setBackupImporting] = useState(false);
  const [backupInputKey, setBackupInputKey] = useState(0);
  const [lastBackupSummary, setLastBackupSummary] = useState(() => {
    try {
      const saved = localStorage.getItem("sigem_last_backup_summary");
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  // Liberación de órdenes asignadas (estado 0 || 1)
  const [releasing, setReleasing] = useState(false);
  const [showConfirmReleaseModal, setShowConfirmReleaseModal] = useState(false);
  const [assignedOrdersCount, setAssignedOrdersCount] = useState(null);
  const [countingAssigned, setCountingAssigned] = useState(false);
  const [lastReleaseSummary, setLastReleaseSummary] = useState(() => {
    try {
      const saved = localStorage.getItem("sigem_last_release_summary");
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  // Eliminación de órdenes sin asignar
  const [deletingUnassigned, setDeletingUnassigned] = useState(false);
  const [showConfirmDeleteModal, setShowConfirmDeleteModal] = useState(false);
  const [unassignedOrdersCount, setUnassignedOrdersCount] = useState(null);
  const [countingUnassigned, setCountingUnassigned] = useState(false);
  const [lastDeleteSummary, setLastDeleteSummary] = useState(() => {
    try {
      const saved = localStorage.getItem("sigem_last_delete_unassigned_summary");
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [isDraggingPdf, setIsDraggingPdf] = useState(false);
  const pdfInputRef = useRef(null);
  const backupInputRef = useRef(null);

  const loadOrderCounts = useCallback(async () => {
    setCountingAssigned(true);
    setCountingUnassigned(true);
    try {
      const [assigned, unassigned] = await Promise.all([
        listAssignedOrdersState01(),
        listUnassignedOrders(),
      ]);
      setAssignedOrdersCount(assigned.length);
      setUnassignedOrdersCount(unassigned.length);
    } catch (err) {
      console.warn("No fue posible contar las órdenes:", err);
    } finally {
      setCountingAssigned(false);
      setCountingUnassigned(false);
    }
  }, []);

  useEffect(() => {
    loadOrderCounts();
  }, [loadOrderCounts]);

  const handleOpenReleaseModal = async () => {
    setShowConfirmReleaseModal(true);
    await loadOrderCounts();
  };

  const handleOpenDeleteModal = async () => {
    setShowConfirmDeleteModal(true);
    await loadOrderCounts();
  };

  const handleExecuteRelease = async () => {
    setReleasing(true);
    try {
      const result = await releaseAllAssignedOrders(user);
      setShowConfirmReleaseModal(false);

      if (result.count === 0) {
        setUploadNotice({
          type: "info",
          message:
            "No se encontraron órdenes asignadas en estado 0 o 1 para liberar.",
          ts: Date.now(),
        });
      } else {
        const summary = {
          count: result.count,
          executedBy: user?.name || "Administrador",
          ts: Date.now(),
        };
        setLastReleaseSummary(summary);
        try {
          localStorage.setItem(
            "sigem_last_release_summary",
            JSON.stringify(summary),
          );
        } catch (err) {
          console.warn("No fue posible guardar resumen de liberación:", err);
        }
        setUploadNotice({
          type: "success",
          message: `¡Operación exitosa! Se liberaron ${result.count} orden(es) asignada(s) (estado 0 y 1). Han quedado en estado Pendiente (0).`,
          ts: Date.now(),
        });
      }
      await loadOrderCounts();
    } catch (error) {
      const message =
        error?.message ||
        "No fue posible liberar las órdenes asignadas. Intenta nuevamente.";
      setUploadNotice({ type: "error", message, ts: Date.now() });
    } finally {
      setReleasing(false);
    }
  };

  const handleExecuteDeleteUnassigned = async () => {
    setDeletingUnassigned(true);
    try {
      const result = await deleteUnassignedOrders(user);
      setShowConfirmDeleteModal(false);

      if (result.count === 0) {
        setUploadNotice({
          type: "info",
          message: "No se encontraron órdenes sin asignar para eliminar.",
          ts: Date.now(),
        });
      } else {
        const summary = {
          count: result.count,
          executedBy: user?.name || "Administrador",
          ts: Date.now(),
        };
        setLastDeleteSummary(summary);
        try {
          localStorage.setItem(
            "sigem_last_delete_unassigned_summary",
            JSON.stringify(summary),
          );
        } catch (err) {
          console.warn("No fue posible guardar resumen de eliminación:", err);
        }
        setUploadNotice({
          type: "success",
          message: `¡Operación exitosa! Se eliminaron permanentemente ${result.count} orden(es) sin asignar de la base de datos.`,
          ts: Date.now(),
        });
      }
      await loadOrderCounts();
    } catch (error) {
      const message =
        error?.message ||
        "No fue posible eliminar las órdenes sin asignar. Intenta nuevamente.";
      setUploadNotice({ type: "error", message, ts: Date.now() });
    } finally {
      setDeletingUnassigned(false);
    }
  };

  // Auto-dismiss notice after 7 seconds
  useEffect(() => {
    if (!uploadNotice) return undefined;
    const timer = setTimeout(() => {
      setUploadNotice((prev) => (prev === uploadNotice ? null : prev));
    }, 7000);
    return () => clearTimeout(timer);
  }, [uploadNotice]);

  const processPdfFile = async (file) => {
    if (!file) return;
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      setUploadNotice({
        type: "error",
        message: "El archivo seleccionado no es un PDF válido. Por favor selecciona un archivo .pdf.",
        ts: Date.now(),
      });
      return;
    }

    setBusy(true);
    setPdfCount(0);
    try {
      const result = await processAndStorePdf(file, (n) => setPdfCount(n));
      const count = typeof result === "number" ? result : (result?.count ?? 0);
      const existingCount = typeof result === "object" ? (result?.existingCount ?? 0) : 0;
      setPdfCount(count);

      const notice = {
        type: "success",
        count,
        existingCount,
        fileName: file.name,
        message:
          count > 0
            ? existingCount > 0
              ? `Se cargaron ${count} orden(es) nueva(s) (${existingCount} ya existían en la base de datos).`
              : `Se cargaron ${count} orden(es) desde el PDF exitosamente.`
            : existingCount > 0
              ? `El PDF no contenía órdenes nuevas (${existingCount} ya existían en la base de datos).`
              : "El PDF no contenía órdenes nuevas.",
        ts: Date.now(),
      };
      setUploadNotice(notice);
      setLastPdfSummary(notice);
    } catch (error) {
      const message =
        error?.message || "No fue posible procesar el PDF. Revisa el archivo e intenta nuevamente.";
      setUploadNotice({ type: "error", message, ts: Date.now() });
    } finally {
      setBusy(false);
    }
  };

  const handlePdfChange = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      processPdfFile(file);
    }
    e.target.value = "";
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!busy) setIsDraggingPdf(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingPdf(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingPdf(false);
    if (busy) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processPdfFile(file);
    }
  };

  const handleBackupExport = async () => {
    setBackupExporting(true);
    try {
      const payload = await exportDatabaseBackup(backupScope);
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const fileName = `SIGEM-backup-${backupScope}-${stamp}.json`;

      if (typeof window === "undefined" || !window?.document) {
        throw new Error("La descarga de backups solo está disponible dentro del navegador.");
      }

      const url = URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      window.document.body.appendChild(anchor);
      anchor.click();
      window.document.body.removeChild(anchor);
      URL.revokeObjectURL(url);

      const usersCount = Array.isArray(payload?.data?.users) ? payload.data.users.length : 0;
      const ordersCount = Array.isArray(payload?.data?.orders) ? payload.data.orders.length : 0;

      const summary = {
        action: "export",
        scope: backupScope,
        fileName,
        usersCount,
        ordersCount,
        exportedUsers: usersCount,
        exportedOrders: ordersCount,
        ts: Date.now(),
      };

      const notice = {
        type: "success",
        message: `Copia de seguridad descargada exitosamente: se respaldaron ${usersCount} usuario(s) y ${ordersCount} orden(es) (${fileName}).`,
        ts: Date.now(),
      };
      setUploadNotice(notice);
      setLastBackupSummary(summary);
      try {
        localStorage.setItem("sigem_last_backup_summary", JSON.stringify(summary));
      } catch (err) {
        console.warn("No fue posible guardar el resumen de backup en localStorage:", err);
      }
    } catch (error) {
      const message = error?.message || "No fue posible generar el backup. Intenta nuevamente.";
      setUploadNotice({ type: "error", message, ts: Date.now() });
    } finally {
      setBackupExporting(false);
    }
  };

  const handleBackupImport = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const text = await file.text();
    const contents = (() => {
      try {
        const backup = JSON.parse(text);
        const made = new Date(backup.exportedAt);
        return `Es del ${Number.isNaN(made.getTime()) ? "(sin fecha)" : made.toLocaleString("es-CL")} y trae ${backup.data?.orders?.length ?? 0} órdenes y ${backup.data?.users?.length ?? 0} usuarios.`;
      } catch {
        return "No se pudo leer su contenido.";
      }
    })();
    const confirmed = window.confirm(
      `¿Restaurar "${file.name}"?\n\n${contents}\n\nEsas órdenes y usuarios volverán a como estaban en el respaldo. Lo que se haya hecho después en ellos se pierde.`
    );
    if (!confirmed) {
      event.target.value = "";
      return;
    }

    setBackupImporting(true);
    try {
      const result = await importDatabaseBackup(text);
      const restoredUsers = result?.restored?.users || 0;
      const restoredOrders = result?.restored?.orders || 0;

      const summary = {
        action: "import",
        fileName: file.name,
        usersCount: restoredUsers,
        ordersCount: restoredOrders,
        restoredUsers,
        restoredOrders,
        ts: Date.now(),
      };

      const notice = {
        type: "success",
        message: `Backup restaurado exitosamente: se respaldaron y sincronizaron ${restoredUsers} usuario(s) y ${restoredOrders} orden(es).`,
        ts: Date.now(),
      };
      setUploadNotice(notice);
      setLastBackupSummary(summary);
      try {
        localStorage.setItem("sigem_last_backup_summary", JSON.stringify(summary));
      } catch (err) {
        console.warn("No fue posible guardar el resumen de backup en localStorage:", err);
      }
    } catch (error) {
      const message = error?.message || "No fue posible restaurar el backup. Revisa el archivo seleccionado.";
      setUploadNotice({ type: "error", message, ts: Date.now() });
    } finally {
      setBackupImporting(false);
      setBackupInputKey((prev) => prev + 1);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-8">
      {/* Encabezado del Módulo de Herramientas */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-700 shadow-inner">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="size-6"
              >
                <path
                  fillRule="evenodd"
                  d="M11.078 2.25c-.917 0-1.699.663-1.85 1.567L9.05 4.889c-.02.12-.115.26-.297.348a7.493 7.493 0 0 0-.986.57c-.166.115-.334.126-.45.083L6.15 5.418a1.875 1.875 0 0 0-2.282.818l-.936 1.622a1.875 1.875 0 0 0 .408 2.404l1.01.76c.105.08.163.22.148.375a7.464 7.464 0 0 0 0 1.156c.015.155-.043.295-.148.375l-1.01.76a1.875 1.875 0 0 0-.408 2.404l.936 1.622c.49.85 1.542 1.206 2.282.818l1.167-.471c.116-.043.284-.032.45.083.315.22.645.41.986.57.182.088.277.228.297.348l.178 1.072c.151.904.933 1.567 1.85 1.567h1.844c.916 0 1.699-.663 1.85-1.567l.178-1.072c.02-.12.115-.26.297-.348.341-.16.671-.35.986-.57.166-.115.334-.126.45-.083l1.167.471c.74.388 1.792.032 2.282-.818l.936-1.622a1.875 1.875 0 0 0-.408-2.404l-1.01-.76c-.105-.08-.163-.22-.148-.375a7.464 7.464 0 0 0 0-1.156c-.015-.155.043-.295.148-.375l1.01-.76a1.875 1.875 0 0 0 .408-2.404l-.936-1.622a1.875 1.875 0 0 0-2.282-.818l-1.167.471c-.116.043-.284.032-.45-.083a7.493 7.493 0 0 0-.986-.57c-.182-.088-.277-.228-.297-.348l-.178-1.072a1.875 1.875 0 0 0-1.85-1.567h-1.844ZM12 15.75a3.75 3.75 0 1 0 0-7.5 3.75 3.75 0 0 0 0 7.5Z"
                  clipRule="evenodd"
                />
              </svg>
            </span>
            <div>
              <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                Herramientas y Acciones del Administrador
              </h1>
              <p className="text-xs text-slate-500">
                Módulo exclusivo para la carga masiva de órdenes mediante PDF, copias de seguridad, liberación de órdenes asignadas y eliminación de órdenes sin asignar.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 self-start sm:self-auto">
            <span className="h-2 w-2 rounded-full bg-blue-500 animate-pulse"></span>
            Acceso Exclusivo Administrador
          </span>
        </div>
      </section>

      {/* Banner de Notificación / Alerta */}
      {uploadNotice && (
        <div
          className={`rounded-xl border p-4 shadow-sm transition-all duration-300 ${
            uploadNotice.type === "error"
              ? "border-red-200 bg-red-50 text-red-800"
              : uploadNotice.type === "info"
              ? "border-blue-200 bg-blue-50 text-blue-900"
              : "border-emerald-200 bg-emerald-50 text-emerald-900"
          }`}
          role="alert"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span
                className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                  uploadNotice.type === "error"
                    ? "bg-red-200 text-red-700"
                    : uploadNotice.type === "info"
                    ? "bg-blue-200 text-blue-700"
                    : "bg-emerald-200 text-emerald-800"
                }`}
              >
                {uploadNotice.type === "error" ? (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="size-4"
                  >
                    <path
                      fillRule="evenodd"
                      d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-8-5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0v-4.5A.75.75 0 0 1 10 5Zm0 10a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
                      clipRule="evenodd"
                    />
                  </svg>
                ) : uploadNotice.type === "info" ? (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="size-4"
                  >
                    <path
                      fillRule="evenodd"
                      d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-7-4a1 1 0 1 1-2 0 1 1 0 0 1 2 0ZM9 9a.75.75 0 0 0 0 1.5h.253a.25.25 0 0 1 .244.304l-.459 2.066A1.75 1.75 0 0 0 10.747 15H11a.75.75 0 0 0 0-1.5h-.253a.25.25 0 0 1-.244-.304l.459-2.066A1.75 1.75 0 0 0 9.253 9H9Z"
                      clipRule="evenodd"
                    />
                  </svg>
                ) : (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="size-4"
                  >
                    <path
                      fillRule="evenodd"
                      d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
                      clipRule="evenodd"
                    />
                  </svg>
                )}
              </span>
              <div>
                <p className="font-semibold text-sm">
                  {uploadNotice.type === "error"
                    ? "Hubo un problema"
                    : uploadNotice.type === "info"
                    ? "Información"
                    : "Operación Exitosa"}
                </p>
                <p className="text-xs sm:text-sm mt-0.5 opacity-90">{uploadNotice.message}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setUploadNotice(null)}
              className="text-xs font-semibold px-2 py-1 rounded hover:bg-black/5 transition cursor-pointer"
            >
              ✕ Cerrar
            </button>
          </div>
        </div>
      )}

      {/* Cuadrícula de 2 Tarjetas Principales */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* ======================================================== */}
        {/* TARJETA 1: CARGA DE ÓRDENES DESDE ARCHIVO PDF            */}
        {/* ======================================================== */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden flex flex-col justify-between">
          <div>
            {/* Header de la tarjeta */}
            <div className="border-b border-slate-100 bg-gradient-to-r from-emerald-50/60 to-white p-5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth="1.8"
                    stroke="currentColor"
                    className="size-5"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z"
                    />
                  </svg>
                </span>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Carga de Órdenes (PDF)</h2>
                  <p className="text-xs text-slate-500">
                    Procesamiento e importación directa de órdenes desde archivo PDF
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-100/70 px-2 py-0.5 rounded-md">
                Parser PDF
              </span>
            </div>

            {/* Contenido / Drop Zone */}
            <div className="p-5 space-y-4">
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => !busy && pdfInputRef.current?.click()}
                className={`relative border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-all ${
                  busy
                    ? "border-emerald-300 bg-emerald-50/40 cursor-wait"
                    : isDraggingPdf
                    ? "border-emerald-500 bg-emerald-50/80 scale-[1.01]"
                    : "border-slate-300 hover:border-emerald-400 hover:bg-slate-50/70"
                }`}
              >
                <input
                  ref={pdfInputRef}
                  type="file"
                  accept="application/pdf"
                  onChange={handlePdfChange}
                  disabled={busy}
                  className="hidden"
                  aria-label="Seleccionar archivo PDF de órdenes"
                />

                {busy ? (
                  <div className="flex flex-col items-center justify-center py-4 space-y-3">
                    <svg
                      className="size-10 animate-spin text-emerald-600"
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                    >
                      <circle
                        className="opacity-25"
                        cx="12"
                        cy="12"
                        r="10"
                        stroke="currentColor"
                        strokeWidth="4"
                      ></circle>
                      <path
                        className="opacity-75"
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8v8H4z"
                      ></path>
                    </svg>
                    <div>
                      <p className="text-sm font-bold text-emerald-900">
                        Procesando órdenes del documento PDF...
                      </p>
                      <p className="text-xs text-emerald-700 mt-0.5">
                        {pdfCount !== null && pdfCount > 0
                          ? `${pdfCount} órdenes detectadas hasta ahora...`
                          : "Leyendo páginas y extrayendo tareas..."}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-3 space-y-2">
                    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 shadow-xs">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        fill="none"
                        viewBox="0 0 24 24"
                        strokeWidth="1.7"
                        stroke="currentColor"
                        className="size-6"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5"
                        />
                      </svg>
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-slate-800">
                        Haz clic para seleccionar o arrastra tu archivo PDF
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Archivo de programación de órdenes (formato .pdf)
                      </p>
                    </div>
                    <button
                      type="button"
                      className="mt-2 btn btn-sm bg-emerald-600 hover:bg-emerald-700 text-white border-0 font-medium px-4 shadow-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        pdfInputRef.current?.click();
                      }}
                    >
                      Examinar archivo
                    </button>
                  </div>
                )}
              </div>

              {/* Resumen de la última carga si existe */}
              {lastPdfSummary && (
                <div className="rounded-lg bg-emerald-50/70 border border-emerald-200/80 p-3 text-xs text-emerald-900 flex items-center justify-between">
                  <div>
                    <span className="font-bold">Último procesamiento: </span>
                    <span>{lastPdfSummary.fileName}</span>
                    <span className="block text-[11px] text-emerald-700 mt-0.5">
                      {lastPdfSummary.count} orden(es) nueva(s) incorporadas
                      {lastPdfSummary.existingCount > 0
                        ? ` • ${lastPdfSummary.existingCount} ya existían en BD`
                        : ""}
                    </span>
                  </div>
                  <span className="text-[10px] text-emerald-600">
                    {new Date(lastPdfSummary.ts).toLocaleTimeString()}
                  </span>
                </div>
              )}

              {/* Guía informativa de funcionamiento */}
              <div className="rounded-lg bg-slate-50 border border-slate-200/80 p-3.5 space-y-1.5 text-xs text-slate-600">
                <p className="font-semibold text-slate-700 flex items-center gap-1.5">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="size-3.5 text-blue-600 shrink-0"
                  >
                    <path
                      fillRule="evenodd"
                      d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-7-4a1 1 0 1 1-2 0 1 1 0 0 1 2 0ZM9 9a.75.75 0 0 0 0 1.5h.253a.25.25 0 0 1 .244.304l-.459 2.066A1.75 1.75 0 0 0 10.747 15H11a.75.75 0 0 0 0-1.5h-.253a.25.25 0 0 1-.244-.304l.459-2.066A1.75 1.75 0 0 0 9.253 9H9Z"
                      clipRule="evenodd"
                    />
                  </svg>
                  Información sobre la importación
                </p>
                <ul className="list-disc list-inside space-y-1 pl-1 text-[11px] text-slate-500">
                  <li>El archivo PDF se lee íntegramente de manera local en el navegador.</li>
                  <li>Se extraen automáticamente máquina, tareas, horas estimadas y fechas.</li>
                  <li>
                    <strong>Sin duplicación:</strong> Las órdenes con códigos ya registrados se detectan y preservan sin sobrescribir el avance ni checklist de los mantenedores.
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>

        {/* ======================================================== */}
        {/* TARJETA 2: GESTIÓN DE COPIAS DE SEGURIDAD (BACKUPS)       */}
        {/* ======================================================== */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden flex flex-col justify-between">
          <div>
            {/* Header de la tarjeta */}
            <div className="border-b border-slate-100 bg-gradient-to-r from-indigo-50/60 to-white p-5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth="1.8"
                    stroke="currentColor"
                    className="size-5"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 5.625c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125m16.5 5.625c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125"
                    />
                  </svg>
                </span>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Respaldos de Base de Datos</h2>
                  <p className="text-xs text-slate-500">
                    Exportación e importación de copias de seguridad en formato JSON
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-100/70 px-2 py-0.5 rounded-md">
                JSON Backup
              </span>
            </div>

            {/* Contenido de Backup */}
            <div className="p-5 space-y-5">
              {/* Sección A: Descargar / Exportar Backup */}
              <div className="rounded-lg border border-slate-200 p-4 space-y-3 bg-slate-50/50">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    1. Generar y Descargar Respaldo
                  </h3>
                  <span className="text-[11px] text-slate-500">Exportar</span>
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="backup-scope"
                    className="block text-xs font-semibold text-slate-600"
                  >
                    Alcance del Respaldo:
                  </label>
                  <select
                    id="backup-scope"
                    className="select select-sm w-full bg-white border-slate-300 text-xs rounded-lg font-medium text-slate-800"
                    value={backupScope}
                    onChange={(e) => setBackupScope(e.target.value)}
                    disabled={backupExporting || backupImporting}
                  >
                    <option value="all">📦 Todo el Sistema (Usuarios y Órdenes)</option>
                    <option value="users">👤 Solo Usuarios y Credenciales</option>
                    <option value="orders">📋 Solo Órdenes de Mantenimiento</option>
                  </select>
                </div>

                <button
                  type="button"
                  className="w-full btn btn-sm bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg shadow-xs border-0 gap-2 cursor-pointer disabled:bg-indigo-300"
                  onClick={handleBackupExport}
                  disabled={backupExporting || backupImporting}
                >
                  {backupExporting ? (
                    <>
                      <svg
                        className="size-4 animate-spin"
                        xmlns="http://www.w3.org/2000/svg"
                        fill="none"
                        viewBox="0 0 24 24"
                      >
                        <circle
                          className="opacity-25"
                          cx="12"
                          cy="12"
                          r="10"
                          stroke="currentColor"
                          strokeWidth="4"
                        ></circle>
                        <path
                          className="opacity-75"
                          fill="currentColor"
                          d="M4 12a8 8 0 018-8v8H4z"
                        ></path>
                      </svg>
                      <span>Generando archivo de respaldo...</span>
                    </>
                  ) : (
                    <>
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        fill="none"
                        viewBox="0 0 24 24"
                        strokeWidth="2"
                        stroke="currentColor"
                        className="size-4"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3"
                        />
                      </svg>
                      <span>Descargar Copia de Seguridad (.json)</span>
                    </>
                  )}
                </button>

                {lastBackupSummary?.action === "export" && (
                  <div className="flex items-center justify-between text-xs text-indigo-900 bg-indigo-50/90 border border-indigo-200/80 rounded-lg p-2.5">
                    <span className="flex items-center gap-1.5">
                      <svg
                        className="size-4 text-emerald-600 shrink-0"
                        fill="none"
                        viewBox="0 0 24 24"
                        strokeWidth="2.5"
                        stroke="currentColor"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                      </svg>
                      <span>
                        Último respaldo: se respaldaron <strong>{lastBackupSummary.usersCount ?? 0}</strong> usuario(s) y <strong>{lastBackupSummary.ordersCount ?? 0}</strong> orden(es).
                      </span>
                    </span>
                    <span className="text-[10px] text-indigo-500 font-medium shrink-0 ml-2">
                      {new Date(lastBackupSummary.ts).toLocaleTimeString()}
                    </span>
                  </div>
                )}
              </div>

              {/* Sección B: Restaurar Backup */}
              <div className="rounded-lg border border-slate-200 p-4 space-y-3 bg-slate-50/50">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    2. Restaurar desde Respaldo
                  </h3>
                  <span className="text-[11px] text-amber-600 font-semibold">Importar</span>
                </div>

                <div className="rounded-md bg-amber-50 border border-amber-200/80 p-2.5 text-[11px] text-amber-800 leading-relaxed">
                  ⚠️ <strong>Atención:</strong> Al restaurar un respaldo se sincronizarán y sobrescribirán los datos existentes en la base de datos con los contenidos del archivo JSON seleccionado.
                </div>

                <div>
                  <input
                    key={backupInputKey}
                    ref={backupInputRef}
                    type="file"
                    accept="application/json"
                    onChange={handleBackupImport}
                    disabled={backupImporting}
                    className="hidden"
                    aria-label="Cargar archivo JSON de respaldo"
                  />
                  <button
                    type="button"
                    className="w-full btn btn-sm btn-outline border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold rounded-lg shadow-xs gap-2 cursor-pointer disabled:opacity-50"
                    onClick={() => backupInputRef.current?.click()}
                    disabled={backupImporting || backupExporting}
                  >
                    {backupImporting ? (
                      <>
                        <svg
                          className="size-4 animate-spin text-indigo-600"
                          xmlns="http://www.w3.org/2000/svg"
                          fill="none"
                          viewBox="0 0 24 24"
                        >
                          <circle
                            className="opacity-25"
                            cx="12"
                            cy="12"
                            r="10"
                            stroke="currentColor"
                            strokeWidth="4"
                          ></circle>
                          <path
                            className="opacity-75"
                            fill="currentColor"
                            d="M4 12a8 8 0 018-8v8H4z"
                          ></path>
                        </svg>
                        <span>Restaurando base de datos...</span>
                      </>
                    ) : (
                      <>
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          fill="none"
                          viewBox="0 0 24 24"
                          strokeWidth="2"
                          stroke="currentColor"
                          className="size-4 text-indigo-600"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5"
                          />
                        </svg>
                        <span>Seleccionar y Cargar Archivo de Respaldo (.json)</span>
                      </>
                    )}
                  </button>
                </div>

                {lastBackupSummary?.action === "import" && (
                  <div className="flex items-center justify-between text-xs text-emerald-950 bg-emerald-50/90 border border-emerald-200/80 rounded-lg p-2.5">
                    <span className="flex items-center gap-1.5">
                      <svg
                        className="size-4 text-emerald-600 shrink-0"
                        fill="none"
                        viewBox="0 0 24 24"
                        strokeWidth="2.5"
                        stroke="currentColor"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                      </svg>
                      <span>
                        Última restauración: se sincronizaron <strong>{lastBackupSummary.usersCount ?? 0}</strong> usuario(s) y <strong>{lastBackupSummary.ordersCount ?? 0}</strong> orden(es).
                      </span>
                    </span>
                    <span className="text-[10px] text-emerald-600 font-medium shrink-0 ml-2">
                      {new Date(lastBackupSummary.ts).toLocaleTimeString()}
                    </span>
                  </div>
                )}
              </div>

              {/* Resumen del último backup realizado */}
              {lastBackupSummary && (
                <div className="rounded-lg bg-indigo-50/70 border border-indigo-200/80 p-3.5 text-xs text-indigo-900 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold">
                        {lastBackupSummary.action === "export"
                          ? "Último backup exportado: "
                          : "Último backup restaurado: "}
                      </span>
                      <span className="font-mono text-[11px] text-slate-700 bg-white/90 px-1.5 py-0.5 rounded border border-indigo-100">
                        {lastBackupSummary.fileName}
                      </span>
                    </div>

                    {/* Conteo de usuarios y órdenes respaldados / restaurados */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1.5 font-semibold bg-white border border-indigo-200 text-indigo-900 px-2 py-0.5 rounded-md text-[11px] shadow-2xs">
                        <svg
                          className="size-3.5 text-indigo-600"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z"
                          />
                        </svg>
                        <span>
                          <strong>{lastBackupSummary.usersCount ?? lastBackupSummary.exportedUsers ?? lastBackupSummary.restoredUsers ?? 0}</strong> usuario(s)
                        </span>
                      </span>

                      <span className="inline-flex items-center gap-1.5 font-semibold bg-white border border-indigo-200 text-indigo-900 px-2 py-0.5 rounded-md text-[11px] shadow-2xs">
                        <svg
                          className="size-3.5 text-indigo-600"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 0 0 2.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 0 0-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75 2.25 2.25 0 0 0-.1-.664m-5.8 0A2.251 2.251 0 0 1 13.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25ZM6.75 12h.008v.008H6.75V12Zm0 3h.008v.008H6.75V15Zm0 3h.008v.008H6.75V18Z"
                          />
                        </svg>
                        <span>
                          <strong>{lastBackupSummary.ordersCount ?? lastBackupSummary.exportedOrders ?? lastBackupSummary.restoredOrders ?? 0}</strong> orden(es)
                        </span>
                      </span>

                      <span className="text-[11px] text-indigo-700 font-medium">
                        {lastBackupSummary.action === "export"
                          ? `respaldados (${
                              lastBackupSummary.scope === "all"
                                ? "Todo el Sistema"
                                : lastBackupSummary.scope === "users"
                                ? "Solo Usuarios"
                                : "Solo Órdenes"
                            })`
                          : "restaurados exitosamente"}
                      </span>
                    </div>
                  </div>

                  <span className="text-[10px] text-indigo-600 shrink-0 font-medium self-start sm:self-auto">
                    {new Date(lastBackupSummary.ts).toLocaleTimeString()}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ======================================================== */}
      {/* CUADRÍCULA INFERIOR: ACCIONES Y GESTIÓN DE ÓRDENES        */}
      {/* ======================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* ======================================================== */}
        {/* TARJETA 3: LIBERACIÓN MASIVA DE ÓRDENES ASIGNADAS         */}
        {/* ======================================================== */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden flex flex-col justify-between">
          <div>
            {/* Header de la tarjeta */}
            <div className="border-b border-slate-100 bg-gradient-to-r from-amber-50/70 via-orange-50/40 to-white p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 shadow-2xs">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth="1.8"
                    stroke="currentColor"
                    className="size-5"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M13.5 10.5V6.75a4.5 4.5 0 1 1 9 0v3.75M3.75 21.75h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H3.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z"
                    />
                  </svg>
                </span>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Liberar Órdenes Asignadas
                  </h2>
                  <p className="text-xs text-slate-500">
                    Desasigna y devuelve a estado pendiente (0) las órdenes asignadas en estado 0 o 1
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-semibold text-amber-800 bg-amber-100/80 px-2.5 py-1 rounded-md self-start sm:self-auto border border-amber-200/60">
                Control Operativo
              </span>
            </div>

            {/* Contenido de la tarjeta */}
            <div className="p-5 space-y-4">
              <div className="rounded-lg bg-slate-50 border border-slate-200/80 p-4 space-y-2 text-xs text-slate-600">
                <p className="font-semibold text-slate-800 flex items-center gap-1.5">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="size-4 text-amber-600 shrink-0"
                  >
                    <path
                      fillRule="evenodd"
                      d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 5a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 5Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
                      clipRule="evenodd"
                    />
                  </svg>
                  ¿Qué realiza esta operación?
                </p>
                <p className="text-[11.5px] text-slate-600 leading-relaxed">
                  Busca todas las órdenes que tienen un mantenedor o fecha asignada cuyo estado sea{" "}
                  <strong className="text-slate-800">0 (Pendiente)</strong> o{" "}
                  <strong className="text-slate-800">1 (En progreso / Asignada)</strong> y las libera:
                </p>
                <ul className="list-disc list-inside space-y-1 pl-1 text-[11px] text-slate-500">
                  <li>
                    Elimina la asignación del mantenedor y la fecha programada.
                  </li>
                  <li>
                    Restablece el estado de la orden a <strong className="text-slate-700">0 (Pendiente / Sin asignar)</strong>.
                  </li>
                  <li>
                    Registra trazabilidad con acción <strong className="text-slate-700">"liberada"</strong> en el historial.
                  </li>
                  <li>
                    <strong>Protección:</strong> Órdenes completadas (2), anuladas (3) y vencidas (4) no son modificadas.
                  </li>
                </ul>
              </div>

              {/* Tarjeta de Acción con Contador y Botón */}
              <div className="rounded-lg border border-amber-200/90 bg-gradient-to-b from-amber-50/50 to-orange-50/30 p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-amber-900">
                    Estado Actual
                  </span>
                  <button
                    type="button"
                    onClick={loadOrderCounts}
                    disabled={countingAssigned || releasing}
                    title="Actualizar conteo"
                    className="text-xs text-amber-700 hover:text-amber-900 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth="2"
                      stroke="currentColor"
                      className={`size-3.5 ${countingAssigned ? "animate-spin" : ""}`}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"
                      />
                    </svg>
                    <span>Actualizar</span>
                  </button>
                </div>

                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold text-amber-900">
                    {countingAssigned ? (
                      <span className="text-base text-slate-400 font-normal">Contando...</span>
                    ) : (
                      assignedOrdersCount ?? 0
                    )}
                  </span>
                  <span className="text-xs text-amber-800 font-medium">
                    orden(es) asignada(s) (estado 0 || 1)
                  </span>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={handleOpenReleaseModal}
                    disabled={releasing || countingAssigned}
                    className="w-full btn btn-sm bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg shadow-xs border-0 gap-2 cursor-pointer disabled:bg-amber-300"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth="2"
                      stroke="currentColor"
                      className="size-4"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M13.5 10.5V6.75a4.5 4.5 0 1 1 9 0v3.75M3.75 21.75h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H3.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z"
                      />
                    </svg>
                    <span>Liberar Órdenes Asignadas</span>
                  </button>
                </div>
              </div>

              {/* Resumen de la última liberación si existe */}
              {lastReleaseSummary && (
                <div className="rounded-lg bg-amber-50/70 border border-amber-200/80 p-3 text-xs text-amber-900 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <svg
                      className="size-4 text-emerald-600 shrink-0"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth="2.5"
                      stroke="currentColor"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                    </svg>
                    <span>
                      Última liberación: se liberaron <strong>{lastReleaseSummary.count ?? 0}</strong> orden(es)
                      {lastReleaseSummary.executedBy ? ` por ${lastReleaseSummary.executedBy}` : ""}.
                    </span>
                  </div>
                  <span className="text-[10px] text-amber-700">
                    {new Date(lastReleaseSummary.ts).toLocaleTimeString()}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ======================================================== */}
        {/* TARJETA 4: ELIMINACIÓN DE ÓRDENES SIN ASIGNAR             */}
        {/* ======================================================== */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden flex flex-col justify-between">
          <div>
            {/* Header de la tarjeta */}
            <div className="border-b border-slate-100 bg-gradient-to-r from-rose-50/70 via-red-50/40 to-white p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-rose-100 text-rose-700 shadow-2xs">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth="1.8"
                    stroke="currentColor"
                    className="size-5"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"
                    />
                  </svg>
                </span>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Eliminar Órdenes Sin Asignar
                  </h2>
                  <p className="text-xs text-slate-500">
                    Elimina de forma permanente de la base de datos todas las órdenes pendientes sin asignación
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-semibold text-rose-800 bg-rose-100/80 px-2.5 py-1 rounded-md self-start sm:self-auto border border-rose-200/60">
                Acción Crítica
              </span>
            </div>

            {/* Contenido de la tarjeta */}
            <div className="p-5 space-y-4">
              <div className="rounded-lg bg-slate-50 border border-slate-200/80 p-4 space-y-2 text-xs text-slate-600">
                <p className="font-semibold text-slate-800 flex items-center gap-1.5">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="size-4 text-rose-600 shrink-0"
                  >
                    <path
                      fillRule="evenodd"
                      d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 5a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 5Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
                      clipRule="evenodd"
                    />
                  </svg>
                  ¿Qué realiza esta operación?
                </p>
                <p className="text-[11.5px] text-slate-600 leading-relaxed">
                  Busca y elimina definitivamente de la base de datos todas las órdenes en{" "}
                  <strong className="text-slate-800">estado 0 (Pendiente)</strong> que <strong className="text-slate-800">no</strong> tienen ningún mantenedor asignado ni fecha asignada:
                </p>
                <ul className="list-disc list-inside space-y-1 pl-1 text-[11px] text-slate-500">
                  <li>
                    Elimina los registros correspondientes de la tabla de órdenes en Supabase y caché local.
                  </li>
                  <li>
                    <strong className="text-rose-700">Acción irreversible:</strong> Los registros no se podrán recuperar salvo restaurando un backup previo.
                  </li>
                  <li>
                    <strong className="text-emerald-700">Garantía de integridad:</strong> Órdenes asignadas, en progreso (1), completadas (2), anuladas (3) y vencidas (4) <strong className="text-slate-700">no</strong> serán eliminadas.
                  </li>
                </ul>
              </div>

              {/* Tarjeta de Acción con Contador y Botón */}
              <div className="rounded-lg border border-rose-200/90 bg-gradient-to-b from-rose-50/50 to-red-50/30 p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-rose-900">
                    Estado Actual
                  </span>
                  <button
                    type="button"
                    onClick={loadOrderCounts}
                    disabled={countingUnassigned || deletingUnassigned}
                    title="Actualizar conteo"
                    className="text-xs text-rose-700 hover:text-rose-900 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth="2"
                      stroke="currentColor"
                      className={`size-3.5 ${countingUnassigned ? "animate-spin" : ""}`}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"
                      />
                    </svg>
                    <span>Actualizar</span>
                  </button>
                </div>

                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold text-rose-900">
                    {countingUnassigned ? (
                      <span className="text-base text-slate-400 font-normal">Contando...</span>
                    ) : (
                      unassignedOrdersCount ?? 0
                    )}
                  </span>
                  <span className="text-xs text-rose-800 font-medium">
                    orden(es) sin asignar (estado 0)
                  </span>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={handleOpenDeleteModal}
                    disabled={deletingUnassigned || countingUnassigned}
                    className="w-full btn btn-sm bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg shadow-xs border-0 gap-2 cursor-pointer disabled:bg-rose-300"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth="2"
                      stroke="currentColor"
                      className="size-4"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"
                      />
                    </svg>
                    <span>Eliminar Órdenes Sin Asignar</span>
                  </button>
                </div>
              </div>

              {/* Resumen de la última eliminación si existe */}
              {lastDeleteSummary && (
                <div className="rounded-lg bg-rose-50/70 border border-rose-200/80 p-3 text-xs text-rose-900 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <svg
                      className="size-4 text-rose-600 shrink-0"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth="2.5"
                      stroke="currentColor"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                    </svg>
                    <span>
                      Última eliminación: se eliminaron <strong>{lastDeleteSummary.count ?? 0}</strong> orden(es)
                      {lastDeleteSummary.executedBy ? ` por ${lastDeleteSummary.executedBy}` : ""}.
                    </span>
                  </div>
                  <span className="text-[10px] text-rose-700">
                    {new Date(lastDeleteSummary.ts).toLocaleTimeString()}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Modal de Confirmación para Liberar Órdenes */}
      {showConfirmReleaseModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Header del Modal */}
            <div className="bg-gradient-to-r from-amber-50 to-orange-50 border-b border-amber-100 p-5 flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 shadow-2xs">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth="2"
                  stroke="currentColor"
                  className="size-5"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z"
                  />
                </svg>
              </span>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  ¿Confirmas liberar todas las órdenes asignadas?
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Esta acción requiere confirmación administrativa obligatoria.
                </p>
              </div>
            </div>

            {/* Cuerpo del Modal */}
            <div className="p-5 space-y-4 text-xs text-slate-600">
              <div className="rounded-xl bg-amber-50 border border-amber-200/90 p-3.5 space-y-2">
                <p className="font-semibold text-amber-900 text-xs">
                  Al confirmar esta acción:
                </p>
                <ul className="list-disc list-inside space-y-1 text-[11px] text-amber-800">
                  <li>
                    Se liberarán todas las órdenes en <strong>estado 0 o 1</strong> que estén asignadas a cualquier mantenedor.
                  </li>
                  <li>
                    Se limpiará el mantenedor asignado y la fecha programada.
                  </li>
                  <li>
                    Las órdenes volverán al estado <strong>0 (Pendiente / Sin asignar)</strong>.
                  </li>
                  <li>
                    Las órdenes completadas (2), anuladas (3) o vencidas (4) <strong>no</strong> serán afectadas.
                  </li>
                </ul>
              </div>

              <div className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs">
                <span className="font-medium text-slate-700">Órdenes detectadas a liberar:</span>
                <span className="font-bold text-slate-900 text-sm">
                  {countingAssigned ? (
                    <span className="text-slate-400 font-normal">Contando...</span>
                  ) : (
                    `${assignedOrdersCount ?? 0} orden(es)`
                  )}
                </span>
              </div>
            </div>

            {/* Footer del Modal */}
            <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 bg-slate-50/70 p-4">
              <button
                type="button"
                onClick={() => setShowConfirmReleaseModal(false)}
                disabled={releasing}
                className="btn btn-sm btn-ghost text-slate-600 hover:bg-slate-200/70 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleExecuteRelease}
                disabled={releasing || (assignedOrdersCount === 0 && !countingAssigned)}
                className="btn btn-sm bg-amber-600 hover:bg-amber-700 text-white border-0 font-bold gap-1.5 shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {releasing ? (
                  <>
                    <svg
                      className="size-4 animate-spin text-white"
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                    >
                      <circle
                        className="opacity-25"
                        cx="12"
                        cy="12"
                        r="10"
                        stroke="currentColor"
                        strokeWidth="4"
                      ></circle>
                      <path
                        className="opacity-75"
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8v8H4z"
                      ></path>
                    </svg>
                    <span>Liberando órdenes...</span>
                  </>
                ) : (
                  <>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth="2"
                      stroke="currentColor"
                      className="size-4"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                    </svg>
                    <span>Sí, Liberar Órdenes</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmación para Eliminar Órdenes Sin Asignar */}
      {showConfirmDeleteModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Header del Modal */}
            <div className="bg-gradient-to-r from-rose-50 to-red-50 border-b border-rose-100 p-5 flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700 shadow-2xs">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth="2"
                  stroke="currentColor"
                  className="size-5"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"
                  />
                </svg>
              </span>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  ¿Confirmas eliminar todas las órdenes sin asignar?
                </h3>
                <p className="text-xs text-rose-700 font-medium mt-0.5">
                  Esta acción es destructiva e irreversible.
                </p>
              </div>
            </div>

            {/* Cuerpo del Modal */}
            <div className="p-5 space-y-4 text-xs text-slate-600">
              <div className="rounded-xl bg-rose-50 border border-rose-200/90 p-3.5 space-y-2">
                <p className="font-semibold text-rose-900 text-xs">
                  ⚠️ Atención: Los registros se eliminarán definitivamente
                </p>
                <ul className="list-disc list-inside space-y-1 text-[11px] text-rose-800">
                  <li>
                    Se eliminarán de la base de datos todas las órdenes en <strong>estado 0 (Pendiente)</strong> que no tengan ningún mantenedor asignado.
                  </li>
                  <li>
                    Esta acción <strong>no se puede deshacer</strong>.
                  </li>
                  <li>
                    Las órdenes con mantenedor asignado, en progreso (1), completadas (2), anuladas (3) o vencidas (4) <strong>no</strong> serán eliminadas.
                  </li>
                </ul>
              </div>

              <div className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs">
                <span className="font-medium text-slate-700">Órdenes detectadas a eliminar:</span>
                <span className="font-bold text-rose-700 text-sm">
                  {countingUnassigned ? (
                    <span className="text-slate-400 font-normal">Contando...</span>
                  ) : (
                    `${unassignedOrdersCount ?? 0} orden(es)`
                  )}
                </span>
              </div>
            </div>

            {/* Footer del Modal */}
            <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 bg-slate-50/70 p-4">
              <button
                type="button"
                onClick={() => setShowConfirmDeleteModal(false)}
                disabled={deletingUnassigned}
                className="btn btn-sm btn-ghost text-slate-600 hover:bg-slate-200/70 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleExecuteDeleteUnassigned}
                disabled={deletingUnassigned || (unassignedOrdersCount === 0 && !countingUnassigned)}
                className="btn btn-sm bg-rose-600 hover:bg-rose-700 text-white border-0 font-bold gap-1.5 shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {deletingUnassigned ? (
                  <>
                    <svg
                      className="size-4 animate-spin text-white"
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                    >
                      <circle
                        className="opacity-25"
                        cx="12"
                        cy="12"
                        r="10"
                        stroke="currentColor"
                        strokeWidth="4"
                      ></circle>
                      <path
                        className="opacity-75"
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8v8H4z"
                      ></path>
                    </svg>
                    <span>Eliminando órdenes...</span>
                  </>
                ) : (
                  <>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth="2"
                      stroke="currentColor"
                      className="size-4"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"
                      />
                    </svg>
                    <span>Sí, Eliminar Órdenes</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
