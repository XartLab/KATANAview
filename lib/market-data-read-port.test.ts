import { afterEach, describe, expect, it, vi } from "vitest";
import { createMarketDataReadPort, type PortDeps } from "./market-data-read-port";

type LaneCallback = (frame: unknown, seq: number) => void;

function deps(overrides: Partial<PortDeps> = {}): PortDeps {
  return {
    subscribeLane: vi.fn((_symbol: string, _lane: string, _cb: LaneCallback) => () => {}),
    getFeedStatus: vi.fn(() => ({
      mode: "FIXTURE PLAYBACK" as const,
      quality: "FIXTURE" as const,
    })),
    getLiveQuote: vi.fn(() => null),
    getLiveQuoteSource: vi.fn(() => null),
    isLivePolling: vi.fn(() => false),
    getHistoricalReplayState: vi.fn(() => ({
      status: "idle" as const,
      symbol: "",
      sequence: 0,
      candles: [],
      cursor: 0,
      windowBars: 200,
    })),
    subscribeHistoricalReplay: vi.fn(() => () => {}),
    replayWindowCandles: vi.fn(() => []),
    subscribeBinanceL2: vi.fn(() => () => {}),
    ...overrides,
  };
}

const A_SHARE = { venue: "SSE", symbolCode: "600519" };
const CRYPTO = { venue: "BINANCE", symbolCode: "BTC-USDT" };

afterEach(() => vi.restoreAllMocks());

describe("market data read port", () => {
  it("rejects a bare code instead of guessing the venue", async () => {
    const port = createMarketDataReadPort(deps());
    await expect(port.resolve({ venue: "", symbolCode: "600519" })).resolves.toBeNull();
    await expect(port.resolve({ venue: "SSE", symbolCode: "600519" })).resolves.toMatchObject({
      katanaSymbol: "600519.SS",
    });
  });

  it("searches the complete known quote universe and returns canonical identity", async () => {
    const port = createMarketDataReadPort(deps());
    const results = await port.search("贵州");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      katanaSymbol: "600519.SS",
      name: "贵州茅台",
      ref: { venue: "SSE", symbolCode: "600519" },
    });
  });

  it("reads quotes only through kd-feed quote lane and preserves provenance", () => {
    let callback: LaneCallback | undefined;
    const subscribeLane = vi.fn((_symbol: string, lane: string, cb: LaneCallback) => {
      expect(lane).toBe("quote");
      callback = cb;
      return () => {};
    });
    const live = vi.fn((symbol: string) =>
      symbol === "600519.SS" ? ({ price: 1465, prevClose: 1448.9 } as never) : null,
    );
    const port = createMarketDataReadPort(
      deps({
        subscribeLane,
        getFeedStatus: vi.fn(() => ({ mode: "LIVE" as const, quality: "LIVE" as const })),
        isLivePolling: vi.fn(() => true),
        getLiveQuote: live,
        getLiveQuoteSource: vi.fn(() => "tdx" as const),
      }),
    );
    const seen: unknown[] = [];
    port.subscribeQuote({ katanaSymbol: "600519.SS" } as never, (quote) => seen.push(quote));
    callback?.({ price: 1465, prevClose: 1448.9 }, 7);
    expect(seen[0]).toMatchObject({ price: 1465, prevClose: 1448.9, origin: "tdx" });
    expect(subscribeLane).toHaveBeenCalledWith("600519.SS", "quote", expect.any(Function));
  });

  it("labels fixture-driven symbols as fixture even while A-share live polling is on (mixed universe, D-001)", () => {
    const callbacks = new Map<string, LaneCallback>();
    const subscribeLane = vi.fn((symbol: string, _lane: string, cb: LaneCallback) => {
      callbacks.set(symbol, cb);
      return () => {};
    });
    const port = createMarketDataReadPort(
      deps({
        subscribeLane,
        getFeedStatus: vi.fn(() => ({ mode: "LIVE" as const, quality: "LIVE" as const })),
        isLivePolling: vi.fn(() => true),
        getLiveQuote: vi.fn((symbol: string) =>
          symbol === "600519.SS" ? ({ price: 1, prevClose: 1 } as never) : null,
        ),
        getLiveQuoteSource: vi.fn(() => "tdx" as const),
      }),
    );
    const origins: Record<string, string> = {};
    for (const symbol of ["600519.SS", "AAPL", "000001.SZ"]) {
      port.subscribeQuote({ katanaSymbol: symbol } as never, (q) => {
        origins[symbol] = q.origin;
      });
      callbacks.get(symbol)?.({ price: 100, prevClose: 99 }, 1);
    }
    // AAPL 走 kd-feed fixture 演化；000001.SZ 虽是 A 股但 live-source 当下无该 symbol 快照 → 也不能标 tdx
    expect(origins).toEqual({ "600519.SS": "tdx", AAPL: "fixture", "000001.SZ": "fixture" });
  });

  it("keeps live-source out of historical bars while allowing an injected candle source", async () => {
    const live = vi.fn(() => ({ price: 1, prevClose: 1 }) as never);
    const candleSource = vi.fn(async () => [{ time: 10, open: 1, high: 2, low: 0.5, close: 1.5 }]);
    const port = createMarketDataReadPort(deps({ getLiveQuote: live, candleSource }));
    const inst = await port.resolve(CRYPTO);
    expect(inst).not.toBeNull();
    await expect(port.bars(inst!, { from: 1, to: 20 }, "1")).resolves.toEqual([
      { time: 10, open: 1, high: 2, low: 0.5, close: 1.5 },
    ]);
    expect(candleSource).toHaveBeenCalled();
    expect(live).not.toHaveBeenCalled();
  });

  it("uses replay candles and leaves no realtime subscription while replay is active", async () => {
    const replay = {
      status: "ready" as const,
      symbol: "BTC-USDT",
      sequence: 4,
      candles: [],
      cursor: 1,
      windowBars: 200,
    };
    const subscribeLane = vi.fn(() => () => {});
    const replayWindowCandles = vi.fn(() => [
      { time: 100, open: 1, high: 2, low: 1, close: 2, volume: 0 },
    ]);
    const subscribeHistoricalReplay = vi.fn(() => () => {});
    const port = createMarketDataReadPort(
      deps({
        getHistoricalReplayState: vi.fn(() => replay),
        subscribeLane,
        subscribeHistoricalReplay,
        replayWindowCandles,
      }),
    );
    const inst = await port.resolve(CRYPTO);
    expect(inst).not.toBeNull();
    await expect(port.bars(inst!, { from: 1, to: 20 }, "1")).resolves.toEqual([
      { time: 100, open: 1, high: 2, low: 1, close: 2, volume: 0 },
    ]);
    const unsub = port.subscribeBars(inst!, "1", vi.fn());
    expect(subscribeLane).not.toHaveBeenCalled();
    unsub();
    expect(subscribeHistoricalReplay).toHaveBeenCalled();
  });

  it("serves quotes from the replay cursor and tears down / resumes the realtime lane around replay", async () => {
    const laneUnsub = vi.fn();
    const subscribeLane = vi.fn(() => laneUnsub);
    let replayCb: ((s: never) => void) | undefined;
    const subscribeHistoricalReplay = vi.fn((cb: (s: never) => void) => {
      replayCb = cb;
      return () => {};
    });
    const idle = {
      status: "idle",
      symbol: "",
      sequence: 0,
      candles: [],
      cursor: 0,
      windowBars: 200,
    };
    const active = {
      status: "playing",
      symbol: "BTC-USDT",
      sequence: 9,
      candles: [],
      cursor: 2,
      windowBars: 200,
    };
    const replayWindowCandles = vi.fn(() => [
      { time: 100, open: 1, high: 2, low: 1, close: 1.5, volume: 3 },
      { time: 160, open: 1.5, high: 2.5, low: 1, close: 2, volume: 4 },
    ]);
    const port = createMarketDataReadPort(
      deps({
        getHistoricalReplayState: vi.fn(() => idle as never),
        subscribeLane,
        subscribeHistoricalReplay,
        replayWindowCandles: replayWindowCandles as never,
      }),
    );
    const inst = await port.resolve(CRYPTO);
    const seen: Array<{ origin: string; price: number }> = [];
    const unsub = port.subscribeQuote(inst!, (q) =>
      seen.push({ origin: q.origin, price: q.price }),
    );
    expect(subscribeLane).toHaveBeenCalledTimes(1);
    replayCb?.(active as never); // 进入回放：撤 lane，游标驱动 quote
    expect(laneUnsub).toHaveBeenCalledTimes(1);
    expect(seen.at(-1)).toEqual({ origin: "replay", price: 2 });
    replayCb?.(idle as never); // 退出回放：恢复 lane，无残留
    expect(subscribeLane).toHaveBeenCalledTimes(2);
    unsub();
    expect(laneUnsub).toHaveBeenCalledTimes(2);
  });

  it("honours only the resolutions the fallback generator can produce and picks daily span from the range", async () => {
    const generate = vi.fn(
      (_symbol: string, timeframe: string) =>
        [{ time: 1, open: 1, high: 1, low: 1, close: 1, volume: 0 }] as never,
    );
    const port = createMarketDataReadPort(deps({ generateCandles: generate as never }));
    const inst = (await port.resolve(CRYPTO))!;
    expect(inst.supportedResolutions).toEqual(["5", "30", "1D"]);
    await expect(port.bars(inst, { from: 0, to: 1000 }, "15")).resolves.toEqual([]); // 未承诺的分辨率 → 空，不冒充
    await port.bars(inst, { from: 1000 - 86_400, to: 1000 }, "5");
    await port.bars(inst, { from: 1000 - 5 * 86_400, to: 1000 }, "30");
    await port.bars(inst, { from: 1000 - 31 * 86_400, to: 1000 }, "1D");
    await port.bars(inst, { from: 1000 - 366 * 86_400, to: 1000 }, "1D");
    expect(generate.mock.calls.map((call) => call[1])).toEqual(["1D", "5D", "1M", "1Y"]);
  });

  it("seeds subscribeBars from the authoritative bars() so the first live tick continues the last bar", async () => {
    let laneCb: LaneCallback | undefined;
    const subscribeLane = vi.fn((_s: string, _l: string, cb: LaneCallback) => {
      laneCb = cb;
      return () => {};
    });
    const candleSource = vi.fn(async () => [
      { time: 0, open: 10, high: 10, low: 10, close: 10, volume: 1 },
      { time: 300, open: 10, high: 11, low: 10, close: 10.5, volume: 2 },
    ]);
    const port = createMarketDataReadPort(
      deps({ subscribeLane, candleSource, now: () => 400_000 }),
    );
    const inst = (await port.resolve(CRYPTO))!;
    const seen: Array<{ time: number; close: number }> = [];
    port.subscribeBars(inst, "5", (bar) => seen.push({ time: bar.time, close: bar.close }));
    laneCb?.({ price: 10.7, prevClose: 10 }, 1); // 种子未到：先缓存
    await Promise.resolve();
    await Promise.resolve();
    // 首个 tick 落在权威序列最后一根（time 300 的 5 分 bar 内），而不是生成序列
    expect(seen[0]).toEqual({ time: 300, close: 10.7 });
  });

  it("carries live A-share cumulative volume with the quote when the tick is backed by the live snapshot", () => {
    let laneCb: LaneCallback | undefined;
    const subscribeLane = vi.fn((_s: string, _l: string, cb: LaneCallback) => {
      laneCb = cb;
      return () => {};
    });
    const live = { symbol: "600519.SS", price: 1465, prevClose: 1448.9, volume: 123_456 } as never;
    const port = createMarketDataReadPort(
      deps({
        subscribeLane,
        getFeedStatus: vi.fn(() => ({ mode: "LIVE" as const, quality: "LIVE" as const })),
        isLivePolling: vi.fn(() => true),
        getLiveQuote: vi.fn(() => live),
        getLiveQuoteSource: vi.fn(() => "tdx" as const),
      }),
    );
    const seen: unknown[] = [];
    port.subscribeQuote({ katanaSymbol: "600519.SS" } as never, (q) => seen.push(q));
    laneCb?.({ price: 1465, prevClose: 1448.9 }, 3);
    expect(seen[0]).toMatchObject({ origin: "tdx", volume: 123_456 });
  });

  it("discards quotes buffered before the seed when replay starts, so nothing leaks onto the live series on exit", async () => {
    let laneCb: LaneCallback | undefined;
    const subscribeLane = vi.fn((_s: string, _l: string, cb: LaneCallback) => {
      laneCb = cb;
      return () => {};
    });
    let replayCb: ((s: never) => void) | undefined;
    const subscribeHistoricalReplay = vi.fn((cb: (s: never) => void) => {
      replayCb = cb;
      return () => {};
    });
    let releaseSeed: (() => void) | undefined;
    const candleSource = vi.fn(
      () =>
        new Promise<
          Array<{
            time: number;
            open: number;
            high: number;
            low: number;
            close: number;
            volume: number;
          }>
        >((resolve) => {
          releaseSeed = () =>
            resolve([{ time: 300, open: 10, high: 10, low: 10, close: 10, volume: 1 }]);
        }),
    );
    const idle = {
      status: "idle" as const,
      symbol: "",
      sequence: 0,
      candles: [],
      cursor: 0,
      windowBars: 200,
    };
    const active = {
      status: "playing" as const,
      symbol: "BTC-USDT",
      sequence: 1,
      candles: [],
      cursor: 0,
      windowBars: 200,
    };
    const port = createMarketDataReadPort(
      deps({
        subscribeLane,
        subscribeHistoricalReplay,
        candleSource,
        now: () => 400_000,
        getHistoricalReplayState: vi.fn(() => idle),
        replayWindowCandles: vi.fn(() => [
          { time: 100, open: 5, high: 5, low: 5, close: 5, volume: 0 },
        ]),
      }),
    );
    const inst = (await port.resolve(CRYPTO))!;
    const seen: number[] = [];
    port.subscribeBars(inst, "5", (bar) => seen.push(bar.close));
    laneCb?.({ price: 99, prevClose: 10 }, 1); // 种子未到，被缓存
    replayCb?.(active as never); // 进入回放：缓存必须清空
    expect(seen).toEqual([5]);
    replayCb?.(idle as never); // 退出回放：重新从权威播种
    releaseSeed?.();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).not.toContain(99); // 回放前的 quote 没有回放到新序列上
  });

  it("describes A-share five-level, Binance L2, and unavailable depth explicitly", async () => {
    const subscribeBinanceL2 = vi.fn(() => () => {});
    const live = {
      symbol: "600519.SS",
      name: "贵州茅台",
      price: 1,
      prevClose: 1,
      open: 1,
      high: 1,
      low: 1,
      volume: 1,
      amount: 1,
      bids: [[10, 2]] as [number, number][],
      asks: [[11, 3]] as [number, number][],
      ts: "",
    };
    const port = createMarketDataReadPort(
      deps({
        isLivePolling: vi.fn(() => true),
        getLiveQuote: vi.fn(() => live),
        subscribeBinanceL2,
      }),
    );
    const aShare = await port.resolve(A_SHARE);
    const crypto = await port.resolve(CRYPTO);
    expect(port.depth(aShare!).kind).toBe("snapshot-l5");
    expect(port.depth(crypto!).kind).toBe("l2-stream");
    expect(
      port.depth({ katanaSymbol: "AAPL", ref: { venue: "NASDAQ", symbolCode: "AAPL" } } as never),
    ).toMatchObject({ kind: "unavailable", reason: "深度未接入" });
    expect(subscribeBinanceL2).not.toHaveBeenCalled();
  });
});
