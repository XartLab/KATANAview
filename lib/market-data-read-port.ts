"use client";

import { ALL_QUOTES, generateCandles, type Candle, type Timeframe } from "./market-data";
import { getFeedStatus, subscribeLane, type FeedStatus } from "./kd-feed";
import {
  aggregateRealtimeQuote,
  createRealtimeCandleState,
  type RealtimeCandleState,
} from "./realtime-candle";
import { getLiveQuote, getLiveQuoteSource, isLivePolling } from "./live-source";
import type { LiveQuote } from "./sina-quote";
import {
  getHistoricalReplayState,
  replayWindowCandles,
  subscribeHistoricalReplay,
  type HistoricalReplayState,
} from "./historical-replay";
import { subscribeBinanceL2, type BinanceL2Data } from "./use-binance-l2";

export type InstrumentRef = { venue: string; symbolCode: string; marketType?: string };
export type Instrument = {
  ref: InstrumentRef;
  katanaSymbol: string;
  name: string;
  pricescale: number;
  supportedResolutions: string[];
  session: string;
  timezone: string;
};
export type QuoteOrigin = "fixture" | "tdx" | "sina" | "binance" | "replay";
export type PortQuote = {
  price: number;
  prevClose: number;
  volume?: number;
  origin: QuoteOrigin;
  time: number;
};
export type Bar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
};
export type Resolution = string;
export type TimeRange = { from: number; to: number };
export type Unsubscribe = () => void;
export type DepthLevel = { price: number; qty: number };
export type DepthCapability =
  | {
      kind: "l2-stream";
      subscribe(cb: (d: { bids: DepthLevel[]; asks: DepthLevel[] }) => void): Unsubscribe;
    }
  | {
      kind: "snapshot-l5";
      subscribe(cb: (d: { bids: DepthLevel[]; asks: DepthLevel[] }) => void): Unsubscribe;
    }
  | { kind: "unavailable"; reason: string };

export type CandleSource = (
  inst: Instrument,
  range: TimeRange,
  res: Resolution,
) => Bar[] | undefined | Promise<Bar[] | undefined>;
type FeedSnapshot = Pick<FeedStatus, "mode" | "quality">;
type ReplaySnapshot = Pick<HistoricalReplayState, "status" | "symbol"> &
  Partial<HistoricalReplayState>;

export type PortDeps = {
  subscribeLane: typeof subscribeLane;
  getFeedStatus: () => FeedSnapshot;
  getLiveQuote: (symbol: string) => LiveQuote | null;
  getLiveQuoteSource: () => "tdx" | "sina" | "binance" | null;
  isLivePolling: typeof isLivePolling;
  getHistoricalReplayState: () => ReplaySnapshot;
  subscribeHistoricalReplay: (cb: (state: ReplaySnapshot) => void) => Unsubscribe;
  replayWindowCandles: (state: HistoricalReplayState) => Candle[];
  subscribeBinanceL2: (symbol: string, listener: (data: BinanceL2Data) => void) => Unsubscribe;
  /** Historical/alternative candles. If omitted, deterministic fixture candles are used. */
  candleSource?: CandleSource;
  /** Injectable deterministic fixture candle generator. */
  generateCandles?: typeof generateCandles;
  /** Alias retained for callers that name their historical provider explicitly. */
  historicalBars?: CandleSource;
  now?: () => number;
};

// 只承诺 fallback / history 权威真能给出的 bar 步长：generateCandles 的 Timeframe 表是 5 分（'1D'）、
// 30 分（'5D'）、日 K（'1M' / '1Y'）。未接真源前不广告 1/15/60/240/1W/1M，以免 TV 请求后被塞成 5 分 bar。
const DEFAULT_RESOLUTIONS = ["5", "30", "1D"];
const DEFAULT_DEPS: PortDeps = {
  subscribeLane,
  getFeedStatus: () => getFeedStatus(),
  getLiveQuote,
  getLiveQuoteSource,
  isLivePolling,
  getHistoricalReplayState: () => getHistoricalReplayState(),
  subscribeHistoricalReplay: (cb) =>
    subscribeHistoricalReplay(cb as (state: HistoricalReplayState) => void),
  replayWindowCandles,
  subscribeBinanceL2: (symbol, cb) => subscribeBinanceL2(symbol, cb),
};

function canonicalVenue(venue: string): string {
  const value = venue.trim().toUpperCase();
  if (value === "SS" || value === "SSE" || value === "SH" || value === "SHSE") return "SSE";
  if (value === "SZ" || value === "SZSE" || value === "SZSH") return "SZSE";
  if (value === "BJ" || value === "BSE") return "BSE";
  if (value === "HK" || value === "HKEX") return "HKEX";
  if (value === "NASDAQ") return "NASDAQ";
  if (value === "NYSE") return "NYSE";
  if (value === "BINANCE" || value === "PERP" || value.includes("BINANCE")) return "BINANCE";
  return value;
}

function quoteVenue(quote: (typeof ALL_QUOTES)[number]): string {
  return canonicalVenue(quote.market);
}

function quoteCode(quote: (typeof ALL_QUOTES)[number]): string {
  const symbol = quote.symbol.toUpperCase();
  if (quoteVenue(quote) === "SSE" || quoteVenue(quote) === "SZSE" || quoteVenue(quote) === "BSE") {
    return symbol.replace(/\.(SS|SZ|BJ)$/, "");
  }
  if (quoteVenue(quote) === "HKEX") return symbol.replace(/\.HK$/, "");
  return symbol;
}

function inputCode(ref: InstrumentRef): string {
  const code = ref.symbolCode.trim().toUpperCase();
  return code.replace(/\.(SS|SZ|BJ|HK)$/, "");
}

function pricescaleFor(price: number): number {
  if (price < 1) return 10_000;
  if (price < 100) return 100;
  return 100;
}

function toInstrument(quote: (typeof ALL_QUOTES)[number]): Instrument {
  const venue = quoteVenue(quote);
  return {
    ref: { venue, symbolCode: quoteCode(quote), marketType: quote.universe },
    katanaSymbol: quote.symbol,
    name: quote.name,
    pricescale: pricescaleFor(quote.price),
    supportedResolutions: [...DEFAULT_RESOLUTIONS],
    session:
      venue === "BINANCE"
        ? "24x7"
        : venue === "SSE" || venue === "SZSE" || venue === "BSE"
          ? "0930-1130,1300-1500"
          : "0930-1600",
    timezone:
      venue === "BINANCE"
        ? "Etc/UTC"
        : venue === "SSE" || venue === "SZSE" || venue === "BSE"
          ? "Asia/Shanghai"
          : "America/New_York",
  };
}

/** TV resolution → generateCandles Timeframe（步长语义见 lib/market-data TIMEFRAME_STEP_SEC）；未支持的分辨率返回 null */
function timeframeFor(resolution: Resolution): Timeframe | null {
  const value = resolution.trim().toUpperCase();
  if (value === "5") return "1D";
  if (value === "30") return "5D";
  if (value === "1D" || value === "D") return "1M";
  return null;
}

function isReplayActive(state: ReplaySnapshot, symbol: string): boolean {
  return (state.status === "ready" || state.status === "playing") && state.symbol === symbol;
}

/**
 * 按品种判 provenance，不用全局 feed mode：kd-feed.tickQuote 在 live provider 对该 symbol 无值时
 * 会回退 fixture 演化（A 股 LIVE 时 AAPL 仍是 fixture），D-001 要求逐品种诚实标注。
 * A 股：live-source 当下真的有该 symbol 的快照才算 tdx/sina；其余品种本期没有 live quote 入口，一律 fixture。
 */
function quoteOrigin(deps: PortDeps, inst: Instrument, live: LiveQuote | null): QuoteOrigin {
  if (!isAShare(inst)) return "fixture";
  if (deps.getFeedStatus().mode !== "LIVE" || !deps.isLivePolling()) return "fixture";
  if (!live) return "fixture";
  const source = deps.getLiveQuoteSource();
  return source === "tdx" || source === "sina" ? source : "fixture";
}

function asBars(candles: readonly Candle[]): Bar[] {
  return candles.map(({ time, open, high, low, close, volume }) => ({
    time,
    open,
    high,
    low,
    close,
    volume,
  }));
}

function snapshotLevels(data: {
  bids: readonly [number, number][];
  asks: readonly [number, number][];
}): { bids: DepthLevel[]; asks: DepthLevel[] } {
  return {
    bids: data.bids.map(([price, qty]) => ({ price, qty })),
    asks: data.asks.map(([price, qty]) => ({ price, qty })),
  };
}

function isAShare(inst: Instrument): boolean {
  return /^\d{6}\.(SS|SZ|BJ)$/i.test(inst.katanaSymbol);
}

function isFullDepthRequest(inst: Instrument): boolean {
  const value = inst.ref.marketType?.toLowerCase() ?? "";
  return value.includes("full") || value.includes("l2") || value.includes("depth");
}

function isBinanceInstrument(inst: Instrument): boolean {
  return (
    /-USDT(?:-SWAP)?(?:\.[A-Z]+)?$/i.test(inst.katanaSymbol) &&
    canonicalVenue(inst.ref.venue) === "BINANCE"
  );
}

export function createMarketDataReadPort(overrides: Partial<PortDeps> = {}): MarketDataReadPort {
  const deps: PortDeps = { ...DEFAULT_DEPS, ...overrides };
  const resolveQuote = (inst: Instrument) =>
    ALL_QUOTES.find((quote) => quote.symbol.toUpperCase() === inst.katanaSymbol.toUpperCase());
  const fallbackBars = (inst: Instrument, range: TimeRange, res: Resolution): Bar[] => {
    const quote = resolveQuote(inst);
    const end = Number.isFinite(range.to)
      ? range.to
      : Math.floor((deps.now?.() ?? Date.now()) / 1000);
    let timeframe = timeframeFor(res);
    if (!timeframe) return []; // 未承诺的分辨率：诚实返回空（TV 显示 noData），不塞 5 分 bar 冒充
    // 日 K 生成器按跨度分 '1M' / '1Y' 两档：range 超过 45 天用长跨度
    if (timeframe === "1M" && Number.isFinite(range.from) && end - range.from > 45 * 86400)
      timeframe = "1Y";
    const generator = deps.generateCandles ?? generateCandles;
    return asBars(
      generator(inst.katanaSymbol, timeframe, quote?.price ?? 100, { endTimeSec: end }),
    );
  };

  const port: MarketDataReadPort = {
    async resolve(ref) {
      if (!ref.venue.trim() || !ref.symbolCode.trim()) return null;
      const venue = canonicalVenue(ref.venue);
      const code = inputCode(ref);
      const quote = ALL_QUOTES.find(
        (candidate) => quoteVenue(candidate) === venue && quoteCode(candidate) === code,
      );
      return quote ? toInstrument(quote) : null;
    },

    async search(query) {
      const value = query.trim().toUpperCase();
      if (!value) return ALL_QUOTES.map(toInstrument);
      return ALL_QUOTES.filter((quote) =>
        [quote.symbol, quote.name, quote.market, quoteCode(quote)].some((field) =>
          field.toUpperCase().includes(value),
        ),
      ).map(toInstrument);
    },

    async bars(inst, range, res) {
      const replay = deps.getHistoricalReplayState();
      if (isReplayActive(replay, inst.katanaSymbol))
        return asBars(deps.replayWindowCandles(replay as HistoricalReplayState));
      const source = deps.candleSource ?? deps.historicalBars;
      if (source) {
        const result = await source(inst, range, res);
        if (result) return result.map((bar) => ({ ...bar }));
      }
      return fallbackBars(inst, range, res);
    },

    subscribeQuote(inst, cb) {
      // replay 会话下 quote 来自回放游标（origin 'replay'），并撤掉 kd-feed 实时 lane；退出回放后恢复 lane、无残留
      let laneUnsub: Unsubscribe | null = null;
      let stopped = false;
      const emitLane = (frame: unknown) => {
        if (!frame || typeof frame !== "object") return;
        const value = frame as {
          price?: unknown;
          prevClose?: unknown;
          volume?: unknown;
          time?: unknown;
        };
        if (typeof value.price !== "number" || !Number.isFinite(value.price)) return;
        const quote = resolveQuote(inst);
        const now = deps.now?.() ?? Date.now();
        const time =
          typeof value.time === "number" && Number.isFinite(value.time)
            ? Math.floor(value.time)
            : Math.floor(now / 1000);
        // origin 与 live 快照在同一回调内一次读取，值与 provenance 同一快照（A 股 live 累计成交量随之带出）
        const live = isAShare(inst) ? deps.getLiveQuote(inst.katanaSymbol) : null;
        const origin = quoteOrigin(deps, inst, live);
        cb({
          price: value.price,
          prevClose:
            typeof value.prevClose === "number" && Number.isFinite(value.prevClose)
              ? value.prevClose
              : (quote?.prevClose ?? value.price),
          ...(typeof value.volume === "number" && Number.isFinite(value.volume)
            ? { volume: value.volume }
            : origin !== "fixture" &&
                typeof live?.volume === "number" &&
                Number.isFinite(live.volume)
              ? { volume: live.volume }
              : {}),
          origin,
          time,
        });
      };
      const emitReplay = (state: ReplaySnapshot) => {
        const window = deps.replayWindowCandles(state as HistoricalReplayState);
        const last = window[window.length - 1];
        const prev = window[window.length - 2];
        if (!last) return;
        cb({
          price: last.close,
          prevClose: prev?.close ?? last.open,
          volume: last.volume,
          origin: "replay",
          time: last.time,
        });
      };
      const syncReplay = (state: ReplaySnapshot) => {
        if (stopped) return;
        if (isReplayActive(state, inst.katanaSymbol)) {
          laneUnsub?.();
          laneUnsub = null;
          emitReplay(state);
          return;
        }
        if (!laneUnsub) laneUnsub = deps.subscribeLane(inst.katanaSymbol, "quote", emitLane);
      };
      syncReplay(deps.getHistoricalReplayState());
      const replayUnsub = deps.subscribeHistoricalReplay(syncReplay);
      return () => {
        stopped = true;
        laneUnsub?.();
        laneUnsub = null;
        replayUnsub();
      };
    },

    subscribeBars(inst, res, cb) {
      // 种子来自权威 bars()（history / alternative / replay），不是 fallback 生成序列——否则首个实时 tick 会
      // 聚合到与 getBars 无关的序列上让图表跳变；异步种子未到前收到的 quote 先缓存，种子到后再回放
      let candles: Bar[] = [];
      let seeded = false;
      const pendingQuotes: PortQuote[] = [];
      let candleState: RealtimeCandleState = createRealtimeCandleState();
      let quoteUnsub: Unsubscribe | null = null;
      let replayUnsub: Unsubscribe | null = null;
      let replayActive = false;
      let stopped = false;
      const timeframe = timeframeFor(res);
      const applyQuote = (quote: PortQuote) => {
        if (!timeframe || candles.length === 0) return;
        const result = aggregateRealtimeQuote(
          candles.map((candle) => ({ ...candle, volume: candle.volume ?? 0 })),
          timeframe,
          quote,
          candleState,
        );
        candleState = result.state;
        candles = result.candles;
        const last = candles[candles.length - 1];
        if (last) cb(last);
      };
      let seedToken = 0;
      const seedFromAuthority = () => {
        seeded = false;
        const token = ++seedToken;
        void port
          .bars(inst, { from: 0, to: (deps.now?.() ?? Date.now()) / 1000 }, res)
          .then((loaded) => {
            if (stopped || replayActive || token !== seedToken) return; // 过期种子（期间进出过回放）直接丢弃
            candles = loaded.map((bar) => ({ ...bar }));
            candleState = createRealtimeCandleState();
            seeded = true;
            const queued = pendingQuotes.splice(0);
            for (const quote of queued) applyQuote(quote);
          });
      };
      const emitReplay = (state: ReplaySnapshot) => {
        if (!isReplayActive(state, inst.katanaSymbol)) return;
        const next = asBars(deps.replayWindowCandles(state as HistoricalReplayState));
        if (next.length === 0) return;
        candles = next;
        candleState = createRealtimeCandleState();
        cb(next[next.length - 1]);
      };
      const stopQuote = () => {
        quoteUnsub?.();
        quoteUnsub = null;
      };
      const startQuote = () => {
        if (stopped || quoteUnsub || replayActive) return;
        quoteUnsub = port.subscribeQuote(inst, (quote) => {
          if (!seeded) {
            pendingQuotes.push(quote);
            return;
          }
          applyQuote(quote);
        });
      };
      const syncReplay = (state: ReplaySnapshot) => {
        const nextActive = isReplayActive(state, inst.katanaSymbol);
        if (nextActive) {
          replayActive = true;
          stopQuote();
          pendingQuotes.length = 0; // 进入回放：丢弃种子未到前缓存的实时 quote，退出后不得回放到新序列上
          seedToken++; // 进入回放即作废在途种子；退出时 seedFromAuthority 再取新 token
          emitReplay(state);
        } else {
          if (replayActive) {
            replayActive = false;
            seedFromAuthority();
          } else if (!seeded && pendingQuotes.length === 0 && candles.length === 0) {
            seedFromAuthority();
          }
          startQuote();
        }
      };
      syncReplay(deps.getHistoricalReplayState());
      replayUnsub = deps.subscribeHistoricalReplay(syncReplay);
      return () => {
        stopped = true;
        stopQuote();
        replayUnsub?.();
      };
    },

    depth(inst) {
      if (isAShare(inst)) {
        if (isFullDepthRequest(inst))
          return { kind: "unavailable", reason: "A股实盘深度未接入（仅五档快照）" };
        if (!deps.isLivePolling()) return { kind: "unavailable", reason: "深度未接入" };
        return {
          kind: "snapshot-l5",
          subscribe(cb) {
            const emit = () => {
              const live = deps.getLiveQuote(inst.katanaSymbol);
              if (live) cb(snapshotLevels(live));
            };
            emit();
            return deps.subscribeLane(inst.katanaSymbol, "quote", emit);
          },
        };
      }
      if (!isBinanceInstrument(inst)) return { kind: "unavailable", reason: "深度未接入" };
      return {
        kind: "l2-stream",
        subscribe(cb) {
          return deps.subscribeBinanceL2(inst.katanaSymbol, (data) => cb(snapshotLevels(data)));
        },
      };
    },
  };
  return port;
}

export interface MarketDataReadPort {
  resolve(ref: InstrumentRef): Promise<Instrument | null>;
  search(query: string): Promise<Instrument[]>;
  bars(inst: Instrument, range: TimeRange, res: Resolution): Promise<Bar[]>;
  subscribeBars(inst: Instrument, res: Resolution, cb: (bar: Bar) => void): Unsubscribe;
  subscribeQuote(inst: Instrument, cb: (q: PortQuote) => void): Unsubscribe;
  depth(inst: Instrument): DepthCapability;
}

let singleton: MarketDataReadPort | null = null;
export function getMarketDataReadPort(): MarketDataReadPort {
  singleton ??= createMarketDataReadPort();
  return singleton;
}
