/** Especialidades: las tres fijas y las que crea el administrador. */
import { deleteSpeciality } from "@/utils/APIdb";
import { useSpecialities } from "@/utils/specialities";
import CatalogManager from "./CatalogManager";
import SpecialityForm from "./SpecialityForm";

const LABELS = {
  add: "Nueva especialidad",
  create: "Nueva especialidad",
  edit: "Editar especialidad",
  inUse: (count) =>
    `No se puede eliminar: ${count === 1 ? "1 persona tiene" : `${count} personas tienen`} esta especialidad. Cámbiasela primero.`,
  unavailable:
    "El servidor todavía no puede guardar especialidades propias. Falta aplicar la actualización de base de datos de la carpeta supabase/migraciones.",
};

export default function SpecialitiesManager({ available, users, onClose }) {
  const specialities = useSpecialities();
  const items = specialities.map(({ id, name, code, builtIn }) => ({
    id,
    name,
    builtIn,
    detail: code ? `Código ${code}.` : "Sin código, no recibe órdenes.",
    count: users.filter((user) => Number(user.speciality) === id).length,
  }));

  return (
    <CatalogManager
      title="Especialidades"
      description="Cada supervisor y mantenedor ve las órdenes de su especialidad."
      items={items}
      labels={LABELS}
      available={available}
      onDelete={deleteSpeciality}
      onClose={onClose}
      renderForm={({ item, onBusy, onSaved, onCancel }) => (
        <SpecialityForm
          speciality={specialities.find((speciality) => speciality.id === item?.id)}
          onBusy={onBusy}
          onSaved={({ message }) => onSaved(message)}
          onCancel={onCancel}
        />
      )}
    />
  );
}
