// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertRule, Message, PriceAlert } from './types.ts'
import { ALERT_CONDITIONS, conditionKind, isText, oneOf } from './rules.ts'

// 按 K 线判定的提醒（#1991）：看的是图上的一条线（指标、价格、策略信号），拿它跟一个数、另一条线或一条画线比。
// 照 TradingView 的技术提醒（2026-12-27 读自其帮助中心）：
// - https://www.tradingview.com/support/solutions/43000763312-learn-how-to-configure-alerts/ 条件的几种运算：上穿、下穿是到了那个位置就算
//   （碰到也算），高于、低于要超过才算；提醒有自己的周期。
// - https://www.tradingview.com/support/solutions/43000474415-differences-between-alert-frequencies/ Once per bar 是一根里最多响一次，
//   Once per bar close 要等这一根收了才算。这里的 live 就是前者，close（默认）是后者。
// 这里只管形状、校验与「哪几根上响了」；K 线、指标的值由本机服务算好给进来（packages/service/src/monitor/watch.ts）。

/** 指标的参数（跟图层存的一样）。 */
export type SeriesInputs = Readonly<Record<string, number | string | boolean>>
/** 策略的哪种信号：开多、开空、平仓、任意一种。 */
export type SignalPick = 'any' | 'long' | 'short' | 'exit'

/** 指标脚本跑起来要的东西：源码、输出槽数、参数值。 */
export type ScriptRunSpec = { source: string; slots: number; inputs: readonly number[] }

/**
 * 一条线（每根 K 线一个值）。layer 是图上那个图层的 id，改了参数时按它对回来。
 * study 是内置指标：plot 是哪条线，`shape:` 开头是它画的标记（如均线交叉的箭头）。script 是指标脚本的一个输出；strategy 是脚本策略的信号。
 */
export type AlertSeries =
  | { kind: 'price' }
  | { kind: 'study'; layer: string; study: string; inputs: SeriesInputs; plot: string }
  | ({ kind: 'script'; layer: string; output: number } & ScriptRunSpec)
  | ({ kind: 'strategy'; layer: string; pick: SignalPick } & ScriptRunSpec)

export type LinePoint = { time: number; price: number }
/**
 * 图上画的线：a、b 两点定一条直线（b 是 null 就是水平的）；offset 不是 null 时另有一条平移过去的边（平行通道、矩形）。
 * from、to 是线画到哪为止（null 不限）；log 是图用对数价格轴，线在对数坐标里是直的。
 */
export type AlertLine = {
  drawing: string
  a: LinePoint
  b: LinePoint | null
  offset: number | null
  from: number | null
  to: number | null
  log: boolean
}

export type WatchTiming = 'close' | 'live'

export type AlertWatchDraft = {
  /** 提醒自己的周期（周期 id，如 M15），建的时候跟图一样。 */
  interval: string
  /** 复权方式（A 股图可能是前复权）；不写是不复权。 */
  adjust?: 'forward' | 'backward'
  /** close：K 线收了才判断；live：用正在走的这根的最新值，一根最多响一次。 */
  timing: WatchTiming
  /** 在哪张图上建的（面板 id）：图上的参数、画线改了，按它找回来。 */
  panel: string
  left: AlertSeries
  /** 左边的名字（「RSI 14」），给人看的。 */
  label: string
  /** 跟另一条线比；没有就跟 price / upper 比。 */
  right?: AlertSeries
  line?: AlertLine
  /** 右边的名字（「EMA 20」「趋势线」）；跟数比时没有。 */
  against?: string
}

export type AlertWatch = AlertWatchDraft & {
  /** 判断到哪一根了（开盘时刻，已收盘的）：重启、断线回来从下一根接着看。null 是还没判断过。 */
  seen: number | null
  /** 最近响的是哪一根（开盘时刻）：同一根不响第二次。 */
  firedBar: number | null
  /** 图上改了参数或画线、提醒跟着换的时刻，和换之前的名字；没跟过是 null。 */
  followed: { at: number; from: string } | null
  /** 图上的指标或画线删掉了：仍按删之前的样子看。 */
  orphan: boolean
}

/** 断线、停机期间错过的：一共几次，第一次与最后一次在哪根（开盘时刻）；partial 是更早的 K 线已经取不到。 */
export type Missed = { count: number; from: number; to: number; partial: boolean }

/** 触发记录里留的：当时的名字、周期、值与比的那个数，和是哪一根。 */
export type TriggerWatch = {
  label: string
  against?: string
  interval: string
  timing: WatchTiming
  bar: number
  value: number | null
  bound: number | null
  missed?: Missed
}

/**
 * 现在为什么没在看这条提醒：source 没有这个品种的数据源；loading 正在取 K 线；offline 行情断了；history K 线取不到；
 * script 脚本跑不起来；study 这个指标服务算不了；novalue 算出来整段没有值；ended 画的线已经走到头。detail 是原话，不翻。
 */
export type WatchFaultCode =
  | 'source'
  | 'loading'
  | 'offline'
  | 'history'
  | 'script'
  | 'study'
  | 'novalue'
  | 'ended'
export type WatchFault = { code: WatchFaultCode; detail?: string }

export const MAX_WATCH_LABEL = 120
/** 脚本文本的上限同图上的指标脚本（src/analysis/script/definition.ts 的 MAX_SCRIPT_CHARS），输出与参数各 16 个也照它。 */
export const MAX_WATCH_SOURCE = 32_000
const MAX_SLOTS = 16
/** 内置指标参数最多的（成交量分布一类）三十几个。 */
const MAX_INPUT_KEYS = 64

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const short = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_WATCH_LABEL

const scriptOk = (value: Record<string, unknown>) =>
  isText(value.source, MAX_WATCH_SOURCE) &&
  Number.isInteger(value.slots) &&
  (value.slots as number) >= 0 &&
  (value.slots as number) <= MAX_SLOTS &&
  Array.isArray(value.inputs) &&
  value.inputs.length <= MAX_SLOTS &&
  value.inputs.every(finite)

function seriesOk(value: unknown): value is AlertSeries {
  if (!record(value)) return false
  if (value.kind === 'price') return true
  if (!isText(value.layer, 128)) return false
  switch (value.kind) {
    case 'study':
      return (
        isText(value.study, 64) &&
        isText(value.plot, 64) &&
        record(value.inputs) &&
        Object.keys(value.inputs).length <= MAX_INPUT_KEYS &&
        Object.values(value.inputs).every((item) => finite(item) || typeof item === 'boolean' || short(item))
      )
    case 'script':
      return (
        scriptOk(value) &&
        Number.isInteger(value.output) &&
        (value.output as number) >= 0 &&
        (value.output as number) < (value.slots as number)
      )
    case 'strategy':
      return scriptOk(value) && oneOf<SignalPick>(['any', 'long', 'short', 'exit'], value.pick as SignalPick)
    default:
      return false
  }
}

const pointOk = (value: unknown): value is LinePoint => record(value) && finite(value.time) && finite(value.price)
const edgeOk = (value: unknown) => value === null || finite(value)

function lineOk(value: unknown): value is AlertLine {
  if (!record(value) || !isText(value.drawing, 128) || !pointOk(value.a)) return false
  if (value.b !== null && !(pointOk(value.b) && value.b.time !== value.a.time)) return false
  if (value.log === true && !(value.a.price > 0 && (value.b === null || (value.b as LinePoint).price > 0))) return false
  return edgeOk(value.offset) && value.offset !== 0 && edgeOk(value.from) && edgeOk(value.to)
}

/** 出现就算的线：策略信号，和指标画的标记。它们只配「出现」这个条件。 */
export const isSignal = (series: AlertSeries): boolean =>
  series.kind === 'strategy' || (series.kind === 'study' && series.plot.startsWith('shape:'))

/** 条件跟看的东西配不配得上；配得上返回 null。 */
export function checkWatch(rule: Partial<AlertRule>, watch: unknown): Message | null {
  const broken = /*i18n*/ { id: 'alerts.watch.broken', message: '图上的指标或画线没读全，回到图上重新加' }
  if (!record(watch)) return broken
  if (!oneOf(ALERT_CONDITIONS, rule.condition))
    return /*i18n*/ { id: 'alerts.rule.unknownCondition', message: '条件不认识' }
  if (
    !isText(watch.interval, 8) ||
    !oneOf<unknown>(['close', 'live'], watch.timing) ||
    !oneOf<unknown>([undefined, 'forward', 'backward'], watch.adjust) ||
    !isText(watch.panel, 128) ||
    !isText(watch.label, MAX_WATCH_LABEL) ||
    !(watch.against === undefined || short(watch.against)) ||
    !seriesOk(watch.left) ||
    !(watch.right === undefined || seriesOk(watch.right)) ||
    !(watch.line === undefined || lineOk(watch.line)) ||
    (watch.right !== undefined && watch.line !== undefined)
  )
    return broken
  const kind = conditionKind(rule.condition)
  const mismatch = /*i18n*/ { id: 'alerts.watch.mismatch', message: '这个条件配不上选的线' }
  if (isSignal(watch.left)) return kind === 'signal' && !watch.right && !watch.line ? null : mismatch
  // 脚本输出既可以比大小，也可以当「有值就算出现」的标记。
  if (kind === 'signal') return watch.left.kind === 'script' && !watch.right && !watch.line ? null : mismatch
  if (kind === 'move') return mismatch
  if (watch.right) return kind === 'level' && !isSignal(watch.right) ? null : mismatch
  if (watch.line) return (watch.line.offset === null) === (kind === 'level') ? null : mismatch
  if (!finite(rule.price)) return /*i18n*/ { id: 'alerts.watch.valueMissing', message: '要填一个数' }
  if (kind === 'channel' && !(finite(rule.upper) && rule.upper > rule.price))
    return /*i18n*/ { id: 'alerts.rule.upperBelowLower', message: '通道的上沿要高过下沿' }
  return null
}

const pickSeries = (series: AlertSeries): AlertSeries => {
  switch (series.kind) {
    case 'price':
      return { kind: 'price' }
    case 'study':
      return {
        kind: 'study',
        layer: series.layer,
        study: series.study,
        inputs: { ...series.inputs },
        plot: series.plot,
      }
    case 'script':
    case 'strategy': {
      const { layer, source, slots } = series
      const run = { layer, source, slots, inputs: [...series.inputs] }
      return series.kind === 'script'
        ? { kind: 'script', ...run, output: series.output }
        : { kind: 'strategy', ...run, pick: series.pick }
    }
  }
}

/** 只留认得的字段（先过 checkWatch）。 */
export const watchDraftOf = (watch: AlertWatchDraft): AlertWatchDraft => ({
  interval: watch.interval,
  ...(watch.adjust ? { adjust: watch.adjust } : {}),
  timing: watch.timing,
  panel: watch.panel,
  left: pickSeries(watch.left),
  label: watch.label.trim(),
  ...(watch.right ? { right: pickSeries(watch.right) } : {}),
  ...(watch.line ? { line: { ...watch.line } } : {}),
  ...(watch.against ? { against: watch.against } : {}),
})

export const armWatch = (watch: AlertWatchDraft): AlertWatch => ({
  ...watchDraftOf(watch),
  seen: null,
  firedBar: null,
  followed: null,
  orphan: false,
})

const timeOrNull = (value: unknown) => (finite(value) ? value : null)

export function decodeWatch(value: AlertWatch): AlertWatch {
  const followed = record(value.followed) && finite(value.followed.at) && short(value.followed.from)
  return {
    ...watchDraftOf(value),
    seen: timeOrNull(value.seen),
    firedBar: timeOrNull(value.firedBar),
    followed: followed ? { at: value.followed!.at, from: value.followed!.from } : null,
    orphan: value.orphan === true,
  }
}

export function decodeTriggerWatch(value: unknown): TriggerWatch | null {
  if (!record(value) || !isText(value.label, MAX_WATCH_LABEL) || !isText(value.interval, 8) || !finite(value.bar))
    return null
  const { missed } = value
  return {
    label: value.label,
    ...(isText(value.against, MAX_WATCH_LABEL) ? { against: value.against } : {}),
    interval: value.interval,
    timing: value.timing === 'live' ? 'live' : 'close',
    bar: value.bar,
    value: timeOrNull(value.value),
    bound: timeOrNull(value.bound),
    ...(record(missed) && finite(missed.count) && finite(missed.from) && finite(missed.to)
      ? { missed: { count: missed.count, from: missed.from, to: missed.to, partial: missed.partial === true } }
      : {}),
  }
}

// ---- 判定 ----

/** 判定要的数据，都跟 bars 一样长：left 是左边的值，lower / upper 是右边（只有一条线时没有 upper）。null 是这一根没有值。 */
export type WatchData = {
  times: readonly number[]
  left: readonly (number | null)[]
  lower: readonly (number | null)[]
  upper?: readonly (number | null)[]
}

/** 数据里第 i 根上条件成立不成立（一下子的事是这一根有没有发生）；值不全、判断不了是 null。 */
export function holdsAt(rule: AlertRule, data: WatchData, i: number): boolean | null {
  const now = data.left[i] ?? null
  const kind = conditionKind(rule.condition)
  if (kind === 'signal') return now !== null
  const low = data.lower[i] ?? null
  if (now === null || low === null) return null
  if (rule.condition === 'greater') return now > low
  if (rule.condition === 'less') return now < low
  const was = data.left[i - 1] ?? null
  const lowWas = data.lower[i - 1] ?? null
  if (kind === 'level') {
    if (was === null || lowWas === null) return null
    // 右边也会动（均线、趋势线）：看两者的差有没有过零；碰到也算。
    const up = was < lowWas && now >= low
    const down = was > lowWas && now <= low
    return rule.condition === 'above' ? up : rule.condition === 'below' ? down : up || down
  }
  const high = data.upper?.[i] ?? null
  if (high === null) return null
  const inNow = now >= Math.min(low, high) && now <= Math.max(low, high)
  if (rule.condition === 'inside') return inNow
  if (rule.condition === 'outside') return !inNow
  const highWas = data.upper?.[i - 1] ?? null
  if (was === null || lowWas === null || highWas === null) return null
  const inWas = was >= Math.min(lowWas, highWas) && was <= Math.max(lowWas, highWas)
  return rule.condition === 'enter' ? !inWas && inNow : inWas && !inNow
}

/** 状态类（高于、低于、在通道内外）一直成立：只在由不成立变成成立的那一根响，刚建时已经成立也响。 */
const STATES = new Set(['greater', 'less', 'inside', 'outside'])

type Watched = PriceAlert & { watch: AlertWatch }

function starts(alert: Watched, data: WatchData, i: number, end: (time: number) => number): boolean {
  if (holdsAt(alert, data, i) !== true) return false
  if (!STATES.has(alert.condition)) return true
  const before = data.times[i - 1]
  return before === undefined || end(before) <= alert.armedAt || holdsAt(alert, data, i - 1) !== true
}

/**
 * 收了盘的前 closed 根里，这条提醒还没看过的那几根上响了几次（下标，升序）。end 给出一根的收盘时刻。
 * 只看生效之后才收的、比 seen 新的、没响过的；到期以后收的不看；「仅一次」只留第一次。
 * calm 只管 live 提醒刚生效的那一根：没见过它「还没穿过」的样子，穿过就是建提醒之前的事，收盘时不算（见 judgeLive）。
 */
export function judgeClosed(
  alert: Watched,
  data: WatchData,
  closed: number,
  end: (time: number) => number,
  calm = true,
): number[] {
  const { seen, firedBar, timing } = alert.watch
  const hits: number[] = []
  for (let i = 0; i < closed; i++) {
    const time = data.times[i]!
    const over = end(time)
    if (over <= alert.armedAt || (seen !== null && time <= seen) || (firedBar !== null && time <= firedBar)) continue
    if (alert.expiresAt !== null && over > alert.expiresAt) break
    if (timing === 'live' && time <= alert.armedAt && !calm) continue
    if (!starts(alert, data, i, end)) continue
    hits.push(i)
    if (alert.repeat === 'once') break
  }
  return hits
}

/**
 * 正在走的那一根（最后一根）现在响不响。一根最多响一次。calm 是这条提醒在这一根里见过「还没穿过」的样子：
 * 建的时候这一根已经穿过了的不算新的一次。
 */
export function judgeLive(alert: Watched, data: WatchData, end: (time: number) => number, calm: boolean): boolean {
  const i = data.times.length - 1
  const time = data.times[i]
  if (time === undefined || alert.watch.timing !== 'live') return false
  if (alert.watch.firedBar !== null && time <= alert.watch.firedBar) return false
  if (!STATES.has(alert.condition) && time <= alert.armedAt && !calm) return false
  return starts(alert, data, i, end)
}

/** 时刻在 K 线里的位置（可以是小数，可以在头尾之外）：图上按根数排，休市的空档不占地方，斜线要按根数走。 */
function positionOf(times: readonly number[], time: number, step: number): number {
  const last = times.length - 1
  if (last < 0) return 0
  if (time >= times[last]!) return last + (time - times[last]!) / step
  if (time <= times[0]!) return (time - times[0]!) / step
  let low = 0
  let high = last
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (times[middle]! <= time) low = middle
    else high = middle
  }
  return low + (time - times[low]!) / (times[high]! - times[low]!)
}

/** 画线在每一根上的价（通道、矩形有上下两条边）；画到头以外的根是 null。step 是一根的毫秒数。 */
export function lineValues(
  line: AlertLine,
  times: readonly number[],
  step: number,
): { lower: (number | null)[]; upper?: (number | null)[] } {
  const scale = line.log ? Math.log : (value: number) => value
  const back = line.log ? Math.exp : (value: number) => value
  const from = positionOf(times, line.a.time, step)
  const base = scale(line.a.price)
  const slope = line.b ? (scale(line.b.price) - base) / (positionOf(times, line.b.time, step) - from) : 0
  const lower = times.map((time, i) => {
    if ((line.from !== null && time < line.from) || (line.to !== null && time > line.to)) return null
    const value = back(base + slope * (i - from))
    return Number.isFinite(value) ? value : null
  })
  const { offset } = line
  return offset === null ? { lower } : { lower, upper: lower.map((value) => (value === null ? null : value + offset)) }
}
