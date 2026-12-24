/**
 * Reglas sin servidor, sobre 400 órdenes con datos incompletos o mal escritos y
 * las de la planta de prueba. Se guarda una huella por regla: si una cambia para
 * cualquiera de esas órdenes, cambia su huella.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { huella } from "../soporte/grabadora.mjs";
import { AHORA, PERSONAS, crearPlanta } from "../soporte/planta.mjs";

let r;
let ordenes;
let normales;

beforeAll(async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal("window", new EventTarget());
  vi.useFakeTimers({ now: AHORA, toFake: ["Date"] });
  r = await import("../soporte/reglas.mjs");
  const { crearOrdenesRaras } = await import("../soporte/ordenesRaras.mjs");
  normales = crearPlanta();
  ordenes = [...normales, ...crearOrdenesRaras(400)];
});

const intentar = (accion) => {
  try {
    return accion() ?? null;
  } catch (error) {
    return `error: ${error.message}`;
  }
};
const huellas = (reglas) =>
  Object.fromEntries(Object.entries(reglas).map(([nombre, regla]) => [nombre, huella(ordenes.map((o) => intentar(() => regla(o))))]));

describe("cada orden", () => {
  it("equipo, fechas, asignación y checklist", () => {
    expect(huellas({
      unidad: r.getOrderUnidad,
      máquina: (o) => Object.keys(r.MACHINES).filter((m) => r.matchesMachine(o, m)),
      servicio: (o) => Object.keys(r.SERVICES).filter((s) => r.matchesService(o, s)),
      asignaciones: r.getOrderAssignments,
      asignación: (o) => r.getOrderAssignmentInfo(o),
      "asignación de un día": (o) => r.getOrderAssignmentInfo(o, "2026-12-24"),
      semana: r.extractOrderWeekInfo,
      término: r.extractOrderFechaFin,
      "checklist vacía": r.isOrderChecklistEmpty,
      "ejecutada hoy": r.isOrderExecutionDateToday,
      "sin checklist": r.isOrderCompletedWithoutChecklist,
      anexos: r.getOrderAnnexes,
      "búsqueda": (o) => ["1", "rodam", "KBA", "ñandú", "", null].map((t) => intentar(() => r.matchesSearchTerm(o, t))),
    })).toMatchSnapshot();
  });

  it("planificación", () => {
    const { plan } = r;
    expect(huellas({
      máquina: plan.getMachineKey,
      frecuencia: plan.getFrequency,
      horas: plan.getEstimatedHours,
      "día planificado": plan.getPlannedISO,
      "día de inicio": plan.getStartISO,
      "día en el plan": plan.getPlanISO,
      "se propone anular": plan.shouldCancel,
      "ya empezó": plan.hasStarted,
      título: plan.getTitle,
    })).toMatchSnapshot();
    expect(plan.listMachineKeys(ordenes)).toMatchSnapshot("máquinas");
    expect(huella(plan.listOrderChanges(ordenes))).toMatchSnapshot("movimientos");
    expect(plan.countPlanned(normales)).toMatchSnapshot("contadores");
  });

  it("revisión", () => {
    expect(huellas({
      secciones: r.getReviewSections,
      comentarios: r.extractOrderComments,
      "firma del administrador": r.hasAdminReview,
      "firma del supervisor": r.hasSupervisorApproval,
    })).toMatchSnapshot();
    expect(r.countReviewSections(ordenes)).toMatchSnapshot("contadores");
    expect(huella(r.getReviewOptions(ordenes))).toMatchSnapshot("opciones");
  });

  it("reparto del supervisor", () => {
    const conPlazo = r.addExpiration(normales);
    expect(conPlazo.map((o) => [o.code, o.isOverdue, o.isNearDue, o.daysRemaining, r.getOrderHours(o)].join(" "))).toMatchSnapshot("plazos");
    expect(huella(r.addExpiration(ordenes))).toMatchSnapshot("plazos de las raras");
    const buscar = (filtros) => r.filterOrders(conPlazo, { ...r.NO_FILTERS, ...filtros }).map((o) => o.code);
    expect([{}, { machine: "KBA" }, { frequency: ["30", "90"] }, { unit: ["06 ISW - SECADOR"] }, { search: "33" }].map(buscar)).toMatchSnapshot("filtros");
    expect(r.getFilterOptions(conPlazo, r.NO_FILTERS)).toMatchSnapshot("opciones");
    const equipo = r.getActiveMaintainers(PERSONAS.map(({ state, ...p }) => ({ ...p, active: state })), 1);
    expect(r.getWorkloads(equipo, conPlazo).map(({ maintainer: _, ...carga }) => [carga, r.maintainerLabel(carga)])).toMatchSnapshot("cargas");
  });
});

describe("métricas y PDF", () => {
  const filas = () => {
    const usersByCode = new Map(PERSONAS.map((p) => [String(p.code), p]));
    return ordenes.map((o) => r.buildOrderRow(o, { usersByCode, isExpired: (orden) => orden.code % 5 === 0 }));
  };

  it("indicadores por período, equipo y persona", () => {
    const todas = filas();
    expect(r.summarize(todas)).toMatchSnapshot("resumen");
    const contar = (filtros) => r.filterRows(todas, { ...r.EMPTY_FILTERS, ...filtros }).length;
    expect([
      {}, { period: "month" }, { period: "year" }, { period: "7" }, { period: "todo" }, { period: "week", week: "2026-W52" },
      { period: "custom", from: "2026-12-01", to: "" }, { period: "todo", equipment: "m:KBA" }, { period: "todo", equipment: "s:GRS" }, { period: "todo", speciality: "2" },
    ].map((f) => [JSON.stringify(f), contar(f)])).toMatchSnapshot("filtros");
    expect(["day", "week", "month"].map((modo) => huella(r.groupByPeriod(todas, modo)))).toMatchSnapshot("tendencia");
    expect(huella(r.groupByEntity(todas, (f) => f.assigneeCode, (f) => f.assignee))).toMatchSnapshot("por persona");
    expect(Object.entries(r.DRILL).map(([clave, { label, test }]) => [clave, label, todas.filter(test).length])).toMatchSnapshot("detalle");
    expect(r.toCSV(["a", "b"], [["=1+1", 2], ['di"ce', null]])).toMatchSnapshot("Excel");
  });

  it("el PDF imprime lo mismo", () => {
    expect(huellas({ documento: (o) => r.getDocument(o) })).toMatchSnapshot();
    expect(r.getDocument(normales[8])).toMatchSnapshot("una orden");
    expect(r.loadFormat()).toMatchSnapshot("formato");
    expect(["2026-12-24", "2026-12-24T23:30:00.000-3:00.5", "05/04/2026", "", null].map((d) => intentar(() => r.formatDocDate(d)))).toMatchSnapshot("fechas");
  });
});

describe("cambios parciales", () => {
  it("aplica solo lo que cambió sobre la versión del servidor", () => {
    const [antes] = normales.filter((o) => o.code === 4);
    const despues = structuredClone(antes);
    Object.assign(despues.info, { status: 3, obs_anulada: ["ERROR", ""], hs_reales: 2, extra: undefined });
    delete despues.info.Tipo;
    despues.tasks.data[5].obs_assigned_to = "Nueva";
    despues.info.historial_asignaciones = [...antes.info.historial_asignaciones, { accion: "anulada" }];
    const cambio = r.createOrderPatch(antes, despues);
    expect(cambio).toMatchSnapshot("cambio");
    expect(r.isEmptyPatch(cambio)).toBe(false);
    expect(r.isEmptyPatch(r.createOrderPatch(antes, structuredClone(antes)))).toBe(true);
    expect(ordenes.map((o) => intentar(() => r.applyOrderPatch(o, cambio).info.status)).join("")).toMatchSnapshot("estados");
    const una = r.applyOrderPatch(antes, cambio);
    expect(r.applyOrderPatch(una, cambio)).toEqual(una);
  });

  it.each([[[], 0], [null, 0], [[{ status: 2 }, { status: "2" }], 2], [[{ status: 2 }, {}], 1], [[{}, {}], 0]])("tareas %j dan estado %i", (tareas, estado) => {
    expect(r.calculateOrderStatus(tareas)).toBe(estado);
  });
});

describe("personas, nombres y fechas", () => {
  it("área, máquinas, equipo y página de inicio", () => {
    expect(PERSONAS.map((p) => [p.code, r.getArea(p), r.getMachineLimit(p), r.lacksMachines(p), r.canSeeMachine(p, "KBA"), PERSONAS.filter((s) => s.role === "supervisor" && r.isInTeam(p, s)).map((s) => s.code), r.getHome(p.role)])).toMatchSnapshot();
    expect([r.getHome("otro"), r.getHome(), r.BUILT_IN_ROLES]).toMatchSnapshot("roles");
    expect(["corta1", "sololetras", "12345678", "ñandu2026"].map((c) => r.getPasswordRules(c))).toMatchSnapshot("contraseñas");
    expect(r.createTemporaryPassword()).toMatch(/^[A-Z][a-z]+-\d{4}$/);
  });

  it("nombres repetidos", () => {
    expect(["Mantenedores", " JEFE  de\u200bplanta ", "Supervisión", "a1", "", null, "x".repeat(41), "123"].map((n) => [r.cleanName(n), r.getNameKey(n), r.getNameError(n, ["Mantenedor", "Jefe de planta"], "del rol")])).toMatchSnapshot();
  });

  it("especialidades", () => {
    r.setCustomSpecialities([{ id: 4, name: "Instrumentista", code: "INS" }]);
    expect(["ELP ELECTRICO", "MEP", "aut autónomo", "INS X", "mecánicos", "", null, "XYZ"].map((t) => [t, r.findSpecialityId(t)])).toMatchSnapshot();
    expect([1, "2", 3, 4, 5, null].map((id) => r.getSpecialityName(id))).toMatchSnapshot("nombres");
    r.setCustomSpecialities([]);
  });

  it("días de Chile, también en los cambios de hora", () => {
    const textos = ["2026-12-24", "24/12/2026", "24-12-26", "2026-04-05", "2026-09-06", "31/02/2026", "2026-12-24T02:00:00Z", "", null, "ayer"];
    expect(textos.map((t) => [t, r.parseISODateString(t), r.parseChileDateString(t), r.parseAnyOrderDate(t), intentar(() => r.formatExecutionDate(t))])).toMatchSnapshot();
    expect(["2026-04-04", "2026-09-05"].map((d) => r.formatChileISODate(r.addChileDays(r.parseChileDateString(d), 2)))).toEqual(["2026-04-06", "2026-09-07"]);
    const rango = { from: "2026-12-28", to: "2027-01-03" };
    expect([r.countDays(rango), r.listDays(rango), r.getWeekRange("2026-12-24"), r.formatRange(rango), r.formatRange({ from: "2026-12-24", to: "2026-12-24" }), r.formatRange({ from: "2026-12-21", to: "2026-12-27" }), r.formatDayShort("2026-12-24"), r.getMonthDays("2027-02").length, r.addMonthsISO("2026-12", 1), r.isWeekend("2026-12-26")]).toMatchSnapshot("rangos");
    expect(["2026-12-31", "2027-01-01", "2027-01-04"].map((d) => r.getISOWeekAndYear(new Date(`${d}T12:00:00`)))).toMatchSnapshot("semanas");
  });
});
