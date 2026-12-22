/**
 * Módulo de Planificación de Mantenimiento - SIGEM
 * 
 * Layout de 12 columnas:
 * - Fila 1: Selector Año+Semana (2 cols) | Calendario 5 días con día seleccionado al centro (10 cols)
 * - Fila 2: Filtro Especialidad (2 cols) | Día seleccionado (8 cols) | Botón Planificar (1 col) | Botón Inicio/Fin (1 col)
 * - Filas 3-7: Segmento Horario (2 cols) | Segregación Máquinas 1..N (8 cols) | Métricas generales y desglose (2 cols)
 * 
 * Pop-up de Planificación:
 * Implementa AssignOrden (component_assignOrden.jsx).
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useAuth } from "@/Context/AuthContext";
import { listOrdersPlanificado, listUsers } from "@/utils/APIdb";
import {
    MACHINES,
    SERVICES,
    parseMachineCode,
    getOrderUnidad,
    matchesMachine,
    getISOWeekAndYear,
    parseAnyOrderDate,
    extractOrderWeekInfo,
} from "@/utils/orderFilters";
import {
    formatChileISODate,
    startOfChileDay,
    addChileDays,
    formatChileDate,
    parseChileDateString,
} from "@/utils/timezone";
import AssignOrden from "@/components/supervisor/component_assignOrden";
import { downloadDailyReportPdf } from "@/components/DailyReportPDF";

// ==========================================
// Constantes de Dominio y Configuración
// ==========================================

const SPECIALITY_CONFIG = {
    1: {
        id: 1,
        name: "Eléctrico",
        shortName: "ELÉC",
        badge: "bg-amber-100 text-amber-800 border-amber-300",
        barColor: "bg-amber-500",
    },
    2: {
        id: 2,
        name: "Mecánico",
        shortName: "MEC",
        badge: "bg-blue-100 text-blue-800 border-blue-300",
        barColor: "bg-blue-600",
    },
    3: {
        id: 3,
        name: "Autónomo",
        shortName: "AUT",
        badge: "bg-emerald-100 text-emerald-800 border-emerald-300",
        barColor: "bg-emerald-600",
    },
};

const FALLBACK_PALETTES = [
    { badge: "bg-amber-100 text-amber-800 border-amber-300", barColor: "bg-amber-500" },
    { badge: "bg-blue-100 text-blue-800 border-blue-300", barColor: "bg-blue-600" },
    { badge: "bg-emerald-100 text-emerald-800 border-emerald-300", barColor: "bg-emerald-600" },
    { badge: "bg-purple-100 text-purple-800 border-purple-300", barColor: "bg-purple-600" },
    { badge: "bg-rose-100 text-rose-800 border-rose-300", barColor: "bg-rose-600" },
    { badge: "bg-indigo-100 text-indigo-800 border-indigo-300", barColor: "bg-indigo-600" },
    { badge: "bg-teal-100 text-teal-800 border-teal-300", barColor: "bg-teal-600" },
    { badge: "bg-cyan-100 text-cyan-800 border-cyan-300", barColor: "bg-cyan-600" },
];

const getSpecialityConfig = (specId) => {
    if (specId === undefined || specId === null || specId === "") return null;
    const num = Number(specId);
    if (SPECIALITY_CONFIG[num]) return SPECIALITY_CONFIG[num];
    const palette = Number.isFinite(num) && num > 0
        ? FALLBACK_PALETTES[(num - 1) % FALLBACK_PALETTES.length]
        : FALLBACK_PALETTES[0];
    return {
        id: num,
        name: `Especialidad ${specId}`,
        shortName: `Esp ${specId}`,
        ...palette,
    };
};

/**
 * Parsea de forma robusta cualquier valor de fecha/hora retornando el objeto Date y si incluye hora explícita
 */
const parseDateWithTime = (val) => {
    if (!val) return { date: null, hasTime: false };
    if (val instanceof Date) {
        return { date: val, hasTime: !isNaN(val.getTime()) };
    }
    if (typeof val === "number") {
        const d = new Date(val);
        return { date: !isNaN(d.getTime()) ? d : null, hasTime: true };
    }
    if (typeof val !== "string") return { date: null, hasTime: false };
    const trimmed = val.trim();
    if (!trimmed) return { date: null, hasTime: false };

    const hasTime = /\b\d{1,2}:\d{2}/.test(trimmed) || trimmed.includes("T");

    // Si tiene indicador de zona horaria o ISO completo con T
    if (trimmed.includes("T") || trimmed.includes("Z") || /[+-]\d{2}:?\d{2}$/.test(trimmed)) {
        const direct = new Date(trimmed);
        if (!isNaN(direct.getTime())) {
            return { date: direct, hasTime: true };
        }
    }

    // Match ISO: YYYY-MM-DD[T ]HH:mm[:ss]
    const isoWithTimeMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (isoWithTimeMatch) {
        const y = Number(isoWithTimeMatch[1]);
        const mon = Number(isoWithTimeMatch[2]) - 1;
        const d = Number(isoWithTimeMatch[3]);
        const h = Number(isoWithTimeMatch[4]);
        const min = Number(isoWithTimeMatch[5]);
        const sec = Number(isoWithTimeMatch[6] || 0);
        const dt = new Date(y, mon, d, h, min, sec);
        if (!isNaN(dt.getTime())) return { date: dt, hasTime: true };
    }

    // Match DD/MM/YYYY[T ]HH:mm[:ss]
    const ddmmyyyyTimeMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (ddmmyyyyTimeMatch) {
        const d = Number(ddmmyyyyTimeMatch[1]);
        const mon = Number(ddmmyyyyTimeMatch[2]) - 1;
        let y = Number(ddmmyyyyTimeMatch[3]);
        if (y < 100) y += 2000;
        const h = Number(ddmmyyyyTimeMatch[4]);
        const min = Number(ddmmyyyyTimeMatch[5]);
        const sec = Number(ddmmyyyyTimeMatch[6] || 0);
        const dt = new Date(y, mon, d, h, min, sec);
        if (!isNaN(dt.getTime())) return { date: dt, hasTime: true };
    }

    const direct = new Date(trimmed);
    if (!isNaN(direct.getTime())) {
        return { date: direct, hasTime };
    }

    const chile = parseChileDateString ? parseChileDateString(trimmed) : null;
    if (chile && !isNaN(chile.getTime())) {
        return { date: chile, hasTime };
    }

    const fallback = parseAnyOrderDate(trimmed);
    if (fallback && !isNaN(fallback.getTime())) {
        return { date: fallback, hasTime: false };
    }

    return { date: null, hasTime: false };
};

/**
 * Formatea la hora en formato 24h (HH:mm) para Chile
 */
const formatClockTime = (dateObj) => {
    if (!dateObj || !(dateObj instanceof Date) || isNaN(dateObj.getTime())) return "--:--";
    try {
        return new Intl.DateTimeFormat("es-CL", {
            timeZone: "America/Santiago",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
        }).format(dateObj);
    } catch {
        const h = String(dateObj.getHours()).padStart(2, "0");
        const m = String(dateObj.getMinutes()).padStart(2, "0");
        return `${h}:${m}`;
    }
};

/**
 * Extrae toda la metadata cronológica de una orden para el día seleccionado
 */
const extractOrderTimelineData = (order, targetIsoDate, t0Date) => {
    const status = Number(order?.info?.status ?? order?.status);
    const estHours = getOrderHours(order);
    const realHours = getOrderRealHours(order);
    const isReprog = isOrderReprogrammed(order, targetIsoDate);
    const asigInfo = getOrderAssignmentInfo(order, targetIsoDate);
    const speciality = getOrderSpeciality(order);
    const unidad = getOrderUnidad(order);
    const parsedUnit = parseMachineCode(unidad);
    const machineCode = parsedUnit.machineName || parsedUnit.machineCode || "OTRO";
    const machineName = MACHINES[machineCode] || SERVICES[machineCode] || machineCode;

    let start = null;
    let end = null;
    let hasExactStartTime = false;
    let hasExactEndTime = false;

    // 1. Fecha inicio directa
    const rawStart = order?.info?.fecha_inicio || order?.info?.["Fecha Inicio"] || order?.info?.["F inicial"];
    if (rawStart) {
        const p = parseDateWithTime(rawStart);
        if (p.date) {
            start = p.date;
            hasExactStartTime = p.hasTime;
        }
    }

    // 2. Fecha fin directa
    const rawEnd = order?.info?.fecha_fin || order?.info?.["F Real Ejecucion"] || order?.info?.["Fecha Real Ejecucion"] || order?.fecha_fin;
    if (rawEnd) {
        const p = parseDateWithTime(rawEnd);
        if (p.date) {
            end = p.date;
            hasExactEndTime = p.hasTime;
        }
    }

    // 3. Revisar subtareas en tasks.data
    const tasks = Array.isArray(order?.tasks?.data) ? order.tasks.data : [];
    tasks.forEach((t) => {
        const tStartRaw = t?.fecha_inicio || t?.accepted_at || t?.start_task;
        if (tStartRaw) {
            const p = parseDateWithTime(tStartRaw);
            if (p.date) {
                if (!start || p.date < start) {
                    start = p.date;
                    hasExactStartTime = p.hasTime;
                }
            }
        }
        const tEndRaw = t?.fecha_fin || t?.completed_at || t?.end_task || t?.date_completed;
        if (tEndRaw) {
            const p = parseDateWithTime(tEndRaw);
            if (p.date) {
                if (!end || p.date > end) {
                    end = p.date;
                    hasExactEndTime = p.hasTime;
                }
            }
        }
    });

    // 4. Si hay fecha fin y horas reales, calcular inicio
    if (!start && end && realHours > 0) {
        start = new Date(end.getTime() - realHours * 3600000);
        hasExactStartTime = hasExactEndTime;
    }

    // 5. Asignación directa como fallback
    if (!start && asigInfo?.entry) {
        const rawAsig = asigInfo.entry.fecha_asignacion || asigInfo.entry.timestamp;
        if (rawAsig) {
            const p = parseDateWithTime(rawAsig);
            if (p.date) {
                start = p.date;
                hasExactStartTime = p.hasTime;
            }
        }
    }

    // 6. Si hay inicio pero no fin, inferir fin usando horas estimadas o reales
    if (start && !end) {
        const durationHours = realHours > 0 ? realHours : (estHours > 0 ? estHours : 1);
        end = new Date(start.getTime() + durationHours * 3600000);
    }

    // 7. Horas relativas desde T0 (si existe T0)
    let relativeStr = null;
    if (start && t0Date) {
        const diffMinutes = Math.round((start.getTime() - t0Date.getTime()) / 60000);
        const sign = diffMinutes < 0 ? "-" : "+";
        const abs = Math.abs(diffMinutes);
        const hh = String(Math.floor(abs / 60)).padStart(2, "0");
        const mm = String(abs % 60).padStart(2, "0");
        relativeStr = `T${sign}${hh}:${mm}`;
    }

    const clockStart = hasExactStartTime && start ? formatClockTime(start) : null;
    const clockEnd = hasExactEndTime && end ? formatClockTime(end) : null;

    let deviationHours = null;
    if (realHours > 0 && estHours > 0) {
        deviationHours = Math.round((realHours - estHours) * 10) / 10;
    }

    return {
        order,
        code: order.code,
        status,
        isReprogrammed: isReprog,
        speciality,
        unidad,
        machineCode,
        machineName,
        machineDesc: parsedUnit.machineDesc || unidad,
        maintainerCode: asigInfo.code,
        maintainerName: asigInfo.name || (asigInfo.code ? `Mantenedor #${asigInfo.code}` : "Sin Asignar"),
        assignedByName: asigInfo.assignedByName,
        description: order?.info?.Descripcion || order?.info?.descripcion || "Sin descripción",
        estHours,
        realHours,
        deviationHours,
        startTime: start,
        endTime: end,
        hasExactStartTime,
        hasExactEndTime,
        clockStart,
        clockEnd,
        relativeStr,
        tasks,
        motivoReprogramacion: asigInfo.entry?.motivo || order?.info?.motivo || null,
        obsAnulada: order?.info?.obs_anulada || null,
    };
};



/**
 * Calcula de forma robusta las horas estimadas de una orden
 */
const getOrderHours = (order) => {
    const direct =
        order?.tasks?.h_estimadas ??
        order?.info?.h_estimadas ??
        order?.info?.["Hs Estim"];
    const num = parseFloat(direct);
    if (!isNaN(num) && num > 0) return num;

    if (Array.isArray(order?.tasks?.data)) {
        const sum = order.tasks.data.reduce((acc, t) => {
            const h = parseFloat(t?.["Hs Estim"] ?? t?.h_estimadas ?? 0);
            return acc + (!isNaN(h) ? h : 0);
        }, 0);
        return Math.round(sum * 10) / 10;
    }
    return 0;
};

/**
 * Extrae horas reales de ejecución de una orden individual completada.
 * Se calcula como el delta entre la primera info.fecha_inicio (correspondiente al mismo día)
 * y la última info.fecha_fin (correspondiente al mismo día).
 */
const getOrderRealHours = (order) => {
    if (!order) return 0;

    // Solo órdenes completadas (status === 2)
    const statusRaw = order?.info?.status ?? order?.status;
    if (statusRaw !== undefined && statusRaw !== null && statusRaw !== "") {
        const status = Number(statusRaw);
        if (status !== 2) return 0;
    }

    const starts = [];
    const ends = [];

    // 1. Fecha inicio de order.info
    const rawStart =
        order?.info?.fecha_inicio ||
        order?.info?.["Fecha Inicio"] ||
        order?.info?.["F inicial"] ||
        order?.info?.["F_inicial"];
    if (rawStart) {
        const p = parseDateWithTime(rawStart);
        if (p.hasTime && p.date && !isNaN(p.date.getTime())) {
            starts.push(p.date);
        }
    }

    // 2. Fecha fin de order.info
    const rawEnd =
        order?.info?.fecha_fin ||
        order?.info?.["F Real Ejecucion"] ||
        order?.info?.["F_Real_Ejecucion"] ||
        order?.info?.["F Real"] ||
        order?.info?.["Fecha Real Ejecucion"] ||
        order?.fecha_fin;
    if (rawEnd) {
        const p = parseDateWithTime(rawEnd);
        if (p.hasTime && p.date && !isNaN(p.date.getTime())) {
            ends.push(p.date);
        }
    }

    // 3. Subtareas en tasks.data
    const tasks = Array.isArray(order?.tasks?.data) ? order.tasks.data : [];
    tasks.forEach((t) => {
        const tStartRaw = t?.fecha_inicio || t?.accepted_at || t?.start_task;
        if (tStartRaw) {
            const p = parseDateWithTime(tStartRaw);
            if (p.hasTime && p.date && !isNaN(p.date.getTime())) {
                starts.push(p.date);
            }
        }
        const tEndRaw = t?.fecha_fin || t?.completed_at || t?.end_task || t?.date_completed;
        if (tEndRaw) {
            const p = parseDateWithTime(tEndRaw);
            if (p.hasTime && p.date && !isNaN(p.date.getTime())) {
                ends.push(p.date);
            }
        }
    });

    // 4. Calcular delta entre primer inicio y último fin correspondientes al mismo día
    if (starts.length > 0 && ends.length > 0) {
        const startsByDay = {};
        starts.forEach((d) => {
            const dayIso = formatChileISODate(d);
            if (!startsByDay[dayIso]) startsByDay[dayIso] = [];
            startsByDay[dayIso].push(d);
        });

        const endsByDay = {};
        ends.forEach((d) => {
            const dayIso = formatChileISODate(d);
            if (!endsByDay[dayIso]) endsByDay[dayIso] = [];
            endsByDay[dayIso].push(d);
        });

        // Encontrar los días donde coinciden inicio y fin
        const matchingDays = Object.keys(endsByDay).filter((dayIso) => startsByDay[dayIso]);
        if (matchingDays.length > 0) {
            matchingDays.sort();
            const targetDay = matchingDays[matchingDays.length - 1];
            const dayStarts = startsByDay[targetDay];
            const dayEnds = endsByDay[targetDay];

            const minStart = Math.min(...dayStarts.map((d) => d.getTime()));
            const maxEnd = Math.max(...dayEnds.map((d) => d.getTime()));

            if (maxEnd > minStart) {
                const deltaH = (maxEnd - minStart) / 3600000;
                return Math.round(deltaH * 10) / 10;
            }
        }
    }

    // 5. Fallback a hs_reales si no se pudo calcular el delta de marcas con hora
    const rawHs = order?.info?.hs_reales;
    if (rawHs !== undefined && rawHs !== null && rawHs !== "") {
        const val = parseFloat(String(rawHs).replace(",", "."));
        if (!isNaN(val) && val > 0) return Math.round(val * 10) / 10;
    }

    return 0;
};

/**
 * Obtiene el listado de asignaciones de una orden.
 * Prioriza por defecto order.info.historial_asignaciones, y luego order.info.asignaciones si existe.
 */
const getOrderAssignments = (order) => {
    if (Array.isArray(order?.info?.historial_asignaciones) && order.info.historial_asignaciones.length > 0) {
        return order.info.historial_asignaciones;
    }
    if (Array.isArray(order?.info?.asignaciones) && order.info.asignaciones.length > 0) {
        return order.info.asignaciones;
    }
    return [];
};

/**
 * Parsea un string de fecha ISO (ej: "2026-10-14T09:17:54.764-03:00" o "2026-10-14") a formato YYYY-MM-DD
 */
const parseISODateString = (val) => {
    if (!val) return null;
    if (typeof val === "string") {
        const m = val.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
        if (m) {
            const y = m[1];
            const month = m[2].padStart(2, "0");
            const day = m[3].padStart(2, "0");
            return `${y}-${month}-${day}`;
        }
        const m2 = val.trim().match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
        if (m2) {
            let y = Number(m2[3]);
            if (y < 100) y += 2000;
            const month = m2[2].padStart(2, "0");
            const day = m2[1].padStart(2, "0");
            return `${y}-${month}-${day}`;
        }
    }
    const d = val instanceof Date ? val : parseAnyOrderDate(val);
    if (d && !isNaN(d.getTime())) {
        return formatChileISODate(d);
    }
    return null;
};

/**
 * Obtiene la información de asignación activa o correspondiente a una fecha ISO.
 * - Prioriza por defecto historial_asignaciones / asignaciones si existen.
 * - Si no existen, utiliza por defecto order.info.fecha_fin (ej: "2026-10-14T09:17:54.764-03:00").
 */
const getOrderAssignmentInfo = (order, targetIsoDate = null) => {
    const assignments = getOrderAssignments(order);

    if (assignments.length > 0) {
        let entry = null;
        if (targetIsoDate) {
            for (let i = assignments.length - 1; i >= 0; i--) {
                const item = assignments[i];
                const raw = item?.fecha_asignacion || item?.timestamp;
                const itemIso = parseISODateString(raw);
                if (itemIso === targetIsoDate) {
                    entry = item;
                    break;
                }
            }
        }

        if (!entry) {
            entry = assignments[assignments.length - 1];
        }

        const raw = entry?.fecha_asignacion || entry?.timestamp;
        const dateObj = (typeof raw === "string" && (raw.includes("T") || raw.includes("Z")))
            ? new Date(raw)
            : parseAnyOrderDate(raw);
        const iso = parseISODateString(raw) || (dateObj ? formatChileISODate(dateObj) : null);
        const code = entry?.asignado_a_code ?? null;
        const name = entry?.asignado_a_name ?? (code ? `Mantenedor #${code}` : null);

        return {
            code,
            name,
            assignedByCode: entry?.asignado_por_code ?? null,
            assignedByName: entry?.asignado_por_name ?? null,
            date: dateObj,
            iso,
            entry,
            fromHistory: true,
        };
    }

    const mCode = order?.info?.asignado_a_code ?? null;
    const mName = order?.info?.asignado_a_name ?? (mCode ? `Mantenedor #${mCode}` : null);
    const status = Number(order?.info?.status ?? order?.status);

    let dateObj = null;
    let iso = null;

    if (status === 4) {
        // Para órdenes "No Realizadas" (estado 4):
        // La fecha es la fecha de asignación; si no tiene fecha de asignación, se usa "F inicial"
        const fAsig = order?.info?.Fecha_Asignada || order?.info?.fecha_asignacion;
        const fIni =
            order?.info?.["F inicial"] ??
            order?.info?.["F_inicial"] ??
            order?.info?.["Fecha Inicio"] ??
            order?.info?.fecha_inicio;
        const targetRaw = fAsig || fIni;
        if (targetRaw) {
            iso = parseISODateString(targetRaw);
            dateObj = parseAnyOrderDate(targetRaw);
            if (!iso && dateObj && !isNaN(dateObj.getTime())) {
                iso = formatChileISODate(dateObj);
            }
        }
    } else {
        // Para los demás estados: si historial_asignaciones y asignaciones no existen, usar info.fecha_fin
        const rawFin =
            order?.info?.fecha_fin ??
            order?.fecha_fin ??
            order?.info?.["F Real Ejecucion"] ??
            order?.info?.["Fecha Real Ejecucion"];

        if (rawFin) {
            iso = parseISODateString(rawFin);
            dateObj = (typeof rawFin === "string" && (rawFin.includes("T") || rawFin.includes("Z")))
                ? new Date(rawFin)
                : parseAnyOrderDate(rawFin);
            if (!iso && dateObj && !isNaN(dateObj.getTime())) {
                iso = formatChileISODate(dateObj);
            }
        } else {
            const fAsig = order?.info?.Fecha_Asignada || order?.info?.fecha_asignacion;
            dateObj = fAsig ? parseAnyOrderDate(fAsig) : null;
            iso = dateObj ? formatChileISODate(dateObj) : null;
        }
    }

    return {
        code: mCode,
        name: mName,
        assignedByCode: order?.info?.asignado_por_code ?? null,
        assignedByName: order?.info?.asignado_por_name ?? null,
        date: dateObj,
        iso,
        entry: null,
        fromHistory: false,
    };
};

/**
 * Obtiene la fecha objetivo en formato ISO (YYYY-MM-DD) de una orden.
 * - Si la orden está en estado 4 ("No Realizada"):
 *   El porcentaje/conteo se suma para su fecha de asignación; si no tiene fecha de asignación,
 *   se suma a la fecha de "F inicial".
 * - Para los demás estados:
 *   1. Si existen order.info.historial_asignaciones o order.info.asignaciones, utiliza la fecha de asignación.
 *   2. Si no existen, utiliza por defecto order.info.fecha_fin (ej: "2026-10-14T09:17:54.764-03:00").
 *   3. Fallbacks secundarios en caso de no existir fecha_fin.
 */
const getOrderTargetISODate = (order) => {
    const status = Number(order?.info?.status ?? order?.status);

    // Caso de orden "No Realizada" (estado 4):
    // El % se suma para la fecha de asignación, si no tiene fecha de asignación, a "F inicial"
    if (status === 4) {
        const assignments = getOrderAssignments(order);
        if (assignments.length > 0) {
            const asigInfo = getOrderAssignmentInfo(order);
            if (asigInfo.iso) return asigInfo.iso;
        }

        const fAsig = order?.info?.Fecha_Asignada || order?.info?.fecha_asignacion;
        if (fAsig) {
            const iso = parseISODateString(fAsig);
            if (iso) return iso;
            const d = parseAnyOrderDate(fAsig);
            if (d) return formatChileISODate(d);
        }

        const fIni =
            order?.info?.["F inicial"] ??
            order?.info?.["F_inicial"] ??
            order?.info?.["Fecha Inicio"] ??
            order?.info?.fecha_inicio;
        if (fIni) {
            const iso = parseISODateString(fIni);
            if (iso) return iso;
            const d = parseAnyOrderDate(fIni);
            if (d) return formatChileISODate(d);
        }

        return null;
    }

    // Para los demás estados:
    const assignments = getOrderAssignments(order);
    if (assignments.length > 0) {
        const asigInfo = getOrderAssignmentInfo(order);
        if (asigInfo.iso) {
            return asigInfo.iso;
        }
    }

    // Si no existen historial_asignaciones ni asignaciones, usar info.fecha_fin
    const rawFin =
        order?.info?.fecha_fin ??
        order?.fecha_fin ??
        order?.info?.["F Real Ejecucion"] ??
        order?.info?.["Fecha Real Ejecucion"];

    if (rawFin) {
        const iso = parseISODateString(rawFin);
        if (iso) return iso;
        const d = (typeof rawFin === "string" && (rawFin.includes("T") || rawFin.includes("Z")))
            ? new Date(rawFin)
            : parseAnyOrderDate(rawFin);
        if (d && !isNaN(d.getTime())) return formatChileISODate(d);
    }

    // Fallbacks secundarios si no existe fecha_fin
    const fAsig = order?.info?.Fecha_Asignada || order?.info?.fecha_asignacion;
    if (fAsig) {
        const d = parseAnyOrderDate(fAsig);
        if (d) return formatChileISODate(d);
    }

    const fIni = order?.info?.fecha_inicio || order?.info?.["F inicial"] || order?.info?.["Fecha Inicio"];
    if (fIni) {
        const d = parseAnyOrderDate(fIni);
        if (d) return formatChileISODate(d);
    }

    return null;
};

/**
 * Evalúa si una orden coincide con una fecha ISO (YYYY-MM-DD).
 * Verifica si alguna asignación en historial_asignaciones / asignaciones coincide con esa fecha,
 * o si la fecha objetivo principal de la orden coincide.
 */
const orderMatchesDate = (order, targetIso) => {
    if (!targetIso) return false;
    const assignments = getOrderAssignments(order);
    if (assignments.length > 0) {
        const hasMatch = assignments.some((a) => {
            const raw = a?.fecha_asignacion || a?.timestamp;
            const iso = parseISODateString(raw);
            if (iso && iso === targetIso) return true;
            const d = parseAnyOrderDate(raw);
            return d && formatChileISODate(d) === targetIso;
        });
        if (hasMatch) return true;
    }
    return getOrderTargetISODate(order) === targetIso;
};

/**
 * Obtiene todas las semanas { week, year, key } a las que pertenece una orden
 * evaluando historial_asignaciones / asignaciones, fecha_fin y extractOrderWeekInfo.
 */
const getOrderWeeks = (order) => {
    const weeks = [];
    const seen = new Set();

    const addDate = (d) => {
        if (!d) return;
        let parsed = null;
        if (d instanceof Date && !isNaN(d.getTime())) {
            parsed = d;
        } else if (typeof d === "string") {
            const trimmed = d.trim();
            if (trimmed.includes("T") || trimmed.includes("Z")) {
                const temp = new Date(trimmed);
                if (!isNaN(temp.getTime())) parsed = temp;
            }
            if (!parsed) parsed = parseAnyOrderDate(trimmed);
        }
        if (parsed) {
            const w = getISOWeekAndYear(parsed);
            if (w && Number.isFinite(w.week) && Number.isFinite(w.year)) {
                const key = `${w.year}-${w.week}`;
                if (!seen.has(key)) {
                    seen.add(key);
                    weeks.push({ ...w, key });
                }
            }
        }
    };

    const status = Number(order?.info?.status ?? order?.status);
    const assignments = getOrderAssignments(order);
    if (assignments.length > 0) {
        assignments.forEach((a) => {
            addDate(a?.fecha_asignacion || a?.timestamp);
        });
    } else if (status === 4) {
        // Para órdenes en estado 4 ("No Realizadas"): si no tiene fecha de asignación, a "F inicial"
        const fAsig = order?.info?.Fecha_Asignada || order?.info?.fecha_asignacion;
        const fIni =
            order?.info?.["F inicial"] ??
            order?.info?.["F_inicial"] ??
            order?.info?.["Fecha Inicio"] ??
            order?.info?.fecha_inicio;
        if (fAsig) {
            addDate(fAsig);
        } else if (fIni) {
            addDate(fIni);
        }
    } else {
        // Para los demás estados: si no existen historial_asignaciones ni asignaciones, usar info.fecha_fin
        const rawFin =
            order?.info?.fecha_fin ??
            order?.fecha_fin ??
            order?.info?.["F Real Ejecucion"] ??
            order?.info?.["Fecha Real Ejecucion"];
        if (rawFin) {
            addDate(rawFin);
        }
    }

    const targetIso = getOrderTargetISODate(order);
    if (targetIso) {
        addDate(targetIso);
    }

    if (status !== 4) {
        const fallbackW = extractOrderWeekInfo(order);
        if (fallbackW && Number.isFinite(fallbackW.week) && Number.isFinite(fallbackW.year)) {
            const key = `${fallbackW.year}-${fallbackW.week}`;
            if (!seen.has(key)) {
                seen.add(key);
                weeks.push({ ...fallbackW, key });
            }
        }
    }

    return weeks;
};

/**
 * Evalúa si una orden pertenece a una semana específica (formato "YYYY-WW")
 */
const orderMatchesWeek = (order, weekKey) => {
    if (!weekKey) return false;
    const weeks = getOrderWeeks(order);
    return weeks.some((w) => w.key === weekKey);
};

/**
 * Determina si una orden está reprogramada:
 * 1. Tiene más de un historial_asignaciones o asignaciones.
 * 2. O no se realizó en la fecha asignada y está en estado 1 (Asignada).
 * 3. O tiene banderas de reprogramada/reasignada en el historial o info.
 */
const isOrderReprogrammed = (order, referenceDate = null) => {
    const hist = getOrderAssignments(order);
    if (hist.length > 1) return true;
    if (hist.some((h) => h?.reprogramada || h?.reasignada || h?.motivo)) return true;
    if (order?.info?.reprogramada || order?.info?.reprogramado || order?.info?.reasignada) return true;

    // También se considera reprogramada si no se realizó en la fecha asignada y está en estado 1
    const status = Number(order?.info?.status ?? order?.status);
    if (status === 1 || status === 0) {
        const asigInfo = getOrderAssignmentInfo(order);
        const asigIso = asigInfo?.iso;
        if (asigIso) {
            const todayIso = formatChileISODate(new Date());
            const refIso = referenceDate
                ? (typeof referenceDate === "string" ? referenceDate : formatChileISODate(referenceDate))
                : todayIso;

            // Si la fecha asignada es anterior a hoy o a la fecha de referencia y sigue en estado 1
            if (asigIso < refIso || asigIso < todayIso) {
                return true;
            }
        }
    }

    return false;
};

/**
 * Obtiene el ID numérico de especialidad de una orden (1: Eléctrico, 2: Mecánico)
 */
const getOrderSpeciality = (order) => {
    const raw =
        order?.info?.["Especialidad_id"] ??
        order?.info?.especialidad_id ??
        order?.speciality;
    if (raw === undefined || raw === null || raw === "") return null;
    const num = Number(raw);
    return Number.isFinite(num) ? num : null;
};

/**
 * Calcula las "Horas reales" para un día específico (dayIso: YYYY-MM-DD):
 * Es el delta entre la primera info.fecha_inicio (correspondiente al mismo día)
 * y la última info.fecha_fin (correspondiente al mismo día).
 */
const calculateDayRealHoursDelta = (ordersForDay, dayIso) => {
    if (!ordersForDay || ordersForDay.length === 0) return 0;

    const starts = [];
    const ends = [];

    ordersForDay.forEach((order) => {
        const status = Number(order?.info?.status ?? order?.status);
        if (status === 4 || status === 3) return;

        let orderStart = null;
        let orderEnd = null;

        // 1. Fecha inicio directa
        const rawStart =
            order?.info?.fecha_inicio ||
            order?.info?.["Fecha Inicio"] ||
            order?.info?.["F inicial"] ||
            order?.info?.["F_inicial"];
        if (rawStart) {
            const p = parseDateWithTime(rawStart);
            if (p.hasTime && p.date && !isNaN(p.date.getTime())) {
                const sIso = formatChileISODate(p.date);
                if (!dayIso || sIso === dayIso) {
                    starts.push(p.date);
                    orderStart = p.date;
                }
            }
        }

        // 2. Fecha fin directa
        const rawEnd =
            order?.info?.fecha_fin ||
            order?.info?.["F Real Ejecucion"] ||
            order?.info?.["F_Real_Ejecucion"] ||
            order?.info?.["F Real"] ||
            order?.info?.["Fecha Real Ejecucion"] ||
            order?.fecha_fin;
        if (rawEnd) {
            const p = parseDateWithTime(rawEnd);
            if (p.hasTime && p.date && !isNaN(p.date.getTime())) {
                const eIso = formatChileISODate(p.date);
                if (!dayIso || eIso === dayIso) {
                    ends.push(p.date);
                    orderEnd = p.date;
                }
            }
        }

        // 3. Subtareas en tasks.data
        const tasks = Array.isArray(order?.tasks?.data) ? order.tasks.data : [];
        tasks.forEach((t) => {
            const tStartRaw = t?.fecha_inicio || t?.accepted_at || t?.start_task;
            if (tStartRaw) {
                const p = parseDateWithTime(tStartRaw);
                if (p.hasTime && p.date && !isNaN(p.date.getTime())) {
                    const sIso = formatChileISODate(p.date);
                    if (!dayIso || sIso === dayIso) {
                        starts.push(p.date);
                        if (!orderStart || p.date < orderStart) orderStart = p.date;
                    }
                }
            }
            const tEndRaw = t?.fecha_fin || t?.completed_at || t?.end_task || t?.date_completed;
            if (tEndRaw) {
                const p = parseDateWithTime(tEndRaw);
                if (p.hasTime && p.date && !isNaN(p.date.getTime())) {
                    const eIso = formatChileISODate(p.date);
                    if (!dayIso || eIso === dayIso) {
                        ends.push(p.date);
                        if (!orderEnd || p.date > orderEnd) orderEnd = p.date;
                    }
                }
            }
        });

        // 4. Si la orden tiene hs_reales y solo una de las fechas con hora:
        const realH = getOrderRealHours(order);
        if (realH > 0) {
            if (orderStart && !orderEnd) {
                const inferredEnd = new Date(orderStart.getTime() + realH * 3600000);
                const eIso = formatChileISODate(inferredEnd);
                if (!dayIso || eIso === dayIso) {
                    ends.push(inferredEnd);
                }
            } else if (!orderStart && orderEnd) {
                const inferredStart = new Date(orderEnd.getTime() - realH * 3600000);
                const sIso = formatChileISODate(inferredStart);
                if (!dayIso || sIso === dayIso) {
                    starts.push(inferredStart);
                }
            }
        }
    });

    if (starts.length > 0 && ends.length > 0) {
        const minStart = Math.min(...starts.map((d) => d.getTime()));
        const maxEnd = Math.max(...ends.map((d) => d.getTime()));
        if (maxEnd > minStart) {
            const deltaH = (maxEnd - minStart) / 3600000;
            return Math.round(deltaH * 10) / 10;
        }
    }

    // Fallback: si no hay marcas de tiempo completas para calcular el delta entre primera y última orden,
    // sumar las horas reales individuales de las órdenes de ese día
    const sumFallback = ordersForDay.reduce((acc, o) => acc + getOrderRealHours(o), 0);
    return Math.round(sumFallback * 10) / 10;
};

/**
 * Calcula las horas reales para un conjunto de órdenes.
 * Si targetIsoDate está presente, calcula el delta para ese día específico.
 * Si targetIsoDate es null (ej: vista semanal), agrupa las órdenes por día de ejecución,
 * calcula el delta para cada día individualmente ("correspondiente al mismo día"),
 * y suma los deltas diarios resultantes.
 */
const calculateRealHoursDelta = (orders, targetIsoDate = null) => {
    if (!orders || orders.length === 0) return 0;

    if (targetIsoDate && targetIsoDate !== "week") {
        return calculateDayRealHoursDelta(orders, targetIsoDate);
    }

    // Agrupar órdenes por día ISO
    const dayGroups = {};
    orders.forEach((o) => {
        let dayIso = getOrderTargetISODate(o);
        if (!dayIso && o?.info?.fecha_inicio) {
            const p = parseDateWithTime(o.info.fecha_inicio);
            if (p.date) dayIso = formatChileISODate(p.date);
        }
        const key = dayIso || "unknown";
        if (!dayGroups[key]) {
            dayGroups[key] = [];
        }
        dayGroups[key].push(o);
    });

    let totalDelta = 0;
    Object.entries(dayGroups).forEach(([dIso, dayOrders]) => {
        const delta = calculateDayRealHoursDelta(dayOrders, dIso === "unknown" ? null : dIso);
        totalDelta += delta;
    });

    return Math.round(totalDelta * 10) / 10;
};

export default function Planificado() {
    const { user } = useAuth();

    // Determinar permisos según rol:
    // Supervisores solo ven las órdenes de su especialidad asignada.
    // Administradores pueden ver ambas especialidades.
    const activeUser = user || (typeof localStorage !== "undefined" && JSON.parse(localStorage.getItem("sigem_active_user") || "null"));
    const isAdmin = activeUser?.role === "admin";
    const isSupervisor = activeUser?.role === "supervisor";

    const supervisorSpecId = useMemo(() => {
        if (activeUser?.speciality !== undefined && activeUser?.speciality !== null && activeUser?.speciality !== "") {
            const parsed = parseInt(activeUser.speciality, 10);
            if (!isNaN(parsed)) return parsed;
        }
        if (isSupervisor) return 1;
        return null;
    }, [activeUser, isSupervisor]);

    // Estados de datos
    const [orders, setOrders] = useState([]);
    const [maintainers, setMaintainers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    // Estados de calendario y navegación
    const [selectedDate, setSelectedDate] = useState(() => startOfChileDay(new Date()) || new Date());
    const [viewScope, setViewScope] = useState("day"); // "day" o "week"

    // Filtros
    const [specialityFilter, setSpecialityFilter] = useState([]); // Array de IDs numéricos seleccionados por admin: [] = todas
    const [selectedMachine, setSelectedMachine] = useState("all"); // "all" o código de máquina
    const [searchTerm, setSearchTerm] = useState("");

    // Estado y referencia para el dropdown de selección múltiple de especialidades
    const specialityDropdownRef = useRef(null);
    const [specialityDropdownOpen, setSpecialityDropdownOpen] = useState(false);

    useEffect(() => {
        if (!specialityDropdownOpen) return;
        const handleClickOutside = (event) => {
            if (specialityDropdownRef.current && !specialityDropdownRef.current.contains(event.target)) {
                setSpecialityDropdownOpen(false);
            }
        };
        const handleKeyDown = (event) => {
            if (event.key === "Escape") {
                setSpecialityDropdownOpen(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        document.addEventListener("keydown", handleKeyDown);
        return () => {
            document.removeEventListener("mousedown", handleClickOutside);
            document.removeEventListener("keydown", handleKeyDown);
        };
    }, [specialityDropdownOpen]);

    const handleToggleSpeciality = useCallback((specId) => {
        setSpecialityFilter((prev) => {
            const numId = Number(specId);
            if (prev.includes(numId)) {
                return prev.filter((id) => id !== numId);
            } else {
                return [...prev, numId];
            }
        });
    }, []);

    // Filtro efectivo de especialidad: Si es supervisor, queda bloqueado a [supervisorSpecId]. Si es admin, usa el array seleccionado ([] = todas)
    const effectiveSpecialityFilter = useMemo(() => {
        if (!isAdmin && supervisorSpecId) {
            return [supervisorSpecId];
        }
        return specialityFilter;
    }, [isAdmin, supervisorSpecId, specialityFilter]);

    const effectiveSpecialityKey = useMemo(() => effectiveSpecialityFilter.join(","), [effectiveSpecialityFilter]);

    // Estado del modal de planificación
    const [showAssignModal, setShowAssignModal] = useState(false);

    // Expansión de mantenedor en lista de máquinas
    const [expandedMaintainers, setExpandedMaintainers] = useState({});

    // Estado de generación y notificación de Reporte Diario en PDF
    const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
    const [pdfNotice, setPdfNotice] = useState(null);

    // Sesión de Mantenimiento (Inicio/Fin) persistida por fecha
    const selectedDateISO = useMemo(() => formatChileISODate(selectedDate), [selectedDate]);
    const [maintenanceActive, setMaintenanceActive] = useState(false);
    const [maintenanceStartTime, setMaintenanceStartTime] = useState(null);
    const [elapsedMinutes, setElapsedMinutes] = useState(0);


    // Carga inicial y persistencia de sesión de mantención
    useEffect(() => {
        try {
            const raw = localStorage.getItem(`sigem_maint_session_${selectedDateISO}`);
            if (raw) {
                const parsed = JSON.parse(raw);
                setMaintenanceActive(Boolean(parsed.active));
                setMaintenanceStartTime(parsed.startTime || null);
            } else {
                setMaintenanceActive(false);
                setMaintenanceStartTime(null);
            }
        } catch {
            setMaintenanceActive(false);
            setMaintenanceStartTime(null);
        }
    }, [selectedDateISO]);

    // cambio automatico del filtro de maquinas a Todas al cambiar de dia o cambiar de vista diaria/semana o especialidad
    useEffect(() => {
        setSelectedMachine("all");
    }, [selectedDate, viewScope, effectiveSpecialityKey]);

    // Temporizador de sesión de mantenimiento activa
    useEffect(() => {
        if (!maintenanceActive || !maintenanceStartTime) {
            setElapsedMinutes(0);
            return;
        }

        const updateTimer = () => {
            const startMs = new Date(maintenanceStartTime).getTime();
            const nowMs = Date.now();
            const diffMin = Math.max(0, Math.floor((nowMs - startMs) / 60000));
            setElapsedMinutes(diffMin);
        };

        updateTimer();
        const interval = setInterval(updateTimer, 30000); // Actualiza cada 30 segundos
        return () => clearInterval(interval);
    }, [maintenanceActive, maintenanceStartTime]);

    const toggleMaintenanceSession = () => {
        if (!maintenanceActive) {
            const nowIso = new Date().toISOString();
            const sessionData = {
                active: true,
                startTime: nowIso,
                date: selectedDateISO,
            };
            try {
                localStorage.setItem(`sigem_maint_session_${selectedDateISO}`, JSON.stringify(sessionData));
            } catch (e) {
                console.warn("Error guardando sesión de mantención", e);
            }
            setMaintenanceActive(true);
            setMaintenanceStartTime(nowIso);
        } else {
            if (window.confirm("¿Deseas finalizar la jornada de mantenimiento para este día?")) {
                const sessionData = {
                    active: false,
                    startTime: maintenanceStartTime,
                    endTime: new Date().toISOString(),
                    date: selectedDateISO,
                };
                try {
                    localStorage.setItem(`sigem_maint_session_${selectedDateISO}`, JSON.stringify(sessionData));
                } catch (e) {
                    console.warn("Error guardando sesión de mantención", e);
                }
                setMaintenanceActive(false);
                setMaintenanceStartTime(null);
            }
        }
    };

    // Carga de órdenes y mantenedores
    const loadData = useCallback(async () => {
        setLoading(true);
        setError(null);
        const isSupervisor = activeUser?.role === "supervisor";

        try {
            const [ordersData, usersData] = await Promise.all([
                listOrdersPlanificado(isSupervisor ? supervisorSpecId : null),
                listUsers(),
            ]);

            setOrders(Array.isArray(ordersData) ? ordersData : []);

            const maintUsers = (Array.isArray(usersData) ? usersData : []).filter(
                (u) => u.role === "mantenedor" && u.active !== false
            );
            setMaintainers(maintUsers);
        } catch (err) {
            console.error("[Planificado] Error cargando datos:", err);
            setError(err?.message || "No se pudieron obtener las órdenes y mantenedores.");
        } finally {
            setLoading(false);
        }
    }, [activeUser?.role, supervisorSpecId]);

    useEffect(() => {
        loadData();
    }, [loadData]);

    // Información de Semana ISO y Año para la fecha seleccionada
    const currentWeekInfo = useMemo(() => {
        return getISOWeekAndYear(selectedDate) || {
            week: 1,
            year: selectedDate.getFullYear(),
        };
    }, [selectedDate]);

    const currentWeekKey = `${currentWeekInfo.year}-${currentWeekInfo.week}`;

    // Órdenes base para el usuario:
    // Supervisores: solo órdenes de su especialidad asignada.
    // Administradores: todas las órdenes (ambas especialidades).
    const userBaseOrders = useMemo(() => {
        if (!isAdmin && supervisorSpecId) {
            return orders.filter((o) => getOrderSpeciality(o) === supervisorSpecId);
        }
        return orders;
    }, [orders, isAdmin, supervisorSpecId]);

    // Semanas disponibles calculadas a partir de las órdenes visibles + semana actual
    const availableWeeks = useMemo(() => {
        const weekMap = new Map();
        const todayWeek = getISOWeekAndYear(new Date());
        if (todayWeek) {
            weekMap.set(`${todayWeek.year}-${todayWeek.week}`, todayWeek);
        }

        userBaseOrders.forEach((o) => {
            const weeks = getOrderWeeks(o);
            weeks.forEach((w) => {
                weekMap.set(w.key, { week: w.week, year: w.year });
            });
        });

        return Array.from(weekMap.values()).sort((a, b) => {
            if (b.year !== a.year) return b.year - a.year;
            return b.week - a.week;
        });
    }, [userBaseOrders]);

    // Lista dinámica de especialidades (soporta N especialidades desde configuración y datos de órdenes/usuarios)
    const availableSpecialities = useMemo(() => {
        const map = new Map();

        // 1. Configuraciones base predeterminadas
        Object.entries(SPECIALITY_CONFIG).forEach(([key, conf]) => {
            const numKey = Number(key);
            map.set(numKey, {
                id: numKey,
                name: conf.name || `Especialidad ${numKey}`,
                shortName: conf.shortName || conf.name || `Esp ${numKey}`,
                badge: conf.badge,
                barColor: conf.barColor,
            });
        });

        // 2. Extraer especialidades adicionales presentes en las órdenes
        (orders || []).forEach((o) => {
            const specId = getOrderSpeciality(o);
            if (specId && !map.has(specId)) {
                const conf = getSpecialityConfig(specId);
                const rawName = o?.info?.["Especialidad"] || o?.info?.especialidad;
                const name = typeof rawName === "string" && rawName.trim() ? rawName.trim() : conf.name;
                map.set(specId, {
                    ...conf,
                    name,
                });
            }
        });

        // 3. Extraer especialidades de los mantenedores
        (maintainers || []).forEach((m) => {
            const specId = m?.speciality !== undefined && m?.speciality !== null && m?.speciality !== "" ? Number(m.speciality) : null;
            if (specId && !map.has(specId)) {
                map.set(specId, getSpecialityConfig(specId));
            }
        });

        return Array.from(map.values()).sort((a, b) => a.id - b.id);
    }, [orders, maintainers]);

    // Generación del calendario de 5 días con el día seleccionado al centro
    // al centro el dia seleccionado (0), a la derecha +1, +2, a la izquierda -1, -2
    const calendarDays = useMemo(() => {
        const base = startOfChileDay(selectedDate) || new Date();
        const todayIso = formatChileISODate(new Date());

        const offsets = [-2, -1, 0, 1, 2];
        return offsets.map((offset) => {
            const date = addChileDays(base, offset);
            const iso = formatChileISODate(date);
            const isCenter = offset === 0;
            const isToday = iso === todayIso;

            // Calcular órdenes de ese día (filtradas por especialidad para supervisor o filtro activo de admin)
            const dayOrdersCount = userBaseOrders.filter((o) => {
                if (!orderMatchesDate(o, iso)) return false;
                if (isAdmin && specialityFilter.length > 0) {
                    const spec = getOrderSpeciality(o);
                    return spec !== null && specialityFilter.includes(spec);
                }
                return true;
            }).length;

            const dayName = new Intl.DateTimeFormat("es-CL", {
                timeZone: "America/Santiago",
                weekday: "short",
            })
                .format(date)
                .toUpperCase()
                .replace(".", "");

            const monthName = new Intl.DateTimeFormat("es-CL", {
                timeZone: "America/Santiago",
                month: "short",
            })
                .format(date)
                .toUpperCase()
                .replace(".", "");

            const dayNumber = date.getDate();

            return {
                offset,
                date,
                iso,
                isCenter,
                isToday,
                dayName,
                monthName,
                dayNumber,
                dayOrdersCount,
            };
        });
    }, [selectedDate, userBaseOrders, isAdmin, specialityFilter]);

    // Navegación de días y semanas
    const handleSelectDay = (targetDate) => {
        setSelectedDate(startOfChileDay(targetDate) || targetDate);
    };

    const handlePrevDay = () => {
        setSelectedDate((prev) => addChileDays(prev, -1));
    };

    const handleNextDay = () => {
        setSelectedDate((prev) => addChileDays(prev, 1));
    };

    const handlePrevWeek = () => {
        setSelectedDate((prev) => addChileDays(prev, -7));
    };

    const handleNextWeek = () => {
        setSelectedDate((prev) => addChileDays(prev, 7));
    };

    const handleJumpToToday = () => {
        setSelectedDate(startOfChileDay(new Date()) || new Date());
    };

    const handleSelectWeekChange = (e) => {
        const val = e.target.value;
        if (!val) return;
        const [yStr, wStr] = val.split("-");
        const year = parseInt(yStr, 10);
        const week = parseInt(wStr, 10);
        if (!year || !week) return;

        // Calcular fecha del lunes de esa semana
        const simple = new Date(year, 0, 1 + (week - 1) * 7);
        const dow = simple.getDay();
        const isoMon = simple;
        if (dow <= 4) {
            isoMon.setDate(simple.getDate() - simple.getDay() + 1);
        } else {
            isoMon.setDate(simple.getDate() + 8 - simple.getDay());
        }
        setSelectedDate(startOfChileDay(isoMon) || isoMon);
    };

    // Filtrado de órdenes para el contexto actual (Día seleccionado o toda la Semana)
    const scopedOrders = useMemo(() => {
        return userBaseOrders.filter((o) => {
            // 1. Filtro temporal
            if (viewScope === "week") {
                if (!orderMatchesWeek(o, currentWeekKey)) return false;
            } else {
                if (!orderMatchesDate(o, selectedDateISO)) return false;
            }

            // 2. Filtro de Especialidad (para administrador cuando selecciona 1 o N especialidades)
            if (isAdmin && specialityFilter.length > 0) {
                const spec = getOrderSpeciality(o);
                if (spec === null || !specialityFilter.includes(spec)) return false;
            }

            // 3. Filtro de Búsqueda de texto
            if (searchTerm.trim()) {
                const q = searchTerm.toLowerCase();
                const code = String(o?.code || "").toLowerCase();
                const unidad = String(getOrderUnidad(o)).toLowerCase();
                const desc = String(o?.info?.Descripcion || o?.info?.descripcion || "").toLowerCase();
                const asigInfo = getOrderAssignmentInfo(o, viewScope === "week" ? null : selectedDateISO);
                const mant = String(asigInfo.name || o?.info?.asignado_a_name || "").toLowerCase();
                const histMants = getOrderAssignments(o)
                    .map((a) => a?.asignado_a_name || "")
                    .join(" ")
                    .toLowerCase();

                if (!code.includes(q) && !unidad.includes(q) && !desc.includes(q) && !mant.includes(q) && !histMants.includes(q)) {
                    return false;
                }
            }

            return true;
        });
    }, [userBaseOrders, viewScope, currentWeekKey, selectedDateISO, isAdmin, specialityFilter, searchTerm]);

    // Lista de máquinas detectadas en las órdenes filtradas
    const machineGroups = useMemo(() => {
        const groups = {};

        scopedOrders.forEach((order) => {
            const unidad = getOrderUnidad(order);
            const { machineName } = parseMachineCode(unidad);
            const mKey = machineName || "OTRAS";

            if (!groups[mKey]) {
                groups[mKey] = {
                    key: mKey,
                    label: MACHINES[mKey] || SERVICES[mKey] || mKey,
                    orders: [],
                };
            }
            groups[mKey].orders.push(order);
        });

        return Object.values(groups).sort((a, b) => b.orders.length - a.orders.length);
    }, [scopedOrders]);

    // Métricas generales y desglose por especialidad
    const metrics = useMemo(() => {
        const total = scopedOrders.length;
        let completed = 0;
        let reprogrammed = 0;
        let notDone = 0;
        let totalEstHours = 0;

        const bySpec = {
            1: { total: 0, completed: 0, reprogrammed: 0, notDone: 0, estHours: 0, orders: [] },
            2: { total: 0, completed: 0, reprogrammed: 0, notDone: 0, estHours: 0, orders: [] },
            3: { total: 0, completed: 0, reprogrammed: 0, notDone: 0, estHours: 0, orders: [] },
        };

        scopedOrders.forEach((order) => {
            const status = Number(order?.info?.status ?? order?.status);
            const estH = getOrderHours(order);
            const spec = getOrderSpeciality(order);

            totalEstHours += estH;

            const isComp = status === 2;
            const isReprog = isOrderReprogrammed(order, selectedDateISO);
            const isNot = status === 4 || status === 3;

            if (isComp) completed++;
            if (isReprog) reprogrammed++;
            if (isNot) notDone++;

            if (bySpec[spec]) {
                bySpec[spec].total++;
                if (isComp) bySpec[spec].completed++;
                if (isReprog) bySpec[spec].reprogrammed++;
                if (isNot) bySpec[spec].notDone++;
                bySpec[spec].estHours += estH;
                bySpec[spec].orders.push(order);
            }
        });

        const targetDay = viewScope === "week" ? null : selectedDateISO;
        const totalRealHours = calculateRealHoursDelta(scopedOrders, targetDay);
        const elecRealHours = calculateRealHoursDelta(bySpec[1].orders, targetDay);
        const mecRealHours = calculateRealHoursDelta(bySpec[2].orders, targetDay);
        const autRealHours = calculateRealHoursDelta(bySpec[3].orders, targetDay);

        const pctCompleted = total > 0 ? Math.round((completed / total) * 100) : 0;
        const pctReprogrammed = total > 0 ? Math.round((reprogrammed / total) * 100) : 0;
        const pctNotDone = total > 0 ? Math.round((notDone / total) * 100) : 0;

        const calcSpecPct = (specObj, realH) => {
            const t = specObj.total;
            return {
                ...specObj,
                estHours: Math.round(specObj.estHours * 10) / 10,
                realHours: realH,
                pctCompleted: t > 0 ? Math.round((specObj.completed / t) * 100) : 0,
                pctReprogrammed: t > 0 ? Math.round((specObj.reprogrammed / t) * 100) : 0,
                pctNotDone: t > 0 ? Math.round((specObj.notDone / t) * 100) : 0,
            };
        };

        return {
            total,
            completed,
            reprogrammed,
            notDone,
            totalEstHours: Math.round(totalEstHours * 10) / 10,
            totalRealHours,
            pctCompleted,
            pctReprogrammed,
            pctNotDone,
            elec: calcSpecPct(bySpec[1], elecRealHours),
            mec: calcSpecPct(bySpec[2], mecRealHours),
            aut: calcSpecPct(bySpec[3], autRealHours),
        };
    }, [scopedOrders, selectedDateISO, viewScope]);

    // Agrupación de mantenedores por máquina y especialidad
    const getMaintainerBreakdownForMachine = useCallback((machineOrders) => {
        const specialities = (!isAdmin && supervisorSpecId)
            ? [supervisorSpecId]
            : availableSpecialities.map((s) => s.id);

        return specialities.map((specId) => {
            const specOrders = machineOrders.filter((o) => {
                const spec = getOrderSpeciality(o);
                return spec === specId;
            });

            // Agrupar por mantenedor
            const maintMap = new Map();

            specOrders.forEach((o) => {
                const asigInfo = getOrderAssignmentInfo(o, viewScope === "week" ? null : selectedDateISO);
                const mCode = asigInfo.code;
                const mName = asigInfo.name || (mCode ? `Mantenedor #${mCode}` : "Sin Asignar");
                const key = mCode ? String(mCode) : "unassigned";

                if (!maintMap.has(key)) {
                    maintMap.set(key, {
                        code: mCode || null,
                        name: mName,
                        orders: [],
                        estHours: 0,
                        realHours: 0,
                        completedCount: 0,
                    });
                }

                const entry = maintMap.get(key);
                entry.orders.push(o);
                entry.estHours += getOrderHours(o);
                entry.realHours += getOrderRealHours(o);
                if (Number(o?.info?.status ?? o?.status) === 2) {
                    entry.completedCount += 1;
                }
            });

            const maintainersList = Array.from(maintMap.values()).map((m) => {
                const totalOrd = m.orders.length;
                const compliance = totalOrd > 0 ? Math.round((m.completedCount / totalOrd) * 100) : 0;
                return {
                    ...m,
                    estHours: Math.round(m.estHours * 10) / 10,
                    realHours: Math.round(m.realHours * 10) / 10,
                    compliance,
                };
            });

            return {
                specId,
                config: getSpecialityConfig(specId) || { name: `Especialidad ${specId}` },
                totalOrders: specOrders.length,
                maintainers: maintainersList,
            };
        });
    }, [isAdmin, supervisorSpecId, selectedDateISO, viewScope, availableSpecialities]);

    // Mantenedores activos visibles según especialidad del supervisor o filtro de admin
    const visibleMaintainers = useMemo(() => {
        if (!isAdmin && supervisorSpecId) {
            return maintainers.filter((u) => {
                const s = u.speciality !== undefined && u.speciality !== null && u.speciality !== "" ? Number(u.speciality) : null;
                return s === supervisorSpecId;
            });
        }
        if (specialityFilter.length > 0) {
            return maintainers.filter((u) => {
                const s = u.speciality !== undefined && u.speciality !== null && u.speciality !== "" ? Number(u.speciality) : null;
                return s !== null && specialityFilter.includes(s);
            });
        }
        return maintainers;
    }, [maintainers, isAdmin, supervisorSpecId, specialityFilter]);

    const toggleExpandMaintainer = (key) => {
        setExpandedMaintainers((prev) => ({
            ...prev,
            [key]: !prev[key],
        }));
    };

    // Formato completo para el encabezado del día
    const fullFormattedDate = useMemo(() => {
        return formatChileDate(selectedDate, {
            weekday: "long",
            year: "numeric",
            month: "long",
            day: "numeric",
        });
    }, [selectedDate]);

    // ==========================================
    // Estados y Cálculos: Cronología de Mantenimiento
    // ==========================================
    const [timelineStatusFilter, setTimelineStatusFilter] = useState("all"); // "all", "completed", "in_progress", "reprogrammed", "not_done"
    const [timelineSortOrder, setTimelineSortOrder] = useState("asc"); // "asc" | "desc"
    const [timelineViewMode, setTimelineViewMode] = useState("timeline"); // "timeline" | "gantt"
    const [expandedTimelineSubtasks, setExpandedTimelineSubtasks] = useState({});

    // T0 (Punto de inicio de jornada de mantenimiento para el día seleccionado)
    const t0Date = useMemo(() => {
        if (maintenanceStartTime) {
            const d = new Date(maintenanceStartTime);
            if (!isNaN(d.getTime())) return d;
        }
        try {
            const raw = localStorage.getItem(`sigem_maint_session_${selectedDateISO}`);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed.startTime) {
                    const d = new Date(parsed.startTime);
                    if (!isNaN(d.getTime())) return d;
                }
            }
        } catch {
            // ignore
        }
        return null;
    }, [maintenanceStartTime, selectedDateISO]);

    // Órdenes filtradas para la Cronología:
    // Sensibles a: Día seleccionado (selectedDateISO), Especialidad activa, Máquina seleccionada, y Término de búsqueda
    const chronologyFilteredOrders = useMemo(() => {
        return userBaseOrders.filter((o) => {
            // 1. Sensible al Día Seleccionado
            if (!orderMatchesDate(o, selectedDateISO)) return false;

            // 2. Sensible a Especialidad (supervisor bloqueado, o filtro múltiple de admin)
            if (effectiveSpecialityFilter.length > 0) {
                const spec = getOrderSpeciality(o);
                if (spec === null || !effectiveSpecialityFilter.includes(spec)) return false;
            }

            // 3. Sensible al Filtro de Máquina activa en las pestañas
            if (selectedMachine !== "all") {
                const unidad = getOrderUnidad(o);
                const { machineName } = parseMachineCode(unidad);
                const mKey = machineName || "OTRAS";
                if (mKey !== selectedMachine) return false;
            }

            // 4. Sensible al Filtro de Búsqueda de texto
            if (searchTerm.trim()) {
                const q = searchTerm.toLowerCase();
                const code = String(o?.code || "").toLowerCase();
                const unidad = String(getOrderUnidad(o)).toLowerCase();
                const desc = String(o?.info?.Descripcion || o?.info?.descripcion || "").toLowerCase();
                const asigInfo = getOrderAssignmentInfo(o, selectedDateISO);
                const mant = String(asigInfo.name || o?.info?.asignado_a_name || "").toLowerCase();
                const histMants = getOrderAssignments(o)
                    .map((a) => a?.asignado_a_name || "")
                    .join(" ")
                    .toLowerCase();

                if (!code.includes(q) && !unidad.includes(q) && !desc.includes(q) && !mant.includes(q) && !histMants.includes(q)) {
                    return false;
                }
            }

            return true;
        });
    }, [userBaseOrders, selectedDateISO, effectiveSpecialityFilter, selectedMachine, searchTerm]);

    // Items procesados con metadata cronológica completa
    const timelineItems = useMemo(() => {
        return chronologyFilteredOrders.map((o) =>
            extractOrderTimelineData(o, selectedDateISO, t0Date)
        );
    }, [chronologyFilteredOrders, selectedDateISO, t0Date]);

    // Métricas del segmento de cronología
    const chronologyStats = useMemo(() => {
        let completed = 0;
        let inProgress = 0;
        let reprogrammed = 0;
        let notDone = 0;
        let totalEst = 0;

        timelineItems.forEach((i) => {
            totalEst += i.estHours || 0;
            if (i.status === 2) completed++;
            else if (i.isReprogrammed) reprogrammed++;
            else if (i.status === 4 || i.status === 3) notDone++;
            else inProgress++;
        });

        const totalReal = calculateRealHoursDelta(chronologyFilteredOrders, selectedDateISO);

        return {
            total: timelineItems.length,
            completed,
            inProgress,
            reprogrammed,
            notDone,
            totalEst: Math.round(totalEst * 10) / 10,
            totalReal,
            pctCompleted: timelineItems.length > 0 ? Math.round((completed / timelineItems.length) * 100) : 0,
        };
    }, [timelineItems, chronologyFilteredOrders, selectedDateISO]);

    // Items ordenados y filtrados por la pestaña de estado interno
    const displayedTimelineItems = useMemo(() => {
        let list = [...timelineItems];

        if (timelineStatusFilter === "completed") {
            list = list.filter((i) => i.status === 2);
        } else if (timelineStatusFilter === "in_progress") {
            list = list.filter((i) => (i.status === 1 || i.status === 0) && !i.isReprogrammed);
        } else if (timelineStatusFilter === "reprogrammed") {
            list = list.filter((i) => i.isReprogrammed);
        } else if (timelineStatusFilter === "not_done") {
            list = list.filter((i) => i.status === 4 || i.status === 3);
        }

        list.sort((a, b) => {
            const timeA = a.startTime && a.hasExactStartTime ? a.startTime.getTime() : (a.startTime ? a.startTime.getTime() : 9999999999999);
            const timeB = b.startTime && b.hasExactStartTime ? b.startTime.getTime() : (b.startTime ? b.startTime.getTime() : 9999999999999);

            if (timeA !== timeB) {
                return timelineSortOrder === "asc" ? timeA - timeB : timeB - timeA;
            }
            return Number(a.code) - Number(b.code);
        });

        return list;
    }, [timelineItems, timelineStatusFilter, timelineSortOrder]);

    // Ventana horaria dinámica para el modo Gantt
    const ganttWindow = useMemo(() => {
        let minH = 7;
        let maxH = 20;

        timelineItems.forEach((item) => {
            if (item.startTime && item.hasExactStartTime) {
                const h = item.startTime.getHours() + item.startTime.getMinutes() / 60;
                if (h < minH && h >= 0) minH = Math.floor(h);
            }
            if (item.endTime && item.hasExactEndTime) {
                const h = item.endTime.getHours() + item.endTime.getMinutes() / 60;
                if (h > maxH && h <= 24) maxH = Math.ceil(h);
            }
        });

        const hours = [];
        for (let h = minH; h <= maxH; h++) {
            hours.push(h);
        }

        return { minH, maxH, totalH: Math.max(1, maxH - minH), hours };
    }, [timelineItems]);

    const toggleTimelineSubtask = (code) => {
        setExpandedTimelineSubtasks((prev) => ({
            ...prev,
            [code]: !prev[code],
        }));
    };

    const handleResetChronologyFilters = () => {
        setSelectedMachine("all");
        setSearchTerm("");
        if (isAdmin) {
            setSpecialityFilter([]);
        }
        setTimelineStatusFilter("all");
    };

    /**
     * Genera y descarga el Reporte Diario de Mantenimiento en formato PDF.
     * Muestra:
     * - Total de órdenes (base 100%, incluye reprogramadas y vencidas)
     * - % de las órdenes planificadas (todas las planificadas para ese día)
     * - % de las órdenes reprogramadas
     * - % de las órdenes vencidas
     * - Fecha, máquina(s), desglose operativo y cronograma en formato lista
     */
    const handleGenerateDailyReportPDF = async () => {
        if (isGeneratingPdf) return;
        setIsGeneratingPdf(true);
        setPdfNotice({ type: "info", message: "Generando Reporte Diario en PDF..." });

        try {
            // 1. Filtrar órdenes relevantes para la fecha seleccionada
            // Respeta filtro de máquina si hay una seleccionada, o consolida todas las máquinas de la planta
            const targetOrders = userBaseOrders.filter((o) => {
                if (!orderMatchesDate(o, selectedDateISO)) return false;
                if (effectiveSpecialityFilter.length > 0) {
                    const spec = getOrderSpeciality(o);
                    if (spec === null || !effectiveSpecialityFilter.includes(spec)) return false;
                }
                if (selectedMachine !== "all") {
                    const unidad = getOrderUnidad(o);
                    const { machineName } = parseMachineCode(unidad);
                    const mKey = machineName || "OTRAS";
                    if (mKey !== selectedMachine) return false;
                }
                return true;
            });

            // 2. Extraer timeline items con metadata cronológica completa
            const items = targetOrders.map((o) =>
                extractOrderTimelineData(o, selectedDateISO, t0Date)
            );

            // 3. Ordenar cronológicamente (horario fijo primero, luego por código)
            items.sort((a, b) => {
                const timeA = a.startTime && a.hasExactStartTime ? a.startTime.getTime() : (a.startTime ? a.startTime.getTime() : 9999999999999);
                const timeB = b.startTime && b.hasExactStartTime ? b.startTime.getTime() : (b.startTime ? b.startTime.getTime() : 9999999999999);
                if (timeA !== timeB) return timeA - timeB;
                return Number(a.code) - Number(b.code);
            });

            // 4. Calcular métricas requeridas:
            // - Total de órdenes del día (100%, incluye reprogramadas y vencidas)
            // - % planificadas (todas las planificadas para ese día)
            // - % reprogramadas
            // - % vencidas
            // - % cumplimiento y horas
            // - Conteo de órdenes con taller CTRLCALIDAD o MAHPI
            const total = items.length;
            let completedCount = 0;
            let inProgressCount = 0;
            let reprogrammedCount = 0;
            let overdueCount = 0;
            let totalEstHours = 0;
            let ctrlCalidadCount = 0;
            let mahpiCount = 0;
            let specialTalleresCount = 0;

            const isOverdueItem = (item) => {
                if (item.status === 4 || item.status === 3) return true;
                else return false;
            };

            items.forEach((item) => {
                totalEstHours += item.estHours || 0;
                const status = item.status;
                const isReprog = item.isReprogrammed;
                const isOverdue = isOverdueItem(item);

                if (status === 2) {
                    completedCount++;
                } else if (isReprog) {
                    reprogrammedCount++;
                } else if (status === 4 || status === 3) {
                    overdueCount++;
                } else {
                    inProgressCount++;
                }

                // Chequeo de talleres CTRLCALIDAD o MAHPI
                const tasks = Array.isArray(item.tasks)
                    ? item.tasks
                    : Array.isArray(item.order?.tasks?.data)
                    ? item.order.tasks.data
                    : [];
                const hasCtrl = tasks.some((t) => {
                    const taller = String(t?.Taller || "").trim().toUpperCase();
                    return taller === "CTRLCALIDAD" || taller === "CTRL CALIDAD" || taller === "CONTROLCALIDAD";
                });
                const hasMh = tasks.some((t) => String(t?.Taller || "").trim().toUpperCase() === "MAHPI");
                if (hasCtrl) ctrlCalidadCount++;
                if (hasMh) mahpiCount++;
                if (hasCtrl || hasMh) specialTalleresCount++;
            });

            const plannedCount = Math.max(0, total - reprogrammedCount - overdueCount);
            const totalRealHours = calculateRealHoursDelta(targetOrders, selectedDateISO);
            const deviationHours = Math.round((totalRealHours - totalEstHours) * 10) / 10;

            const pctPlanned = total > 0 ? Math.round((plannedCount / total) * 1000) / 10 : 0;
            const pctReprogrammed = total > 0 ? Math.round((reprogrammedCount / total) * 1000) / 10 : 0;
            const pctOverdue = total > 0 ? Math.round((overdueCount / total) * 1000) / 10 : 0;
            const pctCompleted = total > 0 ? Math.round((completedCount / total) * 1000) / 10 : 0;

            // 5. Agrupación y resumen por máquina
            const machineGroupsMap = new Map();
            items.forEach((item) => {
                const mKey = item.machineCode || "OTRO";
                if (!machineGroupsMap.has(mKey)) {
                    machineGroupsMap.set(mKey, {
                        code: mKey,
                        name: item.machineName || MACHINES[mKey] || SERVICES[mKey] || mKey,
                        ordersCount: 0,
                        completedCount: 0,
                        estHours: 0,
                        realHours: 0,
                    });
                }
                const entry = machineGroupsMap.get(mKey);
                entry.ordersCount += 1;
                if (item.status === 2) entry.completedCount += 1;
                entry.estHours += item.estHours || 0;
                entry.realHours += item.realHours || 0;
            });

            const machineBreakdown = Array.from(machineGroupsMap.values()).map((m) => ({
                ...m,
                estHours: Math.round(m.estHours * 10) / 10,
                realHours: Math.round(m.realHours * 10) / 10,
            }));

            // 6. Preparar lista cronológica detallada para el PDF
            const chronologyList = items.map((item) => {
                let timeRange = "--:--";
                if (item.hasExactStartTime && item.clockStart) {
                    timeRange = item.hasExactEndTime && item.clockEnd
                        ? `${item.clockStart} - ${item.clockEnd}`
                        : item.clockStart;
                } else if (item.clockStart) {
                    timeRange = item.clockStart;
                } else {
                    timeRange = "Flexible";
                }

                return {
                    code: item.code,
                    machineCode: item.machineCode,
                    machineName: item.machineName,
                    unidad: item.unidad,
                    speciality: item.speciality,
                    description: item.description,
                    maintainerName: item.maintainerName,
                    assignedByName: item.assignedByName,
                    estHours: item.estHours,
                    realHours: item.realHours,
                    deviationHours: item.deviationHours,
                    status: item.status,
                    isReprogrammed: item.isReprogrammed,
                    isOverdue: isOverdueItem(item),
                    motivoReprogramacion: item.motivoReprogramacion,
                    obsAnulada: item.obsAnulada || item.order?.info?.obs_anulada || null,
                    timeRange,
                    clockStart: item.clockStart,
                    relativeStr: item.relativeStr,
                    order: item.order,
                    tasks: item.tasks,
                    fechaEmision: item.order?.info?.["F inicial"] || item.order?.info?.["Fecha Inicio"] || null,
                    fechaEjecucion: item.order?.info?.fecha_fin || item.order?.fecha_fin || item.order?.info?.["F Real Ejecucion"] || null,
                };
            });

            // 7. Etiquetas de contexto (Máquina, Especialidad, Turno, Usuario)
            const machineLabel = selectedMachine === "all"
                ? "Todas las Máquinas (Planta General)"
                : `${selectedMachine} - ${MACHINES[selectedMachine] || SERVICES[selectedMachine] || selectedMachine}`;

            let specialityLabel = "Consolidado (Todas las Especialidades)";
            if (effectiveSpecialityFilter.length === 1) {
                specialityLabel = getSpecialityConfig(effectiveSpecialityFilter[0])?.name || `Especialidad ${effectiveSpecialityFilter[0]}`;
            } else if (effectiveSpecialityFilter.length > 1) {
                specialityLabel = effectiveSpecialityFilter.map((id) => getSpecialityConfig(id)?.name || `Especialidad ${id}`).join(", ");
            }

            const shiftInfo = maintenanceActive && maintenanceStartTime
                ? `En Curso (T0 iniciado ${new Date(maintenanceStartTime).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" })})`
                : "Jornada Planificada";

            const generatedBy = activeUser?.nombre || activeUser?.name || activeUser?.email || (isSupervisor ? "Supervisor de Mantenimiento" : "Administrador SIGEM");

            const reportData = {
                reportDate: fullFormattedDate,
                dateISO: selectedDateISO,
                weekInfo: currentWeekKey ? `Semana ${currentWeekKey.split("-")[1]} • ${currentWeekKey.split("-")[0]}` : "",
                machineFilter: selectedMachine,
                machineName: machineLabel,
                specialityFilter: effectiveSpecialityFilter,
                specialityLabel,
                shiftInfo,
                generatedBy,
                generationDate: new Date().toLocaleString("es-CL", {
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                }),
                orders: targetOrders,
                stats: {
                    total: total || 0,
                    plannedCount: plannedCount || 0,
                    reprogrammedCount: reprogrammedCount || 0,
                    overdueCount: overdueCount || 0,
                    completedCount: completedCount || 0,
                    inProgressCount: inProgressCount || 0,
                    pctPlanned: isNaN(pctPlanned) ? 0 : pctPlanned,
                    pctReprogrammed: isNaN(pctReprogrammed) ? 0 : pctReprogrammed,
                    pctOverdue: isNaN(pctOverdue) ? 0 : pctOverdue,
                    pctCompleted: isNaN(pctCompleted) ? 0 : pctCompleted,
                    totalEstHours: isNaN(totalEstHours) ? 0 : Math.round(totalEstHours * 10) / 10,
                    totalRealHours: isNaN(totalRealHours) ? 0 : totalRealHours,
                    deviationHours: isNaN(deviationHours) ? 0 : deviationHours,
                    ctrlCalidadCount,
                    mahpiCount,
                    specialTalleresCount,
                },
                machineBreakdown,
                chronologyList,
            };

            const filename = await downloadDailyReportPdf(reportData);
            setPdfNotice({
                type: "success",
                message: `Reporte diario generado y descargado (${filename})`,
            });
            setTimeout(() => setPdfNotice(null), 5000);
        } catch (err) {
            console.error("Error al generar PDF de Reporte Diario:", err);
            setPdfNotice({
                type: "error",
                message: "Error al generar el reporte en PDF: " + (err?.message || "Intente nuevamente"),
            });
            setTimeout(() => setPdfNotice(null), 6000);
        } finally {
            setIsGeneratingPdf(false);
        }
    };

    return (
        <div className="min-h-[calc(100vh-4rem)] text-slate-700">
            {/* ======================================================== */}
            {/* GRID PRINCIPAL: 12 COLUMNAS SIGUIENDO INSTRUCCIONES PLANIFICADO() */}
            {/* ======================================================== */}
            <div className="grid grid-cols-12 gap-2 items-stretch">

                {/* ======================================================== */}
                {/* FILA 1: COL 1-2: SELECTOR AÑO + SEMANA */}
                {/* ======================================================== */}
                <div className="col-span-12 lg:col-span-2 row-span-1 bg-white border border-slate-200 rounded-xl p-3 shadow-xs flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                            <svg className="w-4 h-4 text-blue-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                            </svg>
                            Año / Semana
                        </span>
                        <button
                            type="button"
                            onClick={handleJumpToToday}
                            className="text-[10px] font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-2 py-0.5 rounded cursor-pointer transition-colors"
                            title="Volver a la fecha de hoy"
                        >
                            Hoy
                        </button>
                    </div>

                    <div className="mt-1 flex items-center gap-1">
                        <button
                            type="button"
                            onClick={handlePrevWeek}
                            className="p-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer"
                            title="Semana anterior"
                        >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                            </svg>
                        </button>

                        <select
                            value={currentWeekKey}
                            onChange={handleSelectWeekChange}
                            className="flex-1 bg-slate-50 border border-slate-300 rounded-md text-xs font-semibold py-1 px-1.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-500 truncate"
                        >
                            {availableWeeks.map((w) => (
                                <option key={`${w.year}-${w.week}`} value={`${w.year}-${w.week}`}>
                                    Sem {w.week} - {w.year}
                                </option>
                            ))}
                        </select>

                        <button
                            type="button"
                            onClick={handleNextWeek}
                            className="p-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer"
                            title="Semana siguiente"
                        >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                            </svg>
                        </button>
                    </div>

                    <div className="mt-1 text-[11px] text-slate-500 font-medium text-center">
                        Semana #{currentWeekInfo.week} • {currentWeekInfo.year}
                    </div>
                </div>

                {/* ======================================================== */}
                {/* FILA 1: COL 3-12: CALENDARIO DE DÍAS DE LA SEMANA */}
                {/* Al centro el día seleccionado, a la izquierda anterior, a la derecha siguiente */}
                {/* 5 días en total, centro seleccionado (más grande), los 4 lados más pequeños */}
                {/* ======================================================== */}
                <div className="col-span-12 lg:col-span-10 row-span-1 bg-white border border-slate-200 rounded-xl p-2 shadow-xs flex items-center justify-between gap-1 sm:gap-2">
                    {/* Botón retroceder día */}
                    <button
                        type="button"
                        onClick={handlePrevDay}
                        className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer shrink-0"
                        title="Día anterior"
                    >
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" />
                        </svg>
                    </button>

                    {/* 5 Tarjetas de Días */}
                    <div className="flex-1 grid grid-cols-5 gap-1.5 sm:gap-3 items-center">
                        {calendarDays.map((day) => {
                            if (day.isCenter) {
                                // DÍA SELECCIONADO AL CENTRO (MÁS GRANDE Y DESTACADO)
                                return (
                                    <div
                                        key={day.iso}
                                        onClick={() => handleSelectDay(day.date)}
                                        className="flex flex-col items-center justify-center p-2 sm:py-2.5 rounded-xl bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-700 text-white shadow-md ring-2 ring-blue-400 border border-blue-500 transform scale-105 transition-all cursor-pointer select-none text-center"
                                    >
                                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-blue-100">
                                            {day.dayName}
                                        </span>
                                        <span className="text-xl sm:text-2xl font-black leading-none my-0.5 tracking-tight">
                                            {day.dayNumber}
                                        </span>
                                        <span className="text-[10px] font-bold text-blue-200 uppercase">
                                            {day.monthName}
                                        </span>
                                        <div className="mt-1 flex items-center gap-1">
                                            <span className="inline-block text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-blue-500/80 text-white border border-blue-300/40">
                                                {day.dayOrdersCount} OTs
                                            </span>
                                            {day.isToday && (
                                                <span className="text-[9px] font-extrabold px-1 py-0.2 rounded bg-amber-400 text-slate-900">
                                                    Hoy
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                );
                            }

                            // LOS OTROS 4 DÍAS (MÁS PEQUEÑOS A LOS LADOS)
                            return (
                                <div
                                    key={day.iso}
                                    onClick={() => handleSelectDay(day.date)}
                                    className="flex flex-col items-center justify-center p-1.5 sm:py-2 rounded-lg bg-slate-50 hover:bg-blue-50/70 border border-slate-200 hover:border-blue-300 text-slate-700 transition-all cursor-pointer select-none transform scale-95 hover:scale-100 text-center"
                                >
                                    <span className="text-[9px] font-bold uppercase text-slate-500">
                                        {day.dayName}
                                    </span>
                                    <span className="text-sm sm:text-base font-bold text-slate-800 leading-tight">
                                        {day.dayNumber}
                                    </span>
                                    <span className="text-[9px] font-semibold text-slate-400 uppercase">
                                        {day.monthName}
                                    </span>
                                    <div className="mt-0.5 flex items-center gap-1">
                                        <span className="text-[9px] font-medium text-slate-600">
                                            {day.dayOrdersCount} OTs
                                        </span>
                                        {day.isToday && (
                                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title="Hoy" />
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* Botón avanzar día */}
                    <button
                        type="button"
                        onClick={handleNextDay}
                        className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer shrink-0"
                        title="Día siguiente"
                    >
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
                        </svg>
                    </button>
                </div>

                {/* ======================================================== */}
                {/* FILA 2: COL 1-2: FILTRO ESPECIALIDAD (SELECCIÓN MÚLTIPLE COMPACTA) */}
                {/* ======================================================== */}
                <div className="col-span-12 sm:col-span-4 lg:col-span-2 row-span-1 bg-white border border-slate-200 rounded-xl p-2.5 shadow-xs flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1 truncate">
                                <svg className="w-3.5 h-3.5 text-slate-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
                                </svg>
                                Especialidad
                            </span>
                            {isAdmin && specialityFilter.length > 0 && (
                                <button
                                    type="button"
                                    onClick={() => setSpecialityFilter([])}
                                    className="text-[9px] font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-1.5 py-0.2 rounded transition-colors cursor-pointer shrink-0"
                                    title="Restablecer a todas las especialidades"
                                >
                                    Todas
                                </button>
                            )}
                        </div>
                        <span className="text-[10px] font-semibold text-slate-400 shrink-0">
                            {scopedOrders.length} OTs
                        </span>
                    </div>

                    {isAdmin ? (
                        <div className="relative mt-1" ref={specialityDropdownRef}>
                            {/* Botón trigger compacto del selector múltiple */}
                            <button
                                type="button"
                                onClick={() => setSpecialityDropdownOpen((prev) => !prev)}
                                className={`w-full flex items-center justify-between gap-1.5 rounded-lg py-1 pl-2.5 pr-2 text-xs font-bold cursor-pointer text-left transition-all border ${specialityFilter.length > 0
                                    ? "bg-blue-50/80 border-blue-300 text-blue-900 shadow-2xs"
                                    : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 hover:text-slate-900"
                                    } focus:outline-none focus:ring-1 focus:ring-blue-500`}
                                title="Filtrar por una o varias especialidades"
                            >
                                <div className="flex items-center gap-1.5 min-w-0 truncate">
                                    {specialityFilter.length === 0 ? (
                                        <span className="truncate">Todas las especialidades</span>
                                    ) : specialityFilter.length === 1 ? (
                                        <div className="flex items-center gap-1.5 min-w-0 truncate">
                                            <span className={`w-2 h-2 rounded-full shrink-0 ${getSpecialityConfig(specialityFilter[0])?.barColor || "bg-blue-600"}`} />
                                            <span className="truncate">
                                                {getSpecialityConfig(specialityFilter[0])?.name || `Especialidad ${specialityFilter[0]}`}
                                            </span>
                                        </div>
                                    ) : (
                                        <div className="flex items-center gap-1.5 min-w-0 truncate">
                                            <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-blue-600 text-white shrink-0">
                                                {specialityFilter.length}
                                            </span>
                                            <span className="truncate">
                                                {specialityFilter
                                                    .map((id) => getSpecialityConfig(id)?.shortName || id)
                                                    .join(", ")}
                                            </span>
                                        </div>
                                    )}
                                </div>
                                <svg
                                    className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${specialityDropdownOpen ? "rotate-180" : ""}`}
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    stroke="currentColor"
                                >
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                </svg>
                            </button>

                            {/* Panel desplegable flotante para selección múltiple */}
                            {specialityDropdownOpen && (
                                <div className="absolute left-0 top-full mt-1 w-full min-w-[210px] bg-white border border-slate-200 rounded-xl shadow-xl z-50 p-2 max-h-64 overflow-y-auto">
                                    {/* Opción rápida Todas */}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSpecialityFilter([]);
                                        }}
                                        className={`w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer mb-1 ${specialityFilter.length === 0
                                            ? "bg-slate-800 text-white shadow-xs"
                                            : "bg-slate-50 hover:bg-slate-100 text-slate-700"
                                            }`}
                                    >
                                        <span>Todas las especialidades</span>
                                        {specialityFilter.length === 0 && (
                                            <svg className="w-3.5 h-3.5 text-white shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                                            </svg>
                                        )}
                                    </button>

                                    <div className="h-px bg-slate-100 my-1" />

                                    {/* Lista de especialidades con checkboxes y botón "Sólo" */}
                                    <div className="space-y-0.5">
                                        {availableSpecialities.map((spec) => {
                                            const isChecked = specialityFilter.includes(spec.id);
                                            return (
                                                <div
                                                    key={spec.id}
                                                    onClick={() => handleToggleSpeciality(spec.id)}
                                                    className={`flex items-center justify-between px-2 py-1.5 rounded-lg text-xs cursor-pointer select-none transition-colors ${isChecked
                                                        ? "bg-blue-50/80 text-blue-900 font-bold"
                                                        : "hover:bg-slate-50 text-slate-700 font-medium"
                                                        }`}
                                                >
                                                    <div className="flex items-center gap-2 min-w-0 truncate">
                                                        <input
                                                            type="checkbox"
                                                            checked={isChecked}
                                                            readOnly
                                                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer w-3.5 h-3.5 shrink-0"
                                                        />
                                                        <span className={`w-2 h-2 rounded-full shrink-0 ${spec.barColor || "bg-slate-400"}`} />
                                                        <span className="truncate">{spec.name}</span>
                                                    </div>

                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setSpecialityFilter([spec.id]);
                                                        }}
                                                        className="text-[10px] text-blue-600 hover:text-blue-800 hover:underline px-1 py-0.5 ml-1 shrink-0 font-semibold cursor-pointer"
                                                        title={`Ver únicamente ${spec.name}`}
                                                    >
                                                        Sólo
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="mt-1 flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
                            <span className={`px-2 py-0.5 rounded-md text-xs font-bold text-white shadow-2xs ${getSpecialityConfig(supervisorSpecId)?.barColor || "bg-slate-800"
                                }`}>
                                {getSpecialityConfig(supervisorSpecId)?.name || `Especialidad ${supervisorSpecId}`}
                            </span>
                            <span className="text-[10px] text-slate-500 font-semibold">
                                Supervisor
                            </span>
                        </div>
                    )}
                </div>

                {/* ======================================================== */}
                {/* FILA 2: COL 3-10: DÍA DE LA SEMANA SELECCIONADO */}
                {/* ======================================================== */}
                {/* ======================================================== */}
                {/* FILA 2: COL 3-9: DÍA DE LA SEMANA SELECCIONADO */}
                {/* ======================================================== */}
                <div className="col-span-12 sm:col-span-12 lg:col-span-7 row-span-1 bg-white border border-slate-200 rounded-xl px-4 py-2.5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-blue-50 rounded-lg text-blue-700">
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                        </div>
                        <div>
                            <h1 className="text-base sm:text-lg font-black text-slate-900 capitalize tracking-tight flex items-center gap-2">
                                {fullFormattedDate}
                                {formatChileISODate(selectedDate) === formatChileISODate(new Date()) && (
                                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                                        Hoy
                                    </span>
                                )}
                            </h1>
                            <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
                                <span>{scopedOrders.length} órdenes en vista</span>
                                <span>•</span>
                                <span>{metrics.totalEstHours} hrs estimadas</span>
                                <span>•</span>
                                <span>{visibleMaintainers.length} mantenedores activos</span>
                            </div>
                        </div>
                    </div>

                    {/* Selector de Scope (Día vs Toda la Semana) */}
                    <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200 shrink-0">
                        <button
                            type="button"
                            onClick={() => setViewScope("day")}
                            className={`px-3 py-1 text-xs font-bold rounded-md transition-all cursor-pointer ${viewScope === "day"
                                ? "bg-white text-blue-700 shadow-xs"
                                : "text-slate-600 hover:text-slate-900"
                                }`}
                        >
                            Sólo este día
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewScope("week")}
                            className={`px-3 py-1 text-xs font-bold rounded-md transition-all cursor-pointer ${viewScope === "week"
                                ? "bg-white text-blue-700 shadow-xs"
                                : "text-slate-600 hover:text-slate-900"
                                }`}
                        >
                            Toda la semana
                        </button>
                    </div>
                </div>

                {/* ======================================================== */}
                {/* FILA 2: COL 10: BOTÓN REPORTE DIARIO EN PDF              */}
                {/* Genera y descarga el PDF con % planificadas,             */}
                {/* reprogramadas, vencidas, máquina y cronograma lista      */}
                {/* ======================================================== */}
                <div className="col-span-4 sm:col-span-4 lg:col-span-1 row-span-1">
                    <button
                        type="button"
                        onClick={handleGenerateDailyReportPDF}
                        disabled={isGeneratingPdf}
                        className="w-full h-full min-h-[50px] flex flex-col items-center justify-center p-2 rounded-xl bg-gradient-to-br from-slate-800 via-indigo-950 to-slate-900 hover:from-slate-900 hover:to-indigo-900 text-white shadow-sm hover:shadow-md transition-all cursor-pointer font-bold text-center group border border-slate-700/60 disabled:opacity-60"
                        title="Generar y descargar Reporte Diario de Mantenimiento en PDF (incluye % planificadas, reprogramadas, vencidas, máquina y cronograma lista)"
                    >
                        {isGeneratingPdf ? (
                            <>
                                <svg className="w-5 h-5 animate-spin text-indigo-400" fill="none" viewBox="0 0 24 24">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                                </svg>
                                <span className="text-[10px] leading-tight font-black uppercase tracking-wider mt-0.5 text-indigo-200">
                                    Generando...
                                </span>
                            </>
                        ) : (
                            <>
                                <svg className="w-5 h-5 text-indigo-300 group-hover:scale-110 group-hover:text-white transition-all" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                </svg>
                                <span className="text-[10px] leading-tight font-black uppercase tracking-wider mt-0.5">
                                    Reporte PDF
                                </span>
                                <span className="text-[8px] font-semibold text-indigo-300/90">
                                    {timelineItems.length} OTs
                                </span>
                            </>
                        )}
                    </button>
                </div>

                {/* ======================================================== */}
                {/* FILA 2: COL 11: BOTÓN PARA PLANIFICAR EL MANTENIMIENTO */}
                {/* Despliega pop-up con component_assignOrden.jsx */}
                {/* ======================================================== */}
                <div className="col-span-4 sm:col-span-4 lg:col-span-1 row-span-1">
                    <button
                        type="button"
                        onClick={() => setShowAssignModal(true)}
                        className="w-full h-full min-h-[50px] flex flex-col items-center justify-center p-2 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 hover:from-blue-700 hover:to-indigo-800 text-white shadow-sm hover:shadow-md transition-all cursor-pointer font-bold text-center group"
                        title="Planificar y asignar órdenes de mantenimiento"
                    >
                        <svg className="w-5 h-5 group-hover:scale-110 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                        <span className="text-[10px] leading-tight font-black uppercase tracking-wider mt-0.5">
                            Planificar
                        </span>
                    </button>
                </div>

                {/* ======================================================== */}
                {/* FILA 2: COL 12: BOTÓN PARA INICIO/FIN DE MANTENIMIENTO */}
                {/* ======================================================== */}
                <div className="col-span-4 sm:col-span-4 lg:col-span-1 row-span-1">
                    <button
                        type="button"
                        onClick={toggleMaintenanceSession}
                        className={`w-full h-full min-h-[50px] flex flex-col items-center justify-center p-2 rounded-xl text-white shadow-sm hover:shadow-md transition-all cursor-pointer font-bold text-center group ${maintenanceActive
                            ? "bg-gradient-to-br from-rose-600 to-red-700 hover:from-rose-700 hover:to-red-800 animate-pulse"
                            : "bg-gradient-to-br from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800"
                            }`}
                        title={
                            maintenanceActive
                                ? `Mantención en curso (${Math.floor(elapsedMinutes / 60)}h ${elapsedMinutes % 60}m). Clic para finalizar.`
                                : "Clic para iniciar la jornada de mantención"
                        }
                    >
                        {maintenanceActive ? (
                            <>
                                <svg className="w-5 h-5 text-white" fill="currentColor" viewBox="0 0 24 24">
                                    <path d="M6 6h12v12H6z" />
                                </svg>
                                <span className="text-[10px] leading-tight font-black uppercase tracking-wider mt-0.5">
                                    Finalizar
                                </span>
                                <span className="text-[8px] font-mono text-rose-200">
                                    {Math.floor(elapsedMinutes / 60)}h {elapsedMinutes % 60}m
                                </span>
                            </>
                        ) : (
                            <>
                                <svg className="w-5 h-5 text-white group-hover:scale-110 transition-transform" fill="currentColor" viewBox="0 0 24 24">
                                    <path d="M8 5v14l11-7z" />
                                </svg>
                                <span className="text-[10px] leading-tight font-black uppercase tracking-wider mt-0.5">
                                    Iniciar
                                </span>
                                <span className="text-[8px] font-medium text-emerald-200">
                                    Mantención
                                </span>
                            </>
                        )}
                    </button>
                </div>

                {/* ======================================================== */}
                {/* FILAS 3-7: COL 1-2: MÉTRICAS GENERALES Y DESGLOSE POR ESPECIALIDAD */}
                {/* % completadas, % reprogramadas, % no realizadas */}
                {/* ======================================================== */}
                <div className="col-span-12 lg:col-span-2 row-span-5 bg-white border border-slate-200 rounded-xl p-3 shadow-xs flex flex-col justify-between space-y-3 overflow-y-auto">
                    <div>
                        <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                            <span className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                                <svg className="w-4 h-4 text-blue-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                                </svg>
                                Métricas Plan
                            </span>
                            <span className="text-[10px] font-semibold text-slate-400 font-mono">
                                {metrics.total} OTs
                            </span>
                        </div>

                        {/* Métricas Generales */}
                        <div className="mt-3 space-y-2.5">
                            {/* % Completadas */}
                            <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-2">
                                <div className="flex items-center justify-between text-xs">
                                    <span className="font-bold text-emerald-900">% Completadas</span>
                                    <span className="text-base font-black text-emerald-700">
                                        {metrics.pctCompleted}%
                                    </span>
                                </div>
                                <div className="w-full bg-emerald-200/50 rounded-full h-1.5 mt-1 overflow-hidden">
                                    <div
                                        className="bg-emerald-600 h-full rounded-full transition-all duration-300"
                                        style={{ width: `${metrics.pctCompleted}%` }}
                                    />
                                </div>
                                <div className="text-[10px] text-emerald-700 mt-1 flex justify-between">
                                    <span>{metrics.completed} realizadas</span>
                                    <span>de {metrics.total} total</span>
                                </div>
                            </div>

                            {/* % Reprogramadas */}
                            <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-2">
                                <div className="flex items-center justify-between text-xs">
                                    <span className="font-bold text-amber-900">% Reprogramadas</span>
                                    <span className="text-base font-black text-amber-700">
                                        {metrics.pctReprogrammed}%
                                    </span>
                                </div>
                                <div className="w-full bg-amber-200/50 rounded-full h-1.5 mt-1 overflow-hidden">
                                    <div
                                        className="bg-amber-500 h-full rounded-full transition-all duration-300"
                                        style={{ width: `${metrics.pctReprogrammed}%` }}
                                    />
                                </div>
                                <div className="text-[10px] text-amber-700 mt-1 flex justify-between">
                                    <span>{metrics.reprogrammed} reprogramadas</span>
                                    <span>reprogramación</span>
                                </div>
                            </div>

                            {/* % No Realizadas */}
                            <div className="bg-rose-50/70 border border-rose-200 rounded-lg p-2">
                                <div className="flex items-center justify-between text-xs">
                                    <span className="font-bold text-rose-900">% No Realizadas</span>
                                    <span className="text-base font-black text-rose-700">
                                        {metrics.pctNotDone}%
                                    </span>
                                </div>
                                <div className="w-full bg-rose-200/50 rounded-full h-1.5 mt-1 overflow-hidden">
                                    <div
                                        className="bg-rose-500 h-full rounded-full transition-all duration-300"
                                        style={{ width: `${metrics.pctNotDone}%` }}
                                    />
                                </div>
                                <div className="text-[10px] text-rose-700 mt-1 flex justify-between">
                                    <span>{metrics.notDone} no realizadas</span>
                                    <span>vencidas o anuladas</span>
                                </div>
                            </div>
                        </div>

                        {/* Desglose por Especialidad */}
                        <div className="mt-4 pt-3 border-t border-slate-100 space-y-3">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                {effectiveSpecialityFilter.length === 0 ? "Desglose por Especialidad" : "Detalle de Especialidad"}
                            </span>

                            {/* Eléctrico */}
                            {(effectiveSpecialityFilter.length === 0 || effectiveSpecialityFilter.includes(1)) && (
                                <div className="bg-slate-50 border border-slate-200 rounded-lg p-2 text-xs">
                                    <div className="flex items-center justify-between font-bold text-slate-800">
                                        <span className="text-amber-800">
                                            Eléctrico
                                        </span>
                                        <span className="text-slate-500 font-mono text-[11px]">
                                            {metrics.elec.total} OTs
                                        </span>
                                    </div>
                                    <div className="mt-1.5 grid grid-cols-3 gap-1 text-center text-[10px]">
                                        <div className="bg-emerald-50 rounded p-1 text-emerald-800 font-bold">
                                            <div>{metrics.elec.pctCompleted}%</div>
                                            <div className="text-[8px] font-normal text-emerald-600">Comp.</div>
                                        </div>
                                        <div className="bg-amber-50 rounded p-1 text-amber-800 font-bold">
                                            <div>{metrics.elec.pctReprogrammed}%</div>
                                            <div className="text-[8px] font-normal text-amber-600">Reprog.</div>
                                        </div>
                                        <div className="bg-rose-50 rounded p-1 text-rose-800 font-bold">
                                            <div>{metrics.elec.pctNotDone}%</div>
                                            <div className="text-[8px] font-normal text-rose-600">No real.</div>
                                        </div>
                                    </div>
                                    <div className="mt-1.5 text-[10px] text-slate-500 flex justify-between">
                                        <span>Est: {metrics.elec.estHours}h</span>
                                        <span>Real: {metrics.elec.realHours}h</span>
                                    </div>
                                </div>
                            )}

                            {/* Mecánico */}
                            {(effectiveSpecialityFilter.length === 0 || effectiveSpecialityFilter.includes(2)) && (
                                <div className="bg-slate-50 border border-slate-200 rounded-lg p-2 text-xs">
                                    <div className="flex items-center justify-between font-bold text-slate-800">
                                        <span className="text-blue-800">
                                            Mecánico
                                        </span>
                                        <span className="text-slate-500 font-mono text-[11px]">
                                            {metrics.mec.total} OTs
                                        </span>
                                    </div>
                                    <div className="mt-1.5 grid grid-cols-3 gap-1 text-center text-[10px]">
                                        <div className="bg-emerald-50 rounded p-1 text-emerald-800 font-bold">
                                            <div>{metrics.mec.pctCompleted}%</div>
                                            <div className="text-[8px] font-normal text-emerald-600">Comp.</div>
                                        </div>
                                        <div className="bg-amber-50 rounded p-1 text-amber-800 font-bold">
                                            <div>{metrics.mec.pctReprogrammed}%</div>
                                            <div className="text-[8px] font-normal text-amber-600">Reprog.</div>
                                        </div>
                                        <div className="bg-rose-50 rounded p-1 text-rose-800 font-bold">
                                            <div>{metrics.mec.pctNotDone}%</div>
                                            <div className="text-[8px] font-normal text-rose-600">No real.</div>
                                        </div>
                                    </div>
                                    <div className="mt-1.5 text-[10px] text-slate-500 flex justify-between">
                                        <span>Est: {metrics.mec.estHours}h</span>
                                        <span>Real: {metrics.mec.realHours}h</span>
                                    </div>
                                </div>
                            )}

                            {/* Autónomo */}
                            {(effectiveSpecialityFilter.length === 0 || effectiveSpecialityFilter.includes(3)) && (
                                <div className="bg-slate-50 border border-slate-200 rounded-lg p-2 text-xs">
                                    <div className="flex items-center justify-between font-bold text-slate-800">
                                        <span className="text-emerald-800">
                                            Autónomo
                                        </span>
                                        <span className="text-slate-500 font-mono text-[11px]">
                                            {metrics.aut?.total || 0} OTs
                                        </span>
                                    </div>
                                    <div className="mt-1.5 grid grid-cols-3 gap-1 text-center text-[10px]">
                                        <div className="bg-emerald-50 rounded p-1 text-emerald-800 font-bold">
                                            <div>{metrics.aut?.pctCompleted || 0}%</div>
                                            <div className="text-[8px] font-normal text-emerald-600">Comp.</div>
                                        </div>
                                        <div className="bg-amber-50 rounded p-1 text-amber-800 font-bold">
                                            <div>{metrics.aut?.pctReprogrammed || 0}%</div>
                                            <div className="text-[8px] font-normal text-amber-600">Reprog.</div>
                                        </div>
                                        <div className="bg-rose-50 rounded p-1 text-rose-800 font-bold">
                                            <div>{metrics.aut?.pctNotDone || 0}%</div>
                                            <div className="text-[8px] font-normal text-rose-600">No real.</div>
                                        </div>
                                    </div>
                                    <div className="mt-1.5 text-[10px] text-slate-500 flex justify-between">
                                        <span>Est: {metrics.aut?.estHours || 0}h</span>
                                        <span>Real: {metrics.aut?.realHours || 0}h</span>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="space-y-2">
                        {/* Horas Totales Resumen */}
                        <div className="pt-2 border-t border-slate-100 bg-slate-50 p-2 rounded-lg text-center">
                            <span className="text-[9px] font-bold text-slate-400 uppercase block">
                                Horas Planificadas
                            </span>
                            <div className="text-sm font-black text-slate-800 mt-0.5">
                                {metrics.totalEstHours}h <span className="text-xs text-slate-400 font-normal">Est</span> / {metrics.totalRealHours}h <span className="text-xs text-emerald-600 font-normal">Real</span>
                            </div>
                        </div>

                        {/* Tarjeta de Estado de Sesión en Vivo */}
                        <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                            <div className="flex items-center justify-between">
                                <span className="text-[10px] font-bold uppercase text-slate-600">
                                    Estado Jornada
                                </span>
                                <span className={`w-2 h-2 rounded-full ${maintenanceActive ? "bg-emerald-500 animate-ping" : "bg-slate-400"}`} />
                            </div>
                            <div className="text-xs font-bold text-slate-900 mt-1">
                                {maintenanceActive ? "Intervención Activa" : "Parada no iniciada"}
                            </div>
                            {maintenanceActive && (
                                <div className="text-[10px] font-mono text-emerald-700 mt-0.5">
                                    Tiempo transcurrido: {Math.floor(elapsedMinutes / 60)}h {elapsedMinutes % 60}m
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {/* ======================================================== */}
                {/* FILAS 3-7: COL 3-12: SEGREGACIÓN MÁQUINAS 1 O N */}
                {/* Bloque por especialidad 1 o N -> Lista de mantenedores (OTs, tiempo est, tiempo real, % cumplimiento) */}
                {/* ======================================================== */}
                <div className="col-span-12 lg:col-span-10 row-span-5 bg-white border border-slate-200 rounded-xl p-3 shadow-xs flex flex-col space-y-3">
                    {/* Barra superior de segregación de máquinas + Búsqueda */}
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pb-2 border-b border-slate-200">
                        {/* Tabs de Máquinas */}
                        <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0 scrollbar-thin">
                            <button
                                type="button"
                                onClick={() => setSelectedMachine("all")}
                                className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${selectedMachine === "all"
                                    ? "bg-blue-600 text-white shadow-xs"
                                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                    }`}
                            >
                                Todas ({scopedOrders.length})
                            </button>

                            {machineGroups.map((mg) => (
                                <button
                                    key={mg.key}
                                    type="button"
                                    onClick={() => setSelectedMachine(mg.key)}
                                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${selectedMachine === mg.key
                                        ? "bg-blue-600 text-white shadow-xs"
                                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                        }`}
                                >
                                    <span>{mg.label}</span>
                                    <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${selectedMachine === mg.key ? "bg-blue-800 text-white" : "bg-slate-200 text-slate-800"
                                        }`}>
                                        {mg.orders.length}
                                    </span>
                                </button>
                            ))}
                        </div>

                        {/* Input de filtro de texto rápido */}
                        <div className="sm:w-60">
                            <input
                                type="text"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                placeholder="Buscar OT, mantenedor..."
                                className="input w-full text-xs py-1 h-7 bg-slate-50 border-slate-300 focus:bg-white"
                            />
                        </div>
                    </div>

                    {/* Listado de Máquinas y Bloques de Especialidad con Mantenedores */}
                    <div className="flex-1 overflow-y-auto space-y-3 pr-1 max-h-[620px]">
                        {loading ? (
                            <div className="p-8 text-center text-slate-400">
                                <span className="loading loading-spinner loading-md text-blue-600 mb-2"></span>
                                <p className="text-xs font-semibold">Cargando planificación de máquinas...</p>
                            </div>
                        ) : error ? (
                            <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs">
                                {error}
                            </div>
                        ) : machineGroups.length === 0 ? (
                            <div className="p-10 text-center border-2 border-dashed border-slate-200 rounded-xl text-slate-400">
                                <svg className="w-8 h-8 mx-auto mb-2 text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                                </svg>
                                <p className="text-xs font-semibold text-slate-600">No hay órdenes planificadas para esta selección.</p>
                                <p className="text-[11px] text-slate-400 mt-1">Usa el botón "Planificar" para asignar órdenes de trabajo a este período.</p>
                            </div>
                        ) : (
                            machineGroups
                                .filter((mg) => selectedMachine === "all" || mg.key === selectedMachine)
                                .map((mg) => {
                                    const specBreakdowns = getMaintainerBreakdownForMachine(mg.orders);

                                    return (
                                        <div
                                            key={mg.key}
                                            className="bg-slate-50/70 border border-slate-200 rounded-xl p-3 shadow-2xs space-y-3"
                                        >
                                            {/* Cabecera de Máquina */}
                                            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                                                <div className="flex items-center gap-2">
                                                    <span className="px-2 py-0.5 rounded-md bg-slate-800 text-white font-mono font-bold text-xs">
                                                        {mg.key}
                                                    </span>
                                                    <h3 className="font-extrabold text-sm text-slate-800">
                                                        {mg.label}
                                                    </h3>
                                                </div>
                                                <div className="flex items-center gap-3 text-xs text-slate-500 font-medium">
                                                    <span>
                                                        Total: <strong className="text-slate-800">{mg.orders.length}</strong> OTs
                                                    </span>
                                                    <span>•</span>
                                                    <span>
                                                        Est: <strong className="text-blue-700">{mg.orders.reduce((acc, o) => acc + getOrderHours(o), 0).toFixed(1)}h</strong>
                                                    </span>
                                                </div>
                                            </div>

                                            {/* Bloques por Especialidad 1 o N */}
                                            <div className={`grid grid-cols-1 ${effectiveSpecialityFilter.length === 0 || effectiveSpecialityFilter.length > 1 ? "md:grid-cols-2 lg:grid-cols-3" : ""} gap-3`}>
                                                {specBreakdowns
                                                    .filter((sb) => effectiveSpecialityFilter.length === 0 || effectiveSpecialityFilter.includes(Number(sb.specId)))
                                                    .map((sb) => (
                                                        <div
                                                            key={sb.specId}
                                                            className="bg-white border border-slate-200 rounded-lg p-2.5 shadow-2xs flex flex-col justify-between"
                                                        >
                                                            {/* Header Especialidad */}
                                                            <div className="flex items-center justify-between pb-1.5 border-b border-slate-100">
                                                                <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${sb.config.badge}`}>
                                                                    {sb.config.name}
                                                                </span>
                                                                <span className="text-[11px] font-semibold text-slate-500">
                                                                    {sb.totalOrders} órdenes
                                                                </span>
                                                            </div>

                                                            {/* Lista de mantenedores con órdenes asignadas, tiempo est, tiempo real y % cumplimiento */}
                                                            <div className="mt-2 space-y-2">
                                                                {sb.maintainers.length === 0 ? (
                                                                    <div className="p-3 text-center text-slate-400 text-xs italic">
                                                                        Sin mantenedores asignados en esta máquina
                                                                    </div>
                                                                ) : (
                                                                    sb.maintainers.map((m) => {
                                                                        const mKey = `${mg.key}-${sb.specId}-${m.code || "unassigned"}`;
                                                                        const isExpanded = Boolean(expandedMaintainers[mKey]);

                                                                        return (
                                                                            <div
                                                                                key={mKey}
                                                                                className="bg-slate-50 border border-slate-200 rounded-lg p-2 text-xs"
                                                                            >
                                                                                <div className="flex items-center justify-between">
                                                                                    <div className="flex items-center gap-2 min-w-0">
                                                                                        <div className="w-6 h-6 rounded-full bg-slate-700 text-white font-bold flex items-center justify-center text-[10px] shrink-0">
                                                                                            {m.name.charAt(0)}
                                                                                        </div>
                                                                                        <div className="min-w-0">
                                                                                            <div className="font-bold text-slate-800 truncate">
                                                                                                {m.name}
                                                                                            </div>
                                                                                            {m.code && (
                                                                                                <div className="text-[10px] text-slate-400 font-mono">
                                                                                                    Cod #{m.code}
                                                                                                </div>
                                                                                            )}
                                                                                        </div>
                                                                                    </div>

                                                                                    {/* Cumplimiento con Progress Bar */}
                                                                                    <div className="flex items-center gap-2">
                                                                                        <div className="text-right">
                                                                                            <span className="font-black text-slate-800">
                                                                                                {m.compliance}%
                                                                                            </span>
                                                                                            <span className="text-[9px] text-slate-400 block leading-none">
                                                                                                Cumplimiento
                                                                                            </span>
                                                                                        </div>
                                                                                        <div className="w-12 h-2 bg-slate-200 rounded-full overflow-hidden">
                                                                                            <div
                                                                                                className={`h-full ${m.compliance === 100
                                                                                                    ? "bg-emerald-500"
                                                                                                    : m.compliance > 0
                                                                                                        ? "bg-blue-500"
                                                                                                        : "bg-slate-300"
                                                                                                    }`}
                                                                                                style={{ width: `${m.compliance}%` }}
                                                                                            />
                                                                                        </div>
                                                                                    </div>
                                                                                </div>

                                                                                {/* Tiempos y Detalle */}
                                                                                <div className="mt-2 pt-1.5 border-t border-slate-200/60 flex items-center justify-between text-[11px] text-slate-600">
                                                                                    <div>
                                                                                        <strong>{m.orders.length}</strong> OTs asignadas
                                                                                    </div>
                                                                                    <div>
                                                                                        Est: <strong className="text-blue-700">{m.estHours}h</strong> | Real: <strong className="text-emerald-700">{m.realHours}h</strong>
                                                                                    </div>
                                                                                    <button
                                                                                        type="button"
                                                                                        onClick={() => toggleExpandMaintainer(mKey)}
                                                                                        className="text-blue-600 hover:text-blue-800 font-semibold cursor-pointer"
                                                                                    >
                                                                                        {isExpanded ? "Ocultar" : "Ver OTs"}
                                                                                    </button>
                                                                                </div>

                                                                                {/* Detalle desplegable de órdenes asignadas */}
                                                                                {isExpanded && (
                                                                                    <div className="mt-2 pt-2 border-t border-slate-200 space-y-1.5">
                                                                                        {m.orders.map((o) => {
                                                                                            const asigInfo = getOrderAssignmentInfo(o, viewScope === "week" ? null : selectedDateISO);
                                                                                            return (
                                                                                                <div
                                                                                                    key={o.code}
                                                                                                    className="bg-white p-1.5 rounded border border-slate-200 text-[10px] flex items-center justify-between gap-1"
                                                                                                >
                                                                                                    <div className="min-w-0">
                                                                                                        <span className="font-mono font-bold text-slate-800">
                                                                                                            #{o.code}
                                                                                                        </span>
                                                                                                        <span className="ml-1 text-slate-600 truncate">
                                                                                                            {o?.info?.Descripcion || o?.info?.descripcion || "Sin descripción"}
                                                                                                        </span>
                                                                                                        {asigInfo?.entry?.fecha_asignacion && (
                                                                                                            <span className="ml-1 text-[9px] text-slate-400">
                                                                                                                ({asigInfo.entry.fecha_asignacion})
                                                                                                            </span>
                                                                                                        )}
                                                                                                    </div>
                                                                                                    <div className="flex items-center gap-1 shrink-0">
                                                                                                        <span className="font-mono font-bold text-blue-700">
                                                                                                            {getOrderHours(o)}h
                                                                                                        </span>
                                                                                                        <span className={`px-1 rounded text-[9px] font-bold ${Number(o?.info?.status ?? o?.status) === 2
                                                                                                            ? "bg-emerald-100 text-emerald-800"
                                                                                                            : Number(o?.info?.status ?? o?.status) === 4
                                                                                                                ? "bg-rose-100 text-rose-800"
                                                                                                                : Number(o?.info?.status ?? o?.status) === 3
                                                                                                                    ? "bg-gray-100 text-gray-800"
                                                                                                                    : Number(o?.info?.status ?? o?.status) === 1
                                                                                                                        ? "bg-blue-100 text-blue-800"
                                                                                                                        : "bg-amber-100 text-amber-800"
                                                                                                            }`}>
                                                                                                            {Number(o?.info?.status ?? o?.status) === 2
                                                                                                                ? "Completada"
                                                                                                                : Number(o?.info?.status ?? o?.status) === 4
                                                                                                                    ? "No Realizada"
                                                                                                                    : Number(o?.info?.status ?? o?.status) === 3
                                                                                                                        ? "Anulada"
                                                                                                                        : Number(o?.info?.status ?? o?.status) === 1
                                                                                                                            ? "Asignada"
                                                                                                                            : "Pendiente"}
                                                                                                        </span>
                                                                                                    </div>
                                                                                                </div>
                                                                                            );
                                                                                        })}
                                                                                    </div>
                                                                                )}
                                                                            </div>
                                                                        );
                                                                    })
                                                                )}
                                                            </div>
                                                        </div>
                                                    ))}
                                            </div>
                                        </div>
                                    );
                                })
                        )}
                    </div>
                </div>



            </div>

            {/* ======================================================== */}
            {/* SEGMENTO FINAL: CRONOLOGÍA DEL MANTENIMIENTO DEL DÍA     */}
            {/* Sensible a fecha seleccionada, especialidad, máquina y búsqueda */}
            {/* ======================================================== */}
            <div id="cronologia-mantenimiento" className="mt-4 bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs space-y-4">
                {/* ---------------------------------------------------- */}
                {/* Encabezado Principal de la Cronología con Filtros Activos */}
                {/* ---------------------------------------------------- */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                    <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 via-indigo-600 to-indigo-800 text-white flex items-center justify-center shadow-sm shrink-0">
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                        </div>
                        <div>
                            <div className="flex flex-wrap items-center gap-2">
                                <h2 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
                                    Cronología del Mantenimiento
                                </h2>
                                <span className="text-xs font-extrabold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                                    {timelineItems.length} {timelineItems.length === 1 ? "intervención" : "intervenciones"}
                                </span>
                            </div>
                            <p className="text-xs text-slate-500 font-medium capitalize mt-0.5">
                                {fullFormattedDate} • Secuencia temporal de intervenciones programadas y ejecutadas
                            </p>
                        </div>
                    </div>

                    {/* Controles de Vista y Orden */}
                    <div className="flex flex-wrap items-center gap-2 self-start lg:self-center">
                        {/* Selector de Modo de Visualización (Línea de Tiempo vs Gantt) */}
                        <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                            <button
                                type="button"
                                onClick={() => setTimelineViewMode("timeline")}
                                className={`flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-md transition-all cursor-pointer ${timelineViewMode === "timeline"
                                    ? "bg-white text-blue-700 shadow-xs"
                                    : "text-slate-600 hover:text-slate-900"
                                    }`}
                                title="Ver en formato de Línea de Tiempo interactiva"
                            >
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h7" />
                                </svg>
                                <span>Línea de Tiempo</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setTimelineViewMode("gantt")}
                                className={`flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-md transition-all cursor-pointer ${timelineViewMode === "gantt"
                                    ? "bg-white text-blue-700 shadow-xs"
                                    : "text-slate-600 hover:text-slate-900"
                                    }`}
                                title="Ver en formato de Bloques Horarios / Gantt"
                            >
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7m0 10a2 2 0 002 2h2a2 2 0 002-2V7a2 2 0 00-2-2h-2a2 2 0 00-2 2" />
                                </svg>
                                <span>Bloques Horarios</span>
                            </button>
                        </div>

                        {/* Botón de Orden Cronológico */}
                        <button
                            type="button"
                            onClick={() => setTimelineSortOrder((prev) => (prev === "asc" ? "desc" : "asc"))}
                            className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors border border-slate-200 cursor-pointer"
                            title={`Cambiar orden cronológico (actual: ${timelineSortOrder === "asc" ? "Ascendente 00:00 → 23:59" : "Descendente"})`}
                        >
                            <svg className="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={timelineSortOrder === "asc" ? "M3 4h13M3 8h9m-9 4h6m4 0l4-4m0 0l4 4m-4-4v12" : "M3 4h13M3 8h9m-9 4h9m5-4v12m0 0l-4-4m4 4l4-4"} />
                            </svg>
                            <span>{timelineSortOrder === "asc" ? "00:00 → 23:59" : "Más recientes"}</span>
                        </button>

                        {/* Botón Descargar Reporte Diario PDF */}
                        <button
                            type="button"
                            onClick={handleGenerateDailyReportPDF}
                            disabled={isGeneratingPdf}
                            className="flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-lg bg-gradient-to-r from-indigo-50 to-blue-50 hover:from-indigo-100 hover:to-blue-100 text-indigo-900 border border-indigo-200/80 transition-all cursor-pointer shadow-2xs hover:shadow-xs disabled:opacity-50"
                            title="Descargar Reporte Diario de Mantenimiento en formato PDF"
                        >
                            {isGeneratingPdf ? (
                                <>
                                    <svg className="w-3.5 h-3.5 animate-spin text-indigo-600" fill="none" viewBox="0 0 24 24">
                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                                    </svg>
                                    <span>Generando...</span>
                                </>
                            ) : (
                                <>
                                    <svg className="w-3.5 h-3.5 text-indigo-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                    </svg>
                                    <span>Reporte PDF</span>
                                </>
                            )}
                        </button>
                    </div>
                </div>

                {/* ---------------------------------------------------- */}
                {/* Barra de Filtros Sensibles Activos + Resumen KPI     */}
                {/* ---------------------------------------------------- */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-50/80 border border-slate-200/80 rounded-xl p-3 text-xs">
                    {/* Indicadores de Filtros Activos que condicionan esta Cronología */}
                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mr-1">
                            Filtros aplicados:
                        </span>

                        {/* Píldora de Día */}
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-100/70 text-blue-900 border border-blue-200 font-bold text-[11px]">
                            <svg className="w-3 h-3 text-blue-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                            </svg>
                            {selectedDateISO}
                        </span>

                        {/* Píldora de Especialidad */}
                        {effectiveSpecialityFilter.length > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold text-[11px] bg-blue-100 text-blue-900 border border-blue-300">
                                <span>
                                    Esp: {effectiveSpecialityFilter.map((id) => getSpecialityConfig(id)?.shortName || id).join(", ")}
                                </span>
                                {isAdmin && (
                                    <button
                                        type="button"
                                        onClick={() => setSpecialityFilter([])}
                                        className="hover:text-rose-700 ml-0.5 cursor-pointer font-bold"
                                        title="Quitar filtro de especialidad"
                                    >
                                        ×
                                    </button>
                                )}
                            </span>
                        ) : (
                            <span className="px-2 py-0.5 rounded-full bg-slate-200/60 text-slate-600 font-medium text-[11px]">
                                Todas las especialidades
                            </span>
                        )}

                        {/* Píldora de Máquina */}
                        {selectedMachine !== "all" ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-900 border border-indigo-300 font-bold text-[11px]">
                                <span>Máquina: {MACHINES[selectedMachine] || SERVICES[selectedMachine] || selectedMachine}</span>
                                <button
                                    type="button"
                                    onClick={() => setSelectedMachine("all")}
                                    className="hover:text-rose-700 ml-0.5 cursor-pointer font-bold"
                                    title="Quitar filtro de máquina"
                                >
                                    ×
                                </button>
                            </span>
                        ) : (
                            <span className="px-2 py-0.5 rounded-full bg-slate-200/60 text-slate-600 font-medium text-[11px]">
                                Todas las máquinas
                            </span>
                        )}

                        {/* Píldora de Búsqueda de Texto */}
                        {searchTerm.trim() && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-bold text-[11px]">
                                <span>Búsqueda: "{searchTerm}"</span>
                                <button
                                    type="button"
                                    onClick={() => setSearchTerm("")}
                                    className="hover:text-rose-700 ml-0.5 cursor-pointer font-bold"
                                    title="Limpiar búsqueda"
                                >
                                    ×
                                </button>
                            </span>
                        )}

                        {/* Estado de la Sesión en Vivo */}
                        {maintenanceActive && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold text-[11px]">
                                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                                <span>En Vivo (T0 {formatClockTime(new Date(maintenanceStartTime))})</span>
                            </span>
                        )}

                        {/* Botón rápido para restablecer filtros si hay alguno activo */}
                        {(selectedMachine !== "all" || searchTerm.trim() || (isAdmin && specialityFilter.length > 0)) && (
                            <button
                                type="button"
                                onClick={handleResetChronologyFilters}
                                className="text-[11px] font-bold text-blue-700 hover:text-blue-900 hover:underline cursor-pointer ml-1"
                            >
                                Restablecer filtros
                            </button>
                        )}
                    </div>

                    {/* Resumen de Horas de la Cronología */}
                    <div className="flex items-center gap-3 font-semibold text-slate-600 shrink-0 border-t md:border-t-0 pt-2 md:pt-0">
                        <div>
                            <span>Avance: </span>
                            <strong className="text-emerald-700 font-extrabold">{chronologyStats.pctCompleted}%</strong>
                        </div>
                        <span>•</span>
                        <div>
                            <span>Horas: </span>
                            <strong className="text-blue-700 font-bold">{chronologyStats.totalEst}h</strong> Est / <strong className="text-emerald-700 font-bold">{chronologyStats.totalReal}h</strong> Real
                        </div>
                    </div>
                </div>

                {/* ---------------------------------------------------- */}
                {/* Pestañas de Filtro Rápido por Estado de Orden       */}
                {/* ---------------------------------------------------- */}
                <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 pb-2">
                    <button
                        type="button"
                        onClick={() => setTimelineStatusFilter("all")}
                        className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${timelineStatusFilter === "all"
                            ? "bg-slate-800 text-white shadow-xs"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                            }`}
                    >
                        <span>Todas</span>
                        <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${timelineStatusFilter === "all" ? "bg-slate-900 text-white" : "bg-slate-200 text-slate-700"}`}>
                            {chronologyStats.total}
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setTimelineStatusFilter("completed")}
                        className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${timelineStatusFilter === "completed"
                            ? "bg-emerald-600 text-white shadow-xs"
                            : "bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200"
                            }`}
                    >
                        <span>Completadas</span>
                        <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${timelineStatusFilter === "completed" ? "bg-emerald-800 text-white" : "bg-emerald-200 text-emerald-900"}`}>
                            {chronologyStats.completed}
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setTimelineStatusFilter("in_progress")}
                        className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${timelineStatusFilter === "in_progress"
                            ? "bg-blue-600 text-white shadow-xs"
                            : "bg-blue-50 text-blue-800 hover:bg-blue-100 border border-blue-200"
                            }`}
                    >
                        <span>En Curso / Asignadas</span>
                        <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${timelineStatusFilter === "in_progress" ? "bg-blue-800 text-white" : "bg-blue-200 text-blue-900"}`}>
                            {chronologyStats.inProgress}
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setTimelineStatusFilter("reprogrammed")}
                        className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${timelineStatusFilter === "reprogrammed"
                            ? "bg-amber-500 text-white shadow-xs"
                            : "bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200"
                            }`}
                    >
                        <span>Reprogramadas</span>
                        <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${timelineStatusFilter === "reprogrammed" ? "bg-amber-700 text-white" : "bg-amber-200 text-amber-900"}`}>
                            {chronologyStats.reprogrammed}
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setTimelineStatusFilter("not_done")}
                        className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${timelineStatusFilter === "not_done"
                            ? "bg-rose-600 text-white shadow-xs"
                            : "bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200"
                            }`}
                    >
                        <span>No Realizadas</span>
                        <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${timelineStatusFilter === "not_done" ? "bg-rose-800 text-white" : "bg-rose-200 text-rose-900"}`}>
                            {chronologyStats.notDone}
                        </span>
                    </button>
                </div>

                {/* ---------------------------------------------------- */}
                {/* VISTA 1: LÍNEA DE TIEMPO INTERACTIVA (VERTICAL TRACK) */}
                {/* ---------------------------------------------------- */}
                {timelineViewMode === "timeline" && (
                    <div className="pt-2">
                        {displayedTimelineItems.length === 0 ? (
                            <div className="p-10 text-center border-2 border-dashed border-slate-200 rounded-xl bg-slate-50/50">
                                <svg className="w-10 h-10 mx-auto mb-2 text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                </svg>
                                <h4 className="text-sm font-bold text-slate-700">
                                    No hay intervenciones en la cronología para los filtros actuales.
                                </h4>
                                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                                    {selectedMachine !== "all" || searchTerm.trim() || (isAdmin && specialityFilter.length > 0)
                                        ? "Intenta restablecer los filtros de máquina, especialidad o búsqueda para ver más órdenes de este día."
                                        : "No se registran órdenes asignadas o ejecutadas en la fecha seleccionada. Puedes planificar nuevas órdenes con el botón superior."}
                                </p>
                                <div className="mt-3 flex items-center justify-center gap-2">
                                    {(selectedMachine !== "all" || searchTerm.trim() || (isAdmin && specialityFilter.length > 0)) && (
                                        <button
                                            type="button"
                                            onClick={handleResetChronologyFilters}
                                            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer"
                                        >
                                            Restablecer filtros
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => setShowAssignModal(true)}
                                        className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 transition-colors cursor-pointer"
                                    >
                                        Planificar órdenes para este día
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div className="relative pl-6 sm:pl-8 space-y-4 before:absolute before:left-3 sm:before:left-4 before:top-3 before:bottom-3 before:w-0.5 before:bg-gradient-to-b before:from-blue-500 before:via-indigo-400 before:to-slate-300">
                                {displayedTimelineItems.map((item, idx) => {
                                    const isExpanded = Boolean(expandedTimelineSubtasks[item.code]);
                                    const isComp = item.status === 2;
                                    const isReprog = item.isReprogrammed;
                                    const isNotDone = item.status === 4 || item.status === 3;
                                    const isInProg = !isComp && !isReprog && !isNotDone;

                                    return (
                                        <div key={`${item.code}-${idx}`} className="relative group">
                                            {/* Nodo del Hito en la Línea de Tiempo */}
                                            <div
                                                className={`absolute -left-6 sm:-left-8 top-3.5 w-6 h-6 rounded-full border-2 flex items-center justify-center transition-transform group-hover:scale-110 shadow-xs z-10 ${isComp
                                                    ? "bg-emerald-500 border-white text-white ring-2 ring-emerald-200"
                                                    : isReprog
                                                        ? "bg-amber-500 border-white text-white ring-2 ring-amber-200"
                                                        : isNotDone
                                                            ? "bg-rose-500 border-white text-white ring-2 ring-rose-200"
                                                            : isInProg
                                                                ? "bg-blue-600 border-white text-white ring-2 ring-blue-200"
                                                                : "bg-slate-400 border-white text-white"
                                                    }`}
                                                title={
                                                    isComp
                                                        ? "Orden Completada"
                                                        : isReprog
                                                            ? "Orden Reprogramada"
                                                            : isNotDone
                                                                ? "Orden No Realizada"
                                                                : "Orden En Curso / Asignada"
                                                }
                                            >
                                                {isComp ? (
                                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                                    </svg>
                                                ) : isReprog ? (
                                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                                                    </svg>
                                                ) : isNotDone ? (
                                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                                                    </svg>
                                                ) : (
                                                    <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 24 24">
                                                        <path d="M8 5v14l11-7z" />
                                                    </svg>
                                                )}
                                            </div>

                                            {/* Tarjeta de la Intervención */}
                                            <div className="bg-slate-50/70 hover:bg-white border border-slate-200 hover:border-blue-300 rounded-xl p-3.5 shadow-2xs hover:shadow-md transition-all space-y-2.5">
                                                {/* Fila Superior: Horarios + Códigos + Badges de Máquina y Especialidad */}
                                                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/80">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        {/* Timestamp del Hito */}
                                                        <div className="flex items-center gap-1.5 font-mono text-xs font-bold text-slate-800 bg-white border border-slate-200 px-2.5 py-1 rounded-md shadow-2xs">
                                                            <svg className="w-3.5 h-3.5 text-blue-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3" />
                                                            </svg>
                                                            {item.hasExactStartTime ? (
                                                                <span>
                                                                    {item.clockStart}
                                                                    {item.hasExactEndTime && item.clockEnd && (
                                                                        <span className="text-slate-400 font-normal"> → {item.clockEnd}</span>
                                                                    )}
                                                                </span>
                                                            ) : (
                                                                <span className="text-slate-500 font-sans text-[11px] font-semibold">
                                                                    Planificada para la jornada
                                                                </span>
                                                            )}
                                                        </div>

                                                        {/* Timestamp Relativo T+ (si existe T0) */}
                                                        {item.relativeStr && item.relativeStr !== "--" && (
                                                            <span className="font-mono text-[10px] font-extrabold px-2 py-0.5 rounded bg-blue-100/80 text-blue-800 border border-blue-200">
                                                                {item.relativeStr}
                                                            </span>
                                                        )}

                                                        {/* Número de OT */}
                                                        <span className="font-mono font-black text-sm text-slate-900 bg-slate-200/70 px-2 py-0.5 rounded">
                                                            #{item.code}
                                                        </span>

                                                        {/* Badge de Máquina */}
                                                        <span className="px-2 py-0.5 rounded font-mono font-bold text-xs bg-slate-800 text-white">
                                                            {item.machineCode}
                                                        </span>
                                                        <span className="text-xs font-bold text-slate-700 hidden sm:inline">
                                                            {item.machineName}
                                                        </span>

                                                        {/* Badge de Especialidad */}
                                                        {item.speciality && (
                                                            <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${getSpecialityConfig(item.speciality)?.badge || "bg-slate-100 text-slate-800 border-slate-300"}`}>
                                                                {getSpecialityConfig(item.speciality)?.shortName || `Esp ${item.speciality}`}
                                                            </span>
                                                        )}
                                                    </div>

                                                    {/* Badge de Estado */}
                                                    <div className="shrink-0">
                                                        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-black uppercase tracking-wider border shadow-2xs ${isComp
                                                            ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                                                            : isReprog
                                                                ? "bg-amber-100 text-amber-900 border-amber-300"
                                                                : isNotDone
                                                                    ? "bg-rose-100 text-rose-800 border-rose-300"
                                                                    : "bg-blue-100 text-blue-800 border-blue-300"
                                                            }`}>
                                                            {isComp
                                                                ? "Completada"
                                                                : isReprog
                                                                    ? "Reprogramada"
                                                                    : item.status === 4
                                                                        ? "No Realizada"
                                                                        : item.status === 3
                                                                            ? "Anulada"
                                                                            : item.status === 1
                                                                                ? "Asignada"
                                                                                : "Pendiente"}
                                                        </span>
                                                    </div>
                                                </div>

                                                {/* Descripción de la OT y Unidad de Máquina */}
                                                <div>
                                                    <p className="text-xs sm:text-sm font-semibold text-slate-800 leading-snug">
                                                        {item.description}
                                                    </p>
                                                    <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                                                        {item.machineDesc}
                                                    </p>
                                                </div>

                                                {/* Motivo de Reprogramación si aplica */}
                                                {isReprog && item.motivoReprogramacion && (
                                                    <div className="bg-amber-50 border border-amber-200 rounded-lg p-2 text-xs text-amber-900 flex items-start gap-2">
                                                        <svg className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                                        </svg>
                                                        <div>
                                                            <strong className="font-bold">Motivo Reprogramación:</strong> {item.motivoReprogramacion}
                                                        </div>
                                                    </div>
                                                )}

                                                {/* Fila Inferior: Mantenedor Asignado + Métricas Horarias + Despliegue de Subtareas */}
                                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-200/70 text-xs">
                                                    {/* Mantenedor */}
                                                    <div className="flex items-center gap-2">
                                                        <div className="w-6 h-6 rounded-full bg-gradient-to-br from-indigo-600 to-blue-700 text-white font-bold flex items-center justify-center text-[10px] shadow-2xs shrink-0">
                                                            {item.maintainerName.charAt(0)}
                                                        </div>
                                                        <div>
                                                            <span className="font-bold text-slate-800">
                                                                {item.maintainerName}
                                                            </span>
                                                            {item.maintainerCode && (
                                                                <span className="text-[10px] text-slate-400 font-mono ml-1.5">
                                                                    Cod #{item.maintainerCode}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>

                                                    {/* Tiempos y Desviación */}
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <div className="bg-white border border-slate-200 px-2 py-0.5 rounded text-[11px] font-semibold text-slate-700">
                                                            Est: <strong className="text-blue-700">{item.estHours}h</strong> | Real: <strong className="text-emerald-700">{item.realHours}h</strong>
                                                        </div>

                                                        {item.deviationHours !== null && (
                                                            <span className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded border ${item.deviationHours <= 0
                                                                ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                                                : "bg-amber-50 text-amber-800 border-amber-200"
                                                                }`} title="Desviación de tiempo (Real - Estimado)">
                                                                {item.deviationHours <= 0 ? `${item.deviationHours}h a tiempo` : `+${item.deviationHours}h sobretiempo`}
                                                            </span>
                                                        )}

                                                        {/* Botón para desplegar subtareas */}
                                                        {item.tasks && item.tasks.length > 0 && (
                                                            <button
                                                                type="button"
                                                                onClick={() => toggleTimelineSubtask(item.code)}
                                                                className="text-xs font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-2.5 py-1 rounded-md transition-colors cursor-pointer flex items-center gap-1"
                                                            >
                                                                <span>{item.tasks.length} {item.tasks.length === 1 ? "subtarea" : "subtareas"}</span>
                                                                <svg className={`w-3.5 h-3.5 transition-transform ${isExpanded ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                                                </svg>
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Detalle Desplegable de Subtareas de la OT */}
                                                {isExpanded && item.tasks && item.tasks.length > 0 && (
                                                    <div className="mt-2 pt-2 border-t border-slate-200 space-y-1.5 bg-white p-2.5 rounded-lg border border-slate-100">
                                                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                                            Detalle de Subtareas de la Orden #{item.code}
                                                        </div>
                                                        {item.tasks.map((task, tIdx) => {
                                                            const tComp = Number(task.status) === 2;
                                                            const tDesc = task.descripcion || task.name || task["Descripcion"] || `Subtarea #${tIdx + 1}`;
                                                            const tEst = task["Hs Estim"] ?? task.h_estimadas ?? 0;
                                                            const tEnd = task.completed_at || task.date_completed || task.fecha_fin;

                                                            return (
                                                                <div
                                                                    key={tIdx}
                                                                    className="flex items-center justify-between gap-2 p-1.5 rounded bg-slate-50 border border-slate-200/70 text-xs"
                                                                >
                                                                    <div className="flex items-center gap-2 min-w-0">
                                                                        <span className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${tComp ? "bg-emerald-500 text-white" : "bg-slate-300 text-slate-700"}`}>
                                                                            {tComp ? (
                                                                                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                                                                </svg>
                                                                            ) : (
                                                                                <span className="text-[9px] font-bold">{tIdx + 1}</span>
                                                                            )}
                                                                        </span>
                                                                        <span className="font-medium text-slate-700 truncate">
                                                                            {tDesc}
                                                                        </span>
                                                                    </div>
                                                                    <div className="flex items-center gap-2 shrink-0 text-[10px] text-slate-500">
                                                                        {tEst > 0 && <span>{tEst}h est</span>}
                                                                        {tEnd && <span className="font-mono text-emerald-700 font-semibold">{formatClockTime(parseDateWithTime(tEnd).date)}</span>}
                                                                        <span className={`px-1.5 py-0.2 rounded font-bold ${tComp ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>
                                                                            {tComp ? "Lista" : "Pendiente"}
                                                                        </span>
                                                                    </div>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}

                {/* ---------------------------------------------------- */}
                {/* VISTA 2: BLOQUES HORARIOS / GANTT                    */}
                {/* ---------------------------------------------------- */}
                {timelineViewMode === "gantt" && (
                    <div className="pt-2 space-y-3">
                        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 overflow-x-auto">
                            <div className="min-w-[650px]">
                                {/* Regla de Horas (07:00 a 20:00 o dinámico) */}
                                <div className="relative flex items-center justify-between border-b border-slate-300 pb-1.5 mb-2 font-mono text-[10px] text-slate-500 font-bold select-none">
                                    {ganttWindow.hours.map((h) => (
                                        <div key={h} className="text-center w-8 shrink-0">
                                            {String(h).padStart(2, "0")}:00
                                        </div>
                                    ))}
                                </div>

                                {/* Contenedor de Carriles de Órdenes */}
                                <div className="relative space-y-2 py-1">
                                    {/* Línea de Hora Actual (si el día seleccionado es hoy) */}
                                    {(() => {
                                        const isToday = selectedDateISO === formatChileISODate(new Date());
                                        const now = new Date();
                                        const nowH = now.getHours() + now.getMinutes() / 60;
                                        if (isToday && nowH >= ganttWindow.minH && nowH <= ganttWindow.maxH) {
                                            const leftPct = ((nowH - ganttWindow.minH) / ganttWindow.totalH) * 100;
                                            return (
                                                <div
                                                    style={{ left: `${leftPct}%` }}
                                                    className="absolute top-0 bottom-0 w-0.5 bg-rose-500 z-20 pointer-events-none"
                                                    title={`Hora actual: ${formatClockTime(now)}`}
                                                >
                                                    <span className="absolute -top-3 -left-3.5 bg-rose-600 text-white font-mono text-[8px] font-black px-1 rounded shadow-xs">
                                                        AHORA
                                                    </span>
                                                </div>
                                            );
                                        }
                                        return null;
                                    })()}

                                    {/* Línea de T0 (Inicio de Parada/Mantenimiento) */}
                                    {(() => {
                                        if (t0Date) {
                                            const t0H = t0Date.getHours() + t0Date.getMinutes() / 60;
                                            if (t0H >= ganttWindow.minH && t0H <= ganttWindow.maxH) {
                                                const leftPct = ((t0H - ganttWindow.minH) / ganttWindow.totalH) * 100;
                                                return (
                                                    <div
                                                        style={{ left: `${leftPct}%` }}
                                                        className="absolute top-0 bottom-0 w-0.5 bg-emerald-600 border-l border-dashed border-emerald-400 z-20 pointer-events-none"
                                                        title={`Inicio de Mantención T0: ${formatClockTime(t0Date)}`}
                                                    >
                                                        <span className="absolute -top-3 -left-2 bg-emerald-600 text-white font-mono text-[8px] font-black px-1 rounded shadow-xs">
                                                            T0
                                                        </span>
                                                    </div>
                                                );
                                            }
                                        }
                                        return null;
                                    })()}

                                    {displayedTimelineItems
                                        .filter((item) => item.hasExactStartTime && item.startTime)
                                        .map((item, idx) => {
                                            const startH = item.startTime.getHours() + item.startTime.getMinutes() / 60;
                                            const duration = item.realHours > 0 ? item.realHours : (item.estHours > 0 ? item.estHours : 1);
                                            const endH = item.endTime && item.hasExactEndTime
                                                ? (item.endTime.getHours() + item.endTime.getMinutes() / 60)
                                                : startH + duration;

                                            const leftPct = Math.max(0, Math.min(100, ((startH - ganttWindow.minH) / ganttWindow.totalH) * 100));
                                            const widthPct = Math.max(3, Math.min(100 - leftPct, (Math.max(0.5, endH - startH) / ganttWindow.totalH) * 100));

                                            const isComp = item.status === 2;
                                            const isReprog = item.isReprogrammed;
                                            const isNotDone = item.status === 4 || item.status === 3;

                                            return (
                                                <div key={`${item.code}-gantt-${idx}`} className="relative h-9 flex items-center bg-white/70 rounded-lg border border-slate-200/60 p-1">
                                                    <div
                                                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                                        className={`absolute h-7 rounded-md p-1 flex items-center justify-between text-white shadow-xs truncate cursor-pointer transition-all hover:ring-2 hover:ring-offset-1 hover:z-30 ${isComp
                                                            ? "bg-gradient-to-r from-emerald-600 to-teal-600 ring-emerald-300"
                                                            : isReprog
                                                                ? "bg-gradient-to-r from-amber-500 to-orange-500 ring-amber-300"
                                                                : isNotDone
                                                                    ? "bg-gradient-to-r from-rose-600 to-red-600 ring-rose-300"
                                                                    : "bg-gradient-to-r from-blue-600 to-indigo-600 ring-blue-300"
                                                            }`}
                                                        title={`#${item.code} - ${item.machineName} (${item.maintainerName}) [${item.clockStart} → ${item.clockEnd || "--:--"}]`}
                                                    >
                                                        <div className="flex items-center gap-1 min-w-0">
                                                            <span className="font-mono font-black text-[10px]">
                                                                #{item.code}
                                                            </span>
                                                            <span className="text-[10px] font-bold truncate hidden sm:inline">
                                                                {item.machineCode}
                                                            </span>
                                                        </div>
                                                        <span className="font-mono text-[9px] font-bold text-white/90 shrink-0 ml-1">
                                                            {duration.toFixed(1)}h
                                                        </span>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                </div>
                            </div>
                        </div>

                        {/* Listado de Órdenes Planificadas para el Día pero sin hora de inicio específica */}
                        {displayedTimelineItems.some((item) => !item.hasExactStartTime) && (
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                                    <svg className="w-3.5 h-3.5 text-blue-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                    </svg>
                                    Órdenes Planificadas sin Horario Fijo Registrado ({displayedTimelineItems.filter((i) => !i.hasExactStartTime).length})
                                </h4>
                                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                                    {displayedTimelineItems
                                        .filter((item) => !item.hasExactStartTime)
                                        .map((item) => (
                                            <div key={item.code} className="bg-white border border-slate-200 rounded-lg p-2 text-xs flex flex-col justify-between shadow-2xs">
                                                <div className="flex items-center justify-between">
                                                    <span className="font-mono font-bold text-slate-900">
                                                        #{item.code}
                                                    </span>
                                                    <span className="px-1.5 py-0.2 rounded font-mono font-bold text-[10px] bg-slate-800 text-white">
                                                        {item.machineCode}
                                                    </span>
                                                </div>
                                                <p className="text-slate-600 truncate mt-1 text-[11px]">
                                                    {item.description}
                                                </p>
                                                <div className="flex items-center justify-between text-[10px] text-slate-500 mt-1 pt-1 border-t border-slate-100">
                                                    <span>{item.maintainerName}</span>
                                                    <strong className="text-blue-700">{item.estHours}h est</strong>
                                                </div>
                                            </div>
                                        ))}
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* ======================================================== */}
            {/* POP-UP MODAL: ASIGNACIÓN Y PLANIFICACIÓN DE ÓRDENES */}
            {/* Implementa component_assignOrden.jsx */}
            {/* ======================================================== */}
            {showAssignModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-1 sm:p-4 overflow-y-auto">
                    <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-8xl max-h-[98vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
                        {/* Cabecera del Pop-Up */}
                        <div className="flex items-center justify-between bg-slate-900 text-white px-5 py-1 border-b border-slate-800 shrink-0">
                            <div className="flex items-center gap-2.5">
                                <div className="p-2 bg-blue-600 rounded-lg text-white">
                                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                                    </svg>
                                </div>
                                <div>
                                    <h2 className="text-sm sm:text-base font-bold text-white tracking-wide">
                                        Planificación y Asignación de Órdenes de Mantenimiento
                                    </h2>
                                    <p className="text-xs text-slate-300">
                                        Asigna órdenes disponibles a los mantenedores para la fecha planificada ({formatChileDate(selectedDate)})
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    setShowAssignModal(false);
                                    loadData();
                                }}
                                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
                                title="Cerrar ventana"
                            >
                                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                </svg>
                            </button>
                        </div>

                        {/* Contenido del Pop-Up con AssignOrden */}
                        <div className="flex-1 overflow-y-auto p-4 bg-slate-50">
                            <AssignOrden
                                onClose={() => {
                                    setShowAssignModal(false);
                                    loadData();
                                }}
                                initialSpeciality={effectiveSpecialityFilter.length === 1 ? effectiveSpecialityFilter[0] : undefined}
                                selectedDate={selectedDate}
                                onAssignSuccess={() => {
                                    loadData();
                                }}
                            />
                        </div>
                    </div>
                </div>
            )}

            {/* Notificación Toast flotante de generación de Reporte PDF */}
            {pdfNotice && (
                <div
                    className={`fixed bottom-5 right-5 z-50 flex items-center gap-3 px-4 py-3 rounded-xl shadow-xl border text-sm font-semibold transition-all ${pdfNotice.type === "success"
                        ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                        : pdfNotice.type === "error"
                            ? "bg-rose-50 border-rose-300 text-rose-900"
                            : "bg-indigo-50 border-indigo-300 text-indigo-900"
                        }`}
                >
                    {pdfNotice.type === "info" && (
                        <svg className="w-5 h-5 animate-spin text-indigo-600 shrink-0" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                        </svg>
                    )}
                    {pdfNotice.type === "success" && (
                        <svg className="w-5 h-5 text-emerald-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                        </svg>
                    )}
                    {pdfNotice.type === "error" && (
                        <svg className="w-5 h-5 text-rose-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    )}
                    <span>{pdfNotice.message}</span>
                </div>
            )}
        </div>
    );
}