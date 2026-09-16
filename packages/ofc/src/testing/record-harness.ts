// record-harness —— 绘制流水录制的共享测试装置（CERE-352）。
//
// 在此之前仓库里有六份互相独立的记录型 Canvas2D 替身：engine.golden / engine.render /
// engine.footprint / engine.drawing / drawings / bench.draw-census 各写一份。它们的口径不一致，
// 且都要跟着引擎的 ctx 表面手工同步。本模块把它们合并成一份。
//
// ## 为什么记录「与操作相关的状态」而不是全部状态
//
// Canvas2D 的样式是粘性的：设一次 fillStyle 之后所有 fillRect 都用它，直到下次改写。
// 于是任意一次 fillRect 发生时，ctx 上还残留着上一段文字绘制留下的 font / textAlign /
// textBaseline——这些值与该次 fillRect 的视觉结果毫无关系。
//
// engine.render / engine.footprint / engine.drawing 三份 recorder 本来就只记录与该操作相关的字段
// （fillRect 记 fillStyle，fillText 记 fillStyle/textAlign/font，strokeRect 记 strokeStyle/lineWidth）。
// 只有 engine.golden 那一份把七个状态字段一律铺到每一条调用上。
//
// 全量铺开会让快照过度指定：任何「改变样式施加方式」的重构——例如 CERE-352 要把粘性状态
// 换成随调用携带的显式样式——都会让四万行快照整体变红，而其中绝大多数差异与视觉无关，
// 真实回归会被噪声淹没。因此本模块统一采用相关性记录，与仓库既有的三份保持一致。
//
// `mode: 'full'` 保留全量记录，仅供 engine.recorder-oracle.test.ts 证明相关性记录是全量记录的
// 忠实子集（调用序列与参数逐条相同，保留的字段值逐条相同）。生产测试一律用默认的 'relevant'。

import type { OrderflowChartEngine } from "../engine";
import { STAT_ROW_KEYS } from "../render/statistic-row";
import type { FootprintBar, OrderBook } from "../types";

/**
 * 记录下来的一次绘制调用：函数名 + 参数 + 与该操作相关的状态字段。
 * `captureArgs: false` 时 args 是空数组而非缺失——调用方（如 draw-census）本来就不读它，
 * 保持字段必填可以让所有按下标取参数的断言（`c.args[0]`）不必到处判空。
 */
export type RecordedCall = Record<string, unknown> & { fn: string; args: unknown[] };

/** ctx 上的全部可写状态字段 */
const STATE_FIELDS = [
  "fillStyle",
  "strokeStyle",
  "font",
  "textAlign",
  "textBaseline",
  "lineWidth",
  "lineJoin",
  "lineCap",
  "globalAlpha",
] as const;
type StateField = (typeof STATE_FIELDS)[number];

/**
 * 每个操作的视觉结果实际依赖哪些状态字段。未列出的操作（路径构建、变换、存取栈等）
 * 本身不产生像素，只记函数名与参数。
 */
const RELEVANT_FIELDS: Readonly<Record<string, readonly StateField[]>> = {
  fillRect: ["fillStyle", "globalAlpha"],
  fill: ["fillStyle", "globalAlpha"],
  strokeRect: ["strokeStyle", "lineWidth", "lineJoin", "lineCap", "globalAlpha"],
  stroke: ["strokeStyle", "lineWidth", "lineJoin", "lineCap", "globalAlpha"],
  fillText: ["fillStyle", "font", "textAlign", "textBaseline", "globalAlpha"],
  measureText: ["font"],
  // drawImage 受 globalAlpha 影响：半透明贴图与不透明贴图是两个视觉结果。
  // 「在现有 fixture 里恒定」不等于「与该操作无关」——GpuBackend 的段合成正是在
  // 变化的 globalAlpha 之下贴图，漏记这个字段会让合成透明度的回归无人发现。
  drawImage: ["globalAlpha"],
};

/** 录制的操作全集——即引擎与各图层实际用到的 Canvas2D 表面 */
const RECORDED_OPS = [
  "setTransform",
  "clearRect",
  "drawImage",
  "fillRect",
  "strokeRect",
  "fillText",
  "beginPath",
  "moveTo",
  "lineTo",
  "arc",
  "closePath",
  "rect",
  "clip",
  "stroke",
  "fill",
  "setLineDash",
  "save",
  "restore",
] as const;

export type RecorderMode = "relevant" | "full";

export type RecorderOptions = {
  mode?: RecorderMode;
  /**
   * 数值参数保留的小数位。默认不取整——几何断言（如 engine.footprint.test.ts 的
   * `toBeCloseTo(44.666666666666664, 5)`）需要原始精度。
   * 只有 golden 快照传 3，用来吸收浮点尾数噪声，与收敛前的口径一致。
   */
  roundArgsTo?: number;
  /** 是否把 args 记进调用里。draw-census 只统计不比对，关掉可省内存 */
  captureArgs?: boolean;
  /** measureText 的宽度估算；默认按字符数 × 6，与既有各测试一致 */
  measureWidth?: (text: string) => number;
  /**
   * 每记录一次调用后触发。draw-census 用它维护「此刻已发生多少次绘制调用」的游标，
   * 好把图层打点对齐到调用下标上。
   */
  onCall?: (index: number) => void;
};

/**
 * 记录型 Canvas2D 替身。只记录调用，不产生像素。
 * 状态字段是普通可写属性——引擎只写不读，无需 getter/setter 语义。
 */
export function makeRecorder(options: RecorderOptions = {}) {
  const {
    mode = "relevant",
    roundArgsTo,
    captureArgs = true,
    measureWidth = (t: string) => t.length * 6,
    onCall,
  } = options;
  const calls: RecordedCall[] = [];

  const push = (call: RecordedCall) => {
    calls.push(call);
    onCall?.(calls.length);
  };

  const round = (a: unknown) =>
    typeof a === "number" && roundArgsTo !== undefined
      ? Math.round(a * 10 ** roundArgsTo) / 10 ** roundArgsTo
      : a;

  const ctx: Record<string, unknown> = {};
  for (const f of STATE_FIELDS) ctx[f] = f === "lineWidth" ? 0 : f === "globalAlpha" ? 1 : "";

  function snapshotState(fn: string): Record<string, unknown> {
    const fields = mode === "full" ? STATE_FIELDS : (RELEVANT_FIELDS[fn] ?? []);
    const out: Record<string, unknown> = {};
    for (const f of fields) out[f] = ctx[f];
    return out;
  }

  for (const fn of RECORDED_OPS) {
    ctx[fn] = (...args: unknown[]) => {
      // drawImage 的第一个参数是源 canvas 对象，序列化进快照没有意义也不稳定，丢弃
      const kept = fn === "drawImage" ? args.slice(1) : args;
      push({ fn, args: captureArgs ? kept.map(round) : [], ...snapshotState(fn) });
    };
  }

  ctx.measureText = (text: string) => {
    push({ fn: "measureText", args: captureArgs ? [text] : [], ...snapshotState("measureText") });
    return { width: measureWidth(String(text)) };
  };

  // Large Trades 的 3D 风格（CERE-346）用径向渐变做主体与高光；Flat 风格绝不调用它。
  // 返回的哑渐变把 addColorStop 也录进同一条流水——色标数量是 3D 风格的验收点之一。
  ctx.createRadialGradient = (...args: unknown[]) => {
    push({ fn: "createRadialGradient", args: captureArgs ? args.map(round) : [] });
    return {
      addColorStop: (...stop: unknown[]) => {
        push({ fn: "addColorStop", args: captureArgs ? stop.map(round) : [] });
      },
    };
  };

  // Chart Settings 渐变背景：记录创建与色标，并让 fillStyle 保留实际使用的渐变。
  ctx.createLinearGradient = (...args: unknown[]) => {
    const gradient = {
      gradient: "linear",
      args: captureArgs ? args.map(round) : [],
      stops: [] as unknown[][],
    };
    push({ fn: "createLinearGradient", args: gradient.args });
    // addColorStop 必须不可枚举：fillStyle 存的就是这个渐变对象，而
    // engine.recorder-oracle 要逐字段比对 relevant 与 full 两次独立录制的
    // fillStyle。函数按引用比较，两次录制的闭包永远不同，挂成自有可枚举属性
    // 会让「相关性记录是全量记录的忠实子集」这条证明必然失败。渐变的可比内容
    // 是 args 与 stops，行为则由这个不可枚举方法提供。
    Object.defineProperty(gradient, "addColorStop", {
      value: (...stop: unknown[]) => {
        gradient.stops.push(stop.map(round));
        push({ fn: "addColorStop", args: captureArgs ? stop.map(round) : [] });
      },
      enumerable: false,
      writable: true,
      configurable: true,
    });
    return gradient;
  };

  return { ctx, calls };
}

/** 记录型 canvas。listeners 收下引擎注册的指针事件，供测试直接派发 */
export function makeCanvas(clientWidth = 900, clientHeight = 500, options: RecorderOptions = {}) {
  const { ctx, calls } = makeRecorder(options);
  const listeners = new Map<string, EventListener>();
  const canvas = {
    width: 300,
    height: 150,
    clientWidth,
    clientHeight,
    style: { touchAction: "", cursor: "" },
    getContext: () => ctx,
    addEventListener: (type: string, fn: EventListener) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    setAttribute: () => {},
  };
  return { canvas, ctx, calls, listeners };
}

/* ---------- 帧循环与全局桩 ---------- */

let pendingFrame: FrameRequestCallback | null = null;

/** 手动推进一帧：引擎的 RAF 循环被桩成「存下回调，等测试调用」 */
export function pumpFrame(): void {
  const cb = pendingFrame;
  pendingFrame = null;
  if (cb) cb(0);
}

export type DomStubs = {
  /** 引擎通过 document.createElement('canvas') 建的离屏 canvas（热力 2D 回退光栅缓存等）的调用流水 */
  offscreen: RecordedCall[][];
  restore(): void;
};

/**
 * 安装引擎在 node 环境下需要的最小全局：RAF、window.devicePixelRatio、document.createElement。
 * 离屏 canvas 也用记录型替身，其流水单独收集，不混进主画布流水。
 */
export function installDomStubs(options: RecorderOptions = {}): DomStubs {
  pendingFrame = null;
  const offscreen: RecordedCall[][] = [];
  const g = globalThis as Record<string, unknown>;
  const saved = {
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    window: g.window,
    document: g.document,
  };

  g.requestAnimationFrame = (cb: FrameRequestCallback) => {
    pendingFrame = cb;
    return 1;
  };
  g.cancelAnimationFrame = () => {
    pendingFrame = null;
  };
  g.window = { devicePixelRatio: 1, addEventListener: () => {}, removeEventListener: () => {} };
  g.document = {
    createElement: (tag: string) => {
      if (tag !== "canvas") return null;
      const { ctx, calls } = makeRecorder(options);
      offscreen.push(calls);
      return { width: 300, height: 150, getContext: () => ctx, setAttribute: () => {}, style: {} };
    },
  };

  return {
    offscreen,
    restore() {
      pendingFrame = null;
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete g[k];
        else g[k] = v;
      }
    },
  };
}

/* ---------- 共享 fixture ---------- */

export const TICK = 0.01;
export const T0 = 1_700_000_000;

/** 由档位列表造一根 bar；oc 缺省时用首档做 open、末档做 close */
export function bar(
  time: number,
  levels: Array<[price: number, bidVolume: number, askVolume: number]>,
  oc?: [number, number],
): FootprintBar {
  const lv = levels.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }));
  const prices = lv.map((l) => l.price);
  let poc = lv[0];
  for (const l of lv) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l;
  const bidVolume = lv.reduce((s, l) => s + l.bidVolume, 0);
  const askVolume = lv.reduce((s, l) => s + l.askVolume, 0);
  return {
    time,
    open: oc ? oc[0] : prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: oc ? oc[1] : prices[prices.length - 1],
    levels: lv,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: poc.price,
    pocVolume: poc.bidVolume + poc.askVolume,
  };
}

/** 四根有起伏的 bar：POC 位置、涨跌、delta 符号各不相同 */
export function scenarioBars(): FootprintBar[] {
  return [
    bar(
      T0,
      [
        [100.02, 4, 6],
        [100.01, 12, 18],
        [100.0, 7, 3],
      ],
      [100.02, 100.0],
    ),
    bar(
      T0 + 60,
      [
        [100.04, 2, 9],
        [100.03, 5, 5],
        [100.02, 20, 4],
        [100.01, 3, 3],
      ],
      [100.01, 100.04],
    ),
    bar(
      T0 + 120,
      [
        [100.05, 8, 1],
        [100.04, 6, 6],
        [100.03, 2, 11],
      ],
      [100.05, 100.03],
    ),
    bar(
      T0 + 180,
      [
        [100.03, 1, 1],
        [100.02, 15, 2],
        [100.01, 9, 9],
        [100.0, 0, 4],
      ],
      [100.03, 100.0],
    ),
  ];
}

export type EngineCtorOptions = ConstructorParameters<typeof OrderflowChartEngine>[0];

/**
 * golden 快照与 recorder 口径证明共用的场景矩阵：
 * advanced/basic × bidAsk/delta/volume、LOD 三档、Naked POC、footer/字号、VRPOC、子面板，
 * 以及 CERE-329 的 ATAS 四种簇。
 */
export const GOLDEN_CASES: ReadonlyArray<readonly [name: string, opts: EngineCtorOptions]> = [
  ["advanced bidAsk（默认）", {}],
  ["basic bidAsk", { cellShape: "basic" }],
  ["advanced delta", { clusterKind: "delta" }],
  [
    "basic delta classic 色板 intensity 125",
    { clusterKind: "delta", cellShape: "basic", footprintColors: "classic", colorIntensity: 125 },
  ],
  ["volume mono coin", { clusterKind: "volume", volumeUnit: "coin" }],
  [
    "volume delta-tinted sapphire",
    { clusterKind: "volume", volumeColoring: "deltaTinted", footprintColors: "sapphire" },
  ],
  ["LOD blocks（barW 40）", { barWidthDefault: 40 }],
  ["LOD candles（barW 20）", { barWidthDefault: 20 }],
  ["naked POC on", { showNakedPoc: true }],
  ["footer off, font xl", { showFooter: false, fontSizeKey: "xl" }],
  ["VRPOC 侧栏 on", { showVolumeProfile: true }],
  ["子面板 delta+cvd", { showDeltaPane: true, showCvdPane: true }],
  // CERE-329：ATAS 四种簇
  ["deltaCentered advanced", { clusterKind: "deltaCentered" }],
  ["deltaCentered basic", { clusterKind: "deltaCentered", cellShape: "basic" }],
  [
    "table（barW 160 才放得下四列）",
    { clusterKind: "table", barWidthDefault: 160, chipMaxWidth: 150 },
  ],
  ["table 窄 bar 只留底色", { clusterKind: "table" }],
  // CERE-333：Delta strip（72px 薄面板）——ATAS delta candles 画法 / bars + 1.5px 累计线
  ["Delta strip candles", { showDeltaPane: true, deltaStripStyle: "candles" }],
  ["Delta strip bars + 累计线", { showDeltaPane: true, showCumulativeLine: true }],
  // CERE-330 General 组：Color mode / Cluster Scaling / Max volume filter / 最小文本宽 / 数字格式
  [
    "colorMode volume（basic bidAsk：两半格 alpha 按总量）",
    { cellShape: "basic", colorMode: "volume" },
  ],
  ["colorMode delta（advanced bidAsk：整档按 Δ 符号取色）", { colorMode: "delta" }],
  [
    "colorMode custom（sapphire 双色换入 default 规则）",
    { colorMode: "custom", customColors: { up: "#3B7DD8", down: "#E23A78" } },
  ],
  ["clusterScaling visibleRange（basic）", { cellShape: "basic", clusterScaling: "visibleRange" }],
  ["clusterScaling hybrid 0.5（basic）", { cellShape: "basic", clusterScaling: { hybrid: 0.5 } }],
  ["maxVolumeFilter 10（总量 < 10 的档不画）", { maxVolumeFilter: 10 }],
  ["minTextWidth 40（半格 30px 不画数字，footer 保留）", { minTextWidth: 40 }],
  ["numberFormat raw", { numberFormat: "raw" }],
  ["numberFormat k", { numberFormat: "k" }],
  // CERE-331：POC Marker 四态（默认 both 已在上面各场景里）+ bar 级 VA + Session VA + developing POC
  ["POC marker off", { pocMarker: "off" }],
  ["POC marker glow", { pocMarker: "glow" }],
  ["POC marker ticks", { pocMarker: "ticks" }],
  ["bar Value Area on（70%）", { showValueArea: true, pocMarker: "off" }],
  [
    "Session VA 跨图线（visible）",
    { sessionValueArea: true, sessionValueAreaRange: "visible", pocMarker: "off" },
  ],
  ["developing POC 折线", { developingPoc: true, pocMarker: "off" }],
  // CERE-345 底部统计行（引擎出厂关；宿主默认开）：默认三行 / 行选择 / 与 delta+cvd 子面板并存 / 显式关 = 出厂默认
  ["stats 默认三行 Volume/Delta/Delta%", { showStatsPane: true }],
  ["stats 行选择 bid/ask/vwap", { showStatsPane: true, statsRows: ["bid", "ask", "vwap"] }],
  ["stats + 子面板 delta+cvd", { showStatsPane: true, showDeltaPane: true, showCvdPane: true }],
  ["stats off（引擎出厂默认）", { showStatsPane: false }],
  // CERE-332 Side profile（引擎出厂关）：右缘 12% 独立缩放 profile 锚定最新 bar；type volume / delta / bidAsk（20% 宽）；与 VRVP 并存
  ["Side profile volume（latest，12%）", { showProfile: true }],
  ["Side profile delta", { showProfile: true, profileType: "delta" }],
  ["Side profile bidAsk 20%", { showProfile: true, profileType: "bidAsk", profileWidthPct: 20 }],
  ["Side profile + VRVP 并存", { showProfile: true, showVolumeProfile: true }],
  // CERE-341 Chart Settings 外观项（引擎出厂默认 = 旧画法，既有场景不变）：网格 / 现价线 / 字号 / 水印 / delta 蜡烛 / 渐变 / 时区
  ["grid 横关竖开", { gridHVisible: false, gridVVisible: true }],
  [
    "last price line 2px dash 6/2 direction 色",
    { lastPriceLine: { enabled: true, width: 2, dashLen: 6, gapLen: 2, color: "direction" } },
  ],
  [
    "last price line off",
    { lastPriceLine: { enabled: false, width: 1, dashLen: 4, gapLen: 3, color: "accent" } },
  ],
  [
    "fontSizes 13/13/12 + delta 面板",
    { fontSizes: { general: 13, legend: 13, axis: 12 }, showDeltaPane: true },
  ],
  [
    "watermark BTCUSDT · 1m 10% 120%",
    { watermark: { enabled: true, text: "BTCUSDT · 1m", opacity: 10, size: 120 } },
  ],
  ["candleColorMode delta（advanced 外框 + 影线）", { candleColorMode: "delta" }],
  [
    "candleColorMode delta LOD candles（barW 20）",
    { candleColorMode: "delta", barWidthDefault: 20 },
  ],
  ["bgGradient #0b0e13 → #1a1f2b", { bgGradient: { from: "#0b0e13", to: "#1a1f2b" } }],
  ["timeZone utc", { timeZone: "utc" }],
];

/** CERE-329：trades / time 簇需要档位带 trades / dwellMs；第 4 根 bar 故意不带（显示 —） */
export function scenarioBarsWithTrades(): FootprintBar[] {
  return scenarioBars().map((b, i) =>
    i === 3
      ? b
      : {
          ...b,
          levels: b.levels.map((l, j) => ({
            ...l,
            trades: 1 + i + j * 3,
            dwellMs: 400 * (1 + j) + 250 * i,
          })),
        },
  );
}

export const TRADES_CASES: ReadonlyArray<readonly [name: string, opts: EngineCtorOptions]> = [
  ["trades（mono）", { clusterKind: "trades" }],
  ["time（delta-tinted）", { clusterKind: "time", volumeColoring: "deltaTinted" }],
  // CERE-330：Color mode 按 trades / time 复用同一份 level.trades / dwellMs（第 4 根 bar 缺数据 → 最低档 alpha）
  ["colorMode trades（advanced bidAsk）", { colorMode: "trades" }],
  [
    "colorMode time（basic volume）",
    { cellShape: "basic", clusterKind: "volume", colorMode: "time" },
  ],
  // CERE-345：全部十二行（Trades / Time 第 4 根 bar 无数据 → —）
  ["stats 全部十二行（含 trades/time）", { showStatsPane: true, statsRows: [...STAT_ROW_KEYS] }],
  // CERE-332：trades / time 型 side profile 锚定最新 bar（第 4 根无 trades/dwellMs → 条长 0，只剩 VA 淡底 + 角标）；active 锚定无 hover 时也是最新
  ["Side profile trades（最新 bar 无数据）", { showProfile: true, profileType: "trades" }],
  ["Side profile time（最新 bar 无数据）", { showProfile: true, profileType: "time" }],
];

/** mid 上下各 depth 档的对称挂单簿 */
export function makeBook(mid: number, depth = 4): OrderBook {
  const bids: [number, number][] = [];
  const asks: [number, number][] = [];
  for (let k = 1; k <= depth; k++) {
    bids.push([Number((mid - k * TICK).toFixed(4)), 100 * k]);
    asks.push([Number((mid + k * TICK).toFixed(4)), 90 * k]);
  }
  return { bids, asks };
}
