import { describe, expect, it, vi } from "vitest";
import { createTvDatafeedAdapter, depthUnavailableReason } from "./tv-datafeed-adapter";
import type { Bar, DepthCapability, Instrument, MarketDataReadPort } from "./market-data-read-port";
import type { TvBar, TvSymbolInfo } from "@katana/terminal";

const instrument: Instrument = {
  ref: { venue: "BINANCE", symbolCode: "BTC-USDT", marketType: "crypto" },
  katanaSymbol: "BTC-USDT",
  name: "比特币永续",
  pricescale: 100,
  supportedResolutions: ["1", "1D"],
  session: "24x7",
  timezone: "Etc/UTC",
};
const bars: Bar[] = [{ time: 100, open: 10, high: 12, low: 9, close: 11, volume: 4 }];

function fakePort(
  capability: DepthCapability = { kind: "unavailable", reason: "深度未接入" },
): MarketDataReadPort & { emitQuote: (bar: Bar) => void } {
  let barCallback: ((bar: Bar) => void) | undefined;
  return {
    resolve: vi.fn(async () => instrument),
    search: vi.fn(async () => [instrument]),
    bars: vi.fn(async () => bars),
    subscribeBars: vi.fn((_inst, _res, cb) => {
      barCallback = cb;
      return () => {};
    }),
    subscribeQuote: vi.fn(() => () => {}),
    depth: vi.fn(() => capability),
    emitQuote(bar) {
      barCallback?.(bar);
    },
  };
}

function resolved<T>(run: (done: (value: T) => void) => void): Promise<T> {
  return new Promise<T>((resolve) => run(resolve));
}

describe("TV datafeed adapter", () => {
  it("resolves symbols and searches through the read port", async () => {
    const port = fakePort();
    const adapter = createTvDatafeedAdapter(port);
    const info = await resolved<TvSymbolInfo>((done) =>
      adapter.resolveSymbol("BTC-USDT", done, () => done(null as never)),
    );
    expect(info).toMatchObject({
      name: "BTC-USDT",
      ticker: "BTC-USDT",
      pricescale: 100,
      session: "24x7",
    });
    const results = await resolved<Array<Record<string, unknown>>>((done) =>
      adapter.searchSymbols("BTC", "BINANCE", "crypto", done as (items: unknown[]) => void),
    );
    expect(results[0]).toMatchObject({ symbol: "BTC-USDT", full_name: "BTC-USDT" });
  });

  it("maps bars to TV milliseconds and subscriptions back to TV bars", async () => {
    const port = fakePort();
    const adapter = createTvDatafeedAdapter(port);
    const info = await resolved<TvSymbolInfo>((done) =>
      adapter.resolveSymbol("BTC-USDT", done, () => done(null as never)),
    );
    const result = await resolved<TvBar[]>((done) =>
      adapter.getBars(
        info,
        "1",
        { from: 1, to: 200, countBack: 10, firstDataRequest: true },
        done,
        () => done(null as never),
      ),
    );
    expect(result).toEqual([{ ...bars[0], time: 100_000 }]);
    const tick = vi.fn();
    adapter.subscribeBars(info, "1", tick, "guid", vi.fn());
    await Promise.resolve();
    await Promise.resolve();
    port.emitQuote({ ...bars[0], time: 101 });
    expect(tick).toHaveBeenCalledWith({ ...bars[0], time: 101_000 });
    adapter.unsubscribeBars("guid");
  });

  it.each([
    [
      "l2-stream",
      {
        kind: "l2-stream" as const,
        subscribe: (
          cb: (d: {
            bids: { price: number; qty: number }[];
            asks: { price: number; qty: number }[];
          }) => void,
        ) => {
          cb({ bids: [{ price: 10, qty: 2 }], asks: [{ price: 11, qty: 3 }] });
          return () => {};
        },
      },
    ],
    [
      "snapshot-l5",
      {
        kind: "snapshot-l5" as const,
        subscribe: (
          cb: (d: {
            bids: { price: number; qty: number }[];
            asks: { price: number; qty: number }[];
          }) => void,
        ) => {
          cb({ bids: [{ price: 10, qty: 2 }], asks: [{ price: 11, qty: 3 }] });
          return () => {};
        },
      },
    ],
  ] as const)("maps %s depth capability into DOM data", async (_kind, capability) => {
    const adapter = createTvDatafeedAdapter(fakePort(capability));
    const data = await resolved((done) => {
      adapter.subscribeDepth("BTC-USDT", (value) => done(value));
    });
    expect(data).toMatchObject({
      snapshot: true,
      bids: [{ price: 10, volume: 2 }],
      asks: [{ price: 11, volume: 3 }],
    });
  });

  it("keeps unavailable depth silent and exposes its reason", async () => {
    const port = fakePort({ kind: "unavailable", reason: "A股实盘深度未接入（仅五档快照）" });
    const adapter = createTvDatafeedAdapter(port);
    const callback = vi.fn();
    adapter.subscribeDepth("BTC-USDT", callback);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(callback).not.toHaveBeenCalled();
    expect(adapter.depthUnavailableReason("BTC-USDT")).toBe("A股实盘深度未接入（仅五档快照）");
    expect(depthUnavailableReason("BTC-USDT", port)).toBe("A股实盘深度未接入（仅五档快照）");
  });

  it("keeps subscription state per adapter instance and drops quote subscriptions cancelled during resolve", async () => {
    const unsubA = vi.fn();
    const unsubB = vi.fn();
    const portA = {
      ...fakePort(),
      subscribeQuote: vi.fn(() => unsubA),
    } as unknown as MarketDataReadPort;
    const portB = {
      ...fakePort(),
      subscribeQuote: vi.fn(() => unsubB),
    } as unknown as MarketDataReadPort;
    const a = createTvDatafeedAdapter(portA);
    const b = createTvDatafeedAdapter(portB);
    a.subscribeQuotes?.(["BTC-USDT"], [], vi.fn(), "shared-guid");
    b.subscribeQuotes?.(["BTC-USDT"], [], vi.fn(), "shared-guid");
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    a.unsubscribeQuotes?.("shared-guid");
    expect(unsubA).toHaveBeenCalledTimes(1);
    expect(unsubB).not.toHaveBeenCalled(); // 同名 GUID 不串扰另一实例

    const portC = {
      ...fakePort(),
      subscribeQuote: vi.fn(() => vi.fn()),
    } as unknown as MarketDataReadPort;
    const c = createTvDatafeedAdapter(portC);
    c.subscribeQuotes?.(["BTC-USDT"], [], vi.fn(), "race");
    c.unsubscribeQuotes?.("race"); // 解析尚未完成即注销
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(portC.subscribeQuote).not.toHaveBeenCalled();
  });
});
