import { Menu } from '@base-ui/react/menu'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { orderedTools } from './config'
import { MenuEntries } from './MenuEntries'
import { SEP_WIDTH, foldTools, overflowEntries, separatorIds } from './toolbar-fit'
import type { MenuEntry, PanelContext, ToolSpec } from './types'

// 面板头工具条照 ATAS X 图表头：左组（品种、周期、绘图、指标……）+ 右组（比例、截图、设置……），
// 各自带一个 ⋮。宽度不够时按常用程度把工具收进各自那一侧的 ⋮（ToolSpec.fold，不写的面板同档，从尾巴往前收）。
// 工具按用途分组（ToolSpec.cluster），组间一道分隔线。隐藏 / 排序来自面板配置，可在设置的「工具条」页改。

const MORE_WIDTH = 24
const FALLBACK_WIDTH = 28

export function PanelToolbar({ ctx }: { ctx: PanelContext }) {
  const visible = orderedTools(ctx.spec.tools ?? [], ctx.instance.config.toolbar)
    .filter((entry) => !entry.hidden)
    .map((entry) => entry.tool)
  const left = visible.filter((tool) => tool.side === 'left')
  const right = visible.filter((tool) => tool.side === 'right')
  const ref = useRef<HTMLDivElement>(null)
  const widths = useRef(new Map<string, number>())
  // 收起来的工具 id（逗号连起来，好比较）。
  const [foldedKey, setFoldedKey] = useState('')
  const folded = new Set(foldedKey ? foldedKey.split(',') : [])
  const measureRef = useRef(() => {})

  // 每次渲染后重算（工具增删、改名都会改变宽度），尺寸变化、内容变化（行情块来了数据）时也重算。
  // 量法用这一次渲染的工具，在提交之后换上，不在渲染里写 ref。收起来的工具只是藏起来不拆掉，所以也量得到。
  useLayoutEffect(() => {
    measureRef.current = () => {
      const element = ref.current
      if (!element) return
      element.querySelectorAll<HTMLElement>('[data-tool]').forEach((node) => {
        // 没有内容的工具（还没有数据）宽度是 0，不占位；分隔线的宽另算，量的时候扣掉。
        const own = node.offsetWidth - (node.dataset.sep === undefined ? 0 : SEP_WIDTH)
        widths.current.set(node.dataset.tool!, node.offsetWidth === 0 ? 0 : own + 2)
      })
      const all = [...left, ...right]
      const starts = separatorIds(all, new Set())
      const width = (tool: ToolSpec) => {
        const base = widths.current.get(tool.id) ?? FALLBACK_WIDTH
        return base === 0 ? 0 : base + (starts.has(tool.id) ? SEP_WIDTH : 0)
      }
      const next = [...foldTools(all, width, element.clientWidth - 2 * MORE_WIDTH)].sort().join(',')
      setFoldedKey((current) => (current === next ? current : next))
    }
    measureRef.current()
  })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(() => measureRef.current())
    observer.observe(element)
    // 行情块有了数据（或没了）宽度才变，工具条本身没变大小，ResizeObserver 不会来。
    const mutations = new MutationObserver(() => measureRef.current())
    mutations.observe(element, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      mutations.disconnect()
    }
  }, [])

  const group = (tools: readonly ToolSpec[], side: 'left' | 'right') => {
    const separators = separatorIds(tools, folded)
    const overflow = overflowEntries(
      ctx,
      tools.filter((tool) => folded.has(tool.id)),
    )
    const extra: MenuEntry[] =
      side === 'left'
        ? [{ type: 'item', label: '自定义工具条…', onSelect: () => ctx.openSettings('toolbar') }]
        : [{ type: 'item', label: '设置…', onSelect: () => ctx.openSettings() }]
    const entries: MenuEntry[] = [...overflow, ...(overflow.length ? [{ type: 'separator' } as const] : []), ...extra]
    return (
      <div className={`kc-toolbar-group is-${side}`}>
        {tools.map((tool) => (
          <span
            key={tool.id}
            data-tool={tool.id}
            data-sep={separators.has(tool.id) ? '' : undefined}
            className={`kc-tool-slot${folded.has(tool.id) ? ' is-folded' : ''}`}
          >
            {tool.render(ctx)}
          </span>
        ))}
        <MoreMenu label={side === 'left' ? '更多工具' : '更多视图工具'} entries={entries} />
      </div>
    )
  }

  return (
    <div ref={ref} className="kc-toolbar" role="toolbar" aria-label="面板工具条">
      {group(left, 'left')}
      {group(right, 'right')}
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
