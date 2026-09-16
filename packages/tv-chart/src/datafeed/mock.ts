import type { TvBar, TvQuoteData, TvSymbolInfo } from "../types";
import type { DOMData, DOMLevel } from "../broker/types";
import type { TvTradingDatafeed } from "./port";

export interface MockDatafeedConfig {
  /** Symbol id -> base price. Keys become the searchable symbol universe. */
  prices?: Record<string, number>;
  resolutions?: string[];
  exchange?: string;
  /** quote drift tick interval, ms */
  driftMs?: number;
  /** Depth-of-Market push interval, ms (defaults to `driftMs`). */
  depthMs?: number;
  /** Number of price levels per side in the DOM snapshot. */
  depthLevels?: number;
}

const DEFAULT_PRICES: Record<string, number> = {
  "BTC-USDT-SWAP.OKX": 65000,
  "ETH-USDT-SWAP.OKX": 3200,
  "SOL-USDT-SWAP.OKX": 150,
  "BNB-USDT-SWAP.OKX": 600,
};

const DEFAULT_RESOLUTIONS = [
  "1S",
  "5S",
  "15S",
  "30S",
  "1",
  "3",
  "5",
  "15",
  "30",
  "45",
  "60",
  "120",
  "180",
  "240",
  "1D",
  "1W",
  "1M",
];

const shortName = (s: string) => s.split("-")[0] ?? s;

// TV resolution string -> seconds. '1S'/'5S' = seconds, '1D' = day, else minutes.
function resSec(res: string): number {
  if (res.endsWith("S")) return Math.max(1, parseInt(res, 10) || 1);
  if (res.endsWith("D")) return (parseInt(res, 10) || 1) * 86400;
  return (parseInt(res, 10) || 1) * 60;
}

/**
 * Self-contained mock datafeed: synthetic random-walk bars + live-ish quotes.
 * No external data layer — proves the terminal renders. Swap for a real
 * (exchange / Rust) datafeed behind the same `TvDatafeed` shape for production.
 */
export function createMockDatafeed(config: MockDatafeedConfig = {}): TvTradingDatafeed {
  const base = { ...DEFAULT_PRICES, ...config.prices };
  const symbols = Object.keys(base);
  const resolutions = config.resolutions ?? DEFAULT_RESOLUTIONS;
  const exchange = config.exchange ?? "OKX";
  const driftMs = config.driftMs ?? 1000;
  const depthMs = config.depthMs ?? driftMs;
  const depthLevels = Math.max(1, config.depthLevels ?? 8);

  const last: Record<string, number> = { ...base };
  const barTimers = new Map<string, ReturnType<typeof setInterval>>();
  const quoteSubs = new Map<
    string,
    { symbols: string[]; onRealtime: (d: TvQuoteData[]) => void }
  >();
  const depthTimers = new Map<string, ReturnType<typeof setInterval>>();
  let depthSeq = 0;

  // Build a DOM snapshot around `last[sym]`: `depthLevels` levels per side.
  // Both arrays sorted by price ascending, as the contract requires.
  const domFor = (sym: string): DOMData => {
    const lp = last[sym] ?? base[sym] ?? 100;
    const tick = Math.max(lp * 0.0001, 0.0001);
    const bids: DOMLevel[] = [];
    const asks: DOMLevel[] = [];
    for (let i = 1; i <= depthLevels; i++) {
      bids.push({ price: +(lp - i * tick).toFixed(4), volume: Math.round(Math.random() * 50) + 1 });
      asks.push({ price: +(lp + i * tick).toFixed(4), volume: Math.round(Math.random() * 50) + 1 });
    }
    bids.reverse(); // ascending: deepest bid first, best bid last
    return { snapshot: true, asks, bids };
  };

  const quoteFor = (sym: string): TvQuoteData => {
    const lp = last[sym];
    if (lp === undefined) return { s: "error", n: sym, v: {} };
    // Change vs the symbol's reference (open) price so watchlist/details show
    // non-zero 涨跌/% that drift with the live quote, like a real feed.
    const prev = base[sym] ?? lp;
    const ch = +(lp - prev).toFixed(4);
    const chp = prev ? +((ch / prev) * 100).toFixed(2) : 0;
    return {
      s: "ok",
      n: sym,
      v: {
        lp,
        ch,
        chp,
        short_name: shortName(sym),
        original_name: sym,
        exchange,
        description: sym,
      },
    };
  };

  setInterval(() => {
    for (const s of symbols) {
      const b = base[s] ?? 100;
      last[s] = +((last[s] ?? b) + (Math.random() - 0.5) * b * 0.0015).toFixed(4);
    }
    for (const sub of quoteSubs.values()) sub.onRealtime(sub.symbols.map(quoteFor));
  }, driftMs);

  return {
    onReady(cb) {
      setTimeout(
        () =>
          cb({
            supported_resolutions: resolutions,
            supports_quotes: true,
            supports_search: true,
            supports_marks: false,
            supports_depth: true,
            exchanges: [{ value: exchange, name: exchange, desc: exchange }],
            symbols_types: [{ name: "crypto", value: "crypto" }],
          }),
        0,
      );
    },
    searchSymbols(userInput, _exchange, _type, onResult) {
      const n = userInput.toUpperCase();
      onResult(
        symbols
          .filter((s) => s.includes(n))
          .map((s) => ({
            symbol: s,
            full_name: s,
            description: shortName(s),
            exchange,
            ticker: s,
            type: "crypto",
          })),
      );
    },
    resolveSymbol(symbolName, onResolve) {
      const info: TvSymbolInfo = {
        name: symbolName,
        ticker: symbolName,
        description: shortName(symbolName),
        type: "crypto",
        session: "24x7",
        timezone: "Etc/UTC",
        exchange,
        listed_exchange: exchange,
        format: "price",
        minmov: 1,
        pricescale: 100,
        has_intraday: true,
        supported_resolutions: resolutions,
        volume_precision: 2,
        data_status: "streaming",
      };
      setTimeout(() => onResolve(info), 0);
    },
    getBars(symbolInfo, resolution, periodParams, onResult) {
      const b = base[symbolInfo.name] ?? 100;
      const sec = resSec(resolution);
      const nowSec = Math.floor(Date.now() / 1000);
      const lastBar = Math.floor(Math.min(periodParams.to, nowSec) / sec) * sec;
      const count = Math.min(Math.max(periodParams.countBack || 300, 1), 1000);
      const bars: TvBar[] = [];
      let price = b;
      for (let i = 0; i < count; i++) {
        const time = (lastBar - (count - 1 - i) * sec) * 1000; // ascending, ends at lastBar
        const open = price;
        const close = +(price + (Math.random() - 0.5) * b * 0.004).toFixed(4);
        bars.push({
          time,
          open,
          high: Math.max(open, close),
          low: Math.min(open, close),
          close,
          volume: Math.round(Math.random() * 50),
        });
        price = close;
      }
      last[symbolInfo.name] = price;
      onResult(bars, { noData: bars.length === 0 });
    },
    subscribeBars(symbolInfo, resolution, onTick, guid) {
      const sec = resSec(resolution);
      const timer = setInterval(() => {
        const b = base[symbolInfo.name] ?? 100;
        const prev = last[symbolInfo.name] ?? b;
        const close = +(prev + (Math.random() - 0.5) * b * 0.002).toFixed(4);
        last[symbolInfo.name] = close;
        const barTime = Math.floor(Date.now() / 1000 / sec) * sec * 1000;
        onTick({
          time: barTime,
          open: prev,
          high: Math.max(prev, close),
          low: Math.min(prev, close),
          close,
          volume: 1,
        });
      }, driftMs);
      barTimers.set(guid, timer);
    },
    unsubscribeBars(guid) {
      const t = barTimers.get(guid);
      if (t) {
        clearInterval(t);
        barTimers.delete(guid);
      }
    },
    getQuotes(symbols2, onData) {
      onData(symbols2.map(quoteFor));
    },
    subscribeQuotes(symbols2, fastSymbols, onRealtime, guid) {
      const list = fastSymbols.length ? fastSymbols : symbols2;
      quoteSubs.set(guid, { symbols: list, onRealtime });
      onRealtime(list.map(quoteFor));
    },
    unsubscribeQuotes(guid) {
      quoteSubs.delete(guid);
    },
    getServerTime(cb) {
      cb(Math.floor(Date.now() / 1000));
    },
    subscribeDepth(symbol, callback) {
      const uid = `depth_${++depthSeq}`;
      callback(domFor(symbol)); // immediate snapshot
      depthTimers.set(
        uid,
        setInterval(() => callback(domFor(symbol)), depthMs),
      );
      return uid;
    },
    unsubscribeDepth(uid) {
      const t = depthTimers.get(uid);
      if (t) {
        clearInterval(t);
        depthTimers.delete(uid);
      }
    },
  };
}

/** Default demo symbol universe (keys of the built-in mock price table). */
export const DEMO_SYMBOLS = Object.keys(DEFAULT_PRICES);

export type { TvTradingDatafeed } from "./port";
