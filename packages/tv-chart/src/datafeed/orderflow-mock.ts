// Self-contained mock orderflow feed: synthetic per-bar footprint matrices.
// Spec: docs/tv-study/04-footprint-orderflow.md §2b ("mock 先行") + §6.2.
// Same philosophy as datafeed/mock.ts (domFor): prove the renderer, swap for a
// real tick / pre-aggregated feed behind the same `OrderflowFeed` shape later.

import { Side } from '../broker/types';
import type { OfBar, OfPriceLevel, OrderflowFeed, OfTrade } from './orderflow-types';

export interface MockOrderflowConfig {
  /** symbol -> base price (seeds the random walk + tick size). */
  prices?: Record<string, number>;
  /** Bars of history to synthesize. */
  history?: number;
  /** Approx price rows per bar (footprint vertical resolution). */
  levelsPerBar?: number;
  /** Live forming-bar push interval, ms. */
  liveMs?: number;
  /** Raw trade push interval for subscribeTrades, ms. */
  tradeMs?: number;
}

const DEFAULT_PRICES: Record<string, number> = {
  'BTC-USDT-SWAP.OKX': 65000,
  '000962': 87.03,
};

// TV resolution -> seconds (same rules as datafeed/mock.ts).
function resSec(res: string): number {
  if (res.endsWith('S')) return Math.max(1, parseInt(res, 10) || 1);
  if (res.endsWith('D')) return (parseInt(res, 10) || 1) * 86400;
  return (parseInt(res, 10) || 1) * 60;
}

/** Tick size from price magnitude: ~1/2000 of price, snapped to a clean decade. */
function tickFor(price: number): number {
  const raw = price / 2000;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / pow;
  const snapped = norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10;
  return snapped * pow;
}

function round(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/**
 * Build one bar's footprint: distribute bid/ask volume across price rows spanning
 * the bar range. Up bars (close>open) skew ask-heavy (buyers aggressive), down
 * bars bid-heavy; POC sits near the close with extra volume.
 */
function footprintFor(
  time: number,
  open: number,
  close: number,
  low: number,
  high: number,
  tick: number,
  maxLevels: number,
): OfBar {
  const lo = round(low, tick);
  const hi = round(high, tick);
  let step = tick;
  let rows = Math.round((hi - lo) / step) + 1;
  // Aggregate rows (N×tick) if the bar range is taller than maxLevels.
  if (rows > maxLevels) {
    const factor = Math.ceil(rows / maxLevels);
    step = tick * factor;
    rows = Math.round((hi - lo) / step) + 1;
  }
  const up = close >= open;
  const pocPrice = round(close, step);
  const decimals = Math.max(0, -Math.floor(Math.log10(tick)));

  const levels: OfPriceLevel[] = [];
  let totalBid = 0;
  let totalAsk = 0;
  for (let i = 0; i < rows; i++) {
    const price = +(lo + i * step).toFixed(decimals + 2);
    // Bell-ish weight: more volume near POC.
    const dist = Math.abs(price - pocPrice) / (step * Math.max(1, rows / 2));
    const weight = Math.exp(-dist * dist) + 0.15;
    const total = Math.round((Math.random() * 40 + 10) * weight);
    // Side skew: up bar -> ask share higher.
    const askShare = up ? 0.42 + Math.random() * 0.3 : 0.28 + Math.random() * 0.3;
    const askVol = Math.round(total * askShare);
    const bidVol = total - askVol;
    totalBid += bidVol;
    totalAsk += askVol;
    levels.push({ price, bidVol, askVol });
  }
  // POC = row with the most total volume (recompute, weight is stochastic).
  let poc = pocPrice;
  let pocVol = -1;
  for (const l of levels) {
    const v = l.bidVol + l.askVol;
    if (v > pocVol) { pocVol = v; poc = l.price; }
  }
  return { time, open, high, low, close, levels, poc, totalBid, totalAsk };
}

/**
 * Mock OrderflowFeed. History = synthetic random-walk bars each turned into a
 * footprint; live = the forming bar re-pushed each `liveMs` with growing volume.
 */
export function createMockOrderflowFeed(config: MockOrderflowConfig = {}): OrderflowFeed {
  const base = { ...DEFAULT_PRICES, ...config.prices };
  const history = config.history ?? 240;
  const maxLevels = Math.max(5, config.levelsPerBar ?? 22);
  const liveMs = config.liveMs ?? 1200;
  const tradeMs = config.tradeMs ?? 250;

  const liveTimers = new Map<string, ReturnType<typeof setInterval>>();
  const tradeTimers = new Map<string, ReturnType<typeof setInterval>>();
  let uidSeq = 0;
  // Track the last price per symbol so live bars continue the walk.
  const lastPrice: Record<string, number> = {};

  const buildHistory = (symbol: string, resolution: string, count: number): OfBar[] => {
    const b = base[symbol] ?? 100;
    const tick = tickFor(b);
    const sec = resSec(resolution);
    const nowSec = Math.floor(Date.now() / 1000);
    const lastBar = Math.floor(nowSec / sec) * sec;
    const bars: OfBar[] = [];
    let price = b;
    for (let i = 0; i < count; i++) {
      const time = (lastBar - (count - 1 - i) * sec) * 1000;
      const open = price;
      const close = +(price + (Math.random() - 0.5) * b * 0.004).toFixed(6);
      const high = Math.max(open, close) + Math.random() * b * 0.0015;
      const low = Math.min(open, close) - Math.random() * b * 0.0015;
      bars.push(footprintFor(time, open, close, low, high, tick, maxLevels));
      price = close;
    }
    lastPrice[symbol] = price;
    return bars;
  };

  return {
    async getFootprint(symbol, resolution, from, to) {
      void from;
      void to;
      return buildHistory(symbol, resolution, history);
    },

    subscribeFootprint(symbol, resolution, cb) {
      const uid = `of_${++uidSeq}`;
      const b = base[symbol] ?? 100;
      const tick = tickFor(b);
      const sec = resSec(resolution);
      const timer = setInterval(() => {
        const open = lastPrice[symbol] ?? b;
        const close = +(open + (Math.random() - 0.5) * b * 0.002).toFixed(6);
        lastPrice[symbol] = close;
        const high = Math.max(open, close) + Math.random() * b * 0.001;
        const low = Math.min(open, close) - Math.random() * b * 0.001;
        const barTime = Math.floor(Date.now() / 1000 / sec) * sec * 1000;
        cb(footprintFor(barTime, open, close, low, high, tick, maxLevels));
      }, liveMs);
      liveTimers.set(uid, timer);
      return uid;
    },

    unsubscribeFootprint(uid) {
      const t = liveTimers.get(uid);
      if (t) { clearInterval(t); liveTimers.delete(uid); }
    },

    subscribeTrades(symbol, cb) {
      const uid = `tr_${++uidSeq}`;
      const b = base[symbol] ?? 100;
      const timer = setInterval(() => {
        const lp = lastPrice[symbol] ?? b;
        const t: OfTrade = {
          time: Date.now(),
          price: +(lp + (Math.random() - 0.5) * b * 0.001).toFixed(6),
          size: Math.round(Math.random() * 10) + 1,
          side: Math.random() > 0.5 ? Side.Buy : Side.Sell,
        };
        cb(t);
      }, tradeMs);
      tradeTimers.set(uid, timer);
      return uid;
    },
    unsubscribeTrades(uid) {
      const t = tradeTimers.get(uid);
      if (t) { clearInterval(t); tradeTimers.delete(uid); }
    },
  };
}
