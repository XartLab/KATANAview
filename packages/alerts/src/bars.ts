// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALERT_CONDITIONS,
  ALERT_INTERVALS,
  BAR_REPEATS,
  MAX_ALERT_BARS,
  MAX_ALERT_DESTINATIONS,
  MAX_ALERT_MESSAGE,
  MAX_ALERT_NAME,
  MAX_ALERT_RULES,
  MAX_REF,
  MAX_SCRIPT_LABEL,
  MAX_SCRIPT_SLOTS,
  MAX_SCRIPT_WASM,
  MAX_WATCHLIST_SYMBOLS,
  MINUTE,
  conditionKind,
  isText,
  oneOf,
} from './rules.ts'
import type {
  AlertDrawing,
  AlertRepeat,
  AlertRule,
  AlertScript,
  AlertSeries,
  AlertTarget,
  BarFields,
  Message,
  PriceAlert,
} from './types.ts'

// 按周期判定的告警（#1991「告警对齐 TradingView」）：告警有自己的周期（可与图表不同），服务按这个周期订 K 线，每次 K 线更新判一次。
// 照 TradingView 的告警（帮助中心「Learn how to configure alerts」「Differences between alert frequencies」「Getting started with technical alerts」，
// 2026-11-15 本次抓取被拦、没读到，条件与频率的名字照 docs/parity/tradingview.md 第 8 节已记的；下面的语义细节待核对）：
// - 条件 13 种，左边是一条序列（价格或指标输出），右边是数、另一条序列或画线。
// - 「穿越」类比的是上一根（已收线）与这一根（正在走的，最新值）：跳空直接越过也算，正好碰到（等于）算穿过去了（同逐笔判定的 crossed）。
// - 「在 n 根内上涨 / 下跌」：这一根比它和它前面 n 根里的最低（涨）或最高（跌）多出这么多（或这么多百分比）；n = 1 就是跟上一根比。
// - 触发：只一次；每次（每次由不成立变成成立）；收盘一次（这一根收线时成立才触发）；每分钟最多一次。
// 判定是纯函数：序列的值由调用方（本机服务）算好给进来，这里不跑脚本、不订行情。

/** 一根 K 线（时间是开盘时刻）。 */
export type BarRow = { time: number; open: number; high: number; low: number; close: number; volume: number }

/** 一条序列在每一根上的值（与 bars 等长，NaN 是这一根没有值）；调用方实现，价格给收盘价，脚本给那个输出槽。 */
export type Columns = (series: AlertSeries) => readonly number[]

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isPoint = (value: unknown): value is { time: number; price: number } =>
  typeof value === 'object' &&
  value !== null &&
  finite((value as { time: unknown }).time) &&
  finite((value as { price: unknown }).price)

/** 画线在 time 这一刻的上下两条边（单线的 upper 是 null）；矩形在时间段外没有值。 */
export function drawingAt(drawing: AlertDrawing, time: number): { lower: number; upper: number | null } | null {
  switch (drawing.kind) {
    case 'hline':
      return { lower: drawing.price, upper: null }
    case 'trend':
    case 'channel': {
      const { a, b } = drawing
      const line = a.price + ((b.price - a.price) * (time - a.time)) / (b.time - a.time)
      if (drawing.kind === 'trend') return { lower: line, upper: null }
      const other = line + drawing.offset
      return { lower: Math.min(line, other), upper: Math.max(line, other) }
    }
    case 'rect':
      return time >= drawing.from && time <= drawing.to ? { lower: drawing.bottom, upper: drawing.top } : null
  }
}

/**
 * 一条条件在第 i 根上成不成立；要的值缺（NaN、画线没覆盖）、穿越类没有上一根就是不成立。
 * 「在 n 根内」往前不够 n 根时按现有的根算（至少要有上一根）：刚订上、历史又取不到时也能判。
 * 会动的线（趋势线、通道）按每根的开盘时刻取值：正在走的那根上线值停在开盘那一刻，周期长、线又陡时跟图上的线差一点（待核对 TradingView 的取法）。
 */
export function ruleHoldsAt(rule: AlertRule, bars: readonly BarRow[], columns: Columns, i: number): boolean {
  if (i < 0 || i >= bars.length) return false
  const raw = columns(rule.subject ?? { kind: 'price' })
  const marker = rule.subject?.kind === 'plot' && rule.subject.script.markers.includes(rule.subject.output)
  const subject = (k: number) => (marker ? (Number.isNaN(raw[k]) ? 0 : 1) : (raw[k] ?? Number.NaN))
  const target = rule.target
  const other = target?.kind === 'series' ? columns(target.series) : null
  const bounds = (k: number): { lower: number; upper: number | null } | null => {
    if (!target) return { lower: rule.price, upper: rule.upper }
    if (target.kind === 'series') return { lower: other![k] ?? Number.NaN, upper: null }
    return drawingAt(target.drawing, bars[k]!.time)
  }
  const ok = (...values: (number | null | undefined)[]) => values.every((value) => finite(value))
  const now = subject(i)
  const here = bounds(i)
  switch (conditionKind(rule.condition)) {
    case 'level': {
      if (!here || !ok(now, here.lower)) return false
      if (rule.condition === 'greater') return now > here.lower
      if (rule.condition === 'less') return now < here.lower
      const before = i > 0 ? bounds(i - 1) : null
      const was = subject(i - 1)
      if (!before || !ok(was, before.lower)) return false
      // 跟一条会动的线比（另一条序列、趋势线）：看两者的差有没有过零；跟定值比时就是逐笔判定的 crossed。
      const up = was - before.lower < 0 && now - here.lower >= 0
      const down = was - before.lower > 0 && now - here.lower <= 0
      return rule.condition === 'above' ? up : rule.condition === 'below' ? down : up || down
    }
    case 'channel': {
      const inside = (k: number, edge: { lower: number; upper: number | null } | null) => {
        const value = subject(k)
        if (!edge || !ok(value, edge.lower, edge.upper)) return null
        return value >= edge.lower && value <= edge.upper!
      }
      const inNow = inside(i, here)
      if (inNow === null) return false
      if (rule.condition === 'inside') return inNow
      if (rule.condition === 'outside') return !inNow
      const inBefore = i > 0 ? inside(i - 1, bounds(i - 1)) : null
      if (inBefore === null) return false
      return rule.condition === 'enter' ? !inBefore && inNow : inBefore && !inNow
    }
    case 'move': {
      const n = rule.bars ?? 0
      if (n < 1 || i < 1 || !ok(now)) return false
      let low = Number.POSITIVE_INFINITY
      let high = Number.NEGATIVE_INFINITY
      for (let k = Math.max(0, i - n); k <= i; k++) {
        const value = subject(k)
        if (!finite(value)) continue
        low = Math.min(low, value)
        high = Math.max(high, value)
      }
      switch (rule.condition) {
        case 'up':
          return now - low >= rule.price
        case 'down':
          return high - now >= rule.price
        case 'upPct':
          return low !== 0 && ((now - low) / Math.abs(low)) * 100 >= rule.price
        default:
          return high !== 0 && ((high - now) / Math.abs(high)) * 100 >= rule.price
      }
    }
  }
}

/** 主条件加多条件，按 and / or 合起来。 */
export function alertHoldsAt(alert: PriceAlert, bars: readonly BarRow[], columns: Columns, i: number): boolean {
  const main = ruleHoldsAt(alert, bars, columns, i)
  const also = alert.also
  if (!also || also.rules.length === 0) return main
  const rest = also.rules.map((rule) => ruleHoldsAt(rule, bars, columns, i))
  return also.join === 'and' ? main && rest.every(Boolean) : main || rest.some(Boolean)
}

/** 一条告警在一个品种上一路带着的：上一次看时成立不成立（「每次」看由不成立变成立）、上一次触发的时刻（「每分钟」）。 */
export type BarState = { held: boolean; firedAt: number | null }
export const createBarState = (): BarState => ({ held: false, firedAt: null })

/**
 * 这一次要不要触发。phase：live 是正在走的那根更新了（最新值），close 是一根刚收线（用它收线时的值）。
 * 「收盘一次」只看 close；其余三种只看 live（收线时的值就是那根最后一次 live 更新的值，不重复看）。state 跟着往前走。
 */
export function decideBar(repeat: AlertRepeat, holds: boolean, phase: 'live' | 'close', now: number, state: BarState) {
  if (repeat === 'close') {
    if (phase !== 'close' || !holds) return false
    state.firedAt = now
    return true
  }
  if (phase !== 'live') return false
  const before = state.held
  state.held = holds
  const fire =
    holds &&
    (repeat === 'once' ||
      (repeat === 'every' && !before) ||
      (repeat === 'minute' && (state.firedAt === null || now - state.firedAt >= MINUTE)))
  if (fire) state.firedAt = now
  return fire
}

// ---- 校验（建、改按周期判定的告警时；存档读回来时） ----

/** forLog：触发记录里的脚本不带模块（wasm 是空串），只留名字与输出名给界面写。 */
function checkScript(script: unknown, forLog = false): Message | null {
  const value = script as Partial<AlertScript> | null
  if (
    !value ||
    !isText(value.name, MAX_SCRIPT_LABEL) ||
    typeof value.wasm !== 'string' ||
    (value.wasm.length === 0 && !forLog) ||
    value.wasm.length > MAX_SCRIPT_WASM ||
    !/^[A-Za-z0-9+/]*=*$/.test(value.wasm) ||
    !Array.isArray(value.inputs) ||
    value.inputs.length > MAX_SCRIPT_SLOTS ||
    !value.inputs.every(finite) ||
    !Array.isArray(value.outputs) ||
    value.outputs.length === 0 ||
    value.outputs.length > MAX_SCRIPT_SLOTS ||
    !value.outputs.every((name) => typeof name === 'string' && name.length <= MAX_SCRIPT_LABEL) ||
    !Array.isArray(value.markers) ||
    !value.markers.every((slot) => Number.isInteger(slot) && slot >= 0 && slot < value.outputs!.length)
  )
    return /*i18n*/ { id: 'alerts.bar.badScript', message: '指标脚本不完整（要先在图上编译通过）' }
  return null
}

function checkSeries(series: unknown, forLog = false): Message | null {
  const value = series as { kind?: unknown; script?: AlertScript; output?: number } | null
  if (!value || (value.kind !== 'price' && value.kind !== 'plot'))
    return /*i18n*/ { id: 'alerts.bar.badSeries', message: '看的序列不认识' }
  if (value.kind === 'price') return null
  const problem = checkScript(value.script, forLog)
  if (problem) return problem
  return Number.isInteger(value.output) && value.output! >= 0 && value.output! < value.script!.outputs.length
    ? null
    : /*i18n*/ { id: 'alerts.bar.badOutput', message: '脚本没有这个输出' }
}

function checkDrawing(drawing: unknown): Message | null {
  const value = drawing as Partial<AlertDrawing> & Record<string, unknown>
  const wrong = /*i18n*/ { id: 'alerts.bar.badDrawing', message: '画线的位置不完整' }
  if (!value || typeof value !== 'object') return wrong
  switch (value.kind) {
    case 'hline':
      return finite(value.price) ? null : wrong
    case 'trend':
    case 'channel':
      if (!isPoint(value.a) || !isPoint(value.b) || value.a.time === value.b.time) return wrong
      return value.kind === 'trend' || (finite(value.offset) && value.offset !== 0) ? null : wrong
    case 'rect':
      return finite(value.from) &&
        finite(value.to) &&
        value.to > value.from &&
        finite(value.top) &&
        finite(value.bottom) &&
        value.top > value.bottom
        ? null
        : wrong
    default:
      return wrong
  }
}

/** 按周期判定的一条条件配不配得上；配得上返回 null。 */
export function checkBarRule(rule: Partial<AlertRule>, forLog = false): Message | null {
  if (!oneOf(ALERT_CONDITIONS, rule.condition))
    return /*i18n*/ { id: 'alerts.rule.unknownCondition', message: '条件不认识' }
  const kind = conditionKind(rule.condition)
  const subject = rule.subject ?? { kind: 'price' }
  const problem = checkSeries(subject, forLog)
  if (problem) return problem
  const target = rule.target as Partial<AlertTarget> | undefined
  if (target !== undefined) {
    if (target.kind === 'series') {
      if (kind !== 'level')
        return /*i18n*/ {
          id: 'alerts.bar.seriesLevelOnly',
          message: '跟另一条序列比只能用穿越、上穿、下穿、大于、小于',
        }
      const wrong = checkSeries(target.series, forLog)
      if (wrong) return wrong
    } else if (target.kind === 'drawing') {
      const wrong = checkDrawing(target.drawing)
      if (wrong) return wrong
      const two = target.drawing!.kind === 'channel' || target.drawing!.kind === 'rect'
      if (kind === 'move') return /*i18n*/ { id: 'alerts.bar.moveValueOnly', message: '上涨、下跌只能跟一个数比' }
      if (kind === 'channel' && !two)
        return /*i18n*/ { id: 'alerts.bar.channelNeedsTwo', message: '通道类条件要选平行通道或矩形' }
      if (kind === 'level' && two)
        return /*i18n*/ { id: 'alerts.bar.levelNeedsOne', message: '平行通道和矩形要用进入、离开、在通道内外' }
    } else return /*i18n*/ { id: 'alerts.bar.badTarget', message: '比的对象不认识' }
  } else {
    if (!finite(rule.price)) return /*i18n*/ { id: 'alerts.bar.valueMissing', message: '要填一个数' }
    if (kind === 'channel' && !(finite(rule.upper) && rule.upper > rule.price))
      return /*i18n*/ { id: 'alerts.rule.upperBelowLower', message: '通道的上沿要高过下沿' }
  }
  if (kind === 'move') {
    if (!(finite(rule.price) && rule.price > 0))
      return /*i18n*/ { id: 'alerts.rule.moveBelowZero', message: '幅度要大于 0' }
    if (rule.condition === 'downPct' && rule.price >= 100)
      return /*i18n*/ { id: 'alerts.rule.percentTooBig', message: '百分比要小于 100' }
    if (!(Number.isInteger(rule.bars) && rule.bars! >= 1 && rule.bars! <= MAX_ALERT_BARS))
      return /*i18n*/ {
        id: 'alerts.bar.badBars',
        message: '根数要是 1 到 {max} 的整数',
        values: { max: MAX_ALERT_BARS },
      }
  }
  return null
}

/** 只留这种条件用得上的（同 ruleOf，按周期判定的版本）。 */
export function barRuleOf(rule: AlertRule): AlertRule {
  const kind = conditionKind(rule.condition)
  return {
    condition: rule.condition,
    price: finite(rule.price) ? rule.price : 0,
    upper: kind === 'channel' && !rule.target ? rule.upper : null,
    window: null,
    bars: kind === 'move' ? rule.bars! : null,
    ...(rule.subject && rule.subject.kind !== 'price' ? { subject: rule.subject } : {}),
    ...(rule.target ? { target: rule.target } : {}),
  }
}

/** 按周期判定的告警自己的那几样（周期、触发、名字、消息、自选、多条件、渠道）；通过返回 null。 */
export function checkBarFields(fields: BarFields & { repeat?: AlertRepeat }): Message | null {
  if (!oneOf(ALERT_INTERVALS, fields.interval))
    return /*i18n*/ { id: 'alerts.bar.badInterval', message: '告警周期不认识' }
  if (fields.repeat !== undefined && !oneOf(BAR_REPEATS, fields.repeat))
    return /*i18n*/ { id: 'alerts.bar.badRepeat', message: '触发只能是只一次、每次、收盘一次或每分钟一次' }
  if (fields.name !== undefined && (typeof fields.name !== 'string' || fields.name.length > MAX_ALERT_NAME))
    return /*i18n*/ { id: 'alerts.bar.nameTooLong', message: '告警名最多 {max} 字', values: { max: MAX_ALERT_NAME } }
  if (fields.message !== undefined && (typeof fields.message !== 'string' || fields.message.length > MAX_ALERT_MESSAGE))
    return /*i18n*/ {
      id: 'alerts.bar.messageTooLong',
      message: '消息最多 {max} 字',
      values: { max: MAX_ALERT_MESSAGE },
    }
  if (
    fields.symbols !== undefined &&
    (!Array.isArray(fields.symbols) ||
      fields.symbols.length === 0 ||
      fields.symbols.length > MAX_WATCHLIST_SYMBOLS ||
      !fields.symbols.every((symbol) => isText(symbol, MAX_REF)))
  )
    return /*i18n*/ {
      id: 'alerts.bar.badWatchlist',
      message: '自选告警要有 1 到 {max} 个品种',
      values: { max: MAX_WATCHLIST_SYMBOLS },
    }
  if (fields.also !== undefined) {
    const also = fields.also as Partial<BarFields['also']> & Record<string, unknown>
    if (!also || (also.join !== 'and' && also.join !== 'or') || !Array.isArray(also.rules))
      return /*i18n*/ { id: 'alerts.bar.badAlso', message: '多条件要选「全部满足」或「任一满足」' }
    if (also.rules.length + 1 > MAX_ALERT_RULES)
      return /*i18n*/ { id: 'alerts.bar.tooManyRules', message: '最多 {max} 个条件', values: { max: MAX_ALERT_RULES } }
    for (const rule of also.rules) {
      const problem = checkBarRule(rule)
      if (problem) return problem
    }
  }
  if (
    fields.to !== undefined &&
    (!Array.isArray(fields.to) || fields.to.length > MAX_ALERT_DESTINATIONS || !fields.to.every((id) => isText(id, 64)))
  )
    return /*i18n*/ { id: 'alerts.bar.badDestinations', message: '通知渠道不认识' }
  return null
}

const lightSeries = (series: AlertSeries): AlertSeries =>
  series.kind === 'plot' ? { ...series, script: { ...series.script, wasm: '', inputs: [] } } : series

/** 触发记录里的条件：脚本只留名字与输出名，不带模块（记录最多 MAX_ALERT_LOG 条，每次触发都整份存盘、整份给界面）。 */
export function logRuleOf(rule: AlertRule): AlertRule {
  const clean = barRuleOf(rule)
  return {
    ...clean,
    ...(clean.subject ? { subject: lightSeries(clean.subject) } : {}),
    ...(clean.target?.kind === 'series'
      ? { target: { kind: 'series', series: lightSeries(clean.target.series) } }
      : {}),
  }
}

/** 拷出按周期判定的那几样（去掉没写的）。 */
export function barFieldsOf(fields: BarFields): BarFields {
  return {
    ...(fields.interval !== undefined ? { interval: fields.interval } : {}),
    ...(fields.name !== undefined && fields.name.trim() !== '' ? { name: fields.name.trim() } : {}),
    ...(fields.message !== undefined && fields.message.trim() !== '' ? { message: fields.message } : {}),
    ...(fields.symbols !== undefined ? { symbols: fields.symbols.map((symbol) => symbol.trim()) } : {}),
    ...(fields.also !== undefined && fields.also.rules.length > 0
      ? { also: { join: fields.also.join, rules: fields.also.rules.map(barRuleOf) } }
      : {}),
    ...(fields.to !== undefined ? { to: [...fields.to] } : {}),
  }
}

/** 一条告警要的全部序列（主条件、多条件的左右两边），服务据此决定要跑哪些脚本。 */
export function seriesOf(alert: PriceAlert): AlertSeries[] {
  const out: AlertSeries[] = []
  for (const rule of [alert, ...(alert.also?.rules ?? [])]) {
    out.push(rule.subject ?? { kind: 'price' })
    if (rule.target?.kind === 'series') out.push(rule.target.series)
  }
  return out
}
