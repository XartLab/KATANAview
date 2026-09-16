import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchTdxAllQuotes, fetchTdxQuotes, fetchTdxTrades, mapTdxQuote } from "./tdx-serve";

describe("mapTdxQuote", () => {
  it("maps a TDX serve quote (string numerics + market suffix) to LiveQuote", () => {
    const q = mapTdxQuote({
      code: "600519",
      name: "贵州茅台",
      market: "sh",
      price: "1203.15",
      prevClose: "1194.45",
      open: "1186",
      high: "1215",
      low: "1180",
      volume: 30100,
      amount: "3603201536",
      bids: [{ price: "1202.03", volume: 2 }],
      asks: [{ price: "1203.38", volume: 1 }],
      ts: 1783308373665,
    });
    expect(q.symbol).toBe("600519.SS");
    expect(q.name).toBe("贵州茅台");
    expect(q.price).toBe(1203.15);
    expect(q.prevClose).toBe(1194.45);
    // 上游 30100 手 → 3,010,000 股（`LiveQuote.volume` 是股，见 lib/sina-quote.ts:22-23）
    expect(q.volume).toBe(3_010_000);
    // 五档深度两侧都是手，不换算
    expect(q.bids[0]?.[1]).toBe(2);
    expect(q.amount).toBe(3603201536);
    expect(q.bids).toEqual([[1202.03, 2]]);
    expect(q.asks).toEqual([[1203.38, 1]]);
    expect(q.ts).toBe(new Date(1783308373665).toISOString());
  });

  it("maps sz/bj markets to the right KATANAview suffix", () => {
    expect(
      mapTdxQuote({
        code: "000001",
        name: "平安银行",
        market: "sz",
        price: 10.4,
        prevClose: 10.29,
        open: 10.25,
        high: 10.5,
        low: 10.2,
        volume: 1,
      }).symbol,
    ).toBe("000001.SZ");
    expect(
      mapTdxQuote({
        code: "830799",
        name: "X",
        market: "bj",
        price: 5,
        prevClose: 5,
        open: 5,
        high: 5,
        low: 5,
        volume: 1,
      }).symbol,
    ).toBe("830799.BJ");
  });

  it("drops zero/invalid depth levels", () => {
    const q = mapTdxQuote({
      code: "600519",
      name: "X",
      market: "sh",
      price: 1,
      prevClose: 1,
      open: 1,
      high: 1,
      low: 1,
      volume: 1,
      bids: [
        { price: "1202.03", volume: 2 },
        { price: "0", volume: 0 },
      ],
      asks: [],
    });
    expect(q.bids).toEqual([[1202.03, 2]]);
    expect(q.asks).toEqual([]);
  });

  it("BJ 五档在上游已是股，映射时除回手（SH/SZ 不动）", () => {
    const base = {
      name: "X",
      price: 10,
      prevClose: 10,
      open: 10,
      high: 10,
      low: 10,
      volume: 5,
    };
    const bj = mapTdxQuote({
      ...base,
      code: "830799",
      market: "BJ",
      bids: [{ price: "9.99", volume: 1200 }],
      asks: [{ price: "10.01", volume: 300 }],
    });
    expect(bj.bids).toEqual([[9.99, 12]]);
    expect(bj.asks).toEqual([[10.01, 3]]);
    const sz = mapTdxQuote({
      ...base,
      code: "000001",
      market: "SZ",
      bids: [{ price: "9.99", volume: 1200 }],
      asks: [{ price: "10.01", volume: 300 }],
    });
    expect(sz.bids).toEqual([[9.99, 1200]]);
    expect(sz.asks).toEqual([[10.01, 300]]);
    // BJ 标量 volume 上游已是股（bj_code.rs:38-40 hqcjsl 成交量(股)），不得再 ×100；SH/SZ 是手 → ×100
    expect(bj.volume).toBe(5);
    expect(sz.volume).toBe(500);
  });
});

describe("tdx-serve v2 信封解码", () => {
  // `/universes/CN_Equity_A` 与被测端点是两次不同的 fetch，故按 URL 分派：
  // 股票池默认放行本文件用到的全部行（含大写/小写 market），让各用例只关注自己那个断言。
  const UNIVERSE_ALL = ["000001.SZ", "000002.SZ", "600519.SH", "244668.SH"];
  const SCHEMA_BY_PATH: Record<string, string> = {
    "/quote": "tdx-serve.quote.v1",
    "/allquotes": "tdx-serve.allquotes.v1",
    "/trade": "tdx-serve.trade.v1",
  };
  const stub = (body: unknown, ok = true, status = 200, universe = UNIVERSE_ALL) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).includes("/universes/CN_Equity_A")
          ? {
              ok: true,
              status: 200,
              json: async () => ({
                ok: true,
                version: 2,
                schema: "tdx-serve.universe-detail.v1",
                symbol_count: universe.length,
                symbols: universe,
              }),
            }
          : {
              ok,
              status,
              json: async () => {
                const payload = await Promise.resolve(body);
                // 各端点的行 schema 名不同，按被测 URL 补正，避免用例都写成 quote.v1 被 gate 拦。
                const schema =
                  Object.entries(SCHEMA_BY_PATH).find(([path]) =>
                    String(url).includes(path),
                  )?.[1] ?? "tdx-serve.quote.v1";
                return payload !== null && typeof payload === "object" && "schema" in payload
                  ? { ...payload, schema }
                  : payload;
              },
            },
      ),
    );
  };
  const quoteRow = {
    code: "000001",
    name: "平安银行",
    market: "sz",
    price: "11.85",
    prevClose: "11.7",
    open: "11.68",
    high: "11.86",
    low: "11.66",
    volume: 86_763_222,
    amount: "1022543914.24",
  };
  const envelope = (items: unknown, extra: Record<string, unknown> = {}) => ({
    ok: true,
    version: 2,
    schema: "tdx-serve.quote.v1",
    freshness: "delayed",
    count: Array.isArray(items) ? items.length : 0,
    items,
    ...extra,
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("从 /quote 信封的 items 取报价，而不是把信封当数组", async () => {
    stub(envelope([quoteRow]));
    const quotes = await fetchTdxQuotes(["000001.SZ"]);
    expect(quotes).toHaveLength(1);
    expect(quotes[0]?.symbol).toBe("000001.SZ");
    expect(quotes[0]?.price).toBe(11.85);
  });

  it("从 /allquotes 信封取全市场并滤掉零价位", async () => {
    stub(envelope([quoteRow, { ...quoteRow, code: "000002", price: "0" }]));
    const quotes = await fetchTdxAllQuotes();
    expect(quotes.map((q) => q.symbol)).toEqual(["000001.SZ"]);
  });

  it("从 /trade 信封取逐笔并保留主动方", async () => {
    stub(envelope([{ time: "14:43", price: "11.83", volume: 7, direction: -1 }]));
    const ticks = await fetchTdxTrades("000001.SZ");
    expect(ticks).toEqual([{ time: "14:43", price: 11.83, volume: 7, direction: -1 }]);
  });

  it("items 为空数组是「上游为空」，返回空集不抛错", async () => {
    stub(envelope([]));
    await expect(fetchTdxAllQuotes()).resolves.toEqual([]);
  });

  it("ok 不为 true 是契约违约，抛错而不是当成空市场", async () => {
    stub({ ...envelope([]), ok: false });
    await expect(fetchTdxAllQuotes()).rejects.toThrow("ok 不为 true");
  });

  it("信封缺 items 抛错", async () => {
    stub({ ok: true, version: 2, schema: "tdx-serve.allquotes.v1", count: 0 });
    await expect(fetchTdxAllQuotes()).rejects.toThrow("缺少 items 数组");
  });

  it("items 非数组抛错", async () => {
    stub(envelope({ "000001": quoteRow }));
    await expect(fetchTdxQuotes(["000001.SZ"])).rejects.toThrow("缺少 items 数组");
  });

  it("非 2xx 抛错并带状态码", async () => {
    stub(envelope([]), false, 502);
    await expect(fetchTdxTrades("000001.SZ")).rejects.toThrow("tdx trade 502");
  });

  it("v2 的大写 market 也映射出正确后缀与交易所名（回归：曾退化成裸 6 位代码）", async () => {
    stub(
      envelope([
        { ...quoteRow, code: "600519", market: "SH" },
        { ...quoteRow, market: "SZ" },
      ]),
    );
    const quotes = await fetchTdxAllQuotes();
    expect(quotes.map((q) => q.symbol)).toEqual(["600519.SS", "000001.SZ"]);
    expect(quotes.map((q) => q.market)).toEqual(["SSE", "SZSE"]);
  });

  it("allquotes 的 volume 也从手换算成股", async () => {
    stub(envelope([{ ...quoteRow, market: "SZ", volume: 867_632 }]));
    const quotes = await fetchTdxAllQuotes();
    expect(quotes[0]?.volume).toBe(86_763_200);
  });

  it("按上游股票池过滤 allquotes，并用 code+market 复合键避免跨市场撞号", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(String(url));
        if (String(url).includes("/universes/CN_Equity_A")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              version: 2,
              schema: "tdx-serve.universe-detail.v1",
              symbol_count: 1,
              symbols: ["000001.SZ"],
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ...envelope([
              { ...quoteRow, code: "000001", market: "SZ" },
              { ...quoteRow, code: "000001", market: "SH", name: "非股票池成员" },
              { ...quoteRow, code: "244668", market: "SH", name: "26兴城04" },
            ]),
            schema: "tdx-serve.allquotes.v1",
          }),
        };
      }),
    );
    const quotes = await fetchTdxAllQuotes();
    expect(quotes.map((q) => q.symbol)).toEqual(["000001.SZ"]);
    expect(quotes[0]?.name).toBe("平安银行");
    expect(calls.some((u) => u.includes("/universes/CN_Equity_A"))).toBe(true);
  });

  it("股票池信封缺 symbols 数组时 fail closed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, version: 2, schema: "tdx-serve.universe-detail.v1" }),
      })),
    );
    await expect(fetchTdxAllQuotes()).rejects.toThrow("缺少 symbols 数组");
  });

  it("股票池 symbols 含非法成员时 fail closed，不退化成空市场", async () => {
    stub(envelope([{ ...quoteRow, market: "SZ" }]), true, 200, ["000001.SZ", "NOT-A-SYMBOL"]);
    await expect(fetchTdxAllQuotes()).rejects.toThrow("成员形状非法");
  });

  it("股票池 symbols 含非字符串成员时 fail closed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).includes("/universes/CN_Equity_A")
          ? {
              ok: true,
              status: 200,
              json: async () => ({
                ok: true,
                version: 2,
                schema: "tdx-serve.universe-detail.v1",
                symbols: [{}],
              }),
            }
          : { ok: true, status: 200, json: async () => envelope([]) },
      ),
    );
    await expect(fetchTdxAllQuotes()).rejects.toThrow("含非字符串成员");
  });
  it("信封版本不是 2 时抛错（上游 bump v3 不得被当 v2 静默消费）", async () => {
    stub(envelope([quoteRow], { version: 3 }));
    await expect(fetchTdxQuotes(["000001.SZ"])).rejects.toThrow("信封版本不支持");
  });

  it("信封缺 version 时抛错", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, schema: "tdx-serve.quote.v1", items: [quoteRow] }),
      })),
    );
    await expect(fetchTdxQuotes(["000001.SZ"])).rejects.toThrow(
      "信封版本不支持：期望 2，实际 缺失",
    );
  });

  it("端点行 schema 换名时抛错，而不是按旧形状硬读", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          version: 2,
          schema: "tdx-serve.quote.v2",
          items: [quoteRow],
        }),
      })),
    );
    await expect(fetchTdxQuotes(["000001.SZ"])).rejects.toThrow("行 schema 不符");
  });

  it("股票池信封 schema 换名时也抛错", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).includes("/universes/CN_Equity_A")
          ? {
              ok: true,
              status: 200,
              json: async () => ({
                ok: true,
                version: 2,
                schema: "tdx-serve.universe-detail.v2",
                symbols: [],
              }),
            }
          : { ok: true, status: 200, json: async () => envelope([]) },
      ),
    );
    await expect(fetchTdxAllQuotes()).rejects.toThrow("行 schema 不符");
  });

  it("端点信封缺 schema 也抛错（fail closed，不放行未声明）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, version: 2, items: [quoteRow] }),
      })),
    );
    await expect(fetchTdxQuotes(["000001.SZ"])).rejects.toThrow(
      "行 schema 不符：期望 tdx-serve.quote.v1，实际 缺失",
    );
  });

  it("股票池信封缺 schema 也抛错", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).includes("/universes/CN_Equity_A")
          ? {
              ok: true,
              status: 200,
              json: async () => ({ ok: true, version: 2, symbols: ["000001.SZ"] }),
            }
          : { ok: true, status: 200, json: async () => envelope([]) },
      ),
    );
    await expect(fetchTdxAllQuotes()).rejects.toThrow(
      "行 schema 不符：期望 tdx-serve.universe-detail.v1，实际 缺失",
    );
  });
});
