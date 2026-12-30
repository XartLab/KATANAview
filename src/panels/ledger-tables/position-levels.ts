// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { exitPnl } from '@katana-ui/react/blocks'
import {
  bracketEntryOf,
  dec,
  exitLegOf,
  parseDec,
  type Dec,
  type InstrumentSpec,
  type Order,
  floorLot,
  type Account,
} from '@katanaview/ledger'
import { exitPriceAt, exitPriceAtPercent } from '../kit/order/order-ticket-offset'
import type { ProtectDraft, ProtectRequest } from './position-protect'

// TradingView Paper Trading 多级出场每档配对、至多 4 档，可共用止损价（2026-12-22 读）。
// https://www.tradingview.com/support/solutions/43000772334-multiple-take-profit-and-stop-loss-levels/
export const MAX_LEVELS = 4
/** 能分档、能在图上从持仓线拖出止盈止损的仓位：本机加密模拟盘、OKX 永续净持仓（网关 replaceLevels 只收这两种）。 */
export function canLevel(account: Account | undefined, spec: Pick<InstrumentSpec, 'kind'> | undefined): boolean {
  if (!account || account.positionMode === 'hedge' || account.venue?.hedge) return false
  if (account.source === 'paper')
    return account.paper?.market === 'crypto' && account.positionMode === 'netting' && !account.venue?.bit
  return account.external?.provider === 'okx' && spec?.kind === 'linear'
}

type Level = { qty: string; takeProfit: string; stopLoss: string }
type Leg = 'takeProfit' | 'stopLoss'
export type ExitUnit = 'price' | 'ticks' | 'percent'
/** text：按跳数或百分比填的原文，价格由它换出来；换单位就丢掉。 */
export type LevelDraft = Level & { percent?: string | undefined; text?: Partial<Record<Leg, string>> | undefined }
type ProtectionLevels = {
  /** 只有一边的档不带另一边（ATAS X 每档的止损、止盈各自勾选）。 */
  levels: { qty: string; takeProfit?: string; stopLoss?: string }[]
  positionQty: string
  expectedExits: { id: string; rev: number }[]
  // 分档一次替换整组，不能同时提交原单档字段。
  takeProfit?: never
  stopLoss?: never
}

/** 同一档的止盈和止损归到一起：随单的按入场单，保护单按 OCO 根单。 */
const groupOf = (o: Order): string =>
  bracketEntryOf(o) ?? (o.exchangeOrderId?.startsWith('oco:') ? o.exchangeOrderId.slice(4) : o.id)

// 同网关 protectsPosition：未结束的父单（包括部分成交）仍归挂单入口。
// 一对仓位保护以首单为根，随单附件以已结束且确有成交的入场单为根。
export function levelSnapshot(
  orders: readonly Order[],
  request: ProtectRequest,
  positionQty: string,
): Omit<ProtectionLevels, 'levels'> & { levels: Level[] } {
  const own = orders.filter((o) => o.accountId === request.accountId && o.instrument === request.instrument)
  const parents = new Set(
    own.filter((o) => o.state !== 'working' && o.state !== 'partial' && dec(o.filledQty).gt(0)).map((o) => o.id),
  )
  const groups = new Map<string, Level>()
  const expectedExits: ProtectionLevels['expectedExits'] = []
  const side = dec(positionQty).gt(0) ? 'sell' : 'buy'
  for (const o of own) {
    if (o.side !== side || (o.state !== 'working' && o.state !== 'partial')) continue
    const exit = exitLegOf(o)
    const parent = bracketEntryOf(o)
    if (!exit?.protection && !(parent && o.parentId === parent && parents.has(parent))) continue
    expectedExits.push({ id: o.id, rev: o.rev })
    const key = groupOf(o)
    const row = groups.get(key) ?? { qty: dec(o.qty).minus(o.filledQty).toFixed(), takeProfit: '', stopLoss: '' }
    const leg = exit?.leg ?? (o.type === 'limit' ? 'takeProfit' : 'stopLoss')
    row[leg] = (leg === 'takeProfit' ? o.price : o.stopPrice) ?? ''
    groups.set(key, row)
  }
  return { levels: [...groups.values()], positionQty, expectedExits }
}

export type ExitCover = {
  /** 各自护住多少；那一边根本没设是 null。 */
  stopLoss: string | null
  takeProfit: string | null
  /** 设了的那一边有没护住整个仓位的（加仓后数量没跟上）。 */
  short: boolean
  /** 现在有效的有几档（一对止盈止损算一档）。 */
  levels: number
}

/**
 * 止盈、止损现在各护住仓位多少。跟 levelSnapshot 不同，入场单部分成交时，它带的止盈止损也算，按已成交的量算
 * 再减掉同一张入场单的出场单已经卖掉的（跟撮合的 bracketRoom 同一个算法）；没成交的入场单带的不算。最多算到整个仓位。
 */
export function exitCover(orders: readonly Order[], request: ProtectRequest, positionQty: string): ExitCover {
  const own = orders.filter((o) => o.accountId === request.accountId && o.instrument === request.instrument)
  const byId = new Map(own.map((o) => [o.id, o]))
  const side = dec(positionQty).gt(0) ? 'sell' : 'buy'
  const sums = { stopLoss: dec('0'), takeProfit: dec('0') }
  const set = { stopLoss: false, takeProfit: false }
  const groups = new Set<string>()
  // 每张入场单还能卖多少，止盈、止损各自从这个数里扣
  const rooms = new Map<string, Record<Leg, Dec>>()
  const roomOf = (parent: Order) => {
    const known = rooms.get(parent.id)
    if (known) return known
    const left = own
      .filter((o) => bracketEntryOf(o) === parent.id)
      .reduce((sum, o) => sum.minus(o.filledQty), dec(parent.filledQty))
    const room = { stopLoss: left, takeProfit: left }
    rooms.set(parent.id, room)
    return room
  }
  for (const o of own) {
    if (o.side !== side || (o.state !== 'working' && o.state !== 'partial')) continue
    const exit = exitLegOf(o)
    const parentId = bracketEntryOf(o)
    if (!exit?.protection && !parentId) continue
    const parent = parentId ? byId.get(parentId) : undefined
    if (parentId && !parent) continue
    const leg = exit?.leg ?? (o.type === 'limit' ? 'takeProfit' : 'stopLoss')
    const room = parent && roomOf(parent)
    const open = dec(o.qty).minus(o.filledQty)
    const left = room?.[leg].lt(open) ? room[leg] : open
    if (!left.gt(0)) continue
    if (room) room[leg] = room[leg].minus(left)
    sums[leg] = sums[leg].plus(left)
    set[leg] = true
    groups.add(groupOf(o))
  }
  const held = dec(positionQty).abs()
  const cover = (leg: Leg) => (set[leg] ? (sums[leg].gt(held) ? held : sums[leg]).toFixed() : null)
  const short = (['stopLoss', 'takeProfit'] as const).some((leg) => set[leg] && sums[leg].lt(held))
  return { stopLoss: cover('stopLoss'), takeProfit: cover('takeProfit'), short, levels: groups.size }
}

/** 离均价的距离（跳数或百分比，往赚钱的方向为止盈的正、往亏钱的方向为止损的正）换成价；换不出是空串。 */
export function priceFrom(leg: Leg, text: string, unit: ExitUnit, ref: string | null, long: boolean, tick: string) {
  if (unit === 'price') return text
  if (!ref || !text.trim()) return ''
  const side = long ? 'buy' : 'sell'
  return (unit === 'ticks' ? exitPriceAt : exitPriceAtPercent)(side, leg, ref, text, tick) ?? ''
}

export function distanceOf(leg: Leg, price: string, unit: ExitUnit, ref: string | null, long: boolean, tick: string) {
  if (unit === 'price') return price
  const [at, from, step] = [parseDec(price), parseDec(ref ?? ''), parseDec(tick)]
  if (!at || !from?.gt(0) || !step?.gt(0)) return ''
  const gap = at.minus(from).times(long === (leg === 'takeProfit') ? 1 : -1)
  return unit === 'ticks'
    ? gap.div(step).integerValue().toFixed()
    : gap
        .times(100)
        .div(from)
        .toFixed(4)
        .replace(/\.?0+$/, '')
}

export function percentage(qty: string, total: string) {
  const value = parseDec(qty)
  return value && !dec(total).isZero()
    ? value
        .times(100)
        .div(dec(total).abs())
        .toFixed(4)
        .replace(/\.?0+$/, '')
    : ''
}

export function fromPercent(text: string, total: string, step: string) {
  const fraction = parseDec(text)
  if (!fraction?.gt(0) || fraction.gt(100)) return ''
  const qty = dec(total).abs().times(fraction).shiftedBy(-2)
  const aligned = floorLot(qty, dec(step))
  return aligned.gt(0) ? aligned.toFixed() : ''
}

/** 勾着却还没有价的一边：没填，或按跳数、百分比换不出价。 */
export const legsWithoutPrice = (row: LevelDraft): Leg[] =>
  (['stopLoss', 'takeProfit'] as const).filter((leg) => row.text?.[leg] !== undefined && !row[leg].trim())

/** 换单位：框里的数按新单位重写；还没有价的一边留着勾、清空等重填。 */
export const resetTexts = (row: LevelDraft): LevelDraft => {
  const legs = legsWithoutPrice(row)
  return { ...row, text: legs.length ? Object.fromEntries(legs.map((leg) => [leg, ''])) : undefined }
}

export function splitLevels(draft: ProtectDraft, total: string, step: string): LevelDraft[] {
  const qty = fromPercent('50', total, step)
  const stopLoss = draft.stopLoss.on ? draft.stopLoss.price : ''
  return [
    { qty, takeProfit: draft.takeProfit.on ? draft.takeProfit.price : '', stopLoss },
    { qty: qty ? dec(total).abs().minus(qty).toFixed() : '', takeProfit: '', stopLoss },
  ]
}

export function planLevels(
  rows: LevelDraft[],
  snapshot: ReturnType<typeof levelSnapshot>,
  spec: InstrumentSpec,
  last: string | null,
) {
  const total = dec(snapshot.positionQty)
  const long = total.gt(0)
  const used = rows.reduce((sum, r) => sum.plus(parseDec(r.qty) ?? 0), dec('0'))
  const remaining = total.abs().minus(used)
  const change: ProtectionLevels = {
    ...snapshot,
    levels: rows.map(({ qty, takeProfit, stopLoss }) => ({
      qty,
      ...(takeProfit.trim() ? { takeProfit } : {}),
      ...(stopLoss.trim() ? { stopLoss } : {}),
    })),
  }
  const validate = () => {
    if (!rows.length || rows.length > MAX_LEVELS) return t`分档保护需要 1 到 4 档`
    if (!last || !dec(last).gt(0)) return t`等待最新价，暂不能确认分档保护`
    if (remaining.lt(0)) return t`合计数量超过当前持仓`
    for (const [i, row] of rows.entries()) {
      const n = i + 1
      const qty = parseDec(row.qty)
      if (!qty?.gt(0) || (dec(spec.qtyStep).gt(0) && !qty.mod(spec.qtyStep).isZero()))
        return t`第${n}档数量须为正数并符合最小数量步长`
      const tp = parseDec(row.takeProfit),
        sl = parseDec(row.stopLoss)
      // 只按有价的发会把另一边悄悄撤掉（#3548 审查）
      const missing = legsWithoutPrice(row)[0]
      if (missing)
        return missing === 'stopLoss'
          ? t`第${n}档勾了止损，还没填好价格；不要止损就取消勾选`
          : t`第${n}档勾了止盈，还没填好价格；不要止盈就取消勾选`
      if (!row.takeProfit.trim() && !row.stopLoss.trim()) return t`第${n}档至少填止盈或止损`
      if ((row.takeProfit.trim() && !tp?.gt(0)) || (row.stopLoss.trim() && !sl?.gt(0))) return t`第${n}档的价格要是正数`
      if (dec(spec.tickSize).gt(0) && [tp, sl].some((px) => px && !px.mod(spec.tickSize).isZero()))
        return t`第${n}档价格须符合最小价位`
      if ((tp && !(long ? tp.gt(last) : tp.lt(last))) || (sl && !(long ? sl.lt(last) : sl.gt(last))))
        return long ? t`第${n}档止盈须高于最新价，止损须低于最新价` : t`第${n}档止盈须低于最新价，止损须高于最新价`
    }
    return null
  }
  const unchanged =
    rows.length === snapshot.levels.length &&
    rows.every((row, i) => {
      const previous = snapshot.levels[i]!
      return (['qty', 'takeProfit', 'stopLoss'] as const).every(
        (key) => row[key] === previous[key] || !!(previous[key] && parseDec(row[key])?.eq(previous[key])),
      )
    })
  return { used: used.toFixed(), remaining: remaining.toFixed(), error: validate(), change, unchanged }
}

export function projectedExit(
  level: Pick<LevelDraft, 'qty'>,
  price: string,
  held: string,
  average: string | null,
  spec: InstrumentSpec,
  rate: string,
) {
  if (
    !average ||
    !parseDec(price)?.gt(0) ||
    !parseDec(level.qty)?.gt(0) ||
    (spec.kind !== 'spot' && spec.kind !== 'linear')
  )
    return '—'
  const pnl = exitPnl(
    dec(held).gt(0) ? 'buy' : 'sell',
    Number(average),
    Number(price),
    Number(level.qty),
    { contractValue: Number(spec.contractSize), lotSize: Number(spec.qtyStep) },
    { open: Number(rate), close: Number(rate) },
  )
  return Number.isFinite(pnl) ? `${pnl > 0 ? '+' : ''}${pnl.toFixed(2)} ${spec.quote}` : '—'
}
