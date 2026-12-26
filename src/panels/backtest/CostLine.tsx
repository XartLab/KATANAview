// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { MAX_COMMISSION_PERCENT, MAX_SLIPPAGE_TICKS } from '../../analysis/script/definition'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { SaveCosts } from './use-cost-lever'

// 一份回测按什么成本算的，和在哪儿改。报告每一页、参数优化、Pine 策略都用这两个，改的是同一份（图表设置里），图上跟着重跑。

/** 算了哪些、按什么算的，没算的照实写；missing 是有没算的。 */
export function useCostText() {
  const { t } = useLingui()
  return (run: StrategyRun): { text: string; missing: boolean } => {
    const { costs, status } = run
    if (!costs) return { text: '', missing: false }
    const { commission, commissionFrom, slippage, slippageFrom, funding } = costs
    const ashare = run.constraints?.kind === 'applied'
    const fee = ashare
      ? t`手续费按 A 股费率`
      : commissionFrom === 'none'
        ? t`没算手续费`
        : commission === null
          ? t`手续费按脚本里的写法`
          : commissionFrom === 'venue'
            ? t`手续费按 OKX 普通用户吃单费率 ${commission}%`
            : t`手续费每笔成交 ${commission}%`
    const slip = slippage === null ? t`滑点按脚本里的写法` : slippage > 0 ? t`滑点 ${slippage} 跳` : t`没算滑点`
    const short = status.kind === 'done' && status.result.funding?.kind === 'missing'
    const paid =
      funding === 'none'
        ? null
        : funding === 'off'
          ? t`没算资金费（关了）`
          : funding === 'engine'
            ? t`没算资金费（Pine 引擎不支持）`
            : funding === 'failed'
              ? t`没算资金费（历史没取到）`
              : short
                ? t`没算资金费（历史不够长）`
                : t`算了资金费`
    return {
      text: [fee, slip, paid].filter((part) => part !== null).join(' · '),
      missing:
        (!ashare && commissionFrom === 'none') ||
        (slippage === 0 && slippageFrom !== 'user') ||
        (funding !== 'none' && (funding !== 'wanted' || short)),
    }
  }
}

export function CostLine({ run }: { run: StrategyRun }) {
  const { text, missing } = useCostText()(run)
  if (!text) return null
  return (
    <p className="kc-backtest-note" data-costs={missing ? 'missing' : 'counted'}>
      {text}
    </p>
  )
}

/** 手续费和滑点两个数字框。 */
export function CostInputs({ run, save, disabled = false }: { run: StrategyRun; save: SaveCosts; disabled?: boolean }) {
  const { t } = useLingui()
  const { costs } = run
  if (!costs) return null
  const tick = Number(run.request?.tickSize ?? run.slippage?.tick) > 0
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
