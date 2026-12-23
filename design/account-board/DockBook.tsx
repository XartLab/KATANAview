// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@katana-ui/react'
import { useSelector } from '@tanstack/react-store'
import { useRef, useState } from 'react'
import { resolveSettings } from '../../src/panels/kit/config'
import { specFor } from '../../src/panels/registry'
import { buttonClass } from '../../src/ui/Button'
import type { ConsoleController } from '../../src/workspace/store'

export function DockBook({ controller, ws }: { controller: ConsoleController; ws: string }) {
  const layout = useSelector(controller.store, (s) => s.workspace.workspaces.find((w) => w.id === ws)?.layout)
  const trigger = useRef<HTMLButtonElement>(null)
  const [notice, setNotice] = useState('')
  const tabs = layout?.panes.flatMap((pane) => pane.widgets.map((widget, index) => ({ pane, widget, index }))) ?? []
  const books = tabs.filter((t) => t.widget.kind === 'orderBook')
  const target = books.find((t) => t.pane.id === layout?.focusedPaneId) ?? books[0]
  if (!target) return null
  const { pane, widget: book, index } = target
  const source = resolveSettings(specFor('orderBook'), book.config.settings)
  const aggregate = Boolean(source.extraVenues)
  return (
    <>
      <DropdownMenu
        modal={false}
        onOpenChange={(open) => {
          if (open) setNotice('')
        }}
      >
        <DropdownMenuTrigger ref={trigger} className={buttonClass({ variant: 'ghost', size: 'sm' })}>
          拆分盘口
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label="拆分盘口">
          {(['dom', 'bookDelta'] as const).map((kind) => {
            const label = kind === 'dom' ? 'DOM' : 'Delta'
            const existing = tabs.find(
              (t) =>
                t.widget.kind === kind &&
                t.widget.group === book.group &&
                (book.group !== null || t.widget.symbol === book.symbol),
            )
            const merge = existing && existing.pane.id !== pane.id
            function dock(zone: 'center' | 'bottom') {
              const frame = trigger.current
                ?.closest('.kc-app')
                ?.querySelector<HTMLElement>('[data-pane-id="' + CSS.escape(pane.id) + '"]')
              const options = frame ? { size: { width: frame.clientWidth, height: frame.clientHeight } } : undefined
              if (existing) {
                if (!controller.movePanel(existing.widget.id, pane.id, zone, options).ok)
                  setNotice('空间不足，请拖动页签选择停靠位置')
                return
              }
              // 与 book-views.ts 的组合规则一致，DOM 仅共享数量单位与聚合档位。
              const settings = Object.fromEntries(
                specFor(kind)
                  .fields.filter((f) => !f.pref)
                  .map(({ key }) => [
                    key,
                    source[kind === 'dom' && key !== 'units' && key !== 'grouping' ? 'dom_' + key : key],
                  ])
                  .filter(([, value]) => value !== undefined),
              )
              controller.selectWidgetTab(ws, pane.id, index)
              const id = controller.dropNewWidget(ws, pane.id, zone, kind, settings, options)
              if (!id) {
                setNotice('无法拆分，请尝试添加为页签')
                return
              }
              if (!book.group && book.symbol) controller.panelAction(id, { type: 'symbol', symbol: book.symbol })
              if (source.view === (kind === 'dom' ? 'dom' : 'delta'))
                controller.panelAction(book.id, { type: 'set', key: 'view', value: 'book' })
            }
            if (aggregate && !existing)
              return (
                <DropdownMenuItem key={kind} disabled>
                  {label} · 请先切换到单一市场
                </DropdownMenuItem>
              )
            return (
              <div key={kind}>
                <DropdownMenuItem onSelect={() => dock(merge ? 'center' : 'bottom')}>
                  {label} · {merge ? '并回订单簿' : '拆到下方'}
                </DropdownMenuItem>
                {!existing && <DropdownMenuItem onSelect={() => dock('center')}>{label} · 添加为页签</DropdownMenuItem>}
              </div>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {notice && <span role="status">{notice}</span>}
    </>
  )
}
