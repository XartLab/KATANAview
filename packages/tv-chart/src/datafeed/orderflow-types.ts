// Our own orderflow / footprint data contract (broker-neutral, pure front-end
// display). Spec: docs/tv-study/04-footprint-orderflow.md §2a. Zero TV code lifted.
//
// Footprint != DOM. DOMData (broker/types.ts) is the *current* order book
// (resting volume waiting to fill). A footprint is *historical executed* volume
// aggregated per bar × price, split by taker side — "how much traded and whether
// the buyer or seller was aggressive". The taker `side` is the soul of footprint
// and has no equivalent in DOMData. We reuse only the subscribe/unsubscribe shape.

import type { Side } from '../broker/types';

/** A single executed trade — the atom of footprint. `side` = taker (aggressor). */
export interface OfTrade {
  time: number;
  price: number;
  size: number;
  side: Side;
}

/** One footprint cell: executed bid/ask volume at a single price. delta computed. */
export interface OfPriceLevel {
  price: number;
  /** Volume that traded at the bid (seller aggressive). */
  bidVol: number;
  /** Volume that traded at the ask (buyer aggressive). */
  askVol: number;
}

/** One bar's footprint — a single rendered column. `levels` ascending by price. */
export interface OfBar {
  /** Bar open time, ms. Aligns with the chart bar (same as TvBar.time). */
  time: number;
  /** OHLC of the bar — drives the candle drawn in the footprint column gutter. */
  open: number;
  high: number;
  low: number;
  close: number;
  levels: OfPriceLevel[];
  /** Point of Control: price with the most total (bid+ask) volume this bar. */
  poc: number;
  totalBid: number;
  totalAsk: number;
}

/**
 * Footprint feed. Mirrors the datafeed depth seam (callback + uid + unsubscribe).
 * `subscribeFootprint` pushes the live (forming) bar incrementally.
 */
export interface OrderflowFeed {
  getFootprint(symbol: string, resolution: string, from: number, to: number): Promise<OfBar[]>;
  subscribeFootprint(symbol: string, resolution: string, cb: (bar: OfBar) => void): string;
  unsubscribeFootprint(uid: string): void;
  /** Optional raw tick stream; consumer buckets into OfBar (replay / precise calc). Powers the Tape. */
  subscribeTrades?(symbol: string, cb: (t: OfTrade) => void): string;
  unsubscribeTrades?(uid: string): void;
}

// --- Pure derived quantities (front-end only; no backend needed) ---

/** Per-bar delta = total ask − total bid. >0 buyers aggressive (CN: 红/up). */
export const barDelta = (bar: OfBar): number => bar.totalAsk - bar.totalBid;

/** Per-level delta = ask − bid. */
export const levelDelta = (l: OfPriceLevel): number => l.askVol - l.bidVol;

/** Total traded volume in a bar (both sides). */
export const barVolume = (bar: OfBar): number => bar.totalAsk + bar.totalBid;

/**
 * Cumulative volume delta across bars (CVD), aligned to the input order.
 * Returns running sum of `barDelta` — feeds the CVD subplot (route 1).
 */
export const cumulativeDelta = (bars: OfBar[]): number[] => {
  let acc = 0;
  return bars.map((b) => (acc += barDelta(b)));
};
