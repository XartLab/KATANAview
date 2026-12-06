// SPDX-License-Identifier: AGPL-3.0-only
// A 股盘中信号（分钟 K，TSP G03）与信号回放（G04，#2760）：由已完成的一分钟 K 算盘中特征，按条件的上升沿判触发，再给回放用的「之后 N 分钟」表现。
// 盯盘（实时）、图上的标记、回放工具共用这一份，口径只在这里写一处（为以后搬到 Rust，只有纯函数，不读时间、不做 IO）。
// 口径照 tick-stock-panel（shy3130/tick-stock-panel，提交 ef7a9c9，MIT，2026-12-07 读）：特征照 backend/app/strategy/intraday_features.py，
// 条件、上穿下穿与上升沿照 backend/app/strategy/custom_signals.py 第 576–706 行（apply_intraday_edges），内置的分时穿越与 min_bars = 2 照
// backend/app/strategy/intraday_signals.py，盯盘「首次只建基线、只有新的已完成柱才判」照同文件的 IntradaySignalEvaluator；
// 同一信号、同一根柱只报一次照 QuantDinger（Apache-2.0，提交 08da2f4）indicator_signal_alerts.py 的指纹去重。只搬口径，用 TypeScript 重写。
// 跟 TSP 不同的几处（都在 #2760 的实现决定里）：
// - 均价：Bar 没有成交额时用典型价 ×量代替（跟图上的分时均价线 vwap-twap 同口径）；给了成交额照 TSP（Σ额 ÷ Σ量，我们的量是股、TSP 是手）。
// - 开盘 30 分钟高低点按钟点（开盘时刻在 10:00 之前的柱），从 09:59 那根起有值；TSP 按「上午第 30 根」，缺柱的日子整天是空。
// - 开盘时刻早于 09:30 的柱（有的数据源把开盘集合竞价单给一根）算进日内累计，不进滚动放量窗口。
// - 冷却（cooldownMinutes）与之后的表现是我们加的；TSP 的冷却在监控规则上，回放只回触发时点。
// 金样例 cn-minute-signals.vectors.json：TSP 原样能跑的用例拿 TSP 的 build_feature_frame 与 apply_intraday_edges 跑出，
// 上面几处不同的用例拿照这里口径写的 Python 参考实现跑出（一次性脚本不进仓库，见 cn-minute-signals.test.ts 文件头）。

const MINUTE = 60_000
const BEIJING = 8 * 3_600_000

/** 一根分钟 K：time 是开盘时刻（毫秒），量是股；amount 是成交额（元），数据源不给就不写。 */
export type MinuteBar = {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  amount?: number
}

/**
 * 盘中特征（比例一律是小数，0.012 是 1.2%）：
 * price 收盘价；vwap 分时均价；pctPrevClose 相对昨收；pctOpen 相对当日开盘；volRatio1 / 3 / 5 本时段最近 N 根量和 ÷ 再往前 N 根；
 * dayHighDist / dayLowDist 距当日最高 / 最低；open30HighDist / open30LowDist 距开盘 30 分钟最高 / 最低。
 */
export const MINUTE_FEATURES = [
  'price',
  'vwap',
  'pctPrevClose',
  'pctOpen',
  'volRatio1',
  'volRatio3',
  'volRatio5',
  'dayHighDist',
  'dayLowDist',
  'open30HighDist',
  'open30LowDist',
] as const
export type MinuteFeature = (typeof MINUTE_FEATURES)[number]
export type MinuteFeatures = Record<MinuteFeature, number | null>

/** 一根已完成柱的特征：time 柱的开盘时刻，day 北京日期（交易日），index 当日第几根（从 1 数）。取不到的特征是 null。 */
export type FeatureRow = { time: number; day: string; index: number } & MinuteFeatures

/** 昨收：按交易日（北京日期 YYYY-MM-DD）给；没有返回 null 或 undefined。 */
export type PrevCloseOf = (day: string) => number | null | undefined

const VOL_WINDOWS = [1, 3, 5] as const
/** 上午与下午的分界：开盘时刻在 12:00 之前的是上午时段（午休 11:30–13:00 之间没有柱，取中间哪一刻都一样）。 */
const NOON = 12 * 60
/** 连续竞价开始（北京 09:30）：开盘时刻早于它的柱是开盘集合竞价那一根。 */
const CONTINUOUS = 9 * 60 + 30
/** 开盘 30 分钟的止点（北京 10:00，不含）与「第 30 分钟走完」的那根（09:59）。 */
const OPEN30_END = 10 * 60
const OPEN30_LAST = OPEN30_END - 1

/** 北京时间的日期与当日分钟数（09:30 是 570）。 */
export function beijingClock(time: number): { day: string; minute: number } {
  const local = new Date(time + BEIJING)
  return { day: local.toISOString().slice(0, 10), minute: local.getUTCHours() * 60 + local.getUTCMinutes() }
}

const ratio = (value: number, base: number | null): number | null =>
  base !== null && base > 0 ? value / base - 1 : null

/**
 * 分钟 K → 每根已完成柱一行特征。bars 按时间升序、可跨多个交易日（按北京日期分组）；asOf 给了就只用 time + 1 分钟 ≤ asOf 的柱
 * （盘中正在走的那根不算，回放不传）。重复时刻的柱只留后一根。
 */
export function minuteFeatures(
  bars: readonly MinuteBar[],
  options: { prevClose?: PrevCloseOf; asOf?: number } = {},
): FeatureRow[] {
  const done = dedupe(options.asOf === undefined ? bars : bars.filter((bar) => bar.time + MINUTE <= options.asOf!))
  const rows: FeatureRow[] = []
  let day = ''
  let index = 0
  let cumVolume = 0
  let cumAmount = 0
  let dayOpen = 0
  let dayHigh = -Infinity
  let dayLow = Infinity
  let open30High = -Infinity
  let open30Low = Infinity
  let prevClose: number | null = null
  // 本时段（上午 / 下午）里参与滚动窗口的量，竞价那根不进。
  let session = -1
  let window: number[] = []
  for (const bar of done) {
    const clock = beijingClock(bar.time)
    if (clock.day !== day) {
      day = clock.day
      index = 0
      cumVolume = 0
      cumAmount = 0
      dayOpen = bar.open
      dayHigh = -Infinity
      dayLow = Infinity
      open30High = -Infinity
      open30Low = Infinity
      const given = options.prevClose?.(day)
      prevClose = typeof given === 'number' && Number.isFinite(given) ? given : null
      session = -1
    }
    index += 1
    const amount = bar.amount ?? ((bar.high + bar.low + bar.close) / 3) * bar.volume
    cumVolume += bar.volume
    cumAmount += amount
    dayHigh = Math.max(dayHigh, bar.high)
    dayLow = Math.min(dayLow, bar.low)
    if (clock.minute < OPEN30_END) {
      open30High = Math.max(open30High, bar.high)
      open30Low = Math.min(open30Low, bar.low)
    }
    const auction = clock.minute < CONTINUOUS
    const part = clock.minute < NOON ? 0 : 1
    if (part !== session) {
      session = part
      window = []
    }
    if (!auction) window.push(bar.volume)
    const volRatio = (n: number): number | null => {
      if (auction || window.length < 2 * n) return null
      let current = 0
      let before = 0
      for (let i = window.length - n; i < window.length; i++) current += window[i]
      for (let i = window.length - 2 * n; i < window.length - n; i++) before += window[i]
      return before > 0 ? current / before : null
    }
    const open30Ready = clock.minute >= OPEN30_LAST && open30High > -Infinity
    const row: FeatureRow = {
      time: bar.time,
      day,
      index,
      price: bar.close,
      vwap: cumVolume > 0 ? cumAmount / cumVolume : null,
      pctPrevClose: ratio(bar.close, prevClose),
      pctOpen: ratio(bar.close, dayOpen),
      volRatio1: volRatio(VOL_WINDOWS[0]),
      volRatio3: volRatio(VOL_WINDOWS[1]),
      volRatio5: volRatio(VOL_WINDOWS[2]),
      dayHighDist: ratio(bar.close, dayHigh),
      dayLowDist: ratio(bar.close, dayLow),
      open30HighDist: open30Ready ? ratio(bar.close, open30High) : null,
      open30LowDist: open30Ready ? ratio(bar.close, open30Low) : null,
    }
    rows.push(row)
  }
  return rows
}

/** 同一时刻来了两根（数据源更新了那一根）：留后一根。 */
function dedupe(bars: readonly MinuteBar[]): readonly MinuteBar[] {
  if (bars.every((bar, i) => i === 0 || bar.time !== bars[i - 1].time)) return bars
  const out: MinuteBar[] = []
  for (const bar of bars) {
    if (out.length > 0 && out[out.length - 1].time === bar.time) out[out.length - 1] = bar
    else out.push(bar)
  }
  return out
}

// ── 条件与信号 ──

/** 比较：gt 高于、gte 不低于、lt 低于、lte 不高于；crossUp 上穿、crossDown 下穿（跟同一交易日的上一根柱比）。 */
export type SignalOp = 'gt' | 'gte' | 'lt' | 'lte' | 'crossUp' | 'crossDown'
/** 一个条件：左边是特征，右边是数或另一个特征。 */
export type SignalCondition = { left: MinuteFeature; op: SignalOp; right: number | MinuteFeature }

/**
 * 一个信号：条件全部成立（AND）的上升沿触发。minBars：当日第几根（从 1 数）≥ 它才可能触发；
 * cooldownMinutes：触发后这么多分钟（按柱的开盘时刻）里同一信号不再触发，0 不冷却。
 */
export type MinuteSignal = {
  id: string
  conditions: readonly SignalCondition[]
  minBars?: number
  cooldownMinutes?: number
}

const valueOf = (row: FeatureRow, side: number | MinuteFeature): number | null =>
  typeof side === 'number' ? side : row[side]

function holds(row: FeatureRow, prev: FeatureRow | null, condition: SignalCondition): boolean {
  const left = row[condition.left]
  const right = valueOf(row, condition.right)
  if (left === null || right === null) return false
  switch (condition.op) {
    case 'gt':
      return left > right
    case 'gte':
      return left >= right
    case 'lt':
      return left < right
    case 'lte':
      return left <= right
    case 'crossUp':
    case 'crossDown': {
      if (prev === null) return false
      const before = prev[condition.left]
      const beforeRight = valueOf(prev, condition.right)
      if (before === null || beforeRight === null) return false
      return condition.op === 'crossUp' ? before <= beforeRight && left > right : before >= beforeRight && left < right
    }
  }
}

/** 每一根的条件组合成没成立（还没取上升沿）；跨日的上一根不算上一根。 */
export function signalStates(rows: readonly FeatureRow[], signal: MinuteSignal): boolean[] {
  return rows.map((row, i) => {
    const prev = i > 0 && rows[i - 1].day === row.day ? rows[i - 1] : null
    return signal.conditions.length > 0 && signal.conditions.every((condition) => holds(row, prev, condition))
  })
}

/**
 * 触发的是哪几根（rows 的下标，升序）：条件组合由不成立变成立的那一根；当日第一根不触发（前值当成立，照 TSP 的 fill_null(True)）；
 * 再按 minBars 与冷却筛。
 */
export function signalHits(rows: readonly FeatureRow[], signal: MinuteSignal): number[] {
  const states = signalStates(rows, signal)
  const minBars = signal.minBars ?? 0
  const cooldown = (signal.cooldownMinutes ?? 0) * MINUTE
  const hits: number[] = []
  let lastHit: FeatureRow | null = null
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    const first = i === 0 || rows[i - 1].day !== row.day
    if (!states[i] || first || states[i - 1]) continue
    if (row.index < minBars) continue
    if (cooldown > 0 && lastHit !== null && lastHit.day === row.day && row.time - lastHit.time < cooldown) continue
    hits.push(i)
    lastHit = row
  }
  return hits
}

// ── 内置信号 ──

export const BUILTIN_SIGNALS = [
  'avgCrossUp',
  'avgCrossDown',
  'turnUp',
  'turnDown',
  'open30Break',
  'open30Breakdown',
  'dayHigh',
  'dayLow',
  'volumeSurge',
] as const
export type BuiltinSignal = (typeof BUILTIN_SIGNALS)[number]
export type VolumeWindow = (typeof VOL_WINDOWS)[number]
export const VOLUME_WINDOWS: readonly VolumeWindow[] = VOL_WINDOWS

/**
 * 放量倍数的默认值：本时段最近 N 根量和是再往前 N 根的 2 倍。待定（测量票 #2761）：起步值，没有实测依据；
 * 参照 TSP 的市场概览「高量比」按日量比 ≥ 1.5（market_overview_builder.py:554），那是日量比、不是分钟放量比。
 */
export const DEFAULT_SURGE_MULTIPLE = 2
/** 分时穿越类的最少根数。依据：TSP intraday_signals.py 的 _LEGACY_MIN_BARS = 2（至少两根已完成柱才判穿越）。 */
export const CROSS_MIN_BARS = 2

/** 内置信号的可调参数：放量的窗口与倍数，冷却分钟数。 */
export type SignalParams = { window?: VolumeWindow; multiple?: number; cooldownMinutes?: number }

const VOLUME_FEATURE: Record<VolumeWindow, MinuteFeature> = { 1: 'volRatio1', 3: 'volRatio3', 5: 'volRatio5' }

/** 内置信号的定义（条件见 #2760 的「内置信号」表）。 */
export function builtinSignal(id: BuiltinSignal, params: SignalParams = {}): MinuteSignal {
  const cooldownMinutes = params.cooldownMinutes ?? 0
  const make = (conditions: SignalCondition[], minBars = 0): MinuteSignal => ({
    id,
    conditions,
    minBars,
    cooldownMinutes,
  })
  switch (id) {
    case 'avgCrossUp':
      return make([{ left: 'price', op: 'crossUp', right: 'vwap' }], CROSS_MIN_BARS)
    case 'avgCrossDown':
      return make([{ left: 'price', op: 'crossDown', right: 'vwap' }], CROSS_MIN_BARS)
    case 'turnUp':
      return make([{ left: 'pctPrevClose', op: 'crossUp', right: 0 }], CROSS_MIN_BARS)
    case 'turnDown':
      return make([{ left: 'pctPrevClose', op: 'crossDown', right: 0 }], CROSS_MIN_BARS)
    case 'open30Break':
      return make([{ left: 'open30HighDist', op: 'crossUp', right: 0 }])
    case 'open30Breakdown':
      return make([{ left: 'open30LowDist', op: 'crossDown', right: 0 }])
    case 'dayHigh':
      return make([{ left: 'dayHighDist', op: 'gte', right: 0 }])
    case 'dayLow':
      return make([{ left: 'dayLowDist', op: 'lte', right: 0 }])
    case 'volumeSurge':
      return make([
        {
          left: VOLUME_FEATURE[params.window ?? 1],
          op: 'gte',
          right: params.multiple ?? DEFAULT_SURGE_MULTIPLE,
        },
      ])
  }
}

/** 信号偏多还是偏空（图上的箭头方向、颜色用）：放量不分方向，按触发那根的涨跌定。 */
export function signalSide(id: BuiltinSignal): 'up' | 'down' | 'neutral' {
  if (id === 'avgCrossUp' || id === 'turnUp' || id === 'open30Break' || id === 'dayHigh') return 'up'
  if (id === 'avgCrossDown' || id === 'turnDown' || id === 'open30Breakdown' || id === 'dayLow') return 'down'
  return 'neutral'
}

// ── 回放 ──

/** 之后的表现看哪几档：往后数 N 根已完成柱（同一交易日、按根数，午休不算时间），close 是到当日最后一根。 */
export type Horizon = number | 'close'
/** 默认的几档：5 / 15 / 30 分钟与到收盘（#2760「数字的依据」：待核对，界面可换，不影响触发）。 */
export const DEFAULT_HORIZONS: readonly Horizon[] = [5, 15, 30, 'close']

export const horizonKey = (horizon: Horizon): string => (horizon === 'close' ? 'close' : `m${horizon}`)

/** 第 i 根之后 horizon 的涨跌（小数）：当天不够 N 根是 null。 */
export function forwardReturn(rows: readonly FeatureRow[], i: number, horizon: Horizon): number | null {
  const base = rows[i]
  if (!base || !(base.price! > 0)) return null
  let j: number
  if (horizon === 'close') {
    j = i
    while (j + 1 < rows.length && rows[j + 1].day === base.day) j++
  } else {
    j = i + horizon
    if (j >= rows.length || rows[j].day !== base.day) return null
  }
  return rows[j].price! / base.price! - 1
}

/** 一次触发：那一根的开盘时刻、收盘价、当时的全部特征、之后各档的涨跌（键见 horizonKey）。 */
export type SignalTrigger = {
  time: number
  day: string
  price: number
  features: MinuteFeatures
  after: Record<string, number | null>
}

const featuresOf = (row: FeatureRow): MinuteFeatures =>
  Object.fromEntries(MINUTE_FEATURES.map((name) => [name, row[name]])) as MinuteFeatures

/** 一个品种的一段分钟 K 上重放一个信号：全部特征行与每次触发。 */
export function replaySignal(
  bars: readonly MinuteBar[],
  signal: MinuteSignal,
  options: { prevClose?: PrevCloseOf; horizons?: readonly Horizon[] } = {},
): { rows: FeatureRow[]; triggers: SignalTrigger[] } {
  const rows = minuteFeatures(bars, { prevClose: options.prevClose })
  const horizons = options.horizons ?? DEFAULT_HORIZONS
  const triggers = signalHits(rows, signal).map((i) => ({
    time: rows[i].time,
    day: rows[i].day,
    price: rows[i].price!,
    features: featuresOf(rows[i]),
    after: Object.fromEntries(horizons.map((horizon) => [horizonKey(horizon), forwardReturn(rows, i, horizon)])),
  }))
  return { rows, triggers }
}

/** 一档的汇总：有值的次数、平均、中位数、胜率（> 0 的占比，分母只算有值的）；一个有值的都没有时三项是 null。 */
export type HorizonStats = { n: number; mean: number | null; median: number | null; winRate: number | null }

/** 事后统计（不是预测）：各档的平均涨跌、中位数、胜率。 */
export function summarizeTriggers(
  triggers: readonly Pick<SignalTrigger, 'after'>[],
  horizons: readonly Horizon[] = DEFAULT_HORIZONS,
): { count: number; horizons: Record<string, HorizonStats> } {
  const out: Record<string, HorizonStats> = {}
  for (const horizon of horizons) {
    const key = horizonKey(horizon)
    const values = triggers.map((trigger) => trigger.after[key]).filter((value): value is number => value != null)
    if (values.length === 0) {
      out[key] = { n: 0, mean: null, median: null, winRate: null }
      continue
    }
    const sorted = [...values].sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    out[key] = {
      n: values.length,
      mean: values.reduce((sum, value) => sum + value, 0) / values.length,
      median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2,
      winRate: values.filter((value) => value > 0).length / values.length,
    }
  }
  return { count: triggers.length, horizons: out }
}

// ── 盯盘（实时） ──

/** 盯盘报出的一次触发：哪个信号、哪个品种、哪一根（开盘时刻）、那根的收盘价与特征。 */
export type WatchFire = { signal: string; symbol: string; time: number; price: number; features: MinuteFeatures }

/**
 * 有状态的盯盘判定器（照 TSP IntradaySignalEvaluator）：每次拿一个品种当日到现在的分钟 K 来判。
 * - 第一次见到一个品种（或换了交易日）只建基线，不补发已有的触发；
 * - 只有出现新的已完成柱才判，判的是新出现的那几根上的触发（轮询漏了一两分钟也补上，不只看最后一根）；
 * - 同一信号、同一品种、同一根柱只报一次（指纹去重，同一份数据再喂一次不重复报）。
 */
export function createMinuteSignalWatcher(signals: readonly MinuteSignal[]) {
  const seen = new Map<string, { day: string; last: number }>()
  const fired = new Set<string>()
  return {
    update(
      symbol: string,
      bars: readonly MinuteBar[],
      options: { prevClose?: PrevCloseOf; asOf: number },
    ): WatchFire[] {
      const rows = minuteFeatures(bars, options)
      const last = rows.at(-1)
      if (!last) return []
      const state = seen.get(symbol)
      seen.set(symbol, { day: last.day, last: last.time })
      if (!state || state.day !== last.day || last.time <= state.last) return []
      const out: WatchFire[] = []
      for (const signal of signals) {
        for (const i of signalHits(rows, signal)) {
          const row = rows[i]
          if (row.time <= state.last || row.day !== last.day) continue
          const print = `${signal.id}|${symbol}|${row.time}`
          if (fired.has(print)) continue
          fired.add(print)
          out.push({ signal: signal.id, symbol, time: row.time, price: row.price!, features: featuresOf(row) })
        }
      }
      return out
    },
    /** 不再盯的品种：忘掉它的基线。 */
    forget(symbol: string) {
      seen.delete(symbol)
    },
  }
}
