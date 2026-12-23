// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@katana-ui/react'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState } from 'react'
import { BTC_PERP } from '@katanaview/ledger/testing'
import { PaperQuantityContext } from '../../src/panels/kit/order/last-qty'
import { panelName } from '../../src/panels/registry'
import { buttonClass } from '../../src/ui/Button'
import { TradeDesk } from '../../src/shell/TradeDesk'
import { WorkspaceCanvas } from '../../src/workspace/pane/WorkspaceCanvas'
import { DockBook } from '../../src/shell/workspace/DockBook'
import { DockSync } from '../../src/shell/workspace/DockSync'
import { applyDockLayout } from './dock-layout'
import { saveDock } from './dock-memory'
import { JourneyPicker, JourneyPrices } from './JourneyWatch'
import type { JourneySession } from './journey-session'


const button = buttonClass({ variant: 'ghost', size: 'sm' })
export function DockDesk({ session }: { session: JourneySession }) {
  const { controller, book, quantity } = session
  const ws = useSelector(controller.store, (s) => s.workspace.activeWorkspaceId)
  const [picker, setPicker] = useState('')
  const [notice, setNotice] = useState('')
  const workspace = useSelector(controller.store, (s) => s.workspace.workspaces.find((w) => w.id === ws)!)
  const { panes, focusedPaneId } = workspace.layout
  useEffect(() => setNotice(''), [workspace.layout])
  const widgets = panes.flatMap((p) => p.widgets)
  const focused = panes.find((p) => p.id === focusedPaneId)
  const active = focused?.widgets[focused.activeWidgetIndex]
  const target =
    widgets.find((w) => w.id === picker) ??
    (active?.symbol ? active : (widgets.find((w) => w.kind === 'chart') ?? widgets.find((w) => w.symbol)))
  const symbol = target?.symbol || BTC_PERP.ref
  function select(symbol: string) {
    if (target) controller.panelAction(target.id, { type: 'symbol', symbol })
    setPicker('')
  }
  function save() {
    try {
      saveDock(controller.store.state.workspace)
      setNotice('本页布局已保存')
    } catch {
      setNotice('保存失败')
    }
  }
  return (
    <PaperQuantityContext value={quantity}>
      <JourneyPrices book={book}>
        <div className="journey kc-dock-board">
          <header
            className="journey-header"
            style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '4px 8px', flexShrink: 0 }}
          >
            <strong>KATANA</strong>
            {ws !== session.ws && (
              <button className={button} onClick={() => controller.activateWorkspace(session.ws)}>
                返回主工作区
              </button>
            )}
            <button className={button} disabled={!target} onClick={() => setPicker(target!.id)}>
              {symbol.split(':').pop()} ▾
            </button>
            <span style={{ flex: 1 }} role="status">
              {notice || '模拟交易'}
            </span>
            <DockBook controller={controller} ws={ws} />
            <DockSync controller={controller} ws={ws} />
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger className={button}>＋ 面板</DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {(['chart', 'orderBook', 'dom', 'bookDelta', 'orderTicket', 'accounts', 'watchlist'] as const).map(
                  (kind) => (
                    <DropdownMenuItem
                      key={kind}
                      onSelect={() => {
                        const id = controller.addWidget(ws, focusedPaneId, kind)
                        if (id && kind !== 'accounts') {
                          controller.panelAction(id, { type: 'symbol', symbol })
                          if (target?.group) controller.panelAction(id, { type: 'group', group: target.group })
                        }
                      }}
                    >
                      {panelName(kind)}
                    </DropdownMenuItem>
                  ),
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <button className={button} onClick={() => controller.undoLayout(ws)}>
              撤销
            </button>
            <button className={button} onClick={() => controller.redoLayout(ws)}>
              重做
            </button>
            <button className={button} onClick={save}>
              保存布局
            </button>
            <button className={button} onClick={() => applyDockLayout(controller, ws, symbol)}>
              恢复默认
            </button>
          </header>
          <TradeDesk workspace={workspace} controller={controller}>
            {(hidden) => (
              <WorkspaceCanvas
                embedded
                tradingDesk
                hiddenPane={hidden}
                workspace={workspace}
                controller={controller}
                onOpenWorkspace={(id) => controller.activateWorkspace(id)}
                openDialog={(d) => {
                  if (d.type === 'instruments') setPicker(d.widgetId ?? target?.id ?? 'pick')
                  else setNotice('白板暂未接入此对话框')
                }}
              />
            )}
          </TradeDesk>
          {picker && <JourneyPicker symbol={symbol} onSelect={select} onClose={() => setPicker('')} />}
        </div>
      </JourneyPrices>
    </PaperQuantityContext>
  )
}
