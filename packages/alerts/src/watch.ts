// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertRule, Message, PriceAlert } from './types.ts'
import { ALERT_CONDITIONS, conditionKind, isText, oneOf } from './rules.ts'

// 按 K 线判定的提醒（#1991）：看的是图上的一条线（指标、价格、策略信号），拿它跟一个数、另一条线或一条画线比。
// 照 TradingView 的技术提醒（2026-12-27 读自其帮助中心）：
// - https://www.tradingview.com/support/solutions/43000763312-learn-how-to-configure-alerts/ 条件的几种运算：上穿、下穿是到了那个位置就算
//   （碰到也算），高于、低于要超过才算；提醒有自己的周期。
// - https://www.tradingview.com/support/solutions/43000474415-differences-between-alert-frequencies/ Once per bar 是一根里最多响一次，
//   Once per bar close 要等这一根收了才算。这里的 live 就是前者，close（默认）是后者。
// 这里只管形状、校验与「哪几根上响了」；K 线、指标的值由本机服务算好给进来（packages/service/src/monitor/watch-alerts.ts）。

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
 * 图上画的线：level 水平线，line 过两点，channel 平行通道，box 矩形。只存锚点与样子，每根上的价由图表包的 linePrices 算
 * （drawings/line-geometry.ts 的 LineShape，跟图上画的是同一份算法）。log 是图用对数价格轴，线在对数坐标里是直的。
 */
export type AlertLine = {
  drawing: string
  shape: 'level' | 'line' | 'channel' | 'box'
  points: LinePoint[]
  /** 过第一点、过第二点以后还延不延长。 */
  extend: [start: boolean, end: boolean]
  /** 通道最外面两档的系数；只剩一档时是一条线。 */
  coeffs: number[]
  log: boolean
}
/** 有上下两条边的配「进入、离开」，一条线的配「上穿、下穿」。 */
export const isBand = ({ shape, coeffs }: AlertLine): boolean =>
  shape === 'box' || (shape === 'channel' && coeffs.length > 1)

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
  /** 盘中的提醒：刚生效的那一根里见过条件还不成立。没见过的，那一根收盘时成立也是建提醒之前的事。 */
  clear: boolean
  /** 图上正在改参数、拖线（松手的时刻）：新的送到之前不判；平时是 null。 */
  changing: number | null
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
 * stale 连着但该来的 K 线没来；gap 中间缺 K 线，停在缺口前；behind 盘中来得太快没跟上；changing 图上正在改；
 * script 脚本跑不起来；study 这个指标服务算不了；novalue 算不出值（K 线不够热身）；anchor 画线的起点比取得到的 K 线还早；
 * ended 画的线已经走到头。detail 是原话，不翻。since 是从什么时候起没在看。
 */
export type WatchFaultCode =
  | 'source'
  | 'loading'
  | 'offline'
  | 'history'
  | 'stale'
  | 'gap'
  | 'behind'
  | 'changing'
  | 'script'
  | 'study'
  | 'novalue'
  | 'anchor'
  | 'ended'
export type WatchFault = { code: WatchFaultCode; detail?: string; since?: number }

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
const LINE_POINTS = { level: 1, line: 2, channel: 3, box: 2 } as const

function lineOk(value: unknown): value is AlertLine {
  if (!record(value) || !isText(value.drawing, 128)) return false
  const { shape, points, extend, coeffs } = value
  if (typeof shape !== 'string' || !Object.hasOwn(LINE_POINTS, shape)) return false
  if (!Array.isArray(points) || points.length !== LINE_POINTS[shape as AlertLine['shape']] || !points.every(pointOk))
    return false
  if (!Array.isArray(extend) || extend.length !== 2 || !extend.every((item) => typeof item === 'boolean')) return false
  if (!Array.isArray(coeffs) || !coeffs.every(finite) || typeof value.log !== 'boolean') return false
  return shape === 'channel' ? coeffs.length === 1 || coeffs.length === 2 : coeffs.length === 0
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
  if (watch.line) return isBand(watch.line) === (kind === 'channel') ? null : mismatch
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

const pickLine = ({ drawing, shape, points, extend, coeffs, log }: AlertLine): AlertLine => ({
  drawing,
  shape,
  points: points.map(({ time, price }) => ({ time, price })),
  extend: [extend[0], extend[1]],
  coeffs: [...coeffs],
  log,
})

/** 只留认得的字段（先过 checkWatch）。 */
export const watchDraftOf = (watch: AlertWatchDraft): AlertWatchDraft => ({
  interval: watch.interval,
  ...(watch.adjust ? { adjust: watch.adjust } : {}),
  timing: watch.timing,
  panel: watch.panel,
  left: pickSeries(watch.left),
  label: watch.label.trim(),
  ...(watch.right ? { right: pickSeries(watch.right) } : {}),
  ...(watch.line ? { line: pickLine(watch.line) } : {}),
  ...(watch.against ? { against: watch.against } : {}),
})

export const armWatch = (watch: AlertWatchDraft): AlertWatch => ({
  ...watchDraftOf(watch),
  seen: null,
  firedBar: null,
  followed: null,
  orphan: false,
  clear: false,
  changing: null,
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
    clear: value.clear === true,
    changing: timeOrNull(value.changing),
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

/** 状态类（高于、低于、在通道内外）一直成立：只在由不成立变成成立的那一根响。 */
const STATES = new Set(['greater', 'less', 'inside', 'outside'])

type Watched = PriceAlert & { watch: AlertWatch }

/** 这一根跟前一根比算不算「刚发生」。 */
function starts(alert: Watched, data: WatchData, i: number, end: (time: number) => number): boolean {
  if (holdsAt(alert, data, i) !== true) return false
  if (!STATES.has(alert.condition)) return true
  const before = data.times[i - 1]
  return before === undefined || end(before) <= alert.armedAt || holdsAt(alert, data, i - 1) !== true
}

/** 收盘判定停在一根上、不能往后推的原因：gap 它前面缺 K 线；warmup 指标到它为止还算不出值。 */
export type Stuck = 'gap' | 'warmup'
export type ClosedJudged = {
  /** 响了的几根（下标，升序）。 */
  hits: number[]
  /** 判到哪一根（下标，含）；这次一根都没往前推是 null。 */
  upTo: number | null
  stuck: Stuck | null
}

/**
 * 收盘判定：data 里只有确认过的 K 线，从没看过的第一根起逐根判，遇到缺口、算不出值的就停在那里（stuck），补齐后从停的地方接着判。
 * 只看生效之后才收的、比 seen 新的、没响过的；到期以后收的不看；「仅一次」只留第一次。
 * - gapBefore(i)：第 i 根前面缺不缺 K 线；第 0 根问的是「更早的本来有、但没取到」。
 * - ahead：线往前画了几根（负偏移），这一根的值要等后面 ahead 根也确认了才定得下来。
 * - lead：指标从第几根起才有值（热身）；跨越类要前一根也有值。画线画不到的根没有值是定的，不算热身。
 */
export function judgeClosed(
  alert: Watched,
  data: WatchData,
  options: { end: (time: number) => number; gapBefore?: (i: number) => boolean; ahead?: number; lead?: number },
): ClosedJudged {
  const { end, gapBefore = () => false, ahead = 0, lead = 0 } = options
  const { seen, firedBar, timing } = alert.watch
  const out: ClosedJudged = { hits: [], upTo: null, stuck: null }
  const first = STATES.has(alert.condition) || conditionKind(alert.condition) === 'signal' ? lead : lead + 1
  for (let i = 0; i < data.times.length - ahead; i++) {
    const time = data.times[i]!
    const over = end(time)
    if (over <= alert.armedAt || (seen !== null && time <= seen)) continue
    if (alert.expiresAt !== null && over > alert.expiresAt) break
    if (gapBefore(i) || (ahead > 0 && gapBefore(i + ahead))) return { ...out, stuck: 'gap' }
    if (lead > 0 && i < first) return { ...out, stuck: 'warmup' }
    out.upTo = i
    if (firedBar !== null && time <= firedBar) continue
    // 盘中的提醒刚生效的那一根：没见过它「还没穿过」的样子，穿过就是建提醒之前的事。
    if (timing === 'live' && time <= alert.armedAt && !alert.watch.clear) continue
    if (!starts(alert, data, i, end)) continue
    out.hits.push(i)
    if (alert.repeat === 'once') break
  }
  return out
}

/** 盘中看见过的上一个样子：哪一根、条件成不成立。 */
export type Observed = { bar: number; holds: boolean | null }

/**
 * 正在走的那一根（最后一根）现在响不响，一根最多响一次。before 是同一次连续观察里的上一个样子；刚建、重启、重连、历史被改写、
 * 参数或线变了之后没有（null）：第一次只记下现在的样子，不响。
 */
export function judgeLive(
  alert: Watched,
  data: WatchData,
  end: (time: number) => number,
  before: Observed | null,
): { fire: boolean; now: Observed | null } {
  const i = data.times.length - 1
  const bar = data.times[i]
  if (bar === undefined) return { fire: false, now: null }
  const now: Observed = { bar, holds: holdsAt(alert, data, i) }
  const { firedBar, timing } = alert.watch
  if (timing !== 'live' || (firedBar !== null && bar <= firedBar) || before === null) return { fire: false, now }
  // 同一根里：从不成立变成成立；换了一根：上一个样子得正好是前一根的，跟前一根比。
  const follows = before.bar === bar ? before.holds === false : before.bar === data.times[i - 1]
  return { fire: follows && starts(alert, data, i, end), now }
}
