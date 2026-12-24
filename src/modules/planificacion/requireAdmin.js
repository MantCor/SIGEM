export const requireAdmin = (by, action) => {
  if (by?.role !== "admin") {
    throw new Error(`Solo el administrador puede ${action}. Pídeselo con una solicitud.`);
  }
};
