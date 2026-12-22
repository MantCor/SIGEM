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

import { getSpeciality, useSpecialities } from "@/utils/specialities";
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
import ChangePlanDialog from "@/components/planificacion/ChangePlanDialog";
import { downloadDailyReportPdf } from "@/components/DailyReportPDF";

// ==========================================
// Constantes de Dominio y Configuración
// ==========================================

// Los nombres cortos y colores vienen de la lista común de especialidades.
const getSpecialityConfig = (specId) => {
    const speciality = getSpeciality(specId);
    return speciality && { ...speciality, shortName: speciality.short };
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
        currentPlanISO: getOrderAssignmentInfo(order).iso,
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
            // Quitarla de la planificación no la planifica para ese día.
            if (a?.accion === "liberada") return false;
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

/** Texto y colores del estado de una orden. */
const describeOrderState = (status, isReprogrammed = false) => {
    if (status === 2) return { label: "Completada", tag: "bg-ok-soft text-ok-ink" };
    if (isReprogrammed) return { label: "Reprogramada", tag: "bg-warn-soft text-warn-ink" };
    if (status === 4) return { label: "No realizada", tag: "bg-bad-soft text-bad-ink" };
    if (status === 3) return { label: "Anulada", tag: "bg-hover text-ink-2" };
    if (status === 1) return { label: "Asignada", tag: "bg-accent-soft text-accent-ink" };
    return { label: "Pendiente", tag: "bg-hover text-ink-2" };
};

const NOTICE_CLASS =
    "fixed right-3 bottom-8 left-3 z-50 rounded-xl border border-current px-4 py-3 text-sm font-semibold shadow-xl sm:left-auto sm:max-w-sm";

function Chevron({ left, down }) {
    return (
        <svg
            aria-hidden="true"
            className={`size-5 shrink-0 ${left ? "rotate-180" : down ? "rotate-90" : ""}`}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
        >
            <path d="m9 5 7 7-7 7" />
        </svg>
    );
}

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
    const [changingOrder, setChangingOrder] = useState(null);
    const [planNotice, setPlanNotice] = useState("");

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
        window.addEventListener("orders:changed", loadData);
        return () => window.removeEventListener("orders:changed", loadData);
    }, [loadData]);

    useEffect(() => {
        if (!planNotice) return undefined;
        const timer = setTimeout(() => setPlanNotice(""), 6000);
        return () => clearTimeout(timer);
    }, [planNotice]);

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

    const specialities = useSpecialities();
    // Lista dinámica de especialidades (soporta N especialidades desde configuración y datos de órdenes/usuarios)
    const availableSpecialities = useMemo(() => {
        const map = new Map();

        // 1. Configuraciones base predeterminadas
        specialities.forEach(({ id }) => map.set(id, getSpecialityConfig(id)));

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
    }, [specialities, orders, maintainers]);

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

        const bySpec = Object.fromEntries(
            availableSpecialities.map(({ id }) => [
                id,
                { total: 0, completed: 0, reprogrammed: 0, notDone: 0, estHours: 0, orders: [] },
            ]),
        );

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
            bySpeciality: availableSpecialities.map((speciality) => ({
                ...speciality,
                ...calcSpecPct(
                    bySpec[speciality.id],
                    calculateRealHoursDelta(bySpec[speciality.id].orders, targetDay),
                ),
            })),
        };
    }, [scopedOrders, selectedDateISO, viewScope, availableSpecialities]);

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

    // Marcas verticales de la vista por horario: ahora y comienzo de la mantención
    const now = new Date();
    const hourOf = (date) => date.getHours() + date.getMinutes() / 60;
    const ganttMarks = [
        t0Date && {
            id: "start",
            label: "Inicio",
            title: `Inicio de la mantención: ${formatClockTime(t0Date)}`,
            at: hourOf(t0Date),
            line: "bg-ok",
            badge: "bg-ok-soft text-ok-ink",
        },
        selectedDateISO === formatChileISODate(now) && {
            id: "now",
            label: "Ahora",
            title: `Hora actual: ${formatClockTime(now)}`,
            at: hourOf(now),
            line: "bg-accent-ink",
            badge: "bg-accent text-white",
        },
    ].filter((mark) => mark && mark.at >= ganttWindow.minH && mark.at <= ganttWindow.maxH);

    const specialityLabel =
        specialityFilter.length === 0
            ? "Todas las especialidades"
            : specialityFilter.map((id) => getSpecialityConfig(id)?.name || `Especialidad ${id}`).join(", ");
    const sessionTime = `${Math.floor(elapsedMinutes / 60)} h ${elapsedMinutes % 60} min`;
    const isSelectedToday = selectedDateISO === formatChileISODate(new Date());
    const hasPlanFilters =
        selectedMachine !== "all" || Boolean(searchTerm.trim()) || (isAdmin && specialityFilter.length > 0);
    const planResults = [
        { label: "Completadas", count: metrics.completed, pct: metrics.pctCompleted, dot: "bg-ok" },
        { label: "Reprogramadas", count: metrics.reprogrammed, pct: metrics.pctReprogrammed, dot: "bg-warn" },
        { label: "No realizadas", count: metrics.notDone, pct: metrics.pctNotDone, dot: "bg-bad" },
    ];
    const timelineFilters = [
        { id: "all", label: "Todas", count: chronologyStats.total },
        { id: "completed", label: "Completadas", count: chronologyStats.completed },
        { id: "in_progress", label: "En curso o asignadas", count: chronologyStats.inProgress },
        { id: "reprogrammed", label: "Reprogramadas", count: chronologyStats.reprogrammed },
        { id: "not_done", label: "No realizadas", count: chronologyStats.notDone },
    ];

    return (
        <div className="space-y-3 p-2 sm:p-4">
            {/* Día elegido y acciones */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="flex flex-wrap items-center gap-2 text-xl font-bold sm:text-2xl">
                        <span className="first-letter:uppercase inline-block">{fullFormattedDate}</span>
                        {isSelectedToday ? <span className="tag bg-accent-soft text-accent-ink">Hoy</span> : null}
                    </h1>
                    <p className="muted">
                        {scopedOrders.length} {scopedOrders.length === 1 ? "orden" : "órdenes"}
                        {viewScope === "week" ? " en la semana" : ""} · {metrics.totalEstHours} h estimadas ·{" "}
                        {visibleMaintainers.length} mantenedores activos
                    </p>
                </div>
                <div className="flex w-full flex-wrap gap-2 *:flex-1 sm:w-auto sm:*:flex-none">
                    <button
                        type="button"
                        className="btn whitespace-nowrap"
                        onClick={handleGenerateDailyReportPDF}
                        disabled={isGeneratingPdf}
                        title="Descargar el reporte de este día en PDF"
                    >
                        {isGeneratingPdf ? "Generando…" : "Reporte PDF"}
                    </button>
                    <button
                        type="button"
                        className="btn whitespace-nowrap"
                        onClick={toggleMaintenanceSession}
                        title={
                            maintenanceActive
                                ? "Terminar la jornada de mantención de este día"
                                : "Empezar a contar la jornada de mantención de este día"
                        }
                    >
                        <span
                            className={`size-2 rounded-full ${maintenanceActive ? "bg-ok" : "bg-idle"}`}
                            aria-hidden="true"
                        />
                        {maintenanceActive ? `Finalizar mantención (${sessionTime})` : "Iniciar mantención"}
                    </button>
                    <button
                        type="button"
                        className="btn btn-primary order-first basis-full whitespace-nowrap sm:order-none sm:basis-auto"
                        onClick={() => setShowAssignModal(true)}
                    >
                        Planificar órdenes
                    </button>
                </div>
            </div>

            {/* Semana y día */}
            <div className="card flex flex-col gap-3 p-3 lg:flex-row lg:items-center">
                <div className="flex items-center gap-1">
                    <button type="button" className="btn btn-ghost btn-icon" onClick={handlePrevWeek} aria-label="Semana anterior" title="Semana anterior">
                        <Chevron left />
                    </button>
                    <select
                        aria-label="Semana"
                        value={currentWeekKey}
                        onChange={handleSelectWeekChange}
                        className="input min-h-10 flex-1 py-1 text-sm font-semibold lg:w-40 lg:flex-none"
                    >
                        {availableWeeks.map((w) => (
                            <option key={`${w.year}-${w.week}`} value={`${w.year}-${w.week}`}>
                                Semana {w.week}, {w.year}
                            </option>
                        ))}
                    </select>
                    <button type="button" className="btn btn-ghost btn-icon" onClick={handleNextWeek} aria-label="Semana siguiente" title="Semana siguiente">
                        <Chevron />
                    </button>
                    <button type="button" className="btn px-3" onClick={handleJumpToToday} disabled={isSelectedToday}>
                        Hoy
                    </button>
                </div>

                <div className="flex flex-1 items-center gap-1 lg:border-l lg:border-line lg:pl-3">
                    <button type="button" className="btn btn-ghost btn-icon" onClick={handlePrevDay} aria-label="Día anterior" title="Día anterior">
                        <Chevron left />
                    </button>
                    <div className="grid flex-1 grid-cols-5 gap-1 sm:gap-2">
                        {calendarDays.map((day) => (
                            <button
                                key={day.iso}
                                type="button"
                                onClick={() => handleSelectDay(day.date)}
                                aria-pressed={day.isCenter}
                                className={`flex min-h-16 cursor-pointer flex-col items-center justify-center rounded-lg px-1 py-1.5 text-xs transition-colors ${
                                    day.isCenter ? "bg-accent text-white" : "text-ink-2 hover:bg-hover"
                                }`}
                            >
                                <span className="capitalize">
                                    {day.isToday ? "Hoy" : day.dayName.toLowerCase()}
                                </span>
                                <span className={`text-lg leading-tight font-bold ${day.isCenter ? "" : "text-ink"}`}>
                                    {day.dayNumber}
                                    <span className="hidden sm:inline"> {day.monthName.toLowerCase()}</span>
                                </span>
                                <span>
                                    {day.dayOrdersCount}
                                    <span className="hidden sm:inline">
                                        {day.dayOrdersCount === 1 ? " orden" : " órdenes"}
                                    </span>
                                </span>
                            </button>
                        ))}
                    </div>
                    <button type="button" className="btn btn-ghost btn-icon" onClick={handleNextDay} aria-label="Día siguiente" title="Día siguiente">
                        <Chevron />
                    </button>
                </div>

                <div className="segmented self-start lg:self-center">
                    <button type="button" aria-pressed={viewScope === "day"} onClick={() => setViewScope("day")}>
                        Este día
                    </button>
                    <button type="button" aria-pressed={viewScope === "week"} onClick={() => setViewScope("week")}>
                        Toda la semana
                    </button>
                </div>
            </div>

            <div className="grid items-start gap-3 lg:grid-cols-[17rem_minmax(0,1fr)]">
                {/* Resultado del plan */}
                <section className="card order-last lg:order-none" aria-labelledby="plan-result-title">
                    <h2 id="plan-result-title" className="text-base font-bold">
                        Cómo va el plan
                    </h2>
                    <dl className="mt-3 space-y-3">
                        {planResults.map(({ label, count, pct, dot }) => (
                            <div key={label}>
                                <div className="flex items-baseline justify-between gap-2 text-sm">
                                    <dt>{label}</dt>
                                    <dd className="tabular-nums">
                                        <strong className="text-lg">{pct}%</strong>{" "}
                                        <span className="text-ink-2">
                                            {count} de {metrics.total}
                                        </span>
                                    </dd>
                                </div>
                                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-hover" aria-hidden="true">
                                    <div className={`h-full rounded-full ${dot}`} style={{ width: `${pct}%` }} />
                                </div>
                            </div>
                        ))}
                    </dl>

                    <table className="mt-5 w-full text-sm tabular-nums">
                        <caption className="mb-1 text-left font-semibold">Horas</caption>
                        <thead className="text-xs text-ink-2">
                            <tr className="border-b border-line">
                                <th scope="col" className="py-1.5 text-left font-medium">Especialidad</th>
                                <th scope="col" className="py-1.5 text-right font-medium">Estim.</th>
                                <th scope="col" className="py-1.5 text-right font-medium">Reales</th>
                            </tr>
                        </thead>
                        <tbody>
                            {metrics.bySpeciality
                                .filter(({ id }) => effectiveSpecialityFilter.length === 0 || effectiveSpecialityFilter.includes(id))
                                .map((spec) => (
                                    <tr key={spec.id} className="border-b border-line">
                                        <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                                            {spec.name}
                                            <span className="block text-xs text-ink-2">
                                                {spec.total} {spec.total === 1 ? "orden" : "órdenes"}, {spec.pctCompleted}% lista
                                            </span>
                                        </th>
                                        <td className="py-1.5 text-right">{spec.estHours}</td>
                                        <td className="py-1.5 text-right">{spec.realHours}</td>
                                    </tr>
                                ))}
                            <tr className="font-semibold">
                                <th scope="row" className="py-1.5 text-left">Total</th>
                                <td className="py-1.5 text-right">{metrics.totalEstHours}</td>
                                <td className="py-1.5 text-right">{metrics.totalRealHours}</td>
                            </tr>
                        </tbody>
                    </table>
                </section>

                {/* Órdenes por máquina */}
                <section className="min-w-0 space-y-3" aria-label="Órdenes por máquina">
                    <div className="flex flex-col gap-2 sm:flex-row">
                        {isAdmin ? (
                            <div className="relative sm:w-60" ref={specialityDropdownRef}>
                                <button
                                    type="button"
                                    onClick={() => setSpecialityDropdownOpen((prev) => !prev)}
                                    aria-expanded={specialityDropdownOpen}
                                    className="btn w-full justify-between px-3 font-medium"
                                    title="Filtrar por una o varias especialidades"
                                >
                                    <span className="truncate">{specialityLabel}</span>
                                    <Chevron down />
                                </button>
                                {specialityDropdownOpen && (
                                    <div className="absolute top-full left-0 z-20 mt-1 max-h-72 w-full min-w-60 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-lg">
                                        <button
                                            type="button"
                                            onClick={() => setSpecialityFilter([])}
                                            className={`flex min-h-10 w-full cursor-pointer items-center rounded-lg px-3 text-left text-sm ${
                                                specialityFilter.length === 0
                                                    ? "bg-accent-soft font-semibold text-accent-ink"
                                                    : "hover:bg-hover"
                                            }`}
                                        >
                                            Todas las especialidades
                                        </button>
                                        {availableSpecialities.map((spec) => (
                                            <div key={spec.id} className="flex items-center rounded-lg hover:bg-hover">
                                                <label className="flex min-h-10 flex-1 cursor-pointer items-center gap-3 px-3 text-sm">
                                                    <input
                                                        type="checkbox"
                                                        className="size-4"
                                                        checked={specialityFilter.includes(spec.id)}
                                                        onChange={() => handleToggleSpeciality(spec.id)}
                                                    />
                                                    {spec.name}
                                                </label>
                                                <button
                                                    type="button"
                                                    onClick={() => setSpecialityFilter([spec.id])}
                                                    className="min-h-10 cursor-pointer px-3 text-sm font-semibold text-accent-ink"
                                                    aria-label={`Ver solo ${spec.name}`}
                                                >
                                                    Solo
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        ) : (
                            <span className={`tag self-start border text-sm sm:self-center ${getSpecialityConfig(supervisorSpecId)?.badge ?? "bg-hover text-ink-2"}`}>
                                {getSpecialityConfig(supervisorSpecId)?.name || "Sin especialidad"}
                            </span>
                        )}
                        <input
                            type="search"
                            aria-label="Buscar orden o mantenedor"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            placeholder="Buscar orden o mantenedor"
                            className="input min-h-10 w-full flex-1 text-base sm:text-sm"
                        />
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                        <button
                            type="button"
                            className="chip"
                            aria-pressed={selectedMachine === "all"}
                            onClick={() => setSelectedMachine("all")}
                        >
                            Todas las máquinas <span className="font-normal tabular-nums">{scopedOrders.length}</span>
                        </button>
                        {machineGroups.map((mg) => (
                            <button
                                key={mg.key}
                                type="button"
                                className="chip"
                                aria-pressed={selectedMachine === mg.key}
                                onClick={() => setSelectedMachine(mg.key)}
                            >
                                {mg.label} <span className="font-normal tabular-nums">{mg.orders.length}</span>
                            </button>
                        ))}
                    </div>

                    {loading ? (
                        <p className="card text-center text-sm text-ink-2">Cargando la planificación…</p>
                    ) : error ? (
                        <p role="alert" className="rounded-xl bg-bad-soft p-4 text-sm text-bad-ink">
                            {error}
                        </p>
                    ) : machineGroups.length === 0 ? (
                        <div className="card p-8 text-center">
                            <p className="font-semibold">No hay órdenes planificadas para esta selección.</p>
                            <p className="muted mt-1">Usa «Planificar órdenes» para asignar trabajo a este período.</p>
                        </div>
                    ) : (
                        machineGroups
                            .filter((mg) => selectedMachine === "all" || mg.key === selectedMachine)
                            .map((mg) => {
                                const breakdowns = getMaintainerBreakdownForMachine(mg.orders).filter(
                                    (sb) =>
                                        sb.maintainers.length > 0 &&
                                        (effectiveSpecialityFilter.length === 0 ||
                                            effectiveSpecialityFilter.includes(Number(sb.specId))),
                                );
                                const machineHours = mg.orders.reduce((acc, o) => acc + getOrderHours(o), 0).toFixed(1);

                                return (
                                    <section key={mg.key} className="card p-0">
                                        <header className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-line px-4 py-3">
                                            <h2 className="text-base font-bold">
                                                {mg.label}{" "}
                                                <span className="font-normal text-ink-2">{mg.key}</span>
                                            </h2>
                                            <p className="muted tabular-nums">
                                                {mg.orders.length} {mg.orders.length === 1 ? "orden" : "órdenes"} · {machineHours} h estimadas
                                            </p>
                                        </header>

                                        <ul className="divide-y divide-line">
                                            {breakdowns.flatMap((sb) =>
                                                sb.maintainers.map((m) => {
                                                    const mKey = `${mg.key}-${sb.specId}-${m.code || "unassigned"}`;
                                                    const isExpanded = Boolean(expandedMaintainers[mKey]);

                                                    return (
                                                        <li key={mKey} className="px-4 py-3">
                                                            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                                                                <div className="min-w-0 flex-1 basis-48">
                                                                    <div className="truncate text-sm font-semibold">
                                                                        {m.name}
                                                                        {m.code ? (
                                                                            <span className="ml-2 font-normal text-ink-2 tabular-nums">{m.code}</span>
                                                                        ) : null}
                                                                    </div>
                                                                    <span className={`tag mt-1 border ${sb.config.badge}`}>{sb.config.name}</span>
                                                                </div>
                                                                <div className="text-sm text-ink-2 tabular-nums">
                                                                    {m.estHours} h estimadas
                                                                    <br />
                                                                    {m.realHours} h reales
                                                                </div>
                                                                <div className="w-28 text-sm tabular-nums" title="Órdenes completadas del total asignado">
                                                                    <span className="font-semibold">{m.compliance}%</span>{" "}
                                                                    <span className="text-ink-2">cumplido</span>
                                                                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-hover" aria-hidden="true">
                                                                        <div className="h-full rounded-full bg-ok" style={{ width: `${m.compliance}%` }} />
                                                                    </div>
                                                                </div>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => toggleExpandMaintainer(mKey)}
                                                                    aria-expanded={isExpanded}
                                                                    className="btn btn-sm w-full text-sm sm:w-36"
                                                                >
                                                                    {isExpanded
                                                                        ? "Ocultar"
                                                                        : `Ver ${m.orders.length} ${m.orders.length === 1 ? "orden" : "órdenes"}`}
                                                                </button>
                                                            </div>

                                                            {isExpanded ? (
                                                                <ul className="mt-3 divide-y divide-line rounded-lg bg-sunken px-3">
                                                                    {m.orders.map((o) => {
                                                                        const asigInfo = getOrderAssignmentInfo(o, viewScope === "week" ? null : selectedDateISO);
                                                                        const status = Number(o?.info?.status ?? o?.status);
                                                                        const state = describeOrderState(status);
                                                                        return (
                                                                            <li key={o.code} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 text-sm">
                                                                                <div className="min-w-0 flex-1 basis-60">
                                                                                    <span className="font-semibold tabular-nums">{o.code}</span>{" "}
                                                                                    {o?.info?.Descripcion || o?.info?.descripcion || "Sin descripción"}
                                                                                    <span className="block text-xs text-ink-2 tabular-nums">
                                                                                        {getOrderHours(o)} h estimadas
                                                                                        {asigInfo?.entry?.fecha_asignacion ? ` · Asignada para el ${asigInfo.entry.fecha_asignacion}` : ""}
                                                                                    </span>
                                                                                </div>
                                                                                <span className={`tag ${state.tag}`}>{state.label}</span>
                                                                                {[0, 1, 4].includes(Number(o?.info?.status ?? 0)) && (
                                                                                    <button
                                                                                        type="button"
                                                                                        onClick={() => setChangingOrder(o)}
                                                                                        aria-label={`Cambiar la planificación de la orden ${o.code}`}
                                                                                        className="btn btn-sm text-sm"
                                                                                    >
                                                                                        Cambiar
                                                                                    </button>
                                                                                )}
                                                                            </li>
                                                                        );
                                                                    })}
                                                                </ul>
                                                            ) : null}
                                                        </li>
                                                    );
                                                }),
                                            )}
                                        </ul>
                                    </section>
                                );
                            })
                    )}
                </section>
            </div>

            {/* Cronología del día: respeta fecha, especialidad, máquina y búsqueda */}
            <section id="cronologia-mantenimiento" className="card space-y-4" aria-labelledby="chronology-title">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <h2 id="chronology-title" className="text-lg font-bold">
                            Cronología del día
                        </h2>
                        <p className="muted tabular-nums">
                            {timelineItems.length} {timelineItems.length === 1 ? "orden" : "órdenes"} · {chronologyStats.pctCompleted}% de avance ·{" "}
                            {chronologyStats.totalEst} h estimadas · {chronologyStats.totalReal} h reales
                        </p>
                        {maintenanceActive ? (
                            <p className="mt-1 text-sm font-medium text-ok-ink">
                                Mantención en curso desde las {formatClockTime(new Date(maintenanceStartTime))}
                            </p>
                        ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="segmented">
                            <button type="button" aria-pressed={timelineViewMode === "timeline"} onClick={() => setTimelineViewMode("timeline")}>
                                Lista
                            </button>
                            <button type="button" aria-pressed={timelineViewMode === "gantt"} onClick={() => setTimelineViewMode("gantt")}>
                                Por horario
                            </button>
                        </div>
                        <button
                            type="button"
                            className="btn"
                            onClick={() => setTimelineSortOrder((prev) => (prev === "asc" ? "desc" : "asc"))}
                            title="Cambiar el orden de la lista"
                        >
                            {timelineSortOrder === "asc" ? "Más temprano primero" : "Más tarde primero"}
                        </button>
                    </div>
                </div>

                {hasPlanFilters ? (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-accent-soft px-3 py-1 text-sm text-accent-ink">
                        <span>
                            Filtrado por{" "}
                            {[
                                isAdmin && specialityFilter.length > 0 ? specialityLabel : null,
                                selectedMachine !== "all"
                                    ? MACHINES[selectedMachine] || SERVICES[selectedMachine] || selectedMachine
                                    : null,
                                searchTerm.trim() ? `«${searchTerm.trim()}»` : null,
                            ]
                                .filter(Boolean)
                                .join(" · ")}
                        </span>
                        <button type="button" className="min-h-10 cursor-pointer font-semibold underline" onClick={handleResetChronologyFilters}>
                            Quitar filtros
                        </button>
                    </div>
                ) : null}

                <div className="flex flex-wrap gap-1.5">
                    {timelineFilters.map(({ id, label, count }) => (
                        <button
                            key={id}
                            type="button"
                            className="chip"
                            aria-pressed={timelineStatusFilter === id}
                            onClick={() => setTimelineStatusFilter(id)}
                        >
                            {label} <span className="font-normal tabular-nums">{count}</span>
                        </button>
                    ))}
                </div>

                {timelineViewMode === "timeline" ? (
                    displayedTimelineItems.length === 0 ? (
                        <div className="rounded-lg bg-sunken p-8 text-center">
                            <p className="font-semibold">No hay órdenes para mostrar en este día.</p>
                            <p className="muted mt-1">
                                {hasPlanFilters
                                    ? "Quita los filtros para ver las demás órdenes del día."
                                    : "Puedes planificar órdenes para esta fecha."}
                            </p>
                            <button type="button" className="btn mt-3" onClick={() => setShowAssignModal(true)}>
                                Planificar órdenes
                            </button>
                        </div>
                    ) : (
                        <ol className="divide-y divide-line border-y border-line">
                            {displayedTimelineItems.map((item, idx) => {
                                const isExpanded = Boolean(expandedTimelineSubtasks[item.code]);
                                const state = describeOrderState(item.status, item.isReprogrammed);
                                const speciality = item.speciality ? getSpecialityConfig(item.speciality) : null;

                                return (
                                    <li key={`${item.code}-${idx}`} className="grid gap-x-5 gap-y-2 py-4 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
                                        <div className="flex items-baseline gap-2 text-sm tabular-nums sm:block">
                                            {item.hasExactStartTime ? (
                                                <>
                                                    <span className="text-lg font-bold">{item.clockStart}</span>
                                                    {item.hasExactEndTime && item.clockEnd ? (
                                                        <span className="text-ink-2 sm:block">hasta {item.clockEnd}</span>
                                                    ) : null}
                                                </>
                                            ) : (
                                                <span className="text-ink-2">Sin hora fija</span>
                                            )}
                                            {item.hasExactStartTime && item.relativeStr && item.relativeStr !== "--" ? (
                                                <span className="text-xs text-ink-2 sm:block" title="Tiempo desde el inicio de la mantención">
                                                    {item.relativeStr}
                                                </span>
                                            ) : null}
                                        </div>

                                        <div className="min-w-0 space-y-2">
                                            <div className="flex flex-wrap items-start justify-between gap-2">
                                                <div className="min-w-0 flex-1 basis-60">
                                                    <p className="text-base leading-snug font-semibold">{item.description}</p>
                                                    <p className="muted">
                                                        Orden <span className="tabular-nums">{item.code}</span> · {item.machineName}
                                                        {item.machineDesc && item.machineDesc !== item.machineName ? ` · ${item.machineDesc}` : ""}
                                                    </p>
                                                </div>
                                                <span className={`tag ${state.tag}`}>{state.label}</span>
                                            </div>

                                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                                                <span className="font-medium">{item.maintainerName}</span>
                                                {speciality ? <span className={`tag border ${speciality.badge}`}>{speciality.name}</span> : null}
                                                <span className="text-ink-2 tabular-nums">
                                                    {item.estHours} h estimadas · {item.realHours} h reales
                                                </span>
                                                {item.deviationHours !== null ? (
                                                    <span
                                                        className={`font-medium tabular-nums ${item.deviationHours <= 0 ? "text-ok-ink" : "text-warn-ink"}`}
                                                        title="Horas reales menos horas estimadas"
                                                    >
                                                        {item.deviationHours <= 0
                                                            ? `A tiempo (${item.deviationHours} h)`
                                                            : `Tomó ${item.deviationHours} h más`}
                                                    </span>
                                                ) : null}
                                            </div>

                                            {item.currentPlanISO && item.currentPlanISO !== selectedDateISO && item.status !== 2 && (
                                                <p className="text-sm font-medium text-warn-ink">
                                                    Se movió: ahora está planificada para el {formatChileDate(item.currentPlanISO)}.
                                                </p>
                                            )}
                                            {item.isReprogrammed && item.motivoReprogramacion ? (
                                                <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn-ink">
                                                    <strong>Motivo del cambio:</strong> {item.motivoReprogramacion}
                                                </p>
                                            ) : null}

                                            <div className="flex flex-wrap gap-2 empty:hidden">
                                                {item.tasks && item.tasks.length > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleTimelineSubtask(item.code)}
                                                        aria-expanded={isExpanded}
                                                        className="btn btn-sm text-sm"
                                                    >
                                                        {isExpanded
                                                            ? "Ocultar tareas"
                                                            : `Ver ${item.tasks.length} ${item.tasks.length === 1 ? "tarea" : "tareas"}`}
                                                    </button>
                                                )}
                                                {item.status !== 2 && item.status !== 3 && (
                                                    <button type="button" onClick={() => setChangingOrder(item.order)} className="btn btn-sm text-sm">
                                                        Cambiar fecha o persona
                                                    </button>
                                                )}
                                            </div>

                                            {isExpanded && item.tasks && item.tasks.length > 0 ? (
                                                <ol className="divide-y divide-line rounded-lg bg-sunken px-3 text-sm">
                                                    {item.tasks.map((task, tIdx) => {
                                                        const tComp = Number(task.status) === 2;
                                                        const tDesc = task.descripcion || task.name || task["Descripcion"] || `Tarea ${tIdx + 1}`;
                                                        const tEst = task["Hs Estim"] ?? task.h_estimadas ?? 0;
                                                        const tEnd = task.completed_at || task.date_completed || task.fecha_fin;

                                                        return (
                                                            <li key={tIdx} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                                                                <span className="min-w-0 flex-1 basis-52">
                                                                    {tIdx + 1}. {tDesc}
                                                                </span>
                                                                <span className="text-ink-2 tabular-nums">
                                                                    {[
                                                                        tEst > 0 ? `${tEst} h` : null,
                                                                        tEnd ? formatClockTime(parseDateWithTime(tEnd).date) : null,
                                                                    ]
                                                                        .filter(Boolean)
                                                                        .join(" · ")}
                                                                </span>
                                                                <span className={`tag ${tComp ? "bg-ok-soft text-ok-ink" : "bg-hover text-ink-2"}`}>
                                                                    {tComp ? "Lista" : "Pendiente"}
                                                                </span>
                                                            </li>
                                                        );
                                                    })}
                                                </ol>
                                            ) : null}
                                        </div>
                                    </li>
                                );
                            })}
                        </ol>
                    )
                ) : (
                    <div className="space-y-4">
                        <div className="overflow-x-auto rounded-lg bg-sunken p-3">
                            <div className="min-w-[700px]">
                                <div className="mb-5 flex items-center justify-between text-xs text-ink-2 tabular-nums select-none">
                                    {ganttWindow.hours.map((h) => (
                                        <div key={h} className="w-10 shrink-0 text-center">
                                            {String(h).padStart(2, "0")}:00
                                        </div>
                                    ))}
                                </div>

                                <div className="relative space-y-1.5 pt-1">
                                    {ganttMarks.map(({ id, label, title, at, line, badge }) => (
                                        <div
                                            key={id}
                                            style={{ left: `${((at - ganttWindow.minH) / ganttWindow.totalH) * 100}%` }}
                                            className={`pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 ${line}`}
                                            title={title}
                                        >
                                            <span className={`tag absolute bottom-full left-1/2 -translate-x-1/2 ${badge}`}>{label}</span>
                                        </div>
                                    ))}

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
                                            const state = describeOrderState(item.status, item.isReprogrammed);

                                            return (
                                                <div key={`${item.code}-gantt-${idx}`} className="relative h-10 rounded-md bg-surface">
                                                    <div
                                                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                                        className={`absolute inset-y-1 flex items-center justify-between gap-2 overflow-hidden rounded-md border border-current px-2 text-xs whitespace-nowrap ${state.tag}`}
                                                        title={`${item.code}, ${state.label}. ${item.machineName}, ${item.maintainerName}, ${item.clockStart} a ${item.clockEnd || "sin término"}`}
                                                    >
                                                        <span className="truncate font-semibold">
                                                            {item.code} {item.machineCode}
                                                        </span>
                                                        <span className="tabular-nums">{duration.toFixed(1)} h</span>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                </div>
                            </div>
                        </div>

                        {displayedTimelineItems.some((item) => !item.hasExactStartTime) && (
                            <div>
                                <h3 className="text-sm font-semibold">
                                    Sin hora fija ({displayedTimelineItems.filter((i) => !i.hasExactStartTime).length})
                                </h3>
                                <ul className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                                    {displayedTimelineItems
                                        .filter((item) => !item.hasExactStartTime)
                                        .map((item) => (
                                            <li key={item.code} className="rounded-lg border border-line p-3 text-sm">
                                                <p className="font-semibold">{item.description}</p>
                                                <p className="text-ink-2 tabular-nums">
                                                    {item.code} · {item.machineName}
                                                </p>
                                                <p className="text-ink-2 tabular-nums">
                                                    {item.maintainerName}, {item.estHours} h
                                                </p>
                                            </li>
                                        ))}
                                </ul>
                            </div>
                        )}
                    </div>
                )}
            </section>

            {/* Ventana para planificar órdenes */}
            {showAssignModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-1 sm:p-4">
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="assign-modal-title"
                        className="flex max-h-[98vh] w-full max-w-8xl flex-col overflow-hidden rounded-xl border border-line bg-surface"
                    >
                        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3">
                            <div>
                                <h2 id="assign-modal-title" className="text-lg font-bold">
                                    Planificar órdenes
                                </h2>
                                <p className="muted">Para el {formatChileDate(selectedDate)}</p>
                            </div>
                            <button type="button" className="btn" onClick={() => setShowAssignModal(false)}>
                                Cerrar
                            </button>
                        </div>
                        <div className="flex-1 overflow-y-auto bg-canvas p-2 sm:p-4">
                            <AssignOrden
                                onClose={() => setShowAssignModal(false)}
                                initialSpeciality={effectiveSpecialityFilter.length === 1 ? effectiveSpecialityFilter[0] : undefined}
                                selectedDate={selectedDate}
                            />
                        </div>
                    </div>
                </div>
            )}

            {changingOrder && (
                <ChangePlanDialog
                    order={changingOrder}
                    maintainers={maintainers}
                    user={activeUser}
                    onClose={() => setChangingOrder(null)}
                    onDone={(message) => {
                        setChangingOrder(null);
                        setPlanNotice(message);
                    }}
                />
            )}
            {planNotice && (
                <div role="status" className={`${NOTICE_CLASS} bg-ok-soft text-ok-ink`}>
                    {planNotice}
                </div>
            )}
            {pdfNotice && (
                <div
                    role="status"
                    className={`${NOTICE_CLASS} ${
                        pdfNotice.type === "success"
                            ? "bg-ok-soft text-ok-ink"
                            : pdfNotice.type === "error"
                                ? "bg-bad-soft text-bad-ink"
                                : "bg-accent-soft text-accent-ink"
                    }`}
                >
                    {pdfNotice.message}
                </div>
            )}
        </div>
    );
}
