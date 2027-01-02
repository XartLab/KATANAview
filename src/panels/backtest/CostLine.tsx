// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { MAX_COMMISSION_PERCENT, MAX_SLIPPAGE_TICKS } from '../../analysis/script/definition'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { useCostText } from '../kit/order/use-cost-text'
import { leverageOf } from './leverage-model'
import { LeverageText } from './LeverageText'
import type { SaveCosts } from './use-cost-lever'

// 一份回测按什么成本算的，和在哪儿改。报告每一页、参数优化、Pine 策略都用这两个，改的是同一份（图表设置里），图上跟着重跑。

/** 一份回测的成本写成一句话；没有成本设置的是空的。 */
export function useRunCostText() {
  const costText = useCostText()
  return ({ costs, constraints, status }: StrategyRun) =>
    costs
      ? costText(costs, {
          ashare: constraints?.kind === 'applied',
          fundingShort: status.kind === 'done' && status.result.funding?.kind === 'missing',
        })
      : { text: '', missing: false }
}

const SHORT = { kind: 'missing', from: null, need: 0 } as const
/** 同一份成本，但资金费历史不够、没算进去。只拿来写成本那句话。 */
export const fundingLeftOut = (run: StrategyRun): StrategyRun => ({
  ...run,
  status: { kind: 'done', result: { trades: [], fills: [], equity: [], skipped: [], funding: SHORT } },
})

export function CostLine({ run }: { run: StrategyRun }) {
  const { text, missing } = useRunCostText()(run)
  const { status, prices } = run
  const result = status.kind === 'done' ? status.result : null
  const leverage = useMemo(() => result && leverageOf(result, prices?.closes ?? []), [result, prices])
  if (!text && !leverage) return null
  return (
    <p className="kc-backtest-note" data-costs={missing ? 'missing' : 'counted'}>
      {text}
      {text && leverage && ' · '}
      <LeverageText leverage={leverage} />
    </p>
  )
}

/** 手续费和滑点两个数字框。 */
export function CostInputs({ run, save, disabled = false }: { run: StrategyRun; save: SaveCosts; disabled?: boolean }) {
  const { t } = useLingui()
  const { costs } = run
  if (!costs) return null
  const tick = Number(run.request?.tickSize ?? run.pineMarket?.tickSize ?? run.slippage?.tick) > 0
  const own = t`按脚本`
  const changed = costs.commissionFrom === 'user' || costs.slippageFrom === 'user'
  return (
    <span className="kc-bt-rules" role="group" aria-label={t`成本`}>
      {run.constraints?.kind !== 'applied' && (
        <NumberInput
          size="sm"
          width={196}
          caption={t`手续费（每笔成交）`}
          unit="%"
          label={t`手续费，每笔成交额的百分比`}
          // 脚本自己算的读不出数：框里写「按脚本」，填一个数就换掉它。
          value={costs.commission ?? OWN}
          {...(costs.commission === null ? { autoValue: OWN, autoText: own } : {})}
          min={costs.commission === null ? OWN : 0}
          max={MAX_COMMISSION_PERCENT}
          step={0.01}
          disabled={disabled}
          onValueChange={(value) => value >= 0 && save({ commission: value })}
        />
      )}
      <NumberInput
        size="sm"
        width={124}
        caption={t`滑点`}
        unit={t({ message: '跳', context: 'unit' })}
        label={t`滑点（最小价位的跳数）`}
        value={costs.slippage ?? OWN}
        {...(costs.slippage === null ? { autoValue: OWN, autoText: own } : {})}
        min={costs.slippage === null ? OWN : 0}
        max={MAX_SLIPPAGE_TICKS}
        step={1}
        disabled={disabled || !tick}
        onValueChange={(value) => value >= 0 && save({ slippage: value })}
      />
      {changed && (
        <Button
          size="sm"
          disabled={disabled}
          onClick={() => save({ commission: undefined, slippage: undefined })}
        >{t`还原成本`}</Button>
      )}
    </span>
  )
}
const OWN = -1
