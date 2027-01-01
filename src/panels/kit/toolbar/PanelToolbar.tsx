// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@katana-ui/react'
import { ToolButton as ToolButtonBlock, Toolbar, ToolbarGroup, ToolSlot } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { ChevronsRight } from 'lucide-react'
import { memo, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import type { HotkeyId } from '../../../hotkeys/hotkey-table'
import { Tooltip } from '../../../ui/Tooltip'
import { orderedTools } from '../config'
import { SymbolYieldedContext, useShowsSymbolBlock } from '../link-main'
import { MenuEntries } from './MenuEntries'
import { usePanelMenu } from './panel-menu-context'
import { watchToolbar, type ToolbarWatch } from './toolbar-watch'
import { MORE_WIDTH, SEP_WIDTH, fitTools, overflowEntries, separatorIds } from './toolbar-fit'
import { useToolbarCompact } from './toolbar-compact'
import type { MenuEntry, PanelContext, ToolSpec } from '../types'

// 面板头工具条照 ATAS X 图表头：左组（品种、周期、绘图、指标……）+ 右组（比例、截图、设置……）。
// 宽度不够时按常用程度把工具收进「»」（ToolSpec.fold，不写的面板同档，从尾巴往前收）；一条工具条只有一个「»」，紧跟在左组最后一个看得见的工具后面
// （2026-12-02 用户定，照 TradingView 顶栏：「»」跟着被截断的那一行，不隔着一段空白贴在右边），
// 菜单里左右两组收起来的工具按工具条的顺序排。「»」只在真有东西收起时才出现，跟面板自己的「⋮」菜单（设置、自定义工具条，永远在最右）分开：
// 两个都写成 ⋮ 会让人分不清，左右各一个「»」又让人以为是两个入口（#352 评审）。
// 工具按用途分组（ToolSpec.cluster），组间只留白、不画竖线（同日定）。隐藏 / 排序来自面板配置，可在设置的「工具条」页改，在工具条上右键也能打开。

const FALLBACK_WIDTH = 28
/** 左右两组之间的间距（`.k-toolbar` 的 gap，@katana-ui/react 的 --space-2 = 8）。 */
const GROUP_GAP = 8
/** 提示字跟它旁边控件的间距（analysis.css 的 .kc-tool-channel 的 gap）。 */
const HINT_GAP = 4

// 容器变宽时只更新槽位，菜单和提示仍使用同一份面板上下文。
const ToolContent = memo(function ToolContent({ tool, ctx }: { tool: ToolSpec; ctx: PanelContext; language: string }) {
  return tool.render(ctx)
})

export function PanelToolbar({ ctx }: { ctx: PanelContext }) {
  const { t, i18n } = useLingui()
  // 面板自己的 ⋮ 菜单，跟格子标题右键是同一个（panels/panel-menu.tsx，由格子外壳算好递进来）。
  const panelEntries = usePanelMenu()
  // 联动组里品种框只在主面板画（link-main.ts）：别的格子的标题栏不放它。
  const showsSymbol = useShowsSymbolBlock(ctx.instance)
  const allTools = orderedTools(ctx.spec.tools ?? [], ctx.instance.config.toolbar)
  const symbolYielded =
    !showsSymbol &&
    allTools.some((entry) => !entry.hidden && entry.tool.id === 'symbol' && entry.tool.available?.(ctx) !== false)
  const visible = allTools
    .filter(
      (entry) => !entry.hidden && entry.tool.available?.(ctx) !== false && (showsSymbol || entry.tool.id !== 'symbol'),
    )
    .map((entry) => entry.tool)
  const left = visible.filter((tool) => tool.side === 'left')
  const right = visible.filter((tool) => tool.side === 'right')
  const compact = useToolbarCompact(ctx.instance.id)
  const ref = useRef<HTMLDivElement>(null)
  const hintWidths = useRef(new Map<string, number>())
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
      const all = [...left, ...right]
      const hints = hintWidths.current
      // 拖动只改变可用空间。复用自然宽度，避免在每次指针移动时撤销紧凑样式、强制布局、再恢复。
      const dragging = element.closest('.kc-split-branch.is-resizing')
      if (!dragging || all.some((tool) => !widths.current.has(tool.id))) {
        widths.current.clear()
        hints.clear()
        delete element.dataset.tight
        element.querySelectorAll<HTMLElement>('[data-tool]').forEach((node) => {
          let hint = 0
          node.querySelectorAll<HTMLElement>('.kc-tool-hint').forEach((part) => (hint += part.offsetWidth + HINT_GAP))
          hints.set(node.dataset.tool!, hint)
          // 没有内容的工具（还没有数据）宽度是 0，不占位；分隔线的宽另算，量的时候扣掉。
          const own = node.offsetWidth - (node.dataset.sep === undefined ? 0 : SEP_WIDTH)
          widths.current.set(node.dataset.tool!, node.offsetWidth === 0 ? 0 : own + 2)
        })
      }
      const starts = separatorIds(all, new Set())
      const width = (tool: ToolSpec) => {
        const base = widths.current.get(tool.id) ?? FALLBACK_WIDTH
        return base === 0 ? 0 : base + (starts.has(tool.id) ? SEP_WIDTH : 0)
      }
      // 全摆放不下：先去掉提示字（「最近交易日」这类，panel.css），还不够才往「»」里收。
      const available = element.clientWidth
      const tight = all.reduce((sum, tool) => sum + width(tool), MORE_WIDTH + GROUP_GAP) > available
      if (tight !== (element.dataset.tight !== undefined)) element.toggleAttribute('data-tight', tight)
      const fitted = (tool: ToolSpec) => width(tool) - (tight ? (hints.get(tool.id) ?? 0) : 0)
      // 面板说这一格很小（toolbar-compact.ts）：当作一点宽度都没有，工具全收进「»」。
      const next = fitTools(all, fitted, compact ? 0 : available)
      // 工具全摆出来要多宽（给格子头部判断「页签加工具放不放得下一行」用，#2357）：只跟工具有关，不跟现在收起了哪几个、容器多宽有关，
      // 所以格子头部在一行与两行之间切换时这个数不变，不会来回跳。等于 fitTools 里「一个都不收」所需的宽，再加左右两组之间的间距。
      // 面板说这一格很小（compact）时工具本来就全收进「»」，只算留下的（keep）加「»」一格：不为收起来的工具多占一行。
      // compact 只跟面板主体的尺寸有关，同样不随头部排成几行来回变。
      const shown = compact ? all.filter((tool) => !next.has(tool.id)) : all
      const natural = String(
        Math.ceil(shown.reduce((sum, tool) => sum + width(tool), 0) + MORE_WIDTH * (compact ? 2 : 1) + GROUP_GAP),
      )
      if (element.dataset.natural !== natural) element.dataset.natural = natural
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
      <ToolbarGroup side={side} className="kc-toolbar-group">
        {tools.map((tool) => (
          <ToolSlot
            key={tool.id}
            tool={tool.id}
            separator={separators.has(tool.id)}
            folded={folded.has(tool.id)}
            className="kc-tool-slot"
          >
            <ToolContent tool={tool} ctx={ctx} language={i18n.locale} />
          </ToolSlot>
        ))}
        {side === 'left' && overflow.length > 0 && (
          <MoreMenu label={t`更多工具`} entries={overflow} className="kc-tool-overflow">
            <ChevronsRight aria-hidden="true" />
          </MoreMenu>
        )}
        {side === 'right' && (
          <MoreMenu label={t`面板菜单`} entries={panelEntries}>
            ⋮
          </MoreMenu>
        )}
      </ToolbarGroup>
    )
  }

  // 工具条空白处的右键冒泡到头部，是同一个面板菜单；落在控件上的都不冒泡，输入框要留着浏览器自带的复制粘贴菜单。
  const onContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target as Element).matches('.kc-toolbar, .kc-toolbar-group, .kc-tool-slot')) event.stopPropagation()
  }
  return (
    <SymbolYieldedContext.Provider value={symbolYielded}>
      <Toolbar ref={ref} className="kc-toolbar" label={t`面板工具条`} onContextMenu={onContextMenu}>
        {group(left, 'left')}
        {group(right, 'right')}
      </Toolbar>
    </SymbolYieldedContext.Provider>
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
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <Tooltip label={label} disabled={open}>
        <DropdownMenuTrigger className={`k-tool kc-tool-more${className ? ` ${className}` : ''}`} aria-label={label}>
          {children}
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent side="bottom" align="end" sideOffset={2} aria-label={label}>
        <MenuEntries entries={entries} />
      </DropdownMenuContent>
    </DropdownMenu>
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
    <ToolButtonBlock
      label={label}
      pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      renderTooltip={(button) => (
        <Tooltip label={title ?? label} hotkey={hotkey}>
          {button}
        </Tooltip>
      )}
    >
      {children}
    </ToolButtonBlock>
  )
}
