import type {
  TvBar,
  TvPeriodParams,
  TvQuoteData,
  TvSymbolInfo,
  TvTradingDatafeed,
} from "@katana/terminal";
import type { DOMData } from "@katana/terminal";
import { ALL_QUOTES } from "./market-data";
import {
  getMarketDataReadPort,
  type Instrument,
  type InstrumentRef,
  type MarketDataReadPort,
  type PortQuote,
} from "./market-data-read-port";

export type TvSearchResult = {
  symbol: string;
  full_name: string;
  description: string;
  exchange: string;
  ticker: string;
  type: string;
};

type Adapter = TvTradingDatafeed & {
  depthUnavailableReason(symbol: string): string | null;
};

function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

function inferRef(symbol: string): InstrumentRef | null {
  const value = normalizeSymbol(symbol);
  const aShare = value.match(/^(\d{6})\.(SS|SZ|BJ)$/);
  if (aShare)
    return {
      venue: aShare[2] === "SS" ? "SSE" : aShare[2] === "SZ" ? "SZSE" : "BSE",
      symbolCode: aShare[1],
    };
  const hk = value.match(/^(\d{4,5})\.HK$/);
  if (hk) return { venue: "HKEX", symbolCode: hk[1] };
  if (/-USDT(?:-SWAP)?(?:\.[A-Z]+)?$/.test(value))
    return { venue: "BINANCE", symbolCode: value.replace(/-SWAP(?:\.[A-Z]+)?$/, "") };
  const known = ALL_QUOTES.find((quote) => quote.symbol.toUpperCase() === value);
  return known
    ? { venue: known.market, symbolCode: known.symbol.replace(/\.(SS|SZ|BJ|HK)$/i, "") }
    : null;
}

function symbolType(inst: Instrument): string {
  if (inst.ref.marketType === "crypto") return "crypto";
  if (inst.ref.marketType === "us_futures") return "futures";
  if (inst.ref.marketType === "forex") return "forex";
  if (inst.ref.marketType === "commodity") return "commodity";
  return "stock";
}

function toSymbolInfo(inst: Instrument): TvSymbolInfo {
  const resolutions = [...inst.supportedResolutions];
  return {
    name: inst.katanaSymbol,
    ticker: inst.katanaSymbol,
    description: inst.name,
    type: symbolType(inst),
    session: inst.session,
    timezone: inst.timezone,
    exchange: inst.ref.venue,
    listed_exchange: inst.ref.venue,
    format: "price",
    minmov: 1,
    pricescale: inst.pricescale,
    has_intraday: resolutions.some((resolution) => !/[DWM]$/i.test(resolution)),
    supported_resolutions: resolutions,
    volume_precision: 2,
    data_status: "streaming",
  };
}

function toTvBar(bar: {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}): TvBar {
  return {
    time: bar.time * 1000,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
  };
}

function toTvQuote(symbol: string, quote: PortQuote): TvQuoteData {
  const change = quote.price - quote.prevClose;
  return {
    s: "ok",
    n: symbol,
    v: {
      lp: quote.price,
      ch: change,
      chp: quote.prevClose ? (change / quote.prevClose) * 100 : 0,
      ...(quote.volume === undefined ? {} : { volume: quote.volume }),
    },
  };
}

function toDomData(data: {
  bids: readonly { price: number; qty: number }[];
  asks: readonly { price: number; qty: number }[];
}): DOMData {
  const bids = data.bids
    .map(({ price, qty }) => ({ price, volume: qty }))
    .sort((a, b) => a.price - b.price);
  const asks = data.asks
    .map(({ price, qty }) => ({ price, volume: qty }))
    .sort((a, b) => a.price - b.price);
  return { snapshot: true, bids, asks };
}

function syntheticInstrument(symbol: string): Instrument {
  const normalized = normalizeSymbol(symbol);
  const ref = inferRef(normalized) ?? { venue: "", symbolCode: normalized };
  return {
    ref,
    katanaSymbol: normalized,
    name: normalized,
    pricescale: 100,
    supportedResolutions: ["5", "1D"],
    session: "24x7",
    timezone: "Etc/UTC",
  };
}

async function resolveInstrument(
  port: MarketDataReadPort,
  symbol: string,
): Promise<Instrument | null> {
  const normalized = normalizeSymbol(symbol);
  const matches = await port.search(normalized);
  const exact = matches.find((inst) => normalizeSymbol(inst.katanaSymbol) === normalized);
  if (exact) return exact;
  const ref = inferRef(normalized);
  return ref ? port.resolve(ref) : null;
}

/** Return an unavailable depth reason without creating a subscription. */
export function depthUnavailableReason(
  symbol: string,
  port: MarketDataReadPort = getMarketDataReadPort(),
): string | null {
  const capability = port.depth(syntheticInstrument(symbol));
  return capability.kind === "unavailable" ? capability.reason : null;
}

export function createTvDatafeedAdapter(port: MarketDataReadPort): Adapter {
  // 全部订阅状态按 adapter 实例持有：多个 TV 面板互不串扰，相同 listenerGuid 不会互相注销
  const barsSubscriptions = new Map<string, () => void>();
  const quoteSubscriptions = new Map<string, () => void>();
  const depthSubscriptions = new Map<string, () => void>();
  const cancelledBars = new Set<string>();
  const cancelledQuotes = new Set<string>();
  const cancelledDepth = new Set<string>();
  const unavailableReasons = new Map<string, string>();
  let nextDepthId = 0;

  const adapter: Adapter = {
    onReady(cb) {
      queueMicrotask(() =>
        cb({
          supported_resolutions: ["5", "30", "1D"], // 与 port DEFAULT_RESOLUTIONS 一致：只广告能真实兑现的步长
          supports_search: true,
          supports_group_request: false,
          supports_marks: false,
          supports_timescale_marks: false,
          supports_time: true,
          supports_quotes: true,
          supports_depth: true,
          exchanges: [],
          symbols_types: [],
        }),
      );
    },

    searchSymbols(userInput, exchange, symbolTypeFilter, onResult) {
      void port
        .search(userInput)
        .then((instruments) => {
          const filtered = instruments.filter((inst) => {
            const exchangeMatches =
              !exchange ||
              !inst.ref.venue ||
              inst.ref.venue.toUpperCase() === exchange.toUpperCase();
            const typeMatches =
              !symbolTypeFilter ||
              symbolType(inst) === symbolTypeFilter ||
              (symbolTypeFilter === "stock" && symbolType(inst) === "stock");
            return exchangeMatches && typeMatches;
          });
          onResult(
            filtered.map((inst): TvSearchResult => ({
              symbol: inst.katanaSymbol,
              full_name: inst.katanaSymbol,
              description: inst.name,
              exchange: inst.ref.venue,
              ticker: inst.katanaSymbol,
              type: symbolType(inst),
            })),
          );
        })
        .catch(() => onResult([]));
    },

    resolveSymbol(symbolName, onResolve, onError) {
      void resolveInstrument(port, symbolName)
        .then((inst) => {
          if (inst) onResolve(toSymbolInfo(inst));
          else onError(`Unknown symbol: ${symbolName}`);
        })
        .catch((error: unknown) => onError(error instanceof Error ? error.message : String(error)));
    },

    getBars(symbolInfo, resolution, periodParams: TvPeriodParams, onResult, onError) {
      void resolveInstrument(port, symbolInfo.ticker || symbolInfo.name)
        .then(async (inst) => {
          if (!inst) {
            onError(`Unknown symbol: ${symbolInfo.name}`);
            return;
          }
          const result = await port.bars(
            inst,
            { from: periodParams.from, to: periodParams.to },
            resolution,
          );
          onResult(result.map(toTvBar), { noData: result.length === 0 });
        })
        .catch((error: unknown) => onError(error instanceof Error ? error.message : String(error)));
    },

    subscribeBars(symbolInfo, resolution, onTick, listenerGuid, onReset) {
      barsSubscriptions.get(listenerGuid)?.();
      barsSubscriptions.delete(listenerGuid);
      cancelledBars.delete(listenerGuid);
      void resolveInstrument(port, symbolInfo.ticker || symbolInfo.name)
        .then((inst) => {
          if (!inst) {
            onReset();
            return;
          }
          if (cancelledBars.has(listenerGuid)) return;
          const unsub = port.subscribeBars(inst, resolution, (bar) => onTick(toTvBar(bar)));
          barsSubscriptions.set(listenerGuid, unsub);
        })
        .catch(() => onReset());
    },

    unsubscribeBars(listenerGuid) {
      cancelledBars.add(listenerGuid);
      barsSubscriptions.get(listenerGuid)?.();
      barsSubscriptions.delete(listenerGuid);
    },

    getQuotes(symbols, onData, onError) {
      void Promise.all(symbols.map((symbol) => resolveInstrument(port, symbol)))
        .then((instruments) => {
          const valid = instruments.filter((inst): inst is Instrument => inst !== null);
          if (valid.length !== symbols.length) {
            onError("Unknown symbol");
            return;
          }
          const output: TvQuoteData[] = [];
          const unsubs: (() => void)[] = [];
          for (const inst of valid) {
            const unsub = port.subscribeQuote(inst, (quote) => {
              output.push(toTvQuote(inst.katanaSymbol, quote));
              if (output.length === valid.length) {
                unsubs.forEach((stop) => stop());
                onData(output.splice(0));
              }
            });
            unsubs.push(unsub);
          }
        })
        .catch((error: unknown) => onError(error instanceof Error ? error.message : String(error)));
    },

    subscribeQuotes(symbols, fastSymbols, onRealtime, listenerGuid) {
      quoteSubscriptions.get(listenerGuid)?.();
      quoteSubscriptions.delete(listenerGuid);
      cancelledQuotes.delete(listenerGuid);
      const selected = [...new Set(fastSymbols.length ? fastSymbols : symbols)];
      void Promise.all(selected.map((symbol) => resolveInstrument(port, symbol))).then(
        (instruments) => {
          if (cancelledQuotes.has(listenerGuid)) return; // 解析期间已被注销：不再安装实时订阅
          const unsubs: (() => void)[] = [];
          instruments.forEach((inst) => {
            if (!inst) return;
            unsubs.push(
              port.subscribeQuote(inst, (quote) =>
                onRealtime([toTvQuote(inst.katanaSymbol, quote)]),
              ),
            );
          });
          quoteSubscriptions.set(listenerGuid, () => unsubs.forEach((unsub) => unsub()));
        },
      );
    },

    unsubscribeQuotes(listenerGuid) {
      cancelledQuotes.add(listenerGuid);
      quoteSubscriptions.get(listenerGuid)?.();
      quoteSubscriptions.delete(listenerGuid);
    },

    getServerTime(cb) {
      cb(Math.floor(Date.now() / 1000));
    },

    subscribeDepth(symbol, callback) {
      const uid = `tv-depth-${++nextDepthId}`;
      cancelledDepth.delete(uid);
      void resolveInstrument(port, symbol).then((inst) => {
        if (cancelledDepth.has(uid)) return;
        if (!inst) {
          unavailableReasons.set(normalizeSymbol(symbol), "深度未接入");
          return;
        }
        const capability = port.depth(inst);
        if (capability.kind === "unavailable") {
          unavailableReasons.set(normalizeSymbol(symbol), capability.reason);
          return;
        }
        const unsub = capability.subscribe((data) => callback(toDomData(data)));
        depthSubscriptions.set(uid, unsub);
      });
      return uid;
    },

    unsubscribeDepth(uid) {
      cancelledDepth.add(uid);
      depthSubscriptions.get(uid)?.();
      depthSubscriptions.delete(uid);
    },

    depthUnavailableReason(symbol) {
      return (
        unavailableReasons.get(normalizeSymbol(symbol)) ?? depthUnavailableReason(symbol, port)
      );
    },
  };
  return adapter;
}
