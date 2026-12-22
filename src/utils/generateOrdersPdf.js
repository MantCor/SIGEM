import OrderPdfWorker from "@/components/metricas/orderPdfWorker.jsx?worker";

/** Genera el PDF en segundo plano. `cancel` detiene el trabajo de verdad. */
export function generateOrdersPdf(orders, { signatures, format, edits }) {
  const worker = new OrderPdfWorker();
  let rejectJob;
  const promise = new Promise((resolve, reject) => {
    rejectJob = reject;
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data?.status === "SUCCESS") resolve(data.blob);
      else reject(new Error(data?.error || "No se pudo generar el PDF"));
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event?.message || "No se pudo generar el PDF"));
    };
    worker.postMessage({ orders, signatures, format, edits });
  });
  const cancel = () => {
    worker.terminate();
    const error = new Error("Cancelado");
    error.cancelled = true;
    rejectJob(error);
  };
  return { promise, cancel };
}
