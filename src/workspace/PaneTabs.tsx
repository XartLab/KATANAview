// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@katana-ui/react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Tooltip } from '../ui/Tooltip'
import { fitPaneTabs } from './pane-tabs'

// 格子里叠了几个面板时标题栏第一行的页签条（#2357，父规格 #2351 M-E）：页签独占一行，名字写全不截；放不下的收进「…」，当前页签始终可见。
// 规则同 KatanaUI 的 PanelTabs / WorkspaceTabs（pane-tabs.ts 的 fitPaneTabs）。页签自己的样子与键盘由 PaneFrame 画（renderTab），这里只管排：
// 量宽度用一排看不见的影子（名字走 ::before，不重复写进 DOM，读屏与文字查找都看不到），tablist 里只放排得下的页签。
// 每个页签带 data-index（它在格子里的序号）：tablist 里的次序不再等于格子里的次序，拖动、焦点按它认。

/** 「…」按钮占的宽度：24 的按钮加两边各 2 的缝。 */
const MORE_WIDTH = 28

export type PaneTabItem = {
  /** 页签上写的字。 */
  name: string
  /** 悬停提示与「…」菜单里的全名（带点灯说明）。 */
  full: string
  /** 页签上有灯（占一截宽度）。 */
  marked: boolean
}

export function PaneTabs({
  label,
  moreLabel,
  items,
  active,
  onSelect,
  renderTab,
}: {
  label: string
  moreLabel: string
  items: readonly PaneTabItem[]
  active: number
  onSelect: (index: number) => void
  renderTab: (index: number) => ReactNode
}) {
  const row = useRef<HTMLDivElement>(null)
  // null = 还没量过，全画（服务端渲染与首帧）。
  const [shown, setShown] = useState<readonly number[] | null>(null)
  const [open, setOpen] = useState(false)

  const fit = () => {
    const box = row.current
    if (!box) return
    const widths = Array.from(box.querySelectorAll<HTMLElement>('[data-ghost]'), (ghost) => ghost.offsetWidth)
    const next = fitPaneTabs(widths, active, box.clientWidth, MORE_WIDTH)
    setShown((prev) => (prev && prev.join(',') === next.join(',') ? prev : next))
  }
  const latestFit = useRef(fit)
  useLayoutEffect(() => {
    latestFit.current = fit
    fit()
  })
  useLayoutEffect(() => {
    const box = row.current
    if (!box) return
    const run = () => latestFit.current()
    const observer = new ResizeObserver(run)
    observer.observe(box)
    document.fonts?.addEventListener?.('loadingdone', run)
    return () => {
      observer.disconnect()
      document.fonts?.removeEventListener?.('loadingdone', run)
    }
  }, [])

  const all = items.map((_, index) => index)
  const visible = (shown ?? all).filter((index) => index < items.length)
  const folded = all.filter((index) => !visible.includes(index))

  return (
    <div ref={row} className="kc-pane-tabrow">
      <div role="tablist" className="kc-widget-tabs" aria-label={label}>
        {visible.map((index) => renderTab(index))}
      </div>
      {folded.length > 0 && (
        <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
          <Tooltip label={moreLabel} disabled={open}>
            <DropdownMenuTrigger className="k-tool kc-tool-more kc-tabs-more" aria-label={moreLabel}>
              …
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent side="bottom" align="start" sideOffset={2} aria-label={moreLabel}>
            {folded.map((index) => (
              <DropdownMenuItem key={index} onSelect={() => onSelect(index)}>
                {items[index].full}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <span className="kc-widget-tabs-ghost" aria-hidden="true">
        {items.map((item, index) => (
          <span key={index} data-ghost className="kc-widget-tab kc-widget-tab-ghost">
            {item.marked && (
              <span className="kc-widget-tab-mark">
                <i className="kc-widget-tab-ghost-dot" />
              </span>
            )}
            <span className="kc-widget-tab-label" data-text={item.name} />
            <span className="kc-widget-tab-close" />
          </span>
        ))}
      </span>
    </div>
  )
}
