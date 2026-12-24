import { useParams, useLocation, Link } from "react-router";
import { useMemo, useState, useRef, useEffect } from "react";
import { useAuth } from "@/core/session";
import { getOrderByCode } from "@/modules/ordenes";
import ViewOrder from "./ViewOrder";

export default function OrderDetail() {
  const { user } = useAuth();
  const { code } = useParams();
  const location = useLocation();
  const stateOrder = useMemo(() => location.state?.order ?? null, [location]);
  const [order, setOrder] = useState(stateOrder);
  const [loading, setLoading] = useState(!stateOrder);
  const [error, setError] = useState(null);
  // Un cambio hecho aquí vale más que la consulta que venía en camino.
  const changed = useRef(false);
  useEffect(() => {
    let canceled = false;

    async function loadOrder() {
      if (!code) {
        setLoading(false);
        setError("Código de orden inválido");
        return;
      }
      // La orden que llega de la pantalla anterior se muestra enseguida, pero
      // puede estar atrasada (volver atrás o recargar), así que se consulta igual.
      changed.current = false;
      setError(null);
      try {
        setLoading(!stateOrder);
        const fetched = await getOrderByCode(code);
        if (!canceled) {
          if (fetched) {
            if (!changed.current) setOrder(fetched);
          } else if (!stateOrder) {
            setError("No se encontró la orden solicitada.");
          }
        }
      } catch {
        if (!canceled && !stateOrder) setError("No se pudo cargar la orden.");
      } finally {
        if (!canceled) setLoading(false);
      }
    }

    loadOrder();

    return () => {
      canceled = true;
    };
  }, [code, stateOrder]);

  return (
    <div className="mx-auto max-w-3xl space-y-2 px-2 py-3 sm:px-4">
      <Link to="/mantenedor" className="btn btn-sm btn-ghost">
        Volver a mis órdenes
      </Link>
      <div className="card">
        {loading ? (
          <p role="status" className="text-sm text-ink-2">
            Cargando orden…
          </p>
        ) : error ? (
          <p role="alert" className="text-sm text-bad-ink">
            {error}
          </p>
        ) : (
          <ViewOrder
            orden={order}
            savedTask={location.state?.savedTask ?? null}
            wasEdit={location.state?.wasEdit === true}
            onUpdateOrder={(next) => {
              changed.current = true;
              setOrder(next);
            }}
            user={user}
          />
        )}
      </div>
    </div>
  );
}
