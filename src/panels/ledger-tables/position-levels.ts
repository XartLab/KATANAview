// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { exitPnl } from '@katana-ui/react/blocks'
import { bracketEntryOf, dec, exitLegOf, parseDec, type InstrumentSpec, type Order } from '@katanaview/ledger'
import type { ProtectDraft, ProtectRequest } from './position-protect'

// TradingView Paper Trading 多级出场每档配对、至多 4 档，可共用止损价（2026-12-22 读）。
// https://www.tradingview.com/support/solutions/43000772334-multiple-take-profit-and-stop-loss-levels/
export const MAX_LEVELS = 4
type Level = { qty: string; takeProfit: string; stopLoss: string }
export type LevelDraft = Level & { percent?: string }
type ProtectionLevels = {
  levels: Level[]
  positionQty: string
  expectedExits: { id: string; rev: number }[]
  // 分档一次替换整组，不能同时提交原单档字段。
  takeProfit?: never
  stopLoss?: never
}

// 同网关 protectsPosition：未结束的父单（包括部分成交）仍归挂单入口。
// 一对仓位保护以首单为根，随单附件以已结束且确有成交的入场单为根。
export function levelSnapshot(
  orders: readonly Order[],
  request: ProtectRequest,
  positionQty: string,
): ProtectionLevels {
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
    const key = parent ?? (o.exchangeOrderId?.startsWith('oco:') ? o.exchangeOrderId.slice(4) : o.id)
    const row = groups.get(key) ?? { qty: dec(o.qty).minus(o.filledQty).toFixed(), takeProfit: '', stopLoss: '' }
    const leg = exit?.leg ?? (o.type === 'limit' ? 'takeProfit' : 'stopLoss')
    row[leg] = (leg === 'takeProfit' ? o.price : o.stopPrice) ?? ''
    groups.set(key, row)
  }
  return { levels: [...groups.values()], positionQty, expectedExits }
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
  const aligned = dec(step).gt(0) ? qty.dividedToIntegerBy(step).times(step) : qty
  return aligned.gt(0) ? aligned.toFixed() : ''
}

export function splitLevels(draft: ProtectDraft, total: string, step: string): LevelDraft[] {
  const qty = fromPercent('50', total, step)
  const stopLoss = draft.stopLoss.on ? draft.stopLoss.price : ''
  return [
    { qty, takeProfit: draft.takeProfit.on ? draft.takeProfit.price : '', stopLoss },
    { qty: qty ? dec(total).abs().minus(qty).toFixed() : '', takeProfit: '', stopLoss },
  ]
}

export function planLevels(rows: LevelDraft[], snapshot: ProtectionLevels, spec: InstrumentSpec, last: string | null) {
  const total = dec(snapshot.positionQty)
  const long = total.gt(0)
  const used = rows.reduce((sum, r) => sum.plus(parseDec(r.qty) ?? 0), dec('0'))
  const remaining = total.abs().minus(used)
  const change: ProtectionLevels = {
    ...snapshot,
    levels: rows.map(({ qty, takeProfit, stopLoss }) => ({ qty, takeProfit, stopLoss })),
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
      if (!tp?.gt(0) || !sl?.gt(0)) return t`第${n}档需要同时填写止盈价和止损价`
      if (dec(spec.tickSize).gt(0) && (!tp.mod(spec.tickSize).isZero() || !sl.mod(spec.tickSize).isZero()))
        return t`第${n}档价格须符合最小价位`
      if (long ? !tp.gt(last) || !sl.lt(last) : !tp.lt(last) || !sl.gt(last))
        return long ? t`第${n}档止盈须高于最新价，止损须低于最新价` : t`第${n}档止盈须低于最新价，止损须高于最新价`
    }
    return null
  }
  const unchanged =
    rows.length === snapshot.levels.length &&
    rows.every((row, i) => {
      const previous = snapshot.levels[i]!
      return (['qty', 'takeProfit', 'stopLoss'] as const).every((key) => parseDec(row[key])?.eq(previous[key]))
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
