// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { hotkeyKeys } from '../hotkeys/match'
import { CatalogItems } from './CatalogItems'
import type { CatalogEntry, PanelKind } from './catalog'
import { groupEntries } from './kit/common-tools'
import { templateEntries } from './kit/TemplatesDialog'
import type { MenuEntry, PanelContext, Settings } from './kit/types'

// 面板菜单（#1839，用户 2026-11-13 定）：工具条的 ⋮ 与格子标题右键是同一个菜单，项只在这里定义一处，两个入口各自画。
// 五组：设置… · 模板 › · 自定义工具条… ／ 联动组 › ／ 重命名… · 替换面板 · 添加面板 · 克隆面板 · 移到左边 / 右边 / 上边 / 下边 · 拆分与合并 › ／
// 最大化 · 在新窗口 / 新标签页中打开 ／ 关闭 · 关闭其他 · 关闭所有。
// 上下移、拆分与合并是 #2295，KatanaUI#107 差距表第 5 项加的，照 Blender 对区域的操作（拆分、合并、交换、最大化，2026-11-23 读自 Blender 5.3 手册
// Interface › Window System › Areas）；拖区域的角来拆分、合并、交换的手势还没做。
// 最多两层（#1832）：替换面板的目录是平铺的搜索列表（CatalogItems），算那一层二级。窗口级的操作由格子外壳（workspace/PaneFrame）递进来。

type PaneDirection = 'left' | 'right' | 'up' | 'down'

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
  /** 跟那个方向紧挨着的格子换位；canMove 是那个方向有没有格子。 */
  move: (direction: PaneDirection) => void
  canMove: Record<PaneDirection, boolean>
  /** 一分为二，右 / 下多一个空格子；canSplit 是格子还没满。 */
  split: (side: 'right' | 'down') => void
  canSplit: boolean
  /** 吞掉那个方向上共用一整条边的格子，面板并成标签；canMerge 是那个方向有没有能合的。 */
  merge: (direction: PaneDirection) => void
  canMerge: Record<PaneDirection, boolean>
  open: (newWindow: boolean) => void
  canOpen: boolean
  close: () => void
  canClose: boolean
  closeOthers: () => void
  hasOtherPanes: boolean
  closeAll: () => void
  /** 呈现区（#2404）：设为 / 取消；浮窗里没有这一项（canPresentArea 为 false）。 */
  presentArea: boolean
  setPresentArea: (on: boolean) => void
  canPresentArea: boolean
  /** 当前面板占着呈现位时才有：钉住（锁定），之后不再被新的呈现替换。 */
  pin?: () => void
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
    { type: 'item', label: t`移到左边`, disabled: !win.canMove.left, onSelect: () => win.move('left') },
    { type: 'item', label: t`移到右边`, disabled: !win.canMove.right, onSelect: () => win.move('right') },
    { type: 'item', label: t`移到上边`, disabled: !win.canMove.up, onSelect: () => win.move('up') },
    { type: 'item', label: t`移到下边`, disabled: !win.canMove.down, onSelect: () => win.move('down') },
    {
      type: 'submenu',
      label: t`拆分与合并`,
      entries: [
        { type: 'item', label: t`向右拆分`, disabled: !win.canSplit, onSelect: () => win.split('right') },
        { type: 'item', label: t`向下拆分`, disabled: !win.canSplit, onSelect: () => win.split('down') },
        sep,
        { type: 'item', label: t`跟左边的格子合并`, disabled: !win.canMerge.left, onSelect: () => win.merge('left') },
        { type: 'item', label: t`跟右边的格子合并`, disabled: !win.canMerge.right, onSelect: () => win.merge('right') },
        { type: 'item', label: t`跟上边的格子合并`, disabled: !win.canMerge.up, onSelect: () => win.merge('up') },
        { type: 'item', label: t`跟下边的格子合并`, disabled: !win.canMerge.down, onSelect: () => win.merge('down') },
      ],
    },
    sep,
    {
      type: 'item',
      label: win.maximized ? t`还原` : t`最大化`,
      disabled: !win.canMaximize,
      onSelect: win.maximize,
      keys: hotkeyKeys('workspace.maximizePane'),
    },
    { type: 'item', label: t`在新窗口中打开`, disabled: !win.canOpen, onSelect: () => win.open(true) },
    { type: 'item', label: t`在新标签页中打开`, disabled: !win.canOpen, onSelect: () => win.open(false) },
    ...(win.pin ? [{ type: 'item', label: t`钉住（锁定）`, onSelect: win.pin } satisfies MenuEntry] : []),
    ...(win.canPresentArea
      ? [
          {
            type: 'item',
            label: win.presentArea ? t`取消呈现区` : t`设为呈现区`,
            onSelect: () => win.setPresentArea(!win.presentArea),
          } satisfies MenuEntry,
        ]
      : []),
    sep,
    { type: 'item', label: t`关闭`, disabled: !win.canClose, onSelect: win.close },
    { type: 'item', label: t`关闭其他`, disabled: !win.hasOtherPanes, onSelect: win.closeOthers },
    { type: 'item', label: t`关闭所有`, disabled: !win.hasPanel && !win.hasOtherPanes, onSelect: win.closeAll },
  ]
}
