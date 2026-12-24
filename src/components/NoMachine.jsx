import { Empty } from "@/components/supervisor/asignacion/pieces";

/** Aviso para quien es de Producción y todavía no tiene máquinas. */
export default function NoMachine() {
  return (
    <Empty title="Tu cuenta no tiene máquinas asociadas">
      En Producción cada persona ve las pautas de sus máquinas. Pídele al administrador que te asocie las tuyas.
    </Empty>
  );
}
