/** Roles: los tres fijos y los que crea el administrador. */
import { deleteRole } from "@/utils/APIdb";
import { BUILT_IN_ROLES, VIEWS } from "@/utils/views";
import CatalogManager from "./CatalogManager";
import RoleForm from "./RoleForm";

const LABELS = {
  add: "Nuevo rol",
  create: "Nuevo rol",
  edit: "Editar rol",
  inUse: (count) =>
    `No se puede eliminar: ${count === 1 ? "1 persona tiene" : `${count} personas tienen`} este rol. Cámbiales el rol primero.`,
  unavailable:
    "El servidor todavía no puede guardar roles propios. Falta aplicar la actualización de base de datos de la carpeta supabase/migraciones.",
};

export default function RolesManager({ roles, available, users, currentRoleId, onClose }) {
  const items = [
    ...BUILT_IN_ROLES.map((view) => ({
      id: view,
      name: VIEWS[view].label,
      detail: VIEWS[view].description,
      count: users.filter((user) => !user.role_id && user.role === view).length,
      builtIn: true,
    })),
    ...roles.map((role) => ({
      id: role.id,
      name: role.name,
      detail: BUILT_IN_ROLES.includes(role.view)
        ? `Ve lo mismo que ${VIEWS[role.view].label}.`
        : `${VIEWS[role.view]?.label ?? role.view}.`,
      count: users.filter((user) => user.role_id === role.id).length,
    })),
  ];

  return (
    <CatalogManager
      title="Roles"
      description="Cada rol define qué parte de la página ve una persona."
      items={items}
      labels={LABELS}
      available={available}
      onDelete={deleteRole}
      onClose={onClose}
      renderForm={({ item, onBusy, onSaved, onCancel }) => (
        <RoleForm
          role={roles.find((role) => role.id === item?.id)}
          roles={roles}
          users={users}
          isOwnRole={Boolean(item) && item.id === currentRoleId}
          onBusy={onBusy}
          onSaved={(role) =>
            onSaved(
              item
                ? `Se guardaron los cambios de «${role.name}».`
                : `Rol «${role.name}» creado. Ya lo puedes elegir al agregar o editar un usuario.`,
            )
          }
          onCancel={onCancel}
        />
      )}
    />
  );
}
