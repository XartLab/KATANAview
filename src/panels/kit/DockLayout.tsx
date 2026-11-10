// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { SettingsDock } from './SettingsDock'
import { SettingsProto, useSettingsProto } from './SettingsProto'
import { DOCK_WIDTH_DEFAULT, clampDockWidth, dockMode } from './settings-model'
import { restoreOpener } from './settings-opener'
import type { PanelContext } from './types'

// 面板的主体加设置栏的布局（#352）。主体始终是同一个节点（开关设置栏不重建它，图表不会重新初始化），栏开着时在右边另占一列、
// 主体相应变窄（图表区域跟着窄，不被盖住）。
//
// 栏宽默认 280px：OpenMarket 设置栏在 1517px 宽的截图里约 250px（占 16.5%，2026-10-17 量自它的截图，截图缩放比不详），
// 我们字号 12.5px、名称与控件要挤进一行，取 280；可拖左边缘在 240..480 之间调，宽度存在面板上（dockWidth）。
// 并排的条件：栏占掉之后，图表区域还剩 360px 以上。360px 是 Claude 定的：价格轴约 70px，剩下约 290px 的绘图区还能看四五十根柱；
// 再窄图就没法读了。不够时栏改成浮在图上的抽屉（同样的宽度、盖在右边、带阴影），Esc 与 × 照样关。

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
  // PROTOTYPE：?settings=A|B|C 时用设置大窗的原型替掉设置栏。
  const proto = useSettingsProto()
  const host = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLDivElement>(null)
  const [contentWidth, setContentWidth] = useState(0)
  // 拖动中看到的宽度（松手才存进面板）。
  const [live, setLive] = useState<number | null>(null)
  const saved = ctx.instance.dockWidth ?? DOCK_WIDTH_DEFAULT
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

  return (
    <div ref={host} className="kc-dockhost">
      <div ref={main} className="kc-dockhost-main" tabIndex={-1}>
        {children}
      </div>
      {open && proto && <SettingsProto ctx={ctx} panelName={panelName} variant={proto} />}
      {open && !proto && (
        <SettingsDock
          ctx={ctx}
          panelName={panelName}
          mode={dockMode(contentWidth, width)}
          width={width}
          onWidth={(next, final) => {
            if (!final) setLive(next)
            else {
              setLive(null)
              ctx.dispatch({ type: 'settingsWidth', width: clampDockWidth(next) })
            }
          }}
        />
      )}
    </div>
  )
}
