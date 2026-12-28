// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { hotkeyKeys } from '../../hotkeys/match'
import { askAgentEntry } from '../kit/ask-agent'
import { templateEntries } from '../kit/settings/TemplatesDialog'
import type { MenuEntry, PanelContext } from '../kit/types'
import { removeAllDrawings } from './drawings/chart-drawings'
import { drawingEntries, type DrawingMenuEnv } from './drawings/drawing-context-menu'
import { isCompare } from './appearance/compare'
import { rescaledHint } from './appearance/adjust-mode'
import { priceCopyText, priceLabel } from './copy-price'
import { toggle } from './shared'

// 图上右键菜单的项（#224，#1832 收拢）。结构照 TradingView 的图表菜单（2026-10-10 在实物上读过，菜单原文记在 #221）。
// #1832 把低频项移出右键（菜单最多两层、TradingView 的右键只有这么几组）：图型 ›、鼠标 ›（工具条的图表类型与鼠标）、转到日期…（工具条与 ⋮）、
// 存成回放模板…（回放栏的模板）、品种信息…（图例品种行的 i）、克隆图表（格子标题右键的克隆面板）；导出图表数据没有别的入口，所以留下。
// 从上到下分八组，组间一条分隔线，空的组整组不出现：
// （右键落在绘图上时最前面多一节画图的项，见 drawing-context-menu.ts）
// 重置视图 ｜ 复制价格 ｜ 告警与交易 ｜ 问 Agent（#786） ｜ 锁定纵向光标 ｜ 对象树 · 模板 · 导出图表数据 ｜ 删除 ｜ 设置。
// 要碰图表实例、剪贴板的动作由 ChartBody 经 env 传进来，这里只排菜单（单测不用起图表）。

export const noData = () => t`没有图表数据`

/** 菜单打开那一刻的现场：指针价、图上有没有载入的柱，和要碰图表实例、剪贴板的动作。 */
export type ContextEnv = {
  /** 右键那一刻指针所在的价（已按品种精度取整；不在主图上是 null）。 */
  price: number | null
  /** 图上的价格精度（几位小数）。 */
  precision: number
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
  /** 右键落在绘图上：菜单最上面多出画图那一节（复制、克隆、层次、锁定、隐藏、删除、设置），再接图表自己的项。 */
  drawing?: DrawingMenuEnv
  /** 右键落在标记上：它的说明与价；多一项「在标记的价加提醒」，打开建提醒窗、价位填标记的价（对标记本身加提醒是 alerts 里那一项）。 */
  mark?: { tooltip: string | null; value: number } | null
  /** 右键落在指标、画线、策略信号上：给它加提醒（alerts/alert-menu.ts），排在最前面。 */
  alerts?: MenuEntry[]
}

/** 「转到日期」菜单项：工具条放不下时的 ⋮ 菜单用（右键菜单里没有，#1832）。 */
export const goToDateEntry = (ctx: PanelContext, label = t`转到日期`): MenuEntry => ({
  type: 'item',
  label,
  keys: hotkeyKeys('chart.goToDate'),
  hint: ctx.instance.symbol ? undefined : noData(),
  disabled: ctx.instance.symbol === null,
  onSelect: () => ctx.openPanelDialog('goToDate'),
})

/**
 * 「删除 N 个指标」（照 TradingView 的 Remove N indicators）：N 是图上指标的个数，比较的品种不算（它们在图例里自己移除）；没有指标不出这一项。
 * 「删除 N 个绘图」要等绘图有了数据模型（现在图上画不出绘图，数量恒为 0）才有，等有了在这里加一项。
 */
function removeEntries(ctx: PanelContext): MenuEntry[] {
  const indicators = indicatorLayers(ctx)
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

/** 图上的指标（比较的品种不算，它们在图例里自己移除）。 */
export const indicatorLayers = (ctx: PanelContext) => ctx.instance.config.layers.filter((layer) => !isCompare(layer))

/**
 * 绘图栏「清除 › 删除全部绘图和指标」（照 TradingView 的 Remove 菜单「Remove drawings & indicators」）：
 * 删掉没锁定的绘图（开着「锁定全部绘图」时一个也不删）和全部指标，比较的品种留着（同右键「删除 N 个指标」）。
 * 撤销时绘图一步、每个指标各一步：指标是逐个删的（面板动作里没有「只删这几个图层」的一步，加它要改枢纽文件 kit/types.ts，排在 #2528）。
 */
export function removeDrawingsAndIndicators(ctx: PanelContext): void {
  if (ctx.settings.lockDrawings !== true) removeAllDrawings(ctx.instance.id)
  for (const layer of indicatorLayers(ctx)) ctx.dispatch({ type: 'layer', id: layer.id, remove: true })
}

export function contextEntries(ctx: PanelContext, env: ContextEnv): MenuEntry[] {
  const { price } = env
  const priceText = price === null ? null : priceLabel(price)
  const mark = env.mark
  const groups: MenuEntry[][] = [
    env.alerts ?? [],
    env.drawing ? drawingEntries(ctx, env.drawing) : [],
    mark
      ? [
          {
            type: 'item',
            label: t`在标记的价加提醒…`,
            hint: mark.tooltip ?? undefined,
            disabled: ctx.instance.symbol === null || env.rescaled,
            onSelect: () => env.addAlert(mark.value),
          },
        ]
      : [],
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
      {
        type: 'item',
        label: t`对象树…`,
        keys: hotkeyKeys('chart.objects'),
        onSelect: () => ctx.openPanelDialog('objects'),
      },
      { type: 'submenu', label: t`模板`, entries: templateEntries(ctx) },
      {
        type: 'item',
        label: t`导出图表数据`,
        hint: env.loaded ? 'CSV' : noData(),
        disabled: !env.loaded,
        onSelect: env.exportData,
      },
    ],
    removeEntries(ctx),
    [{ type: 'item', label: t`设置…`, keys: hotkeyKeys('chart.settings'), onSelect: () => ctx.openSettings() }],
  ]
  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, index): MenuEntry[] => (index ? [{ type: 'separator' }, ...group] : group))
}
