// SPDX-License-Identifier: AGPL-3.0-only
import { needsConfirm, positionNotional } from './confirm-rule'
import type { PanelHost } from '../host'
import { noteResult } from './trade-note'
import type { PanelContext } from '../types'

// 图上、盘口上平仓、反手的确认（#349；盘口 #1700 共用）：和仓位簿、下单面板共用「超过这个名义价值要确认」（个人偏好，kit/confirm-rule.ts）。
// 仓位的名义价值（反手按两倍）超过门槛才弹仓位簿用的那个确认框（CloseDialog，注册成图表的 'close' 对话框）；门槛空着（默认）点了就发。
// 委托线的 ✕ 撤单不在这里：撤一张委托没有「平掉仓位」的分量，先不加确认。

export type PositionAction = 'close' | 'reverse'

/** 要平、反手的账户与品种（图：回放交易的那一个或有持仓的交易所账户；盘口：选中的账户与它的品种）。 */
export type PositionScope = { accountId: string; instrument: string }

export function requestPositionAction(
  host: PanelHost,
  ctx: PanelContext,
  scope: PositionScope,
  action: PositionAction,
): void {
  const run = () =>
    void noteResult(
      ctx.instance.id,
      action === 'close'
        ? host.execution.close(scope.accountId, scope.instrument)
        : host.execution.reverse(scope.accountId, scope.instrument),
    )
  const held = host.execution.positions(scope.accountId).find((row) => row.instrument === scope.instrument)?.qty
  // 没有持仓：交给 Gateway 拒，原因写在交易条上
  if (held === undefined || held === '0') return run()
  if (!needsConfirm(host, positionNotional(host, scope.accountId, scope.instrument, action === 'reverse' ? 2 : 1)))
    return run()
  ctx.openPanelDialog('close', {
    action,
    legs: [{ accountId: scope.accountId, instrument: scope.instrument, leg: 'net', qty: held }],
  })
}
