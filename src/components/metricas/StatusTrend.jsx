/** Órdenes por período, apiladas por estado. Con vista de tabla equivalente. */
import { useState } from "react";
import { STATUS_INFO, STATUS_STACK } from "@/utils/orderMetrics";

const niceMax = (value) => {
  if (value <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(value));
  for (const factor of [1, 2, 3, 4, 6, 8, 10]) {
    if (factor * step >= value && (factor * step) % 2 === 0) return factor * step;
  }
  return 10 * step;
};

export function StatusLegend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700">
      {STATUS_STACK.map((status) => (
        <li key={status} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2.5 rounded-sm"
            style={{ background: STATUS_INFO[status].color }}
          />
          {STATUS_INFO[status].plural}
        </li>
      ))}
    </ul>
  );
}

export function TrendTable({ buckets }) {
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full min-w-[36rem] text-sm">
        <thead className="sticky top-0 bg-white text-left text-xs text-slate-600">
          <tr className="border-b border-slate-200">
            <th scope="col" className="py-2 pr-3 font-medium">Período</th>
            {STATUS_STACK.map((s) => (
              <th key={s} scope="col" className="px-3 py-2 text-right font-medium">
                {STATUS_INFO[s].plural}
              </th>
            ))}
            <th scope="col" className="py-2 pl-3 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {buckets.map((b) => (
            <tr key={b.key} className="border-b border-slate-100">
              <th scope="row" className="py-1.5 pr-3 text-left font-normal">{b.title || b.label}</th>
              {STATUS_STACK.map((s) => (
                <td key={s} className="px-3 py-1.5 text-right">{b.byStatus[s]}</td>
              ))}
              <td className="py-1.5 pl-3 text-right font-semibold">{b.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StatusTrend({ buckets }) {
  const [hovered, setHovered] = useState(null);
  const max = niceMax(Math.max(...buckets.map((b) => b.total), 0));
  const labelEvery = Math.max(1, Math.ceil(buckets.length / 16));
  const active = hovered !== null ? buckets[hovered] : null;

  return (
    <div className="flex gap-2">
      <div aria-hidden="true" className="flex h-52 flex-col justify-between text-right text-xs leading-none tabular-nums text-slate-500">
        <span>{max}</span>
        <span>{max / 2}</span>
        <span>0</span>
      </div>
      <div className="min-w-0 flex-1 overflow-x-auto pb-1">
        <div
          className="relative"
          style={{ minWidth: buckets.length * 14 }}
          onPointerLeave={() => setHovered(null)}
        >
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-52">
            <div className="absolute inset-x-0 top-0 border-t border-slate-100" />
            <div className="absolute inset-x-0 top-1/2 border-t border-slate-100" />
            <div className="absolute inset-x-0 bottom-0 border-t border-slate-300" />
          </div>

          <div
            role="img"
            aria-label="Órdenes por período y estado. Usa «Ver tabla» para leer los valores."
            className="relative flex h-52"
          >
            {buckets.map((bucket, index) => (
              <div
                key={bucket.key}
                className={`flex h-full flex-1 items-end justify-center ${hovered === index ? "bg-slate-100/70" : ""}`}
                onPointerEnter={() => setHovered(index)}
                onPointerDown={() => setHovered(index)}
              >
                <div
                  className="flex w-3/5 max-w-6 flex-col gap-0.5 overflow-hidden rounded-t"
                  style={{ height: `${(bucket.total / max) * 100}%` }}
                >
                  {[...STATUS_STACK].reverse().map((status) =>
                    bucket.byStatus[status] > 0 ? (
                      <div
                        key={status}
                        className="min-h-0.5"
                        style={{
                          flex: `${bucket.byStatus[status]} 1 0`,
                          background: STATUS_INFO[status].color,
                        }}
                      />
                    ) : null,
                  )}
                </div>
              </div>
            ))}
          </div>

          <div aria-hidden="true" className="mt-1.5 flex text-xs text-slate-600">
            {buckets.map((bucket, index) => (
              <div key={bucket.key} className="flex flex-1 justify-center overflow-visible whitespace-nowrap">
                {index % labelEvery === 0 ? bucket.label : ""}
              </div>
            ))}
          </div>

          {active && (
            <div
              className="pointer-events-none absolute top-0 z-10 w-44 rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-lg"
              style={
                hovered < buckets.length / 2
                  ? { left: `calc(${((hovered + 1) / buckets.length) * 100}% + 4px)` }
                  : { right: `calc(${((buckets.length - hovered) / buckets.length) * 100}% + 4px)` }
              }
            >
              <p className="font-semibold text-slate-900">{active.title || active.label}</p>
              <dl className="mt-1.5 space-y-1">
                {STATUS_STACK.map((status) => (
                  <div key={status} className="flex items-center gap-1.5 text-slate-700">
                    <span className="size-2 rounded-sm" style={{ background: STATUS_INFO[status].color }} />
                    <dt className="flex-1">{STATUS_INFO[status].plural}</dt>
                    <dd className="font-semibold tabular-nums text-slate-900">{active.byStatus[status]}</dd>
                  </div>
                ))}
                <div className="flex border-t border-slate-200 pt-1 text-slate-900">
                  <dt className="flex-1">Total</dt>
                  <dd className="font-semibold tabular-nums">{active.total}</dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
