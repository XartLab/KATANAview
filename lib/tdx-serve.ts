// tdxcli-rs serve（常驻 TDX→HTTP 服务，默认 127.0.0.1:7788）的映射层。
// 把 serve 的 /quote 响应映射成 KATANAview 的 LiveQuote，供 /api/aquote 作为 A股主源
// （新浪为兜底源）。TDX 相比新浪多给全市场 5500+ 只 + 真逐笔（/trade），报价字段
// price/prevClose/OHLC 已与新浪交叉核对一致。
//
// ⚠️ 已知：tdx-net 的五档盘口解析存在乱序 bug（bids/asks 价位打乱，SH/SZ 均中招），
// 故本层映射深度但报价路径（P2）不消费深度；真 DOM 五档（P4）须先修 tdx-net wire 解析。

import type { DepthLevel, LiveQuote } from "./sina-quote";
import { parseTradeEventTime } from "./orderflow-data";
import type { Quote } from "./market-data";

const TDX_SERVE_URL =
  (globalThis as typeof globalThis & { process?: { env?: { TDX_SERVE_URL?: string } } }).process
    ?.env?.TDX_SERVE_URL ?? "http://127.0.0.1:7788";

type TdxLevel = { price: string | number; volume: number };
type TdxQuote = {
  code: string;
  name: string;
  market: "sh" | "sz" | "bj" | string;
  price: string | number;
  prevClose: string | number;
  open: string | number;
  high: string | number;
  low: string | number;
  volume: number;
  amount?: string | number;
  bids?: TdxLevel[];
  asks?: TdxLevel[];
  ts?: number;
};

function n(x: string | number | undefined): number {
  if (x === undefined) return 0;
  const v = typeof x === "number" ? x : Number(x);
  return Number.isFinite(v) ? v : 0;
}

// 单位换算：KATANAview 的 `LiveQuote.volume` / `Quote.volume` 是**股**（`lib/sina-quote.ts:22-23`
// 显式标注，新浪源亦按股给），而上游按市场分两种口径，必须在本适配边界统一：
//
// - SH/SZ：标量 `volume` 是**手**（`D:/projects/tdxcli-rs/docs/data-contract.md:76-79`
//   「成交量 手（K 线 volume 为 股）」）→ ×100 成股；五档 volume 也是手，与 `DepthLevel` 的
//   `[价, 手]` 契约一致，不动。
// - BJ：**上游两处都已是股** —— 标量 `volume` 来自 BSE 的 `hqcjsl 成交量(股)`
//   （`crates/tdx-net/src/bj_code.rs:38-40`），`crates/tdx-net/src/pool/bse.rs:225`
//   原样拷 `row.volume`；五档在 `pool/bse.rs:214,242-253` 已被 `* 100` 换成股。
//   故 BJ 标量不换算，BJ 五档要除回手。
//
// 不统一的后果：涨跌宽度/热力图/筛选器对 volume 的比较与聚合会差 100 倍。
// 未实测声明：BJ 两条口径依据上游源码与字段注释，本机 allquotes 里 BJ 仅 2 只，未用真实 BJ 五档核对。
const TDX_LOTS_TO_SHARES = 100;

/** 标量 volume 到「股」的乘数：BJ 上游已是股 → 1；SH/SZ 是手 → 100。 */
function scalarVolumeToShares(market: string): number {
  return market.toLowerCase() === "bj" ? 1 : TDX_LOTS_TO_SHARES;
}

// tdx-serve v2 的 market 字段是大写（'SH'/'SZ'/'BJ'），旧版是小写；两者都要认，
// 否则后缀映射落空、symbol 退化成裸 6 位代码（如 '244668' 而非 '244668.SS'）。
function marketSuffix(market: string): string {
  const m = market.toLowerCase();
  return m === "sh" ? ".SS" : m === "sz" ? ".SZ" : m === "bj" ? ".BJ" : "";
}

// 深度单位有市场级例外：SH/SZ 的五档 volume 是**手**（与 `DepthLevel` 的 [价, 手] 一致，
// 见 lib/sina-quote.ts:25-28），但 BJ 在上游就已被换成**股**
// （`D:/projects/tdxcli-rs/crates/tdx-net/src/pool/bse.rs:214,242-246`：
// 「BSE bid/ask volumes are in lots (手, 100 shares each); convert to shares」，
// 且 `tdx-serve/src/state.rs` 原样拷进快照）。故 BJ 需除回 100，否则五档量放大 100 倍。
// 注意：本例外只覆盖深度；标量 volume 仍按 data-contract 的默认「手」处理。
// 尚未用真实 BJ 标的实测（本机 allquotes 里 BJ 仅 2 只），依据是上游源码与注释。
function mapLevels(levels: TdxLevel[] | undefined, market: string): DepthLevel[] {
  if (!levels) return [];
  const perLot = market.toLowerCase() === "bj" ? TDX_LOTS_TO_SHARES : 1;
  return levels
    .map((l): DepthLevel => [n(l.price), Math.round(n(l.volume) / perLot)])
    .filter((l) => l[0] > 0);
}

/** TDX serve 单条 → LiveQuote（symbol 用 KATANAview 格式 600519.SS）。 */
export function mapTdxQuote(q: TdxQuote): LiveQuote {
  return {
    symbol: q.code + marketSuffix(q.market),
    name: q.name ?? "",
    price: n(q.price),
    prevClose: n(q.prevClose),
    open: n(q.open),
    high: n(q.high),
    low: n(q.low),
    volume: n(q.volume) * scalarVolumeToShares(q.market),
    amount: n(q.amount),
    bids: mapLevels(q.bids, q.market),
    asks: mapLevels(q.asks, q.market),
    ts: q.ts ? new Date(q.ts).toISOString() : "",
  };
}

/** 本适配层支持的 tdx-serve 信封大版本。上游 bump 到 v3 时必须显式适配，不得当 v2 静默消费。 */
const SUPPORTED_ENVELOPE_VERSION = 2;

/** 各端点期望的行 schema；上游改 schema 名（哪怕 version 未变）也要显式适配。 */
const EXPECTED_SCHEMA: Record<string, string> = {
  "/quote": "tdx-serve.quote.v1",
  "/allquotes": "tdx-serve.allquotes.v1",
  "/trade": "tdx-serve.trade.v1",
  "/universes/CN_Equity_A": "tdx-serve.universe-detail.v1",
};

/**
 * tdx-serve v2 的扁平信封：
 * `{ ok, version, schema, source, as_of, freshness, partial, warnings, count, items }`。
 *
 * **按契约演进 gate**：`version` 不等于支持版本、或 `schema` 与该端点期望不符，一律抛错——
 * 本次故障就是上游从裸数组演进到 v2 信封而消费端无感知造成的，不能让 v3 或换名的行 schema
 * 重演一次静默误读。
 *
 * **empty 与 error 必须可区分**：只有 `items: []` 才是「上游为空」；信封缺 `items`、
 * `items` 非数组、或 `ok !== true`，都是契约违约，抛错让调用方判 error（`/api/aquote`
 * 据此回落新浪，`/api/amarket` 据此报 UNAVAILABLE），不能静默当成空市场。
 */
function assertEnvelope(payload: unknown, endpoint: string): Record<string, unknown> {
  if (payload === null || typeof payload !== "object") {
    throw new Error(`tdx serve ${endpoint} 响应不是对象`);
  }
  if (!("ok" in payload) || payload.ok !== true) {
    throw new Error(`tdx serve ${endpoint} 信封 ok 不为 true`);
  }
  if (!("version" in payload) || payload.version !== SUPPORTED_ENVELOPE_VERSION) {
    const got = "version" in payload ? String(payload.version) : "缺失";
    throw new Error(
      `tdx serve ${endpoint} 信封版本不支持：期望 ${SUPPORTED_ENVELOPE_VERSION}，实际 ${got}`,
    );
  }
  const expected = EXPECTED_SCHEMA[endpoint];
  if (expected !== undefined) {
    // 缺 schema 也算违约：fail closed，不允许「没声明就放行」。
    const got = "schema" in payload ? String(payload.schema) : "缺失";
    if (got !== expected) {
      throw new Error(`tdx serve ${endpoint} 行 schema 不符：期望 ${expected}，实际 ${got}`);
    }
  }
  return payload as Record<string, unknown>;
}

function envelopeItems(payload: unknown, endpoint: string): unknown[] {
  const envelope = assertEnvelope(payload, endpoint);
  if (!Array.isArray(envelope.items)) {
    throw new Error(`tdx serve ${endpoint} 信封缺少 items 数组`);
  }
  return envelope.items;
}

/**
 * 向 tdxcli-rs serve 拉一批报价。symbols 用 KATANAview 格式（600519.SS），
 * 转成 TDX code（去后缀）传给 serve 的 /quote?codes=。serve 不可达/超时/契约违约抛错，
 * 由调用方（/api/aquote）回落新浪。
 */
export async function fetchTdxQuotes(symbols: string[]): Promise<LiveQuote[]> {
  const codes = symbols
    .map((s) => s.replace(/\.(SS|SZ|BJ)$/i, ""))
    .filter((c) => /^\d{6}$/.test(c));
  if (codes.length === 0) return [];
  const res = await fetch(`${TDX_SERVE_URL}/quote?codes=${codes.join(",")}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`tdx serve ${res.status}`);
  const items = envelopeItems(await res.json(), "/quote") as TdxQuote[];
  return items.map(mapTdxQuote);
}

function marketName(market: string): string {
  const m = market.toLowerCase();
  return m === "sh" ? "SSE" : m === "sz" ? "SZSE" : m === "bj" ? "BSE" : market;
}

/** 全市场/报价板用 Quote：保留真实成交额，供 A 股行情摘要展示。 */
export function mapTdxToQuote(q: TdxQuote): Quote {
  return {
    symbol: q.code + marketSuffix(q.market),
    name: q.name ?? "",
    market: marketName(q.market),
    price: n(q.price),
    prevClose: n(q.prevClose),
    open: n(q.open),
    high: n(q.high),
    low: n(q.low),
    volume: n(q.volume) * scalarVolumeToShares(q.market),
    amount: n(q.amount),
    universe: "cn",
  };
}

/** allquotes 行与 universe symbol 的统一比对键：`600000.SH`。
 *  裸 6 位代码会跨市场撞号——实测 `000001` 在 SZ（平安银行）与 SH 同时存在，而只有 `000001.SZ`
 *  在 `CN_Equity_A` 池内（SH 那条的品种类型未核实，只知非股票池成员），故必须带市场后缀比对。 */
function equityKey(code: string, market: string): string {
  return `${code}.${market.toUpperCase()}`;
}

const EQUITY_SYMBOL_RE = /^\d{6}\.(SH|SZ|BJ)$/;

/**
 * A 股股票池：serve `/universes/CN_Equity_A`。股票口径的权威分类器在上游
 * （tdx-serve 的 `looks_like_equity`），本层只消费其 `symbols`，**不在 KATANAview 侧
 * 复制代码段位规则**，避免跨仓分类漂移。
 *
 * 该端点的载荷键是 `symbols`（不是 `items`），故只共用 `assertEnvelope` 的 ok/version/schema gate，
 * 不复用 `envelopeItems`；同样 fail closed。
 */
async function fetchTdxEquityUniverse(): Promise<Set<string>> {
  const res = await fetch(`${TDX_SERVE_URL}/universes/CN_Equity_A`, {
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`tdx universe ${res.status}`);
  const envelope = assertEnvelope(await res.json(), "/universes/CN_Equity_A");
  if (!Array.isArray(envelope.symbols)) {
    throw new Error("tdx serve /universes/CN_Equity_A 信封缺少 symbols 数组");
  }
  // 上游给 `600000.SH`；逐条校验形状，避免非法成员被 String() 吞成空池 → 假「空市场」。
  const symbols = envelope.symbols.map((s) => {
    if (typeof s !== "string")
      throw new Error("tdx serve /universes/CN_Equity_A symbols 含非字符串成员");
    const upper = s.toUpperCase();
    if (!EQUITY_SYMBOL_RE.test(upper)) {
      throw new Error(`tdx serve /universes/CN_Equity_A symbols 成员形状非法：${s}`);
    }
    return upper;
  });
  return new Set(symbols);
}

/**
 * 全市场快照：serve `/allquotes`（52000+ 条，含债券/基金）按上游股票池过滤成 A 股股票
 * （~5200 只）。serve 不可达或契约违约抛错。
 */
export async function fetchTdxAllQuotes(): Promise<Quote[]> {
  const [res, equity] = await Promise.all([
    fetch(`${TDX_SERVE_URL}/allquotes`, { cache: "no-store", signal: AbortSignal.timeout(12000) }),
    fetchTdxEquityUniverse(),
  ]);
  if (!res.ok) throw new Error(`tdx allquotes ${res.status}`);
  const items = envelopeItems(await res.json(), "/allquotes") as TdxQuote[];
  return items
    .filter((q) => equity.has(equityKey(q.code, q.market)))
    .map(mapTdxToQuote)
    .filter((q) => q.price > 0);
}
export type TdxTick = {
  time: string;
  eventTime?: number;
  price: number;
  volume: number;
  direction: number;
};

/** 逐笔成交：serve /trade?code= → tick[]（最近~300 笔，direction 1买/-1卖/0中性）。 */
export async function fetchTdxTrades(symbol: string): Promise<TdxTick[]> {
  const code = symbol.replace(/\.(SS|SZ|BJ)$/i, "");
  if (!/^\d{6}$/.test(code)) return [];
  const res = await fetch(`${TDX_SERVE_URL}/trade?code=${code}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`tdx trade ${res.status}`);
  const items = envelopeItems(await res.json(), "/trade") as Array<Record<string, unknown>>;
  return items.map((t) => {
    const eventTime = parseTradeEventTime(t.eventTime ?? t.timestamp ?? t.ts ?? t.time);
    return {
      time: String(t.time ?? ""),
      ...(eventTime === undefined ? {} : { eventTime }),
      price: n(t.price as string | number),
      volume: Math.round(n(t.volume as string | number)),
      direction: Math.trunc(n(t.direction as string | number)),
    };
  });
}

/** serve 健康探测（/health）；不可达返回 null，供 /api/aquote 决定是否回落新浪。 */
export async function tdxServeHealth(): Promise<{
  ok: boolean;
  universe_size: number;
  market_open: boolean;
} | null> {
  try {
    const res = await fetch(`${TDX_SERVE_URL}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return null;
    return (await res.json()) as { ok: boolean; universe_size: number; market_open: boolean };
  } catch {
    return null;
  }
}
