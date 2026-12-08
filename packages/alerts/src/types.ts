// SPDX-License-Identifier: AGPL-3.0-only
// 价格告警的数据形状（#40、#535）。界面上的中文名（条件、频率、窗口、状态）不在包里，在应用的 src/panels/kit/alerts.ts。

/**
 * 价位类：cross 穿越（哪个方向都算）、above 上穿、below 下穿（这三个是一下子的事）；greater 高于、less 低于（是一种状态）。
 * 通道类（price 是下沿、upper 是上沿）：enter 进入、exit 离开（一下子的事）；inside 在通道内、outside 在通道外（状态）。
 * 移动类（price 是幅度、window 是窗口）：up / down 在窗口内从最低涨了 / 从最高跌了这么多，upPct / downPct 按百分比（状态）。
 */
export type AlertCondition =
  | 'cross'
  | 'above'
  | 'below'
  | 'greater'
  | 'less'
  | 'enter'
  | 'exit'
  | 'inside'
  | 'outside'
  | 'up'
  | 'down'
  | 'upPct'
  | 'downPct'
export type ConditionKind = 'level' | 'channel' | 'move'
/**
 * once：触发一次就停（已触发）；every：每次发生（状态类是每次由不成立变成成立）触发一次，一直生效；
 * minute：照 TradingView 的 Once per minute，发生或成立期间最多每分钟一次。
 * close：照 TradingView 的 Once per bar close，只在告警周期的一根 K 线收线时看一次（只有按周期判定的告警有，见 bars.ts）。
 */
export type AlertRepeat = 'once' | 'every' | 'minute' | 'close'
/** 照 TradingView：生效、已触发停止、手动停止、已过期。 */
export type AlertStatus = 'active' | 'triggered' | 'stopped' | 'expired'

/**
 * 条件本身：价位（或下沿、或幅度）、上沿（只有通道类有）、窗口（只有移动类有，毫秒）。
 * 按周期判定的告警（PriceAlert.interval 有值，#1991）另有：bars 移动类的根数（「在 n 根内」，代替 window）、
 * subject 看的是哪条序列（不写是价格）、target 拿它跟什么比（不写是 price / upper 这两个数）。
 */
export type AlertRule = {
  condition: AlertCondition
  price: number
  upper: number | null
  window: number | null
  bars?: number | null
  subject?: AlertSeries
  target?: AlertTarget
}

/**
 * 指标脚本（决策记录 0036）编好的模块：页面里编译（编译器只在页面的 Worker 里），把 WASM 字节（base64）交给服务，服务在自己的线程里跑。
 * slots 是输出槽数，outputs 是各槽的名字（占位符 {{plot("名字")}} 用），markers 是哪些槽是标记（plotshape 式：没有标记的根是 NaN）。
 */
export type AlertScript = {
  name: string
  wasm: string
  inputs: number[]
  outputs: string[]
  markers: number[]
}

/** 一条序列：价格（K 线收盘价，正在走的那根是最新价）或脚本的一个输出。标记输出当 0 / 1 看（这一根有没有标记）。 */
export type AlertSeries = { kind: 'price' } | { kind: 'plot'; script: AlertScript; output: number }

/** 画线上的一点：时刻（毫秒）与价。 */
export type AlertPoint = { time: number; price: number }

/**
 * 画线（#156 的画图，存在工作区里）的几何，建告警时拷一份：水平线；趋势线（两点连线，两头延长）；
 * 平行通道（a、b 是一条边，另一条边整体平移 offset）；矩形（from 到 to 这段时间里，上下沿）。
 */
export type AlertDrawing =
  | { kind: 'hline'; price: number }
  | { kind: 'trend'; a: AlertPoint; b: AlertPoint }
  | { kind: 'channel'; a: AlertPoint; b: AlertPoint; offset: number }
  | { kind: 'rect'; from: number; to: number; top: number; bottom: number }

/** 比的对象：另一条序列（例：快线上穿慢线）或一条画线。 */
export type AlertTarget = { kind: 'series'; series: AlertSeries } | { kind: 'drawing'; drawing: AlertDrawing }

/** 多条件（#702）：主条件加这几条，全都成立（and）或任一成立（or）。 */
export type AlertAlso = { join: 'and' | 'or'; rules: AlertRule[] }

export type PriceAlert = AlertRule & {
  id: string
  symbol: string
  repeat: AlertRepeat
  /** 到这一刻还没触发（或 every 一直到这一刻）就过期；null 不过期。 */
  expiresAt: number | null
  note: string
  status: AlertStatus
  createdAt: number
  /** 从这一刻起看（新建、编辑、恢复的那一刻）：之前的成交只当起点，不触发。 */
  armedAt: number
  /** 最近一次触发的时刻。 */
  triggeredAt: number | null
} & BarFields

/**
 * 按周期判定的告警才有的（#1991，照 TradingView）：interval 告警周期（可与图表不同；有它才按 K 线判定，没有就是逐笔判定的价格告警）；
 * name 告警名、message 消息（都可带占位符，触发时替换，见 message.ts）；symbols 自选告警盯的整张列表（symbol 是列表名）；
 * also 多条件；to 推到哪几个通知渠道（渠道 id，不写是全部开着的）。
 */
export type BarFields = {
  interval?: string
  name?: string
  message?: string
  symbols?: string[]
  also?: AlertAlso
  to?: string[]
}

/** 触发记录的一条：哪条告警、什么时候、当时的价格。告警删了记录还留着，所以带上品种与条件。 */
export type AlertTrigger = AlertRule & {
  id: string
  alert: string
  symbol: string
  at: number
  last: number
  /** 按周期判定的告警：替换过占位符的告警名与消息。 */
  name?: string
  message?: string
}

/** 判定那一侧报上来的一次触发；自选告警带上是哪个品种，按周期判定的带上替换好的名字与消息。 */
export type AlertHit = { id: string; at: number; last: number; symbol?: string; name?: string; message?: string }

export type AlertBook = { alerts: PriceAlert[]; log: AlertTrigger[] }

export type AlertDraft = {
  symbol: string
  condition: AlertCondition
  price: number
  upper?: number | null
  window?: number | null
  bars?: number | null
  subject?: AlertSeries
  target?: AlertTarget
  repeat?: AlertRepeat
  expiresAt?: number | null
  note?: string
} & BarFields

export type AlertAction =
  | ({ type: 'create' } & AlertDraft)
  /** 编辑（照 TradingView：改过的告警重新生效）。 */
  | { type: 'edit'; id: string; patch: Partial<AlertDraft> }
  | { type: 'stop'; id: string }
  | { type: 'resume'; id: string }
  | { type: 'delete'; id: string }
  | { type: 'clearLog' }

/**
 * 给用户看的文字的消息描述符（#1537）：包不引 Lingui 运行时，文字写成带 i18n 注释（行内块注释，内容是 i18n）的 `{ id, message }`，
 * Lingui 的抽取器照样抽进文案目录，应用里渲染时用 `i18n._(描述符)` 翻。id 以 `alerts.` 开头，必须是字符串字面量；message 是中文源文，占位符写 `{名字}`。
 */
export type Message = {
  readonly id: string
  readonly message: string
  readonly values?: Readonly<Record<string, string | number>>
}

/** 形状同 panels/kit 的 ActionResult（告警包在面板之下，不引用它），文字是消息描述符，由应用翻成当前语言。 */
export type AlertResult = { ok: true; message?: Message; id?: string } | { ok: false; message: Message }

export type AlertOutcome = { book: AlertBook; result: AlertResult }

/** 一个价：成交（逐笔）或行情推送的那一刻。 */
export type Tick = { time: number; price: number }
