// SPDX-License-Identifier: AGPL-3.0-only
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Rows2 } from 'lucide-react'
import { Fragment, useState } from 'react'
import { buttonClass } from '../../ui/Button'
import { iconButtonClass } from '../../ui/IconButton'
import { Tooltip } from '../../ui/Tooltip'
import type { ConsoleController } from '../store'
import { bookTarget, dockBookView } from './dock-book'

export function DockBook({ controller, ws, bookId }: { controller: ConsoleController; ws: string; bookId?: string }) {
  const { t } = useLingui()
  const layout = useSelector(controller.store, (s) => s.workspace.workspaces.find((w) => w.id === ws)?.layout)
  const [notice, setNotice] = useState('')
  const target = layout && bookTarget(layout, bookId)
  if (!target) return null
  const { pane, source } = target
  const title = bookId ? t`拆分当前盘口` : t`拆分盘口`
  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(open) => {
        if (open) setNotice('')
      }}
    >
      <Tooltip label={title}>
        <DropdownMenuTrigger
          aria-label={title}
          className={bookId ? iconButtonClass() : buttonClass({ variant: 'ghost', size: 'sm' })}
        >
          <Rows2 size={14} />
          {!bookId && <span className="kc-dock-caption">{title}</span>}
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" aria-label={title}>
        {(['dom', 'bookDelta'] as const).map((kind) => {
          const label = kind === 'dom' ? 'DOM' : 'Delta'
          const existing = target.existing(kind)
          if (source.extraVenues && !existing)
            return (
              <DropdownMenuItem key={kind} disabled>
                {label} · {t`请先切换到单一市场`}
              </DropdownMenuItem>
            )
          const zones = [
            ['bottom', t`拆到下方`],
            ['top', t`拆到上方`],
            ['left', t`拆到左侧`],
            ['right', t`拆到右侧`],
            ['center', !existing ? t`添加为页签` : existing.pane === pane ? t`切换到页签` : t`并回订单簿`],
          ] as const
          return (
            <Fragment key={kind}>
              {kind === 'bookDelta' && <DropdownMenuSeparator />}
              {zones.map(([zone, name]) => (
                <DropdownMenuItem
                  key={zone}
                  onSelect={(event) => {
                    // 浮窗中的按钮也要量主工作区的落点。
                    const frame = document.querySelector<HTMLElement>('[data-pane-id="' + CSS.escape(pane.id) + '"]')
                    const size = { width: frame?.clientWidth ?? 0, height: frame?.clientHeight ?? 0 }
                    if (dockBookView(controller, ws, target, kind, zone, size)) return
                    event.preventDefault()
                    setNotice(zone === 'center' ? t`无法并入，请腾出页签位置` : t`空间不足，请选择其他方向或页签`)
                  }}
                >
                  {label} · {name}
                </DropdownMenuItem>
              ))}
            </Fragment>
          )
        })}
        {notice && <div role="status">{notice}</div>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
