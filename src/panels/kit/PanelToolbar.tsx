// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Menu } from '@base-ui/react/menu'
import { ChevronsRight } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { HotkeyId } from '../../hotkeys/hotkey-table'
import { Tooltip } from '../../ui/Tooltip'
import { useRovingToolbar } from '../../ui/use-roving-toolbar'
import { orderedTools, toolbarOf } from './config'
import { MenuEntries } from './MenuEntries'
import { watchToolbar, type ToolbarWatch } from './toolbar-watch'
import { SEP_WIDTH, foldTools, overflowEntries, separatorIds } from './toolbar-fit'
import type { MenuEntry, PanelContext, ToolSpec } from './types'

// 面板头工具条照 ATAS X 图表头：左组（品种、周期、绘图、指标……）+ 右组（比例、截图、设置……）。
// 宽度不够时按常用程度把工具收进「»」（ToolSpec.fold，不写的面板同档，从尾巴往前收）；一条工具条只有一个「»」，放在右组最前面（⋮ 的左边），
// 菜单里左右两组收起来的工具按工具条的顺序排。「»」只在真有东西收起时才出现，跟面板自己的「⋮」菜单（设置、自定义工具条，永远在最右）分开：
// 两个都写成 ⋮ 会让人分不清，左右各一个「»」又让人以为是两个入口（#352 评审）。
// 工具按用途分组（ToolSpec.cluster），组间一道分隔线。隐藏 / 排序来自面板配置，可在设置的「工具条」页改，在工具条上右键也能打开。

const MORE_WIDTH = 24
const FALLBACK_WIDTH = 28

export function PanelToolbar({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  // 面板自己的 ⋮ 菜单：设置与自定义工具条（原来跟「收起的工具」混在一个 ⋮ 里）。
  // 从工具条上收起（隐藏）的工具在这里照旧能用：功能不因为不占工具条位置就没了（#1744，自选默认收起热门榜与筛选）。
  const hiddenEntries = orderedTools(ctx.spec.tools ?? [], toolbarOf(ctx.spec, ctx.instance.config.toolbar))
    .filter((entry) => entry.hidden && entry.tool.available?.(ctx) !== false && entry.tool.menu)
    .map((entry) => entry.tool.menu!(ctx))
  const panelEntries: MenuEntry[] = [
    ...hiddenEntries,
    ...(hiddenEntries.length > 0 ? [{ type: 'separator' } as const] : []),
    { type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() },
    { type: 'item', label: t`自定义工具条…`, onSelect: () => ctx.openSettings('toolbar') },
  ]
  const visible = orderedTools(ctx.spec.tools ?? [], toolbarOf(ctx.spec, ctx.instance.config.toolbar))
    .filter((entry) => !entry.hidden && entry.tool.available?.(ctx) !== false)
    .map((entry) => entry.tool)
  const left = visible.filter((tool) => tool.side === 'left')
  const right = visible.filter((tool) => tool.side === 'right')
  const ref = useRef<HTMLDivElement>(null)
  const roving = useRovingToolbar(ref)
  const widths = useRef(new Map<string, number>())
  // 收起来的工具 id（逗号连起来，好比较）。
  const [foldedKey, setFoldedKey] = useState('')
  const folded = new Set(foldedKey ? foldedKey.split(',') : [])
  const measureRef = useRef(() => {})
  const watchRef = useRef<ToolbarWatch | undefined>(undefined)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const watch = watchToolbar(element, () => measureRef.current())
    watchRef.current = watch
    return () => {
      watch.stop()
      watchRef.current = undefined
    }
  }, [])

  // 每次渲染后重算（工具增删、改名都会改变宽度），容器或工具槽的尺寸变了（toolbar-watch.ts）也重算。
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
      // 面板的 ⋮ 永远占一格；有东西收起时再多占一格「»」，占了以后可能又要多收，所以算到稳定为止（最多两轮：占的格数只增不减）。
      let chevrons = 0
      let next = new Set<string>()
      for (let round = 0; round < 2; round++) {
        next = foldTools(all, width, element.clientWidth - MORE_WIDTH * (1 + chevrons))
        const needed = all.some((tool) => next.has(tool.id) && tool.menu) ? 1 : 0
        if (needed === chevrons) break
        chevrons = needed
      }
      const key = [...next].sort().join(',')
      setFoldedKey((current) => (current === key ? current : key))
    }
    measureRef.current()
    // 行情块有了数据（或没了）、读数变宽，是工具槽自己的尺寸变了，工具条本身没变大小：槽也盯着。
    watchRef.current?.track([...(ref.current?.querySelectorAll('[data-tool]') ?? [])])
  })

  // 一条工具条一个「»」：左右两组收起来的工具按显示顺序排在一个菜单里。
  const overflow = overflowEntries(
    ctx,
    [...left, ...right].filter((tool) => folded.has(tool.id)),
  )
  const group = (tools: readonly ToolSpec[], side: 'left' | 'right') => {
    const separators = separatorIds(tools, folded)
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
        {side === 'right' && overflow.length > 0 && (
          <MoreMenu label={t`更多工具`} entries={overflow} className="kc-tool-overflow">
            <ChevronsRight aria-hidden="true" />
          </MoreMenu>
        )}
        {side === 'right' && (
          <MoreMenu label={t`面板菜单`} entries={panelEntries}>
            ⋮
          </MoreMenu>
        )}
      </div>
    )
  }

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={<div ref={ref} />}
        className="kc-toolbar"
        role="toolbar"
        aria-label={t`面板工具条`}
        // 头部整条有自己的窗口菜单（重命名、克隆……）；在工具条上右键是工具条的菜单，不再往上冒。
        onContextMenu={(event) => event.stopPropagation()}
        onKeyDown={roving.onKeyDown}
      >
        {group(left, 'left')}
        {group(right, 'right')}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="kc-menu-positioner">
          <ContextMenu.Popup className="k-pop" aria-label={t`工具条菜单`}>
            <ContextMenu.Item className="k-pop-item" onClick={() => ctx.openSettings('toolbar')}>
              {t`自定义工具条…`}
            </ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

function MoreMenu({
  label,
  entries,
  className,
  children,
}: {
  label: string
  entries: readonly MenuEntry[]
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <Menu.Root modal={false} open={open} onOpenChange={setOpen}>
      <Tooltip label={label} disabled={open}>
        <Menu.Trigger className={`kc-tool kc-tool-more${className ? ` ${className}` : ''}`} aria-label={label}>
          {children}
        </Menu.Trigger>
      </Tooltip>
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

/**
 * 工具条上的普通按钮（图标或文字）。pressed 用于开关类工具（绘制对象、交易面板）。
 * 悬停出提示（#720）：title 给了用它（比名字多一句说明），否则用 label；hotkey 给了带上快捷键。
 */
export function ToolButton({
  label,
  onClick,
  pressed,
  disabled,
  children,
  title,
  hotkey,
}: {
  label: string
  onClick: () => void
  pressed?: boolean
  disabled?: boolean
  title?: string
  hotkey?: HotkeyId
  children: ReactNode
}) {
  return (
    <Tooltip label={title ?? label} hotkey={hotkey}>
      <button
        type="button"
        className={`kc-tool${pressed ? ' is-on' : ''}`}
        aria-label={label}
        aria-pressed={pressed}
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </button>
    </Tooltip>
  )
}
