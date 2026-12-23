// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { signalLabel } from './trade-kline-model'

/**
 * 交易里的信号名写成什么（#3028 评审）：内置示例写译名（「涨停」）；用户脚本、Pine 策略里作者起的名字原样写、加引号
 * （「Limit-up」，英文界面 “Limit-up”），看得出是信号名而不是界面文案；没名字写序号。来源怎么分见 trade-kline-model 的 signalLabel。
 * 交易列表的悬停提示与 K 线弹层共用这一份。
 */
export function useSignalText(run: Pick<StrategyRun, 'signals' | 'signalMessages'>): (index: number) => string {
  const { t, i18n } = useLingui()
  return (index) => {
    const label = signalLabel(index, run.signals, run.signalMessages)
    if (label.kind === 'builtin') return i18n._(label.message)
    if (label.kind === 'numbered') return `#${label.index}`
    const name = label.name
    return t({ message: `「${name}」`, context: '策略作者起的信号名，原样加引号' })
  }
}
