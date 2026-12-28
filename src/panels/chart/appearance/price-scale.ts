// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { hotkeyKeys } from '../../../hotkeys/match'
import type { ChartApi, ChartOptions, DeepPartial, PriceScaleMode, ScaleSide } from '@katanaview/chart'
import type { Layer, MenuEntry, PanelContext } from '../../kit/types'
import type { Text } from '../../../i18n/text'
import {
  STUDY_LABEL_PARTS,
  studyLabelParts,
  VALUE_LINE_PARTS,
  valueLineParts,
  type StudyLabelPart,
  type ValueLinePart,
} from './axis-values'
import { isCompare } from './compare'
import { set, toggle } from '../shared'
import { SYMBOL_LABEL_PARTS, symbolLabelParts, type SymbolLabelPart } from './style-appearance'

// 价格轴的设置与菜单（#211）。行为照 TradingView，只参考不抄（2026-10-10 读自其帮助中心与 Charting Library 文档）：
// 价格轴右键菜单里有自动缩放、锁定价格与 K 线比例、只按主图缩放、反转、四种坐标（常规 / 百分比 / 以 100 为基准 / 对数）、
// 把价格轴移到左边或右边、把所有价格轴合并成一条（左边或右边）、重置价格轴（Charting Library 的 Price-Scale 页：Move scale to left/right、
// Invert scale、Reset price scale；帮助中心「merge all price scales into one」：Merge All Scales Into One → On The Left / On The Right）。
// 引擎里一边只有一条价格轴（主价格轴一边、副价格轴另一边），TradingView 一边可以叠好几条，这里不做。

export const PRICE_SIDES = [
  ['right', msg`右边`],
  ['left', msg`左边`],
] as const satisfies readonly (readonly [string, Text])[]

const MODES = ['normal', 'log', 'percent', 'indexed'] as const satisfies readonly PriceScaleMode[]

/** 主价格轴在哪一边（设置里存的值不合法按右边）。 */
export const priceScaleSide = (settings: Record<string, unknown>): ScaleSide =>
  settings.priceScaleSide === 'left' ? 'left' : 'right'

/**
 * 价格轴设置 → 引擎的 priceScale 选项。锁定价格与 K 线比例时自动缩放不起作用（照 TradingView：锁上就关了自动），
 * 引擎里手动拉伸、拖动仍然可以（拉伸改的就是被锁的比例）。
 */
export function priceScaleOptions(
  settings: Record<string, unknown>,
): NonNullable<DeepPartial<ChartOptions>['priceScale']> {
  const lock = settings.lockPriceRatio === true
  return {
    mode: MODES.find((mode) => mode === settings.priceScale) ?? 'normal',
    inverted: settings.invertScale === true,
    autoScale: settings.autoScale !== false && settings.scaleMode !== 'manual' && !lock,
    marginTop: Number(settings.marginTop ?? 5) / 100,
    marginBottom: Number(settings.marginBottom ?? 5) / 100,
    side: priceScaleSide(settings),
    lockRatio: lock,
    mainOnly: settings.scalePriceOnly === true,
  }
}

/**
 * 引擎里主价格轴的自动缩放变了（手动拖价格轴、竖直拖图转手动，双击价格轴、重置回自动）：把设置里的勾对上，图上的状态与设置不能是两回事。
 * 照 TradingView：手动拖价格轴后，价格轴右键菜单里的 Auto (fits data to screen) 自动取消勾选，再点一次回到自动
 * （帮助中心「How to configure your Supercharts」Scales and lines 一节，行为取自 issue #219 与 docs/parity/tradingview.md，2026-10-10 读；
 * 2026-10-14 重读该页被拦，原文待核对）。设置已经是这个状态（自己引起的、锁着比例时本来就不自动）什么也不做。
 * 回到自动时，旧的「缩放：手动」设置也一并改回自动，不然下一次应用设置又把图拉回手动；锁定比例不会在这里出现（锁着时引擎里始终是手动）。
 */
export function syncAutoScale(ctx: PanelContext, on: boolean) {
  if (priceScaleOptions(ctx.settings).autoScale === on) return
  set(ctx, 'autoScale', on)
  if (on && ctx.settings.scaleMode === 'manual') set(ctx, 'scaleMode', 'auto')
}

/** 放在「新价格坐标轴」上的比较图层（它们在副价格轴上，合并时要挪回主价格轴）。 */
const onNewAxis = (layer: Layer) => isCompare(layer) && layer.params?.axis === 'new'

/**
 * 合并所有价格轴（TradingView 的 Merge All Scales Into One）：所有序列共用一条价格轴，放在左边或右边。
 * 做法是主价格轴放到 side 那边，放在新价格坐标轴上的比较品种都改回主图价格轴；指标的副图有自己的价格轴，不在合并之列。
 */
export function mergeScales(ctx: PanelContext, side: ScaleSide) {
  set(ctx, 'priceScaleSide', side)
  for (const layer of ctx.instance.config.layers)
    if (onNewAxis(layer))
      ctx.dispatch({
        type: 'layer',
        id: layer.id,
        params: Object.fromEntries(Object.entries(layer.params ?? {}).filter(([key]) => key !== 'axis')),
      })
}

// 合并所有价格轴：左右两项平铺（#1832：1～2 项的二级菜单拆回上一级），已经合在那一边就置灰。
const mergeEntries = (ctx: PanelContext): MenuEntry[] => {
  const split = ctx.instance.config.layers.some(onNewAxis)
  // 先左后右，照 TradingView 的 Merge All Scales Into One → On The Left / On The Right。
  return (['left', 'right'] as const).map((side): MenuEntry => ({
    type: 'item',
    label: side === 'left' ? t`合并价格轴到左边` : t`合并价格轴到右边`,
    disabled: !split && priceScaleSide(ctx.settings) === side,
    onSelect: () => mergeScales(ctx, side),
  }))
}

/**
 * 「比例」菜单（工具条的比例按钮、图上右键的「比例」子菜单）与价格轴菜单的上半部分，顺序照 TradingView：
 * 自动缩放、锁定价格与 K 线比例、只按主图缩放、反转，坐标，价格轴的位置。
 * 自动缩放与锁定比例互斥：开自动关锁定，开锁定关自动（锁定关掉后自动仍是关的，照 TradingView）。
 */
export function scaleEntries(ctx: PanelContext): MenuEntry[] {
  const { settings } = ctx
  const locked = settings.lockPriceRatio === true
  const auto = settings.autoScale !== false && !locked
  const mode = settings.priceScale
  const side = priceScaleSide(settings)
  const choose = (id: PriceScaleMode) => set(ctx, 'priceScale', id)
  // 对数、百分比、以 100 为基准：再点一次回到常规。
  const flip = (id: PriceScaleMode) => choose(mode === id ? 'normal' : id)
  return [
    {
      type: 'item',
      label: t`自动缩放`,
      checked: auto,
      onSelect: () => {
        set(ctx, 'autoScale', !auto)
        if (!auto) set(ctx, 'lockPriceRatio', false)
      },
    },
    {
      type: 'item',
      label: t`锁定价格与 K 线比例`,
      checked: locked,
      onSelect: () => {
        set(ctx, 'lockPriceRatio', !locked)
        if (!locked) set(ctx, 'autoScale', false)
      },
    },
    {
      type: 'item',
      label: t`只按主图缩放`,
      checked: settings.scalePriceOnly === true,
      onSelect: () => toggle(ctx, 'scalePriceOnly'),
    },
    {
      type: 'item',
      label: t`反转`,
      keys: hotkeyKeys('chart.invertScale'),
      checked: settings.invertScale === true,
      onSelect: () => toggle(ctx, 'invertScale'),
    },
    { type: 'separator' },
    { type: 'item', label: t`常规`, checked: mode === 'normal', onSelect: () => choose('normal') },
    {
      type: 'item',
      label: t`百分比`,
      keys: hotkeyKeys('chart.priceScalePercent'),
      checked: mode === 'percent',
      onSelect: () => flip('percent'),
    },
    { type: 'item', label: t`以 100 为基准`, checked: mode === 'indexed', onSelect: () => flip('indexed') },
    {
      type: 'item',
      label: t`对数`,
      keys: hotkeyKeys('chart.priceScaleLog'),
      checked: mode === 'log',
      onSelect: () => flip('log'),
    },
    { type: 'separator' },
    {
      type: 'item',
      label: side === 'left' ? t`移到右边` : t`移到左边`,
      onSelect: () => set(ctx, 'priceScaleSide', side === 'left' ? 'right' : 'left'),
    },
    ...mergeEntries(ctx),
  ]
}

type AxisKey = 'axisCountdown'
type Part = 'label' | 'line'

const has = (value: unknown, part: Part) => value === 'both' || value === part

/** 倒计时的标签、横线各自开关：设置里是 关 / 标签 / 线 / 两者 一个枚举，菜单里拆成两个勾选。 */
function axisPart(ctx: PanelContext, key: AxisKey, label: string, part: Part): MenuEntry {
  const current = ctx.settings[key]
  const on = has(current, part)
  return {
    type: 'item',
    label,
    checked: on,
    onSelect: () => {
      const next = { label: has(current, 'label'), line: has(current, 'line'), [part]: !on }
      set(ctx, key, next.label && next.line ? 'both' : next.label ? 'label' : next.line ? 'line' : 'off')
    },
  }
}

/** 多选设置里一项的勾：设置里是一个多选下拉，菜单里拆成「标签」「线」下面的勾选项。选出来的列表按 parts 的顺序排。 */
function listPart(
  ctx: PanelContext,
  key: string,
  parts: readonly (readonly [string, unknown])[],
  current: Record<string, boolean>,
  id: string,
  label: string,
): MenuEntry {
  return {
    type: 'item',
    label,
    checked: current[id] === true,
    onSelect: () => {
      const next = { ...current, [id]: !current[id] }
      set(
        ctx,
        key,
        parts.map(([part]) => part).filter((part) => next[part]),
      )
    },
  }
}

const valueLinePart = (ctx: PanelContext, key: 'highLow' | 'bidAsk', id: ValueLinePart, label: string) =>
  listPart(ctx, key, VALUE_LINE_PARTS, valueLineParts(ctx.settings[key]), id, label)

const symbolPart = (ctx: PanelContext, id: SymbolLabelPart, label: string) =>
  listPart(ctx, 'symbolLabel', SYMBOL_LABEL_PARTS, symbolLabelParts(ctx.settings), id, label)

const studyPart = (ctx: PanelContext, id: StudyLabelPart, label: string) =>
  listPart(ctx, 'studyLabels', STUDY_LABEL_PARTS, studyLabelParts(ctx.settings), id, label)

/**
 * 价格轴的右键菜单（TradingView 在价格轴上右键有自己的菜单，不是图表菜单）：比例的全部项，加上标签与线的开关、重置价格轴。
 * chart：这张图的引擎，没有（还没连上数据）时重置置灰。
 */
export function priceAxisEntries(ctx: PanelContext, chart: ChartApi | undefined): MenuEntry[] {
  return [
    ...scaleEntries(ctx),
    { type: 'separator' },
    {
      type: 'submenu',
      label: t`标签`,
      entries: [
        symbolPart(ctx, 'name', t`品种名`),
        symbolPart(ctx, 'value', t`最新价`),
        studyPart(ctx, 'name', t`指标名`),
        studyPart(ctx, 'value', t`指标值`),
        valueLinePart(ctx, 'highLow', 'value', t`最高 / 最低`),
        valueLinePart(ctx, 'bidAsk', 'value', t`买一 / 卖一`),
        axisPart(ctx, 'axisCountdown', t`倒计时`, 'label'),
      ],
    },
    {
      type: 'submenu',
      label: t`线`,
      entries: [
        symbolPart(ctx, 'line', t`最新价`),
        valueLinePart(ctx, 'highLow', 'line', t`最高 / 最低`),
        valueLinePart(ctx, 'bidAsk', 'line', t`买一 / 卖一`),
      ],
    },
    { type: 'separator' },
    { type: 'item', label: t`重置价格轴`, disabled: !chart, onSelect: () => chart?.setAutoScale(true) },
  ]
}

/** 副价格轴（新价格坐标轴）上右键：它是常规坐标、自己缩放，设置都在主价格轴上，这里只有合并。 */
export const secondaryAxisEntries = (ctx: PanelContext): MenuEntry[] => mergeEntries(ctx)
