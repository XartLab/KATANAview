// SPDX-License-Identifier: AGPL-3.0-only
import { PnlText } from '@katana-ui/react/quotes'
import { useLingui } from '@lingui/react/macro'
import { formatDate } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Slider } from '../../ui/Slider'
import { Toggle } from '../../ui/Toggle'
import { bpText as bp, toBp, toPercent } from './cost-model'
import { money, signed } from '../kit/number-text'
import type { CostLever } from './use-cost-lever'
import '../../styles/cost-lever.css'

// 成本拨杆（#1105）：每笔成本涨到多少就不赚钱。这里是答案和两个滑块，
// 分布和分步在 CostBreakdown，两条权益线画在回测面板原来的权益图里。

export function CostHead({ lever }: { lever: CostLever }) {
  const { t } = useLingui()
  // 不收成本也不赚：是毛利就亏，还是被资金费吃光。
  const noBreakEven = ({ net, funding }: { net: number; funding: number | null }) => {
    const gross = net - (funding ?? 0)
    const loss = money(-gross)
    const afterFunding = money(-net)
    return gross > 0
      ? t`手续费和滑点一分不收，付完资金费也亏 ${afterFunding}，费率再低也回不了本。`
      : gross < 0
        ? t`不算成本就已经亏 ${loss}，费率再低也回不了本。`
        : t`不算成本刚好不赚不亏，收一点成本就亏。`
  }
  const { view, costs, tick, funding, breakEven, commissionMax, slippageScale: scale } = lever
  const cost = view.commissionBp + view.slippageBp
  if (view.turnover <= 0)
    return (
      <section className="kc-cost" aria-label={t`成本拨杆`}>
        <p className="kc-cost-answer">{t`这段行情没有成交，没有成本可算。`}</p>
      </section>
    )
  const at = typeof breakEven === 'object' && breakEven.at !== null ? breakEven : null
  const point = at && (at.about ? t`约 ${bp(at.at!)}` : bp(at.at!))
  // 重跑过的看净盈亏正负，免得差一点点时这句话和旁边的数打架；估算时按成本比。
  const losing = at && (lever.exact ? view.net < 0 : cost > at.at!)
  const away = at && bp(Math.abs(cost - at.at!))
  const answer =
    breakEven === 'loading'
      ? t`正在找平衡点。`
      : breakEven === 'failed'
        ? t`平衡点没算出来。`
        : at
          ? losing
            ? t`每边成本要低于 ${point} 才不亏，现在多了 ${away}。`
            : t`每边成本涨到 ${point} 才开始亏，现在还差 ${away}。`
          : noBreakEven(breakEven)
  return (
    <section className="kc-cost" aria-label={t`成本拨杆`} data-cost-state={lever.exact ? 'exact' : 'estimate'}>
      <div className="kc-cost-top">
        <span className="kc-cost-net" data-cost="net">
          {t`净盈亏`} <PnlText value={view.net}>{signed(view.net)}</PnlText>
        </span>
        <span
          data-cost="break-even"
          title={t({
            message:
              '每边成本涨到这个数，重跑一遍盈亏正好是零。按成本全是手续费找；写「约」的，成交数量会随成本变，换成滑点会差一点。每边是一次买或一次卖，1bp 是万分之一。',
            context: 'tooltip',
          })}
        >
          {t`平衡点`} <b>{typeof breakEven === 'string' ? '…' : (point ?? t`没有`)}</b>
        </span>
        <span data-cost="current">
          {t`现在`} <b>{bp(cost)}</b>
        </span>
        <span
          className="kc-cost-state"
          data-cost="basis"
          title={t({
            message: '估算按原来的成交数量换成本。松手后带新成本重跑一遍，数量会跟着权益变，所以可能差一点。',
            context: 'tooltip',
          })}
        >
          {lever.exact ? t`已重算` : lever.updating ? t`估算 · 正在重算` : t`估算`}
        </span>
        <span className="kc-cost-actions">
          {funding.kind !== 'none' && (
            <span className="kc-backtest-opt">
              {t`资金费`}
              <Toggle
                label={t`计入资金费`}
                checked={funding.kind === 'ok'}
                disabled={funding.kind !== 'ok' && funding.kind !== 'off'}
                onChange={lever.setFunding}
              />
            </span>
          )}
          {lever.changed && <Button size="sm" onClick={lever.reset}>{t`还原`}</Button>}
        </span>
      </div>
      <p className="kc-cost-answer" data-cost="answer" aria-live="polite">
        {answer}
      </p>
      <div className="kc-cost-sliders">
        <label>
          <span>{t`手续费`}</span>
          <Slider
            label={t`每边手续费（bp）`}
            value={toBp(costs.commission)}
            min={0}
            max={commissionMax}
            step={0.1}
            onValue={(value) => lever.drag({ commission: toPercent(value) })}
            onCommit={(value) => lever.settle({ commission: toPercent(value) })}
          />
          <b>{bp(toBp(costs.commission))}</b>
        </label>
        <label>
          <span>{t`滑点`}</span>
          <Slider
            label={t`每边滑点（跳）`}
            value={costs.slippage}
            min={0}
            max={scale.max}
            step={scale.step}
            disabled={tick <= 0}
            onValue={(value) => lever.drag({ slippage: value })}
            onCommit={(value) => lever.settle({ slippage: value })}
          />
          <b title={t({ message: '挂单成交不算滑点', context: 'tooltip' })}>
            {tick > 0 ? t`${bp(view.slippageBp)} · ${costs.slippage} 跳` : '—'}
          </b>
        </label>
      </div>
      <FundingNote lever={lever} />
    </section>
  )
}

function FundingNote({ lever: { funding } }: { lever: CostLever }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  if (funding.kind === 'ok' || funding.kind === 'none' || funding.kind === 'off') return null
  return (
    <p className="kc-backtest-note" data-funding={funding.kind}>
      {funding.kind === 'failed'
        ? t`资金费历史没取到，净盈亏里没算资金费。`
        : funding.from === null
          ? t`这段时间没有资金费历史，净盈亏里没算资金费。`
          : funding.from > funding.need
            ? t`资金费历史从 ${formatDate(funding.from, zone)} 才有，${formatDate(funding.need, zone)} 起的持仓补不上，净盈亏里没算资金费。`
            : t`资金费历史缺了几期，净盈亏里没算资金费。`}
    </p>
  )
}
