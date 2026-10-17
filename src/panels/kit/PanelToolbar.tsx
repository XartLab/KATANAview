// SPDX-License-Identifier: AGPL-3.0-only
import { Menu } from '@base-ui/react/menu'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { orderedTools } from './config'
import { MenuEntries } from './MenuEntries'
import type { MenuEntry, PanelContext, ToolSpec } from './types'

// 面板头工具条照 ATAS X 图表头：左组（品种、周期、绘图、指标……）+ 右组（比例、截图、设置……），
// 各自带一个 ⋮。宽度不够时右组先收进 ⋮，再收左组。隐藏 / 排序来自面板配置，可在设置的「工具条」页改。

const MORE_WIDTH = 24
const FALLBACK_WIDTH = 28

function fitCount(tools: readonly ToolSpec[], width: (tool: ToolSpec) => number, budget: number): number {
  let used = 0
  for (let index = 0; index < tools.length; index++) {
    used += width(tools[index])
    if (used > budget) return index
  }
  return tools.length
}

export function PanelToolbar({ ctx }: { ctx: PanelContext }) {
  const visible = orderedTools(ctx.spec.tools ?? [], ctx.instance.config.toolbar)
    .filter((entry) => !entry.hidden)
    .map((entry) => entry.tool)
  const left = visible.filter((tool) => tool.side === 'left')
  const right = visible.filter((tool) => tool.side === 'right')
  const ref = useRef<HTMLDivElement>(null)
  const widths = useRef(new Map<string, number>())
  const [fit, setFit] = useState({ left: left.length, right: right.length })
  const measureRef = useRef(() => {})

  // 每次渲染后重算（工具增删、改名都会改变宽度），尺寸变化时也重算。量法用这一次渲染的工具，在提交之后换上，不在渲染里写 ref。
  useLayoutEffect(() => {
    measureRef.current = () => {
      const element = ref.current
      if (!element) return
      element.querySelectorAll<HTMLElement>('[data-tool]').forEach((node) => {
        if (!node.hidden && node.offsetWidth > 0) widths.current.set(node.dataset.tool!, node.offsetWidth + 2)
      })
      const width = (tool: ToolSpec) => widths.current.get(tool.id) ?? FALLBACK_WIDTH
      const total = (tools: readonly ToolSpec[]) => tools.reduce((sum, tool) => sum + width(tool), 0)
      const available = element.clientWidth - 2 * MORE_WIDTH
      let next: { left: number; right: number }
      if (total(left) + total(right) <= available) next = { left: left.length, right: right.length }
      else if (total(left) <= available)
        next = { left: left.length, right: fitCount(right, width, available - total(left)) }
      else next = { left: fitCount(left, width, available), right: 0 }
      setFit((current) => (current.left === next.left && current.right === next.right ? current : next))
    }
    measureRef.current()
  })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(() => measureRef.current())
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const group = (tools: readonly ToolSpec[], count: number, side: 'left' | 'right') => {
    const overflow = tools.slice(count)
    const extra: MenuEntry[] =
      side === 'left'
        ? [{ type: 'item', label: '自定义工具条…', onSelect: () => ctx.openSettings('toolbar') }]
        : [{ type: 'item', label: '设置…', onSelect: () => ctx.openSettings() }]
    const entries: MenuEntry[] = [
      ...overflow.map((tool) => tool.menu(ctx)),
      ...(overflow.length ? [{ type: 'separator' } as const] : []),
      ...extra,
    ]
    return (
      <div className={`kc-toolbar-group is-${side}`}>
        {tools.map((tool, index) => (
          <span key={tool.id} data-tool={tool.id} className="kc-tool-slot" hidden={index >= count}>
            {tool.render(ctx)}
          </span>
        ))}
        <MoreMenu label={side === 'left' ? '更多工具' : '更多视图工具'} entries={entries} />
      </div>
    )
  }

  return (
    <div ref={ref} className="kc-toolbar" role="toolbar" aria-label="面板工具条">
      {group(left, fit.left, 'left')}
      {group(right, fit.right, 'right')}
    </div>
  )
}

function MoreMenu({ label, entries }: { label: string; entries: readonly MenuEntry[] }) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className="kc-tool kc-tool-more" aria-label={label} title={label}>
        ⋮
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="kc-menu-positioner" side="bottom" align="end" sideOffset={2}>
          <Menu.Popup className="k-pop" aria-label={label}>
            <MenuEntries entries={entries} />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** 工具条上的普通按钮（图标或文字）。pressed 用于开关类工具（绘制对象、交易面板、DOM Trader）。 */
export function ToolButton({
  label,
  onClick,
  pressed,
  disabled,
  children,
  title,
}: {
  label: string
  onClick: () => void
  pressed?: boolean
  disabled?: boolean
  title?: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={`kc-tool${pressed ? ' is-on' : ''}`}
      aria-label={label}
      title={title ?? label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
