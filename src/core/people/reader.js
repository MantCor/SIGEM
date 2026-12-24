/**
 * Quien inició sesión. En Producción solo ve sus máquinas: se aplica al leer los
 * datos, para que ninguna pantalla muestre pautas de otras.
 */
import { canSeeMachine } from "./people";

let reader = null;

export const limitToMachinesOf = (user) => {
  reader = user;
};

export const canReadMachine = (machine) => canSeeMachine(reader, machine);
