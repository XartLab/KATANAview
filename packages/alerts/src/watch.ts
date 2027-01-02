// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertRule, Message, PriceAlert } from './types.ts'
import { ALERT_CONDITIONS, MINUTE, conditionKind, isText, oneOf } from './rules.ts'
import type { AlertBarSnapshot } from './template.ts'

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
  /** 收盘判定判到哪一根了（开盘时刻）：重启、断线回来从下一根接着看。null 是还没判断过；盘中实时没有进度，一直是 null。 */
  seen: number | null
  /** 最近响的是哪一根（开盘时刻）：同一根不响第二次。 */
  firedBar: number | null
  /** 图上改了参数或画线、提醒跟着换的时刻，和换之前的名字；没跟过是 null。 */
  followed: { at: number; from: string } | null
  /** 图上的指标或画线删掉了：仍按删之前的样子看。 */
  orphan: boolean
  /** 收盘判定当作没有成交、跳过去了的缺口（最近几处）：后来又补上了，要在记录里补一条。 */
  skipped: readonly Hole[]
  /** 图上正在改参数、拖线（松手的时刻）：新的送到之前不判；平时是 null。 */
  changing: number | null
}

/** 一处缺口：缺的在 after 和 before 这两根（开盘时刻）中间。 */
export type Hole = { after: number; before: number }
/** 记着的缺口最多这么多处，再多忘掉最早的。 */
export const MAX_SKIPPED = 20

/** 跳过去的缺口后来补上了：补来几根、头尾是哪根，按完整的数据这几根里应该响几次。 */
export type Late = { count: number; from: number; to: number; hits: number }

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
  /** 触发所在 K 线的 OHLCV 快照（供消息模板占位符渲染）。 */
  ohlcv?: AlertBarSnapshot
  missed?: Missed
  /** 只记一笔，不是触发：不出声、不推送。 */
  late?: Late
}

/**
 * 现在为什么没在看这条提醒：source 没有这个品种的数据源；loading 正在取 K 线；offline 行情断了；history K 线取不到；
 * stale 连着但该来的 K 线没来；polling 推送断了、靠定时取数，收盘判定还在判，不算没在看；gap 中间缺 K 线，停在缺口前；behind 盘中来得太快没跟上；changing 图上正在改；
 * settling 到期了，等往左平移的线要的后几根收了做最后一次判定；script 脚本跑不起来；study 这个指标服务算不了；novalue 算不出值（K 线不够热身）；anchor 画线的起点比取得到的 K 线还早；
 * ended 画的线已经走到头。detail 是原话，不翻。since 是从什么时候起没在看。
 */
export type WatchFaultCode =
  | 'source'
  | 'loading'
  | 'offline'
  | 'history'
  | 'stale'
  | 'polling'
  | 'gap'
  | 'behind'
  | 'changing'
  | 'settling'
  | 'script'
  | 'study'
  | 'novalue'
  | 'anchor'
  | 'ended'
  /** 持仓提醒（#3067）：这个品种还没收到过价，止盈止损判不了。 */
  | 'noprice'
  /** 持仓提醒：开市时间里行情价不再更新了，since 是最后一次更新的时刻。 */
  | 'stalled'
  /** 持仓提醒：行情还在来，但最后一笔成交是 since 那时候的；照常在判。 */
  | 'lasttrade'
  /** 持仓提醒：今天除权除息查不成；照常在判。 */
  | 'noexright'
export type WatchFault = { code: WatchFaultCode; detail?: string; since?: number }

/** 频率为「每分钟最多一次」时的冷却间隔（毫秒），与逐笔判定（judge.ts）保持一致。 */
export const WATCH_MINUTE_COOLDOWN_MS = MINUTE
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
  // 持仓提醒（#3067）的含等于与日期条件只按价格、时刻判，看线的提醒不认。
  if (kind === 'date' || rule.condition === 'atLeast' || rule.condition === 'atMost') return mismatch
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
  skipped: [],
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
    skipped: (Array.isArray(value.skipped) ? value.skipped : [])
      .filter((hole: unknown): hole is Hole => record(hole) && finite(hole.after) && finite(hole.before))
      .map(({ after, before }) => ({ after, before }))
      .slice(-MAX_SKIPPED),
    changing: timeOrNull(value.changing),
  }
}

const ohlcvOk = (value: unknown): value is AlertBarSnapshot =>
  record(value) &&
  finite(value.open) &&
  finite(value.high) &&
  finite(value.low) &&
  finite(value.close) &&
  (value.volume === undefined || finite(value.volume))

export function decodeTriggerWatch(value: unknown): TriggerWatch | null {
  if (!record(value) || !isText(value.label, MAX_WATCH_LABEL) || !isText(value.interval, 8) || !finite(value.bar))
    return null
  const { missed, late, ohlcv } = value
  return {
    label: value.label,
    ...(isText(value.against, MAX_WATCH_LABEL) ? { against: value.against } : {}),
    interval: value.interval,
    timing: value.timing === 'live' ? 'live' : 'close',
    bar: value.bar,
    value: timeOrNull(value.value),
    bound: timeOrNull(value.bound),
    ...(ohlcvOk(ohlcv)
      ? {
          ohlcv: {
            open: ohlcv.open,
            high: ohlcv.high,
            low: ohlcv.low,
            close: ohlcv.close,
            ...(ohlcv.volume !== undefined ? { volume: ohlcv.volume } : {}),
          },
        }
      : {}),
    ...(record(missed) && finite(missed.count) && finite(missed.from) && finite(missed.to)
      ? { missed: { count: missed.count, from: missed.from, to: missed.to, partial: missed.partial === true } }
      : {}),
    ...(record(late) && finite(late.count) && finite(late.from) && finite(late.to) && finite(late.hits)
      ? { late: { count: late.count, from: late.from, to: late.to, hits: late.hits } }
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
  /** 每根的收盘价：拿来估算误差有多大（MACD 在零轴上时两边都是零，看不出是哪个量级的价算出来的）。 */
  close?: readonly number[]
}

/** 两个数差得比这点还小，是算的时候的误差（对数轴的线要取对数再换回来，均线要累加），当作相等。 */
const TOLERANCE = 1e-9
const CLOSE_TOLERANCE = 1e-13

/** 数据里第 i 根上条件成立不成立（一下子的事是这一根有没有发生）；值不全、判断不了是 null。 */
export function holdsAt(rule: AlertRule, data: WatchData, i: number): boolean | null {
  const now = data.left[i] ?? null
  const compare = (a: number, b: number): number => {
    const noise = Math.max(TOLERANCE * Math.abs(a), TOLERANCE * Math.abs(b), CLOSE_TOLERANCE * (data.close?.[i] ?? 0))
    return Math.abs(a - b) <= noise ? 0 : a - b
  }
  const within = (value: number, a: number, b: number) =>
    compare(value, Math.min(a, b)) >= 0 && compare(value, Math.max(a, b)) <= 0
  const kind = conditionKind(rule.condition)
  if (kind === 'signal') return now !== null
  const low = data.lower[i] ?? null
  if (now === null || low === null) return null
  if (rule.condition === 'greater') return compare(now, low) > 0
  if (rule.condition === 'less') return compare(now, low) < 0
  const was = data.left[i - 1] ?? null
  const lowWas = data.lower[i - 1] ?? null
  if (kind === 'level') {
    if (was === null || lowWas === null) return null
    // 右边也会动（均线、趋势线）：看两者的差有没有过零；碰到也算。
    const up = compare(was, lowWas) < 0 && compare(now, low) >= 0
    const down = compare(was, lowWas) > 0 && compare(now, low) <= 0
    return rule.condition === 'above' ? up : rule.condition === 'below' ? down : up || down
  }
  const high = data.upper?.[i] ?? null
  if (high === null) return null
  const inNow = within(now, low, high)
  if (rule.condition === 'inside') return inNow
  if (rule.condition === 'outside') return !inNow
  const highWas = data.upper?.[i - 1] ?? null
  if (was === null || lowWas === null || highWas === null) return null
  const inWas = within(was, lowWas, highWas)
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
  const { seen, firedBar } = alert.watch
  const out: ClosedJudged = { hits: [], upTo: null, stuck: null }
  const first = STATES.has(alert.condition) || conditionKind(alert.condition) === 'signal' ? lead : lead + 1
  // 按 K 线收盘时间同域计算每分钟冷却，避免与墙钟 triggeredAt 混用导致 M1 隔根漏报。
  let lastFiredClose = firedBar !== null && end(firedBar) > alert.armedAt ? end(firedBar) : null
  const stateMinute = alert.repeat === 'minute' && STATES.has(alert.condition)
  for (let i = 0; i < data.times.length - ahead; i++) {
    const time = data.times[i]!
    const over = end(time)
    if (over <= alert.armedAt || (seen !== null && time <= seen)) continue
    if (alert.expiresAt !== null && over > alert.expiresAt) break
    if (gapBefore(i) || (ahead > 0 && gapBefore(i + ahead))) return { ...out, stuck: 'gap' }
    if (lead > 0 && i < first) return { ...out, stuck: 'warmup' }
    out.upTo = i
    if (firedBar !== null && time <= firedBar) continue
    // 状态类（高于/低于/通道内外）配 repeat=minute 时，成立期间满 60 秒即再触发（与 judge.ts 对齐），不因冷却期压制后永久失活。
    const qualifies = stateMinute ? holdsAt(alert, data, i) === true : starts(alert, data, i, end)
    if (!qualifies) continue
    if (alert.repeat === 'minute' && lastFiredClose !== null && over - lastFiredClose < WATCH_MINUTE_COOLDOWN_MS)
      continue
    out.hits.push(i)
    lastFiredClose = over
    if (alert.repeat === 'once') break
  }
  return out
}

/** 盘中上一笔推送的样子：正在走的是哪一根、两边各是多少。 */
export type Observed = {
  bar: number
  left: number | null
  lower: number | null
  upper: number | null
}

/**
 * 盘中实时：只拿这一笔推送跟上一笔比，刚发生就响，一根最多响一次。before 是同一次连续观察里的上一笔；第一笔没有（null），只记下样子。
 * 中间隔了几根、换了一根都一样比；「出现」类的信号换了一根就是新的一次。
 */
export function judgeLive(
  alert: Watched,
  data: WatchData,
  before: Observed | null,
  nowMs?: number,
): { fire: boolean; now: Observed | null } {
  const i = data.times.length - 1
  const bar = data.times[i]
  if (bar === undefined) return { fire: false, now: null }
  const now: Observed = {
    bar,
    left: data.left[i] ?? null,
    lower: data.lower[i] ?? null,
    upper: data.upper?.[i] ?? null,
  }
  const { firedBar } = alert.watch
  if (before === null || (firedBar !== null && bar <= firedBar)) return { fire: false, now }
  // 同域冷却校验：给了墙钟 nowMs 时与 triggeredAt 比；未给 nowMs 时在 K 线开盘时刻域与 firedBar 比。
  const cooling =
    alert.repeat === 'minute' &&
    (nowMs !== undefined
      ? alert.triggeredAt !== null &&
        alert.triggeredAt >= alert.armedAt &&
        nowMs - alert.triggeredAt < WATCH_MINUTE_COOLDOWN_MS
      : firedBar !== null && bar - firedBar < WATCH_MINUTE_COOLDOWN_MS)
  if (cooling) return { fire: false, now }
  const pair: WatchData = {
    times: [before.bar, bar],
    left: [before.left, now.left],
    lower: [before.lower, now.lower],
    ...(data.upper ? { upper: [before.upper, now.upper] } : {}),
    ...(data.close ? { close: [data.close[i]!, data.close[i]!] } : {}),
  }
  if (holdsAt(alert, pair, 1) !== true) return { fire: false, now }
  if (conditionKind(alert.condition) === 'signal') return { fire: before.bar !== bar || before.left === null, now }
  // 状态类 + repeat=minute：条件持续成立且满冷却、且已进入新的一根（上方 firedBar 守卫），即可再次触发（与 judge.ts 一致）。
  if (STATES.has(alert.condition) && alert.repeat === 'minute') return { fire: true, now }
  return { fire: !STATES.has(alert.condition) || holdsAt(alert, pair, 0) === false, now }
}
