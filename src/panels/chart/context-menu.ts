// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { hotkeyKeys } from '../../hotkeys/match'
import { askAgentEntry } from '../kit/ask-agent'
import { templateEntries } from '../kit/TemplatesDialog'
import type { MenuEntry, PanelContext } from '../kit/types'
import { chartTypeEntries } from './chart-type-menu'
import { drawingEntries, type DrawingMenuEnv } from './drawing-context-menu'
import { isCompare } from './compare'
import { rescaledHint } from './adjust-mode'
import { priceCopyText, priceLabel } from './copy-price'
import { choice, CURSORS, toggle, valuesTooltipEntry } from './shared'

// 图上右键菜单的项（#224）。结构照 TradingView 的图表菜单，ATAS 有而 TradingView 没有的几项补进来（2026-10-10 两边都在实物上读过，
// 菜单原文记在 #221）：图型（ATAS Mode）、鼠标（Mouse）、转到日期（Go to date）、克隆图表（Clone）、导出图表数据（Export）。
// 从上到下分九组，组间一条分隔线，空的组整组不出现：
// （右键落在绘图上时只出画图的项，不出下面这九组，见 contextEntries 开头与 drawing-context-menu.ts）
// 重置视图 ｜ 复制价格 ｜ 告警与交易 ｜ 问 Agent（#786） ｜ 锁定纵向光标 ｜ 图型 · 鼠标 · 转到日期 ｜ 对象树 · 模板 ｜ 删除 ｜ 克隆 · 导出 ｜ 设置。
// 要碰图表实例、剪贴板的动作由 ChartBody 经 env 传进来，这里只排菜单（单测不用起图表）。

export const noData = () => t`没有图表数据`

/** 菜单打开那一刻的现场：指针价、图上有没有载入的柱，和要碰图表实例、剪贴板的动作。 */
export type ContextEnv = {
  /** 右键那一刻指针所在的价（已按品种精度取整；不在主图上是 null）。 */
  price: number | null
  /** 图上的价格精度（几位小数）。 */
  precision: number
  /** 右键那一刻指针下那根柱的开盘时间（「存成回放模板」的起点）；不在柱上、还没有引擎时 null。 */
  time: number | null
  /** 右键那一刻图上有没有载入的柱（导出图表数据要有）。 */
  loaded: boolean
  /** 图上的价乘了复权因子（后复权，adjust-mode.ts）：在指针价加告警灰着。 */
  rescaled: boolean
  /** 买卖两项与「下单…」（trade-menu.ts，右键那一刻读台账现状）。 */
  trade: MenuEntry[]
  /** 这张图的引擎（还没连上数据是 null）。 */
  chart: { resetView: () => void } | null
  copy: (text: string) => void
  addAlert: (price: number | null) => void
  /** 问 Agent：把鼠标下那根 K 线与可见范围写成摘要放进对话输入框（右键那一刻的现场已由 ChartBody 记下）。 */
  ask: () => void
  exportData: () => void
  /** 右键落在绘图上：菜单只有画图的项（复制、克隆、层次、锁定、隐藏、删除、设置）加对象树，不接图表自己的项。 */
  drawing?: DrawingMenuEnv
}

/** 「转到日期」菜单项：工具条放不下时的 ⋮ 菜单与图上右键共用，label 各写各的。 */
export const goToDateEntry = (ctx: PanelContext, label = t`转到日期`): MenuEntry => ({
  type: 'item',
  label,
  keys: hotkeyKeys('chart.goToDate'),
  hint: ctx.instance.symbol ? undefined : noData(),
  disabled: ctx.instance.symbol === null,
  onSelect: () => ctx.openPanelDialog('goToDate'),
})

/**
 * 「鼠标 ▸」照 ATAS 的 Mouse：前一半管指针，后一半管滚轮，中间一条分隔线。
 * 指针三项是工具条「鼠标」里已有的（十字线 / 圆点 / 箭头），ATAS 的 Global crosshair 对到联动组里的「同步十字线」（#202）。
 * 滚轮：ATAS 有缩放 / 平移 / 双轴缩放三种，这里滚轮只做缩放（Shift + 滚轮或触控板横滑才平移，不能默认改成平移；双轴缩放没有，
 * 对齐表 ATAS 84、85），所以只放这一项，做不到的不放。
 */
export const mouseEntries = (ctx: PanelContext): MenuEntry[] => [
  ...choice(ctx, 'cursor', CURSORS),
  {
    type: 'item',
    label: t`同步十字线`,
    hint: ctx.instance.group === null ? t`要先加入联动组` : undefined,
    checked: ctx.sync.crosshair,
    onSelect: () => ctx.dispatch({ type: 'sync', flag: 'crosshair', value: !ctx.sync.crosshair }),
  },
  valuesTooltipEntry(ctx),
  { type: 'separator' },
  { type: 'item', label: t`滚轮缩放`, checked: true, onSelect: () => {} },
]

/**
 * 「删除 N 个指标」（照 TradingView 的 Remove N indicators）：N 是图上指标的个数，比较的品种不算（它们在图例里自己移除）；没有指标不出这一项。
 * 「删除 N 个绘图」要等绘图有了数据模型（现在图上画不出绘图，数量恒为 0）才有，等有了在这里加一项。
 */
function removeEntries(ctx: PanelContext): MenuEntry[] {
  const indicators = ctx.instance.config.layers.filter((layer) => !isCompare(layer))
  if (indicators.length === 0) return []
  return [
    {
      type: 'item',
      label: t`${plural(indicators.length, { other: '删除 # 个指标' })}`,
      onSelect: () => {
        for (const layer of indicators) ctx.dispatch({ type: 'layer', id: layer.id, remove: true })
      },
    },
  ]
}

export function contextEntries(ctx: PanelContext, env: ContextEnv): MenuEntry[] {
  const { price } = env
  const priceText = price === null ? null : priceLabel(price)
  // 右键落在绘图上：只出这个绘图的项加「对象树…」，不接图表自己的二十几项（用户 2026-11-11：操作逻辑要对着 TradingView）。
  // TradingView 右键一条线的菜单只有这条线的项，Object tree 也在里面（凭使用经验，待核对：2026-11-11 未登录实操时右键没测成）。
  if (env.drawing)
    return [
      ...drawingEntries(ctx, env.drawing),
      { type: 'separator' },
      {
        type: 'item',
        label: t`对象树…`,
        keys: hotkeyKeys('chart.objects'),
        onSelect: () => ctx.openPanelDialog('objects'),
      },
    ]
  const groups: MenuEntry[][] = [
    [
      {
        type: 'item',
        label: t`重置图表视图`,
        keys: hotkeyKeys('chart.resetView'),
        disabled: env.chart === null,
        onSelect: () => env.chart?.resetView(),
      },
    ],
    [
      price === null
        ? { type: 'item', label: t`复制价格`, hint: noData(), disabled: true, onSelect: () => {} }
        : {
            type: 'item',
            label: t`复制价格 ${priceText ?? ''}`,
            onSelect: () => env.copy(priceCopyText(price, env.precision)),
          },
    ],
    [
      {
        type: 'item',
        label: priceText ? t`在 ${priceText} 添加提醒…` : t`添加提醒…`,
        keys: hotkeyKeys('chart.addAlert'),
        hint: env.rescaled ? rescaledHint() : undefined,
        disabled: ctx.instance.symbol === null || env.rescaled,
        onSelect: () => env.addAlert(price),
      },
      ...env.trade,
    ],
    [askAgentEntry(env.ask)],
    [
      {
        type: 'item',
        label: t`锁定纵向光标`,
        checked: ctx.settings.lockCursor === true,
        onSelect: () => toggle(ctx, 'lockCursor'),
      },
    ],
    [
      { type: 'submenu', label: t`图型`, entries: chartTypeEntries(ctx) },
      { type: 'submenu', label: t`鼠标`, entries: mouseEntries(ctx) },
      goToDateEntry(ctx, t`转到日期…`),
      // 照 ATAS 8.0.13 的 Add replay template：图上一段存成回放模板，起点是右键的那根柱（回放模板对话框里起名字）。
      {
        type: 'item',
        label: t`存成回放模板…`,
        hint: env.time === null ? noData() : undefined,
        disabled: env.time === null || ctx.instance.symbol === null,
        onSelect: () => ctx.openPanelDialog('replayTemplates', { start: env.time }),
      },
    ],
    [
      // 品种信息（#700）：照 TradingView 图上右键菜单与图例的 Symbol info（入口位置待核对）。
      {
        type: 'item',
        label: t`品种信息…`,
        disabled: ctx.instance.symbol === null,
        onSelect: () => ctx.openPanelDialog('symbolInfo'),
      },
      {
        type: 'item',
        label: t`对象树…`,
        keys: hotkeyKeys('chart.objects'),
        onSelect: () => ctx.openPanelDialog('objects'),
      },
      { type: 'submenu', label: t`模板`, entries: templateEntries(ctx) },
    ],
    removeEntries(ctx),
    [
      {
        type: 'item',
        label: t`克隆图表`,
        hint: ctx.clone ? undefined : t`格子已满`,
        disabled: ctx.clone === null,
        onSelect: () => ctx.clone?.(),
      },
      {
        type: 'item',
        label: t`导出图表数据`,
        hint: env.loaded ? 'CSV' : noData(),
        disabled: !env.loaded,
        onSelect: env.exportData,
      },
    ],
    [{ type: 'item', label: t`设置…`, keys: hotkeyKeys('chart.settings'), onSelect: () => ctx.openSettings() }],
  ]
  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, index): MenuEntry[] => (index ? [{ type: 'separator' }, ...group] : group))
}
