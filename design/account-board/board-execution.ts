// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import { LIVE_ORDER_STATES, messageText, type Order } from '@katanaview/ledger'
import { BTC_PERP } from '@katanaview/ledger/testing'
import type { ExecutionClient, OrderRequest } from '../../src/execution/client'
import { translateDeep } from '../../src/i18n/translate-message'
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
        currency: pnl.currency,
        basis: pnl.basis,
        baselineTime: pnl.baselineTime,
        baselineFromMidnight: pnl.baselineFromMidnight,
        realized: pnl.realized.toFixed(),
        floating: pnl.floating.toFixed(),
        fees: pnl.fees.toFixed(),
        funding: pnl.funding.toFixed(),
        fundingReceived: pnl.fundingReceived.toFixed(),
        fundingPaid: pnl.fundingPaid.toFixed(),
        other: pnl.other.toFixed(),
        missing: [...pnl.missing],
        tradeCount,
        missingPrices: pnl.missingPrices,
        otherCurrency: pnl.otherCurrency,
      },
    },
  }
}

// 只按本页所选账户读取有效委托，不把其他账户或已结束的委托号交给网关。
function activeOrder(book: BoardBook, id: string) {
  const account = book.selected.state.id
  if (!book.accounts.some((item) => item.id === account)) return undefined
  const orders = book.ledger.queryAll({ kind: 'orders', account, states: LIVE_ORDER_STATES }) as Order[]
  return orders.find((row) => row.id === id)
}

// 命令与读取沿用 execution/test-host.ts 的返回结构，只操作本页唯一的本机模拟账户。
function chartOperations(book: BoardBook): Partial<ExecutionClient> {
  const { gateway, selected } = book
  const paper = gateway.venues().find((venue) => venue.source === 'paper')
  const supports = (instrument: string) => (book.journey ? book.supports(instrument) : instrument === BTC_PERP.ref)
  const accepts = (id: string, instrument: string = BTC_PERP.ref) =>
    book.accounts.length === 1 && book.accounts[0].id === id && selected.state.id === id && supports(instrument)
  const active = (orderId: string) => {
    const order = activeOrder(book, orderId)
    return order && accepts(order.accountId, order.instrument)
  }
  const denied = {
    ok: false,
    code: 'invalid',
    message: book.journey ? '本机模拟仅支持 SIM-A 的 BTC、ETH 永续合约。' : '只能操作当前白板账户的 BTC 永续合约。',
  } as const
  const validate = ({ account, instrument }: OrderRequest) => {
    if (!accepts(account, instrument)) return denied
    if (book.journey && gateway.quote(account, instrument) === null)
      return { ok: false, code: 'invalid', message: '本机模拟尚未收到该合约的行情。' } as const
  }
  // 连续交易只有本页 SIM-A，未接入的命令不能回落到服务客户端。
  const disabled = async () => ({ ...denied, message: '本机模拟不支持该操作。' })
  const contains: ExecutionClient['tradable'] = (account) =>
    account.source === 'paper' && account.archivedAt === null && accepts(account.id)
  return {
    tradable: contains,
    canAmend: (account) => contains(account) && !!paper?.amend,
    canAttachBrackets: (account) => contains(account) && !!paper && paper.brackets !== false,
    triggerTypesOf: (account) => (contains(account) && paper ? paper.triggerPxTypes : ['last']),
    tifsOf: (account) => (contains(account) && paper ? paper.tifs : ['GTC']),
    positions: gateway.positions,
    quote: gateway.quote,
    ownQuote: gateway.quote,
    specOf: gateway.specOf,
    check: async (request) => validate(request) ?? translateDeep(gateway.check(request)),
    place: async (request) => validate(request) ?? translateDeep(gateway.place(request, 'ui')),
    ...(book.journey
      ? {
          setLocked: async (locked: boolean) => {
            gateway.setLocked(locked)
            return { ok: true as const }
          },
          openReplayAccount: disabled,
          openPaperAccount: disabled,
          resetPaperAccount: disabled,
          resumeReplayAccount: disabled,
          finishReplayAccount: disabled,
          deleteReplayRecord: disabled,
          dismissEnded: disabled,
          submitPending: disabled,
          submitPendingMargin: disabled,
          acceptPending: disabled,
          rejectPending: disabled,
          annotate: disabled,
        }
      : {}),
    amend: async (id, patch) => (active(id) ? translateDeep(gateway.amend(id, patch, 'ui')) : denied),
    cancelAll: async (id, instrument, filter) =>
      accepts(id, instrument) ? translateDeep(gateway.cancelAll(id, instrument, 'ui', filter)) : denied,
    setBrackets: async (id, legs) => (active(id) ? translateDeep(gateway.setBrackets(id, legs, 'ui')) : denied),
    setProtection: async (id, instrument, protection) =>
      accepts(id, instrument) ? translateDeep(gateway.setProtection(id, instrument, protection, 'ui')) : denied,
    close: async (id, instrument) =>
      accepts(id, instrument) ? translateDeep(gateway.close(id, instrument, 'ui')) : denied,
    reverse: async (id, instrument) =>
      accepts(id, instrument) ? translateDeep(gateway.reverse(id, instrument, 'ui')) : denied,
    flatten: async (targets) =>
      targets.every(({ accountId, instrument }) => accepts(accountId, instrument))
        ? translateDeep(gateway.flatten(targets, 'ui'))
        : denied,
    setLeverage: async (id, instrument, leverage) =>
      accepts(id, instrument) ? translateDeep(gateway.setLeverage(id, instrument, leverage, 'ui')) : denied,
    setMarginMode: async (id, instrument, mode) =>
      accepts(id, instrument) ? translateDeep(gateway.setMarginMode(id, instrument, mode, 'ui')) : denied,
    margin: {
      setting: async (id, instrument) =>
        accepts(id, instrument)
          ? translateDeep({ ok: true as const, setting: gateway.margin.setting(id, instrument) })
          : denied,
      account: async (id) =>
        accepts(id) ? translateDeep({ ok: true as const, account: gateway.margin.account(id) }) : denied,
      estimate: async (request) => {
        if (!accepts(request.account, request.instrument)) return denied
        const estimate = gateway.margin.estimate(request)
        return translateDeep('ok' in estimate ? estimate : { ok: true as const, estimate })
      },
    },
  }
}

// 账户卡默认只读估值和风险、允许单笔撤单。只有图表演示装配完整的本地交易入口。
export function boardExecution(book: BoardBook, isolated: ExecutionClient, chartDemo = false): ExecutionClient {
  const { gateway, ledger } = book
  const store = createStore({
    ...isolated.store.state,
    connected: true,
    ledgerSynced: true,
    locked: gateway.isLocked(),
    ...(chartDemo
      ? {
          venues: gateway
            .venues()
            .filter((venue) => venue.source === 'paper')
            .map((venue) => ({ ...venue, state: 'ready' as const })),
        }
      : {}),
  })
  const refresh = () =>
    store.setState((state) => ({ ...state, version: state.version + 1, locked: gateway.isLocked() }))
  const updates = [ledger.store.subscribe(refresh), gateway.store.subscribe(refresh)]
  if (chartDemo)
    updates.push(
      book.quote.subscribe(() => store.setState((state) => ({ ...state, quoteVersion: state.quoteVersion + 1 }))),
    )
  const release = () => updates.splice(0).forEach((sub) => sub.unsubscribe())
  import.meta.hot?.dispose(release)
  const readOnly = async () => ({ ok: false, code: 'invalid', message: '白板仅预览风险，不会更改风控设置。' }) as const
  return {
    ...isolated,
    dispose() {
      release()
      isolated.dispose()
    },
    store,
    tradable: (account) =>
      account.source === 'paper' && account.archivedAt === null && book.accounts.some((a) => a.id === account.id),
    ...(chartDemo ? chartOperations(book) : {}),
    cancel: async (id) => {
      if (!activeOrder(book, id)) return { ok: false, code: 'invalid', message: '当前白板账户没有这笔挂单。' }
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
