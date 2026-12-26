// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { Objective } from './optimize-model'

/** 脚本参数给人看的名字：内置示例和动量策略的写成界面语言，用户自己的脚本照它声明里的标题。 */
export function useInputName(): (title: string) => string {
  const { t } = useLingui()
  const names: Readonly<Record<string, string>> = {
    'Fast length': t`快线长度`,
    'Slow length': t`慢线长度`,
    'Entry breakout': t`进场突破根数`,
    'Exit breakout': t`出场突破根数`,
    'Lookback bars': t`回看根数`,
    'Volatility window': t`波动窗口`,
    'Target volatility': t`目标波动率`,
    'Max leverage': t`杠杆上限`,
  }
  return (title) => names[title] ?? title
}

export function useObjectiveNames(): Record<Objective, string> {
  const { t } = useLingui()
  return {
    profit: t`收益率`,
    sharpe: t`夏普`,
    profitFactor: t`盈利因子`,
    returnToDrawdown: t`收益回撤比`,
    drawdown: t`最大回撤`,
  }
}

export function useDuration(): (ms: number) => string {
  const { t } = useLingui()
  return (ms) => {
    const seconds = Math.max(1, Math.round(ms / 1000))
    return seconds < 90 ? t`${seconds} 秒` : t`${Math.round(seconds / 60)} 分钟`
  }
}
