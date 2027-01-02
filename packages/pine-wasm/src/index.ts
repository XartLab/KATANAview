// SPDX-License-Identifier: GPL-3.0-only
// Pine Script v6 引擎（wasm/pine.wasm，来历见 README.md）的加载器。宿主把 .wasm 的字节交进来（浏览器 fetch、Node 读文件，
// 这里不碰 DOM 与 Node 内置），拿回一个能反复跑脚本的引擎。
// 引擎是 wasm32-unknown-unknown：它用时钟给脚本计超时，裸目标的 std 没有时钟、一调就崩，所以时钟由宿主给（loadPine 里的 katana.now_ms、
// katana.epoch_ms）。除此以外不向宿主要任何东西；没有文件、没有网络。

/** 一根 K 线：开盘时间（毫秒）、开、高、低、收、量。 */
export type PineBar = readonly [time: number, open: number, high: number, low: number, close: number, volume: number]

/** 编译器的一条诊断；行、列从 1 起，offset 是 UTF-16 偏移（照上游）。文案里上游的产品名已换成中性说法（Rust 导出层，output.rs 的 neutral）。 */
export type PineDiagnostic = {
  code: string
  severity: 'error' | 'warning'
  category: 'lexical' | 'syntax' | 'semantic' | 'unsupported' | 'resource' | 'runtime' | 'cancellation'
  message: string
  range: { start: PinePosition; end: PinePosition }
}
export type PinePosition = { line: number; column: number; offset: number }

/** 脚本里声明的一个输入参数（`input.*`）。color 与 options 里的颜色是 `#rrggbbaa`。control 不是 standard 的（品种、周期、时段、多行文本）宿主不给改。 */
export type PineInput = {
  id: string
  kind: 'int' | 'float' | 'bool' | 'string' | 'color' | 'source'
  control: 'standard' | 'price' | 'symbol' | 'timeframe' | 'session' | 'text_area'
  default: number | boolean | string | null
  title: string | null
  tooltip: string | null
  group: string | null
  min: number | null
  max: number | null
  step: number | null
  options: (number | boolean | string | null)[] | null
  option_titles: string[] | null
}

export type PineDeclaration = {
  title: string
  short_title: string | null
  overlay: boolean
  precision: number | null
  kind: 'indicator' | 'strategy' | 'library'
}

export type PinePlotStyle =
  | 'line'
  | 'stepline'
  | 'histogram'
  | 'columns'
  | 'area'
  | 'circles'
  | 'cross'
  | 'stepline_diamond'

/** 一条 plot：values 逐根，offset 没套（往后挪出最后一根的部分要画到未来，宿主按 offset 挪）。颜色 `#rrggbbaa`。 */
export type PinePlot = {
  id: number
  title: string | null
  style: PinePlotStyle
  color: string
  line_width: number
  values: (number | null)[]
  colors: (string | null)[]
  /** 在窗格里显示；false（display.none）的线不画，只作填充的边。 */
  shown: boolean
  hist_base: number
  offset: number
  force_overlay: boolean
}

export type PineHLine = {
  id: number
  value: number | null
  color: string
  title: string | null
  style: 'solid' | 'dotted' | 'dashed'
}

export type PineMarkerPoint = {
  bar: number
  price: number | null
  color: string | null
  text: string | null
  text_color: string | null
}

/** shape：`shape.triangleup` 这样的 Pine 名字；location：abovebar、belowbar、top、bottom、absolute。 */
export type PineMarker = {
  id: number
  title: string | null
  shape: string
  location: 'abovebar' | 'belowbar' | 'top' | 'bottom' | 'absolute'
  character: boolean
  shown: boolean
  force_overlay: boolean
  points: PineMarkerPoint[]
}

export type PineFill = {
  id: number
  plot_a: number
  plot_b: number
  title: string | null
  colors: (string | null)[]
  /** 渐变填充（宿主先不画）。 */
  gradient: boolean
}

export type PineColorSeries = { title: string | null; colors: (string | null)[] }

/** 一根蜡烛：[开, 高, 低, 收, 颜色]，null 是这一根不画。 */
export type PineCandle = {
  id: number
  title: string | null
  bar_style: boolean
  shown: boolean
  force_overlay?: boolean
  bars: ([number, number, number, number, string | null] | null)[]
}

/** 还没接到图上的输出各有多少个（表格、箭头、折线、线填充）。 */
export type PineUnrendered = Record<'tables' | 'arrows' | 'polylines' | 'linefills', number>

type PineExtend = 'none' | 'left' | 'right' | 'both'
/** 画图对象的共有字段：x 坐标是 K 线序号，颜色是 `#rrggbbaa`。 */
type PineDrawn = { force_overlay: boolean }
export type PineLine = PineDrawn & {
  x1: number
  y1: number
  x2: number
  y2: number
  color: string
  width: number
  style: string
  extend: PineExtend
}
export type PineLabel = PineDrawn & {
  x: number
  y: number | null
  yloc: 'price' | 'abovebar' | 'belowbar'
  text: string
  color: string | null
  text_color: string
  /** label.style_* 去掉前缀。 */
  style: string
}
export type PineBox = PineDrawn & {
  left: number
  top: number
  right: number
  bottom: number
  fill: string | null
  border: string | null
  border_width: number
  style: string
  extend: PineExtend
  text: string
  text_color: string
  text_align: 'left' | 'center' | 'right'
}
export type PineSize = 'auto' | 'tiny' | 'small' | 'normal' | 'large' | 'huge' | number
export type PineTextAlign = 'left' | 'center' | 'right' | 'top' | 'bottom'
export type PineTablePosition =
  | 'top_left'
  | 'top_center'
  | 'top_right'
  | 'middle_left'
  | 'middle_center'
  | 'middle_right'
  | 'bottom_left'
  | 'bottom_center'
  | 'bottom_right'
export type PineTableCell = {
  column: number
  row: number
  text: string
  text_color: string
  bgcolor: string | null
  text_size: PineSize
  colspan: number
  rowspan: number
  halign: PineTextAlign
  valign: PineTextAlign
  width: number | null
  height: number | null
  tooltip: string
}
export type PineTable = PineDrawn & {
  id: number
  position: PineTablePosition
  columns: number
  rows: number
  bgcolor: string | null
  border_color: string | null
  border_width: number
  frame_color: string | null
  frame_width: number
  cells: PineTableCell[]
}
export type PinePolylinePoint = { x: number; y: number | null }
export type PinePolyline = PineDrawn & {
  points: PinePolylinePoint[]
  closed: boolean
  line_color: string | null
  fill_color: string | null
  style: string
  width: number
  curved: boolean
}
export type PineLinefillSpan = {
  x1: number
  y1: number | null
  x2: number
  y2: number | null
  extend: PineExtend
}
export type PineLinefill = PineDrawn & {
  line1: PineLinefillSpan
  line2: PineLinefillSpan
  color: string
}

/** 已平的交易在前，没平的在后（出场编号、时间、位置和价格是 null，profit 按最后一根收盘估）。max_runup、max_drawdown 是正数（金额）。 */
export type PineStrategyTrade = {
  id: number
  entry_id: string
  /** 开仓单序号和不含滑点的路径位置。0 开盘，1–3 盘中，4 收盘。 */
  entry_sequence: number
  entry_point: [number, number]
  exit_point: [number, number] | null
  exit_id: string | null
  entry_comment?: string
  exit_comment?: string
  long: boolean
  quantity: number
  entry_bar: number
  entry_time: number
  entry_price: number
  exit_bar: number | null
  exit_time: number | null
  exit_price: number | null
  /** 已平的是进出两笔的手续费合计，没平的只有进场那一笔。 */
  commission: number
  /** 净盈亏（扣手续费）。 */
  profit: number
  max_runup: number
  max_drawdown: number
}

export type PineStrategy = {
  initial_capital: number
  trades: PineStrategyTrade[]
  /** 最后一根收盘时脚本新提交且未撤销的订单，含收盘即成交的单。 */
  intents?: NonNullable<PineStrategy['pending']>
  pyramiding?: number
  allowed_long?: boolean | null
  /** 最后一根结束时仍在挂的订单。kind 是 Pine 的函数名，long 只用于 entry 和 order。 */
  pending?: {
    id: string
    kind: string
    long?: boolean
    quantity?: number
    limit?: number
    stop?: number
    comment?: string
    from?: string
    /** 止盈、止损距离以最小价格变动的跳数计。 */
    profit?: number
    loss?: number
    /** 平仓数量占仓位的百分比。 */
    percent?: number
  }[]
  /** trades 里前几笔是已平的。 */
  closed: number
  /** 每根收盘后的权益，跟 K 线一一对应。 */
  equity: (number | null)[]
  open_profit: number
  /** 夏普比率（按月收益率相对 risk_free_rate 计算；样本不足时为 null）。 */
  sharpe_ratio?: number | null
  /** 索提诺比率（按月收益率下行波动计算；样本不足时为 null）。 */
  sortino_ratio?: number | null
  /** 买入持有同期收益率（自首笔入场价到末根收盘价，0.1 表示 10%；无成交时为 null）。 */
  buy_and_hold_return?: number | null
  /** 卡玛比率（年化收益率 / 最大权益回撤比例）。 */
  calmar_ratio?: number | null
  /** 盈亏比（平均盈利 / 平均亏损）。 */
  payoff_ratio?: number | null
  /** 恢复因子（总盈亏 / 最大回撤金额）。 */
  recovery_factor?: number | null
  /** 年化复合收益率（CAGR，0.1 表示 10%）。 */
  annual_return?: number | null
  /** 日收益年化波动率（0.1 表示 10%）。 */
  annual_volatility?: number | null
  /** Omega 比率（正日收益之和 / 负日收益绝对值之和）。 */
  omega_ratio?: number | null
  /** 声明的无风险年利率（%，默认 2）。 */
  risk_free_rate?: number
  /** 当前持仓的保证金强平价（空仓、未启用保证金或 100% 保证金多单时为 null）。 */
  margin_liquidation_price?: number | null
  /**
   * 保证金：多、空各按百分之几检查（0 是不查），declared 是脚本自己写了 margin_long / margin_short。
   * 没写的用 Pine v6 的默认 100：开仓要的钱超过权益的单子不成交，权益低于所需保证金按 TradingView 的公式强平（成交的 exit_id 是 "Margin call"）。
   */
  margin: { long: number; short: number; declared: boolean }
  /** 权益到 0 或以下的那一根（time 是它的开盘时间）：当场按那个价全平（exit_id 是 "Ruined"），之后不再开仓。short 是亏过本金、不记到账户的部分。没亏光是 null。 */
  ruin: { bar: number; time: number; short: number } | null
  /** 资金不够没成交的入场单：needed 是成交后的仓位要的保证金，available 是那时的权益。 */
  rejected: PineRejectedEntry[]
}

export type PineRejectedEntry = {
  bar: number
  time: number
  id: string
  long: boolean
  quantity: number
  price: number
  needed: number
  available: number
}

/** 性能分析（run 传 profile 时才有）：share 是这一行（含它里面的块）占总耗时的比例。 */
export type PineProfile = {
  bars: number
  total_ms: number
  lines: { line: number; executions: number; share: number }[]
}

/** 断点处的变量。value 是 null 表示这一根还没执行到它的声明。 */
export type PineStop = {
  line: number
  bar_index: number
  time: number
  /** 停在用户函数里时是它的名字（带括号），顶层是 null。 */
  function: string | null
  watches: PineWatch[]
  groups: {
    group: 'local' | 'global' | 'persistent'
    variables: { name: string; value: string | null; type: string }[]
  }[]
}

export type PineInspectResult =
  | { ok: true; stop: PineStop | null; requests: PineSeriesKey[] }
  | { ok: false; diagnostics?: PineDiagnostic[]; error?: string }

export type PineVisual = PineLogged & {
  profile?: PineProfile
  ok: true
  declaration: PineDeclaration
  inputs: PineInput[]
  /** 编译通过但有的提醒（警告）。 */
  warnings: PineDiagnostic[]
  bars: number
  overlay: boolean
  plots: PinePlot[]
  hlines: PineHLine[]
  markers: PineMarker[]
  fills: PineFill[]
  backgrounds: PineColorSeries[]
  bar_colors: PineColorSeries[]
  candles: PineCandle[]
  lines: PineLine[]
  labels: PineLabel[]
  boxes: PineBox[]
  tables?: PineTable[]
  polylines?: PinePolyline[]
  linefills?: PineLinefill[]
  unrendered: PineUnrendered
  strategy: PineStrategy | null
  /** 脚本用 `request.security` 要了、这一遍没给数据的其他品种：它们按没有数据算的，给了（PineRun.series）再跑一遍。 */
  requests: PineSeriesKey[]
}

/** `request.security` 要读的一串 K 线：脚本里写的品种代码，interval 是一根的秒数（月按 30 天）。 */
export type PineSeriesKey = { symbol: string; interval: number }

/** 宿主取来的一串。bars 只放已收盘的 K 线，旧的在前；null 是取不到。 */
export type PineSeries = PineSeriesKey & { bars: readonly PineSeriesBar[] | null }

/** K 线末尾多一个收盘时刻（ms）：引擎到这一刻才让脚本看到它。 */
export type PineSeriesBar = readonly [...PineBar, closeTime: number]

export type PineResult =
  | PineVisual
  | ({ ok: false; diagnostics?: PineDiagnostic[]; error?: string; requests?: PineSeriesKey[] } & PineLogged)

/** `log.info / warning / error` 写的一条。 */
export type PineLog = {
  level: 'info' | 'warning' | 'error'
  /** K 线序号；request 里写的记在请求那一根开始处的图上 K 线。 */
  bar: number
  /** 源码行，从 1 起。 */
  line?: number
  /** 超过 4096 个字符的截断，以 `…` 结尾。 */
  message: string
}

/** 没写过日志时两个字段都没有。运行时出错的结果带出错前写的。 */
export type PineLogged = {
  logs?: PineLog[]
  /** 只留最近 10000 条，之前挤掉的条数。 */
  logsDropped?: number
}

export type PineExit = {
  id: string
  units: number
  stop: number | null
  limit: number | null
  profit: number | null
  loss: number | null
}

type PineEntry = { key: number; id: string; comment: string; fresh: boolean; exits: PineExit[] }
export type PineTarget = {
  /** 已成交脚本数量。target 和各批 units 用每次入场为一份，包含待执行市价单。 */
  position: number
  target: number
  lots: (PineEntry & { units: number })[]
  pending: (PineEntry & {
    long: boolean
    stop: number | null
    limit: number | null
    cancel: string | null
    target: number
  })[]
}
export type PineTargets =
  | Extract<PineResult, { ok: false }>
  | { ok: true; targets: PineTarget[]; requests: PineSeriesKey[] }

export type PineBreakpoint = {
  line: number
  bar: number
  /** 停下以后依次再走：into 进函数、over 跨过、out 跳出。 */
  steps?: readonly PineStep[]
  /** 停下时要算的表达式（只读，改不了脚本里的变量）。 */
  watches?: readonly string[]
}

export type PineStep = 'into' | 'over' | 'out'

export type PineWatch = { expression: string; value?: string; error?: string }

export type PineRun = {
  source: string
  /** 每根六个数；也可以直接给打平的 Float64Array（time、open、high、low、close、volume 依次，Worker 里省一次拷贝）。 */
  bars: readonly PineBar[] | Float64Array
  /** 一根的时长（毫秒）。 */
  intervalMs: number
  /** 品种代码，脚本里的 syminfo.ticker。 */
  ticker: string
  /** 最小价位，脚本里的 syminfo.mintick。 */
  tick: number
  /** 输入参数的值 `{输入 id: 值}`，没给的用脚本里的默认；类型对不上的也用默认。 */
  inputs?: Readonly<Record<string, number | boolean | string>>
  /** 其他品种的数据，见 PineVisual.requests。 */
  series?: readonly PineSeries[]
  /** 记每行的执行次数与耗时，结果带 profile。 */
  profile?: boolean
  /** 交回 `log.*()` 写的消息，默认交；铺参数这类只看数字的跑法传 false。 */
  logs?: boolean
}

/** 自带指标的源码（同步取，不用等 wasm）：id 就是文件名，跟 `bundled()` 的 id 一一对应（单测对过）。上游注释里的产品名换成了中性说法。 */
const BUNDLED_FILES = import.meta.env
  ? (import.meta.glob('../upstream/src/model/pine/bundled/*.pine', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>)
  : {}

export const BUNDLED_SOURCES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(BUNDLED_FILES).map(([path, source]) => [
    path.slice(path.lastIndexOf('/') + 1, -'.pine'.length),
    source.replaceAll('DegenView', 'KATANAview'),
  ]),
)

/** 一个自带的 Pine 指标（上游随应用带的 22 个，原创于各指标的公开定义，GPL-3.0-only）。 */
export type PineBundled = {
  id: string
  name: string
  /** Trend、Momentum、Volatility、VolumeFlow、Structure。 */
  family: string
  summary: string
  description: string
  aliases: string[]
  /** 画在主图上（true）还是自己一个副图。 */
  overlay: boolean
  source: string
}

/** 时段统计的问题：一天里发生的哪件事（上游 Outcome 的稳定名字）。 */
export const SESSION_OUTCOMES = [
  'gap_fill',
  'day_up',
  'prior_high_break',
  'prior_low_break',
  'first_bar_high_break',
  'first_bar_low_break',
] as const
export type SessionOutcome = (typeof SESSION_OUTCOMES)[number]

export type SessionSide = 'any' | 'up' | 'down'

/** 哪些天算进样本；没给的不限制。gap_*_pct 是缺口占前收的百分比（不看正负）。 */
export type SessionFilter = {
  weekdays?: ('Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun')[]
  gap?: SessionSide
  gap_min_pct?: number
  gap_max_pct?: number
  prior_day?: SessionSide
}

/** 命中次数与样本数；n 为 0 时 proportion 与 interval 是 null。interval 是 95% Wilson 区间。 */
export type SessionEstimate = {
  hits: number
  n: number
  proportion: number | null
  interval: [number, number] | null
}

export type SessionStatsRequest = {
  /** 每根六个数（time、open、high、low、close、volume），最旧的在前；可以是打平的 Float64Array。 */
  bars: readonly PineBar[] | Float64Array
  /** 一根的时长（毫秒）：小于一天按交易日分组，等于一天一根算一天，大于一天不给答案。 */
  barMs: number
  /** 美股：常规时段（纽约 9:30–16:00）算一天；其余市场按 UTC 日历日。 */
  usStock: boolean
  outcome: SessionOutcome
  filter?: SessionFilter
}

export type SessionStatsResult =
  | {
      ok: true
      outcome: SessionOutcome
      intraday: boolean
      /** 在这些 K 线里找到的交易日数（不管合不合条件）。 */
      sessions: number
      /** 第一天与最后一天，[年, 月, 日]。 */
      span: [[number, number, number], [number, number, number]] | null
      estimate: SessionEstimate
      /** 样本分成较早与较晚两半各算一遍；某一半不足 10 天是 null。agree：两半的区间有重叠。 */
      stability: { older: SessionEstimate; newer: SessionEstimate; agree: boolean } | null
      per_year: { year: number; estimate: SessionEstimate }[]
      /** 结果发生在一天里的第几根（0 是第一根）的分位数；只有带时刻的问题、有命中时才有。 */
      timing: { n: number; median: number; p25: number; p75: number; p90: number } | null
      notes: ('boundary_open' | 'no_gaps')[]
    }
  | {
      ok: false
      /** no_bars 没有 K 线；too_coarse 比日线粗；needs_intraday 这个问题要小时线；unknown_outcome、bad_filter 是请求写错了。 */
      reason: 'no_bars' | 'too_coarse' | 'needs_intraday' | 'unknown_outcome' | 'bad_filter'
    }

/** 光标处的名字（编辑器的跳转定义与改名）。所有位置是 JS 字符串的 UTF-16 偏移（半开区间 [起, 止)），可以直接用在 textarea 的 selectionStart 上。 */
export type PineSymbol =
  | { found: false }
  | {
      found: true
      name: string
      /** variable、parameter、loop variable、function、method、type、enum、import alias（上游的叫法）。 */
      kind: string
      /** 光标所在的那个名字的范围。 */
      range: [number, number] | null
      declaration: [number, number]
      /** 光标在一处使用上时，它的声明；光标就在声明上是 null。 */
      definition: [number, number] | null
      /** 声明与所有使用（重载的函数一起），按位置排。 */
      occurrences: [number, number][]
      /** 给了新名字才有：改成功交回要替换的 [起, 止, 新文字]（按位置排），不行说原因（invalid：不是合法的名字，message 是上游的英文原因；conflict：会跟别的名字混）。 */
      rename?:
        | { ok: true; edits: [number, number, string][] }
        | { ok: false; reason: 'invalid'; message: string }
        | { ok: false; reason: 'conflict' }
    }

export type PineEngine = {
  /** 时段统计：一个问题（缺口回补、前日高低突破……）在这些 K 线覆盖的交易日里发生的频率，带样本数与 95% 区间。历史频率，不是预测。 */
  sessionStats: (request: SessionStatsRequest) => SessionStatsResult
  /** offset：光标的 UTF-16 偏移；newName：要改的新名字（不给就不算改名）。 */
  symbol: (source: string, offset: number, newName?: string) => PineSymbol
  run: (request: PineRun) => PineResult
  targets: (request: PineRun, first: number) => PineTargets
  /** 在第 bar 根（从 0 数）第 line 行执行前停下看变量；走不到那里时 stop 是 null。每次都从头跑。 */
  inspect: (request: PineRun, breakpoint: PineBreakpoint) => PineInspectResult
  /** 自带的指标脚本。 */
  bundled: () => PineBundled[]
  /** 引擎现在占的线性内存（字节）：wasm 的内存只涨不缩，宿主拿它看有没有一直涨。 */
  memoryBytes: () => number
}

type Exports = {
  memory: WebAssembly.Memory
  _initialize?: () => void
  pine_alloc: (len: number) => number
  pine_free: (pointer: number, len: number) => void
  pine_free_result: (pointer: number) => void
  pine_bundled: () => number
  pine_session_stats: (
    bars: number,
    values: number,
    barMs: number,
    usStock: number,
    outcome: number,
    outcomeLen: number,
    filter: number,
    filterLen: number,
  ) => number
  pine_symbol: (source: number, sourceLen: number, index: number, name: number, nameLen: number) => number
  pine_run: (
    source: number,
    sourceLen: number,
    ticker: number,
    tickerLen: number,
    bars: number,
    values: number,
    intervalMs: number,
    tick: number,
    inputs: number,
    inputsLen: number,
    series: number,
    seriesLen: number,
    profile: number,
    inspect: number,
    inspectLen: number,
    targetsStart: number,
    logs: number,
  ) => number
}

const FIELDS = 6

/** now：单调时钟（毫秒），不给就用 performance.now；测试里可以换成固定的。 */
export async function loadPine(wasm: BufferSource, now: () => number = () => performance.now()): Promise<PineEngine> {
  let exports: Exports | undefined
  // 引擎是 wasm32-unknown-unknown：裸目标的 std 没有时钟，一调就崩，所以时钟由宿主给（src/clock.rs）。
  const host = {
    now_ms: () => now(),
    epoch_ms: () => Date.now(),
  }
  const { instance } = await WebAssembly.instantiate(wasm, { katana: host })
  exports = instance.exports as unknown as Exports
  exports._initialize?.()
  const api = exports
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()

  const put = (bytes: Uint8Array) => {
    const pointer = api.pine_alloc(bytes.length)
    new Uint8Array(api.memory.buffer, pointer, bytes.length).set(bytes)
    return pointer
  }

  /** 读走一个「4 字节长度 + JSON」的结果并释放它。 */
  const take = (result: number) => {
    const length = new DataView(api.memory.buffer).getUint32(result, true)
    const text = decoder.decode(new Uint8Array(api.memory.buffer, result + 4, length))
    api.pine_free_result(result)
    return JSON.parse(text) as unknown
  }

  const call = (
    { source, bars, intervalMs, ticker, tick, inputs = {}, series = [], profile = false, logs = true }: PineRun,
    breakpoint?: PineBreakpoint,
    targetsStart = 0,
  ): unknown => {
    const sourceBytes = encoder.encode(source)
    const tickerBytes = encoder.encode(ticker)
    const sourcePointer = put(sourceBytes)
    const tickerPointer = put(tickerBytes)
    const inputsBytes = encoder.encode(JSON.stringify(inputs))
    const inputsPointer = put(inputsBytes)
    const seriesBytes = encoder.encode(JSON.stringify(series))
    const seriesPointer = put(seriesBytes)
    const inspectBytes = encoder.encode(breakpoint ? JSON.stringify(breakpoint) : '')
    const inspectPointer = put(inspectBytes)
    // f64 要 8 字节对齐：多要 8 个字节，从对齐的位置开始放。
    const values = bars instanceof Float64Array ? bars.length : bars.length * FIELDS
    const barsLen = values * 8 + 8
    const barsPointer = api.pine_alloc(barsLen)
    const aligned = (barsPointer + 7) & ~7
    const target = new Float64Array(api.memory.buffer, aligned, values)
    if (bars instanceof Float64Array) target.set(bars)
    else bars.forEach((bar, index) => target.set(bar, index * FIELDS))
    try {
      const result = api.pine_run(
        sourcePointer,
        sourceBytes.length,
        tickerPointer,
        tickerBytes.length,
        aligned,
        values,
        intervalMs,
        tick,
        inputsPointer,
        inputsBytes.length,
        seriesPointer,
        seriesBytes.length,
        profile ? 1 : 0,
        inspectPointer,
        inspectBytes.length,
        targetsStart,
        logs ? 1 : 0,
      )
      return take(result)
    } finally {
      api.pine_free(sourcePointer, sourceBytes.length)
      api.pine_free(tickerPointer, tickerBytes.length)
      api.pine_free(inputsPointer, inputsBytes.length)
      api.pine_free(seriesPointer, seriesBytes.length)
      api.pine_free(inspectPointer, inspectBytes.length)
      api.pine_free(barsPointer, barsLen)
    }
  }

  return {
    sessionStats({ bars, barMs, usStock, outcome, filter = {} }) {
      const outcomeBytes = encoder.encode(outcome)
      const filterBytes = encoder.encode(JSON.stringify(filter))
      const outcomePointer = put(outcomeBytes)
      const filterPointer = put(filterBytes)
      const values = bars instanceof Float64Array ? bars.length : bars.length * FIELDS
      const barsLen = values * 8 + 8
      const barsPointer = api.pine_alloc(barsLen)
      const aligned = (barsPointer + 7) & ~7
      const target = new Float64Array(api.memory.buffer, aligned, values)
      if (bars instanceof Float64Array) target.set(bars)
      else bars.forEach((bar, index) => target.set(bar, index * FIELDS))
      try {
        return take(
          api.pine_session_stats(
            aligned,
            values,
            barMs,
            usStock ? 1 : 0,
            outcomePointer,
            outcomeBytes.length,
            filterPointer,
            filterBytes.length,
          ),
        ) as SessionStatsResult
      } finally {
        api.pine_free(outcomePointer, outcomeBytes.length)
        api.pine_free(filterPointer, filterBytes.length)
        api.pine_free(barsPointer, barsLen)
      }
    },
    symbol(source, offset, newName = '') {
      // 引擎按「字符」（码点）算位置，JS 的字符串是 UTF-16：在这里换算，调用方只见 UTF-16 偏移。
      const starts: number[] = []
      for (let at = 0; at < source.length;) {
        starts.push(at)
        at += (source.codePointAt(at) ?? 0) > 0xffff ? 2 : 1
      }
      starts.push(source.length)
      const toChar = (position: number) => {
        let low = 0
        let high = starts.length - 1
        while (low < high) {
          const mid = (low + high) >> 1
          if (at(starts, mid) < position) low = mid + 1
          else high = mid
        }
        return low
      }
      const back = ([from, to]: [number, number]): [number, number] => [at(starts, from), at(starts, to)]
      const sourceBytes = encoder.encode(source)
      const nameBytes = encoder.encode(newName)
      const sourcePointer = put(sourceBytes)
      const namePointer = put(nameBytes)
      try {
        const raw = take(
          api.pine_symbol(sourcePointer, sourceBytes.length, toChar(offset), namePointer, nameBytes.length),
        ) as Record<string, unknown>
        if (raw.found !== true) return { found: false }
        const rename = raw.rename as { ok: boolean; edits?: [number, number, string][] } | null | undefined
        return {
          ...raw,
          range: raw.range ? back(raw.range as [number, number]) : null,
          declaration: back(raw.declaration as [number, number]),
          definition: raw.definition ? back(raw.definition as [number, number]) : null,
          occurrences: (raw.occurrences as [number, number][]).map(back),
          rename: rename
            ? rename.ok
              ? { ok: true, edits: (rename.edits ?? []).map(([from, to, text]) => [...back([from, to]), text]) }
              : rename
            : undefined,
        } as PineSymbol
      } finally {
        api.pine_free(sourcePointer, sourceBytes.length)
        api.pine_free(namePointer, nameBytes.length)
      }
    },
    bundled: () => take(api.pine_bundled()) as PineBundled[],
    memoryBytes: () => api.memory.buffer.byteLength,
    run: (request) => call(request) as PineResult,
    targets: (request, first) => call(request, undefined, first + 1) as PineTargets,
    inspect: (request, breakpoint) => call(request, breakpoint) as PineInspectResult,
  }
}

/** 下标一定在范围内的取值；越界是我们的 bug，别悄悄变成 undefined。 */
function at(values: ArrayLike<number>, index: number): number {
  const value = values[index]
  if (value === undefined) throw new RangeError(`index ${index} out of range ${values.length}`)
  return value
}
