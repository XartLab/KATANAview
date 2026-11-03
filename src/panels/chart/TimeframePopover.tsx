// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Popover } from '@base-ui/react/popover'
import { useRef, useState, type ReactNode } from 'react'
import type { PanelContext } from '../kit/types'
import { TimeframePanel } from './TimeframePanel'

// 周期面板（TimeframePanel）的弹层外壳：工具条的周期按钮和图例上的周期共用这一份，面板里的行为（选中、收藏、自定义）完全一样。
// 触发件由调用方给（按钮的样子、名字），弹层锚在触发件上。打开时焦点落在当前周期那一行，↑ ↓ 从那里走；
// Esc 或选了一行关上后，焦点回到触发件。

export function TimeframePopover({
  ctx,
  className,
  label,
  title,
  children,
}: {
  ctx: PanelContext
  className: string
  /** 触发件的无障碍名字。 */
  label: string
  title: string
  children: ReactNode
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const popupRef = useRef<HTMLDivElement>(null)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className={className} aria-label={label} title={title}>
        {children}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={2}>
          <Popover.Popup
            ref={popupRef}
            className="k-pop kc-tf"
            aria-label={t`时间框架`}
            initialFocus={() => popupRef.current?.querySelector<HTMLElement>('[aria-current="true"]') ?? true}
          >
            <TimeframePanel
              ctx={ctx}
              onPicked={() => setOpen(false)}
              onAdd={() => {
                setOpen(false)
                ctx.openPanelDialog('customInterval')
              }}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
