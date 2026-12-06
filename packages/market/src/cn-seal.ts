// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from './instruments'
import { limitPrices, rulesFor } from './rules'

// 封板盘口（#2768，TSP L06 / L07 / L08）：用五档盘口判一只票在涨停（跌停）价上是真封死还是没封死，封单量与封单额；
// 再比前后两次快照，认出封单骤减、开板（涨停叫炸板、跌停叫翘板）与回封。服务端的批量取（seal-book.ts）、模拟源、品种详情的
// 「五档与封单」（symbol-details-model.ts 的 sealOf）共用这一份，口径只在这里写一处。
// 口径照 tick-stock-panel（shy3130/tick-stock-panel，MIT，提交 ef7a9c9c6f3cd50211cf0760cc628715145939b5，2026-12-07 读）的
// backend/app/services/depth_service.py（_seal_locked：涨停真封 = 卖一量为 0、封单量 = 买一量；跌停对称）与 backend/app/api/screener.py
// 1290–1345（sealed_status：real / fake / pending）。只搬口径、用 TypeScript 重写，没抄代码。跟 TSP 不同、比它严的几处（照实优先）：
// - 真封还要本方在板价上有量：TSP 只看卖一量为 0，买一不在涨停价上（板价上没有买单）也算真封、拿买一量当封单；我们算 fake（板价上无量）。
// - 对面「在板价或更优价位上」的挂单都算：涨停时卖盘在涨停价或更低价位还有单就是没封死（TSP 只看卖一）。
// - 封单额 = 封单量 × 板价（元）：TSP 是手 × 100 × 收盘价，收盘价不是封单挂着的价（盘中开板后收盘价会低于板价）。
// - 取不到盘口分开写原因（没有五档能力、历史日期、还没取到、停牌），不静默空着。
// 金样例：scripts/vectors/cn_seal.py 直接 import TSP 的 DepthService._seal_locked 跑同一份输入，写进 cn-seal.vectors.json；分歧逐条写了依据。

/** 一档：价、量（股）。量为 0 的档当没有（腾讯在涨停时把卖盘写成价 0、量 0）。 */
export type SealLevel = { price: number; qty: number }
/** 两侧各最多五档：买盘价从高到低，卖盘价从低到高。 */
export type SealBook = { bids: readonly SealLevel[]; asks: readonly SealLevel[] }

/**
 * 一只票一次五档快照（数据源给的原料）：快照时刻、现价、前收盘价（交易所口径，涨跌停的基准）、是否停牌、两侧五档（股）。
 * 服务端的批量取（腾讯行情快照）与模拟源都交这个形状。
 */
export type SealQuote = SealBook & { time: number; last: number; prevClose: number; halted: boolean }

export type SealSide = 'up' | 'down'
export const SEAL_STATUSES = ['real', 'fake', 'pending', 'none'] as const
export type SealStatus = (typeof SEAL_STATUSES)[number]
/** 取不到盘口的原因：没有五档能力、历史日期（当时的盘口没有存）、还没取到、停牌。 */
export const SEAL_PENDING_REASONS = ['no_depth', 'historical', 'not_fetched', 'suspended'] as const
export type SealPendingReason = (typeof SEAL_PENDING_REASONS)[number]

export type SealVerdict =
  /** 现价不在涨停价也不在跌停价。 */
  | { status: 'none' }
  /** 取不到盘口，不下结论；side 是池子给的方向（不知道时是 null）。 */
  | { status: 'pending'; side: SealSide | null; reason: SealPendingReason }
  /**
   * 现价在板上但没封死：对面在板价或更优价位上还有 against 股挂单，或者对面清了、本方在板价上没有量。
   * qty / amount 是本方在板价上的量与额（可能是 0）。
   */
  | { status: 'fake'; side: SealSide; price: number; against: number; qty: number; amount: number }
  /** 封死：对面清空，本方在板价上有 qty 股；amount = qty × 板价（元，取到分）。 */
  | { status: 'real'; side: SealSide; price: number; against: 0; qty: number; amount: number }

export type SealInput = {
  /** 现价；null 是取不到（还没取到或停牌，原因由 pending 给）。 */
  last: number | null
  /** 涨跌停价；没有涨跌幅限制的品种是 null（判 none）。用 sealLimits 由规则表算，不另写一份。 */
  limit: { up: number; down: number } | null
  /** 最小变动价位：现价离板价不到半个价位算在板上。 */
  tick: number
  /** 五档；null 是取不到。 */
  book: SealBook | null
  /** 调用方已知的取不到原因（没有五档能力、历史日期、停牌）：有它就直接是 pending。 */
  pending?: SealPendingReason
  /** 池子给的方向（涨停池是 up、跌停池是 down）：取不到时 pending 写这个方向。 */
  side?: SealSide
}

const near = (a: number, b: number, tick: number) => Math.abs(a - b) < tick / 2
/** 元，取到分：量是整数股、价到厘以内，乘出来的浮点零头不进读数。 */
const yuan = (value: number) => Math.round(value * 100) / 100

/** 一只票在一个时刻的封板状态。 */
export function sealVerdict(input: SealInput): SealVerdict {
  const hint = input.side ?? null
  if (input.pending) return { status: 'pending', side: hint, reason: input.pending }
  const { limit, tick } = input
  if (!limit) return { status: 'none' }
  if (input.last === null) return { status: 'pending', side: hint, reason: 'not_fetched' }
  const last = input.last
  const side: SealSide | null = near(last, limit.up, tick) ? 'up' : near(last, limit.down, tick) ? 'down' : null
  if (!side) return { status: 'none' }
  if (!input.book) return { status: 'pending', side, reason: 'not_fetched' }
  const price = side === 'up' ? limit.up : limit.down
  const half = tick / 2
  // 涨停时对面是卖盘：卖单在涨停价或更低的价位还有量，就是没封死；跌停对称（买单在跌停价或更高）。
  const opposite = side === 'up' ? input.book.asks : input.book.bids
  const against = opposite
    .filter((level) => level.qty > 0 && (side === 'up' ? level.price <= price + half : level.price >= price - half))
    .reduce((sum, level) => sum + level.qty, 0)
  const own = side === 'up' ? input.book.bids : input.book.asks
  const qty = own
    .filter((level) => level.qty > 0 && near(level.price, price, tick))
    .reduce((sum, level) => sum + level.qty, 0)
  const amount = yuan(qty * price)
  if (against > 0 || qty === 0) return { status: 'fake', side, price, against, qty, amount }
  return { status: 'real', side, price, against: 0, qty, amount }
}

/**
 * 这只票在这一刻的涨跌停价与最小价位：规则表（rulesFor：交易所默认 + 板块 / 风险警示 / 类别分层 + 新股前几天不设）加前收盘价，
 * 照 limitPrices 的取整。不设涨跌幅的（新股头几天、交易所没有规则）limit 是 null。
 */
export function sealLimits(
  instrument: Instrument,
  time: number,
  prevClose: number,
): { limit: { up: number; down: number } | null; tick: number } {
  const rules = rulesFor(instrument, time)
  const tick = rules?.tickSize ?? instrument.tickSize
  return { limit: rules ? limitPrices(rules, prevClose, tick) : null, tick }
}

// ---- 前后两次快照 ----

/**
 * 封单骤减的线：两次相邻快照之间，封单额降到上一次的这个比例以下（不含）算骤减。
 * 待定（测量票 #2769）：TSP 没有比例口径（只有用户设的绝对阈值，backend/app/strategy/monitor.py 的 _evaluate_ladder），
 * 0.5 是起始值（封单一下子少了一半），等盘中实测相邻比值的分布再定。
 */
export const DROP_RATIO = 0.5

/** 一次快照的读数：status 取自 sealVerdict；amount 是本方板价上的封单额（none、pending 是 null）。 */
export type SealPoint = { time: number; status: SealStatus; side: SealSide | null; amount: number | null }

export const SEAL_EVENT_KINDS = ['seal', 'drop', 'open', 'reseal'] as const
/**
 * seal 今天第一次封死；drop 封单骤减（两次都封死、封单额降到上一次的 DROP_RATIO 以下）；
 * open 开板（上一次封死、这一次没封死或离开板价；涨停叫炸板、跌停叫翘板）；reseal 开过板又封死。
 */
export type SealEventKind = (typeof SEAL_EVENT_KINDS)[number]
export type SealEvent = {
  time: number
  kind: SealEventKind
  side: SealSide
  /** 这一次的封单额（开板时是 null）。 */
  amount: number | null
  /** 上一次的封单额（第一次封死时是 null）。 */
  before: number | null
}

/** 比较时带着的状态：上一次有结论的快照（pending 不算）、今天封死过没有。 */
export type SealTrack = { last: SealPoint | null; sealed: boolean }
export const SEAL_TRACK_START: SealTrack = { last: null, sealed: false }

/**
 * 收一次快照，比前一次：返回新的状态与这一次认出的事（没有是 null）。pending 的快照不改状态、不出事：
 * 取不到盘口不等于开板，下一次取到再比。纯函数，同一串快照从头折叠得出同一串事。
 */
export function sealChange(
  track: SealTrack,
  next: SealPoint,
  dropRatio = DROP_RATIO,
): { track: SealTrack; event: SealEvent | null } {
  if (next.status === 'pending') return { track, event: null }
  const prev = track.last
  const sealed = track.sealed || next.status === 'real'
  const nextTrack: SealTrack = { last: next, sealed }
  const wasReal = prev?.status === 'real'
  if (next.status === 'real' && next.side) {
    if (!track.sealed)
      return {
        track: nextTrack,
        event: { time: next.time, kind: 'seal', side: next.side, amount: next.amount, before: null },
      }
    if (!wasReal)
      return {
        track: nextTrack,
        event: { time: next.time, kind: 'reseal', side: next.side, amount: next.amount, before: null },
      }
    const before = prev?.amount ?? null
    if (before !== null && next.amount !== null && prev?.side === next.side && next.amount < before * dropRatio)
      return {
        track: nextTrack,
        event: { time: next.time, kind: 'drop', side: next.side, amount: next.amount, before },
      }
    return { track: nextTrack, event: null }
  }
  if (wasReal && prev?.side)
    return {
      track: nextTrack,
      event: { time: next.time, kind: 'open', side: prev.side, amount: null, before: prev.amount ?? null },
    }
  return { track: nextTrack, event: null }
}

// ---- 一只票当天的记录与数据集的一行 ----

const MINUTE = 60_000
/** 一行里最多带几件事（最近的）；总数另写在 eventCount，不悄悄截断。一天里来回开板几十次的票也放得下最近的。 */
export const SEAL_EVENTS_KEPT = 30

/**
 * 一只票当天的封板记录：最后一次结论与时刻、比较用的状态、认出的事（按时间）、封单额的分钟走势
 * （每分钟留最后一次有结论的读数：封死是封单额，没封死或离开板价是 0，pending 跳过）。
 */
export type SealHistory = {
  verdict: SealVerdict | null
  at: number | null
  track: SealTrack
  events: SealEvent[]
  eventCount: number
  trail: { minute: number; amount: number }[]
}

export const emptySealHistory = (): SealHistory => ({
  verdict: null,
  at: null,
  track: SEAL_TRACK_START,
  events: [],
  eventCount: 0,
  trail: [],
})

/**
 * 收一次快照的结论：返回新的记录（不改传进来的）。time 是快照时刻，要从早到晚给。结论是「还没取到」（这一轮上游没给）时，
 * 记成待定但不动 at、不改比较用的状态与走势：下一次取到时还跟最后一次有结论的比。
 */
export function recordSeal(
  history: SealHistory,
  time: number,
  verdict: SealVerdict,
  dropRatio = DROP_RATIO,
): SealHistory {
  const point: SealPoint = {
    time,
    status: verdict.status,
    side: verdict.status === 'none' ? null : verdict.side,
    amount: verdict.status === 'real' || verdict.status === 'fake' ? verdict.amount : null,
  }
  const step = sealChange(history.track, point, dropRatio)
  const events = step.event ? [...history.events, step.event].slice(-SEAL_EVENTS_KEPT) : history.events
  let trail = history.trail
  if (verdict.status !== 'pending') {
    const minute = Math.floor(time / MINUTE) * MINUTE
    const amount = verdict.status === 'real' ? verdict.amount : 0
    trail =
      trail.at(-1)?.minute === minute ? [...trail.slice(0, -1), { minute, amount }] : [...trail, { minute, amount }]
  }
  // 「还没取到」不是一次快照：最后一次取到盘口的时刻不动（服务端拿它判重复与倒序的快照，#2771）。
  const fetched = !(verdict.status === 'pending' && verdict.reason === 'not_fetched')
  return {
    verdict,
    at: fetched ? time : history.at,
    track: step.track,
    events,
    eventCount: history.eventCount + (step.event ? 1 : 0),
    trail,
  }
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * cn.seals 的一行（列见 wire/cn/seals.ts）：池子那一行（涨停池或跌停池）的名字、连板、首封、行业、上游的封单额，加这只票的封板记录。
 * pending 是整张表的取不到原因（没有五档能力、历史日期）：有它就不看记录。记录里还没有结论的是 pending（还没取到）。
 */
export function sealRow(
  pool: Readonly<Record<string, unknown>>,
  side: SealSide,
  history: SealHistory | null,
  pending: SealPendingReason | null,
): Record<string, string | number | boolean | null> {
  const verdict: SealVerdict = pending
    ? { status: 'pending', side, reason: pending }
    : (history?.verdict ?? { status: 'pending', side, reason: 'not_fetched' })
  const live = pending ? null : history
  const last = live?.events.at(-1) ?? null
  const counts = (kind: SealEventKind) => live?.events.filter((event) => event.kind === kind).length ?? 0
  return {
    symbol: text(pool.symbol),
    name: text(pool.name) ?? text(pool.symbol),
    side,
    streak: number(pool.streak),
    firstSealedAt: number(pool.firstSealedAt),
    industry: text(pool.industry),
    poolSealAmount: number(pool.sealAmount),
    status: verdict.status,
    reason: verdict.status === 'pending' ? verdict.reason : null,
    limitPrice: verdict.status === 'real' || verdict.status === 'fake' ? verdict.price : null,
    qty: verdict.status === 'real' || verdict.status === 'fake' ? verdict.qty : null,
    amount: verdict.status === 'real' || verdict.status === 'fake' ? verdict.amount : null,
    against: verdict.status === 'fake' ? verdict.against : verdict.status === 'real' ? 0 : null,
    depthAt: live?.at ?? null,
    lastEvent: last?.kind ?? null,
    lastEventAt: last?.time ?? null,
    opens: counts('open'),
    drops: counts('drop'),
    eventCount: live?.eventCount ?? 0,
    // 事与走势是 JSON 文字（数据集的格只能是标量）：事是 [时刻, 种类, 封单额, 上一次的封单额]，走势是 [分钟时刻, 封单额]。
    events: live
      ? JSON.stringify(live.events.map((event) => [event.time, event.kind, event.amount, event.before]))
      : null,
    trail:
      live && live.trail.length > 0 ? JSON.stringify(live.trail.map((point) => [point.minute, point.amount])) : null,
  }
}
