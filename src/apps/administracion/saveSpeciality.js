import { saveSpeciality as saveInCatalog } from "@/core/people";
import { claimOrdersForSpeciality } from "@/modules/ordenes";

/**
 * Guarda una especialidad. Si tiene código, también le corresponden las órdenes ya
 * cargadas con ese código que estaban sin especialidad.
 */
export async function saveSpeciality(values) {
  const speciality = await saveInCatalog(values);
  let movedOrders = 0;
  if (speciality.code) {
    try {
      movedOrders = await claimOrdersForSpeciality(speciality);
    } catch (err) {
      console.warn("La especialidad se guardó, pero no se actualizaron sus órdenes.", err);
    }
  }
  return { speciality, movedOrders };
}
