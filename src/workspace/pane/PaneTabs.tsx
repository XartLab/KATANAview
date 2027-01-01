// SPDX-License-Identifier: AGPL-3.0-only
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Tabs,
  TabsList,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { markTone, mergeMarks, type TabMark } from '../../panels/kit/attention'
import { Led } from '../../ui/Led'
import { Tooltip } from '../../ui/Tooltip'
import { fitPaneTabs } from './pane-tabs'
import './pane-tabs.css'

// 格子里叠了几个面板时标题栏第一行的页签条（#2357，父规格 #2351 M-E）：页签独占一行，名字写全不截；放不下的收进「…」，当前页签始终可见。
// 规则同 KatanaUI 的 PanelTabs / WorkspaceTabs（pane-tabs.ts 的 fitPaneTabs）。页签自己的样子与键盘由 PaneFrame 画（renderTab），这里只管排：
// 量宽度用一排看不见的影子（名字走 ::before，不重复写进 DOM，读屏与文字查找都看不到），tablist 里只放排得下的页签。
// 每个页签带 data-index（它在格子里的序号）：tablist 里的次序不再等于格子里的次序，拖动、焦点按它认。

/** 「…N」按钮占的宽度：2026-11-27 实测写一位数字时按钮 30.3px 宽，加两边各 2 的缝是 34.3；一个格子最多 8 个页签，收起数只有一位。取 36。 */
const MORE_WIDTH = 36

export type PaneTabItem = {
  /** 页签上写的字。 */
  name: string
  /** 悬停提示与「…」菜单里的全名（带点灯说明）。 */
  full: string
  /** 这个页签记着、该点灯的事（占一截宽度）；没有是 null。 */
  mark: TabMark | null
}

export function PaneTabs({
  label,
  inline,
  toolsInRow,
  items,
  active,
  onSelect,
  renderTab,
}: {
  label: string
  /** 页签与工具条在同一行（use-stacked-head.ts 判过全放得下）：不收，全画。 */
  inline: boolean
  /** 同一行里有没有工具条：没有工具条的格子（未实装面板、tools 为空的面板，#2357 审查）页签自己也放不下，要按可用宽度收进「…」。 */
  toolsInRow: boolean
  items: readonly PaneTabItem[]
  active: number
  onSelect: (index: number) => void
  renderTab: (index: number) => ReactNode
}) {
  const { t } = useLingui()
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
  // 一行且同一行里有工具条：头部量过页签加工具放得下（use-stacked-head.ts），全画不收（#2138）。
  // 两行，或一行但没有工具条（未实装面板、tools 为空的面板，#2357 审查）：页签自己也可能放不下，按量出的可用宽度收进「…」，当前页签始终可见。
  const visible = inline && toolsInRow ? all : (shown ?? all).filter((index) => index < items.length)
  const folded = all.filter((index) => !visible.includes(index))

  // 收起的页签有事：「…N」点最重的那盏灯，悬停与读屏名字里写是哪个页签、什么事（#2291：后台页签有事要看得见）。
  const marks = folded.flatMap((index) => items[index].mark ?? [])
  const tone = markTone(mergeMarks(marks))
  const news = folded.flatMap((index) => (items[index].mark ? items[index].full : [])).join(t`、`)
  const count = folded.length
  const moreLabel = news ? t`更多页签（${count}）：${news}` : t`更多页签（${count}）`
  return (
    <Tabs
      bare
      value={String(active)}
      activationMode="manual"
      onValueChange={(value) => onSelect(Number(value))}
      ref={row}
      className={`kc-pane-tabrow${inline && !toolsInRow ? ' is-toolless' : ''}`}
    >
      <TabsList
        variant="line"
        className="kc-widget-tabs h-auto items-stretch justify-start gap-0 border-b-0"
        aria-label={label}
      >
        {visible.map((index) => renderTab(index))}
      </TabsList>
      {folded.length > 0 && (
        <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
          <Tooltip label={moreLabel} disabled={open}>
            {/* 写出收起了几个（「…3」）：不然看不出是「…」后面还有几个页签。 */}
            <DropdownMenuTrigger className="k-tool kc-tool-more kc-tabs-more" aria-label={moreLabel}>
              …{count}
              {tone && <Led small state={tone} label={news} />}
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
            {item.mark && (
              <span className="kc-widget-tab-mark">
                <i className="kc-widget-tab-ghost-dot" />
              </span>
            )}
            <span className="kc-widget-tab-label" data-text={item.name} />
            <span className="kc-widget-tab-close" />
          </span>
        ))}
      </span>
    </Tabs>
  )
}
