// SPDX-License-Identifier: AGPL-3.0-only
import type { Ledger, Order } from '@katanaview/ledger'

// 市价单提交以后又被场所撤掉或拒掉（保证金补检不过、没有可减的仓位、交易所回绝）：下单那一刻界面已经写了「已提交」，
// 仓位却没变。这里盯着台账，报出这种单和原因，由工作台弹提示。所有下单入口共用，不看单从哪个面板来。

/** 用户自己撤的单，场所写的备注；这种不是失败。 */
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 台账里存的备注原文（replay-venue.ts、OKX venue.ts），拿来比对，不显示
const CANCELED_BY_USER = '已撤销'

const isLive = (order: Order) => order.state === 'working' || order.state === 'partial'
const watched = (order: Order) => order.type === 'market' && order.by !== 'strategy'

/** 只报在这里见过「挂着」、后来没成交完就结束的；下单时当场被拒的由下单的地方写原因。返回取消。 */
export function watchOrderFailures(ledger: Ledger, onFail: (order: Order) => void): () => void {
  const pending = new Set<string>()
  const look = () => {
    for (const order of ledger.queryAll({ kind: 'orders' }) as Order[]) {
      if (!watched(order)) continue
      if (isLive(order)) pending.add(order.id)
      else if (pending.delete(order.id) && (order.state === 'rejected' || order.state === 'canceled'))
        if (order.comment !== CANCELED_BY_USER) onFail(order)
    }
  }
  look()
  const watch = ledger.store.subscribe(look)
  return () => watch.unsubscribe()
}
