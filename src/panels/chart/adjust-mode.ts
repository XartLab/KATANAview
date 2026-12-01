// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connection'
import type { Adjust } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { ADJUST_MODES } from '@katanaview/market/wire'
import { sourceFor, type DataSource } from '../../connections/sources'
import type { PanelHost } from '../kit/host'
import { usePanelSource } from '../kit/resolve-symbol'
import type { Layer, PanelContext, Settings } from '../kit/types'
import { chartRule, type TradeFeed } from './shared'

// 复权（#460）：图表的设置项 adjust（不复权 / 前复权 / 后复权），照 TradingView 底栏的「调整股息」（adj）开关。
// 复权由数据源在本机服务里按比例口径算好（市场包 adjust.ts），图表只把方式带进 getBars / subscribeBars。
// 数据源没声明支持复权时不出开关，存着的值也不带出去：图上是不复权的价，不让人以为复权了。

const isAdjust = (value: unknown): value is Adjust => (ADJUST_MODES as readonly unknown[]).includes(value)

/** 设置里存的复权方式（认不得的按不复权）。 */
export const adjustSetting = (settings: Settings): Adjust => (isAdjust(settings.adjust) ? settings.adjust : 'none')

/**
 * 这张图的柱从逐笔建时（非时间柱、Order Flow、日内的足迹或要逐笔的指标，见 shared.ts 的 chartRule）复权管不着：逐笔是成交价，
 * 没有复权的 K 线可取。返回灰掉开关与设置项时写的原因；柱走数据源的 K 线时是 null。判断跟 ChartBody 选取数路径用同一个 chartRule，
 * 不会出现「开关开着、柱没复权」（#460 审查）。
 */
export function adjustBlocked(settings: Settings, layers: readonly Layer[], feed?: TradeFeed): string | null {
  return chartRule(settings, layers, feed) === null ? null : t`这张图的柱从逐笔建，没有复权`
}

type AdjustSource = Pick<DataSource, 'adjust'> & Partial<Pick<DataSource, 'feed'>>

/** 这张图实际带给数据源的复权方式：数据源不支持复权、或柱从逐笔建（adjustBlocked）时是不复权。 */
export function effectiveAdjust(settings: Settings, source: AdjustSource | null, layers: readonly Layer[]): Adjust {
  if (source?.adjust !== true || adjustBlocked(settings, layers, source.feed?.()) !== null) return 'none'
  return adjustSetting(settings)
}

/**
 * 底栏 ADJ 开关点一下之后的复权方式：开着（前复权或后复权）就关成不复权；关着就开成前复权
 * （TradingView 的 adj 只有开关两态，开就是把历史价按分红往前调，对应前复权；后复权在设置 › 来源里选）。
 */
export const toggledAdjust = (current: Adjust): Adjust => (current === 'none' ? 'forward' : 'none')

/**
 * 图上的价乘了复权因子（后复权）：图上的坐标不是成交价，从图上取价的入口（价格轴的「+」、右键的下单与告警、拖委托线改价）都要关掉，
 * 不然下出去的单、建的告警价差着一个因子（#460 审查）。前复权的最后一段就是真实价，但更早的不是：前复权照样能点，跟 TradingView 一样。
 */
export const rescaledPrices = (settings: Settings, source: AdjustSource | null, layers: readonly Layer[]): boolean =>
  effectiveAdjust(settings, source, layers) === 'backward'

/** 菜单打开那一刻（不订阅）这张图是不是后复权。 */
export function rescaledNow(host: PanelHost, ctx: PanelContext): boolean {
  const symbol = ctx.instance.symbol
  if (symbol === null) return false
  const source = sourceFor(symbol, openSourceIds(host.store.get().prefs.connections), ctx.instance.id)
  return rescaledPrices(ctx.settings, source, ctx.instance.config.layers)
}

/** 组件里订阅着看这张图是不是后复权。 */
export function useRescaled(ctx: PanelContext): boolean {
  return rescaledPrices(ctx.settings, usePanelSource(ctx.instance.symbol, ctx.instance.id), ctx.instance.config.layers)
}

/** 后复权时从图上取价的入口灰着，写这句原因。 */
export const rescaledHint = (): string => t`后复权时图上的价不是成交价，切回不复权或前复权再下单`
