/** Respaldo completo en un archivo. Cada módulo entrega y recupera sus propios datos. */
import { nowISO } from "@/shared/timezone";
import {
  fetchUsers,
  getSpecialities,
  listRoles,
  loadSpecialities,
  notifyUsersChanged,
  readStoredUsers,
  restoreRoles,
  restoreSpecialities,
  restoreUsers,
} from "@/core/people";
import {
  fetchOrders,
  notifyOrdersChanged,
  readCachedOrders,
  restoreOrders,
} from "@/modules/ordenes";

const TYPE = "SIGEMBackup";

/** `scope` es "all", "users" u "orders". */
export async function exportDatabaseBackup(scope = "all") {
  const withUsers = scope !== "orders";
  const withOrders = scope !== "users";
  const roles = withUsers ? (await listRoles()).roles : [];
  await loadSpecialities();

  const read = async (readUsers, readOrders) => ({
    users: withUsers ? await readUsers() : [],
    orders: withOrders ? await readOrders() : [],
  });
  let data = null;
  if (navigator.onLine) {
    try {
      data = await read(fetchUsers, () => fetchOrders((table) => table.select("*")));
    } catch (err) {
      console.warn("[Respaldo] El servidor no respondió, se usa lo guardado en el equipo.", err);
    }
  }
  // Sin servidor solo queda lo guardado en el equipo, que puede estar incompleto.
  const fromCache = !data;
  data ??= await read(readStoredUsers, readCachedOrders);

  return {
    fromCache,
    type: TYPE,
    version: 2,
    scope,
    exportedAt: nowISO(),
    data: {
      users: data.users.map((user) => ({ ...user, active: user.state ?? user.active })),
      orders: data.orders,
      roles,
      specialities: getSpecialities()
        .filter((speciality) => !speciality.builtIn)
        .map(({ id, name, code }) => ({ id, name, code })),
    },
  };
}

function readBackup(fileText) {
  if (!fileText || typeof fileText !== "string") {
    throw new Error("El archivo de respaldo está vacío o es inválido.");
  }
  let backup;
  try {
    backup = JSON.parse(fileText);
  } catch {
    throw new Error("El archivo cargado no posee un formato JSON válido.");
  }
  if (backup?.type !== TYPE) {
    throw new Error("El archivo no corresponde a un respaldo legítimo de este sistema.");
  }
  const { users = [], orders = [], roles = [], specialities = [] } = backup.data ?? {};
  return { users, orders, roles, specialities };
}

/** Recupera un respaldo. Sin conexión queda en la cola y se envía al volver. */
export async function importDatabaseBackup(fileText) {
  const { users, orders, roles, specialities } = readBackup(fileText);
  const { available: hasRoles } = await listRoles();
  const { available: hasSpecialities } = await loadSpecialities();

  if (navigator.onLine) {
    // Primero lo que las personas y las órdenes nombran.
    if (hasSpecialities) await restoreSpecialities(specialities);
    if (hasRoles) await restoreRoles(roles);
  }
  await restoreUsers(users, { withRoles: hasRoles });
  await restoreOrders(orders);

  notifyUsersChanged("backup-imported");
  notifyOrdersChanged("backup-imported");
  return { restored: { users: users.length, orders: orders.length } };
}
