/**
 * Versiones de la página. Todo rol, incluidos los que crea el administrador,
 * usa una de estas vistas.
 */
export const VIEWS = {
  admin: {
    label: "Administrador",
    description:
      "Administra usuarios, órdenes y qué máquinas tienen mantención cada día. Aprueba solicitudes; no asigna pautas.",
  },
  supervisor: {
    label: "Supervisor",
    description:
      "Asigna a su equipo las pautas de su especialidad y revisa lo realizado. Los demás cambios los pide.",
    needsSpeciality: true,
  },
  mantenedor: {
    label: "Mantenedor",
    description: "Ve y completa las órdenes que tiene asignadas. Para anular una, la pide.",
    needsSpeciality: true,
  },
  metricas: {
    label: "Solo métricas y PDF",
    description: "Consulta resultados y genera PDF. No puede cambiar órdenes ni usuarios.",
  },
};

/** Roles que siempre existen y no se pueden cambiar. */
export const BUILT_IN_ROLES = ["admin", "supervisor", "mantenedor"];
