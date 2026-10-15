import { Popover } from '@base-ui/react/popover'
import { useRef, useState } from 'react'
import type { PanelContext } from '../kit/types'
import { timeframeLabel } from './shared'
import { TimeframePanel } from './TimeframePanel'

// 工具条上的周期按钮：点开是周期面板（TimeframePanel）。打开时焦点落在当前周期那一行，↑ ↓ 从那里走。

export function TimeframeTool({ ctx }: { ctx: PanelContext }) {
  const [open, setOpen] = useState(false)
  const popupRef = useRef<HTMLDivElement>(null)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className="kc-tool kc-tool-text"
        aria-label={`时间框架：${timeframeLabel(ctx)}`}
        title="时间框架（Alt+1–0 切到收藏，图上直接敲数字改周期）"
      >
        {timeframeLabel(ctx)}
        <span className="kc-caret" aria-hidden="true">
          ▾
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={2}>
          <Popover.Popup
            ref={popupRef}
            className="k-pop kc-tf"
            aria-label="时间框架"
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
