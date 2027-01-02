// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverAnchor, PopoverContent } from '@katana-ui/react'
import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SettingsDock } from './settings/SettingsDock'
import { DOCK_WIDTH_DEFAULT, clampDockWidth, dockMode } from './settings/settings-model'
import { restoreOpener } from './settings/settings-opener'
import type { PanelContext } from './types'

// 面板的主体加设置栏的布局（#352）。主体始终是同一个节点（开关设置栏不重建它，图表不会重新初始化），栏开着时在右边另占一列、
// 主体相应变窄（图表区域跟着窄，不被盖住）。
//
// 栏宽默认 360px：OpenMarket 设置栏在 1517px 宽的截图里约 250px（占 16.5%，2026-10-17 量自它的截图，截图缩放比不详），
// 我们字号 12.5px、名称与控件要挤进一行，内容区取 280；#1832 起左边多了 80px 的竖排页签栏，默认 280 + 80 = 360，
// 可拖左边缘在 320..480 之间调（最小 = 80 页签栏 + 原来内容区的最小宽 240），宽度存在面板上（dockWidth）。
// 并排的条件：栏占掉之后，图表区域还剩 360px 以上。360px 是 Claude 定的：价格轴约 70px，剩下约 290px 的绘图区还能看四五十根柱；
// 再窄图就没法读了。不够时栏改成浮在图上的抽屉（同样的宽度、盖在右边、带阴影），Esc 与 × 照样关。
// 后果：默认宽 360 加这 360，面板内容区不足 720 就变抽屉（#1832 之前默认 280，是 640）。

export function DockLayout({
  ctx,
  panelName,
  children,
}: {
  ctx: PanelContext
  /** 面板种类的名字（设置栏的标题没有自己的写法时用，例「自选列表设置」）。 */
  panelName: string
  children: ReactNode
}) {
  const open = ctx.settingsDock !== null
  const host = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLDivElement>(null)
  const [contentWidth, setContentWidth] = useState(0)
  // 拖动中看到的宽度（松手才存进面板）。
  const [live, setLive] = useState<number | null>(null)
  const saved = clampDockWidth(ctx.instance.dockWidth ?? DOCK_WIDTH_DEFAULT)
  const width = live ?? saved

  useEffect(() => {
    const element = host.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setContentWidth(Math.round(entry.contentRect.width)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // 开：焦点到栏里第一个控件；关：焦点回到打开它的入口（入口没了就落在主体上）。
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open && !wasOpen.current) {
      const dock = host.current?.querySelector<HTMLElement>('.kc-dock')
      const first =
        dock?.querySelector<HTMLElement>(
          '.kc-dock-content :is(input, button, select, textarea, [role="switch"], [role="checkbox"], [role="combobox"]):not(:disabled)',
        ) ?? dock?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      first?.focus({ preventScroll: true })
    } else if (!open && wasOpen.current) restoreOpener(main.current)
    wasOpen.current = open
  }, [open])

  const floating = ctx.spec.kind === 'chart' || ctx.spec.kind === 'watchlist'
  const settings = (floating || open) && (
    <SettingsDock
      ctx={ctx}
      panelName={panelName}
      mode={floating ? 'popover' : dockMode(contentWidth, width)}
      width={width}
      onWidth={(next, final) => {
        if (!final) setLive(next)
        else {
          setLive(null)
          ctx.dispatch({ type: 'settingsWidth', width: clampDockWidth(next) })
        }
      }}
    />
  )
  return (
    <div ref={host} className="kc-dockhost">
      <div ref={main} className="kc-dockhost-main" tabIndex={-1}>
        {children}
      </div>
      {floating ? <SettingsWindow ctx={ctx}>{settings}</SettingsWindow> : settings}
    </div>
  )
}

const WINDOW_HEIGHT = 612
const WINDOW_GAP = 16

const viewportHeight = (notify: () => void) => {
  window.addEventListener('resize', notify)
  return () => window.removeEventListener('resize', notify)
}

// 设置窗照 TradingView：开在屏幕正中，拖标题栏能挪开，底下的图一直看得见、改动当场生效。
// 用 KatanaUI 弹层，焦点、Esc、点外面关闭和退场动画都归组件库；锚点就是屏幕中心。
function SettingsWindow({ ctx, children }: { ctx: PanelContext; children: ReactNode }) {
  const open = ctx.settingsDock !== null
  const area = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointer: number; x: number; y: number } | null>(null)
  const screen = useSyncExternalStore(
    viewportHeight,
    () => window.innerHeight,
    () => 900,
  )
  const height = Math.min(WINDOW_HEIGHT, screen - WINDOW_GAP * 2)
  const wide = (ctx.spec.tabs?.length ?? 0) > 1

  const grab = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target as Element
    if (event.button !== 0 || !target.closest('.kc-dock-head') || target.closest('button, a, input, [role="menu"]'))
      return
    const style = event.currentTarget.style
    drag.current = {
      pointer: event.pointerId,
      x: event.clientX - (parseFloat(style.marginLeft) || 0),
      y: event.clientY - (parseFloat(style.marginTop) || 0),
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const from = drag.current
    if (from?.pointer !== event.pointerId) return
    const node = event.currentTarget
    const box = node.getBoundingClientRect()
    const left = parseFloat(node.style.marginLeft) || 0
    const top = parseFloat(node.style.marginTop) || 0
    // 标题栏始终留在屏幕里，拖不丢。
    const x = Math.max(left - box.left, Math.min(left + window.innerWidth - box.right, event.clientX - from.x))
    const y = Math.max(top - box.top, Math.min(top + window.innerHeight - box.top - 48, event.clientY - from.y))
    node.style.marginLeft = `${x}px`
    node.style.marginTop = `${y}px`
  }
  const drop = () => {
    drag.current = null
  }

  return (
    <Popover
      open={open}
      closeOnScroll={false}
      onOpenChange={(open) => {
        if (!open) ctx.dispatch({ type: 'settings', target: null })
      }}
    >
      <span ref={area} hidden />
      {createPortal(
        <PopoverAnchor aria-hidden style={{ position: 'fixed', left: '50vw', top: '50vh', pointerEvents: 'none' }} />,
        document.body,
      )}
      <PopoverContent
        hideWhenDetached={false}
        side="bottom"
        align="center"
        sideOffset={-height / 2}
        aria-label={ctx.spec.settingsHeading?.(ctx) ?? ctx.instance.id}
        appearance={{ material: 'window' }}
        className="p-0 overflow-hidden kc-settings-window"
        style={{
          width: `min(${wide ? 750 : 480}px, calc(100vw - ${WINDOW_GAP * 2}px))`,
          maxWidth: 'none',
          height,
          maxHeight: 'none',
        }}
        onPointerDown={grab}
        onPointerMove={move}
        onPointerUp={drop}
        onPointerCancel={drop}
        onLostPointerCapture={drop}
        onInteractOutside={(event) => {
          // 同一面板的设置按钮由 click 切换，避免按下时关闭、松开又重开。
          const toggle = event.target instanceof Element && event.target.closest('[data-tool="settings"] button')
          if (toggle && area.current?.closest('.k-panel')?.contains(toggle)) event.preventDefault()
        }}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}
