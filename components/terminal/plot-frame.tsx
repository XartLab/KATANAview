"use client";

import type { ReactNode } from "react";

/**
 * Shared plot-frame contract (design.md:147, tasks.md:49).
 *
 * One frame for every chart / heatmap / orderflow surface:
 * compact title·OHLC·status·legend rail, right-edge current-value badge,
 * quiet bottom range/viewport rail, and an explicit Empty / Partial / Ready state.
 *
 * The frame owns presentation only. It never derives, caches, or mutates market
 * state: `design.md:148` — pixels never own business state. Callers pass already
 * resolved display values, so the frame stays free of data-source coupling.
 */

/** Explicit surface state. `partial` means rendered but knowingly incomplete. */
export type PlotFrameState = "ready" | "empty" | "partial";

/** Direction tone. Teal/red stay direction-only (design.md:152). */
export type PlotValueTone = "up" | "down" | "flat";

export type PlotFrameLegendItem = {
  label: string;
  /** CSS color for the series swatch. */
  color: string;
  /**
   * Non-color differentiation, required by design.md:152 — legend plus
   * marker/line-style differentiation.
   */
  marker: "line" | "dashed" | "dotted" | "area" | "bar" | "point";
};

export type PlotFrameCurrentValue = {
  label: string;
  value: string;
  tone?: PlotValueTone;
};

const STATE_COPY: Record<Exclude<PlotFrameState, "ready">, string> = {
  empty: "无数据",
  partial: "数据不完整",
};

function LegendMarker({ item }: { item: PlotFrameLegendItem }) {
  return (
    <span
      className={`plot-legend-marker plot-legend-marker-${item.marker}`}
      style={{ color: item.color }}
      aria-hidden="true"
    />
  );
}

export function PlotFrame({
  title,
  ohlc,
  status,
  legend,
  currentValue,
  rangeRail,
  state = "ready",
  stateDetail,
  children,
  className,
}: {
  /** Compact rail title. Chinese-primary per design.md:137. */
  title: ReactNode;
  /** OHLC or equivalent scalar readout for the hovered/latest bar. */
  ohlc?: ReactNode;
  /** Source / as-of / quality readout. Never an unscoped `VERIFIED` (design.md:141). */
  status?: ReactNode;
  legend?: readonly PlotFrameLegendItem[];
  /** Right-edge current-value badge. */
  currentValue?: PlotFrameCurrentValue;
  /** Quiet bottom range / viewport controls. */
  rangeRail?: ReactNode;
  state?: PlotFrameState;
  /** Names what is missing; required reading for `empty` / `partial`. */
  stateDetail?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const frameClass = ["plot-frame", `plot-frame-${state}`, className].filter(Boolean).join(" ");

  return (
    <figure className={frameClass}>
      <figcaption className="plot-rail">
        <span className="plot-rail-title">{title}</span>
        {ohlc != null && <span className="plot-rail-ohlc">{ohlc}</span>}
        {legend != null && legend.length > 0 && (
          <span className="plot-rail-legend" role="list" aria-label="序列图例">
            {legend.map((item) => (
              <span className="plot-legend-item" role="listitem" key={item.label}>
                <LegendMarker item={item} />
                {item.label}
              </span>
            ))}
          </span>
        )}
        {status != null && <span className="plot-rail-status">{status}</span>}
      </figcaption>

      <div className="plot-surface">
        {children}
        {currentValue != null && (
          <span className={`plot-current-value plot-current-value-${currentValue.tone ?? "flat"}`}>
            <span className="plot-current-value-label">{currentValue.label}</span>
            <span className="plot-current-value-number">{currentValue.value}</span>
          </span>
        )}
        {state !== "ready" && (
          <p className="plot-state" role="status">
            <span className="plot-state-headline">{STATE_COPY[state]}</span>
            {stateDetail != null && <span className="plot-state-detail">{stateDetail}</span>}
          </p>
        )}
      </div>

      {rangeRail != null && (
        <div className="plot-range-rail no-drag" role="group" aria-label="区间与视窗">
          {rangeRail}
        </div>
      )}
    </figure>
  );
}
