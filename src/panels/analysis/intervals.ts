// SPDX-License-Identifier: AGPL-3.0-only
import { timeframes } from '../kit/timeframe-presets'

/** 分析组件的周期：分钟到月（秒线一根太短，算不出有意义的收益分布）。面板设置与「我的工具」的默认周期共用。 */
export const intervals = () => timeframes().filter(([id]) => !id.startsWith('S'))
