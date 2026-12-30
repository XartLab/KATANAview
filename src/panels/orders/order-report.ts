// SPDX-License-Identifier: AGPL-3.0-only
import { tableCsv } from '@katana-ui/react/blocks'
import { i18n } from '@lingui/core'
import { t } from '@lingui/core/macro'
import type { Account, InstrumentSpec, Intent, Ledger, Order } from '@katanaview/ledger'
import { formatIso } from '../../time/format'
import { intentOwner, orderOwner, ownerText } from '../ledger-tables/attribution'
import { ORDER_STATE_NAMES, orderKindText, SOURCE_NAMES } from '../ledger-tables/ledger-view'
import { qtyUnit } from '../ledger-tables/trades-ask'
import { translateMessage } from '../../i18n/translate-message'

type Entry = { kind: 'order'; order: Order; time: number } | { kind: 'rejected'; intent: Intent; time: number }

export type OrderReport = {
  account: Account
  entries: Entry[]
  instruments: ReadonlyMap<string, InstrumentSpec>
  strategies: ReadonlyMap<string, string | null>
}

/** Talos Treasury & Settlement（2026-12-30 读公开页）提供订单等报表导出。
 * 这里读本机已生效的台账，不读订单表的显示行（最新一万条、策略筛选、母子单折叠均不影响）。
 * 拒绝意图是独立记录，不伪造交易所订单；母单的原始数量不替换成子单的派生进度。
 */
export function readOrderReport(ledger: Ledger, account: Account): OrderReport {
  const orders = ledger.queryAll({ kind: 'orders', account: account.id }) as Order[]
  const intents = ledger.queryAll({ kind: 'intents', account: account.id }) as Intent[]
  const entries: Entry[] = [
    ...orders.map((order): Entry => ({ kind: 'order', order, time: order.createdAt })),
    ...intents
      .filter((intent) => intent.verdict === 'rejected')
      .map((intent): Entry => ({ kind: 'rejected', intent, time: intent.time })),
  ]
  return {
    account,
    entries: entries.sort((a, b) => b.time - a.time),
    instruments: new Map((ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).map((s) => [s.ref, s])),
    strategies: new Map(intents.filter((i) => i.by === 'strategy').map((i) => [i.id, i.strategyId])),
  }
}

export function orderReportCsv({ account, entries, instruments, strategies }: OrderReport): string {
  const time = (at: number | null) => (at === null ? '' : formatIso(at, 'utc', true))
  return tableCsv(
    [
      t`账户`,
      t`账户编号`,
      t`账户来源`,
      t`记录类型`,
      t`委托编号`,
      t`场所委托编号`,
      t`母单编号`,
      t`意图编号`,
      t`品种`,
      t`策略`,
      t`方向`,
      t`台账状态`,
      t`提交时间（UTC）`,
      t`结束时间（UTC）`,
      t`委托数量`,
      t`台账已成数量`,
      t`数量单位`,
      t`限价`,
      t`触发价`,
      t`成交均价`,
      t`价格币种`,
      t`备注`,
    ],
    entries.map((entry) => {
      const order = entry.kind === 'order' ? entry.order : null
      const intent = entry.kind === 'rejected' ? entry.intent : null
      const request = order ?? intent!.request
      const instrument = order?.instrument ?? intent!.instrument
      const owner = order ? orderOwner(order, strategies) : intentOwner(intent!)
      const spec = instruments.get(instrument)
      const unit = spec?.kind === 'stock' ? t`股` : (qtyUnit(spec) ?? '')
      return [
        account.name,
        account.id,
        i18n._(SOURCE_NAMES[account.source]),
        order ? t`委托` : t`拒绝意图`,
        order?.id ?? '',
        order?.exchangeOrderId ?? '',
        order?.parentId ?? '',
        order?.intentId ?? intent?.id ?? '',
        instrument,
        ownerText(owner),
        orderKindText(request),
        i18n._(ORDER_STATE_NAMES[order?.state ?? 'rejected']),
        time(entry.time),
        time(order?.endedAt ?? null),
        request.qty,
        order?.filledQty ?? '',
        unit,
        request.price ?? '',
        request.stopPrice ?? '',
        order?.avgPrice ?? '',
        spec?.quote ?? '',
        order?.comment ?? (intent?.reason ? translateMessage(intent.reason) : ''),
      ]
    }),
  )
}
