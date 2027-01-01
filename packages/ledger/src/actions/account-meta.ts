// SPDX-License-Identifier: AGPL-3.0-only
import { isMessage } from '../message.ts'
import { normalize, parseDec } from '../num.ts'
import {
  MARGIN_MODES,
  type BitSnapshot,
  type Message,
  type MarginMode,
  type MarginSetting,
  type VenueBalance,
  type VenueBalances,
  type VenueFundingCursor,
  type VenueMeta,
  type VenuePosition,
  type VenuePositionRisk,
  type PaperFeeTable,
  type PaperMeta,
  type ReplayMeta,
} from '../types.ts'
import { MAX_ROWS, MAX_ID, MAX_MARGIN_SETTINGS, MAX_LEVERAGE } from './types.ts'
import { isTime, isRecord, text } from './helpers.ts'

export function bitSnapshotFrom(value: unknown): BitSnapshot | null {
  const time = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
  const rows = (v: unknown): v is unknown[] => Array.isArray(v) && v.length <= MAX_ROWS
  const optional = (v: unknown) => v === undefined || v === null || normalize(v) !== null
  if (!isRecord(value) || !time(value.at) || !rows(value.positions) || !rows(value.orders)) return null
  const cash = normalize(value.cash)
  if (cash === null || (value.available !== null && normalize(value.available) === null) || !optional(value.equityUsd))
    return null
  const result: BitSnapshot = {
    at: value.at,
    cash,
    available: normalize(value.available),
    ...(value.equityUsd !== undefined ? { equityUsd: normalize(value.equityUsd) } : {}),
    positions: [],
    orders: [],
  }
  for (const item of value.positions) {
    if (!isRecord(item)) return null
    const symbol = text(item.symbol, MAX_ID)
    const qty = normalize(item.qty)
    if (!symbol || qty === null || !optional(item.available) || !optional(item.avgPrice)) return null
    result.positions.push({
      symbol,
      qty,
      ...(item.available !== undefined ? { available: normalize(item.available) } : {}),
      ...(item.avgPrice !== undefined ? { avgPrice: normalize(item.avgPrice) } : {}),
    })
  }
  for (const item of value.orders) {
    if (!isRecord(item)) return null
    const id = text(item.id, MAX_ID)
    const symbol = text(item.symbol, MAX_ID)
    const { side, state, type, createdAt, updatedAt } = item
    const qty = parseDec(item.qty)
    const filled = parseDec(item.filledQty)
    if (!id || !symbol || (side !== 'buy' && side !== 'sell') || !qty?.gt(0) || !filled?.gte(0) || filled.gt(qty))
      return null
    if (
      state !== 'working' &&
      state !== 'partial' &&
      state !== 'pending' &&
      state !== 'unknown' &&
      state !== 'filled' &&
      state !== 'canceled' &&
      state !== 'rejected' &&
      state !== 'expired'
    )
      return null
    if (type !== null && type !== 'market' && type !== 'limit' && type !== 'stop' && type !== 'stop_limit') return null
    if ((createdAt != null && !time(createdAt)) || (updatedAt != null && !time(updatedAt))) return null
    if (item.price === undefined || item.avgPrice === undefined || !optional(item.price) || !optional(item.avgPrice))
      return null
    result.orders.push({
      id,
      symbol,
      side,
      state,
      type,
      qty: qty.toFixed(),
      filledQty: filled.toFixed(),
      price: normalize(item.price),
      avgPrice: normalize(item.avgPrice),
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    })
  }
  if (value.fills !== undefined) {
    if (!rows(value.fills)) return null
    result.fills = []
    for (const item of value.fills) {
      if (!isRecord(item)) return null
      const id = text(item.id, MAX_ID)
      const symbol = text(item.symbol, MAX_ID)
      const orderId = text(item.orderId, MAX_ID)
      const qty = parseDec(item.qty)
      const price = parseDec(item.price)
      const side = item.side
      if (
        !id ||
        !symbol ||
        (!orderId && item.orderId !== null) ||
        (side !== 'buy' && side !== 'sell') ||
        !qty?.gt(0) ||
        !price?.gt(0) ||
        !time(item.time) ||
        !optional(item.fee)
      )
        return null
      result.fills.push({
        id,
        symbol,
        orderId,
        qty: qty.toFixed(),
        price: price.toFixed(),
        side,
        time: item.time,
        ...(item.fee !== undefined ? { fee: normalize(item.fee) } : {}),
      })
    }
  }
  return result
}

export function venueMetaFrom(value: unknown): VenueMeta | Message {
  const bad: Message = /*i18n*/ {
    id: 'ledger.venue.bad',
    message: 'venue 要有 link、linkAt、baselined、hedge、mismatch',
  }
  if (!isRecord(value)) return bad
  if (value.link !== 'connected' && value.link !== 'disconnected') return bad
  if (typeof value.linkAt !== 'number' || !Number.isSafeInteger(value.linkAt) || value.linkAt < 0) return bad
  if (
    typeof value.baselined !== 'boolean' ||
    typeof value.hedge !== 'boolean' ||
    !Array.isArray(value.mismatch) ||
    value.mismatch.length > MAX_ROWS
  )
    return bad
  const mismatch: VenueMeta['mismatch'] = []
  for (const entry of value.mismatch) {
    if (!isRecord(entry)) return bad
    const instrument = text(entry.instrument, MAX_ID)
    const ours = normalize(entry.ours)
    const theirs = normalize(entry.theirs)
    if (!instrument || ours === null || theirs === null) return bad
    mismatch.push({ instrument, ours, theirs })
  }
  const balances = value.balances === undefined || value.balances === null ? null : venueBalancesFrom(value.balances)
  if (balances !== null && isMessage(balances)) return balances
  const positions = value.positions === undefined ? null : venuePositionsFrom(value.positions)
  if (value.positions !== undefined && !positions) return bad
  const bit = value.bit === undefined ? null : bitSnapshotFrom(value.bit)
  if (value.bit !== undefined && !bit) return bad
  const fundingCursor = value.fundingCursor === undefined ? null : venueFundingCursorFrom(value.fundingCursor)
  if (value.fundingCursor !== undefined && !fundingCursor) return bad
  const transferCursor = value.transferCursor === undefined ? null : venueFundingCursorFrom(value.transferCursor)
  if (value.transferCursor !== undefined && !transferCursor) return bad
  return {
    link: value.link,
    linkAt: value.linkAt,
    baselined: value.baselined,
    hedge: value.hedge,
    mismatch,
    ...(balances ? { balances } : {}),
    ...(positions ? { positions } : {}),
    ...(bit ? { bit } : {}),
    ...(typeof value.level === 'string' && value.level !== '' && value.level.length <= 16
      ? { level: value.level }
      : {}),
    ...(isTime(value.checkedTo) ? { checkedTo: value.checkedTo } : {}),
    ...(value.baseAt === 0 || isTime(value.baseAt) ? { baseAt: value.baseAt } : {}),
    ...(isTime(value.managedFrom) ? { managedFrom: value.managedFrom } : {}),
    ...(value.fundingCheckedTo === 0 || isTime(value.fundingCheckedTo)
      ? { fundingCheckedTo: value.fundingCheckedTo }
      : {}),
    ...(fundingCursor ? { fundingCursor } : {}),
    ...(value.transferCheckedTo === 0 || isTime(value.transferCheckedTo)
      ? { transferCheckedTo: value.transferCheckedTo }
      : {}),
    ...(transferCursor ? { transferCursor } : {}),
    ...(value.transferUnread === true ? { transferUnread: true } : {}),
  }
}

/** 资金费分页断点游标；形状不对是 null。 */
function venueFundingCursorFrom(value: unknown): VenueFundingCursor | null {
  if (!isRecord(value)) return null
  const after = text(value.after, MAX_ID)
  if (!after || !isTime(value.targetTo)) return null
  if (value.begin !== undefined && value.begin !== 0 && !isTime(value.begin)) return null
  return { after, ...(value.begin === undefined ? {} : { begin: value.begin }), targetTo: value.targetTo }
}

/** 交易所给的强平与保证金读数；形状不对是 null。 */
export function venueRiskFrom(value: unknown): VenuePositionRisk | null {
  if (!isRecord(value)) return null
  const out = {} as VenuePositionRisk
  for (const key of ['liquidationPrice', 'marginRatio', 'margin', 'leverage'] as const) {
    const raw = value[key]
    const number = typeof raw === 'string' ? normalize(raw) : null
    if (number === null && raw !== null) return null
    out[key] = number
  }
  for (const key of ['mark', 'distancePercent', 'distanceGap'] as const) {
    const raw = value[key]
    if (raw === undefined) continue
    const number = typeof raw === 'string' ? normalize(raw) : null
    if (number === null && raw !== null) return null
    out[key] = number
  }
  const level = (['none', 'warn', 'danger', 'reached'] as const).find((item) => item === value.level)
  if (value.level !== undefined && level === undefined) return null
  if (level !== undefined) out.level = level
  return out
}

/** 交易所报的合约仓位；形状不对是 null。 */
export function venuePositionsFrom(value: unknown): VenuePosition[] | null {
  if (!Array.isArray(value) || value.length > MAX_ROWS) return null
  const rows: VenuePosition[] = []
  for (const entry of value) {
    if (!isRecord(entry)) return null
    const instrument = text(entry.instrument, MAX_ID)
    const qty = normalize(entry.qty)
    const avgPrice = entry.avgPrice === null ? null : normalize(entry.avgPrice)
    const { mode, leg } = entry
    if (!instrument || qty === null || (avgPrice === null && entry.avgPrice !== null)) return null
    if ((mode !== 'cross' && mode !== 'isolated') || (leg !== 'net' && leg !== 'long' && leg !== 'short')) return null
    const risk = entry.risk === undefined ? undefined : venueRiskFrom(entry.risk)
    if (risk === null) return null
    rows.push({ instrument, mode, leg, qty, avgPrice, ...(risk ? { risk } : {}) })
  }
  return rows
}

/** 交易所余额快照：形状不对返回原因。币种数有上限（一个账户不会有几百个币种）。 */
export function venueBalancesFrom(value: unknown): VenueBalances | Message {
  const bad: Message = /*i18n*/ {
    id: 'ledger.venue.badBalances',
    message: 'venue.balances 要有 at、equityUsd、items（币种、权益、可用、冻结、折美元权益）',
  }
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > MAX_MARGIN_SETTINGS) return bad
  if (typeof value.at !== 'number' || !Number.isSafeInteger(value.at) || value.at < 0) return bad
  const equityUsd = value.equityUsd === null ? null : normalize(value.equityUsd)
  if (value.equityUsd !== null && equityUsd === null) return bad
  const items: VenueBalance[] = []
  for (const entry of value.items) {
    if (!isRecord(entry)) return bad
    const ccy = text(entry.ccy, MAX_ID)
    const equity = normalize(entry.equity)
    const available = normalize(entry.available)
    const frozen = normalize(entry.frozen)
    const usd = normalize(entry.equityUsd)
    const cash = entry.cash === undefined ? undefined : normalize(entry.cash)
    if (!ccy || equity === null || available === null || frozen === null || usd === null || cash === null) return bad
    items.push({ ccy, equity, ...(cash === undefined ? {} : { cash }), available, frozen, equityUsd: usd })
  }
  return { at: value.at, equityUsd, items }
}

export function marginSettingFrom(value: unknown): MarginSetting | Message {
  if (!isRecord(value)) return /*i18n*/ { id: 'ledger.margin.notObject', message: 'margin 要是对象' }
  const instrument = text(value.instrument, MAX_ID)
  if (!instrument) return /*i18n*/ { id: 'ledger.margin.noInstrument', message: 'margin.instrument 要有品种' }
  if (!MARGIN_MODES.includes(value.mode as MarginMode))
    return /*i18n*/ {
      id: 'ledger.margin.badMode',
      message: 'margin.mode 是 {list}',
      values: { list: MARGIN_MODES.join(', ') },
    }
  const leverage = value.leverage
  if (typeof leverage !== 'number' || !Number.isInteger(leverage) || leverage < 1 || leverage > MAX_LEVERAGE)
    return /*i18n*/ {
      id: 'ledger.margin.badLeverage',
      message: 'margin.leverage 是 1 到 {MAX_LEVERAGE} 的整数',
      values: { MAX_LEVERAGE },
    }
  return { instrument, mode: value.mode as MarginMode, leverage }
}

export function replayMetaFrom(value: unknown): ReplayMeta | Message {
  if (!isRecord(value)) return /*i18n*/ { id: 'ledger.replay.notObject', message: 'replay 要是对象' }
  const instrument = text(value.instrument, MAX_ID)
  const rate = typeof value.commissionRate === 'string' ? normalize(value.commissionRate) : null
  const perUnit = typeof value.commissionPerUnit === 'string' ? normalize(value.commissionPerUnit) : null
  const cash = value.cash === null ? null : typeof value.cash === 'string' ? normalize(value.cash) : undefined
  if (!instrument || rate === null || perUnit === null || cash === undefined)
    return /*i18n*/ { id: 'ledger.replay.badSetup', message: 'replay 的品种、佣金、初始资金不合法' }
  if (!isTime(value.start) || !isTime(value.lastTime))
    return /*i18n*/ { id: 'ledger.replay.badTimes', message: 'replay 的起点、最后一刻要是时间' }
  if (value.endedAt !== null && !isTime(value.endedAt))
    return /*i18n*/ { id: 'ledger.replay.badEndedAt', message: 'replay.endedAt 要是时间或 null' }
  if (value.matchedTo !== undefined && !(isRecord(value.matchedTo) && Object.values(value.matchedTo).every(isTime)))
    return /*i18n*/ { id: 'ledger.replay.badMatchedTo', message: 'replay.matchedTo 要是品种到时间的表' }
  const slippage = value.slippageTicks
  if (typeof slippage !== 'number' || !Number.isInteger(slippage) || slippage < 0 || slippage > 100)
    return /*i18n*/ { id: 'ledger.replay.badSlippage', message: 'replay.slippageTicks 是 0 到 100 的整数' }
  return {
    instrument,
    start: value.start,
    cash,
    commissionRate: rate,
    commissionPerUnit: perUnit,
    slippageTicks: slippage,
    limitTouchFills: value.limitTouchFills === true,
    ...(value.fidelity === 'bar' ? { fidelity: 'bar' as const } : {}),
    lastTime: value.lastTime,
    ...(value.matchedTo === undefined ? {} : { matchedTo: { ...(value.matchedTo as Record<string, number>) } }),
    endedAt: value.endedAt === null ? null : (value.endedAt as number),
  }
}

/** 四档佣金率；形状不对、是负数返回 null。 */
export function paperFeesFrom(value: unknown): PaperFeeTable | null {
  if (!isRecord(value)) return null
  const pair = (input: unknown) => {
    if (!isRecord(input)) return null
    const [maker, taker] = [input.maker, input.taker].map((x) => (typeof x === 'string' ? normalize(x) : null))
    return maker && taker && Number(maker) >= 0 && Number(taker) >= 0 ? { maker, taker } : null
  }
  const spot = pair(value.spot)
  const perp = pair(value.perp)
  return spot && perp ? { spot, perp } : null
}

/** 模拟盘账户的设置：形状不对返回原因。 */
export function paperMetaFrom(value: unknown): PaperMeta | Message {
  const bad = /*i18n*/ { id: 'ledger.paper.badSetup', message: 'paper 的市场、初始资金、费率不合法' }
  if (!isRecord(value) || (value.market !== 'ashare' && value.market !== 'crypto')) return bad
  const dec = (input: unknown) => (typeof input === 'string' ? normalize(input) : null)
  const initialCash = dec(value.initialCash)
  const commissionRate = dec(value.commissionRate)
  const commissionMin = dec(value.commissionMin)
  const stampRate = dec(value.stampRate)
  const transferRate = dec(value.transferRate)
  const slippageBps = value.slippageBps === undefined ? undefined : dec(value.slippageBps)
  if (slippageBps === null || (slippageBps !== undefined && Number(slippageBps) < 0)) return bad
  if (
    initialCash === null ||
    commissionRate === null ||
    commissionMin === null ||
    stampRate === null ||
    transferRate === null
  )
    return bad
  if (!(Number(initialCash) > 0) || [commissionRate, commissionMin, stampRate, transferRate].some((x) => Number(x) < 0))
    return bad
  const fees = value.fees === undefined || value.fees === null ? undefined : paperFeesFrom(value.fees)
  if (fees === null) return bad
  const resets = value.resets === undefined ? 0 : value.resets
  if (typeof resets !== 'number' || !Number.isInteger(resets) || resets < 0) return bad
  const lastResetAt = value.lastResetAt === undefined || value.lastResetAt === null ? null : value.lastResetAt
  if (lastResetAt !== null && !isTime(lastResetAt)) return bad
  return {
    market: value.market,
    initialCash,
    commissionRate,
    commissionMin,
    stampRate,
    transferRate,
    ...(slippageBps !== undefined ? { slippageBps } : {}),
    ...(fees ? { fees } : {}),
    resets,
    lastResetAt,
  }
}
