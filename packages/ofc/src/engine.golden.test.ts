// engine.golden.test.ts —— 绘制调用流水的「黄金快照」回归（CERE-327 prefactor 的零视觉变化证据）。
//
// 用记录型 Canvas2D 替身把 draw() 的每一次 fillRect/strokeRect/fillText/stroke/... 连同调用时刻
// **与该操作相关的**样式状态全部录下来，按场景做 vitest 快照。重构前生成快照，重构后必须逐条相等——
// 这比像素 diff 更严格：任何顺序、坐标、颜色、字号的改动都会让快照失败。
//
// 「相关的」是 CERE-352 收紧后的口径：fillRect 记 fillStyle/globalAlpha，fillText 记
// fillStyle/font/textAlign/textBaseline/globalAlpha，依此类推；不再把与该操作无关的残留状态
// （例如一次 fillRect 发生时 ctx 上还留着的上一段文字的 font）铺进条目。收紧的理由与等价性证据见
// testing/record-harness.ts 的模块注释与 engine.recorder-oracle.test.ts。
//
// 录制装置与场景矩阵都在 testing/record-harness.ts，与 engine.recorder-oracle.test.ts 及
// bench/draw-census.test.ts 共用同一份实现。
//
// 场景覆盖：advanced/basic × bidAsk/delta/volume、LOD 三档、Naked POC、VRVP 侧栏、子面板（delta+cvd）+ 面板悬停、
// 热图 2D 回退 + 挂单墙 + 大单气泡 + VWAP/现价、主图悬停 tooltip、POC Marker 四态 / bar 级 VA / Session VA / developing POC（CERE-331）、
// 六种信号标签 + ATAS Cluster Search（CERE-337，信号出厂关 → 既有场景不受影响）。
// 更新快照（只在有意改变视觉时）：`npx vitest run src/engine.golden.test.ts -u`

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OrderflowChartEngine } from "./engine";
import {
  GOLDEN_CASES,
  TRADES_CASES,
  TICK,
  T0,
  bar,
  installDomStubs,
  makeBook,
  makeCanvas,
  pumpFrame,
  scenarioBars,
  scenarioBarsWithTrades,
  type DomStubs,
  type EngineCtorOptions,
} from "./testing/record-harness";

import { STAT_ROW_KEYS } from "./render/statistic-row";
import type { FootprintBar } from "./types";

let stubs: DomStubs;

beforeEach(() => {
  stubs = installDomStubs();
});

afterEach(() => {
  stubs.restore();
});

// 快照把数值参数取到 3 位小数，吸收浮点尾数噪声——与 CERE-352 收敛前的口径一致
const SNAPSHOT_RECORDER = { roundArgsTo: 3 } as const;

function mount(opts?: EngineCtorOptions, size: [number, number] = [900, 500]) {
  const made = makeCanvas(size[0], size[1], SNAPSHOT_RECORDER);
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, ...opts });
  engine.attach(made.canvas as unknown as HTMLCanvasElement);
  return { engine, ...made };
}

describe("draw() 调用流水黄金快照", () => {
  for (const [name, opts] of GOLDEN_CASES) {
    it(name, () => {
      const { engine, calls } = mount(opts);
      engine.setBars(scenarioBars(), TICK);
      engine.setLast(100.025);
      engine.setVwap(100.02);
      pumpFrame();
      expect(calls).toMatchSnapshot();
      engine.detach();
    });
  }

  for (const [name, opts] of TRADES_CASES) {
    it(name, () => {
      const { engine, calls } = mount(opts);
      engine.setBars(scenarioBarsWithTrades(), TICK);
      engine.setLast(100.025);
      engine.setVwap(100.02);
      pumpFrame();
      expect(calls).toMatchSnapshot();
      engine.detach();
    });
  }

  /** CERE-344 堆叠失衡：第 1 根卖堆叠（100.03..100.01，`[` 左缘）；第 2 根买堆叠（100.04..100.02，`]` 右缘）+ 单行卖失衡（100.00） */
  function stackedScenarioBars(): FootprintBar[] {
    return [
      bar(
        T0,
        [
          [100.04, 2, 2],
          [100.03, 30, 2],
          [100.02, 30, 2],
          [100.01, 30, 2],
          [100.0, 2, 2],
        ],
        [100.04, 100.0],
      ),
      bar(
        T0 + 60,
        [
          [100.04, 2, 30],
          [100.03, 2, 30],
          [100.02, 2, 30],
          [100.01, 2, 2],
          [100.0, 10, 2],
        ],
        [100.0, 100.04],
      ),
    ];
  }
  for (const [name, opts] of [
    ["imbalance 堆叠：tint + `]` / `[` 括号（默认开）", {}],
    [
      "imbalance highlights off + bracket off",
      { imbalanceCellHighlights: false, imbalanceStackBracket: false },
    ],
    [
      "imbalance onlyStacked + 自定义色 + basic delta",
      {
        imbalanceOnlyStacked: true,
        imbalanceBuyColor: "#123456",
        imbalanceSellColor: "#abcdef",
        cellShape: "basic",
        clusterKind: "delta",
      },
    ],
    [
      "imbalance horizontal ratio 5 maxAge 0",
      { imbalanceMethod: "horizontal", imbalanceRatio: 5, imbalanceMaxAge: 0 },
    ],
  ] as Array<[string, ConstructorParameters<typeof OrderflowChartEngine>[0]]>) {
    it(name, () => {
      const { engine, calls } = mount(opts);
      engine.setBars(stackedScenarioBars(), TICK);
      engine.setLast(100.025);
      pumpFrame();
      expect(calls).toMatchSnapshot();
      engine.detach();
    });
  }

  /** CERE-335 Retest Ray：第 1 根买堆叠 100.06..100.08（被第 2 根触及）+ 卖堆叠 100.01..100.03（被第 3 根触及）；
   *  第 2 根买堆叠 100.08..100.10 未被触及（naked → 射线延到轴列前）；第 3 根无失衡（触及 bar） */
  function rayScenarioBars(): FootprintBar[] {
    return [
      bar(
        T0,
        [
          [100.08, 2, 30],
          [100.07, 2, 30],
          [100.06, 2, 30],
          [100.05, 2, 2],
          [100.04, 2, 2],
          [100.03, 30, 2],
          [100.02, 30, 2],
          [100.01, 30, 2],
          [100.0, 2, 2],
        ],
        [100.0, 100.08],
      ),
      bar(
        T0 + 60,
        [
          [100.1, 2, 30],
          [100.09, 2, 30],
          [100.08, 2, 30],
          [100.07, 2, 2],
          [100.06, 2, 2],
        ],
        [100.06, 100.1],
      ),
      bar(
        T0 + 120,
        [
          [100.05, 4, 4],
          [100.04, 4, 4],
          [100.03, 4, 4],
          [100.02, 4, 4],
          [100.01, 4, 4],
          [100.0, 4, 4],
        ],
        [100.05, 100.0],
      ),
    ];
  }
  for (const [name, opts] of [
    ["retest ray 默认关（基线：只有 tint + 括号）", {}],
    ["retest ray on：naked 射线延到轴列前，已触及不画", { imbalanceRetestRay: true }],
    [
      "retest ray keepFilled（alpha 0.35，终点在触及 bar 中心）+ originBox",
      { imbalanceRetestRay: true, imbalanceKeepFilledRays: true, imbalanceOriginBox: true },
    ],
    [
      "retest ray maxFilledRays 1（只留最近触及的一段）",
      { imbalanceRetestRay: true, imbalanceKeepFilledRays: true, imbalanceMaxFilledRays: 1 },
    ],
    [
      "retest ray dashed 2px",
      { imbalanceRetestRay: true, imbalanceRayLineStyle: "dashed", imbalanceRayLineWidth: 2 },
    ],
  ] as Array<[string, ConstructorParameters<typeof OrderflowChartEngine>[0]]>) {
    it(name, () => {
      const { engine, calls } = mount(opts);
      engine.setBars(rayScenarioBars(), TICK);
      engine.setLast(100.025);
      pumpFrame();
      expect(calls).toMatchSnapshot();
      engine.detach();
    });
  }

  /** CERE-337：五根 bar 触发六种信号各 ≥ 1 次（IMB + UA@high / ABS↓ + EXH↓ / DIV↓ + HVN / EXH↑；进行中 bar 的 UA 被排除），
   *  阈值窗口缩到 2–3 根；Cluster Search 三条规则覆盖 fill / border / text 三种样式 */
  function signalScenarioBars(): FootprintBar[] {
    return [
      bar(
        T0,
        [
          [100.03, 5, 5],
          [100.02, 30, 30],
          [100.01, 10, 10],
          [100.0, 5, 5],
        ],
        [100.0, 100.02],
      ),
      bar(
        T0 + 60,
        [
          [100.05, 0, 3],
          [100.04, 1, 30],
          [100.03, 1, 30],
          [100.02, 1, 30],
          [100.01, 5, 5],
          [100.0, 4, 4],
        ],
        [100.0, 100.05],
      ),
      bar(
        T0 + 120,
        [
          [100.08, 20, 50],
          [100.07, 22, 50],
          [100.06, 18, 40],
          [100.05, 5, 5],
          [100.04, 5, 5],
          [100.03, 6, 4],
          [100.02, 5, 3],
        ],
        [100.03, 100.02],
      ),
      bar(
        T0 + 180,
        [
          [100.1, 40, 5],
          [100.09, 70, 50],
          [100.08, 30, 10],
          [100.07, 5, 5],
        ],
        [100.09, 100.07],
      ),
      bar(
        T0 + 240,
        [
          [100.09, 5, 5],
          [100.08, 5, 6],
          [100.07, 60, 80],
          [100.06, 50, 60],
          [100.05, 0, 80],
        ],
        [100.08, 100.09],
      ),
    ];
  }
  const SIGNALS_ON = {
    showSignals: true,
    divLookback: 2,
    exhVolWindow: 3,
    exhVolRatio: 1.5,
    hvnWindow: 3,
  } as const;
  const CLUSTER_SEARCH = [
    { volumeGte: 100, color: "#E4B33D", style: "fill" },
    { deltaLte: -30, color: "#3B7DD8", style: "border" },
    { askBidRatioGte: 5, color: "#FF9800", style: "text" },
  ] as const;
  for (const [name, opts] of [
    ["signals on（六种标签：IMB+UA / ABS↓+EXH↓ / DIV↓+HVN / EXH↑）", SIGNALS_ON],
    [
      "signals on + 六开关全关（只检测不画）",
      {
        ...SIGNALS_ON,
        signalMarkers: { abs: false, imb: false, div: false, exh: false, ua: false, hvn: false },
      },
    ],
    ["signals on + footer off（bar 底标签直接贴 chip）", { ...SIGNALS_ON, showFooter: false }],
    [
      "Cluster Search fill / border / text（signals off）",
      { clusterSearchRules: [...CLUSTER_SEARCH] },
    ],
    [
      "signals + Cluster Search + basic delta",
      {
        ...SIGNALS_ON,
        clusterSearchRules: [...CLUSTER_SEARCH],
        cellShape: "basic",
        clusterKind: "delta",
      },
    ],
  ] as Array<[string, ConstructorParameters<typeof OrderflowChartEngine>[0]]>) {
    it(name, () => {
      const { engine, calls } = mount(opts);
      engine.setBars(signalScenarioBars(), TICK);
      engine.setLast(100.06);
      pumpFrame();
      expect(calls).toMatchSnapshot();
      engine.detach();
    });
  }

  it("signals 悬停 tooltip SIGNALS 区（#3：DIV↓ + HVN + CS#1）", () => {
    const { engine, calls, listeners } = mount({
      ...SIGNALS_ON,
      clusterSearchRules: [...CLUSTER_SEARCH],
    });
    engine.setBars(signalScenarioBars(), TICK);
    engine.setLast(100.06);
    pumpFrame();
    calls.length = 0;
    // #3 的列 [676, 756)，中心 716
    listeners.get("pointermove")!({
      pointerId: 1,
      pointerType: "mouse",
      clientX: 716,
      clientY: 200,
    } as unknown as Event);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  it("热图 2D 回退 + 挂单墙 + 大单气泡", () => {
    const { engine, calls } = mount();
    const bars = scenarioBars();
    engine.setBars(bars, TICK);
    for (const b of bars) engine.pushBookSample(makeBook(b.close), b.time);
    engine.pushWalls([[bars[2].time, 100.04, 900]]);
    engine.pushPrints(
      [
        { price: bars[3].levels[1].price, size: 900, side: "buy" },
        { price: bars[3].levels[2].price, size: 700, side: "sell" },
      ],
      bars[3].time,
    );
    engine.setLast(100.025);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    expect(stubs.offscreen.map((c) => c.length)).toMatchSnapshot();
    engine.detach();
  });

  // CERE-338：Depth Profile（默认关）三种源 / Wall Signals（默认关）墙 · pulled · iceberg / Magnifier（默认开，悬停热图格）
  it("Depth Profile heatmap 源（length 150）", () => {
    const { engine, calls } = mount({ showDepthProfile: true, depthProfileLength: 150 });
    const bars = scenarioBars();
    engine.setBars(bars, TICK);
    for (const b of bars) engine.pushBookSample(makeBook(b.close), b.time);
    engine.setLast(100.025);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  it("Depth Profile both 源 vivid + live 深度", () => {
    const { engine, calls } = mount({
      showDepthProfile: true,
      depthProfileSource: "both",
      depthProfileBrightness: "vivid",
    });
    const bars = scenarioBars();
    engine.setBars(bars, TICK);
    for (const b of bars) engine.pushBookSample(makeBook(b.close), b.time);
    engine.setHeatmapProfileLiveDepth([
      100.01, 900, 0, 100.0, 300, 0, 100.03, 500, 1, 100.04, 700, 1,
    ]);
    engine.setLast(100.025);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  /** 九根同区间 bar：100.01 大买墙在 0,1,2 / 4,5,6 / 8 → 墙 ×2、第 3 根 pulled（low 100.02 未触及）、第 7 根吃掉、第 8 根 iceberg */
  function wallScenarioBars(): FootprintBar[] {
    return Array.from({ length: 9 }, (_, i) => {
      const low = i === 3 ? 100.02 : 100.0;
      const levels: Array<[number, number, number]> = [];
      for (let p = low; p <= 100.04 + 1e-9; p += TICK) levels.push([Number(p.toFixed(4)), 2, 2]);
      return bar(T0 + i * 60, levels, [low, 100.04]);
    });
  }
  it("Wall Signals（墙 / pulled / iceberg）", () => {
    const { engine, calls } = mount({ showWallSignals: true, wallMinNotional: 100_000 });
    const bars = wallScenarioBars();
    engine.setBars(bars, TICK);
    bars.forEach((b, i) => {
      const bids: [number, number][] = [[100.0, 10]];
      if ([0, 1, 2, 4, 5, 6, 8].includes(i)) bids.push([100.01, 5000]);
      engine.pushBookSample({ bids, asks: [[100.03, 10]] }, b.time);
    });
    engine.setLast(100.02);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  it("Magnifier 悬停热图格（默认开）", () => {
    const { engine, calls, listeners } = mount({ heatmapDepthUnit: "BTC" });
    const bars = scenarioBars();
    engine.setBars(bars, TICK);
    for (const b of bars) engine.pushBookSample(makeBook(b.close), b.time);
    engine.setLast(100.025);
    pumpFrame();
    calls.length = 0;
    // 最后一根 bar（close 100.0）的 ask 档 100.03（k=3 → 270）所在行：y 200 → 行 25
    listeners.get("pointermove")!({
      pointerId: 1,
      pointerType: "mouse",
      clientX: 796,
      clientY: 200,
    } as unknown as Event);
    pumpFrame();
    // 价格位数跟引擎 tick（scenarioBars 相邻档最小价差略小于 0.01 → 3 位），与 bar tooltip 的 `LEVEL @ 100.030` 同口径
    expect(
      calls.some(
        (c) =>
          c.fn === "fillText" &&
          /^Price: 100\.030? \| Time: \d\d:\d\d \| Depth: 270 BTC$/.test(
            String((c.args as unknown[])[0]),
          ),
      ),
    ).toBe(true);
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  // CERE-342 Tick · Heatmap chart type（引擎出厂 footprint → 既有场景不受影响）：tick 行 / 聚合 5 tick + 列宽 8 + 行高 6 / 悬停；chartType = candle
  function pushTickSnapshots(engine: OrderflowChartEngine, n = 8) {
    for (let i = 0; i < n; i++)
      engine.pushBookSnapshot(makeBook(100 + (i % 3) * TICK), T0 + 240 + i);
  }
  for (const [name, opts] of [
    [
      "Tick Heatmap（tick 行 · 列宽 4 · 8 snapshot）",
      { chartType: "tickHeatmap", heatmapDepthUnit: "BTC" },
    ],
    [
      "Tick Heatmap 聚合 5 tick · 列宽 8 · 行高 6",
      { chartType: "tickHeatmap", tickPriceGrouping: 5, tickColumnWidth: 8, tickRowHeight: 6 },
    ],
    [
      "Tick Heatmap + Depth Profile + VRVP + Delta 子面板（指标保留）",
      {
        chartType: "tickHeatmap",
        showDepthProfile: true,
        showVolumeProfile: true,
        showDeltaPane: true,
      },
    ],
  ] as Array<[string, ConstructorParameters<typeof OrderflowChartEngine>[0]]>) {
    it(name, () => {
      const { engine, calls } = mount(opts);
      engine.setBars(scenarioBars(), TICK);
      pushTickSnapshots(engine);
      engine.setLast(100.025);
      engine.setVwap(100.02);
      pumpFrame();
      expect(calls).toMatchSnapshot();
      expect(stubs.offscreen.map((c) => c.length)).toMatchSnapshot();
      engine.detach();
    });
  }

  it("Tick Heatmap 悬停（列时间标签 HH:MM:SS + 行网格价格 pill + Magnifier）", () => {
    const { engine, calls, listeners } = mount({
      chartType: "tickHeatmap",
      heatmapDepthUnit: "BTC",
    });
    engine.setBars(scenarioBars(), TICK);
    pushTickSnapshots(engine);
    engine.setLast(100.025);
    pumpFrame();
    calls.length = 0;
    // 最新列（slot 7，x ∈ [832, 836)）；y 200 落在现价上方几行
    listeners.get("pointermove")!({
      pointerId: 1,
      pointerType: "mouse",
      clientX: 834,
      clientY: 200,
    } as unknown as Event);
    pumpFrame();
    expect(
      calls.some(
        (c) =>
          c.fn === "fillText" &&
          /^Price: [\d.]+ \| Time: \d\d:\d\d:\d\d \| Depth: [\d.]+ BTC$/.test(
            String((c.args as unknown[])[0]),
          ),
      ),
    ).toBe(true);
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  it("chartType candle（只画蜡烛）", () => {
    const { engine, calls } = mount({ chartType: "candle" });
    engine.setBars(scenarioBars(), TICK);
    engine.setLast(100.025);
    engine.setVwap(100.02);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  it("主图悬停 POC 行 tooltip + 十字光标", () => {
    const { engine, calls, listeners } = mount({ showNakedPoc: true });
    engine.setBars(scenarioBars(), TICK);
    engine.setLast(100.025);
    pumpFrame();
    calls.length = 0;
    // 最后一根 bar 的 POC 行（100.02）中心：x = 836 − 40，y 由第一帧的金框 strokeRect 取
    listeners.get("pointermove")!({
      pointerId: 1,
      pointerType: "mouse",
      clientX: 796,
      clientY: 200,
    } as unknown as Event);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  // CERE-341：十字光标 dotted 2px + 主题 crosshair 色 + Magnet strong（横线 / pill 吸到最后一根 bar 的 OHLC 最近者）
  it("十字光标 dotted 2px #9598A1 + magnet strong", () => {
    const { engine, calls, listeners } = mount({
      crosshairStyle: "dotted",
      crosshairWidth: 2,
      crosshairMagnet: "strong",
    });
    engine.setTheme({ crosshair: "#9598A1" });
    engine.setBars(scenarioBars(), TICK);
    engine.setLast(100.025);
    pumpFrame();
    calls.length = 0;
    listeners.get("pointermove")!({
      pointerId: 1,
      pointerType: "mouse",
      clientX: 796,
      clientY: 200,
    } as unknown as Event);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  // CERE-341：Session levels——后两根 bar 晚 2h 跨 UTC 日界 → SH / SL 取新 session，PDC = 前一日最后收盘
  it("Session levels SH / SL / PDC（跨 UTC 日界）", () => {
    const { engine, calls } = mount({ sessionLevels: { high: true, low: true, prevClose: true } });
    engine.setBars(
      scenarioBars().map((b, i) => (i >= 2 ? { ...b, time: b.time + 7200 } : b)),
      TICK,
    );
    engine.setLast(100.025);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  // CERE-336：tooltipMode = cell → 指针所在档的六行单元版（Alt 按住态走同一分支）
  it("主图悬停 cell tooltip（tooltipMode cell）", () => {
    const { engine, calls, listeners } = mount({ tooltipMode: "cell" });
    engine.setBars(scenarioBars(), TICK);
    engine.setLast(100.025);
    pumpFrame();
    calls.length = 0;
    listeners.get("pointermove")!({
      pointerId: 1,
      pointerType: "mouse",
      clientX: 796,
      clientY: 200,
    } as unknown as Event);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  // CERE-332：profileBar = active → 悬停第 0 根 bar（xAt(0) = 736 − 320，中心 456）后 profile 锚定 #0（10/30/10）+ 主图 bar tooltip
  it("Side profile active 锚定悬停 bar", () => {
    const { engine, calls, listeners } = mount({ showProfile: true, profileBar: "active" });
    engine.setBars(scenarioBars(), TICK);
    engine.setLast(100.025);
    pumpFrame();
    calls.length = 0;
    listeners.get("pointermove")!({
      pointerId: 1,
      pointerType: "mouse",
      clientX: 456,
      clientY: 200,
    } as unknown as Event);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  // CERE-332：trades 型 + 指针落在 profile 区（x 790 ∈ [736, 836)）→ 行高亮 + 横线到轴 + 该档 cell tooltip（含 Trades / Time 行），不画竖线
  it("Side profile 悬停 profile 行 tooltip（trades）", () => {
    const { engine, calls, listeners } = mount({
      showProfile: true,
      profileType: "trades",
      profileBar: "active",
    });
    engine.setBars(scenarioBarsWithTrades(), TICK);
    engine.setLast(100.025);
    pumpFrame();
    // 先悬停第 2 根（有 trades）把锚点钉在 #2，再移入 profile 区
    listeners.get("pointermove")!({
      pointerId: 1,
      pointerType: "mouse",
      clientX: 616,
      clientY: 200,
    } as unknown as Event);
    pumpFrame();
    calls.length = 0;
    listeners.get("pointermove")!({
      pointerId: 1,
      pointerType: "mouse",
      clientX: 790,
      clientY: 200,
    } as unknown as Event);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  it("子面板悬停（delta 面板）", () => {
    const { engine, calls, listeners } = mount({ showDeltaPane: true, showCvdPane: true });
    engine.setBars(scenarioBars(), TICK);
    engine.setLast(100.025);
    pumpFrame();
    calls.length = 0;
    listeners.get("pointermove")!({
      pointerId: 1,
      pointerType: "mouse",
      clientX: 700,
      clientY: 300,
    } as unknown as Event);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  it("空数据", () => {
    const { engine, calls } = mount();
    engine.setLast(100);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  // CERE-333：累计线的累计重置——后两根 bar 晚 2h，跨 UTC 日界（T0 = 22:13:20Z）→ daily 在第 3 根重置，折线断开一段
  it("Delta strip 累计线 daily 重置（第 3 根跨 UTC 日界）", () => {
    const { engine, calls } = mount({
      showDeltaPane: true,
      showCumulativeLine: true,
      cumulativeReset: "daily",
    });
    engine.setBars(
      scenarioBars().map((b, i) => (i >= 2 ? { ...b, time: b.time + 7200 } : b)),
      TICK,
    );
    engine.setLast(100.025);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  // CERE-333：Delta strip 悬停——tooltip 文案不变（Bar n | Delta | Buy | Sell）+ 累计线开时面板头右侧 Σ 读数
  it("Delta strip 悬停 + 累计线 Σ", () => {
    const { engine, calls, listeners } = mount({ showDeltaPane: true, showCumulativeLine: true });
    engine.setBars(scenarioBars(), TICK);
    engine.setLast(100.025);
    pumpFrame();
    calls.length = 0;
    // 最后一根 bar 中心 x = 836 − 40；y 落在 Delta strip（avail 480 − 72 … 480）内
    listeners.get("pointermove")!({
      pointerId: 1,
      pointerType: "mouse",
      clientX: 796,
      clientY: 450,
    } as unknown as Event);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  // CERE-345 底部统计行的交互态：点标题折叠 / 面板悬停 tooltip（900×500：手柄 402..406，面板 top 406）
  it("stats 折叠（点标题）", () => {
    const { engine, calls, listeners } = mount({ showStatsPane: true });
    engine.setBars(scenarioBars(), TICK);
    engine.setLast(100.025);
    pumpFrame();
    calls.length = 0;
    const ev = (type: string, y: number) =>
      listeners.get(type)!({
        pointerId: 1,
        pointerType: "mouse",
        clientX: 100,
        clientY: y,
        preventDefault: () => {},
      } as unknown as Event);
    ev("pointerdown", 416);
    ev("pointerup", 416);
    pumpFrame();
    expect(engine.statsPaneCollapsed).toBe(true);
    expect(calls).toMatchSnapshot();
    engine.detach();
  });

  it("stats 面板悬停 tooltip", () => {
    const { engine, calls, listeners } = mount({ showStatsPane: true });
    engine.setBars(scenarioBars(), TICK);
    engine.setLast(100.025);
    pumpFrame();
    calls.length = 0;
    listeners.get("pointermove")!({
      pointerId: 1,
      pointerType: "mouse",
      clientX: 700,
      clientY: 450,
    } as unknown as Event);
    pumpFrame();
    expect(calls).toMatchSnapshot();
    engine.detach();
  });
});
