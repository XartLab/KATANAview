"use client";

// DOM Ladder（Smart DOM / DOM Trader 专业化，issue #12）
// 对标 docs/ux/atas-capture/dom-ladder.md。P0/P1 只做 fixture 回放 UI + 结构预留，
// 不接真实成交——所有价位点击/撤单/Flatten/Reverse/CancelAll 一律先过应用唯一的
// Execution Gateway，再由 lib/risk-gate.ts 判定；交易默认锁定，100% REJECTED，0 条真实网络请求。
//
// 数据源铁律：支持的 Binance Crypto 品种走 useBinanceL2 的真实 bids/asks；
// A 股实盘走 live-source 五档；只有其它演示品种订阅 kd-feed 'dom' lane。
// 真实行情连接中/失败/不支持时保持显式状态和空数据，绝不回退到 fixture DOM。
//
// 涨跌色铁律：全文件只用 --term-up/--term-down（含 value-up/value-down 既有 class 与
// dom-cell-ask/dom-cell-bid 既有 class），不硬编码任何十六进制/rgb 色值。

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { fmtPrice, ALL_QUOTES, type Quote } from "@/lib/market-data";
import {
  alignToTick,
  inferTick,
  seedProfile,
  seedDomLevels,
  type DomLevel,
} from "@/lib/orderflow-data";
import { subscribeLane, fixtureNow, type DomFrame, type TapeFrame } from "@/lib/kd-feed";
import { DomHistory } from "@/lib/dom-history";
import { computeDomSignals, DOM_SIGNAL_DEFAULTS, type DomSignals } from "@/lib/dom-signals";
import { getLiveQuote, getLiveQuoteSource, isLivePolling } from "@/lib/live-source";
import {
  buildLiveDomRows,
  isAShareSymbol,
  livePriceKey,
  type LiveDomBook,
} from "@/lib/dom-live-book";
import { useBinanceL2 } from "@/lib/use-binance-l2";
import { TerminalStatus } from "../terminal-status";
import {
  DOM_COLUMN_DEFINITIONS,
  addDomColumn,
  defaultDomColumnConfig,
  removeDomColumn,
  reorderDomColumn,
  visibleDomColumnDefinitions,
  type DomColumnConfig,
  type DomColumnId,
} from "@/lib/dom-columns";
import {
  centerScrollDelta,
  DOM_COLUMNS_STORAGE_KEY,
  DOM_TRADER_MODES,
  domNotesStorageKey,
  filterFreshTrades,
  isFeedDisconnected,
  isLargeOrder,
  loadPersistedJson,
  savePersistedJson,
  type CurrentTradeEntry,
  type DomTraderMode,
  type MinimalStorage,
  type PnlDisplayMode,
} from "@/lib/dom-ladder";
import {
  requestConfirmToken,
  requiresConfirmToken,
  type OrderIntent,
  type OrderIntentKind,
  type RiskGateVerdict,
} from "@/lib/risk-gate";
import type { ExecutionGateway } from "@/lib/execution-gateway";
import { INTERACTION_TOKENS } from "@/lib/interactionTokens";
import { PanelShell } from "../panel-shell";
import { UnavailableControl } from "../primitives";
import { SettingsPopover, FieldSpecForm } from "../settings-drawer";
import type { PanelSpec, FieldSpec } from "@/lib/panel-spec";
import {
  VgpuDomBackgroundRenderer,
  type VgpuDomBackgroundRow,
} from "@/lib/vgpu-dom-background-renderer";

// 每侧档位数（ATAS 默认通常显示 15-20 档）
const LEVELS = 14;

// 断连判定阈值：超过 3 个 tick 周期（BASE_INTERVAL_MS=500）没收到新帧即视为 disconnected。
// v1 推断值——kd-feed 本身不产出 DISCONNECTED quality（只读文件，见 lib/dom-ladder.ts 注释）。
const DISCONNECTED_THRESHOLD_MS = 1600;

// 大单挂单量高亮阈值：复用 INTERACTION_TOKENS.visibility.largeTradeMinNotional（"大单"语义相近，
// 详见 lib/dom-ladder.ts isLargeOrder 注释——避免为 DOM 场景重新定义一个会漂移的数字）。
const LARGE_ORDER_THRESHOLD = INTERACTION_TOKENS.visibility.largeTradeMinNotional;

// fixture symbol 切换器候选列表（instrumentTicker「做」项）：3-5 个假 symbol，来自既有 ALL_QUOTES。
const FIXTURE_SYMBOL_CHOICES = ALL_QUOTES.slice(0, 5).map((q) => q.symbol);

type DomRow = {
  key: string;
  side: "ask" | "bid";
  price: number;
  ask: DomLevel;
  bid: DomLevel;
  profile: number;
  isBest: boolean;
};

type DomPanelConfig = {
  columns?: DomColumnConfig;
  mode?: DomTraderMode;
  autoCentre?: boolean;
  pnlDisplay?: PnlDisplayMode;
  notesEnabled?: boolean;
  /** Phase 2.1：DOM 信号行总开关（默认关；fixture 随机游走易误报） */
  signalsEnabled?: boolean;
};

// Phase 2.1 信号列 id 全集——用于判断"是否渲染信号条"（需配合 signalsEnabled 主开关）
const SIGNAL_COLUMN_IDS: DomColumnId[] = [
  "obi",
  "spoofing",
  "absorption",
  "walls",
  "gaps",
  "aggression",
  "domDelta",
];

// DOM 设置 schema：Columns tab 走自定义 checkbox+拖拽 UI（见 DomColumnsEditor），
// General tab 的三个标量项走通用 FieldSpecForm。非空 settings 是 panel-registry.tsx
// withSettingsProps() 判断"是否注入 config/onConfigChange prop"的唯一信号。
const DOM_GENERAL_SETTINGS: FieldSpec[] = [
  {
    key: "mode",
    label: "DOM Trader 模式",
    kind: "select",
    default: "onlyDom",
    options: DOM_TRADER_MODES.map((m) => ({ value: m.id, label: m.label })),
  },
  { key: "autoCentre", label: "自动居中（Auto Centre）", kind: "boolean", default: true },
  {
    key: "pnlDisplay",
    label: "盈亏显示单位",
    kind: "select",
    default: "ticks",
    options: [
      { value: "ticks", label: "跳动数（Ticks）" },
      { value: "cash", label: "金额（Cash）" },
      { value: "percent", label: "百分比（Percent）" },
    ],
  },
  // notes 不是 lib/dom-columns.ts 的 DomColumnId（该 schema 锁定 13 个 ATAS 列 id），
  // 按价位备注功能的显隐开关放在 General tab 标量设置里，不占用列显隐/排序系统。
  { key: "notesEnabled", label: "显示按价位备注列", kind: "boolean", default: false },
  // Phase 2.1：DOM 信号行主开关（默认关——fixture 随机游走信号易误报，见 lib/dom-signals.ts 文件头）。
  // 具体信号（OBI/Spoof/吸收/墙单/缺口/主动/Δ）的显隐走 Columns tab 的 7 个信号列。
  { key: "signalsEnabled", label: "DOM 信号行", kind: "boolean", default: false },
];

function fmtChg(n: number): string {
  if (n === 0) return "";
  return (n > 0 ? "+" : "") + n.toLocaleString("en-US");
}

function fmtK(n: number): string {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
  if (n >= 1000) return (n / 1000).toFixed(0) + "K";
  return String(n);
}

// Phase 2.1 信号条格式化：带符号百分比 / 带符号整数（无硬编码色值，正负色由调用方用 value-up/down 决定）
function fmtPct(ratio: number): string {
  const pct = Math.round(ratio * 100);
  return `${pct > 0 ? "+" : ""}${pct}%`;
}

function fmtSigned(n: number): string {
  if (n === 0) return "0";
  return `${n > 0 ? "+" : ""}${n.toLocaleString("en-US")}`;
}

function readColumnConfig(config: Record<string, unknown> | undefined): DomColumnConfig {
  const c = (config as DomPanelConfig | undefined)?.columns;
  // Phase 2.1：老持久化 config 缺 7 个信号列 id 时补齐到 order（出厂排序追加在末尾），
  // 让升级前已保存过列配置的会话在 Columns tab 也能看到并勾选信号列。
  const normalize = (raw: DomColumnConfig): DomColumnConfig => {
    const known = Object.keys(DOM_COLUMN_DEFINITIONS) as DomColumnId[];
    const order = [...raw.order];
    for (const id of known) if (!order.includes(id)) order.push(id);
    if (order.length === raw.order.length) return raw;
    return { ...raw, order };
  };
  if (c && Array.isArray(c.visible) && Array.isArray(c.order)) return normalize(c);
  // 面板级 config 没有列配置时，回落到 localStorage（跨刷新持久化，验收标准 9），
  // 再回落到出厂默认（defaultDomColumnConfig）
  if (typeof window !== "undefined") {
    const persisted = loadPersistedJson<DomColumnConfig>(
      window.localStorage,
      DOM_COLUMNS_STORAGE_KEY,
    );
    if (persisted) return normalize(persisted);
  }
  return defaultDomColumnConfig();
}

export function OrderBookPanel({
  quote,
  executionGateway,
  onClose,
  config,
  onConfigChange,
}: {
  quote: Quote;
  executionGateway: ExecutionGateway;
  onClose?: () => void;
  /** DOM 列配置 + DOM Trader mode/autoCentre/pnlDisplay（issue #12），随 PanelInstance.config 持久化 */
  config?: Record<string, unknown>;
  onConfigChange?: (next: Record<string, unknown>) => void;
}) {
  // instrumentTicker「做」：本面板可本地切换 fixture symbol，不依赖全局联动组——
  // 初始锚定 quoteBound 传入的 quote，切换后完全接管，直到面板被移除或用户再次切换。
  const [activeSymbol, setActiveSymbol] = useState(quote.symbol);
  const activeQuote = useMemo(
    () => ALL_QUOTES.find((q) => q.symbol === activeSymbol) ?? quote,
    [activeSymbol, quote],
  );
  const binanceL2 = useBinanceL2(activeSymbol, 20);
  // A crypto quote is a real-source surface even while Binance is connecting,
  // failed, or unsupported. This keeps every non-LIVE state empty instead of
  // allowing the fixture DOM lane to leak into a real-data panel.
  const isBinanceCrypto = activeQuote.universe === "crypto" || binanceL2.binanceSymbol !== null;
  const cryptoL2Live = isBinanceCrypto && binanceL2.status === "LIVE" && binanceL2.live;
  const cryptoL2StatusLabel =
    binanceL2.status === "EMPTY" && binanceL2.reason === "connecting"
      ? "CONNECTING"
      : binanceL2.status;
  useEffect(() => {
    queueMicrotask(() => setActiveSymbol(quote.symbol));
  }, [quote.symbol]);

  const tick = inferTick(activeQuote.price);
  const decimals = tick < 0.01 ? 3 : tick < 1 ? 2 : 0;

  const [askLevels, setAskLevels] = useState<DomLevel[]>(() =>
    seedDomLevels(activeSymbol + ":ask", LEVELS),
  );
  const [bidLevels, setBidLevels] = useState<DomLevel[]>(() =>
    seedDomLevels(activeSymbol + ":bid", LEVELS),
  );
  const profile = useMemo(() => seedProfile(activeSymbol, LEVELS * 2), [activeSymbol]);
  const [lastTrade, setLastTrade] = useState<{ price: number; side: "buy" | "sell" } | null>(null);
  const [midAnchor, setMidAnchor] = useState<number | null>(null);
  const [lastFrameAtMs, setLastFrameAtMs] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => fixtureNow());
  const symRef = useRef(activeSymbol);

  // ---- Phase 2.1 DOM 信号数据面：有界环形历史（外部 store）+ 会话累计 Δ ----
  // DomHistory 是可变的（有界环），用 useSyncExternalStore 把"版本号"作为快照暴露给渲染：
  // 每次喂帧/清空都 notify() 递增版本并通知订阅者，useMemo 依版本号重算信号。
  // 这样既不直接 setState（满足 react-hooks/set-state-in-effect），也不在渲染期读 ref
  // （满足 react-hooks/refs）。数据源按 evidence-chain 铁律：fixture 走 dom/tape lane，
  // 实盘 Binance 走 L2、A 股走 liveBook。
  const historyStore = useState(() => {
    const history = new DomHistory();
    let version = 0;
    const listeners = new Set<() => void>();
    const notify = () => {
      version += 1;
      for (const l of listeners) l();
    };
    return {
      history,
      getVersion: () => version,
      subscribe: (cb: () => void) => {
        listeners.add(cb);
        return () => {
          listeners.delete(cb);
        };
      },
      pushLevel: (price: number, bid: number, ask: number, ts?: number) => {
        history.pushLevel(price, bid, ask, ts);
        notify();
      },
      pushPrint: (price: number, size: number, side: "buy" | "sell", ts?: number) => {
        history.pushPrint(price, size, side, ts);
        notify();
      },
      clear: () => {
        history.clear();
        notify();
      },
    };
  })[0];
  const historyTick = useSyncExternalStore(
    historyStore.subscribe,
    historyStore.getVersion,
    historyStore.getVersion,
  );
  const [sessionDelta, setSessionDelta] = useState(0);

  // Buy/Sell Current Trades 自清空缓冲（验收标准 8：精确 2.5s 窗口，见 lib/dom-ladder.ts）
  const [buyTrades, setBuyTrades] = useState<CurrentTradeEntry[]>([]);
  const [sellTrades, setSellTrades] = useState<CurrentTradeEntry[]>([]);

  // 切换标的时重置到确定性首帧（SSR-safe），随后由 kd-feed 'dom' lane 接管跳动。
  // Phase 2.1：信号历史同样清空（会话累计 Δ 归零、ring 清空、触发重算）。
  useEffect(() => {
    if (symRef.current !== activeSymbol) {
      symRef.current = activeSymbol;
      setAskLevels(seedDomLevels(activeSymbol + ":ask", LEVELS));
      setBidLevels(seedDomLevels(activeSymbol + ":bid", LEVELS));
      setLastTrade(null);
      setMidAnchor(null);
      setBuyTrades([]);
      setSellTrades([]);
      historyStore.clear(); // 清空信号历史 + notify 触发重算
      setSessionDelta(0);
    }
  }, [activeSymbol, historyStore]);

  // 订阅 kd-feed 'dom' lane：单一主时钟推进挂单量 + 最新成交高亮 + 价格锚点。
  // 受支持的 Binance Crypto 走独立真实 L2，不能同时订阅或消费 fixture DOM。
  const isLiveEligible = isAShareSymbol(activeSymbol);
  const liveActive = isLiveEligible && isLivePolling();
  useEffect(() => {
    if (isBinanceCrypto) return;
    const unsub = subscribeLane(activeSymbol, "dom", (frame) => {
      const f = frame as DomFrame;
      setAskLevels(f.askLevels);
      setBidLevels(f.bidLevels);
      setMidAnchor(f.mid);
      const now = fixtureNow();
      setLastFrameAtMs(now);
      setNowTick(now);
      // Phase 2.1：fixture DOM 快照 → 信号历史（价格用与渲染行一致的 tick 网格，见 rows useMemo）。
      // A 股实盘态（liveActive）下真实五档走 liveBook 喂信号历史，fixture DOM 不得混入（evidence-chain）。
      if (!liveActive) {
        const base = alignToTick(f.mid, tick);
        for (let i = 0; i < f.askLevels.length; i++) {
          historyStore.pushLevel(round2(base + tick * (i + 1), decimals), 0, f.askLevels[i].size);
        }
        for (let i = 0; i < f.bidLevels.length; i++) {
          historyStore.pushLevel(round2(base - tick * i, decimals), f.bidLevels[i].size, 0);
        }
      }
      const buy = Math.random() < 0.5;
      const price = buy ? f.mid + f.spread : f.mid;
      setLastTrade({ price, side: buy ? "buy" : "sell" });
      const qty = 1 + Math.floor(Math.random() * 40);
      const entry: CurrentTradeEntry = { price, qty, side: buy ? "buy" : "sell", atMs: now };
      if (buy) setBuyTrades((prev) => [...filterFreshTrades(prev, now), entry]);
      else setSellTrades((prev) => [...filterFreshTrades(prev, now), entry]);
    });
    return unsub;
    // tick/decimals 对同一标的恒定（inferTick 只随价格量级变化），随 activeSymbol 重订阅即可，
    // 不必把它们放进 deps——否则价格每次跳动都会销毁重建订阅。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSymbol, isBinanceCrypto, liveActive]);

  // 自清空的独立驱动：即便 kd-feed 暂停跳动（断连场景），过期条目仍要在 UI 上按真实时钟清空——
  // 用一个轻量 interval 只做"重新求值 nowTick 触发重渲染"，不产生新数据、不订阅额外 lane。
  useEffect(() => {
    const id = setInterval(() => setNowTick(fixtureNow()), 250);
    return () => clearInterval(id);
  }, []);

  const freshBuyTrades = useMemo(() => filterFreshTrades(buyTrades, nowTick), [buyTrades, nowTick]);
  const freshSellTrades = useMemo(
    () => filterFreshTrades(sellTrades, nowTick),
    [sellTrades, nowTick],
  );

  /* ---------- P4：实盘态 A 股显式逐档定价（绕开 fixture 索引定价的稀疏盘口错位 bug） ----------
   * 触发条件：isLivePolling()（用户在报价板开了 LIVE）且 activeSymbol 是 A 股（.SS/.SZ/.BJ）。
   * 数据源：lib/live-source.ts getLiveQuote()（已修复的 TDX 五档解析，买价严格降序/卖价严格升序），
   * 只读消费，不在本文件重新排序/推导 tick——buildLiveDomRows 的排序只是防御性兜底。
   * 轮询节奏对齐 live-source 的 3s/30s（盘中/盘外），用独立 interval 读最新快照，
   * 不订阅 kd-feed 'dom' lane（那条 lane 是 fixture 主时钟，实盘态下与本路径互斥渲染）。 */
  const [liveQuoteTick, setLiveQuoteTick] = useState(0);
  useEffect(() => {
    if (!isLiveEligible) return;
    const id = setInterval(() => setLiveQuoteTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [isLiveEligible]);

  const liveQuote = useMemo(() => {
    if (!liveActive) return null;
    return getLiveQuote(activeSymbol);
    // liveQuoteTick 只用于驱动重新读取 getLiveQuote() 的最新快照，其本身值不参与计算
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveActive, activeSymbol, liveQuoteTick]);

  const liveBook: LiveDomBook | null = useMemo(() => {
    if (!liveQuote) return null;
    return buildLiveDomRows({ bids: liveQuote.bids, asks: liveQuote.asks });
  }, [liveQuote]);

  // liveQuote 存在即视为 LIVE；liveActive 但本轮暂无快照（首次轮询前/取数失败）视为 STALE。
  const liveDataStatus: "LIVE" | "STALE" | null = liveActive
    ? liveQuote
      ? "LIVE"
      : "STALE"
    : null;

  /* ---------- Phase 2.1 数据喂送（全部证据链诚实：fixture 数据绝不进入实盘面板） ----------
   * - fixture 品种：dom lane → 挂单快照历史；tape lane → 逐笔成交历史（OBI/walls/gaps/spoof
   *   需要簿；absorption/aggression/Δ 需要 prints）
   * - 实盘 Binance：useBinanceL2 快照 → 挂单历史；该面板无 aggTrades 源，prints 诚实留空，
   *   吸收/主动/Δ 保持中性，簿类信号照常工作
   * - A 股实盘：liveBook 五档 → 挂单历史（prints 同样留空） */
  useEffect(() => {
    if (isBinanceCrypto || liveActive) return;
    const unsub = subscribeLane(activeSymbol, "tape", (frame) => {
      const f = frame as TapeFrame;
      if (!f.prints || f.prints.length === 0) return;
      let delta = 0;
      for (const p of f.prints) {
        historyStore.pushPrint(p.price, p.size, p.side);
        delta += p.side === "buy" ? p.size : -p.size;
      }
      setSessionDelta((d) => d + delta);
    });
    return unsub;
  }, [activeSymbol, isBinanceCrypto, liveActive, historyStore]);

  useEffect(() => {
    if (!isBinanceCrypto || !cryptoL2Live) return;
    for (const [price, size] of binanceL2.bids) historyStore.pushLevel(price, size, 0);
    for (const [price, size] of binanceL2.asks) historyStore.pushLevel(price, 0, size);
  }, [binanceL2.bids, binanceL2.asks, cryptoL2Live, isBinanceCrypto, historyStore]);

  useEffect(() => {
    if (!liveActive || !liveBook) return;
    for (const r of liveBook.bidRows) historyStore.pushLevel(r.price, r.lots, 0);
    for (const r of liveBook.askRows) historyStore.pushLevel(r.price, 0, r.lots);
  }, [liveActive, liveBook, historyStore]);

  // Binance crypto 走独立 L2（见 313 行 isBinanceCrypto 分支跳过 kd-feed 订阅），
  // lastFrameAtMs 永远不会被喂值；断连状态必须读 binanceL2.status，不能沿用 kd-feed 心跳判据
  // （否则真机截图复现：顶部徽章显示 LIVE connected，阶梯却常驻"已断连"遮罩）。
  const disconnected = isBinanceCrypto
    ? !cryptoL2Live
    : isFeedDisconnected(lastFrameAtMs, nowTick, DISCONNECTED_THRESHOLD_MS);

  /* ---------- 列配置：显隐 + 顺序，localStorage 持久化（验收标准 9） ---------- */
  const [columnConfig, setColumnConfig] = useState<DomColumnConfig>(() => readColumnConfig(config));
  useEffect(() => {
    if (config?.columns) {
      queueMicrotask(() => setColumnConfig(config.columns as DomColumnConfig));
    }
    // 仅在外部 config 显式带 columns 时同步；面板自身发起的变更走 updateColumnConfig 直接 setState，
    // 不依赖这个 effect 回环（避免 onConfigChange 尚未把新 config 传回时又被这里覆盖）。
  }, [config?.columns]);

  const updateColumnConfig = useCallback(
    (next: DomColumnConfig) => {
      setColumnConfig(next);
      if (typeof window !== "undefined")
        savePersistedJson(window.localStorage, DOM_COLUMNS_STORAGE_KEY, next);
      onConfigChange?.({ ...(config ?? {}), columns: next });
    },
    [config, onConfigChange],
  );

  const mode = (config as DomPanelConfig | undefined)?.mode ?? "onlyDom";
  const autoCentre = (config as DomPanelConfig | undefined)?.autoCentre ?? true;
  const pnlDisplay = (config as DomPanelConfig | undefined)?.pnlDisplay ?? "ticks";
  const notesEnabled = Boolean(
    (config as Record<string, unknown> | undefined)?.notesEnabled ?? false,
  );
  const signalsEnabled = Boolean((config as DomPanelConfig | undefined)?.signalsEnabled ?? false);

  function updateGeneralSettings(next: Record<string, boolean | string | number>) {
    onConfigChange?.({ ...(config ?? {}), ...next });
  }

  const visibleColumns = useMemo(() => visibleDomColumnDefinitions(columnConfig), [columnConfig]);
  const isColumnVisible = useCallback(
    (id: DomColumnId) => visibleColumns.some((c) => c.id === id),
    [visibleColumns],
  );

  /* ---------- Phase 2.1 信号计算（历史纯函数，见 lib/dom-signals.ts） ----------
   * historyTick 是历史内容版本号（useSyncExternalStore 快照），每次喂帧/清空后变化，驱动重算；
   * historyStore.history 是 useState 初始化的稳定对象（非 ref），渲染期读取合法。 */
  const signals = useMemo<DomSignals>(
    () => computeDomSignals(tick, historyStore.history, DOM_SIGNAL_DEFAULTS),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [historyTick, tick],
  );
  const anySignalColumnVisible = useMemo(
    () => signalsEnabled && SIGNAL_COLUMN_IDS.some((id) => isColumnVisible(id)),
    [signalsEnabled, isColumnVisible],
  );

  /* ---------- 交易锁定态（产品红线：默认锁定，全部意图 100% REJECTED） ---------- */
  const gatewaySnapshot = useSyncExternalStore(
    executionGateway.subscribe,
    executionGateway.getSnapshot,
    executionGateway.getSnapshot,
  );
  const lock = gatewaySnapshot.lock;
  const [verdictToast, setVerdictToast] = useState<{ text: string; atMs: number } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    kind: "flatten" | "reverse" | "cancelAll";
    token: string;
  } | null>(null);

  const showVerdict = useCallback((v: RiskGateVerdict) => {
    setVerdictToast({ text: v.reason, atMs: fixtureNow() });
  }, []);

  const attemptIntent = useCallback(
    (
      kind: OrderIntentKind,
      extra: Pick<Partial<OrderIntent>, "price" | "side" | "confirmToken"> = {},
    ) => {
      const verdict = executionGateway.submit("dom", {
        kind,
        symbol: activeSymbol,
        qty: 1,
        ...extra,
      });
      showVerdict(verdict);
      return verdict;
    },
    [activeSymbol, executionGateway, showVerdict],
  );

  const handleDangerAction = useCallback(
    (kind: "flatten" | "reverse" | "cancelAll") => {
      if (!requiresConfirmToken(kind) || kind === "cancelAll") {
        if (pendingConfirm?.kind === kind) {
          attemptIntent(kind, { confirmToken: pendingConfirm.token });
          setPendingConfirm(null);
          return;
        }
        setPendingConfirm({
          kind,
          token: requestConfirmToken({ kind: kind as OrderIntentKind, symbol: activeSymbol }),
        });
        return;
      }
      if (pendingConfirm?.kind === kind) {
        attemptIntent(kind, { confirmToken: pendingConfirm.token });
        setPendingConfirm(null);
        return;
      }
      setPendingConfirm({ kind, token: requestConfirmToken({ kind, symbol: activeSymbol }) });
    },
    [activeSymbol, attemptIntent, pendingConfirm],
  );

  /* ---------- 快捷手数（fastVolumeInput「做」：纯视觉，不下单） ---------- */
  const [volume, setVolume] = useState<number>(1);

  const ladderRef = useRef<HTMLDivElement>(null);
  const domSurfaceRef = useRef<HTMLDivElement>(null);
  const domBackgroundCanvasRef = useRef<HTMLCanvasElement>(null);
  const domBackgroundRendererRef = useRef<VgpuDomBackgroundRenderer | null>(null);
  const [domGpuReady, setDomGpuReady] = useState(false);
  const [centerPulse, setCenterPulse] = useState(0);

  const performCentering = useCallback(() => {
    const container = ladderRef.current;
    if (!container) return;
    const bestRow = container.querySelector<HTMLElement>(".dom-row.is-best");
    if (!bestRow) return;
    const containerRect = container.getBoundingClientRect();
    const rowRect = bestRow.getBoundingClientRect();
    const delta = centerScrollDelta(
      { top: containerRect.top, height: containerRect.height },
      { top: rowRect.top, height: rowRect.height },
    );
    container.scrollTop += delta;
    setCenterPulse((p) => p + 1);
  }, []);

  // autoCentre 打开时，每次 mid 变化后重新居中（DOM Trader D 组 autoCentre 联动 center 行为）
  useEffect(() => {
    if (autoCentre) performCentering();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [midAnchor, autoCentre]);

  /* ---------- Context Menu（右键，交互枚举 #3） ---------- */
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  function openContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY });
  }
  function closeContextMenu() {
    setContextMenu(null);
  }

  /* ---------- 设置齿轮 + 抽屉 ---------- */
  const settingsBtnRef = useRef<HTMLButtonElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"columns" | "general" | "templates">("columns");

  /* ---------- Notes（按价位备注，localStorage，做「做」项，不同步后端） ---------- */
  const notesStorage: MinimalStorage | null =
    typeof window !== "undefined" ? window.localStorage : null;
  const [notes, setNotes] = useState<Record<string, string>>(() => {
    if (!notesStorage) return {};
    return (
      loadPersistedJson<Record<string, string>>(notesStorage, domNotesStorageKey(activeSymbol)) ??
      {}
    );
  });
  useEffect(() => {
    if (!notesStorage) return;
    queueMicrotask(() => {
      setNotes(
        loadPersistedJson<Record<string, string>>(notesStorage, domNotesStorageKey(activeSymbol)) ??
          {},
      );
    });
  }, [activeSymbol, notesStorage]);
  function setNoteAt(priceKey: string, text: string) {
    setNotes((prev) => {
      const next = { ...prev, [priceKey]: text };
      if (notesStorage) savePersistedJson(notesStorage, domNotesStorageKey(activeSymbol), next);
      return next;
    });
  }

  const { rows, maxAskSize, maxBidSize, maxProfile, spread, imbalance } = useMemo(() => {
    const base = alignToTick(midAnchor ?? activeQuote.price, tick);
    const round = (p: number) => +p.toFixed(decimals);

    const domRows: DomRow[] = [];
    for (let i = LEVELS - 1; i >= 0; i--) {
      domRows.push({
        key: `ask-${i}`,
        side: "ask",
        price: round(base + tick * (i + 1)),
        ask: askLevels[i] ?? { size: 0, today: 0, chg: 0 },
        bid: { size: 0, today: 0, chg: 0 },
        profile: profile[LEVELS - 1 - i] ?? 0,
        isBest: i === 0,
      });
    }
    for (let i = 0; i < LEVELS; i++) {
      domRows.push({
        key: `bid-${i}`,
        side: "bid",
        price: round(base - tick * i),
        ask: { size: 0, today: 0, chg: 0 },
        bid: bidLevels[i] ?? { size: 0, today: 0, chg: 0 },
        profile: profile[LEVELS + i] ?? 0,
        isBest: i === 0,
      });
    }

    const maxAskSize = Math.max(1, ...askLevels.map((l) => l.size));
    const maxBidSize = Math.max(1, ...bidLevels.map((l) => l.size));
    const maxProfile = Math.max(1, ...profile);
    const bidSum = bidLevels.reduce((x, l) => x + l.size, 0);
    const askSum = askLevels.reduce((x, l) => x + l.size, 0);

    return {
      rows: domRows,
      maxAskSize,
      maxBidSize,
      maxProfile,
      spread: round(base + tick) - round(base),
      imbalance: bidSum / (bidSum + askSum),
    };
  }, [askLevels, bidLevels, profile, midAnchor, activeQuote.price, tick, decimals]);

  // 实盘态渲染行：卖档从远到近（卖五...卖一，与 askRows 数组顺序一致，无需 reverse——
  // buildLiveDomRows 已按升序产出，index 0 是卖一/最优，渲染时反转让卖五在最上、卖一贴近价差行）。
  const cryptoL2Book: LiveDomBook | null = useMemo(() => {
    if (!cryptoL2Live) return null;
    return buildLiveDomRows({ bids: binanceL2.bids, asks: binanceL2.asks });
  }, [binanceL2.asks, binanceL2.bids, cryptoL2Live]);
  const activeDepthBook = isBinanceCrypto ? cryptoL2Book : liveBook;
  const renderedLiveRows = useMemo(() => {
    if (!activeDepthBook) return [];
    return [...activeDepthBook.askRows].reverse().concat(activeDepthBook.bidRows);
  }, [activeDepthBook]);

  const liveMaxBidLots = activeDepthBook
    ? Math.max(1, ...activeDepthBook.bidRows.map((r) => r.lots))
    : 1;
  const liveMaxAskLots = activeDepthBook
    ? Math.max(1, ...activeDepthBook.askRows.map((r) => r.lots))
    : 1;
  const liveBidSum = activeDepthBook ? activeDepthBook.bidRows.reduce((s, r) => s + r.lots, 0) : 0;
  const liveAskSum = activeDepthBook ? activeDepthBook.askRows.reduce((s, r) => s + r.lots, 0) : 0;
  const liveImbalance = liveBidSum + liveAskSum > 0 ? liveBidSum / (liveBidSum + liveAskSum) : 0.5;
  const liveBidPct = (liveImbalance * 100).toFixed(0);
  const liveAskPct = ((1 - liveImbalance) * 100).toFixed(0);

  const bidPct = isBinanceCrypto
    ? activeDepthBook
      ? liveBidPct
      : "0"
    : liveActive
      ? liveBidPct
      : (imbalance * 100).toFixed(0);
  const askPct = isBinanceCrypto
    ? activeDepthBook
      ? liveAskPct
      : "0"
    : liveActive
      ? liveAskPct
      : ((1 - imbalance) * 100).toFixed(0);
  const activeDepthSpread = activeDepthBook?.spread ?? null;
  const domGpuRows = useMemo<VgpuDomBackgroundRow[]>(() => {
    if (isBinanceCrypto || liveActive) {
      let extraTop = 0;
      return renderedLiveRows.map((row, index) => {
        const previous = renderedLiveRows[index - 1];
        if (previous?.side === "ask" && row.side === "bid") extraTop += 16;
        return {
          top: index * 19 + extraTop,
          side: row.side,
          ratio: row.lots / (row.side === "ask" ? liveMaxAskLots : liveMaxBidLots),
          best: row.isBest,
        };
      });
    }
    return rows.map((row, index) => ({
      top: index * 19 + (index >= LEVELS ? 16 : 0),
      side: row.side,
      ratio: row.side === "ask" ? row.ask.size / maxAskSize : row.bid.size / maxBidSize,
      best: row.isBest,
    }));
  }, [
    isBinanceCrypto,
    liveActive,
    renderedLiveRows,
    liveMaxAskLots,
    liveMaxBidLots,
    rows,
    maxAskSize,
    maxBidSize,
  ]);

  const renderDomBackground = useCallback(() => {
    const surface = domSurfaceRef.current;
    const canvas = domBackgroundCanvasRef.current;
    const renderer = domBackgroundRendererRef.current;
    if (!surface || !canvas || !renderer || !domGpuReady) return;
    const ladder = ladderRef.current;
    const dpr = window.devicePixelRatio || 1;
    const topOffset = ladder?.offsetTop ?? 0;
    const scrollTop = ladder?.scrollTop ?? 0;
    const style = getComputedStyle(document.documentElement);
    const colors = {
      bid: style.getPropertyValue("--term-up").trim(),
      ask: style.getPropertyValue("--term-down").trim(),
      accent: style.getPropertyValue("--md-sys-color-primary").trim(),
    };
    renderer.render(
      domGpuRows.map((row) => ({ ...row, top: row.top + topOffset - scrollTop })),
      surface.clientWidth,
      surface.clientHeight,
      dpr,
      colors,
    );
  }, [domGpuRows, domGpuReady]);

  useEffect(() => {
    const canvas = domBackgroundCanvasRef.current;
    if (!canvas) return;
    const renderer = new VgpuDomBackgroundRenderer();
    domBackgroundRendererRef.current = renderer;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      void renderer.attach(canvas).then((ready) => {
        if (!active) {
          renderer.detach();
          return;
        }
        setDomGpuReady(ready);
        if (ready) canvas.classList.add("is-ready");
      });
    });
    return () => {
      active = false;
      setDomGpuReady(false);
      renderer.detach();
      domBackgroundRendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    renderDomBackground();
    const surface = domSurfaceRef.current;
    if (!surface || typeof ResizeObserver === "undefined") return;
    const resizeObserver = new ResizeObserver(renderDomBackground);
    resizeObserver.observe(surface);
    return () => resizeObserver.disconnect();
  }, [renderDomBackground]);

  // 假仓位/挂单状态（positionStatus/myOrders「做」：只读展示，数据来自本地确定性种子，非真实经纪商）
  const position = useMemo(() => {
    const h = Math.abs(hashCode(activeSymbol));
    const qty = h % 5 === 0 ? 0 : (h % 20) - 10;
    return qty;
  }, [activeSymbol]);
  const mockOrders = useMemo(() => {
    const h = Math.abs(hashCode(activeSymbol + ":orders"));
    if (h % 4 === 0) return [];
    const base = alignToTick(midAnchor ?? activeQuote.price, tick);
    return [
      { price: round2(base + tick * (1 + (h % 3)), decimals), side: "sell" as const },
      { price: round2(base - tick * (1 + (h % 4)), decimals), side: "buy" as const },
    ];
  }, [activeSymbol, midAnchor, activeQuote.price, tick, decimals]);

  const displaySpread = isBinanceCrypto
    ? activeDepthSpread
    : liveActive && liveBook
      ? (liveBook.spread ?? 0)
      : spread;

  return (
    <PanelShell
      icon="reorder"
      title="市场深度 DOM"
      hint={activeQuote.symbol}
      headerExtra={
        <>
          <span className="dom-spread md-typescale-label-small">
            价差 {displaySpread === null ? "—" : displaySpread.toFixed(decimals)}
          </span>
          <button
            ref={settingsBtnRef}
            type="button"
            className={`panel-settings-btn no-drag${settingsOpen ? " active" : ""}`}
            aria-label="Smart DOM 设置"
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <md-icon aria-hidden="true">tune</md-icon>
          </button>
          {settingsOpen && (
            <SettingsPopover
              anchorRef={settingsBtnRef}
              onRequestClose={() => setSettingsOpen(false)}
            >
              <DomSettingsPanel
                tab={settingsTab}
                onTabChange={setSettingsTab}
                columnConfig={columnConfig}
                onColumnConfigChange={updateColumnConfig}
                generalValues={{ mode, autoCentre, pnlDisplay, notesEnabled, signalsEnabled }}
                onGeneralChange={updateGeneralSettings}
              />
            </SettingsPopover>
          )}
        </>
      }
      onClose={onClose}
      bodyClassName="dom-body"
    >
      {/* 数据源徽章常驻不可关闭：真实行情必须始终显示 Binance/A 股来源与状态，
          演示品种才显示 FIXTURE PLAYBACK。 */}
      {isBinanceCrypto ? (
        <TerminalStatus
          status={cryptoL2StatusLabel}
          label={`BINANCE USDS-M · ${cryptoL2StatusLabel}`}
          detail={binanceL2.reason}
          className={`dom-fixture-badge dom-live-badge${cryptoL2Live ? " is-live" : " is-stale"}`}
          title={binanceL2.error ?? binanceL2.reason}
        />
      ) : liveDataStatus ? (
        <TerminalStatus
          status={liveDataStatus}
          label={
            liveDataStatus === "LIVE"
              ? `LIVE · ${getLiveQuoteSource()?.toUpperCase() ?? "A-SHARE"} 真买五卖五`
              : "STALE"
          }
          detail={liveDataStatus === "LIVE" ? undefined : "数据陈旧"}
          className={`dom-fixture-badge dom-live-badge${liveDataStatus === "STALE" ? " is-stale" : " is-live"}`}
        />
      ) : (
        <TerminalStatus status="FIXTURE" label="FIXTURE PLAYBACK" className="dom-fixture-badge" />
      )}

      <DomToolbar
        symbol={activeQuote.symbol}
        onSymbolChange={setActiveSymbol}
        locked={lock.locked}
        onToggleLock={() => (lock.locked ? executionGateway.unlock() : executionGateway.relock())}
        volume={volume}
        onVolumeChange={setVolume}
        position={position}
        onCenter={performCentering}
        onFlatten={() => handleDangerAction("flatten")}
        onReverse={() => handleDangerAction("reverse")}
        onCancelAll={() => handleDangerAction("cancelAll")}
        pendingConfirm={pendingConfirm}
      />

      <div
        ref={domSurfaceRef}
        className={`dom-ladder-surface${domGpuReady ? " dom-gpu-ready" : ""}`}
      >
        <canvas ref={domBackgroundCanvasRef} className="dom-background-gpu" aria-hidden="true" />
        <div className="dom-ladder-content">
          {isBinanceCrypto || liveActive ? (
            <>
              {/* 显式真实盘口定价——只渲染实际存在的 Binance L2/A 股五档，不补 fixture 索引行。 */}
              <div className="dom-head md-typescale-label-small" aria-hidden="true">
                <span className="dom-col-orders">挂单(手)</span>
                <span className="dom-col-price">价格</span>
                {notesEnabled && <span className="dom-col-notes">备注</span>}
              </div>

              <div
                className={`dom-ladder dom-mode-${mode} dom-ladder-live`}
                role="grid"
                aria-label={`${activeQuote.symbol} 盘口深度（${isBinanceCrypto ? "Binance USDS-M Futures L2" : "实盘 TDX 真买五卖五"}）`}
                ref={ladderRef}
                onScroll={renderDomBackground}
                onContextMenu={openContextMenu}
              >
                {renderedLiveRows.length === 0 && (
                  <div className="dom-live-empty md-typescale-body-medium" role="status">
                    NO REAL DATA —{" "}
                    {isBinanceCrypto ? cryptoL2StatusLabel : (liveDataStatus ?? "STALE")}
                  </div>
                )}
                {renderedLiveRows.map((r, idx) => {
                  const prevRow = renderedLiveRows[idx - 1];
                  const showSpread = prevRow?.side === "ask" && r.side === "bid";
                  const priceKey = livePriceKey(r.price, decimals);
                  const barW = `${Math.min(100, (r.lots / (r.side === "ask" ? liveMaxAskLots : liveMaxBidLots)) * 100).toFixed(1)}%`;

                  return (
                    <div key={r.key}>
                      {showSpread && (
                        <div className="dom-spread-row" aria-hidden="true">
                          <span className="dom-spread-label md-typescale-label-small">
                            价差{" "}
                            {activeDepthSpread === null ? "—" : activeDepthSpread.toFixed(decimals)}
                          </span>
                        </div>
                      )}
                      <div
                        className={[
                          "dom-row",
                          r.side === "ask" ? "is-ask" : "is-bid",
                          r.isBest ? "is-best" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        role="row"
                      >
                        <span
                          className={`dom-cell dom-col-orders ${r.side === "ask" ? "dom-cell-ask" : "dom-cell-bid"}`}
                        >
                          <span
                            className={`dom-depth-bar ${r.side === "ask" ? "dom-depth-bar-ask" : "dom-depth-bar-bid"}`}
                            style={{ width: barW }}
                          />
                          <span className="dom-cell-val">{r.lots.toLocaleString("en-US")}</span>
                        </span>

                        <span
                          className={`dom-cell dom-col-price ${r.side === "ask" ? "value-down" : "value-up"}`}
                        >
                          {fmtPrice(r.price)}
                        </span>

                        {notesEnabled && (
                          <input
                            className="dom-note-input no-drag"
                            placeholder="备注"
                            value={notes[priceKey] ?? ""}
                            onChange={(e) => setNoteAt(priceKey, e.target.value)}
                            onClick={(e) => e.stopPropagation()}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              {/* 列标题：按 visibleColumns 顺序渲染，未勾选的列不残留 DOM 节点（验收标准 4） */}
              <div className="dom-head md-typescale-label-small" aria-hidden="true">
                {isColumnVisible("bids") && <span className="dom-col-orders">挂单</span>}
                {isColumnVisible("bids") && <span className="dom-col-today">今日量</span>}
                {isColumnVisible("depthChanges") && (
                  <span className="dom-col-chg dom-col-chg-ask">变化</span>
                )}
                {isColumnVisible("price") && <span className="dom-col-price">价格</span>}
                {isColumnVisible("depthChanges") && (
                  <span className="dom-col-chg dom-col-chg-bid">变化</span>
                )}
                {isColumnVisible("asks") && <span className="dom-col-today">今日量</span>}
                {isColumnVisible("asks") && <span className="dom-col-orders">挂单</span>}
                {isColumnVisible("latestTrade") && <span className="dom-col-dist">分布</span>}
                {isColumnVisible("queue") && (
                  <span
                    className="dom-col-queue"
                    title="该列为模拟排队量，交易所不提供真实排队数据，成交顺序不保证"
                  >
                    排队(模拟)
                  </span>
                )}
                {isColumnVisible("myOrders") && <span className="dom-col-myorders">我的挂单</span>}
                {isColumnVisible("pnlOrders") && <span className="dom-col-pnl">盈亏</span>}
                {/* notes 不是 lib/dom-columns.ts DomColumnId 枚举里的列（该 schema 锁定 13 个 ATAS 列 id，
            不含 notes），本面板用独立的 notesEnabled 本地开关承载"做"这项功能，不占用列显隐系统。 */}
                {notesEnabled && <span className="dom-col-notes">备注</span>}
              </div>

              <div
                className={`dom-ladder dom-mode-${mode}${centerPulse % 2 === 0 ? "" : ""}`}
                role="grid"
                aria-label={`${activeQuote.symbol} 盘口深度`}
                ref={ladderRef}
                onScroll={renderDomBackground}
                onContextMenu={openContextMenu}
              >
                {rows.map((r, idx) => {
                  const prevRow = rows[idx - 1];
                  const showSpread = prevRow?.side === "ask" && r.side === "bid";
                  const isLast = lastTrade && Math.abs(lastTrade.price - r.price) < tick / 2;
                  const askBarW =
                    r.side === "ask"
                      ? `${Math.min(100, (r.ask.size / maxAskSize) * 100).toFixed(1)}%`
                      : "0%";
                  const bidBarW =
                    r.side === "bid"
                      ? `${Math.min(100, (r.bid.size / maxBidSize) * 100).toFixed(1)}%`
                      : "0%";
                  const profW = `${Math.min(100, (r.profile / maxProfile) * 100).toFixed(1)}%`;

                  const chgAsk = r.side === "ask" ? r.ask.chg : 0;
                  const chgBid = r.side === "bid" ? r.bid.chg : 0;
                  const priceKey = r.price.toFixed(decimals);
                  const orderHere = mockOrders.find((o) => o.price.toFixed(decimals) === priceKey);
                  const isLargeAsk =
                    r.side === "ask" && isLargeOrder(r.ask.size, LARGE_ORDER_THRESHOLD);
                  const isLargeBid =
                    r.side === "bid" && isLargeOrder(r.bid.size, LARGE_ORDER_THRESHOLD);

                  return (
                    <div key={r.key}>
                      {showSpread && (
                        <div className="dom-spread-row" aria-hidden="true">
                          <span className="dom-spread-label md-typescale-label-small">
                            价差 {spread.toFixed(decimals)}
                          </span>
                        </div>
                      )}
                      <div
                        className={[
                          "dom-row",
                          r.side === "ask" ? "is-ask" : "is-bid",
                          r.isBest ? "is-best" : "",
                          isLast ? "is-last" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        role="row"
                      >
                        {isColumnVisible("bids") && (
                          <span
                            className={`dom-cell dom-col-orders dom-cell-ask${isLargeAsk ? " is-large-order" : ""}`}
                            onClick={() => attemptIntent("limit", { price: r.price, side: "sell" })}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              if (orderHere) attemptIntent("cancelLimitOrders", { price: r.price });
                            }}
                          >
                            {r.side === "ask" && (
                              <>
                                <span
                                  className="dom-depth-bar dom-depth-bar-ask"
                                  style={{ width: askBarW }}
                                />
                                <span className="dom-cell-val">
                                  {r.ask.size.toLocaleString("en-US")}
                                </span>
                              </>
                            )}
                          </span>
                        )}

                        {isColumnVisible("bids") && (
                          <span className="dom-cell dom-col-today dom-cell-ask">
                            {r.side === "ask" && (
                              <span className="dom-cell-val dim">{fmtK(r.ask.today)}</span>
                            )}
                          </span>
                        )}

                        {isColumnVisible("depthChanges") && (
                          <span
                            className={`dom-cell dom-col-chg dom-col-chg-ask ${chgAsk > 0 ? "chg-pos" : chgAsk < 0 ? "chg-neg" : ""}`}
                          >
                            {r.side === "ask" && chgAsk !== 0 && (
                              <span className="dom-cell-val">{fmtChg(chgAsk)}</span>
                            )}
                          </span>
                        )}

                        {isColumnVisible("price") && (
                          <span
                            className={`dom-cell dom-col-price ${r.side === "ask" ? "value-down" : "value-up"}`}
                            onDoubleClick={performCentering}
                            title="双击居中"
                          >
                            {fmtPrice(r.price)}
                            {isLast && (
                              <span
                                className={`dom-last-dot ${lastTrade!.side === "buy" ? "is-buy" : "is-sell"}`}
                                aria-hidden="true"
                              />
                            )}
                          </span>
                        )}

                        {isColumnVisible("depthChanges") && (
                          <span
                            className={`dom-cell dom-col-chg dom-col-chg-bid ${chgBid > 0 ? "chg-pos" : chgBid < 0 ? "chg-neg" : ""}`}
                          >
                            {r.side === "bid" && chgBid !== 0 && (
                              <span className="dom-cell-val">{fmtChg(chgBid)}</span>
                            )}
                          </span>
                        )}

                        {isColumnVisible("asks") && (
                          <span className="dom-cell dom-col-today dom-cell-bid">
                            {r.side === "bid" && (
                              <span className="dom-cell-val dim">{fmtK(r.bid.today)}</span>
                            )}
                          </span>
                        )}

                        {isColumnVisible("asks") && (
                          <span
                            className={`dom-cell dom-col-orders dom-cell-bid${isLargeBid ? " is-large-order" : ""}`}
                            onClick={() => attemptIntent("limit", { price: r.price, side: "buy" })}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              if (orderHere) attemptIntent("cancelLimitOrders", { price: r.price });
                            }}
                          >
                            {r.side === "bid" && (
                              <>
                                <span
                                  className="dom-depth-bar dom-depth-bar-bid"
                                  style={{ width: bidBarW }}
                                />
                                <span className="dom-cell-val">
                                  {r.bid.size.toLocaleString("en-US")}
                                </span>
                              </>
                            )}
                          </span>
                        )}

                        {isColumnVisible("latestTrade") && (
                          <span className="dom-cell dom-col-dist">
                            <span className="dom-prof-bar" style={{ width: profW }} />
                          </span>
                        )}

                        {isColumnVisible("queue") && (
                          <span
                            className="dom-cell dom-col-queue-cell dim"
                            title="该列为模拟排队量，交易所不提供真实排队数据，成交顺序不保证"
                          >
                            {r.side === "ask"
                              ? fmtK(Math.round(r.ask.size * 0.3))
                              : r.side === "bid"
                                ? fmtK(Math.round(r.bid.size * 0.3))
                                : ""}
                          </span>
                        )}

                        {isColumnVisible("myOrders") && (
                          <span className="dom-cell dom-col-myorders-cell">
                            {orderHere && (
                              <button
                                type="button"
                                className={`dom-my-order-chip ${orderHere.side === "buy" ? "value-up" : "value-down"}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  attemptIntent("cancelLimitOrders", { price: orderHere.price });
                                }}
                                aria-label="撤销挂单"
                              >
                                {orderHere.side === "buy" ? "B" : "S"} ×
                              </button>
                            )}
                          </span>
                        )}

                        {isColumnVisible("pnlOrders") && (
                          <span className="dom-cell dom-col-pnl-cell dim">
                            {r.isBest
                              ? formatPnl(position, r.price, activeQuote.price, pnlDisplay)
                              : ""}
                          </span>
                        )}

                        {notesEnabled && (
                          <input
                            className="dom-note-input no-drag"
                            placeholder="备注"
                            value={notes[priceKey] ?? ""}
                            onChange={(e) => setNoteAt(priceKey, e.target.value)}
                            onClick={(e) => e.stopPropagation()}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Phase 2.1 DOM 信号行：只在 signalsEnabled + 任一信号列勾选时渲染。
          纯只读指示，无硬编码色值——正负色沿用 --term-up/--term-down 的 value-up/value-down。 */}
      {anySignalColumnVisible && (
        <div
          className="dom-signal-strip md-typescale-label-small"
          role="status"
          aria-label="DOM 信号"
        >
          {isColumnVisible("obi") && signals.obi && (
            <span className={`dom-sig-chip${Math.abs(signals.obi.ratio) < 0.05 ? " dim" : ""}`}>
              <span className="dom-sig-label">OBI</span>
              <span className={`dom-sig-val ${signals.obi.ratio >= 0 ? "value-up" : "value-down"}`}>
                {fmtPct(signals.obi.ratio)}
              </span>
            </span>
          )}
          {isColumnVisible("spoofing") && (
            <span
              className={`dom-sig-chip${signals.spoofing.length > 0 ? " is-active value-down" : " dim"}`}
            >
              <span className="dom-sig-label">SPF</span>
              <span className="dom-sig-val">
                {signals.spoofing.length > 0
                  ? `${signals.spoofing.length}@${fmtPrice(signals.spoofing[0].price)}`
                  : "0"}
              </span>
            </span>
          )}
          {isColumnVisible("absorption") && (
            <span className={`dom-sig-chip${signals.absorption ? " is-active" : " dim"}`}>
              <span className="dom-sig-label">吸收</span>
              <span className="dom-sig-val">
                {signals.absorption
                  ? `${fmtK(signals.absorption.volume)}@${fmtPrice(signals.absorption.price)}`
                  : "—"}
              </span>
            </span>
          )}
          {isColumnVisible("walls") && (
            <span className={`dom-sig-chip${signals.walls.length > 0 ? " is-active" : " dim"}`}>
              <span className="dom-sig-label">墙单</span>
              <span className="dom-sig-val">
                {signals.walls.length > 0
                  ? `${signals.walls.length}@${fmtPrice(signals.walls[0].price)}`
                  : "—"}
              </span>
            </span>
          )}
          {isColumnVisible("gaps") && (
            <span
              className={`dom-sig-chip${signals.gaps.length > 0 ? " is-active value-down" : " dim"}`}
            >
              <span className="dom-sig-label">缺口</span>
              <span className="dom-sig-val">
                {signals.gaps.length > 0 ? String(signals.gaps.length) : "0"}
              </span>
            </span>
          )}
          {isColumnVisible("aggression") && (
            <span className="dom-sig-chip">
              <span className="dom-sig-label">买卖</span>
              <span className="dom-sig-val">
                <span className="value-up">{fmtK(signals.aggression.buyVol)}</span>
                <span className="dom-sig-sep">/</span>
                <span className="value-down">{fmtK(signals.aggression.sellVol)}</span>
              </span>
            </span>
          )}
          {isColumnVisible("domDelta") && (
            <span className="dom-sig-chip">
              <span className="dom-sig-label">Δ</span>
              <span className={`dom-sig-val ${sessionDelta >= 0 ? "value-up" : "value-down"}`}>
                {fmtSigned(sessionDelta)}
              </span>
            </span>
          )}
        </div>
      )}

      {/* Buy/Sell Current Trades 条：2.5s 自清空（验收标准 8）——数据源是 kd-feed fixture 主时钟
          Math.random() 模拟买卖方向（见文件头注释），实盘态下继续显示会误导为"真实成交流"，
          违反证据链诚实原则，故实盘态隐藏本条。 */}
      {!liveActive && !isBinanceCrypto && (isColumnVisible("bids") || isColumnVisible("asks")) && (
        <div className="dom-current-trades" aria-label="实时买卖成交流（2.5秒自清空）">
          <span className="dom-current-trades-buy value-up">
            买 {freshBuyTrades.reduce((s, t) => s + t.qty, 0)}
          </span>
          <span className="dom-current-trades-sell value-down">
            卖 {freshSellTrades.reduce((s, t) => s + t.qty, 0)}
          </span>
        </div>
      )}

      {/* 底部买卖失衡条 */}
      <div className="dom-imbalance" aria-label="买卖挂单失衡">
        <span className="dom-imb-bid" style={{ width: `${bidPct}%` }} />
        <span className="dom-imb-ask" style={{ width: `${askPct}%` }} />
        <span className="dom-imb-label md-typescale-label-small">
          买 {bidPct}% · 卖 {askPct}%
        </span>
      </div>

      {/* 演示模式提示 toast（Flatten/Reverse/CancelAll/价位点击/撤单，全部走 RiskGate） */}
      {verdictToast && (
        <div className="dom-verdict-toast no-drag" role="status">
          <md-icon aria-hidden="true">block</md-icon>
          <span>{verdictToast.text}</span>
        </div>
      )}

      {/* 危险操作二次确认 Modal（Flatten/Reverse/CancelAll，验收标准 6） */}
      {pendingConfirm && (
        <div
          className="dom-confirm-modal-backdrop no-drag"
          role="presentation"
          onClick={() => setPendingConfirm(null)}
        >
          <div
            className="dom-confirm-modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="md-typescale-body-medium">
              FIXTURE PLAYBACK：{lock.locked ? "交易已锁定" : "PAPER 模拟盘"}。确认执行「
              {dangerLabel(pendingConfirm.kind)}」？
            </p>
            <div className="dom-confirm-actions">
              <button type="button" onClick={() => setPendingConfirm(null)}>
                取消
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => handleDangerAction(pendingConfirm.kind)}
              >
                确认（仍不会真实成交）
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Context Menu（交互枚举 #3） */}
      {contextMenu && (
        <DomContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          locked={lock.locked}
          onToggleLock={() => {
            if (lock.locked) executionGateway.unlock();
            else executionGateway.relock();
            closeContextMenu();
          }}
          onShowAllElements={() => {
            updateColumnConfig(defaultDomColumnConfig());
            closeContextMenu();
          }}
          onOpenSettings={() => {
            setSettingsOpen(true);
            closeContextMenu();
          }}
          onClose={closeContextMenu}
        />
      )}

      {/* disconnected 遮罩：数据冻结在最后一帧，opacity 0.4-0.7（验收标准 12） */}
      {disconnected && (
        <div className="dom-disconnected-overlay" role="status" aria-label="数据源已断连">
          <span className="dom-disconnected-badge">已断连 DISCONNECTED</span>
        </div>
      )}
    </PanelShell>
  );
}

/* ---------- 顶部工具条（A 组「做」项） ---------- */

function DomToolbar({
  symbol,
  onSymbolChange,
  locked,
  onToggleLock,
  volume,
  onVolumeChange,
  position,
  onCenter,
  onFlatten,
  onReverse,
  onCancelAll,
  pendingConfirm,
}: {
  symbol: string;
  onSymbolChange: (s: string) => void;
  locked: boolean;
  onToggleLock: () => void;
  volume: number;
  onVolumeChange: (v: number) => void;
  position: number;
  onCenter: () => void;
  onFlatten: () => void;
  onReverse: () => void;
  onCancelAll: () => void;
  pendingConfirm: { kind: "flatten" | "reverse" | "cancelAll" } | null;
}) {
  const [tickerOpen, setTickerOpen] = useState(false);
  return (
    <div className="dom-toolbar no-drag" role="toolbar" aria-label="Smart DOM 工具条">
      <div className="dom-ticker-wrap">
        <button
          type="button"
          className="dom-ticker-chip"
          onClick={() => setTickerOpen((v) => !v)}
          aria-haspopup="listbox"
          aria-expanded={tickerOpen}
        >
          {symbol}
        </button>
        {tickerOpen && (
          <div className="dom-ticker-menu" role="listbox">
            {FIXTURE_SYMBOL_CHOICES.map((s) => (
              <button
                key={s}
                type="button"
                role="option"
                aria-selected={s === symbol}
                onClick={() => {
                  onSymbolChange(s);
                  setTickerOpen(false);
                }}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      <span className="dom-account-chip">PAPER · Fixture</span>

      <span
        className={`dom-position-chip ${position > 0 ? "value-up" : position < 0 ? "value-down" : ""}`}
      >
        {position === 0 ? "FLAT" : position > 0 ? `+${position}` : String(position)}
      </span>

      <div className="dom-fast-volume">
        {[1, 5, 10, 25].map((v) => (
          <button
            key={v}
            type="button"
            className={`dom-fast-volume-btn${volume === v ? " is-active" : ""}`}
            onClick={() => onVolumeChange(v)}
          >
            {v}
          </button>
        ))}
      </div>
      <input
        type="number"
        className="dom-volume-input"
        min={0}
        value={volume}
        onChange={(e) => onVolumeChange(Number(e.target.value) || 0)}
        aria-label="手数"
      />

      <button type="button" className="dom-toolbar-btn" onClick={onCenter} aria-label="居中">
        <md-icon aria-hidden="true">vertical_align_center</md-icon>
      </button>

      <button
        type="button"
        className={`dom-toolbar-btn dom-lock-btn${locked ? " is-locked" : ""}`}
        onClick={onToggleLock}
        aria-label={locked ? "交易已锁定，点击解锁" : "交易已解锁，点击重新锁定"}
      >
        <md-icon aria-hidden="true">{locked ? "lock" : "lock_open"}</md-icon>
      </button>

      <div className="dom-danger-group">
        <button
          type="button"
          className={`dom-danger-btn${pendingConfirm?.kind === "flatten" ? " is-confirming" : ""}`}
          onClick={onFlatten}
        >
          Flatten
        </button>
        <button
          type="button"
          className={`dom-danger-btn${pendingConfirm?.kind === "reverse" ? " is-confirming" : ""}`}
          onClick={onReverse}
        >
          Reverse
        </button>
        <button
          type="button"
          className={`dom-danger-btn${pendingConfirm?.kind === "cancelAll" ? " is-confirming" : ""}`}
          onClick={onCancelAll}
        >
          Cancel All
        </button>
      </div>
    </div>
  );
}

/* ---------- Context Menu ---------- */

function DomContextMenu({
  x,
  y,
  locked,
  onToggleLock,
  onShowAllElements,
  onOpenSettings,
  onClose,
}: {
  x: number;
  y: number;
  locked: boolean;
  onToggleLock: () => void;
  onShowAllElements: () => void;
  onOpenSettings: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onDocClick = () => onClose();
    const timer = setTimeout(() => document.addEventListener("mousedown", onDocClick), 0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", onDocClick);
    };
  }, [onClose]);

  return (
    <div className="dom-context-menu no-drag" style={{ left: x, top: y }} role="menu">
      <button type="button" role="menuitem" onClick={onToggleLock}>
        {locked ? "Unlock trading" : "Lock trading"}
      </button>
      <UnavailableControl role="menuitem" label="Design mode" reason="P1 阶段预留">
        Design mode
      </UnavailableControl>
      <button type="button" role="menuitem" onClick={onShowAllElements}>
        Show all elements
      </button>
      <button type="button" role="menuitem" onClick={onOpenSettings}>
        Settings
      </button>
      <UnavailableControl role="menuitem" label="Clone window" reason="单实例面板，无多窗口克隆">
        Clone window
      </UnavailableControl>
    </div>
  );
}

/* ---------- 设置抽屉：Columns / General / Templates 三个 tab ---------- */

function DomSettingsPanel({
  tab,
  onTabChange,
  columnConfig,
  onColumnConfigChange,
  generalValues,
  onGeneralChange,
}: {
  tab: "columns" | "general" | "templates";
  onTabChange: (t: "columns" | "general" | "templates") => void;
  columnConfig: DomColumnConfig;
  onColumnConfigChange: (next: DomColumnConfig) => void;
  generalValues: Record<string, boolean | string | number>;
  onGeneralChange: (next: Record<string, boolean | string | number>) => void;
}) {
  // DOM 面板是 multiInstance:true，同一工作区可开多个。写死 id 会让多实例下的
  // aria-describedby 指向歧义，必须按实例生成。
  const templatesNoteId = useId();
  return (
    <div className="dom-settings-panel">
      <div className="dom-settings-tabs" role="tablist">
        {(["columns", "general", "templates"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            className={`dom-settings-tab${tab === t ? " is-active" : ""}`}
            onClick={() => onTabChange(t)}
          >
            {t === "columns" ? "Columns" : t === "general" ? "General" : "Templates"}
          </button>
        ))}
      </div>

      {tab === "columns" && (
        <DomColumnsEditor config={columnConfig} onChange={onColumnConfigChange} />
      )}
      {tab === "general" && (
        <FieldSpecForm
          schema={DOM_GENERAL_SETTINGS}
          values={generalValues}
          onChange={onGeneralChange}
        />
      )}
      {tab === "templates" && (
        <div className="dom-templates-tab">
          {/* 九个按钮共用同一条不可用原因：逐个重复会把密集设置区撑爆，
              所以只渲染一条组级可见说明，各按钮用 aria-describedby 指向它。 */}
          <p id={templatesNoteId} className="dom-templates-note">
            统一在 templates-presets 模块实现，本期不可用
          </p>
          {["Load", "Save", "Add", "Delete", "Rename", "Reset", "Defaults", "Export", "Import"].map(
            (label) => (
              <button
                key={label}
                type="button"
                className="dom-template-btn"
                aria-disabled="true"
                aria-describedby={templatesNoteId}
                onClick={(event) => event.preventDefault()}
              >
                {label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

function DomColumnsEditor({
  config,
  onChange,
}: {
  config: DomColumnConfig;
  onChange: (next: DomColumnConfig) => void;
}) {
  return (
    <ul className="dom-columns-editor" role="list">
      {config.order.map((id, idx) => {
        const def = DOM_COLUMN_DEFINITIONS[id];
        const visible = config.visible.includes(id);
        return (
          <li key={id} className="dom-columns-editor-row">
            <label className="settings-field settings-field-flag">
              <input
                type="checkbox"
                checked={visible}
                onChange={() =>
                  onChange(visible ? removeDomColumn(config, id) : addDomColumn(config, id))
                }
              />
              <span className="md-typescale-body-small">{def.label}</span>
            </label>
            <div className="dom-columns-editor-reorder">
              <button
                type="button"
                aria-label={`将 ${def.label} 上移`}
                disabled={idx === 0}
                onClick={() => onChange(reorderDomColumn(config, id, idx - 1))}
              >
                <md-icon aria-hidden="true">arrow_upward</md-icon>
              </button>
              <button
                type="button"
                aria-label={`将 ${def.label} 下移`}
                disabled={idx === config.order.length - 1}
                onClick={() => onChange(reorderDomColumn(config, id, idx + 1))}
              >
                <md-icon aria-hidden="true">arrow_downward</md-icon>
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------- 工具函数 ---------- */

function hashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h;
}

function round2(n: number, decimals: number): number {
  return +n.toFixed(decimals);
}

function dangerLabel(kind: "flatten" | "reverse" | "cancelAll"): string {
  if (kind === "flatten") return "Flatten 一键平仓";
  if (kind === "reverse") return "Reverse 反手";
  return "Cancel All 撤销全部挂单";
}

function formatPnl(
  position: number,
  rowPrice: number,
  markPrice: number,
  mode: PnlDisplayMode,
): string {
  if (position === 0) return "";
  const diffTicks = rowPrice - markPrice;
  if (mode === "cash") return (diffTicks * position).toFixed(2);
  if (mode === "percent") return `${((diffTicks / markPrice) * 100).toFixed(2)}%`;
  return diffTicks.toFixed(2);
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const ORDER_BOOK_SPEC: PanelSpec<"orderbook"> = {
  type: "orderbook",
  component: OrderBookPanel,
  meta: {
    label: "盘口深度 DOM",
    icon: "reorder",
    w: 3,
    h: 16,
    minW: 2,
    minH: 10,
    lane: { tier: "HOT", transport: "kd-feed", mode: "FIXTURE" },
  },
  commands: ["DEPTH", "DOM", "OB"],
  quoteBound: true,
  multiInstance: true,
  // 非空 settings 是 panel-registry.tsx withSettingsProps() 注入 config/onConfigChange 的唯一信号。
  // Columns tab 是自定义 checkbox+排序 UI（见 DomColumnsEditor），不是通用 FieldSpecForm 能表达的形状
  // （变长列表 + 拖拽顺序），这里的 schema 只覆盖 General tab 三项标量设置。
  settings: DOM_GENERAL_SETTINGS,
};
