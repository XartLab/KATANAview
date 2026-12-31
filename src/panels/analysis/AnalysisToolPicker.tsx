// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { msg, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { packTools } from '../../analysis/pack-tools'
import type { ToolMarket } from '../../analysis/tool-groups'
import { activeTool, BUILT_IN_TOOLS, builtInToolSettings, myToolName, type MyTool } from '../../analysis/tools'
import { pageKey, type UserPage } from '../../analysis/user-page'
import { usePanelHost, type PanelHost } from '../kit/host'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { searchMarket } from '../kit/symbol/search-market'
import type { MenuEntry, PanelContext } from '../kit/types'
import { A2uiDirectory, a2uiMenu } from './A2uiDirectory'
import { ToolMenu, type ToolRow } from './ToolMenu'

/** 选哪份分析工具（工具条左边，跟自选面板的列表选择一样：名字就是选择器）。Agent 给的那份排在最前，换成内置或我的工具就清掉它。 */
export function AnalysisToolPicker({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const mine = useSelector(host.store, (state) => state.prefs.myTools)
  const pages = useSelector(host.store, (state) => state.prefs.userPages)
  const { i18n } = useLingui()
  const tool = activeTool(ctx.settings.tool, ctx.settings.definition, mine, pages)
  return (
    <>
      <DropdownTool
        className="kc-tool-text"
        title={i18n._({
          ...msg({ message: '工具：{name}——{description}', context: 'tooltip' }),
          values: { name: tool.name, description: tool.description },
        })}
        label={
          <>
            <b>{tool.name}</b>
            <span className="kc-caret" aria-hidden="true">
              ▾
            </span>
          </>
        }
        entries={[]}
        content={toolMenu(ctx, mine, host, pages)}
      />
      <A2uiDirectory open={(id) => choose(ctx, id)} />
    </>
  )
}

/** 选上一份工具：清掉 Agent 的定义与存的参数（builtInToolSettings）；我的工具还带上它存的周期与根数。 */
const choose = (ctx: PanelContext, id: string, own?: MyTool) => {
  for (const [key, value] of Object.entries(builtInToolSettings(id))) ctx.dispatch({ type: 'set', key, value })
  if (own) {
    ctx.dispatch({ type: 'set', key: 'interval', value: own.interval })
    ctx.dispatch({ type: 'set', key: 'count', value: own.count })
  }
}

type ToolParts = {
  /** 内置工具，菜单里按「通用 / A 股 / 海外」分段。 */
  rows: ToolRow[]
  /** 分段之前：Agent 给的那份。 */
  before: MenuEntry[]
  /** 分段之后：扩展、我的、对当前工具的操作。mine / host 没给时只有扩展。 */
  after: MenuEntry[]
}

/**
 * 工具菜单的各部分：内置工具（分段）、Agent 的那份、扩展、「我的」，和对当前工具的操作（复制为我的工具；当前是我的工具时再加改名与参数、删除）。
 * mine / host 没给（⋮ 菜单拿不到个人偏好，同自选列表）时只有内置与扩展。
 */
const toolParts = (
  ctx: PanelContext,
  mine?: readonly MyTool[],
  host?: PanelHost,
  pages: readonly UserPage[] = [],
): ToolParts => {
  const tool = activeTool(ctx.settings.tool, ctx.settings.definition, mine, pages)
  const before: MenuEntry[] = tool.custom
    ? [{ type: 'item', label: tool.name, checked: true, onSelect: () => {} }, { type: 'separator' }]
    : []
  // 还没接数据源的模块（pending）只在内置看板里占位、稿件格（brief，#1802）、网页格（web，#2746）与监控通知格（monitor）只在看板里画，
  // 都不列在工具下拉里。
  const rows = BUILT_IN_TOOLS.filter(
    (builtIn) => !builtIn.pending && !builtIn.brief && !builtIn.web && !builtIn.monitor,
  ).map((builtIn): ToolRow => ({
    id: builtIn.id,
    name: builtIn.name,
    checked: !tool.custom && !tool.mine && ctx.settings.tool === builtIn.id,
    onSelect: () => choose(ctx, builtIn.id),
  }))
  // 扩展登记的工具（#2058）：每项标出来源；过不了校验的不列。
  const extensions = packTools()
    .filter((item) => item.definition !== null)
    .map((item): MenuEntry => ({
      type: 'item',
      label: `${item.name} · ${item.source.builtin ? t`内置` : item.source.pack}`,
      checked: !tool.custom && !tool.mine && ctx.settings.tool === item.key,
      onSelect: () => choose(ctx, item.key),
    }))
  const extensionEntries: MenuEntry[] =
    extensions.length > 0 ? [{ type: 'submenu', label: t`扩展`, entries: extensions }] : []
  // 自建分析页（#2783）：只列启用的；停用的不进菜单（设置 › 自建页面里能看到并重新启用）。
  const enabledPages = pages.filter((page) => page.enabled)
  if (enabledPages.length > 0)
    extensionEntries.push({
      type: 'submenu',
      label: t`自建页面`,
      checked: enabledPages.some((page) => ctx.settings.tool === pageKey(page.id)),
      entries: enabledPages.map((page): MenuEntry => ({
        type: 'item',
        label: page.definition.name,
        checked: ctx.settings.tool === pageKey(page.id) && !tool.custom,
        onSelect: () => choose(ctx, pageKey(page.id)),
      })),
    })
  if (!mine || !host)
    return {
      rows,
      before,
      after: [
        { type: 'submenu', label: t`A2UI 组件目录`, entries: a2uiMenu((id) => choose(ctx, id)) },
        ...extensionEntries,
      ],
    }
  const current = tool.custom || !tool.definition ? null : String(ctx.settings.tool)
  const own = mine.find((item) => item.id === ctx.settings.tool)
  const copy = (): void => {
    if (!current) return
    const result = host.myToolAction({
      type: 'copy',
      from: current,
      interval: String(ctx.settings.interval),
      count: Number(ctx.settings.count),
    })
    // 复制出来的周期与根数就是面板现在的，选上它不用再改设置
    if (result.ok && result.id) choose(ctx, result.id)
  }
  return {
    rows,
    before,
    after: [
      ...extensionEntries,
      {
        type: 'submenu',
        label: t({ message: '我的', context: '分析工具' }),
        checked: tool.mine,
        entries:
          mine.length === 0
            ? [{ type: 'item', label: t`还没有：先复制一份内置工具`, disabled: true, onSelect: () => {} }]
            : mine.map((item): MenuEntry => ({
                type: 'item',
                label: myToolName(item),
                checked: ctx.settings.tool === item.id && !tool.custom,
                onSelect: () => choose(ctx, item.id, item),
              })),
      },
      { type: 'separator' },
      {
        type: 'item',
        label: t`复制为我的工具`,
        disabled: current === null || (tool.mine && own === undefined),
        onSelect: copy,
      },
      ...(own
        ? ([
            {
              type: 'item',
              label: t`改名与参数…`,
              onSelect: () => ctx.openPanelDialog('myTool', { id: own.id, mode: 'edit' }),
            },
            {
              type: 'item',
              label: t`删除这份工具…`,
              onSelect: () => ctx.openPanelDialog('myTool', { id: own.id, mode: 'delete' }),
            },
          ] satisfies MenuEntry[])
        : []),
    ],
  }
}

/** 这个面板的品种或工作区是 A 股吗：是，工具菜单里 A 股组排最前（跟品种搜索、面板目录用同一个判断）。 */
const toolMarket = (ctx: PanelContext): ToolMarket =>
  searchMarket(ctx.instance.symbol, ctx.market) === 'cn' ? 'cn' : 'general'

/**
 * 带搜索、按「通用 / A 股 / 海外」分段的工具菜单（#2271 第 3 条）。
 * 要放进 role="presentation" 的弹层容器（DropdownTool 与子菜单的 content 都会设），role=menu 在 ToolMenu 里。
 */
export const toolMenu = (
  ctx: PanelContext,
  mine?: readonly MyTool[],
  host?: PanelHost,
  pages?: readonly UserPage[],
): ReactNode => <ToolMenu {...toolParts(ctx, mine, host, pages)} market={toolMarket(ctx)} label={t`工具`} />
