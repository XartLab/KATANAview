// SPDX-License-Identifier: AGPL-3.0-only
import { isDirectExchange } from '@katanaview/ledger'
import { t } from '@lingui/core/macro'
import { isPerpRef, type Account, type InstrumentSpec } from '@katanaview/ledger'
import type { ExecutionResult, PositionView } from '../../execution/client'
import { knownInstrument } from '../../connections/sources/data-sources'
import { canShort } from '../kit/order/can-short'
import { heldBooks } from '../kit/order/held-books'
import { needsConfirm, positionNotional } from '../kit/order/confirm-rule'
import type { PanelHost } from '../kit/host'
import { noteResult } from '../kit/order/trade-note'
import type { PanelContext } from '../kit/types'
import { closeBlocked, fullCloseBlocked, spotSellableNow } from './spot-sellable'

// 图上、盘口上平仓、反手的确认（#349；盘口 #1700 共用）：和仓位簿、下单面板共用「超过这个名义价值要确认」（个人偏好，kit/confirm-rule.ts）。
// 仓位的名义价值（反手按两倍）超过门槛才弹仓位簿用的那个确认框（CloseDialog，注册成图表的 'close' 对话框）；门槛空着（默认）点了就发。
// 委托线的 ✕ 撤单不在这里：撤一张委托没有「平掉仓位」的分量，先不加确认。

export type PositionAction = 'close' | 'reverse'

/**
 * 要平、反手的账户与品种（图：回放交易的那一个或有持仓的交易所账户；盘口：选中的账户与它的品种）。
 * leg、mode 指明 OKX 的哪一份；不给就是这个品种的全部。
 */
export type PositionScope = {
  accountId: string
  instrument: string
  leg?: PositionView['leg']
  mode?: 'cross' | 'isolated'
}

export function requestPositionAction(
  host: PanelHost,
  ctx: PanelContext,
  scope: PositionScope,
  action: PositionAction,
): void {
  const { accountId, instrument, mode } = scope
  const held = heldBooks(host.execution, accountId, instrument).filter(
    (row) => mode === undefined || (row.mode === mode && row.leg === scope.leg),
  )
  const ask = (books: readonly Pick<PositionView, 'leg' | 'mode' | 'qty'>[]) =>
    ctx.openPanelDialog('close', {
      action,
      legs: books.map(({ leg, mode: held, qty, ...rest }) => ({
        accountId,
        instrument,
        leg,
        ...(held ? { mode: held } : {}),
        qty,
        ...('contracts' in rest ? { contracts: true } : {}),
      })),
    })
  const run = async (): Promise<ExecutionResult> => {
    const what = held.some((row) => row.mode)
      ? { books: held.map((row) => ({ mode: row.mode!, leg: row.leg, seen: row.qty })) }
      : {}
    const result = await host.execution[action](accountId, instrument, what)
    // 仓位刚变了，没有发：照现在的数让人重新确认
    if (!result.ok && result.ask?.kind === 'books') ask(result.ask.books)
    return result
  }
  // 没有持仓：交给 Gateway 拒，原因写在交易条上
  if (held.length === 0) return void noteResult(ctx.instance.id, run())
  // 现货、股票不能卖空：按钮不摆反手，快捷键到这里时照实说
  const accounts = host.ledger.queryAll({ kind: 'accounts' }) as Account[]
  const account = accounts.find((item) => item.id === accountId)
  const specs = host.ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]
  const spec = specs.find((item) => item.ref === instrument)
  const market = account?.source === 'paper' ? account.paper?.market : undefined
  if (action === 'reverse' && market && !canShort(market, spec, knownInstrument(instrument))) {
    const message = t`现货、股票不能卖空，没有反手`
    return void noteResult(ctx.instance.id, Promise.resolve({ ok: false, code: 'position', message }))
  }
  // 平仓也是卖出：持仓全是今天买的、或算不出能卖几股时不发
  const sellable = action === 'close' ? spotSellableNow(host, accountId, instrument) : null
  const locked = closeBlocked(sellable)
  if (locked) return void noteResult(ctx.instance.id, Promise.resolve({ ok: false, code: 'position', message: locked }))
  // 只有一部分是今天买的：全平不了，打开确认框让人选部分平仓
  if (fullCloseBlocked(sellable)) return ask(held)
  if (action === 'reverse' && held.length > 1) {
    const message = t`有全仓、逐仓几份仓位，反手一次只能反一份，请到仓位表里选`
    return void noteResult(ctx.instance.id, Promise.resolve({ ok: false, code: 'position', message }))
  }
  // 现货要人定卖多少；几份仓位要让人看清平的是哪些
  const notional = positionNotional(host, accountId, instrument, action === 'reverse' ? 2 : 1, {
    leg: scope.leg ?? 'net',
    ...(mode ? { mode } : {}),
  })
  if (
    (isDirectExchange(account?.external?.provider) && !isPerpRef(instrument)) ||
    held.length > 1 ||
    needsConfirm(host, notional, action === 'reverse' ? account?.source : undefined)
  )
    return ask(held)
  void noteResult(ctx.instance.id, run())
}
