/**
 * Genera el PDF de las órdenes fuera del hilo principal. Es la única plantilla:
 * la usan tanto la vista previa como la descarga.
 */
import React from "react";
import { Document, Font, Image, Page, Text, View, pdf } from "@react-pdf/renderer";
import LoraRegular from "@/fonts/Lora.ttf";
import LoraItalic from "@/fonts/Lora-Italic.ttf";
import { CHECKLIST_ITEMS } from "@/utils/checklistItems";
import {
  DEFAULT_FORMAT,
  FIELD_GROUPS,
  INLINE_FIELDS,
  TASK_COLUMNS,
  formatDocDate,
  getCompletionDate,
  getDocument,
  getStatus,
} from "@/components/metricas/pdfFormat";

Font.register({
  family: "Lora",
  fonts: [
    { src: LoraRegular, fontWeight: 400 },
    { src: LoraRegular, fontWeight: 700 },
    { src: LoraItalic, fontWeight: 400, fontStyle: "italic" },
  ],
});

const LINE = { borderColor: "#000", borderStyle: "solid" };
const GRAY = "#475569";

const printedAt = () =>
  new Date()
    .toLocaleString("es-CL", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: "America/Santiago",
    })
    .replaceAll("-", "/")
    .replace(",", "  ");

const DocHeader = ({ format }) => (
  <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 14 }}>
    <Text style={{ width: "25%" }}>{format.documentCode}</Text>
    <View style={{ width: "50%", alignItems: "center" }}>
      <Text>{format.title}</Text>
      <Text>{format.subtitle}</Text>
    </View>
    <Text style={{ width: "25%", textAlign: "right" }}>
      {format.sections.fecha ? printedAt() : ""}
    </Text>
  </View>
);

const Fields = ({ fields, format }) => {
  const hidden = new Set(format.hiddenFields);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
      {FIELD_GROUPS.map((group) => {
        const shown = group.fields.filter((f) => !hidden.has(f.key));
        if (!shown.length) return null;
        return (
          <View
            key={group.id}
            style={{ width: group.width[format.orientation], paddingRight: 10, marginBottom: 8 }}
          >
            {shown.map((field) => (
              <View key={field.key} style={{ flexDirection: "row", marginBottom: 6 }}>
                <Text style={{ width: format.fontSize * 9.5, color: GRAY }}>{field.label}</Text>
                <Text style={{ flex: 1 }}>{fields[field.key]}</Text>
              </View>
            ))}
          </View>
        );
      })}
    </View>
  );
};

const InlineFields = ({ fields, format }) => {
  const shown = INLINE_FIELDS.filter((f) => !format.hiddenFields.includes(f.key));
  if (!shown.length) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 6 }}>
      {shown.map((field) => (
        <Text key={field.key} style={{ marginRight: 18, marginBottom: 4 }}>
          {field.label} {fields[field.key]}
        </Text>
      ))}
    </View>
  );
};

const TaskTable = ({ tasks, format }) => {
  const columns = TASK_COLUMNS.filter((c) => !format.hiddenColumns.includes(c.key));
  if (!columns.length) return null;
  const total = columns.reduce((sum, c) => sum + c.width, 0);
  const style = ({ key, width }) => ({
    width: `${(width / total) * 100}%`,
    textAlign: key === "descripcion" || key === "observacion" ? "left" : "center",
    paddingRight: 4,
  });

  if (!tasks.length) {
    return (
      <View style={{ borderTopWidth: 0.5, ...LINE, paddingTop: 6 }}>
        <Text>No hay tareas registradas en esta orden.</Text>
      </View>
    );
  }
  return (
    <View>
      <View
        style={{ flexDirection: "row", borderBottomWidth: 0.5, ...LINE, paddingBottom: 4 }}
        fixed
      >
        {columns.map((column) => (
          <Text
            key={column.key}
            // Con letra grande los títulos no caben en columnas angostas
            style={{ ...style(column), fontSize: Math.min(format.fontSize, 7) }}
            hyphenationCallback={(word) => [word]}
          >
            {column.title}
          </Text>
        ))}
      </View>
      {tasks.map((task, index) => (
        // Una fila por tarea: una descripción larga ya no desalinea el resto
        <View key={index} style={{ flexDirection: "row", paddingTop: 4 }} wrap={false}>
          {columns.map((column) => (
            <Text key={column.key} style={style(column)}>
              {task[column.key] || ""}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
};

const Checklist = ({ order }) => {
  const checklist = order?.info?.checkListDict;
  const answers = new Map(
    (Array.isArray(checklist?.answers) ? checklist.answers : []).map((a) => [Number(a.item), a]),
  );
  return (
    <View style={{ marginTop: 10 }} wrap={false}>
      <Text style={{ marginBottom: 3 }}>Checklist de término</Text>
      {answers.size === 0 ? (
        <Text style={{ color: GRAY }}>Esta orden no tiene checklist.</Text>
      ) : (
        CHECKLIST_ITEMS.map(({ item, text }) => (
          <View key={item} style={{ flexDirection: "row", marginBottom: 2 }}>
            <Text style={{ width: "6%" }}>{answers.get(item)?.estado || "-"}</Text>
            <Text style={{ width: "60%", paddingRight: 8 }}>{text}</Text>
            <Text style={{ width: "34%" }}>{answers.get(item)?.obs || ""}</Text>
          </View>
        ))
      )}
    </View>
  );
};

const Signature = ({ image, label, date, emptyText, blank }) => (
  <View style={{ alignItems: "center", marginLeft: 24 }}>
    {image ? (
      <Image src={image} style={{ width: 160, height: 66, objectFit: "contain" }} />
    ) : (
      <View
        style={{
          width: 160,
          height: 66,
          alignItems: "center",
          justifyContent: "center",
          ...(blank
            ? { borderBottomWidth: 0.7, ...LINE }
            : { borderWidth: 1, borderStyle: "dashed", borderColor: "#94a3b8" }),
        }}
      >
        <Text>{blank ? "" : emptyText}</Text>
      </View>
    )}
    <Text style={{ marginTop: 5 }}>{label}</Text>
    {date ? <Text style={{ color: GRAY }}>{date}</Text> : null}
  </View>
);

const Signatures = ({ order, approval, format, images }) => {
  if (format.signatures === "none") return null;
  const isBlank = format.signatures === "blank";
  if (!isBlank && getStatus(order) !== 2) return null;

  return (
    <View
      wrap={false}
      style={{ flexDirection: "row", justifyContent: "flex-end", marginTop: 12 }}
    >
      {isBlank ? (
        <>
          <Signature blank label="Mantenedor: nombre, firma y fecha" />
          <Signature blank label="Supervisor: nombre, firma y fecha" />
        </>
      ) : (
        <>
          <Signature
            image={images[Number(order?.info?.asignado_a_code)]}
            label={`Mantenedor ${order?.info?.asignado_a_name || ""}`}
            date={`Fecha de realización: ${getCompletionDate(order)}`}
            emptyText="Sin firma"
          />
          {/* Firma quien aprobó la orden, no quien la asignó. */}
          <Signature
            image={approval ? images[Number(approval.firma)] : null}
            label={`Supervisor ${approval?.nombre || ""}`}
            date={approval ? `Fecha de aprobación: ${formatDocDate(approval.fecha)}` : ""}
            emptyText={approval ? "Sin firma" : "Pendiente de aprobación"}
          />
        </>
      )}
    </View>
  );
};

const OrderPage = ({ order, format, edit, images }) => {
  const doc = getDocument(order, edit);
  const cancelReason = [order?.info?.obs_anulada].flat().filter(Boolean).join(" — ");
  const notes = [format.note, doc.note].filter((n) => n?.trim());

  return (
    <Page
      size="A4"
      orientation={format.orientation}
      style={{ padding: 22, paddingBottom: 32, fontFamily: "Lora", fontSize: format.fontSize }}
      wrap
    >
      <DocHeader format={format} />
      <Text style={{ marginBottom: 10, fontSize: format.fontSize + 1 }}>
        Número orden {order?.code}
      </Text>
      <Fields fields={doc.fields} format={format} />
      <InlineFields fields={doc.fields} format={format} />

      {format.sections.tareas ? (
        <View style={{ marginTop: 10, marginBottom: 10 }}>
          <TaskTable tasks={doc.tasks} format={format} />
        </View>
      ) : null}

      {format.sections.protocolos
        ? doc.protocols.map((text, index) => <Text key={index}>{text}</Text>)
        : null}

      {notes.length ? (
        <View style={{ marginTop: 10, padding: 6, borderWidth: 0.5, ...LINE }}>
          <Text>Observaciones</Text>
          {notes.map((note, index) => (
            <Text key={index} style={{ marginTop: 3 }}>
              {note}
            </Text>
          ))}
        </View>
      ) : null}

      {format.sections.checklist ? <Checklist order={order} /> : null}

      {format.sections.anulacion && getStatus(order) === 3 ? (
        <View style={{ marginTop: 10, padding: 6, borderWidth: 0.5, ...LINE }}>
          <Text>ORDEN ANULADA{cancelReason ? `: ${cancelReason}` : ""}</Text>
        </View>
      ) : null}

      <Signatures order={order} approval={doc.approval} format={format} images={images} />

      <Text
        fixed
        style={{ position: "absolute", bottom: 14, right: 22, fontSize: 6, color: GRAY }}
        render={({ subPageNumber, subPageTotalPages }) =>
          subPageTotalPages > 1
            ? `Orden ${order?.code}, hoja ${subPageNumber} de ${subPageTotalPages}`
            : ""
        }
      />
      {doc.isEdited ? (
        <Text
          fixed
          style={{ position: "absolute", bottom: 14, left: 22, fontSize: 6, color: GRAY }}
        >
          Datos editados para esta impresión. El registro original está en SIGEM.
        </Text>
      ) : null}
    </Page>
  );
};

self.onmessage = async ({ data }) => {
  const { orders, signatures = {}, format = DEFAULT_FORMAT, edits = {} } = data;
  try {
    const blob = await pdf(
      <Document>
        {orders.map((order) => (
          <OrderPage
            key={order.code}
            order={order}
            format={format}
            edit={edits[order.code]}
            images={signatures}
          />
        ))}
      </Document>,
    ).toBlob();
    self.postMessage({ status: "SUCCESS", blob });
  } catch (error) {
    self.postMessage({ status: "ERROR", error: error?.message || String(error || "") });
  }
};
