// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import {
  canon,
  dec,
  formatPrice,
  formatQty,
  type Ledger,
  type Message,
  type Order,
  type ReconcileDiff,
  type ReconcileGap,
  type ReconcileRun,
  type Trade,
} from '@katanaview/ledger'
import { translateMessage } from '../../i18n/translate-message'
import { formatMonthDayMinute, formatTime, formatDate } from '../../time/format'
import { instrumentCode, SIDE_NAMES } from './ledger-view'

// 重连后核对成交和手续费（#1992）：服务每次重连写一条对账记录，这里把最近一条说成人话。
// 参考 Xero 对账的左右两栏（docs/product/capability-map.md「对账」）：一处差异一行，台账、交易所各写各的数。

type Places = { price: number | null; qty: number | null }

/** 这个账户最近一次的成交核对；没核对过是 null。 */
export function latestCheck(ledger: Ledger, account: string): ReconcileRun | null {
  const runs = ledger.queryAll({ kind: 'reconcileRuns', account }) as ReconcileRun[]
  return runs.filter((run) => run.layer === 'trades').at(-1) ?? null
}

function gapText({ kind, count, instruments, from, to }: ReconcileGap): string {
  switch (kind) {
    case 'truncated':
      return from !== undefined && to !== undefined
        ? i18n._(msg`${formatMonthDayMinute(from)} 到 ${formatMonthDayMinute(to)} 没核，第一次连上时成交太多，没读完`)
        : i18n._(msg`成交太多，只读到最近 ${count} 笔`)
    case 'window':
      return i18n._(
        msg`${formatMonthDayMinute(from ?? 0)} 到 ${formatMonthDayMinute(to ?? 0)} 没核，交易所接口只给近 3 天的成交`,
      )
    case 'no_spec': {
      const names = (instruments ?? []).map(instrumentCode).join(', ')
      return i18n._(msg`缺 ${names} 的合约规格，${plural(count, { other: '# 笔没法比' })}`)
    }
    case 'no_fee':
      return i18n._(msg`${plural(count, { other: '# 笔交易所没给手续费' })}`)
    case 'unreadable':
      return i18n._(msg`${plural(count, { other: '# 笔成交缺字段，读不出来' })}`)
    case 'unread':
      return count > 0
        ? i18n._(msg`${plural(count, { other: '# 笔成交还没读回来' })}`)
        : i18n._(msg`${formatMonthDayMinute(from ?? 0)} 以后的成交还在读`)
    case 'hedge':
      return i18n._(msg`双向持仓模式的成交不核对，持仓以交易所为准`)
  }
}

/** 核对的时段：从哪一刻起，到重连那一刻。 */
export function checkRange(run: ReconcileRun) {
  const from = formatMonthDayMinute(run.from),
    to = formatMonthDayMinute(run.to)
  if (from !== to) return i18n._(msg`${from} 至 ${to}`)
  const start = formatDate(run.from) + ' ' + formatTime(run.from, true)
  if (run.from === run.to) return start
  const end = (formatDate(run.from) === formatDate(run.to) ? '' : formatDate(run.to) + ' ') + formatTime(run.to, true)
  return i18n._(msg`${start} 至 ${end}`)
}

/** 一行结论里时段后面的那半句。 */
export function checkVerdict(run: ReconcileRun): string {
  const total = run.counts.theirs
  const parts: string[] = []
  if (run.diffs.length > 0)
    parts.push(
      i18n._(
        msg`${plural(total, { other: '# 笔成交' })}，${plural(run.diffs.length, { other: '# 处和交易所对不上' })}`,
      ),
    )
  if (run.gaps?.length) parts.push(i18n._(msg`没核全：${run.gaps.map(gapText).join(i18n._(msg`；`))}`))
  if (parts.length === 0)
    parts.push(
      total === 0 ? i18n._(msg`没有成交`) : i18n._(msg`${plural(total, { other: '# 笔成交和手续费与交易所一致' })}`),
    )
  if (run.added) parts.push(i18n._(msg`补上 ${plural(run.added, { other: '# 笔' })}`))
  return parts.join(' · ')
}

/** 要人看的：有差异，或本来能核对却没核全。双向持仓模式本来就不核对，不用提醒色。 */
export const checkNeedsLook = (run: ReconcileRun): boolean =>
  run.diffs.length > 0 || (run.gaps ?? []).some((gap) => gap.kind !== 'hedge')

export type CheckRow = {
  id: string
  time: number
  symbol: string
  what: string
  ours: string
  theirs: string
  gap: string
  /** 台账里的原委托；找不到是 null。 */
  orderId: string | null
  /** 台账没收下的原因。 */
  reason: string | null
}

/** 往里找到说清原因的那一句：外面几层是「第几笔」「整批没有写入」，只有一笔时是废话。 */
function innermost(reason: Message): Message {
  const inner = reason.values?.list
  return typeof inner === 'object' ? innermost(inner) : reason
}

function reasonText(reason: Message): string {
  const { id, values, message } = innermost(reason)
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  if (id === 'ledger.trade.tickSize')
    return i18n._(msg`价格 ${text(values?.price)} 不是最小价位 ${text(values?.tickSize)} 的整数倍`)
  if (id === 'ledger.trade.qtyStep')
    return i18n._(msg`数量 ${text(values?.qty)} 不是数量步长 ${text(values?.qtyStep)} 的整数倍`)
  return translateMessage({ id, message, values })
}

const money = (amount: string, currency: string | null | undefined) => [canon(dec(amount)), currency].join(' ').trim()

function sides(diff: ReconcileDiff, places: Places): Pick<CheckRow, 'what' | 'ours' | 'theirs' | 'gap'> {
  const none = i18n._(msg`没有`)
  const { ours, theirs, trade, currency } = diff
  const delta = ours !== null && theirs !== null && diff.field !== 'side' ? dec(theirs).minus(ours) : null
  const less = delta?.gt(0) ?? true
  switch (diff.kind) {
    case 'missing': {
      const qty = formatQty(theirs ?? '0', places.qty)
      const side = trade ? i18n._(SIDE_NAMES[trade.side]) : ''
      return {
        what: i18n._(msg`成交`),
        ours: none,
        theirs: trade ? `${side} ${qty} @ ${formatPrice(trade.price, null)}` : qty,
        gap: i18n._(msg`漏记 ${qty}`),
      }
    }
    case 'fee': {
      const amount = money((delta ?? dec(theirs ?? '0')).abs().toFixed(), currency?.theirs ?? currency?.ours)
      const under = delta ? less : dec(theirs ?? '0').gt(0)
      return {
        what: i18n._(msg`手续费`),
        ours: ours === null ? none : money(ours, currency?.ours),
        theirs: money(theirs ?? '0', currency?.theirs),
        gap: under ? i18n._(msg`少记 ${amount}`) : i18n._(msg`多记 ${amount}`),
      }
    }
    case 'currency':
      return {
        what: i18n._(msg`手续费`),
        ours: money(ours ?? '0', currency?.ours),
        theirs: money(theirs ?? '0', currency?.theirs),
        gap: i18n._(msg`币种不同`),
      }
    case 'price': {
      const amount = formatPrice((delta ?? dec('0')).abs().toFixed(), null)
      return {
        what: i18n._(msg`价格`),
        ours: formatPrice(ours ?? '0', null),
        theirs: formatPrice(theirs ?? '0', null),
        gap: less ? i18n._(msg`少记 ${amount}`) : i18n._(msg`多记 ${amount}`),
      }
    }
    default: {
      if (diff.field === 'side') {
        const name = (side: string | null) => i18n._(SIDE_NAMES[side === 'sell' ? 'sell' : 'buy'])
        return { what: i18n._(msg`方向`), ours: name(ours), theirs: name(theirs), gap: i18n._(msg`方向相反`) }
      }
      const amount = formatQty((delta ?? dec('0')).abs().toFixed(), places.qty)
      return {
        what: i18n._(msg`数量`),
        ours: formatQty(ours ?? '0', places.qty),
        theirs: formatQty(theirs ?? '0', places.qty),
        gap: less ? i18n._(msg`少记 ${amount}`) : i18n._(msg`多记 ${amount}`),
      }
    }
  }
}

/** 差异逐条写成行，最近的在前。委托现查：核对以后委托可能才补进来。 */
export function checkRows(run: ReconcileRun, ledger: Ledger, places: (instrument: string) => Places): CheckRow[] {
  const orders = ledger.queryAll({ kind: 'orders', account: run.accountId }) as Order[]
  const trades = ledger.queryAll({ kind: 'trades', account: run.accountId }) as Trade[]
  const orderOf = (diff: ReconcileDiff): string | null => {
    const instrument = diff.trade?.instrument
    if (diff.ourId) {
      const ours = trades.find((trade) => trade.id === diff.ourId)
      if (!ours || ours.accountId !== run.accountId || (instrument && ours.instrument !== instrument)) return null
      return ours.orderId
    }
    const wanted = diff.trade?.orderId
    if (!wanted || !instrument) return null
    // 交易所单号可能跨品种复用。只有同账户、同品种、唯一命中时才允许跳转。
    const matches = orders.filter(
      (order) =>
        order.accountId === run.accountId && order.instrument === instrument && order.exchangeOrderId === wanted,
    )
    return matches.length === 1 ? matches[0]!.id : null
  }
  return run.diffs
    .map((diff, index) => ({
      id: `${diff.theirId}:${index}`,
      time: diff.trade?.time ?? run.at,
      symbol: diff.trade ? instrumentCode(diff.trade.instrument) : '—',
      ...sides(diff, places(diff.trade?.instrument ?? '')),
      orderId: orderOf(diff),
      reason: diff.reason ? reasonText(diff.reason) : null,
    }))
    .sort((a, b) => b.time - a.time)
}
