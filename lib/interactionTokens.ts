// interactionTokens —— 订单流「手感」统一常量表（issue #10 P0.5）
// 全部面板/引擎的动效时长/缓动/滚轮步长/悬停延迟/闪烁时长/气泡阈值/热力强度等魔法数字
// 收口到这一份 token，不再散落在各面板文件里。
//
// 语义边界（词汇表见 docs/ux/UX_DECISION_LEDGER.md）：
//   token = 全局专业默认值（本文件） —— 产品/领域给的出厂设定，跨面板共享
//   config = 用户按面板覆盖值（lib/panel-spec.ts 的 FieldSpec/PanelInstance.config）
// #8（设置 schema）落地后，FieldSpec.default 应直接从这里取值，不再各自硬编码默认值。
//
// 用户反馈 → 改哪类 token 的对照表见 docs/ux/UX_DECISION_LEDGER.md「回路」一节：
//   "DOM 太跳"      → density.compactRowHeight / motion.domLevelMoveMs
//   "气泡糊屏"      → visibility.maxTickBubbles / visibility.tickBubbleTtlMs / visibility.largeTradeMinNotional
//   "太网页了"      → density.* / motion.*
//
// 涨跌色铁律：本文件不定义任何颜色值——涨=--term-up 跌=--term-down，由主题 CSS 变量决定，
// 严禁在 token 或消费方硬编码红绿 hex/rgb。colorIntensity 类只管强度/透明度/阈值，不管色相。

/** 密度类：行高/列宽/间距等空间尺度 token */
export type DensityTokens = {
  /** DOM/足迹图等高密度阶梯的紧凑行高（px） */
  compactRowHeight: number
  /** 常规面板行高（px），非紧凑场景 */
  regularRowHeight: number
  /** OFC 单根 bar 的最小/最大宽度（px），对应 engine.ts MIN_BAR_W/MAX_BAR_W */
  barWidthMin: number
  barWidthMax: number
  /** OFC 默认 bar 宽度（px） */
  barWidthDefault: number
  /** 价格轴/时间轴的像素宽高，对应 engine.ts AXIS_W/AXIS_H */
  axisWidth: number
  axisHeight: number
  /** 热力图单列宽度（px）——列密度，对应 liquidity-heatmap.tsx 设置项 colWidth（issue #14） */
  heatmapColumnWidth: number
  /** 价格轴标签最小垂直间距（px）。label-small 为 10px 字号、实测行盒高 13px，
   *  留 3px 呼吸位 = 16px；标签抽稀按「间距 / 行高」向上取整，低于此值就压字。 */
  axisLabelMinSpacingPx: number
}

// 动效/手势数字的出处见 docs/ux/INTERACTION_MOTION_BASELINE.md（D-011：分层引用现成参照，不自创）：
//   A 层 图表手势 = lightweight-charts 5.2.1 源码常量 + 目标页实测互证
//   B1 层 离散状态切换 = Material 3 motion tokens（@material/web v0_192）+ 同一批实测校准
//   B2 层 直接操纵落位 = Apple SwiftUI 弹簧模型（bounce 0 临界阻尼，有文档定义）+ 时长取 M3 档
/** 动效类：时长/缓动曲线——承接 #9 全部交付物（主时钟插值原语 + 轮子选型 + reduced-motion） */
export type MotionTokens = {
  /** 成交闪烁（tape 新行注入/价格跳变高亮）衰减时长（ms） */
  tradeFlashDecayMs: number
  /** DOM 价格行平滑滚动/居中动画时长（ms） */
  domLevelMoveMs: number
  /** 面板/工作区切换过渡时长（ms），驱动 GSAP timeline/Flip 或 View Transitions */
  panelTransitionMs: number
  /** 悬停 tooltip 出现延迟（ms）。目标页实测 ≈510ms（cn.tradingview.com/chart/UkpUJ5dZ/，
   *  CDP 可信 hover + rAF 逐帧采样：opacity 在 513ms 起跳、659ms 到 1.0） */
  hoverDelayMs: number
  /** tooltip 淡入时长（ms）。目标页计算样式 `transition: opacity 0.15s` */
  tooltipFadeMs: number
  /** 菜单入场时长（ms）。目标页右键菜单 `transition: all 0s` / `animation: none` —— 瞬现，不做入场动画 */
  menuEnterMs: number
  /** 图表上悬浮控件（pane controls 一类）的淡入淡出时长（ms）。目标页实测 0.4s ease */
  paneControlFadeMs: number
  /** 直接操纵后的落位（拖放归位、吸附回弹）时长（ms）。模型取 Apple 弹簧 `bounce: 0`（临界阻尼，
   *  不过冲，有文档定义），时长不取 Apple 默认的 500ms——密集终端偏慢，改取 M3 `duration-medium2`。
   *  Web 侧用 `linear()` 采样弹簧曲线或走 WAAPI，禁止拿 cubic-bezier 硬凑弹簧。 */
  settleSpringMs: number
  /** 落位弹簧的 bounce（Apple 语义：0 = 临界阻尼无过冲，1 = 无阻尼振荡，负 = 过阻尼） */
  settleSpringBounce: number
  /** 默认缓动曲线（CSS easing 字符串，非颜色/尺寸） */
  defaultEasing: string
  /** 高频元素（tick 级刷新的价格/气泡）只允许改这两类 CSS 属性，不许过渡 layout 属性 */
  highFrequencyAllowedProps: readonly ['opacity', 'transform']
  /** 是否尊重 prefers-reduced-motion（全局开关，true 时上面各时长在渲染层应钳为 0 或最小值） */
  respectReducedMotion: boolean
}

/** 可见性/上限类：气泡、大单、ring buffer 等累积型渲染的硬上限——防止"糊屏"类回归 */
export type VisibilityTokens = {
  /** 每根 bar 最多画的大单气泡数，对应 engine.ts BUBBLES_PER_BAR */
  maxBubblesPerBar: number
  /** 全局保留的近期大单气泡数上限（滚动窗口），对应 engine.ts PRINTS_CAP */
  maxTickBubbles: number
  /** 单个气泡的存活时长（ms）——ring buffer TTL，超时逐出 */
  tickBubbleTtlMs: number
  /** 大单气泡触发阈值（手数），对应 engine.ts BUBBLE_MIN_SIZE */
  largeTradeMinNotional: number
  /** DOM/热力图可视行数上限（虚拟列表 viewport + buffer） */
  maxVisibleDomRows: number
  /** Tape 面板保留的逐笔行数上限 */
  maxTapeRows: number
  /** 热力图历史列数上限（ring buffer），对应 liquidity-heatmap.tsx MAX_COLS */
  maxHeatmapColumns: number
}

/** 交易安全类：默认锁定/确认框——产品红线，不因用户偏好改变 */
export type SafetyTokens = {
  /** 交易默认锁定（P0/P1 恒 true，产品红线） */
  tradingLockedByDefault: boolean
  /** 是否常驻显示 FIXTURE PLAYBACK 徽章（恒 true，不可关闭） */
  showFixtureBadge: boolean
  /** 一键平仓前是否强制二次确认 */
  confirmFlatten: boolean
  /** 反手前是否强制二次确认 */
  confirmReverse: boolean
  /** 撤全部挂单前是否强制二次确认 */
  confirmCancelAll: boolean
}

/** 颜色强度类：只管透明度/对比度/阈值，不管色相——色相恒由主题 CSS 变量决定 */
export type ColorIntensityTokens = {
  /** 热力图 alpha 上限（0-1），避免满值时刺眼糊图 */
  heatmapAlphaMax: number
  /** 热力图 alpha 下限（0-1），避免极小值完全不可见 */
  heatmapAlphaMin: number
  /** 足迹格失衡高亮的判定比例阈值（如 bid 量 ≥ 上一档 ask 量的 3 倍） */
  imbalanceRatio: number
  /** 连续失衡叠加（stacked imbalance）最小连续档数 */
  stackedImbalanceMinCount: number
  /** 大单气泡填充透明度 */
  bubbleFillAlpha: number
  /** 大单气泡描边透明度 */
  bubbleStrokeAlpha: number
  /** 热力图列衰减系数（每老一列 alpha 乘一次，1=不衰减）——issue #14，可按实例覆盖 */
  heatmapColumnDecay: number
  /** 热力图自适应强度的分位数基准（0-1，对每列峰值取分位做归一化分母）——issue #14 */
  heatmapIntensityPercentile: number
}

/** 排版类：字号/字重/数字对齐 */
export type TypographyTokens = {
  /** 订单流面板等宽数字字号（px） */
  monoFontSizePx: number
  /** 足迹图簇内数字字号（px），bar 太窄时会跳过渲染（见 FOOTPRINT_TEXT_MIN_W 关联判断） */
  footprintCellFontSizePx: number
  /** measureText 实测门槛前的廉价前置筛（px）——真正判定是 engine.ts draw() 里对格式化后的
   *  文本调用 ctx.measureText() 实测是否放得下 barW/2，这个值只用来在明显太窄时提前跳过 */
  footprintTextMinBarWidth: number
}

/** 层级类：弹层/tooltip/徽章的 z-index 分层，避免 FIXTURE 徽章被遮挡等回归 */
export type ZIndexTokens = {
  /** 画布内容层 */
  canvasContent: number
  /** DOM portal 化的 tooltip（渲染分层守则：tooltip 不在 canvas 里画） */
  tooltip: number
  /** FIXTURE PLAYBACK / PAPER / LIVE 徽章——必须高于设置 Modal，不可被遮挡 */
  statusBadge: number
  /** 确认类 Modal（Flatten/Reverse/Cancel All） */
  confirmModal: number
}

/** 命中区类：可点击元素的最小尺寸，保证触屏/高密度场景仍可点准 */
export type HitTargetTokens = {
  /** 按钮/图标最小点击区域（px，正方形边长） */
  minTapSizePx: number
  /** 列宽调整把手的可命中宽度（px） */
  columnResizeHandlePx: number
}

/** Smart Tape 类：Tape/Time&Sales 专业化出厂默认（issue #15，spec=docs/ux/atas-capture/smart-tape.md）。
 * 标注「推断」的字段 = ATAS 原厂文档信息缺口（spec 文档缺口章节），按工程推断给默认，可实例覆盖。 */
export type TapeTokens = {
  /** 大单高亮基础阈值（手）——原 tape.tsx BLOCK_SIZE 硬编码迁移（#10 尾巴） */
  largeTradeThreshold: number
  /** 大单分级倍数 [T1,T2,T3]：size ≥ 阈值×倍数 落入对应档（1/2/3 档）。推断：ATAS 未文档化分级倍数 */
  largeTradeTierMultipliers: readonly [number, number, number]
  /** 聚合打印（Show Cumulative Ticks）默认开启——spec C 节推断默认开启（博客称核心差异化能力） */
  aggregationEnabled: boolean
  /** 累计打印过滤最小手数（0=不过滤） */
  cumulativeMinVolume: number
  /** 累计打印过滤最大手数（0=无上限，对齐 Big Trades 模块「0=no limit」惯例） */
  cumulativeMaxVolume: number
  /** 分离打印过滤范围（仅聚合关闭时生效——官方文档明确约束） */
  separatedMinVolume: number
  separatedMaxVolume: number
  /** 过滤未命中行的降权透明度——spec 交互#6 推断决策：降权不移除，避免用户误以为数据丢失 */
  filteredRowOpacity: number
  /** Speed of Tape 滚动统计窗口（ms）。推断：speed-of-tape 原厂页面正文抓取失败（spec D 节信息缺口） */
  speedWindowMs: number
  /** Speed of Tape 等级阈值（笔/秒）：≥[0]活跃 ≥[1]急速 ≥[2]爆发，未达[0]=平静。推断（同上缺口） */
  speedLevelThresholds: readonly [number, number, number]
  /** Speed of Tape 采样缓冲上限（ring buffer 封顶，防内存增长） */
  speedSampleCap: number
  /** tape 行高（px）——面板当前视觉基线，可实例覆盖 */
  rowHeightPx: number
  /** 默认显示 Speed of Tape 指示条 */
  showSpeedIndicator: boolean
  /** 默认显示成交额列（notional = price×size） */
  showNotionalColumn: boolean
  /** 成交量数值缩写（ATAS minimizeVolumeValues；本仓走既有 fmtVolume 万/亿 中文格式） */
  minimizeVolumeValues: boolean
}

export type InteractionTokens = {
  density: DensityTokens
  motion: MotionTokens
  visibility: VisibilityTokens
  safety: SafetyTokens
  colorIntensity: ColorIntensityTokens
  typography: TypographyTokens
  zIndex: ZIndexTokens
  hitTargets: HitTargetTokens
  tape: TapeTokens
}

// ─────────────────────────────────────────────────────────────────────────
// 专业默认值——来源：docs/ux/atas-capture/*.md 参数表 + docs/ux/UX_DECISION_LEDGER.md 已锁决策
// + 2026-07-03 session 修复的 4 个已知回归（bubble 300/3/90 来自 commit 3809eda）。
// ─────────────────────────────────────────────────────────────────────────

export const INTERACTION_TOKENS: InteractionTokens = {
  density: {
    compactRowHeight: 18,
    regularRowHeight: 24,
    barWidthMin: 6,
    barWidthMax: 200, // PRD v2：TapeDelta 截图里 5m bar 宽 ≈ 110px，上限要容得下
    barWidthDefault: 84, // 22→56→60→84：PRD v2 RENDERING-SPEC §4 LOD ≥ 64px 才出数字 + footer；84 = chip 60 + 两侧各 12 留白
    axisWidth: 64,
    axisHeight: 20,
    heatmapColumnWidth: 3,
    axisLabelMinSpacingPx: 16,
  },
  motion: {
    tradeFlashDecayMs: 400,
    domLevelMoveMs: 80,
    panelTransitionMs: 200,
    hoverDelayMs: 500,
    tooltipFadeMs: 150,
    menuEnterMs: 0,
    paneControlFadeMs: 400,
    settleSpringMs: 300,
    settleSpringBounce: 0,
    defaultEasing: 'ease-out',
    highFrequencyAllowedProps: ['opacity', 'transform'] as const,
    respectReducedMotion: true,
  },
  visibility: {
    maxBubblesPerBar: 3,
    maxTickBubbles: 120,
    tickBubbleTtlMs: 900,
    largeTradeMinNotional: 300,
    maxVisibleDomRows: 28,
    maxTapeRows: 44,
    maxHeatmapColumns: 600,
  },
  safety: {
    tradingLockedByDefault: true,
    showFixtureBadge: true,
    confirmFlatten: true,
    confirmReverse: true,
    confirmCancelAll: true,
  },
  colorIntensity: {
    heatmapAlphaMax: 0.78,
    heatmapAlphaMin: 0.08,
    imbalanceRatio: 3.0,
    stackedImbalanceMinCount: 3,
    bubbleFillAlpha: 0.28,
    bubbleStrokeAlpha: 0.8,
    // 0.998^599 ≈ 0.30：满窗（600 列）最老一列衰减到 ~30% 亮度，历史仍可读但不与新列争焦点
    heatmapColumnDecay: 0.998,
    heatmapIntensityPercentile: 0.99,
  },
  typography: {
    monoFontSizePx: 10,
    footprintCellFontSizePx: 10,
    footprintTextMinBarWidth: 26, // issue #ofc-visual-parity F2 round 2：回退——真正的显示判定已改成 measureText 实测是否放得下（见 engine.ts draw()），这里只是省一次 measureText 调用的廉价前置筛，不再是唯一门槛；56px 的新默认 bar 宽下这个筛选值本身也不太会成为瓶颈
  },
  zIndex: {
    canvasContent: 0,
    tooltip: 20,
    statusBadge: 30,
    confirmModal: 40,
  },
  hitTargets: {
    minTapSizePx: 24,
    columnResizeHandlePx: 6,
  },
  tape: {
    largeTradeThreshold: 100, // 原 tape.tsx BLOCK_SIZE=100 原值迁移，视觉行为不变
    largeTradeTierMultipliers: [1, 4, 12] as const, // 推断：100/400/1200 手三档
    aggregationEnabled: true,
    cumulativeMinVolume: 0,
    cumulativeMaxVolume: 0,
    separatedMinVolume: 0,
    separatedMaxVolume: 0,
    filteredRowOpacity: 0.4, // spec 交互#6：v1 降权透明度 40%
    speedWindowMs: 5000, // 推断：5s 滚动窗口，够平滑又能反映突变
    speedLevelThresholds: [2, 6, 12] as const, // 推断：fixture 节拍 500ms×1-4 笔 ≈ 2-8 笔/s 常态
    speedSampleCap: 64, // 5s 窗口 @500ms 节拍仅需 10 样本，64 留足 clock 加速余量
    rowHeightPx: 22, // 原 terminal.css .tape-row height:22px 原值迁移
    showSpeedIndicator: true,
    showNotionalColumn: true,
    minimizeVolumeValues: true,
  },
}

/** prefers-reduced-motion 生效时的钳位：把 motion 时长归零/降到最小可感知阈值 */
export function applyReducedMotion(tokens: MotionTokens): MotionTokens {
  return {
    ...tokens,
    tradeFlashDecayMs: 0,
    domLevelMoveMs: 0,
    panelTransitionMs: 0,
    hoverDelayMs: tokens.hoverDelayMs, // 悬停延迟不属于"动效"，不受 reduced-motion 影响
    tooltipFadeMs: 0,
    menuEnterMs: 0,
    paneControlFadeMs: 0,
    settleSpringMs: 0,
    settleSpringBounce: 0,
  }
}

/** 运行时探测用户系统级 prefers-reduced-motion 偏好（SSR-safe：无 window 时按 false 处理） */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** 供渲染层统一取用的入口：按当前环境自动决定是否应用 reduced-motion 钳位 */
export function getEffectiveMotionTokens(tokens: InteractionTokens = INTERACTION_TOKENS): MotionTokens {
  if (tokens.motion.respectReducedMotion && prefersReducedMotion()) {
    return applyReducedMotion(tokens.motion)
  }
  return tokens.motion
}
