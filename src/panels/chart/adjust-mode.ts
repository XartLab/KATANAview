// SPDX-License-Identifier: AGPL-3.0-only
import type { Adjust } from '@katanaview/chart'
import { ADJUST_MODES } from '@katanaview/market/wire'
import type { DataSource } from '../../connections/sources'
import type { Settings } from '../kit/types'

// 复权（#460）：图表的设置项 adjust（不复权 / 前复权 / 后复权），照 TradingView 底栏的「调整股息」（adj）开关。
// 复权由数据源在本机服务里按比例口径算好（市场包 adjust.ts），图表只把方式带进 getBars / subscribeBars。
// 数据源没声明支持复权时不出开关，存着的值也不带出去：图上是不复权的价，不让人以为复权了。

const isAdjust = (value: unknown): value is Adjust => (ADJUST_MODES as readonly unknown[]).includes(value)

/** 设置里存的复权方式（认不得的按不复权）。 */
export const adjustSetting = (settings: Settings): Adjust => (isAdjust(settings.adjust) ? settings.adjust : 'none')

/** 这张图实际带给数据源的复权方式：数据源不支持复权、或画的是从逐笔建的非时间柱时是不复权。 */
export function effectiveAdjust(settings: Settings, source: Pick<DataSource, 'adjust'> | null): Adjust {
  if (source?.adjust !== true || settings.barType !== 'time') return 'none'
  return adjustSetting(settings)
}

/**
 * 底栏 ADJ 开关点一下之后的复权方式：开着（前复权或后复权）就关成不复权；关着就开成前复权
 * （TradingView 的 adj 只有开关两态，开就是把历史价按分红往前调，对应前复权；后复权在设置 › 来源里选）。
 */
export const toggledAdjust = (current: Adjust): Adjust => (current === 'none' ? 'forward' : 'none')
