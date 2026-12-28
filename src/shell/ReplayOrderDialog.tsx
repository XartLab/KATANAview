// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect } from 'react'
import { dec, type Account } from '@katanaview/ledger'
import { currentReplay } from '../connections/sources/replay'
import { replayGuard, type GuardVerdict } from '../execution/order-guard'
import { Button } from '../ui/Button'
import { ConsoleDialog } from '../ui/ConsoleDialog'
import type { ConsoleController } from '../workspace/store'
import { exitReplay } from '../panels/chart/replay/replay-session'
import { resolveSettings } from '../panels/kit/config'
import { specFor } from '../panels/registry'
import { formatDateTimeOrDash } from '../panels/ledger-tables/journal-view'
import { instrumentCode } from '../panels/ledger-tables/ledger-view'
import { replayZoneOf } from '../panels/replay-trading/replay-zone'

// 图在回放、单却要下到按实时价成交的账户时拦下的对话框（判断在 execution/order-guard.ts，所有下单入口共用）。
// 开仓、反手只有两条路：回到实时，或改下到回放账户；平仓、挂止损是减风险，多一条「仍按现价」，不把真实仓位堵死。

/** 「回到实时」：和回放控制条的 X 一样，存下会话、之后能继续。单不自动发，用户看着实时价再下。 */
function backToLive(controller: ConsoleController) {
  const owner = currentReplay()?.owner
  for (const workspace of controller.store.state.workspace.workspaces)
    for (const pane of workspace.layout.panes)
      for (const instance of pane.widgets)
        if (instance.id === owner)
          exitReplay({
            instance,
            settings: resolveSettings(specFor(instance.kind), instance.config.settings),
            dispatch: (action) => controller.panelAction(instance.id, action),
          })
}

export function ReplayOrderDialog({ controller }: { controller: ConsoleController }) {
  const { t } = useLingui()
  const { execution } = controller
  const ask = useSelector(replayGuard.store, (state) => state.ask)
  useSelector(execution.store, (state) => state.version)
  useEffect(() => replayGuard.attach(), [])
  if (!ask) return null
  const { kind, legs, toReplay } = ask.intent
  const [first] = legs
  const code = instrumentCode(first.instrument)
  const owner = currentReplay()?.owner ?? null
  const zone = replayZoneOf(controller.store.state.workspace.workspaces, owner, first.instrument)
  const time = formatDateTimeOrDash(ask.time, zone)
  const accounts = controller.ledger.queryAll({ kind: 'accounts' }) as Account[]
  const names = [...new Set(legs.map((leg) => accounts.find((item) => item.id === leg.account)?.name ?? leg.account))]
  const account = names.join(' / ')
  const replay = execution.replayAccount()
  const usable = replay?.replay?.instrument === first.instrument ? replay : undefined
  const reduces = kind === 'close' || kind === 'protect'
  // 平仓、反手要回放账户自己有仓位才换得过去；开回放账户这条路只给会加仓的单
  const held =
    usable &&
    execution.positions(usable.id).some((row) => row.instrument === first.instrument && !dec(row.qty).isZero())
  const switchable = toReplay && usable !== undefined && (kind === 'order' || held === true)
  const openable = toReplay && usable === undefined && !reduces
  const answer = (verdict: GuardVerdict) => ask.answer(verdict)
  const stop = (message = t`正在回放 ${time}，没有下单`) => answer({ go: 'stop', message })
  const now = {
    order: t`这单会按现在的价成交，不是图上回放到的价。`,
    reverse: t`反手会按现在的价成交，不是图上回放到的价。`,
    close: t`平仓会按现在的价成交，不是图上回放到的价。`,
    protect: t`止盈止损会按现在的行情触发，不是图上回放到的价。`,
  }[kind]
  return (
    <ConsoleDialog
      open
      plain
      onOpenChange={(open) => {
        if (!open) stop()
      }}
      title={t`正在回放 ${time}`}
      description={now}
      width={440}
      className="kc-lt-dialog"
    >
      <div className="k-dlg-body kc-pb-confirm">
        <p aria-hidden="true">{now}</p>
        <ul className="kc-pb-plan" aria-label={t`这张单`}>
          <li className="kc-pb-plan-item">
            <span className="kc-pb-plan-main">{code}</span>
            <span className="kc-pb-plan-sub">{account}</span>
          </li>
        </ul>
        {openable && <p className="kc-lt-hint">{t`这段回放还没有开回放账户，先开一个才能照图上的价练。`}</p>}
      </div>
      <footer className="k-dlg-foot">
        <Button
          onClick={() => {
            backToLive(controller)
            stop(t`已回到实时，没有下单：看过现在的价再下`)
          }}
        >{t`回到实时`}</Button>
        {reduces && (
          <Button variant="danger" onClick={() => answer({ go: 'live' })}>
            {kind === 'close' ? t`仍按现价平仓` : t`仍按现在的行情挂`}
          </Button>
        )}
        {switchable && (
          <Button variant="primary" onClick={() => answer({ go: 'replay', account: usable.id })}>
            {t`用回放账户下`}
          </Button>
        )}
        {openable && (
          <Button
            variant="primary"
            onClick={() => {
              stop()
              controller.showPanel('replayTrading')
            }}
          >{t`开回放账户`}</Button>
        )}
      </footer>
    </ConsoleDialog>
  )
}
