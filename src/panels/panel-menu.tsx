// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { CatalogItems } from './CatalogItems'
import type { CatalogEntry, PanelKind } from './catalog'
import { groupEntries } from './kit/common-tools'
import { templateEntries } from './kit/TemplatesDialog'
import type { MenuEntry, PanelContext, Settings } from './kit/types'

// 面板菜单（#1839，用户 2026-11-13 定）：工具条的 ⋮ 与格子标题右键是同一个菜单，项只在这里定义一处，两个入口各自画。
// 五组：设置… · 模板 › · 自定义工具条… ／ 联动组 › ／ 重命名… · 替换面板 · 添加面板 · 克隆面板 · 移到左边 · 移到右边 ／ 最大化 · 在新窗口 / 新标签页中打开 ／ 关闭 · 关闭其他 · 关闭所有。
// 最多两层（#1832）：替换面板的目录是平铺的搜索列表（CatalogItems），算那一层二级。窗口级的操作由格子外壳（workspace/PaneFrame）递进来。

/** 格子外壳提供的窗口级操作与它们现在可不可用。 */
export type PanelWindow = {
  catalog: readonly CatalogEntry[]
  /** 这一格里有没有面板（空格子只有替换、移动、打开与关闭）。 */
  hasPanel: boolean
  /** 往这一格加一个面板（成为新标签，#2138）。 */
  add: (kind: PanelKind, settings?: Settings) => void
  /** 最大化 / 还原这一格：头部不放常驻的钮（#2138），入口在这里与双击头部。 */
  maximize: () => void
  maximized: boolean
  canMaximize: boolean
  rename: () => void
  replace: (kind: PanelKind, settings?: Settings) => void
  clone: () => void
  canClone: boolean
  move: (direction: 'left' | 'right') => void
  canMoveLeft: boolean
  canMoveRight: boolean
  open: (newWindow: boolean) => void
  canOpen: boolean
  close: () => void
  canClose: boolean
  closeOthers: () => void
  hasOtherPanes: boolean
  closeAll: () => void
}

/** ctx 是 null 时是空格子：没有设置、模板、工具条与联动组，只剩窗口级的几组。 */
export function panelMenuEntries(ctx: PanelContext | null, win: PanelWindow): MenuEntry[] {
  const sep: MenuEntry = { type: 'separator' }
  const tools = ctx?.spec.tools ?? []
  const own: MenuEntry[] = ctx
    ? [
        { type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() },
        ...(tools.some((tool) => tool.id === 'templates')
          ? [{ type: 'submenu', label: t`模板`, entries: templateEntries(ctx) } satisfies MenuEntry]
          : []),
        ...(tools.length
          ? [{ type: 'item', label: t`自定义工具条…`, onSelect: () => ctx.openSettings('toolbar') } satisfies MenuEntry]
          : []),
        sep,
        { type: 'submenu', label: t`联动组`, entries: groupEntries(ctx) },
        sep,
      ]
    : []
  return [
    ...own,
    { type: 'item', label: t`重命名…`, disabled: !win.hasPanel, onSelect: win.rename },
    {
      type: 'submenu',
      label: t`替换面板`,
      entries: [],
      content: <CatalogItems entries={win.catalog} onPick={win.replace} label={t`替换面板`} />,
    },
    // 空格子里「替换面板」就是加面板，不放两个。
    ...(win.hasPanel
      ? [
          {
            type: 'submenu',
            label: t`添加面板`,
            entries: [],
            content: <CatalogItems entries={win.catalog} onPick={win.add} label={t`添加面板`} draggable />,
          } satisfies MenuEntry,
        ]
      : []),
    { type: 'item', label: t`克隆面板`, disabled: !win.canClone, onSelect: win.clone },
    { type: 'item', label: t`移到左边`, disabled: !win.canMoveLeft, onSelect: () => win.move('left') },
    { type: 'item', label: t`移到右边`, disabled: !win.canMoveRight, onSelect: () => win.move('right') },
    sep,
    { type: 'item', label: win.maximized ? t`还原` : t`最大化`, disabled: !win.canMaximize, onSelect: win.maximize },
    { type: 'item', label: t`在新窗口中打开`, disabled: !win.canOpen, onSelect: () => win.open(true) },
    { type: 'item', label: t`在新标签页中打开`, disabled: !win.canOpen, onSelect: () => win.open(false) },
    sep,
    { type: 'item', label: t`关闭`, disabled: !win.canClose, onSelect: win.close },
    { type: 'item', label: t`关闭其他`, disabled: !win.hasOtherPanes, onSelect: win.closeOthers },
    { type: 'item', label: t`关闭所有`, disabled: !win.hasPanel && !win.hasOtherPanes, onSelect: win.closeAll },
  ]
}
