/** Crea un trabajo extra que no viene de una pauta y lo deja planificado. */
import { useMemo, useState } from "react";
import Modal, { ModalError, ModalFooter } from "@/components/Modal";
import { Field, inputClass } from "@/components/metricas/controls";
import { createExtraOrder } from "@/utils/APIdb";
import { formatDayNumeric } from "@/utils/dateRange";
import { getMachineKey, getMachineLabel, isBlocked } from "@/utils/maintenancePlan";
import { getOrderUnidad } from "@/utils/orderFilters";
import { useSpecialities } from "@/utils/specialities";
import { formatChileISODate } from "@/utils/timezone";
import { useMachinePlan } from "./useMachinePlan";

export default function ExtraWorkDialog({
  orders,
  maintainers,
  initialDate,
  fixedSpeciality,
  user,
  onClose,
  onDone,
}) {
  const specialities = useSpecialities();
  const today = formatChileISODate();
  const [form, setForm] = useState({
    title: "",
    unit: "",
    speciality: String(fixedSpeciality ?? ""),
    maintainer: "",
    date: initialDate > today ? initialDate : today,
    hours: "1",
    tasks: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const units = useMemo(
    () =>
      [...new Set(orders.map(getOrderUnidad).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b, "es"),
      ),
    [orders],
  );
  const plan = useMachinePlan({ from: form.date, to: form.date });
  const machine = form.unit ? getMachineKey({ info: { "N Unidad": form.unit } }) : "";
  const people = maintainers.filter((m) => String(m.speciality ?? "") === form.speciality);
  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  const save = async () => {
    const maintainer = people.find((m) => String(m.code) === form.maintainer);
    const speciality = specialities.find((s) => String(s.id) === form.speciality);
    const hours = Number(form.hours);
    if (!form.title.trim() || !maintainer || !speciality || !(hours > 0)) {
      setError("Completa el trabajo, la especialidad, quién lo hace y las horas.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const order = await createExtraOrder({
        title: form.title.trim(),
        unit: form.unit,
        speciality,
        date: form.date,
        maintainer,
        hours,
        tasks: form.tasks.split("\n").map((line) => line.trim()).filter(Boolean),
        by: user,
      });
      onDone(
        `Trabajo extra ${order.code} planificado para el ${formatDayNumeric(form.date)} con ${maintainer.name}.`,
      );
    } catch (err) {
      setError(err?.message || "No se pudo crear el trabajo.");
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Nuevo trabajo extra"
      description="El mantenedor lo verá en su lista como una orden más, con la etiqueta «Extra»."
      busy={busy}
      onClose={onClose}
      onSubmit={save}
    >
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Qué hay que hacer">
            <input
              type="text"
              className={inputClass}
              value={form.title}
              maxLength={120}
              placeholder="Ej.: Cambiar correa del transportador"
              onChange={(event) => set({ title: event.target.value })}
              required
            />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Equipo">
            <select
              className={inputClass}
              value={form.unit}
              onChange={(event) => set({ unit: event.target.value })}
              required
            >
              <option value="">Elegir equipo</option>
              {units.map((unit) => (
                <option key={unit}>{unit}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Especialidad">
          <select
            className={inputClass}
            value={form.speciality}
            disabled={Boolean(fixedSpeciality)}
            onChange={(event) => set({ speciality: event.target.value, maintainer: "" })}
            required
          >
            <option value="">Elegir especialidad</option>
            {specialities.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Quién lo hace">
          <select
            className={inputClass}
            value={form.maintainer}
            disabled={!form.speciality}
            onChange={(event) => set({ maintainer: event.target.value })}
            required
          >
            <option value="">
              {form.speciality && !people.length ? "No hay mantenedores activos" : "Elegir persona"}
            </option>
            {people.map((m) => (
              <option key={m.code} value={m.code}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Fecha">
          <input
            type="date"
            className={inputClass}
            value={form.date}
            min={today}
            onChange={(event) => set({ date: event.target.value })}
            required
          />
        </Field>
        <Field label="Horas estimadas">
          <input
            type="number"
            className={inputClass}
            value={form.hours}
            min="0.25"
            max="24"
            step="0.25"
            onChange={(event) => set({ hours: event.target.value })}
            required
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Tareas, una por línea (opcional)">
            <textarea
              className={inputClass}
              rows={3}
              value={form.tasks}
              onChange={(event) => set({ tasks: event.target.value })}
            />
          </Field>
        </div>
      </fieldset>
      {machine && isBlocked(plan, form.date, machine) ? (
        <p className="rounded-lg bg-warn-soft p-3 text-sm text-warn-ink">
          {getMachineLabel(machine)} está bloqueada ese día por no mantención. Puedes crear el trabajo igual si
          es una urgencia; la máquina seguirá bloqueada para las pautas.
        </p>
      ) : null}
      <ModalError>{error}</ModalError>
      <ModalFooter>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Volver
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Creando…" : "Crear trabajo extra"}
        </button>
      </ModalFooter>
    </Modal>
  );
}
