import React from "react";
import {
  Document,
  Page,
  Text,
  View,
  StyleSheet,
  pdf,
} from "@react-pdf/renderer";

// ==========================================
// Paleta de Colores Corporativa y de Estado
// ==========================================
const COLORS = {
  navyDark: "#0f172a",    // Slate 900
  navyMedium: "#1e293b",  // Slate 800
  navyLight: "#334155",   // Slate 700
  slateText: "#475569",   // Slate 600
  mutedText: "#64748b",   // Slate 500
  lightText: "#94a3b8",   // Slate 400
  border: "#cbd5e1",      // Slate 300
  lightBorder: "#e2e8f0", // Slate 200
  zebraBg: "#f8fafc",     // Slate 50
  cardBg: "#f1f5f9",      // Slate 100
  white: "#ffffff",

  // Especialidades
  elecBg: "#fef3c7",     // Amber 100
  elecText: "#92400e",   // Amber 800
  elecBadge: "#d97706",  // Amber 600

  mecBg: "#dbeafe",      // Blue 100
  mecText: "#1e40af",    // Blue 800
  mecBadge: "#2563eb",   // Blue 600

  autBg: "#dcfce7",      // Emerald 100
  autText: "#166534",    // Emerald 800
  autBadge: "#16a34a",   // Emerald 600

  // Estados
  completedBg: "#dcfce7",     // Emerald 100
  completedText: "#166534",   // Emerald 800

  reprogBg: "#fef3c7",        // Amber 100
  reprogText: "#92400e",      // Amber 800

  overdueBg: "#ffe4e6",       // Rose 100
  overdueText: "#9f1239",     // Rose 800

  inProgressBg: "#e0f2fe",    // Sky 100
  inProgressText: "#0369a1",  // Sky 800

  plannedBg: "#ede9fe",       // Purple 100
  plannedText: "#5b21b6",     // Purple 800

  // Talleres Especiales (Control de Calidad / MAHPI)
  ctrlCalidadBg: "#f0fdfa",     // Teal 50
  ctrlCalidadText: "#0f766e",   // Teal 700
  ctrlCalidadBorder: "#99f6e4", // Teal 200

  mahpiBg: "#eef2ff",           // Indigo 50
  mahpiText: "#3730a3",         // Indigo 800
  mahpiBorder: "#c7d2fe",       // Indigo 200
};

// ==========================================
// Estilos del Documento PDF (Landscape A4)
// Dimensiones A4 Landscape: 841.89pt x 595.28pt
// Margen horizontal: 24pt por lado -> Ancho útil: 793.89pt
// ==========================================
const styles = StyleSheet.create({
  page: {
    size: "A4",
    orientation: "landscape",
    paddingTop: 20,
    paddingBottom: 28,
    paddingHorizontal: 24,
    fontFamily: "Helvetica",
    backgroundColor: COLORS.white,
    color: COLORS.navyDark,
    fontSize: 9,
  },

  // ---------------- HEADER INSTITUCIONAL (PÁGINA 1) ----------------
  headerContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "stretch",
    paddingBottom: 8,
    marginBottom: 8,
  },
  headerBottomBorder: {
    height: 1.5,
    backgroundColor: COLORS.navyDark,
    marginBottom: 8,
    width: "100%",
  },
  headerLeft: {
    width: "28%",
    justifyContent: "space-between",
  },
  headerCenter: {
    width: "44%",
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center",
    paddingHorizontal: 8,
  },
  headerRight: {
    width: "28%",
    backgroundColor: COLORS.zebraBg,
    borderRadius: 4,
    padding: 6,
    justifyContent: "center",
  },
  companyName: {
    fontSize: 14,
    fontFamily: "Helvetica-Bold",
    color: COLORS.navyDark,
    letterSpacing: 0.5,
  },
  plantSubtext: {
    fontSize: 8,
    fontFamily: "Helvetica",
    color: COLORS.slateText,
    marginTop: 1,
  },
  sigemBadge: {
    fontSize: 8,
    fontFamily: "Helvetica-Bold",
    color: COLORS.mecText,
    marginTop: 3,
  },
  reportTitle: {
    fontSize: 14,
    fontFamily: "Helvetica-Bold",
    color: COLORS.navyDark,
    textTransform: "uppercase",
    textAlign: "center",
    letterSpacing: 0.3,
  },
  reportSubtitle: {
    fontSize: 8.5,
    fontFamily: "Helvetica-Bold",
    color: COLORS.slateText,
    marginTop: 2,
    textAlign: "center",
  },
  headerMetaRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 2,
    fontSize: 7.5,
  },
  headerMetaLabel: {
    fontFamily: "Helvetica-Bold",
    color: COLORS.navyMedium,
  },
  headerMetaValue: {
    fontFamily: "Helvetica",
    color: COLORS.slateText,
  },

  // ---------------- KPI STRIP ----------------
  kpiSection: {
    marginBottom: 8,
  },
  kpiRow: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  kpiCard: {
    flex: 1,
    borderRadius: 4,
    padding: 6,
    backgroundColor: COLORS.white,
    justifyContent: "space-between",
    marginRight: 6,
  },
  kpiCardLast: {
    marginRight: 0,
  },
  kpiCardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 3,
  },
  kpiCardTitle: {
    fontSize: 7.5,
    fontFamily: "Helvetica-Bold",
    textTransform: "uppercase",
    letterSpacing: 0.2,
  },
  kpiCardBadge: {
    fontSize: 6.5,
    fontFamily: "Helvetica-Bold",
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 2,
  },
  kpiCardMainRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    marginVertical: 2,
  },
  kpiCardValue: {
    fontSize: 14,
    fontFamily: "Helvetica-Bold",
  },
  kpiCardSubValue: {
    fontSize: 7.5,
    fontFamily: "Helvetica",
    color: COLORS.mutedText,
  },
  kpiCardDivider: {
    height: 0.5,
    backgroundColor: COLORS.lightBorder,
    marginTop: 3,
    marginBottom: 2,
    width: "100%",
  },
  kpiCardFooter: {
    fontSize: 6.5,
    fontFamily: "Helvetica",
    marginTop: 1,
  },

  // ---------------- SECCIÓN RESUMEN MÁQUINAS ----------------
  machineBreakdownSection: {
    backgroundColor: COLORS.zebraBg,
    borderRadius: 4,
    padding: 6,
    marginBottom: 8,
  },
  sectionTitleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 3,
  },
  sectionTitleDivider: {
    height: 0.5,
    backgroundColor: COLORS.border,
    marginBottom: 4,
    width: "100%",
  },
  sectionTitle: {
    fontSize: 8.5,
    fontFamily: "Helvetica-Bold",
    color: COLORS.navyDark,
    textTransform: "uppercase",
    letterSpacing: 0.3,
  },
  sectionCountBadge: {
    fontSize: 7,
    fontFamily: "Helvetica-Bold",
    color: COLORS.slateText,
  },
  machinePillsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  machinePill: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.white,
    borderRadius: 3,
    paddingHorizontal: 5,
    paddingVertical: 2.5,
    marginRight: 4,
    marginBottom: 4,
  },
  machinePillCode: {
    fontSize: 7.5,
    fontFamily: "Helvetica-Bold",
    color: COLORS.navyDark,
    marginRight: 4,
  },
  machinePillName: {
    fontSize: 7,
    fontFamily: "Helvetica",
    color: COLORS.slateText,
    marginRight: 4,
  },
  machinePillStats: {
    fontSize: 6.5,
    fontFamily: "Helvetica-Bold",
    color: COLORS.mecText,
    backgroundColor: COLORS.mecBg,
    paddingHorizontal: 3,
    paddingVertical: 0.5,
    borderRadius: 2,
  },

  // ---------------- SECCIÓN TALLERES CTRLCALIDAD / MAHPI ----------------
  talleresSection: {
    backgroundColor: COLORS.zebraBg,
    borderRadius: 4,
    padding: 6,
    marginBottom: 8,
  },
  talleresCardsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  tallerKpiCard: {
    flex: 1,
    borderRadius: 4,
    padding: 5,
    marginRight: 6,
    justifyContent: "space-between",
  },
  tallerKpiCardLast: {
    marginRight: 0,
  },
  tallerKpiCardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 2,
  },
  tallerKpiTitle: {
    fontSize: 7,
    fontFamily: "Helvetica-Bold",
    color: COLORS.navyDark,
    textTransform: "uppercase",
    letterSpacing: 0.2,
  },
  tallerKpiBadge: {
    fontSize: 6,
    fontFamily: "Helvetica-Bold",
    paddingHorizontal: 3,
    paddingVertical: 1,
    borderRadius: 2,
  },
  tallerKpiValueRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    marginVertical: 1,
  },
  tallerKpiValue: {
    fontSize: 12,
    fontFamily: "Helvetica-Bold",
  },
  tallerKpiSub: {
    fontSize: 6.8,
    fontFamily: "Helvetica",
    color: COLORS.mutedText,
  },
  tallerKpiDivider: {
    height: 0.5,
    backgroundColor: COLORS.lightBorder,
    marginTop: 2,
    marginBottom: 2,
    width: "100%",
  },
  tallerKpiFooter: {
    fontSize: 6,
    fontFamily: "Helvetica",
    color: COLORS.slateText,
  },
  talleresPillsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginTop: 2,
  },
  tallerPill: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.white,
    borderRadius: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
    marginRight: 4,
    marginBottom: 3,
  },
  tallerPillCode: {
    fontSize: 7,
    fontFamily: "Helvetica-Bold",
    color: COLORS.navyDark,
    marginRight: 3,
  },
  tallerPillBadge: {
    paddingHorizontal: 3,
    paddingVertical: 1,
    borderRadius: 2,
    marginRight: 3,
  },
  tallerPillMachine: {
    fontSize: 6.8,
    fontFamily: "Helvetica-Bold",
    color: COLORS.navyMedium,
    marginRight: 3,
    maxWidth: 90,
  },
  tallerPillDesc: {
    fontSize: 6.5,
    fontFamily: "Helvetica",
    color: COLORS.slateText,
    maxWidth: 200,
  },
  tallerEmptyText: {
    fontSize: 6.8,
    fontFamily: "Helvetica",
    color: COLORS.mutedText,
    paddingVertical: 2,
  },

  // ---------------- CRONOGRAMA LISTA / TABLA ----------------
  cronogramaSection: {
    marginBottom: 6,
  },
  tableHeader: {
    flexDirection: "row",
    backgroundColor: COLORS.navyDark,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
    paddingVertical: 4.5,
    paddingHorizontal: 4,
    alignItems: "center",
  },
  thCol: {
    color: COLORS.white,
    fontSize: 7,
    fontFamily: "Helvetica-Bold",
    textTransform: "uppercase",
    letterSpacing: 0.2,
    paddingHorizontal: 2,
  },
  tableRow: {
    flexDirection: "row",
    paddingVertical: 3.5,
    paddingHorizontal: 4,
    alignItems: "center",
    minHeight: 18,
  },
  tableRowDivider: {
    height: 0.5,
    backgroundColor: COLORS.border,
    width: "100%",
  },
  tableRowZebra: {
    backgroundColor: COLORS.zebraBg,
  },

  // Anchos exactos de columnas (Suman 784pt)
  colTime: { width: 50 },         // Horario / Ventana
  colCode: { width: 45 },         // N° OT
  colDates: { width: 75 },        // Fechas (Emisión / Ejecución)
  colMachine: { width: 70 },      // Máquina
  colSpec: { width: 46 },         // Especialidad
  colDesc: { width: 180 },        // Descripción
  colMaintainer: { width: 95 },   // Mantenedor
  colHours: { width: 68 },        // Horas (Est / Real / Desv)
  colStatus: { width: 75 },       // Estado
  colNotes: { width: 80 },        // Observaciones / Motivo

  tdText: {
    fontSize: 7.2,
    fontFamily: "Helvetica",
    color: COLORS.navyDark,
    paddingHorizontal: 2,
  },
  tdTextBold: {
    fontSize: 7.2,
    fontFamily: "Helvetica-Bold",
    color: COLORS.navyDark,
    paddingHorizontal: 2,
  },
  tdMuted: {
    fontSize: 6.5,
    fontFamily: "Helvetica",
    color: COLORS.mutedText,
    paddingHorizontal: 2,
  },

  // Badges limpios (sin border para evitar recálculos Bezier de Yoga)
  badge: {
    paddingHorizontal: 4,
    paddingVertical: 1.5,
    borderRadius: 3,
    alignSelf: "flex-start",
  },
  badgeText: {
    fontSize: 6.5,
    fontFamily: "Helvetica-Bold",
    textAlign: "center",
  },

  // ---------------- SECCIÓN OBSERVACIONES Y FIRMAS ----------------
  footerBlock: {
    marginTop: 6,
    paddingTop: 6,
  },
  footerBlockTopBorder: {
    height: 1,
    backgroundColor: COLORS.border,
    marginBottom: 6,
    width: "100%",
  },
  notesAndSignaturesRow: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  notesCard: {
    flex: 1.2,
    backgroundColor: COLORS.zebraBg,
    borderRadius: 4,
    padding: 6,
    justifyContent: "space-between",
    marginRight: 10,
  },
  notesTitle: {
    fontSize: 7.5,
    fontFamily: "Helvetica-Bold",
    color: COLORS.navyDark,
    textTransform: "uppercase",
    marginBottom: 3,
  },
  notesBody: {
    fontSize: 7,
    fontFamily: "Helvetica",
    color: COLORS.slateText,
  },
  signaturesCard: {
    flex: 1.8,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  signatureBox: {
    flex: 1,
    borderRadius: 4,
    padding: 5,
    backgroundColor: COLORS.zebraBg,
    justifyContent: "space-between",
    alignItems: "center",
    minHeight: 46,
    marginRight: 6,
  },
  signatureBoxLast: {
    marginRight: 0,
  },
  signatureLine: {
    width: "80%",
    height: 0.8,
    backgroundColor: COLORS.navyLight,
    marginTop: 20,
    marginBottom: 3,
  },
  signatureRole: {
    fontSize: 6.8,
    fontFamily: "Helvetica-Bold",
    color: COLORS.navyDark,
    textAlign: "center",
  },
  signatureName: {
    fontSize: 6,
    fontFamily: "Helvetica",
    color: COLORS.mutedText,
    textAlign: "center",
    marginTop: 1,
  },

  // ---------------- PIE DE PÁGINA (Paginación fija sin bordes absolutos) ----------------
  pageFooter: {
    position: "absolute",
    bottom: 10,
    left: 24,
    width: 794,
    fontSize: 6.5,
    fontFamily: "Helvetica",
    color: COLORS.lightText,
  },
  pageFooterDivider: {
    height: 0.5,
    backgroundColor: COLORS.lightBorder,
    marginBottom: 3,
    width: "100%",
  },
  pageFooterContent: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
});

// ==========================================
// Helper para dar formato a badges de estado
// ==========================================
function getStatusBadgeStyle(item) {
  if (item.status === 2) {
    return {
      bg: COLORS.completedBg,
      text: COLORS.completedText,
      label: "COMPLETADA",
    };
  }
  if (item.isReprogrammed) {
    return {
      bg: COLORS.reprogBg,
      text: COLORS.reprogText,
      label: "REPROGRAMADA",
    };
  }
  if (item.isOverdue || item.status === 4 || item.status === 3) {
    return {
      bg: COLORS.overdueBg,
      text: COLORS.overdueText,
      label: item.status === 3 ? "ANULADA" : "VENCIDA",
    };
  }
  if (item.status === 1) {
    return {
      bg: COLORS.inProgressBg,
      text: COLORS.inProgressText,
      label: "EN CURSO",
    };
  }
  return {
    bg: COLORS.plannedBg,
    text: COLORS.plannedText,
    label: "PLANIFICADA",
  };
}

// ==========================================
// Helper para normalizar y verificar talleres CTRLCALIDAD / MAHPI
// ==========================================
export const normalizeTallerName = (taller) => String(taller || "").trim().toUpperCase();

export const isCtrlCalidadTaller = (taller) => {
  const t = normalizeTallerName(taller);
  return t === "CTRLCALIDAD" || t === "CTRL CALIDAD" || t === "CONTROLCALIDAD";
};

export const isMahpiTaller = (taller) => normalizeTallerName(taller) === "MAHPI";

export const isTargetTaller = (taller) => isCtrlCalidadTaller(taller) || isMahpiTaller(taller);

// ==========================================
// Helpers para formatear Fecha Emisión ("F inicial") y Fecha Ejecución ("fecha_fin")
// ==========================================
export function formatFechaEmision(raw) {
  if (!raw) return "--";
  const str = String(raw).trim();
  if (!str) return "--";
  // Si ya viene con formato '22/10/26' o similar DD/MM/YY(YY)
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(str)) {
    return str;
  }
  try {
    const d = new Date(str);
    if (!isNaN(d.getTime())) {
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yy = String(d.getFullYear()).slice(-2);
      return `${dd}/${mm}/${yy}`;
    }
  } catch {
    // fallback
  }
  return str;
}

export function formatFechaEjecucion(raw) {
  if (!raw) return "--";
  const str = String(raw).trim();
  if (!str) return "--";
  try {
    const d = new Date(str);
    if (!isNaN(d.getTime())) {
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yy = String(d.getFullYear()).slice(-2);
      if (str.includes("T") || str.includes(":")) {
        const hh = String(d.getHours()).padStart(2, "0");
        const min = String(d.getMinutes()).padStart(2, "0");
        return `${dd}/${mm}/${yy} ${hh}:${min}`;
      }
      return `${dd}/${mm}/${yy}`;
    }
  } catch {
    // fallback
  }
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(str)) {
    return str;
  }
  return str;
}

// ==========================================
// Componente Documento PDF del Reporte Diario
// ==========================================
export const DailyReportDocument = ({
  reportDate = "",
  dateISO = "",
  weekInfo = "",
  _machineFilter = "all",
  machineName = "Todas las Máquinas (Planta General)",
  _specialityFilter = "all",
  specialityLabel = "Consolidado (Todas las Especialidades)",
  shiftInfo = "Jornada Regular",
  generatedBy = "Supervisor de Mantenimiento",
  generationDate = "",
  stats = {},
  machineBreakdown = [],
  chronologyList = [],
  shiftNotes = "",
  orders = [],
}) => {
  const {
    total = 0,
    plannedCount = 0,
    reprogrammedCount = 0,
    overdueCount = 0,
    completedCount = 0,
    inProgressCount = 0,
    pctPlanned = 0,
    pctReprogrammed = 0,
    pctOverdue = 0,
    pctCompleted = 0,
    totalEstHours = 0,
    totalRealHours = 0,
    deviationHours = 0,
    ctrlCalidadCount = null,
    mahpiCount = null,
    specialTalleresCount = null,
  } = stats || {};

  // -------------------------------------------------------------------------
  // Conteo y análisis de órdenes con Taller CTRLCALIDAD || MAHPI
  // Formula: order.tasks.data[n].Taller === "CTRLCALIDAD" || "MAHPI"
  // -------------------------------------------------------------------------
  const talleresAnalysis = React.useMemo(() => {
    // Buscar órdenes desde `orders` o desde `chronologyList`
    const source = Array.isArray(orders) && orders.length > 0
      ? orders
      : (Array.isArray(chronologyList) ? chronologyList : []);

    let ctrlOrdersCount = 0;
    let mahpiOrdersCount = 0;
    let combinedOrdersCount = 0;
    let ctrlTasksTotal = 0;
    let mahpiTasksTotal = 0;
    const matchingList = [];

    source.forEach((item) => {
      const taskList = Array.isArray(item?.tasks?.data)
        ? item.tasks.data
        : Array.isArray(item?.order?.tasks?.data)
          ? item.order.tasks.data
          : Array.isArray(item?.tasks)
            ? item.tasks
            : Array.isArray(item?.order?.tasks)
              ? item.order.tasks
              : [];

      let itemCtrlTasks = 0;
      let itemMahpiTasks = 0;

      taskList.forEach((t) => {
        if (isCtrlCalidadTaller(t?.Taller)) {
          itemCtrlTasks++;
        } else if (isMahpiTaller(t?.Taller)) {
          itemMahpiTasks++;
        }
      });

      const hasCtrl = itemCtrlTasks > 0;
      const hasMh = itemMahpiTasks > 0;

      if (hasCtrl) {
        ctrlOrdersCount++;
        ctrlTasksTotal += itemCtrlTasks;
      }
      if (hasMh) {
        mahpiOrdersCount++;
        mahpiTasksTotal += itemMahpiTasks;
      }
      if (hasCtrl || hasMh) {
        combinedOrdersCount++;
        const code = item.code || item.order?.code || item.info?.code || "";
        const machine = item.machineCode || item.machineName || item.order?.info?.Unidad || "";
        const description = item.description || item.order?.info?.Descripcion || item.info?.Descripcion || "";
        matchingList.push({
          code,
          machine,
          description,
          hasCtrl,
          hasMh,
          ctrlTasks: itemCtrlTasks,
          mahpiTasks: itemMahpiTasks,
        });
      }
    });

    return {
      ctrlOrdersCount,
      mahpiOrdersCount,
      combinedOrdersCount,
      ctrlTasksTotal,
      mahpiTasksTotal,
      matchingList,
    };
  }, [orders, chronologyList]);

  const finalCombinedOrders = specialTalleresCount !== null && specialTalleresCount !== undefined
    ? specialTalleresCount
    : talleresAnalysis.combinedOrdersCount;

  const finalCtrlOrders = ctrlCalidadCount !== null && ctrlCalidadCount !== undefined
    ? ctrlCalidadCount
    : talleresAnalysis.ctrlOrdersCount;

  const finalMahpiOrders = mahpiCount !== null && mahpiCount !== undefined
    ? mahpiCount
    : talleresAnalysis.mahpiOrdersCount;

  return (
    <Document
      title={`Reporte_Diario_Mantenimiento_${dateISO || "SIGEM"}`}
      author="SIGEM - Cartocor"
      subject="Reporte Diario de Mantenimiento Planificado"
      creator="Yerko Sepúlveda Rojas"
    >
      <Page size="A4" orientation="landscape" style={styles.page}>
        {/* ======================================================== */}
        {/* ENCABEZADO INSTITUCIONAL                                */}
        {/* ======================================================== */}
        <View style={styles.headerContainer}>
          {/* Logo / Identidad */}
          <View style={styles.headerLeft}>
            <View>
              <Text style={styles.companyName}>CARTOCOR CHILE</Text>
              <Text style={styles.plantSubtext}>SIGEM • Sistema de Gestión de Mantenimiento</Text>
            </View>
          </View>

          {/* Título Central */}
          <View style={styles.headerCenter}>
            <Text style={styles.reportTitle}>REPORTE DIARIO DE MANTENIMIENTO</Text>
            <Text style={styles.reportSubtitle}>
              PROGRAMACIÓN OPERATIVA, CONTROL DE CUMPLIMIENTO Y CRONOGRAMA
            </Text>
          </View>

          {/* Metadata Operativa */}
          <View style={styles.headerRight}>
            <View style={styles.headerMetaRow}>
              <Text style={styles.headerMetaLabel}>Fecha:</Text>
              <Text style={styles.headerMetaValue}>{dateISO} ({reportDate || "Día seleccionado"})</Text>
            </View>
            <View style={styles.headerMetaRow}>
              <Text style={styles.headerMetaLabel}>Semana:</Text>
              <Text style={styles.headerMetaValue}>{weekInfo || "--"}</Text>
            </View>
            <View style={styles.headerMetaRow}>
              <Text style={styles.headerMetaLabel}>Máquina(s):</Text>
              <Text style={styles.headerMetaValue}>{machineName}</Text>
            </View>
            <View style={styles.headerMetaRow}>
              <Text style={styles.headerMetaLabel}>Especialidad:</Text>
              <Text style={styles.headerMetaValue}>{specialityLabel}</Text>
            </View>
            <View style={styles.headerMetaRow}>
              <Text style={styles.headerMetaLabel}>Generado por:</Text>
              <Text style={styles.headerMetaValue}>{generatedBy} • {generationDate}</Text>
            </View>
          </View>
        </View>

        {/* Separador Institucional */}
        <View style={styles.headerBottomBorder} />

        {/* ======================================================== */}
        {/* TIRA DE INDICADORES CLAVE (KPIs CON REQUERIMIENTOS)      */}
        {/* 1. Total (100% que incluye reprogramadas)                */}
        {/* 2. % Planificadas                                       */}
        {/* 3. % Reprogramadas                                      */}
        {/* 4. % Vencidas                                           */}
        {/* 5. % Cumplimiento y Horas (Est vs Real)                  */}
        {/* ======================================================== */}
        <View style={styles.kpiSection}>
          <View style={styles.kpiRow}>
            {/* KPI 1: TOTAL DE ÓRDENES (BASE TOTAL DE LA JORNADA) */}
            <View style={[styles.kpiCard, { backgroundColor: COLORS.zebraBg }]}>
              <View style={styles.kpiCardHeader}>
                <Text style={[styles.kpiCardTitle, { color: COLORS.navyDark }]}>Total Órdenes Día</Text>
                <Text style={[styles.kpiCardBadge, { backgroundColor: COLORS.navyLight, color: COLORS.white }]}>
                  BASE 100%
                </Text>
              </View>
              <View style={styles.kpiCardMainRow}>
                <Text style={[styles.kpiCardValue, { color: COLORS.navyDark }]}>{total}</Text>
                <Text style={styles.kpiCardSubValue}>OTs programadas</Text>
              </View>
              <View style={styles.kpiCardDivider} />
              <Text style={[styles.kpiCardFooter, { color: COLORS.slateText }]}>
                Incluye planificadas, reprogramadas y vencidas
              </Text>
            </View>

            {/* KPI 2: % DE ÓRDENES PLANIFICADAS */}
            <View style={[styles.kpiCard, { backgroundColor: "#faf5ff" }]}>
              <View style={styles.kpiCardHeader}>
                <Text style={[styles.kpiCardTitle, { color: COLORS.plannedText }]}>% Planificadas</Text>
                <Text style={[styles.kpiCardBadge, { backgroundColor: COLORS.plannedBg, color: COLORS.plannedText }]}>
                  {plannedCount} OTs
                </Text>
              </View>
              <View style={styles.kpiCardMainRow}>
                <Text style={[styles.kpiCardValue, { color: COLORS.plannedText }]}>{pctPlanned}%</Text>
                <Text style={styles.kpiCardSubValue}>del total asignado</Text>
              </View>
              <View style={styles.kpiCardDivider} />
              <Text style={[styles.kpiCardFooter, { color: COLORS.plannedText }]}>
                Todas las planificadas para ese día
              </Text>
            </View>

            {/* KPI 3: % DE ÓRDENES REPROGRAMADAS */}
            <View style={[styles.kpiCard, { backgroundColor: "#fffbeb" }]}>
              <View style={styles.kpiCardHeader}>
                <Text style={[styles.kpiCardTitle, { color: COLORS.reprogText }]}>% Reprogramadas</Text>
                <Text style={[styles.kpiCardBadge, { backgroundColor: COLORS.reprogBg, color: COLORS.reprogText }]}>
                  {reprogrammedCount} OTs
                </Text>
              </View>
              <View style={styles.kpiCardMainRow}>
                <Text style={[styles.kpiCardValue, { color: COLORS.reprogText }]}>{pctReprogrammed}%</Text>
                <Text style={styles.kpiCardSubValue}>del total</Text>
              </View>
              <View style={styles.kpiCardDivider} />
              <Text style={[styles.kpiCardFooter, { color: COLORS.reprogText }]}>
                Reasignadas / Cambio de ventana horaria
              </Text>
            </View>

            {/* KPI 4: % DE ÓRDENES VENCIDAS */}
            <View style={[styles.kpiCard, { backgroundColor: "#fff1f2" }]}>
              <View style={styles.kpiCardHeader}>
                <Text style={[styles.kpiCardTitle, { color: COLORS.overdueText }]}>% Vencidas</Text>
                <Text style={[styles.kpiCardBadge, { backgroundColor: COLORS.overdueBg, color: COLORS.overdueText }]}>
                  {overdueCount} OTs
                </Text>
              </View>
              <View style={styles.kpiCardMainRow}>
                <Text style={[styles.kpiCardValue, { color: COLORS.overdueText }]}>{pctOverdue}%</Text>
                <Text style={styles.kpiCardSubValue}>del total</Text>
              </View>
              <View style={styles.kpiCardDivider} />
              <Text style={[styles.kpiCardFooter, { color: COLORS.overdueText }]}>
                Plazo expirado
              </Text>
            </View>

            {/* KPI 5: % COMPLETADAS / CUMPLIMIENTO */}
            <View style={[styles.kpiCard, styles.kpiCardLast, { backgroundColor: "#f0fdf4" }]}>
              <View style={styles.kpiCardHeader}>
                <Text style={[styles.kpiCardTitle, { color: COLORS.completedText }]}>% Cumplimiento</Text>
                <Text style={[styles.kpiCardBadge, { backgroundColor: COLORS.completedBg, color: COLORS.completedText }]}>
                  {completedCount} OTs
                </Text>
              </View>
              <View style={styles.kpiCardMainRow}>
                <Text style={[styles.kpiCardValue, { color: COLORS.completedText }]}>{pctCompleted}%</Text>
                <Text style={styles.kpiCardSubValue}>
                  {totalRealHours}h / {totalEstHours}h
                </Text>
              </View>
              <View style={styles.kpiCardDivider} />
              <Text style={[styles.kpiCardFooter, { color: COLORS.completedText }]}>
                {inProgressCount} en curso • Desv: {deviationHours > 0 ? `+${deviationHours}h` : `${deviationHours}h`}
              </Text>
            </View>
          </View>
        </View>

        {/* ======================================================== */}
        {/* RESUMEN POR MÁQUINA (SI APLICA A VARIAS MÁQUINAS)        */}
        {/* ======================================================== */}
        {machineBreakdown && machineBreakdown.length > 0 && (
          <View style={styles.machineBreakdownSection} wrap={false}>
            <View style={styles.sectionTitleRow}>
              <Text style={styles.sectionTitle}>
                Distribución por Máquina / Línea de Producción
              </Text>
              <Text style={styles.sectionCountBadge}>
                {machineBreakdown.length} {machineBreakdown.length === 1 ? "máquina intervenida" : "máquinas intervenidas"}
              </Text>
            </View>
            <View style={styles.sectionTitleDivider} />
            <View style={styles.machinePillsRow}>
              {machineBreakdown.map((m, idx) => (
                <View key={`mb-${idx}`} style={styles.machinePill}>
                  <Text style={styles.machinePillCode}>{m.code || m.key}</Text>
                  <Text style={styles.machinePillName}>{m.name || m.label}</Text>
                  <Text style={styles.machinePillStats}>
                    {m.ordersCount} OTs ({m.completedCount} comp) • {m.estHours}h
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* ======================================================== */}
        {/* SEGMENTO: TALLERES CONTROL DE CALIDAD Y MAHPI           */}
        {/* Conteo de órdenes con tasks.Taller = CTRLCALIDAD || MAHPI*/}
        {/* ======================================================== */}
        <View style={styles.talleresSection} wrap={false}>
          <View style={styles.sectionTitleRow}>
            <Text style={styles.sectionTitle}>
              Órdenes con Taller Control de Calidad / MAHPI
            </Text>
            <Text style={styles.sectionCountBadge}>
              {finalCombinedOrders} {finalCombinedOrders === 1 ? "orden requerida" : "órdenes requeridas"}
              {total > 0 ? ` (${Math.round((finalCombinedOrders / total) * 1000) / 10}% de la jornada)` : ""}
            </Text>
          </View>
          <View style={styles.sectionTitleDivider} />

          {/* Tarjetas de Resumen */}
          <View style={styles.talleresCardsRow}>
            {/* KPI 1: TOTAL COMBINADO (CTRLCALIDAD || MAHPI) */}
            <View style={[styles.tallerKpiCard, { backgroundColor: COLORS.white }]}>
              <View style={styles.tallerKpiCardHeader}>
                <Text style={styles.tallerKpiTitle}>Total CTRLCALIDAD || MAHPI</Text>
                <Text style={[styles.tallerKpiBadge, { backgroundColor: COLORS.navyLight, color: COLORS.white }]}>
                  TALLER
                </Text>
              </View>
              <View style={styles.tallerKpiValueRow}>
                <Text style={[styles.tallerKpiValue, { color: COLORS.navyDark }]}>
                  {finalCombinedOrders}
                </Text>
                <Text style={styles.tallerKpiSub}>OTs con taller asignado</Text>
              </View>
              <View style={styles.tallerKpiDivider} />
              <Text style={styles.tallerKpiFooter}>
                Órdenes que requieren validación de calidad o soporte de taller
              </Text>
            </View>

            {/* KPI 2: CTRLCALIDAD */}
            <View style={[styles.tallerKpiCard, { backgroundColor: COLORS.ctrlCalidadBg }]}>
              <View style={styles.tallerKpiCardHeader}>
                <Text style={[styles.tallerKpiTitle, { color: COLORS.ctrlCalidadText }]}>
                  Control de Calidad (CTRLCALIDAD)
                </Text>
                <Text style={[styles.tallerKpiBadge, { backgroundColor: COLORS.ctrlCalidadBorder, color: COLORS.ctrlCalidadText }]}>
                  CALIDAD
                </Text>
              </View>
              <View style={styles.tallerKpiValueRow}>
                <Text style={[styles.tallerKpiValue, { color: COLORS.ctrlCalidadText }]}>
                  {finalCtrlOrders}
                </Text>
                <Text style={[styles.tallerKpiSub, { color: COLORS.ctrlCalidadText }]}>
                  {finalCtrlOrders === 1 ? "orden" : "órdenes"} ({talleresAnalysis.ctrlTasksTotal} {talleresAnalysis.ctrlTasksTotal === 1 ? "tarea" : "tareas"})
                </Text>
              </View>
              <View style={[styles.tallerKpiDivider, { backgroundColor: COLORS.ctrlCalidadBorder }]} />
              <Text style={[styles.tallerKpiFooter, { color: COLORS.ctrlCalidadText }]}>
                Pautas de inspección y liberación de calidad
              </Text>
            </View>

            {/* KPI 3: MAHPI */}
            <View style={[styles.tallerKpiCard, styles.tallerKpiCardLast, { backgroundColor: COLORS.mahpiBg }]}>
              <View style={styles.tallerKpiCardHeader}>
                <Text style={[styles.tallerKpiTitle, { color: COLORS.mahpiText }]}>
                  Taller MAHPI (MAHPI)
                </Text>
                <Text style={[styles.tallerKpiBadge, { backgroundColor: COLORS.mahpiBorder, color: COLORS.mahpiText }]}>
                  MAHPI
                </Text>
              </View>
              <View style={styles.tallerKpiValueRow}>
                <Text style={[styles.tallerKpiValue, { color: COLORS.mahpiText }]}>
                  {finalMahpiOrders}
                </Text>
                <Text style={[styles.tallerKpiSub, { color: COLORS.mahpiText }]}>
                  {finalMahpiOrders === 1 ? "orden" : "órdenes"} ({talleresAnalysis.mahpiTasksTotal} {talleresAnalysis.mahpiTasksTotal === 1 ? "tarea" : "tareas"})
                </Text>
              </View>
              <View style={[styles.tallerKpiDivider, { backgroundColor: COLORS.mahpiBorder }]} />
              <Text style={[styles.tallerKpiFooter, { color: COLORS.mahpiText }]}>
                Intervención o mecanizado en taller MAHPI
              </Text>
            </View>
          </View>

          {/* Listado de OTs coincidentes */}
          {talleresAnalysis.matchingList.length > 0 ? (
            <View style={styles.talleresPillsRow}>
              {talleresAnalysis.matchingList.map((ord, idx) => {
                const isBoth = ord.hasCtrl && ord.hasMh;
                const isCtrlOnly = ord.hasCtrl && !ord.hasMh;
                const pillBadgeBg = isBoth ? "#ede9fe" : isCtrlOnly ? COLORS.ctrlCalidadBorder : COLORS.mahpiBorder;
                const pillBadgeText = isBoth ? "#5b21b6" : isCtrlOnly ? COLORS.ctrlCalidadText : COLORS.mahpiText;
                const pillLabel = isBoth ? "CTRLCALIDAD + MAHPI" : isCtrlOnly ? "CTRLCALIDAD" : "MAHPI";

                return (
                  <View key={`taller-item-${ord.code || idx}`} style={styles.tallerPill}>
                    <Text style={styles.tallerPillCode}>#{ord.code}</Text>
                    <View style={[styles.tallerPillBadge, { backgroundColor: pillBadgeBg }]}>
                      <Text style={{ fontSize: 6.5, fontFamily: "Helvetica-Bold", color: pillBadgeText }}>
                        {pillLabel}
                      </Text>
                    </View>
                    {ord.machine && (
                      <Text style={styles.tallerPillMachine} numberOfLines={1}>
                        {ord.machine}
                      </Text>
                    )}
                    {ord.description && (
                      <Text style={styles.tallerPillDesc} numberOfLines={1}>
                        • {ord.description}
                      </Text>
                    )}
                  </View>
                );
              })}
            </View>
          ) : (
            <Text style={styles.tallerEmptyText}>
              No se registran órdenes con tareas asignadas a los talleres CTRLCALIDAD o MAHPI para los filtros aplicados en esta fecha.
            </Text>
          )}
        </View>

        {/* ======================================================== */}
        {/* CRONOGRAMA EN FORMATO LISTA DETALLADA                   */}
        {/* ======================================================== */}
        <View style={styles.cronogramaSection}>
          <View style={styles.sectionTitleRow}>
            <Text style={styles.sectionTitle}>
              Cronograma de Mantenimiento en Formato Lista ({chronologyList.length} Intervenciones)
            </Text>
            <Text style={styles.sectionCountBadge}>
              Orden cronológico de ejecución diaria • Turno / T0: {shiftInfo}
            </Text>
          </View>
          <View style={styles.sectionTitleDivider} />

          {/* Encabezado de la Tabla (No fixed para evitar loops de paginación) */}
          <View style={styles.tableHeader}>
            <Text style={[styles.thCol, styles.colTime]}>Horario</Text>
            <Text style={[styles.thCol, styles.colCode]}>OT N°</Text>
            <Text style={[styles.thCol, styles.colDates]}>Emisión / Ejec.</Text>
            <Text style={[styles.thCol, styles.colMachine]}>Máquina</Text>
            <Text style={[styles.thCol, styles.colSpec]}>Espec.</Text>
            <Text style={[styles.thCol, styles.colDesc]}>Tarea / Descripción Operativa</Text>
            <Text style={[styles.thCol, styles.colMaintainer]}>Mantenedor</Text>
            <Text style={[styles.thCol, styles.colHours]}>Horas (E/R)</Text>
            <Text style={[styles.thCol, styles.colStatus]}>Estado</Text>
            <Text style={[styles.thCol, styles.colNotes]}>Observaciones</Text>
          </View>

          {/* Filas de la Lista de Órdenes */}
          {chronologyList.length === 0 ? (
            <View style={[styles.tableRow, { justifyContent: "center", paddingVertical: 12 }]}>
              <Text style={[styles.tdMuted, { fontSize: 8 }]}>
                No se registran órdenes planificadas para los criterios seleccionados en esta fecha.
              </Text>
            </View>
          ) : (
            chronologyList.map((item, idx) => {
              const badgeStyle = getStatusBadgeStyle(item);
              const specNum = Number(item.speciality);
              const isElec = specNum === 1 || String(item.speciality).toLowerCase().includes("el");
              const isAut = specNum === 3 || String(item.speciality).toLowerCase().includes("aut");
              const specBg = isElec ? COLORS.elecBg : isAut ? COLORS.autBg : COLORS.mecBg;
              const specText = isElec ? COLORS.elecText : isAut ? COLORS.autText : COLORS.mecText;
              const specBadgeText = isElec ? "ELÉC" : isAut ? "AUT" : "MEC";
              const isZebra = idx % 2 === 1;

              const itemTasks = Array.isArray(item.tasks?.data)
                ? item.tasks.data
                : Array.isArray(item.order?.tasks?.data)
                  ? item.order.tasks.data
                  : Array.isArray(item.tasks)
                    ? item.tasks
                    : Array.isArray(item.order?.tasks)
                      ? item.order.tasks
                      : [];
              const itemHasCtrl = itemTasks.some((t) => isCtrlCalidadTaller(t?.Taller));
              const itemHasMh = itemTasks.some((t) => isMahpiTaller(t?.Taller));

              const rawFechaEmision = item.fechaEmision || item.order?.info?.["F inicial"] || item.order?.info?.["Fecha Inicio"] || item.info?.["F inicial"] || null;
              const rawFechaEjecucion = item.fechaEjecucion || item.order?.info?.fecha_fin || item.order?.fecha_fin || item.order?.info?.["F Real Ejecucion"] || item.info?.fecha_fin || null;
              const fEmision = formatFechaEmision(rawFechaEmision);
              const fEjecucion = formatFechaEjecucion(rawFechaEjecucion);

              // Motivo de anulación para órdenes en status 3 (obs_anulada[1])
              const isAnnulled = Number(item.status) === 3 || Number(item.order?.info?.status) === 3;
              const obsAnuladaRaw = item.obsAnulada || item.order?.info?.obs_anulada || item.info?.obs_anulada;
              let motivoAnulacion = null;
              if (Array.isArray(obsAnuladaRaw)) {
                motivoAnulacion = obsAnuladaRaw[1] || obsAnuladaRaw[0] || null;
              } else if (typeof obsAnuladaRaw === "string" && obsAnuladaRaw.trim()) {
                motivoAnulacion = obsAnuladaRaw.trim();
              }

              return (
                <View key={`cron-item-${item.code || idx}`} wrap={false}>
                  <View style={[styles.tableRow, isZebra ? styles.tableRowZebra : {}]}>
                    {/* Horario */}
                    <View style={styles.colTime}>
                      <Text style={styles.tdTextBold}>
                        {item.timeRange || item.clockStart || "--:--"}
                      </Text>
                      {item.relativeStr && (
                        <Text style={styles.tdMuted}>{item.relativeStr}</Text>
                      )}
                    </View>

                    {/* N° OT */}
                    <View style={styles.colCode}>
                      <Text style={[styles.tdTextBold, { color: COLORS.mecText }]}>
                        #{item.code}
                      </Text>
                      {itemHasCtrl && (
                        <View style={[styles.badge, { backgroundColor: COLORS.ctrlCalidadBg, marginTop: 1, paddingVertical: 1 }]}>
                          <Text style={[styles.badgeText, { color: COLORS.ctrlCalidadText, fontSize: 5 }]}>
                            CTRLCAL
                          </Text>
                        </View>
                      )}
                      {itemHasMh && (
                        <View style={[styles.badge, { backgroundColor: COLORS.mahpiBg, marginTop: 1, paddingVertical: 1 }]}>
                          <Text style={[styles.badgeText, { color: COLORS.mahpiText, fontSize: 5 }]}>
                            MAHPI
                          </Text>
                        </View>
                      )}
                    </View>

                    {/* Fechas: Emisión (F inicial) y Ejecución (fecha_fin) */}
                    <View style={styles.colDates}>
                      <Text style={styles.tdText}>
                        Emi: <Text style={styles.tdTextBold}>{fEmision}</Text>
                      </Text>
                      <Text style={styles.tdMuted}>
                        Ejec: {fEjecucion}
                      </Text>
                    </View>

                    {/* Máquina */}
                    <View style={styles.colMachine}>
                      <Text style={styles.tdTextBold} numberOfLines={1}>
                        {item.machineCode || item.machineName || "OTRA"}
                      </Text>
                      <Text style={styles.tdMuted} numberOfLines={1}>
                        {item.machineName || ""}
                      </Text>
                    </View>

                    {/* Especialidad */}
                    <View style={styles.colSpec}>
                      <View
                        style={[
                          styles.badge,
                          {
                            backgroundColor: specBg,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.badgeText,
                            { color: specText },
                          ]}
                        >
                          {specBadgeText}
                        </Text>
                      </View>
                    </View>

                    {/* Descripción de la Tarea */}
                    <View style={styles.colDesc}>
                      <Text style={styles.tdText} numberOfLines={2}>
                        {item.description || "Sin descripción de trabajo"}
                      </Text>
                      {item.unidad && item.unidad !== item.machineCode && (
                        <Text style={styles.tdMuted} numberOfLines={1}>
                          Unidad: {item.unidad}
                        </Text>
                      )}
                    </View>

                    {/* Mantenedor Asignado */}
                    <View style={styles.colMaintainer}>
                      <Text style={styles.tdTextBold} numberOfLines={1}>
                        {item.maintainerName || "Sin Asignar"}
                      </Text>
                      {item.assignedByName && (
                        <Text style={styles.tdMuted} numberOfLines={1}>
                          Asig por: {item.assignedByName}
                        </Text>
                      )}
                    </View>

                    {/* Horas Est / Real */}
                    <View style={styles.colHours}>
                      <Text style={styles.tdText}>
                        Est: <Text style={styles.tdTextBold}>{item.estHours || 0}h</Text>
                      </Text>
                      <Text style={styles.tdMuted}>
                        Real: {item.realHours > 0 ? `${item.realHours}h` : "--"}
                        {item.deviationHours !== null && item.deviationHours !== undefined
                          ? ` (${item.deviationHours > 0 ? `+${item.deviationHours}` : item.deviationHours}h)`
                          : ""}
                      </Text>
                    </View>

                    {/* Estado */}
                    <View style={styles.colStatus}>
                      <View
                        style={[
                          styles.badge,
                          {
                            backgroundColor: badgeStyle.bg,
                          },
                        ]}
                      >
                        <Text style={[styles.badgeText, { color: badgeStyle.text }]}>
                          {badgeStyle.label}
                        </Text>
                      </View>
                    </View>

                    {/* Observaciones / Motivo (Muestra motivo de anulación obs_anulada[1] en status 3) */}
                    <View style={styles.colNotes}>
                      {isAnnulled ? (
                        <Text style={[styles.tdMuted, { color: COLORS.overdueText }]} numberOfLines={2}>
                          {motivoAnulacion || "Anulada"}
                        </Text>
                      ) : (
                        <Text style={styles.tdMuted} numberOfLines={2}>
                          {item.motivoReprogramacion || item.notes || "--"}
                        </Text>
                      )}
                    </View>
                  </View>
                  {/* Línea divisoria de fila */}
                  <View style={styles.tableRowDivider} />
                </View>
              );
            })
          )}
        </View>

        {/* ======================================================== */}
        {/* PIE DE PÁGINA (Paginación Dinámica sin bordes conflictivos)*/}
        {/* ======================================================== */}
        <View style={styles.pageFooter} fixed>
          <View style={styles.pageFooterDivider} />
          <View style={styles.pageFooterContent}>
            <Text>
              CARTOCOR Chile • SIGEM • Reporte de Mantenimiento • {dateISO}
            </Text>
            <Text render={({ pageNumber, totalPages }) => `Página ${pageNumber} de ${totalPages}`} />
          </View>
        </View>
      </Page>
    </Document>
  );
};

// ==========================================
// Función de Generación y Descarga de Blob PDF
// ==========================================
export async function generateDailyReportPdfBlob(reportData) {
  const doc = <DailyReportDocument {...reportData} />;
  return await pdf(doc).toBlob();
}

/**
 * Dispara la descarga del Reporte Diario en PDF con nomenclatura estándar
 */
export async function downloadDailyReportPdf(reportData, customFilename = null) {
  const blob = await generateDailyReportPdfBlob(reportData);
  const dateStr = reportData?.dateISO || new Date().toISOString().split("T")[0];
  const machineStr = reportData?.machineFilter && reportData.machineFilter !== "all"
    ? `_${reportData.machineFilter}`
    : "";
  const specStr = reportData?.specialityFilter && reportData.specialityFilter !== "all"
    ? `_Esp${reportData.specialityFilter}`
    : "";
  const defaultFilename = `Reporte_Diario_Mantenimiento_SIGEM_${dateStr}${machineStr}${specStr}.pdf`;
  const filename = customFilename || defaultFilename;

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

export default DailyReportDocument;
