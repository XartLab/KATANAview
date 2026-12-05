// SPDX-License-Identifier: AGPL-3.0-only
// 复盘的四个时段（#2704，复盘吧 Z40「四个时段的盘面解读」）：由当天的指数分时（cn.intraday）与盘口异动（cn.changes）算每段的数，
// 再按写死的规则给结构化结论（枚举加数）；中文句子由应用照结论拼（走翻译），这里不出文字，也不依赖 Agent。纯函数。
// 思路参考 tick-stock-panel 的盘后复盘（shy3130/tick-stock-panel，MIT，backend/app/services/market_recap.py 的指数、宽度、
// 情绪几块与「一句话定调」，commit 51f0929，2026-12-06 读）：它把数交给 LLM 写；这里换成确定的规则，同一份数永远给同一句话。
//
// 口径：
// - 四段（依据：A 股交易时段 09:30–11:30、13:00–15:00 与常见复盘分段，见 #2704 实现决定）：开盘 09:30–10:00、上午 10:00–11:30、
//   午后 13:00–14:30、尾盘 14:30–15:00。分时的点按「HH:MM」归段：开盘含 09:30 那一点（开盘集合竞价撮合进去的），上午含 10:01–11:30，
//   午后含 13:00–14:30，尾盘含 14:31–15:00。
// - 段内涨跌：段末那一点的价对段起点的价（开盘段的起点是昨收，所以含跳空；别的段的起点是上一段最后一点）；振幅：段起点与段内各点的
//   最高减最低，除以段起点。都是百分数，两位小数。
// - 段成交：两市累计成交额（调用方给沪市综指加深证综指，同分时工具的口径）段末减段起点（开盘段的起点是 0，含集合竞价）；占比的分母是
//   最后一点的累计额（收盘后就是全天）。比昨天：同样的段按上一个交易日同一时刻的累计额（prevCumAmount）算，段成交 ÷ 昨天同段 − 1。
// - 涨停、炸板：异动里「封涨停板」「打开涨停板」按时刻归段，一段里同一只只算一次（回封不重复计）。时刻按秒归：10:00:00 之前是开盘段
//   （含 09:15–09:30 竞价里的），11:30–13:00 午休里的算上午，14:30:00 起是尾盘。异动只有那一天的才算（调用方核对日子，给不了是 null）。
// - 涨速：异动里的「火箭发射」，一只取它在段内最大的涨跌幅，按涨跌幅从大到小取前 RECAP_MOVERS 只。

/** 四个时段。from、to 是北京时间当天的分钟数（09:30 = 570），点归段与秒归段的边界见文件头。 */
export const RECAP_SESSIONS = [
  { id: 'open', from: 570, to: 600 },
  { id: 'morning', from: 600, to: 690 },
  { id: 'afternoon', from: 780, to: 870 },
  { id: 'close', from: 870, to: 900 },
] as const
export type RecapSessionId = (typeof RECAP_SESSIONS)[number]['id']

/**
 * 段内涨跌在这条线以内记「平」，也是「领涨 / 领跌」「分化」的门槛（百分数）。
 * 依据: 待定，起始值 0.1%（上证日内一段的常见波动量级的估计，没有实测），测量票 #2706；定了以后跟着改。
 */
export const RECAP_FLAT_PERCENT = 0.1
/**
 * 段成交比昨天同段在这个比例以内记「持平」，超出记放量 / 缩量（小数）。
 * 依据: 待定，起始值 10%（没有实测），测量票 #2706；定了以后跟着改。
 */
export const RECAP_VOLUME_BAND = 0.1
/** 每段列几只涨速股。依据: 推导——宽格里一张小卡一行放三个简称（四段并排时每卡约 180px，一个四字简称加涨幅约 56px）。 */
export const RECAP_MOVERS = 3

/** 分时的一点：分钟数（北京时间当天）、价、累计成交额、上一个交易日同一时刻的累计成交额（没有是 null）。 */
export type RecapPoint = { minute: number; price: number; cumAmount: number | null; prevCumAmount: number | null }
/** 一条指数分时：昨收（开盘段的起点）与这一天的点（从早到晚）。 */
export type RecapSeries = { symbol: string; prevClose: number | null; points: readonly RecapPoint[] }
/** 一条异动：当天的秒数（北京时间）、类别（seal 封涨停、open 打开涨停、rocket 火箭发射）、品种、名字、那时的涨跌幅（单位由调用方定，只用来排序与原样回传）。 */
export type RecapEvent = {
  second: number
  kind: 'seal' | 'open' | 'rocket'
  symbol: string
  name: string
  changePercent: number | null
}

export type RecapInput = {
  /** 要比的几个指数（#2704：上证、深成、创业板），第一个是看「走势」的主指数。 */
  indices: readonly RecapSeries[]
  /** 加起来算两市成交额的几条（沪市综指、深证综指）；每一分钟都要有才算，缺一条的分钟跳过。 */
  turnover: readonly RecapSeries[]
  /** 那一天的异动；给不了（上游只有别的日子的）是 null，涨停、炸板、涨速整列 null，不写 0。 */
  events: readonly RecapEvent[] | null
}

/** 一个指数在一段里的数：涨跌、振幅（百分数，两位小数）；这段没有点是 null。 */
export type RecapIndexMove = { symbol: string; change: number | null; amplitude: number | null }

/**
 * 一段的状态：done 走完了；partial 正在走（数据到段中间为止）；pending 还没到；gap 这段没有点、后面却有（上游缺了这一段）。
 */
export type RecapSessionState = 'done' | 'partial' | 'pending' | 'gap'
export type RecapTrend = 'up' | 'down' | 'flat'
export type RecapVolume = 'heavier' | 'lighter' | 'similar'

export type RecapSession = {
  id: RecapSessionId
  state: RecapSessionState
  /** 每个指数（次序同输入）。 */
  indices: RecapIndexMove[]
  /** 主指数（第一个）的走势；没有数是 null。 */
  trend: RecapTrend | null
  /** 领涨 / 领跌：|涨跌| 最大且过了平盘线的那个指数；都在线内是 null。 */
  leader: { symbol: string; change: number; role: 'up' | 'down' } | null
  /** 几个指数有涨过线的、也有跌过线的。 */
  split: boolean
  /** 段成交额（元）与占到最后一点为止的成交的比例（小数，四位）；算不了是 null。 */
  amount: number | null
  share: number | null
  /**
   * 每分钟的占比（share ÷ 这段的分钟数，小数，六位）：段长不一样（30 / 90 / 90 / 30 分钟），比哪段成交密要按它，
   * 「成交最密」（RecapDay.busiest）就是它最大的一段；算不了是 null。
   */
  shareRate: number | null
  /** 段成交比昨天同段（小数，四位，0.12 是多 12%）与放量 / 缩量 / 持平；昨天没有是 null。 */
  vsPrev: number | null
  volume: RecapVolume | null
  /** 段内新封涨停、炸板的只数；异动给不了是 null。 */
  limitUps: number | null
  broken: number | null
  /** 段内涨速前几（火箭发射）；异动给不了是 null。 */
  movers: { symbol: string; name: string; changePercent: number | null; second: number }[] | null
}

/**
 * 全天的走势形态（主指数，前两段合起来对后两段合起来）：rally 单边上行、slide 单边下行、fade 冲高回落、recover 探底回升、range 震荡；
 * 四段没走完（盘中）是 null。
 */
export type RecapShape = 'rally' | 'slide' | 'fade' | 'recover' | 'range'

export type RecapDay = {
  sessions: RecapSession[]
  /** 走到哪一段（最后一个有点的段）；一点都没有是 null。 */
  through: RecapSessionId | null
  shape: RecapShape | null
  /** 每个指数到最后一点的涨跌（对昨收，百分数两位）。 */
  day: RecapIndexMove[]
  /** 最强、最弱的指数（按全天涨跌）；几个指数不到两个有数是 null。 */
  strongest: { symbol: string; change: number } | null
  weakest: { symbol: string; change: number } | null
  /** 成交最密的一段：每分钟成交额最大的（段长不一样，按分钟比，不按总额；同 RecapSession.shareRate）；算不了是 null。 */
  busiest: RecapSessionId | null
  /** 炸板最多的一段（只数 > 0 才有）；并列取早的。 */
  brokenPeak: RecapSessionId | null
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

/** 这一点归哪一段（开盘段含 09:30，别的段左开右闭，午后从 13:00 起含）；不在四段里是 null。 */
export function sessionOfMinute(minute: number): RecapSessionId | null {
  if (minute >= 570 && minute <= 600) return 'open'
  if (minute > 600 && minute <= 690) return 'morning'
  if (minute >= 780 && minute <= 870) return 'afternoon'
  if (minute > 870 && minute <= 900) return 'close'
  return null
}

/** 异动的秒归哪一段（见文件头）；15:00 以后的不算。 */
export function sessionOfSecond(second: number): RecapSessionId | null {
  if (second < 600 * 60) return 'open'
  if (second < 780 * 60) return 'morning'
  if (second < 870 * 60) return 'afternoon'
  if (second <= 900 * 60) return 'close'
  return null
}

/** 每段的分钟数（30 / 90 / 90 / 30）。 */
const SESSION_SPAN = new Map(RECAP_SESSIONS.map((session) => [session.id, session.to - session.from]))

const SESSION_INDEX = new Map(RECAP_SESSIONS.map((session, index) => [session.id, index]))

/** 一段的起点：开盘段是 null（用昨收与 0），别的段是上一段的最后一点。 */
function startOf(points: readonly RecapPoint[], id: RecapSessionId): RecapPoint | null {
  const index = SESSION_INDEX.get(id)!
  if (index === 0) return null
  const before = RECAP_SESSIONS[index - 1]!
  return [...points].reverse().find((point) => point.minute <= before.to) ?? null
}

const inSession = (points: readonly RecapPoint[], id: RecapSessionId) =>
  points.filter((point) => sessionOfMinute(point.minute) === id)

function indexMove(series: RecapSeries, id: RecapSessionId): RecapIndexMove {
  const points = inSession(series.points, id)
  const start = startOf(series.points, id)
  const base = start ? start.price : series.prevClose
  const end = points.at(-1)
  if (!end || base === null || !(base > 0)) return { symbol: series.symbol, change: null, amplitude: null }
  const prices = [base, ...points.map((point) => point.price)]
  return {
    symbol: series.symbol,
    change: round((end.price / base - 1) * 100, 2),
    amplitude: round(((Math.max(...prices) - Math.min(...prices)) / base) * 100, 2),
  }
}

/** 几条分时加成一条：每一分钟都有累计额的才留（缺一条的分钟跳过，不拿一家的当两市的）；昨天的同理。 */
export function sumTurnover(series: readonly RecapSeries[]): RecapPoint[] {
  if (series.length === 0) return []
  const maps = series.map((item) => new Map(item.points.map((point) => [point.minute, point])))
  const minutes = [...maps[0]!.keys()].sort((a, b) => a - b)
  return minutes.flatMap((minute) => {
    const points = maps.map((map) => map.get(minute))
    if (points.some((point) => !point || point.cumAmount === null)) return []
    const prev = points.every((point) => point!.prevCumAmount !== null)
      ? points.reduce((sum, point) => sum + point!.prevCumAmount!, 0)
      : null
    return [
      { minute, price: 0, cumAmount: points.reduce((sum, point) => sum + point!.cumAmount!, 0), prevCumAmount: prev },
    ]
  })
}

function turnoverOf(total: readonly RecapPoint[], id: RecapSessionId) {
  const points = inSession(total, id)
  const end = points.at(-1)
  const last = total.at(-1)
  if (!end || !last || end.cumAmount === null || last.cumAmount === null)
    return { amount: null, share: null, vsPrev: null }
  const start = startOf(total, id)
  if (SESSION_INDEX.get(id)! > 0 && !start) return { amount: null, share: null, vsPrev: null }
  const amount = end.cumAmount - (start?.cumAmount ?? 0)
  const share = last.cumAmount > 0 ? round(amount / last.cumAmount, 4) : null
  const prevStart = start ? start.prevCumAmount : 0
  const prevAmount = end.prevCumAmount !== null && prevStart !== null ? end.prevCumAmount - prevStart : null
  const vsPrev = prevAmount !== null && prevAmount > 0 ? round(amount / prevAmount - 1, 4) : null
  return { amount, share, vsPrev }
}

const trendOf = (change: number | null): RecapTrend | null =>
  change === null ? null : change >= RECAP_FLAT_PERCENT ? 'up' : change <= -RECAP_FLAT_PERCENT ? 'down' : 'flat'

function eventsIn(events: readonly RecapEvent[], id: RecapSessionId, kind: RecapEvent['kind']) {
  return events.filter((event) => event.kind === kind && sessionOfSecond(event.second) === id)
}

function moversOf(events: readonly RecapEvent[], id: RecapSessionId) {
  const best = new Map<string, RecapEvent>()
  for (const event of eventsIn(events, id, 'rocket')) {
    const seen = best.get(event.symbol)
    if (!seen || (event.changePercent ?? -Infinity) > (seen.changePercent ?? -Infinity)) best.set(event.symbol, event)
  }
  return [...best.values()]
    .sort(
      (a, b) =>
        (b.changePercent ?? -Infinity) - (a.changePercent ?? -Infinity) ||
        a.second - b.second ||
        a.symbol.localeCompare(b.symbol),
    )
    .slice(0, RECAP_MOVERS)
    .map(({ symbol, name, changePercent, second }) => ({ symbol, name, changePercent, second }))
}

function stateOf(points: readonly RecapPoint[], id: RecapSessionId): RecapSessionState {
  const session = RECAP_SESSIONS[SESSION_INDEX.get(id)!]!
  const mine = inSession(points, id)
  const later = points.some((point) => point.minute > session.to)
  if (mine.length === 0) return later ? 'gap' : 'pending'
  return later || mine.at(-1)!.minute >= session.to ? 'done' : 'partial'
}

const unique = (events: readonly RecapEvent[]) => new Set(events.map((event) => event.symbol)).size

/** 四段的数与结论，加全天的合成结论。 */
export function recapSessions(input: RecapInput): RecapDay {
  const main = input.indices[0]
  const total = sumTurnover(input.turnover)
  const sessions = RECAP_SESSIONS.map(({ id }): RecapSession => {
    const indices = input.indices.map((series) => indexMove(series, id))
    const moving = indices.filter((item): item is RecapIndexMove & { change: number } => item.change !== null)
    const top = moving.reduce<(typeof moving)[number] | null>(
      (best, item) => (best === null || Math.abs(item.change) > Math.abs(best.change) ? item : best),
      null,
    )
    const leader =
      top && Math.abs(top.change) >= RECAP_FLAT_PERCENT
        ? { symbol: top.symbol, change: top.change, role: top.change > 0 ? ('up' as const) : ('down' as const) }
        : null
    const { amount, share, vsPrev } = turnoverOf(total, id)
    const events = input.events
    return {
      id,
      state: stateOf(main?.points ?? [], id),
      indices,
      trend: trendOf(indices[0]?.change ?? null),
      leader,
      split:
        moving.some((item) => item.change >= RECAP_FLAT_PERCENT) &&
        moving.some((item) => item.change <= -RECAP_FLAT_PERCENT),
      amount,
      share,
      shareRate: share === null ? null : round(share / SESSION_SPAN.get(id)!, 6),
      vsPrev,
      volume:
        vsPrev === null
          ? null
          : vsPrev > RECAP_VOLUME_BAND
            ? 'heavier'
            : vsPrev < -RECAP_VOLUME_BAND
              ? 'lighter'
              : 'similar',
      limitUps: events ? unique(eventsIn(events, id, 'seal')) : null,
      broken: events ? unique(eventsIn(events, id, 'open')) : null,
      movers: events ? moversOf(events, id) : null,
    }
  })
  const reached = sessions.filter((session) => session.state === 'done' || session.state === 'partial')
  const through = reached.at(-1)?.id ?? null
  const day = input.indices.map((series): RecapIndexMove => {
    const last = series.points.at(-1)
    const base = series.prevClose
    if (!last || base === null || !(base > 0)) return { symbol: series.symbol, change: null, amplitude: null }
    const prices = [base, ...series.points.map((point) => point.price)]
    return {
      symbol: series.symbol,
      change: round((last.price / base - 1) * 100, 2),
      amplitude: round(((Math.max(...prices) - Math.min(...prices)) / base) * 100, 2),
    }
  })
  const ranked = day.filter((item): item is RecapIndexMove & { change: number } => item.change !== null)
  const byChange = [...ranked].sort((a, b) => b.change - a.change)
  const complete = sessions.at(-1)!.state === 'done'
  const busiest = sessions
    .map((session, index) => {
      const { from, to } = RECAP_SESSIONS[index]!
      return { id: session.id, rate: session.amount === null ? null : session.amount / (to - from) }
    })
    .filter((item): item is { id: RecapSessionId; rate: number } => item.rate !== null)
    .reduce<{ id: RecapSessionId; rate: number } | null>(
      (best, item) => (!best || item.rate > best.rate ? item : best),
      null,
    )
  const brokenPeak = sessions.reduce<RecapSession | null>(
    (best, session) => ((session.broken ?? 0) > (best?.broken ?? 0) ? session : best),
    null,
  )
  return {
    sessions,
    through,
    shape: complete ? shapeOf(sessions) : null,
    day,
    strongest: byChange.length >= 2 ? { symbol: byChange[0]!.symbol, change: byChange[0]!.change } : null,
    weakest: byChange.length >= 2 ? { symbol: byChange.at(-1)!.symbol, change: byChange.at(-1)!.change } : null,
    busiest: busiest?.id ?? null,
    brokenPeak: brokenPeak?.id ?? null,
  }
}

/** 主指数前两段合起来、后两段合起来各算一个涨跌（连乘），按平盘线分方向，再定形态。 */
function shapeOf(sessions: readonly RecapSession[]): RecapShape | null {
  const changes = sessions.map((session) => session.indices[0]?.change ?? null)
  if (changes.some((change) => change === null)) return null
  const joined = (a: number, b: number) => ((1 + a / 100) * (1 + b / 100) - 1) * 100
  const early = trendOf(joined(changes[0]!, changes[1]!))!
  const late = trendOf(joined(changes[2]!, changes[3]!))!
  if (early === 'up' && late === 'up') return 'rally'
  if (early === 'down' && late === 'down') return 'slide'
  if (early === 'up' && late === 'down') return 'fade'
  if (early === 'down' && late === 'up') return 'recover'
  return 'range'
}
