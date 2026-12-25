// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { NumberInput } from '../../ui/NumberInput'
import { useFactorDate, type FactorDate } from '../kit/market/use-factor-date'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { PanelContext } from '../kit/types'
import { EXIT_OFF, SLIPPAGE_FROM_SCRIPT } from './exit-model'
import '../../styles/backtest-rules.css'

// 回测设置里的离场规则与滑点（#3039）：照 TradingView 策略属性页的思路（止损止盈、滑点是策略的成交属性，改了图上的策略立刻重跑），
// 但不开对话框，直接放在回测设置那一行：数字框写 0 就是关（框里写「关」），滑点写 -1 是按脚本声明。
// 原生 <dialog> 里的下拉点不中选项（KatanaUI #542），这里全用数字框，没有这个问题。

/** 面板设置 → 数字框的值（没存过是默认的「关」）。 */
const read = (value: unknown, fallback: number) => (typeof value === 'number' ? value : fallback)

export function BacktestRules({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const set = (key: string) => (value: number) => ctx.dispatch({ type: 'set', key, value })
  const off = t({ message: '关', context: 'exit rule off' })
  return (
    <span className="kc-bt-rules" role="group" aria-label={t`离场与滑点`}>
      <NumberInput
        size="sm"
        width={104}
        caption={t`止损`}
        unit="%"
        label={t`止损（持仓成本下方 %）`}
        value={read(ctx.settings.stopLoss, EXIT_OFF)}
        min={0}
        max={99}
        step={0.5}
        autoValue={EXIT_OFF}
        autoText={off}
        onValueChange={set('stopLoss')}
      />
      <NumberInput
        size="sm"
        width={104}
        caption={t`止盈`}
        unit="%"
        label={t`止盈（持仓成本上方 %）`}
        value={read(ctx.settings.takeProfit, EXIT_OFF)}
        min={0}
        max={999}
        step={0.5}
        autoValue={EXIT_OFF}
        autoText={off}
        onValueChange={set('takeProfit')}
      />
      <NumberInput
        size="sm"
        width={124}
        caption={t`最长持有`}
        unit={t({ message: '交易日', context: 'unit' })}
        label={t`最长持有几个交易日`}
        value={read(ctx.settings.maxHold, EXIT_OFF)}
        min={0}
        max={10_000}
        step={1}
        autoValue={EXIT_OFF}
        autoText={off}
        onValueChange={set('maxHold')}
      />
      <NumberInput
        size="sm"
        width={124}
        caption={t`滑点`}
        unit={t({ message: '跳', context: 'unit' })}
        label={t`滑点（最小价位的跳数）`}
        value={read(ctx.settings.slippage, SLIPPAGE_FROM_SCRIPT)}
        min={-1}
        max={100}
        step={1}
        autoValue={SLIPPAGE_FROM_SCRIPT}
        autoText={t`按脚本`}
        onValueChange={set('slippage')}
      />
    </span>
  )
}

/** 价格口径的一句话：按什么复权回测、最近一次因子哪天（复权时才取因子）。 */
export function useBasisText(run: StrategyRun): { text: string; adjusted: boolean } | null {
  const { t } = useLingui()
  const basis = run.basis
  const factor = useFactorDate(run.symbol, basis?.source ?? null, basis?.adjust ?? 'none')
  if (!basis) return null
  const factorText = (date: FactorDate): string => {
    if (date.state === 'loading') return t`因子日期取数中`
    if (date.state === 'unknown') return t`因子日期未知`
    if (date.time === null) return t`区间内无除权`
    return t`最近一次因子 ${new Date(date.time).toISOString().slice(0, 10)}`
  }
  if (basis.adjust === 'none') return { text: t`按不复权价回测`, adjusted: false }
  const mode = basis.adjust === 'forward' ? t`按前复权价回测` : t`按后复权价回测`
  return { text: `${mode} · ${factorText(factor)}`, adjusted: true }
}

/** 标题旁的口径小字：跟图上的复权开关走，切了开关这里跟着变。 */
export function PriceBasisNote({ run }: { run: StrategyRun }) {
  const { t } = useLingui()
  const basis = useBasisText(run)
  if (!basis) return null
  return (
    <span
      className="kc-bt-basis"
      data-adjusted={basis.adjusted}
      data-testid="backtest-price-basis"
      title={t`回测用的就是图上这段 K 线：图上切复权，回测跟着重跑`}
    >
      {basis.text}
    </span>
  )
}
