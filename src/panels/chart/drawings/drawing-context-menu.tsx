// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）
// src/window/drawings/DrawingContextMenu.tsx 改写，取自 28b5ede（2026-10-22）。
// 照抄的：几行的次序与分组（层次 ─ 克隆、复制 ─ 锁定、隐藏、删除 ─ 设置）、多选时对整个选中动手、
// 锁定 / 隐藏看被点中的那个现在的状态再整组翻、层次的四步里动不了的灰掉。
// 改动：1. OpenTrader 的菜单节点（CtxNode）换成我们的 MenuEntry，画菜单的是 MenuEntries，不是它那个组件；
// 2. 并进图表右键菜单（见 context-menu.ts），不另起一个弹层；3. 不做的：告警、模板、可见周期、同步模式、各工具自己的行
// （表格列行、艾略特级别、K 线形态镜像都属于别的票）；4. 设置项打开绘图设置窗（#1073，和编辑条的齿轮、双击是同一个入口）；
// 5. 锁定的绘图不能删（跟 Delete 键、对象树、编辑条一致），OpenTrader 会问一句再删；
// 6. 加了仓位的「反转」（照 TradingView 仓位右键菜单的 Reverse，#833）与「创建分组 / 移出分组」（照 TradingView 对象树分组，#896）。

import type { Drawing } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import {
  Anchor,
  ArrowDownUp,
  Copy,
  CopyPlus,
  Eye,
  EyeOff,
  Group,
  Layers,
  Lock,
  LockOpen,
  Settings,
  Trash2,
  Ungroup,
} from 'lucide-react'
import { hotkeyKeys } from '../../../hotkeys/match'
import type { MenuEntry, PanelContext } from '../../kit/types'
import {
  canAnchor,
  canReorder,
  canReverse,
  cloneDrawings,
  copySelected,
  drawingLayers,
  groupDrawings,
  nextGroupName,
  patchDrawings,
  removeDrawings,
  reorderDrawings,
  reversePositions,
  setAnchored,
  ungroupDrawings,
  type DrawingOrder,
} from './chart-drawings'

/** 右键落在绘图上时菜单的现场：被点中的那个，和它所在的选中（点中的不在选中里时只有它自己）。 */
export type DrawingMenuEnv = {
  clicked: Drawing
  selected: readonly Drawing[]
}

/** 右键点中的绘图所在的组：已在选中里就是整个选中，不在就只有它自己。 */
export function menuGroup(clicked: Drawing, selected: readonly Drawing[]): Drawing[] {
  return selected.some((d) => d.id === clicked.id) ? [...selected] : [clicked]
}

/**
 * 仓位反转与分组这两项（右键菜单与编辑条的「更多」共用）：选中全是仓位才有「反转」；「创建分组」把选中的放进一个新组，
 * 选中里有在组里的才有「移出分组」。
 */
export function positionAndGroupEntries(panel: string, group: readonly Drawing[]): MenuEntry[] {
  const ids = group.map((d) => d.id)
  // 新组名要看这张图上全部绘图（避开已有的组名）：图没挂绘图层时拿不到，就不出「创建分组」，不拿选中的几个顶替。
  const all = drawingLayers.get(panel)?.drawings()
  return [
    ...(canReverse(group)
      ? [
          {
            type: 'item',
            label: t({ message: '反转', context: '仓位' }),
            icon: <ArrowDownUp />,
            disabled: group.every((d) => d.locked === true),
            onSelect: () => reversePositions(panel, ids),
          } satisfies MenuEntry,
        ]
      : []),
    ...(all
      ? [
          {
            type: 'item',
            label: t`创建分组`,
            icon: <Group />,
            onSelect: () => groupDrawings(panel, ids, nextGroupName(all, t`分组`)),
          } satisfies MenuEntry,
        ]
      : []),
    ...(group.some((d) => d.group !== undefined)
      ? [
          {
            type: 'item',
            label: t`移出分组`,
            icon: <Ungroup />,
            onSelect: () => ungroupDrawings(panel, ids),
          } satisfies MenuEntry,
        ]
      : []),
  ]
}

/** 右键点在绘图上时，图表右键菜单最上面的那一节（后面接分隔线和图表自己的项）。 */
export function drawingEntries(ctx: PanelContext, env: DrawingMenuEnv): MenuEntry[] {
  const panel = ctx.instance.id
  const group = menuGroup(env.clicked, env.selected)
  const ids = group.map((d) => d.id)
  const all = drawingLayers.get(panel)?.drawings() ?? group
  const locked = env.clicked.locked === true
  const hidden = env.clicked.hidden === true
  const removeLocked = ctx.settings?.lockDrawings === true || group.every((d) => d.locked === true)
  const anchored = group.every((d) => d.anchored !== undefined)
  const order = (dir: DrawingOrder, label: string): MenuEntry => ({
    type: 'item',
    label,
    disabled: !canReorder(all, ids, dir),
    onSelect: () => reorderDrawings(panel, ids, dir),
  })
  return [
    {
      type: 'submenu',
      label: t`层次`,
      icon: <Layers />,
      entries: [
        order('front', t`置于顶层`),
        order('back', t`置于底层`),
        order('forward', t`上移一层`),
        order('backward', t`下移一层`),
      ],
    },
    { type: 'separator' },
    {
      type: 'item',
      label: t`克隆`,
      icon: <CopyPlus />,
      keys: hotkeyKeys('chart.cloneDrawing'),
      onSelect: () => cloneDrawings(panel, group),
    },
    {
      type: 'item',
      label: t`复制`,
      icon: <Copy />,
      keys: hotkeyKeys('chart.copyDrawing'),
      onSelect: () => copySelected(panel, group),
    },
    { type: 'separator' },
    {
      type: 'item',
      label: locked ? t`解锁` : t`锁定`,
      icon: locked ? <LockOpen /> : <Lock />,
      onSelect: () => patchDrawings(panel, ids, { locked: !locked }),
    },
    {
      type: 'item',
      label: hidden ? t`显示` : t`隐藏`,
      icon: hidden ? <Eye /> : <EyeOff />,
      onSelect: () => patchDrawings(panel, ids, { hidden: !hidden }),
    },
    ...(canAnchor(group)
      ? [
          {
            type: 'item',
            label: t`锚定到窗格`,
            icon: <Anchor />,
            checked: anchored,
            onSelect: () => setAnchored(panel, ids, !anchored),
          } satisfies MenuEntry,
        ]
      : []),
    {
      type: 'item',
      label: t`删除`,
      icon: <Trash2 />,
      keys: hotkeyKeys('chart.deleteDrawing'),
      disabled: removeLocked,
      hint: removeLocked ? t`锁定的不能删` : undefined,
      onSelect: () => {
        if (!removeLocked) removeDrawings(panel, ids)
      },
    },
    { type: 'separator' },
    ...positionAndGroupEntries(panel, group),
    { type: 'separator' },
    {
      type: 'item',
      label: t`绘图设置…`,
      icon: <Settings />,
      onSelect: () => ctx.openPanelDialog('drawingSettings', { id: env.clicked.id }),
    },
  ]
}
