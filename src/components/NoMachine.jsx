import { Empty } from "@/components/supervisor/asignacion/pieces";

/** Aviso para quien es de Autónomo y todavía no tiene máquina. */
export default function NoMachine() {
  return (
    <Empty title="Tu cuenta no tiene máquina">
      En Autónomo cada persona ve las pautas de una sola máquina. Pídele al administrador que te asigne la tuya.
    </Empty>
  );
}
