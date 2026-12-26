// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { bpText as bp, costBins, placeOf, toPercent, valueAt, type CostBin } from './cost-model'
import { money, signed } from '../kit/number-text'
import type { CostLever } from './use-cost-lever'
import '../../styles/cost-lever.css'

// 成本拨杆的下半（#1105）：每笔毛利的分布（竖线是现在的成本，可以拖）和从毛利走到净盈亏的几步。

const pct = (share: number) => `${(share * 100).toFixed(0)}%`
const edgeText = (value: number) =>
  Math.abs(value) >= 10_000 ? `${value < 0 ? '-' : ''}∞` : Math.abs(value) === 1000 ? `${value / 1000}k` : String(value)

export function CostBreakdown({
  lever,
  bin,
  onBin,
}: {
  lever: CostLever
  /** 选中的那一格；null 是没选。 */
  bin: Pick<CostBin, 'from' | 'to'> | null
  onBin: (bin: CostBin | null) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const plot = useRef<HTMLDivElement>(null)
  const { view, commissionMax } = lever
  const { closed } = view
  if (view.turnover <= 0) return null
  const cost = view.commissionBp + view.slippageBp
  const bins = costBins(closed, commissionMax + 10)
  const most = Math.max(1, ...bins.map((item) => item.count))
  const line = placeOf(bins, cost)
  const below = closed.filter((item) => item.edge < item.cost).length
  // 线是手续费加滑点：滑点留在原处，动的是手续费。
  const feeAt = (value: number) =>
    toPercent(Math.round(Math.min(commissionMax, Math.max(0, value - view.slippageBp)) * 10) / 10)
  const pointed = (event: PointerEvent) => {
    const box = plot.current!.getBoundingClientRect()
    return feeAt(valueAt(bins, (event.clientX - box.left) / box.width))
  }
  const key = (event: KeyboardEvent) => {
    const step = { ArrowRight: 0.1, ArrowUp: 0.1, ArrowLeft: -0.1, ArrowDown: -0.1, PageUp: 1, PageDown: -1 }[event.key]
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? Infinity : step === undefined ? null : cost + step
    if (target === null) return
    event.preventDefault()
    lever.settle({ commission: feeAt(target) })
  }
  const { times } = lever.run
  const [bars, from, to] = [times.length, formatDateTime(times[0]!, zone), formatDateTime(times.at(-1)!, zone)]
  const turnover = money(view.turnover)
  const steps = [
    {
      id: 'gross',
      label: t`毛利`,
      how: t({ message: '不扣手续费、滑点和资金费的盈亏，含未平仓的浮动盈亏', context: 'tooltip' }),
      from: 0,
      to: view.gross,
    },
    {
      id: 'commission',
      label: t`手续费`,
      how: t({ message: `成交额 ${turnover} × ${bp(view.commissionBp)}`, context: 'tooltip' }),
      from: view.gross,
      to: view.gross - view.commission,
    },
    {
      id: 'slippage',
      how: t({ message: `成交额 ${turnover} × ${bp(view.slippageBp)}，挂单成交不算`, context: 'tooltip' }),
      label: t`滑点`,
      from: view.gross - view.commission,
      to: view.gross - view.commission - view.slippage,
    },
    ...(lever.funding.kind === 'none' || lever.funding.kind === 'off'
      ? []
      : [
          {
            id: 'funding',
            how: t({
              message: '每次结算时的持仓 × 当时的价 × 费率，费率为正时多头付；数据来自 OKX',
              context: 'tooltip',
            }),
            label: t`资金费`,
            from: view.gross - view.commission - view.slippage,
            to: view.funding === null ? null : view.net,
          },
        ]),
    {
      id: 'net',
      label: t`净盈亏`,
      how: t({ message: `毛利减去上面几项，${bars} 根 K 线，${from} 至 ${to}`, context: 'tooltip' }),
      from: 0,
      to: view.net,
    },
  ]
  const levels = steps.flatMap((step) => [step.from, step.to ?? step.from])
  const lowest = Math.min(0, ...levels)
  const span = Math.max(0, ...levels) - lowest || 1
  const at = (value: number) => ((value - lowest) / span) * 100
  const share = pct(closed.length > 0 ? below / closed.length : 0)
  return (
    <div className="kc-cost-charts">
      <figure className="kc-cost-dist" aria-label={t`每笔毛利的分布`}>
        <figcaption>
          <b>{closed.length > 0 ? t`${share} 的笔数不够付成本` : t`还没有平仓的交易`}</b>
          <span
            title={t({
              message: '每笔的盈亏除以它的成交额，不扣手续费和滑点；格子近 0 处密、远处疏。未平仓的不在里面。',
              context: 'tooltip',
            })}
          >
            {t`每笔每边毛利（bp），共 ${closed.length} 笔`}
          </span>
        </figcaption>
        <div className="kc-cost-plot" ref={plot}>
          {bins.map((item) => {
            const from = edgeText(item.from)
            const to = edgeText(item.to)
            const picked = bin?.from === item.from && bin.to === item.to
            // 每笔付的成本不一样，一格里不够付的占多少就红多少，不按竖线切。
            const cut = item.count > 0 ? (item.lost / item.count) * 100 : 0
            return (
              <button
                key={item.from}
                type="button"
                className="kc-cost-bin"
                aria-pressed={picked}
                aria-label={t`${from} 到 ${to} bp，${item.count} 笔`}
                title={t`${from} 到 ${to} bp，${item.count} 笔`}
                disabled={item.count === 0 && !picked}
                onClick={() => onBin(picked ? null : item)}
              >
                <i
                  style={{
                    height: `${(item.count / most) * 100}%`,
                    background: `linear-gradient(to right, var(--pnl-down) ${cut}%, var(--pnl-up) ${cut}%)`,
                  }}
                />
              </button>
            )
          })}
          <div
            className="kc-cost-line"
            style={{ left: `${line * 100}%` }}
            role="slider"
            tabIndex={0}
            aria-label={t`每边成本（bp），拖动改手续费`}
            aria-valuemin={Number(view.slippageBp.toFixed(1))}
            aria-valuemax={Number((commissionMax + view.slippageBp).toFixed(1))}
            aria-valuenow={Number(cost.toFixed(1))}
            aria-valuetext={bp(cost)}
            onKeyDown={key}
            onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) lever.drag({ commission: pointed(event) })
            }}
            onPointerUp={() => lever.settle({ commission: lever.costs.commission })}
          >
            <span
              title={t({
                message: '全部成交额平均下来的每边成本。每笔够不够付，按它自己的成本算。',
                context: 'tooltip',
              })}
              className={line > 0.7 ? 'is-left' : undefined}
            >
              {bp(cost)}
            </span>
          </div>
        </div>
        <div className="kc-cost-axis" aria-hidden="true">
          {bins.map((item) => (
            <span key={item.from}>{edgeText(item.from)}</span>
          ))}
        </div>
      </figure>
      <dl className="kc-cost-steps" aria-label={t`从毛利到净盈亏`}>
        {steps.map(({ id, label, how, from, to }) => (
          <div key={id} data-step={id} title={how}>
            <dt>{label}</dt>
            <dd className="kc-cost-track">
              {to !== null && to !== from && (
                <i
                  className={(id === 'gross' || id === 'net' ? to : to - from) < 0 ? 'is-down' : 'is-up'}
                  style={{ left: `${at(Math.min(from, to))}%`, width: `${(Math.abs(to - from) / span) * 100}%` }}
                />
              )}
            </dd>
            <dd className="kc-cost-amount">{to === null ? '?' : signed(id === 'net' ? to : to - from)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
