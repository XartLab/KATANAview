// SPDX-License-Identifier: AGPL-3.0-only
import { limitStreaks } from './cn-limit-streak'
import { themesOfReasons } from './cn-themes'

// A 股历史牛股（复盘吧 Z63「历史牛股」、Z102「历史牛股图鉴」，#2990）：在全市场日线存档里，每只票每个窗口 N 找一段 N 日最大涨幅。
// 纯函数，本机服务的真实源与模拟源跑同一份；Python 参考实现 packages/market/scripts/cn_bull_history_reference.py 读同一份夹具跑出金样例
// （cn-bull-history.vectors.json），这里逐位对上。口径写定在 #2990 的正文里，下面是落地时的具体选择：
// - 价格：前复权收盘。存档里只有不复权的收盘与交易所的昨收（除权除息日是除权参考价），所以复权按「收 ÷ 昨收」逐日连乘推出
//   （跟区间涨跌、RPS 同口径，day-bars-calc.ts 的 adjustment）：close_j ÷ close_i（前复权）= 区间里每天 收 ÷ 昨收 的连乘。
//   不另取复权因子（cn.adjustFactors 要逐只问新浪，五千只取不完）。
// - 交易日：按这只票自己的交易日数（停牌那天它没有行情，不在 days 里，不占 N）。照 TSP 的做法：先滤掉停牌日再算
//   （tick-stock-panel backend/app/indicators/pipeline.py 的 filter_halt_days，提交 2fcd397，2026-12-22 读）。
// - 存档缺的日子（那天全市场都没存到）断开：缺日前后的价格接不上（缺日之后那天的昨收是缺日的收盘），区间不跨缺日、不外推。
// - 新股：上市日起前几个交易日（无涨跌幅限制期，沪深 5 天、北交所 1 天，由调用方按规则表给）不能当启动日；
//   按这只票自己的交易日序号判（同 TSP price_limits.py 88-128 行「symbol 内日期序号」门控，提交 2fcd397，2026-12-22 读）。
// - 一段只在涨幅为正时成立；涨幅相同的取见顶日早的，同一个见顶日里取启动日晚的（区间短的）。
// - 涨停次数与最高连板只数启动日之后到见顶日（含）这几天：涨停判定用 limitStreaks（市场包的涨跌停价 limitPrices），
//   连板数按这只票自己的交易日连着数，数到启动日为止（启动日以前的板不算进这一段）。
// - 见顶后表现：见顶日之后 5 个交易日里最低的前复权收盘相对见顶收盘的跌幅（不跌写 0）；见顶之后不到 5 个交易日（存档到头、或碰上缺日）写不足。

/** 窗口 N（交易日）：10、20、60，照 #2990。 */
export const CN_BULL_WINDOWS = [10, 20, 60] as const
export type CnBullWindow = (typeof CN_BULL_WINDOWS)[number]
/** 见顶后看几个交易日（#2990 写定 5）。 */
export const CN_BULL_AFTER_DAYS = 5
/** 同期对照：区间重叠占选中那一段的比例下限（#2990 写定 50%）。 */
export const CN_BULL_OVERLAP = 0.5
/** 同期对照列几只（#2990 写定前 10）。 */
export const CN_BULL_PEERS = 10

/** 这只票自己的一个交易日（停牌的日子不放进来）。 */
export type BullDay = {
  date: string
  /** 不复权收盘，大于 0。 */
  close: number
  /** 交易所给的昨收（除权除息日是参考价）；没有或不大于 0 时这一天接不上前一天。 */
  prev: number | null
  /** 这一天的涨跌幅限制（百分数，10 是 ±10%）；null 是不设（新股窗口）或判不了。 */
  percent: number | null
  /** 跟上一个交易日之间隔着存档缺的日子：价格接不上，从这天另起一段。 */
  gap: boolean
}

export type BullInput = {
  days: readonly BullDay[]
  /** 最小价位（元）。 */
  tickSize: number
  /** 这个下标（days 里的）之前的日子不能当启动日：新股上市日下标 + 无涨跌幅天数；老股是 0。 */
  guardUntil: number
}

export type BullRun = {
  /** 启动日、见顶日在 days 里的下标。 */
  start: number
  top: number
  startDate: string
  topDate: string
  /** 区间的交易日数（见顶下标 − 启动下标），1 到 N。 */
  days: number
  /** 涨幅（比例，0.5 是 +50%），大于 0。 */
  gain: number
  /** 启动日之后到见顶日（含）收在涨停价的天数与日期。 */
  limitUps: number
  limitUpDates: string[]
  /** 这几天里最高连板（数到启动日为止）。 */
  maxStreak: number
  /** 见顶后 CN_BULL_AFTER_DAYS 个交易日里的最大回撤（比例，≤ 0）；不足那么多天是 null。 */
  drawdown: number | null
  /** 见顶后能接上的交易日数（最多 CN_BULL_AFTER_DAYS）。 */
  afterDays: number
}

/**
 * 每天的前复权系数（相对所在那一段的第一天）与段号：同一段里 close_j ÷ close_i（前复权）= level[j] ÷ level[i]。
 * 连乘的次序跟 Python 参考实现一样（从早到晚逐天乘），浮点逐位相同。
 */
export function bullLevels(days: readonly BullDay[]): { level: number[]; segment: number[] } {
  const level: number[] = []
  const segment: number[] = []
  let current = -1
  for (let k = 0; k < days.length; k += 1) {
    const day = days[k]!
    const prev = day.prev
    const linked = k > 0 && !day.gap && prev !== null && prev > 0
    if (linked) {
      level.push(level[k - 1]! * (day.close / prev))
      segment.push(current)
    } else {
      current += 1
      level.push(1)
      segment.push(current)
    }
  }
  return { level, segment }
}

/**
 * 每天到这天为止的连续涨停天数（0 是这天没收在涨停价）：limitStreaks 按交易所昨收与当天的涨跌幅判。
 * 昨收没有的那天不判（limitStreaks 会退回用前一根收盘，跨缺日时那是错的）。
 */
export function bullLimitStreaks(input: Pick<BullInput, 'days' | 'tickSize'>): number[] {
  const closes = input.days.map((day) => day.close)
  const prevs = input.days.map((day) => (day.prev !== null && day.prev > 0 ? day.prev : null))
  const percents = input.days.map((day, k) => (prevs[k] === null ? null : day.percent))
  return limitStreaks(closes, percents, input.tickSize, prevs).up
}

/** 这只票在窗口 N 里涨幅最大的一段；没有涨过（或日子不够）是 null。 */
export function bullRun(input: BullInput, window: number): BullRun | null {
  const { days, guardUntil } = input
  const { level, segment } = bullLevels(days)
  // 单调队列：队里是可当启动日的下标，level 严格递增；新进的把不比它低的挤掉（同价取晚的，区间短）。
  const queue: number[] = []
  let head = 0
  let best: { start: number; top: number; gain: number } | null = null
  for (let j = 0; j < days.length; j += 1) {
    if (j > 0 && segment[j] !== segment[j - 1]) {
      queue.length = 0
      head = 0
    }
    const candidate = j - 1
    if (candidate >= guardUntil && candidate >= 0 && segment[candidate] === segment[j]) {
      while (queue.length > head && level[queue[queue.length - 1]!]! >= level[candidate]!) queue.pop()
      queue.push(candidate)
    }
    while (queue.length > head && queue[head]! < j - window) head += 1
    if (queue.length === head) continue
    const start = queue[head]!
    const gain = level[j]! / level[start]! - 1
    if (gain > 0 && (best === null || gain > best.gain)) best = { start, top: j, gain }
  }
  if (!best) return null

  const up = bullLimitStreaks(input)
  const limitUpDates: string[] = []
  let maxStreak = 0
  for (let k = best.start + 1; k <= best.top; k += 1) {
    if (up[k]! <= 0) continue
    limitUpDates.push(days[k]!.date)
    maxStreak = Math.max(maxStreak, Math.min(up[k]!, k - best.start))
  }

  let afterDays = 0
  let worst = Infinity
  for (let k = best.top + 1; k < days.length && afterDays < CN_BULL_AFTER_DAYS; k += 1) {
    if (segment[k] !== segment[best.top]) break
    afterDays += 1
    worst = Math.min(worst, level[k]! / level[best.top]! - 1)
  }
  const drawdown = afterDays < CN_BULL_AFTER_DAYS ? null : Math.min(0, worst)

  return {
    start: best.start,
    top: best.top,
    startDate: days[best.start]!.date,
    topDate: days[best.top]!.date,
    days: best.top - best.start,
    gain: best.gain,
    limitUps: limitUpDates.length,
    limitUpDates,
    maxStreak,
    drawdown,
    afterDays,
  }
}

/** 题材：noArchive 是这段区间一天的涨停原因存档都没有；noReason 是有存档、但这只票在里面没有原因（没进涨停池）。 */
export type BullTheme =
  | { theme: string; count: number; archivedDays: number }
  | { theme: null; note: 'noArchive' | 'noReason'; archivedDays: number }

/**
 * 启动日到见顶日（含）之间涨停原因存档里出现最多的题材。dates 是这段区间里这只票的交易日；archived 是存了涨停原因的交易日；
 * reasonOf 给这只票那天的原因原文（同花顺「A+B+C」写法，没进涨停池是 null）。原因按「+」拆成题材（cn-themes.ts 的 themesOfReasons），
 * 一天里同一个题材只算一次。并列取先出现的（日期早的，同一天按原因里的先后）。
 */
export function bullTheme(
  dates: readonly string[],
  archived: ReadonlySet<string>,
  reasonOf: (date: string) => string | null,
): BullTheme {
  const counts = new Map<string, number>()
  let archivedDays = 0
  for (const date of dates) {
    if (!archived.has(date)) continue
    archivedDays += 1
    for (const theme of themesOfReasons(reasonOf(date) ?? '')) counts.set(theme, (counts.get(theme) ?? 0) + 1)
  }
  if (archivedDays === 0) return { theme: null, note: 'noArchive', archivedDays }
  let pick: { theme: string; count: number } | null = null
  for (const [theme, count] of counts) if (pick === null || count > pick.count) pick = { theme, count }
  if (!pick) return { theme: null, note: 'noReason', archivedDays }
  return { ...pick, archivedDays }
}

/** 排行里的一段，同期对照只看这几项。startIndex / topIndex 是在同一份交易日历里的序号。 */
export type BullSpan = { symbol: string; gain: number; startIndex: number; topIndex: number }

/** 两段区间（含两头）重叠的交易日数占 base 这一段的比例。 */
export function bullOverlap(base: BullSpan, other: BullSpan): number {
  const from = Math.max(base.startIndex, other.startIndex)
  const to = Math.min(base.topIndex, other.topIndex)
  return to < from ? 0 : (to - from + 1) / (base.topIndex - base.startIndex + 1)
}

/** 同期妖股：跟 selected 的区间重叠不少于 CN_BULL_OVERLAP 的其它段，按涨幅从高到低取前 CN_BULL_PEERS 个（同涨幅按代码）。 */
export function bullPeers<T extends BullSpan>(spans: readonly T[], selected: BullSpan): T[] {
  return spans
    .filter((span) => span.symbol !== selected.symbol && bullOverlap(selected, span) >= CN_BULL_OVERLAP)
    .sort((a, b) => b.gain - a.gain || (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0))
    .slice(0, CN_BULL_PEERS)
}
