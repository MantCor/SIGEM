import React from 'react';
import { Page, Text, View, Document, pdf, Font, Image } from '@react-pdf/renderer';
import LoraRegular from '@/fonts/Lora.ttf';
import LoraItalic from '@/fonts/Lora-Italic.ttf';
import { createTw } from 'react-pdf-tailwind';

let fontsRegistered = false;

const STATUS_LABELS = {
  0: "Sin asignar",
  1: "Pendiente",
  2: "Completada",
  3: "Anulada",
  4: "Vencida",
};

const SPECIALITY_LABELS = {
  1: "Eléctrico",
  2: "Mecánico",
  3: "Autónomo",
};



const sanitizeIsoOffset = (value) => {
  if (typeof value !== "string") return value;
  return value.replace(
    /([+-])(\d{2}):(\d{1,2})(\.[0-9]+)/g,
    (_, sign, hourPart, minutePart, fractional) => {
      const minutesNumber = Number(`${minutePart}${fractional}`);
      const sanitizedMinutes = Number.isFinite(minutesNumber)
        ? Math.max(0, Math.min(59, Math.round(minutesNumber)))
        : Math.max(0, Math.min(59, Number.parseInt(minutePart, 10) || 0));
      return `${sign}${hourPart}:${String(sanitizedMinutes).padStart(2, "0")}`;
    }
  );
};

const formatFallbackDate = (value) => {
  if (!value) return "";
  const datePart = String(value).split(/[ T]/)[0];
  if (/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    const [year, month, day] = datePart.split("-");
    return `${day}/${month}/${year}`;
  }
  return value;
};

function normalizeCode(value) {
  return String(value ?? "").trim();
}

function getStatusInfo(info) {
  const statusCode = Number(info?.status);
  if (Number.isFinite(statusCode)) {
    return {
      code: statusCode,
      label: STATUS_LABELS[statusCode] || `Estado #${statusCode}`,
    };
  }
  const fallback = normalizeCode(info?.status);
  return { code: null, label: fallback || "Sin estado" };
}

function getSpecialityLabel(info) {
  const rawId = Number(info?.["Especialidad_id"]);
  if (Number.isFinite(rawId)) {
    return SPECIALITY_LABELS[rawId] || `Especialidad #${rawId}`;
  }
  const fallback =
    info?.Especialidad ??
    info?.especialidad ??
    info?.speciality ??
    info?.Speciality;
  const label = normalizeCode(fallback);
  return label || "Sin especialidad";
}

function getUnitLabel(info) {
  const value =
    info?.["N Unidad"] ??
    info?.N_Unidad ??
    info?.Unidad ??
    info?.unidad ??
    info?.unit;
  const label = normalizeCode(value);
  return label || "Sin unidad";
}

function getDescription(info) {
  const value =
    info?.Descripcion ??
    info?.descripcion ??
    info?.description ??
    info?.Description;
  const label = normalizeCode(value);
  return label || "Sin descripcion";
}

function getStartDate(info) {
  const value = info["F inicial"];
  const label = normalizeCode(value);
  return label || "Sin fecha";
}



if (!fontsRegistered) {
  Font.register({
    family: "Lora",
    fonts: [
      {
        src: LoraRegular,
        fontWeight: 400,
        fontStyle: "normal",
        format: "truetype",
      },
      {
        src: LoraRegular,
        fontWeight: 700,
        fontStyle: "normal",
        format: "truetype",
      },
      {
        src: LoraItalic,
        fontWeight: 400,
        fontStyle: "italic",
        format: "truetype",
      },
    ],
  });
  fontsRegistered = true;
}

const tw = createTw({
  theme: {
    fontWeight: {
      normal: 700,
      bold: 700,
    },
  },
  fontFamily: {
    serif: ["Lora"],
  },
});

const pdfLayout = (orders, options = {}) => {
  const signaturesByUserCode = options.signaturesByUserCode || {};
  const renderSignatureBlock = ({
    signature,
    rolePrefix,
    name,
    completionDate,
  }) => (
    <View style={tw("items-center")}>
      {signature ? (
        <Image
          src={signature}
          style={{ width: 180, height: 80, objectFit: "contain" }}
        />
      ) : (
        <View
          style={{
            width: 180,
            height: 80,
            borderWidth: 1,
            borderStyle: "dashed",
            borderColor: "#94a3b8",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text>Sin firma</Text>
        </View>
      )}
      <Text style={tw("mt-2 text-center font-bold")}>
        {name ? `${rolePrefix} ${name}` : rolePrefix}
      </Text>
      {completionDate ? (
        <Text style={tw("text-center text-[6px] text-slate-500")}>
          Fecha de realización: {completionDate}
        </Text>
      ) : null}
    </View>
  );

  return (
    <Document>
      {orders.map((order) => {
        const statusInfo = getStatusInfo(order?.info || {});
        const supervisorCode = Number(order?.info?.asignado_por_code);
        const supervisorSignature = Number.isFinite(supervisorCode)
          ? signaturesByUserCode[supervisorCode]
          : null;
        const supervisorName = order?.info?.asignado_por_name || "";
        const maintainerCode = Number(order?.info?.asignado_a_code);
        const maintainerSignature = Number.isFinite(maintainerCode)
          ? signaturesByUserCode[maintainerCode]
          : null;
        const maintainerName = order?.info?.asignado_a_name || "";
        const rawCompletionDate =
          order?.info?.["F. Real de Ejecucion"] ||
          order?.info?.["F. Real de Ejecución"] ||
          order?.info?.fecha_fin ||
          order?.info?.fecha_fin_estimada ||
          "";

        const completionDate = (() => {
          if (!rawCompletionDate) return "";
          const sanitized = sanitizeIsoOffset(String(rawCompletionDate).trim());
          const parsed = new Date(sanitized);
          if (Number.isNaN(parsed.getTime()))
            return formatFallbackDate(sanitized);
          return parsed.toLocaleDateString("es-CL", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
          });
        })();

        const showSignaturesSection =
          statusInfo.code === 2 || statusInfo.code === 3;

        return (
          <Page
            size="A4"
            style={tw("m-5 font-serif pb-6 text-[7px] gap-y-6")}
            wrap
            key={order?.code}
            orientation="landscape"
            pdfVersion="1.7"
          >
            <View>
              <View style={tw("text-center mb-4 font-bold")}>
                <View style={tw("flex flex-row justify-between pr-10")}>
                  <Text>R5980027</Text>
                  <View style={tw("flex flex-col items-center")}>
                    <Text>GRUPO ARCOR</Text>
                    <Text>Rpte. Impresión OT</Text>
                  </View>
                  <Text>
                    {new Date()
                      .toLocaleString("es-CL", {
                        day: "2-digit",
                        month: "2-digit",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })
                      .replaceAll("-", "/")
                      .replaceAll("p.", "")
                      .replaceAll("a.", "")
                      .replaceAll("m.", "")
                      .split(",")
                      .join("   ")}
                  </Text>
                </View>
              </View>

              <View style={tw("mb-4 flex flex-row gap-x-10")}>
                <Text>Número orden</Text>
                <Text>{order?.code}</Text>
              </View>

              <View style={tw("flex flex-row justify-between pr-10")}>
                <View style={tw("flex flex-row gap-x-5")}>
                  <View style={tw("gap-y-3")}>
                    <Text>Descripcion</Text>
                    <Text>N° Unidad</Text>
                    <Text>Especialidad</Text>
                    <Text>Originador</Text>
                    <Text>Linea</Text>
                    <Text>N° de Serie</Text>
                  </View>
                  <View style={tw("gap-y-3")}>
                    <Text> {order?.info?.Descripcion || ""}</Text>
                    <Text> {order?.info?.["N Unidad"] || ""}</Text>
                    <Text> {order?.info?.Especialidad || ""}</Text>
                    <Text> {order?.info?.Originador || ""} </Text>
                    <Text> {order?.info?.Linea || ""} </Text>
                    <Text>
                      {order?.info?.["N Serie"] ? order.info["N Serie"] : ""}
                    </Text>
                  </View>
                </View>

                <View style={tw("flex flex-row gap-x-5")}>
                  <View style={tw("gap-y-3")}>
                    <Text>Clase</Text>
                    <Text>Tipo</Text>
                    <Text>Parte</Text>
                    <Text>Elemento</Text>
                    <Text>Modo</Text>
                    <Text>Incidencia</Text>
                    <Text>Kit de Tareas</Text>
                    <Text>Planta</Text>
                  </View>
                  <View style={tw("gap-y-3")}>
                    <Text> {order?.info?.Clase || ""}</Text>
                    <Text> {order?.info?.Tipo || ""}</Text>
                    <Text> {order?.info?.Parte || ""}</Text>
                    <Text> {order?.info?.Elemento || ""} </Text>
                    <Text> {order?.info?.Modo || ""} </Text>
                    <Text> {order?.info?.Incidencia || ""} </Text>
                    <Text> {order?.info?.["Kit de Tareas"] || ""} </Text>
                    <Text> {order?.info?.Planta || ""}</Text>
                  </View>
                </View>

                <View style={tw("flex flex-row gap-x-5")}>
                  <View style={tw("gap-y-3")}>
                    <Text>Asignado a</Text>
                    <Text>Estado</Text>
                    <Text>F inicial</Text>
                    <Text>F. Real Ejecucion</Text>
                    <Text>Fecha Venc.</Text>
                    <Text>Proximo Venc.</Text>
                    <Text>Tipo servici</Text>
                  </View>
                  <View style={tw("gap-y-3")}>
                    <Text>
                      {order?.info?.asignado_a_code
                        ? " " +
                        order.info.asignado_a_code +
                        " " +
                        order.info.asignado_a_name
                        : " "}
                    </Text>
                    <Text> {order?.info?.Estado || ""}</Text>
                    <Text> {order?.info?.["F inicial"] || ""}</Text>
                    <Text> {order?.info?.["F. Real de Ejecucion"] || ""}</Text>
                    <Text> {order?.info?.["Fecha Venc."] || ""}</Text>
                    <Text> {order?.info?.["Proximo Venc."] || ""}</Text>
                    <Text> {order?.info?.["Tipo servici"] || ""}</Text>
                  </View>
                </View>

                <View style={tw("flex flex-row gap-x-5")}>
                  <View style={tw("gap-y-3")}>
                    <Text>Frec. Dias</Text>
                    <Text>Frec. Comb.</Text>
                    <Text>Frec. Km</Text>
                    <Text>Frec. Horas</Text>
                    <Text>Ultima Realiz.</Text>
                    <Text>Fecha Prox Emisión</Text>
                  </View>
                  <View style={tw("gap-y-3")}>
                    <Text> {order?.info?.["Frec. Dias"] || ""}</Text>
                    <Text> {order?.info?.["Frec. Comb."] || ""}</Text>
                    <Text> {order?.info?.["Frec. Km"] || ""}</Text>
                    <Text> {order?.info?.["Frec. Horas"] || ""}</Text>
                    <Text> {order?.info?.["Ultima Realiz."] || ""} </Text>
                    <Text> {order?.info?.["Fecha Prox Emision"] || ""}</Text>
                  </View>
                </View>
              </View>

              <View style={tw("mt-6 flex flex-row justify-between pr-10")}>
                <Text>
                  Seg. y Medio Ambiente{" "}
                  {order?.info?.["Seg. y Medio Ambiente"] || ""}
                </Text>
                <Text>Calidad {order?.info?.Calidad || ""}</Text>
                <Text>Operacion {order?.info?.Operacion || ""}</Text>
                <Text>Mantenimiento {order?.info?.Mantenimiento || ""}</Text>
                <Text>Categorizacion {order?.info?.Categorizacion || ""}</Text>
                <Text>
                  Tipo de Servicio {order?.info?.["Tipo de Servicio"] || ""}
                </Text>
              </View>

              <View style={tw("mt-6 pr-10 mb-4")}>
                {TaskTable(order?.tasks?.data)}
              </View>

              {Array.isArray(order?.protocolos)
                ? order.protocolos.map((protocolo, index) => (
                  <View key={index} style={tw("pr-10")}>
                    <Text wrap>{protocolo}</Text>
                  </View>
                ))
                : null}

              {showSignaturesSection ? (
                <View style={tw("pr-8 flex flex-row justify-end")}>
                  <View style={tw("flex flex-row gap-x-8")}>
                    {renderSignatureBlock({
                      signature: maintainerSignature,
                      rolePrefix: "Mantenedor",
                      name: maintainerName,
                      completionDate,
                    })}
                    {renderSignatureBlock({
                      signature: supervisorSignature,
                      rolePrefix: "Supervisor",
                      name: supervisorName,
                      completionDate,
                    })}
                  </View>
                </View>
              ) : null}
            </View>
          </Page>
        );
      })}
    </Document>
  );
};
const TaskTable = (tasks) => {
  if (!tasks || !Array.isArray(tasks)) {
    return (
      <View style={tw("pt-2 border-t-[0.5px] border-solid")}>
        <Text style={tw("text-slate-500 italic")}>
          No hay tareas registradas en esta orden.
        </Text>
      </View>
    );
  }

  let dictTask = {
    0: [],
    1: [],
    2: [],
    3: [],
    4: [],
    5: [],
    6: [],
    7: [],
    8: [],
  };

  tasks.forEach((task) => {
    dictTask[0].push(task?.["Taller"] ?? "");
    dictTask[1].push(task?.["Numero sec oper"] ?? "");
    dictTask[2].push(task?.["Tarea Standard"] ?? "");
    dictTask[3].push(task?.["Descripcion"] ?? "");
    dictTask[4].push(task?.["Hs Estim"] ?? "");
    dictTask[5].push(task?.["Valor esperado"] ?? "");
    dictTask[6].push(task?.["medicion_result"] ?? "");
    dictTask[7].push(task?.["medicion_range_from"] ?? "");
    dictTask[8].push(task?.["medicion_range_to"] ?? "");
  });

  return (
    <View style={tw("flex flex-row justify-between flex-wrap")}>
      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Taller</Text>
          <Text style={tw("text-center")}>{"  "}</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[0].map((item, index) => (
            <Text key={index} style={tw("text-center")}>
              {item}
            </Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>N° sec</Text>
          <Text style={tw("text-slate-500 text-center")}>oper</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[1].map((item, index) => (
            <Text key={index} style={tw("text-center")}>
              {item}
            </Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Tarea</Text>
          <Text style={tw("text-center")}>Standard</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[2].map((item, index) => (
            <Text key={index}>{item}</Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Descripcion</Text>
          <Text style={tw("text-center")}>{"  "}</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[3].map((item, index) => (
            <Text key={index}>{item}</Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Hs</Text>
          <Text style={tw("text-center")}>Estim</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[4].map((item, index) => (
            <Text key={index}>{item}</Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Medición</Text>
          <Text style={tw("text-center")}>Encontrada</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[6].map((item, index) => (
            <Text key={index}>
              {item == 1
                ? "Si"
                : item == 2
                  ? "NO"
                  : item == 3
                    ? "NO APLICA"
                    : ""}
            </Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Rango</Text>
          <Text style={tw("text-center")}>Desde</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[7].map((item, index) => (
            <Text key={index}>{item}</Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Rango</Text>
          <Text style={tw("text-center")}>Hasta</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[8].map((item, index) => (
            <Text key={index}>{item}</Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Valor</Text>
          <Text style={tw("text-center")}>Esperado</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[8].map((item, index) => (
            <Text key={index}>{""}</Text>
          ))}
        </View>
      </View>

      <View>
        <View style={tw("items-center text-center")}>
          <Text style={tw("text-center")}>Descripcion</Text>
          <Text style={tw("text-center")}>Unidad de Medida</Text>
        </View>
        <View
          style={tw(
            "pt-1 border-t-[0.5px] border-solid items-center text-center",
          )}
        >
          {dictTask[5].map((item, index) => (
            <Text key={index}>{item}</Text>
          ))}
        </View>
      </View>
    </View>
  );
};


self.onmessage = async (e) => {
  const { id, orders, supervisorSignatures } = e.data;
  try {
    const doc = pdfLayout(orders, {
      signaturesByUserCode: supervisorSignatures || {},
    });
    const blob = await pdf(doc).toBlob();
    self.postMessage({ id, status: 'SUCCESS', blob });
  } catch (error) {
    self.postMessage({
      id,
      status: 'ERROR',
      error: error instanceof Error ? error.message : String(error || ''),
    });
  }
};
