/**
 * Versiones de la página. Todo rol, incluidos los que crea el administrador,
 * usa una de estas vistas.
 */
export const VIEWS = {
  admin: {
    label: "Administrador",
    home: "/inicio",
    description:
      "Ve todo: usuarios, órdenes, planificación, herramientas, métricas y PDF.",
  },
  supervisor: {
    label: "Supervisor",
    home: "/supervisor",
    description:
      "Reparte entre su equipo las pautas que definió el administrador y revisa lo realizado. Los demás cambios los pide.",
    needsSpeciality: true,
  },
  mantenedor: {
    label: "Mantenedor",
    home: "/mantenedor",
    description: "Ve y completa las órdenes que tiene asignadas. Para anular una, la pide.",
    needsSpeciality: true,
  },
  metricas: {
    label: "Solo métricas y PDF",
    home: "/metricas",
    description: "Consulta resultados y genera PDF. No puede cambiar órdenes ni usuarios.",
  },
};

/** Roles que siempre existen y no se pueden cambiar. */
export const BUILT_IN_ROLES = ["admin", "supervisor", "mantenedor"];

export const getHome = (view) => VIEWS[view]?.home ?? "/login";
