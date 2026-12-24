import { useLocation } from "react-router";
import { listOrders } from "@/modules/ordenes";
import OrdersPdf from "./OrdersPdf";

/** Genera el PDF de las órdenes elegidas aquí o enviadas desde el resumen. */
export default function PdfScreen() {
  const { key, state } = useLocation();
  return <OrdersPdf key={key} loadOrders={listOrders} initialCodes={state?.codes} />;
}
