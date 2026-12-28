// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { DetailLevel, DetailLevelGroup } from './symbol-details-model'

// 关键价位的中文名（#2572）：图表包只给种类码（id）与英文名，界面按 id 取当前语言的文字。中文名照 TSP 的 levels.py 的 label；
// 「组」是价位的来源（成交密集区、枢轴点……），名字里的具体一条是它是什么（POC、R1、60 日新高……）。在渲染时现读，切语言跟着变。

/** 价位组的名字：TSP 的 LEVEL_TYPES，成交密集区那一组 TSP 叫「压力支撑」，这里照对齐卡写「成交密集区」。 */
export function levelGroupName(group: DetailLevelGroup): string {
  switch (group) {
    case 'sr':
      return t`成交密集区`
    case 'pivot':
      return t`枢轴点`
    case 'extreme':
      return t`前高前低`
    case 'boll':
      return t`布林带`
    case 'keltner_s':
      return t`Keltner 短期`
    case 'keltner_m':
      return t`Keltner 中期`
    case 'keltner_l':
      return t`Keltner 长期`
    case 'atr_stop':
      return t`ATR 波动通道`
    case 'gap':
      return t`缺口位`
    case 'fib':
      return t`斐波那契`
    case 'round':
      return t`整数关口`
    case 'limit':
      return t`涨跌停价`
  }
}

/** 一条价位的名字。 */
export function levelName(level: Pick<DetailLevel, 'id' | 'group' | 'value'>): string {
  const { id } = level
  switch (id) {
    case 'poc':
      return t`成交密集区 POC`
    case 'node':
      return t`成交密集区`
    case 'P':
      return t`枢轴位 P`
    case 'swing-high':
      return t`前高`
    case 'swing-low':
      return t`前低`
    case 'boll-upper':
      return t`布林上轨`
    case 'boll-lower':
      return t`布林下轨`
    case 'boll-mid':
      return t`布林中轨`
    case 'atr+2':
      return t`ATR 上轨 +2`
    case 'atr+1.5':
      return t`ATR 上轨 +1.5`
    case 'atr-1.5':
      return t`ATR 下轨 −1.5`
    case 'atr-2':
      return t`ATR 下轨 −2`
    case 'gap-up':
      return t`向上缺口`
    case 'gap-down':
      return t`向下缺口`
    case 'limit-up':
      return t`涨停价`
    case 'limit-down':
      return t`跌停价`
    case 'round':
      return t`整数关口`
    case 'keltner-upper': {
      const group = levelGroupName(level.group)
      return t`${group}上轨`
    }
    case 'keltner-lower': {
      const group = levelGroupName(level.group)
      return t`${group}下轨`
    }
  }
  const tier = /^([RS])(\d)$/.exec(id)
  if (tier) return tier[1] === 'R' ? t`压力位 ${id}` : t`支撑位 ${id}`
  const days = /^(high|low)(\d+)$/.exec(id)
  if (days) {
    const count = days[2]
    return days[1] === 'high' ? t`${count} 日新高` : t`${count} 日新低`
  }
  const fib = /^fib(.+)$/.exec(id)
  if (fib) {
    const percent = fib[1]
    return t`斐波那契 ${percent}%`
  }
  return id
}
