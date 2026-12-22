// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import { messageText } from '@katanaview/ledger'
import type { ExecutionClient } from '../../src/execution/client'
import { readLiveOrders } from '../../src/panels/ledger-tables/ledger-view'
import type { BoardBook } from './book'

// 与 packages/service/src/trading/ops.ts 的 watchRisk 保持相同的日内损益口径。
export function boardRiskView(book: BoardBook, id: string) {
  const full = book.gateway.risk.view(id)
  if (!full) return undefined
  const { statuses, incomplete, pnl, tradeCount } = full.evaluation
  return {
    ...full,
    evaluation: {
      statuses: statuses.map((item) => ({ ...item, note: item.note ? messageText(item.note) : null })),
      incomplete,
      today: {
        pnl: pnl.total.toFixed(),
        tradeCount,
        missingPrices: pnl.missingPrices,
        otherCurrency: pnl.otherCurrency,
      },
    },
  }
}

// 只给账户卡使用。沿用无服务地址的隔离客户端，仅打通当前页模拟盘的估值、风险读取和单笔撤单。
export function boardExecution(book: BoardBook, isolated: ExecutionClient): ExecutionClient {
  const { gateway, ledger, selected } = book
  const store = createStore({
    ...isolated.store.state,
    connected: true,
    ledgerSynced: true,
    locked: gateway.isLocked(),
  })
  const refresh = () =>
    store.setState((state) => ({ ...state, version: state.version + 1, locked: gateway.isLocked() }))
  const updates = [ledger.store.subscribe(refresh), gateway.store.subscribe(refresh)]
  import.meta.hot?.dispose(() => updates.forEach((sub) => sub.unsubscribe()))
  const readOnly = async () => ({ ok: false, code: 'invalid', message: '白板仅预览风险，不会更改风控设置。' }) as const
  return {
    ...isolated,
    store,
    tradable: (account) =>
      account.source === 'paper' && account.archivedAt === null && book.accounts.some((a) => a.id === account.id),
    cancel: async (id) => {
      const account = selected.state.id
      if (
        !book.accounts.some((a) => a.id === account) ||
        !readLiveOrders(ledger).some((o) => o.id === id && o.accountId === account)
      )
        return { ok: false, code: 'invalid', message: '当前白板账户没有这笔挂单。' }
      const result = gateway.cancel(id, 'ui')
      return result.ok ? { ok: true } : { ok: false, code: result.code, message: messageText(result.message) }
    },
    risk: {
      ...isolated.risk,
      view: (id) => boardRiskView(book, id),
      action: readOnly,
      reset: readOnly,
      probe: readOnly,
      estop: readOnly,
    },
  }
}
