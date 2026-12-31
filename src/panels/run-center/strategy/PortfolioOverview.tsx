// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { formatDate } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { codeOf, pct } from '../../ledger-tables/rebalance-rows'
import { covariance, factorRisk } from './portfolio-optimizer'
import { exposurePath } from './exposure-path'
import './portfolio-overview.css'

const keys = ['goal', 'actual', 'current', 'rounded', 'proposal'] as const
type Key = (typeof keys)[number]
type Holding = { symbol: string; actual: number | null } & Record<Exclude<Key, 'actual'>, number>
type Period = { start: number; end: number }
const bp = (n: number | null) => (n === null ? '—' : (n * 10000).toFixed(2))
const colors = ['var(--series-2)', 'var(--series-5)', 'var(--series-6)', 'var(--series-3)', 'var(--series-4)']

// 上下半图共享时间轴，各自按量纲缩放，零线始终居中。
export function Band({
  top,
  bottom,
  up,
  down,
  index,
  move,
  caption,
  reading,
  unit,
  gold,
}: {
  top: number[]
  bottom: number[]
  up: string
  down: string
  index: number
  move: (i: number) => void
  caption: string
  reading: string
  unit: (n: number) => string
  gold?: boolean
}) {
  const high = Math.max(0, ...top)
  const low = Math.min(0, ...bottom)
  const n = top.length
  const area = (values: number[], scale: number) =>
    '0,50 ' + values.map((v, i) => i + 1 + ',' + (50 - (v / (scale || 1)) * 48)).join(' ') + ' ' + n + ',50'
  return (
    <div className="kc-path-band">
      <div>
        <strong>{caption}</strong>
        <span>{up}</span>
        <span>{down}</span>
      </div>
      <div className="kc-path-plot">
        <div>
          <span>{gold ? high : unit(high)}</span>
          <span>0</span>
          <span>{unit(low)}</span>
        </div>
        <div>
          <svg aria-hidden="true" viewBox={'0 0 ' + n + ' 100'} preserveAspectRatio="none">
            <polygon
              points={area(
                top.map((v) => Math.max(v, 0)),
                high,
              )}
              fill={gold ? 'var(--k-status-warn-foreground)' : 'var(--k-status-ok-foreground)'}
            />
            <polygon
              points={area(
                bottom.map((v) => Math.min(v, 0)),
                -low,
              )}
              fill="var(--k-status-danger-foreground)"
            />
            <line
              x1={index + 1}
              x2={index + 1}
              y1={0}
              y2={100}
              stroke="currentColor"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <input
            type="range"
            min={0}
            max={n - 1}
            value={index}
            aria-label={caption}
            aria-valuetext={reading}
            onChange={(event) => move(event.currentTarget.valueAsNumber)}
            onPointerMove={(event) => {
              if (event.pointerType !== 'mouse') return
              const box = event.currentTarget.getBoundingClientRect()
              move(Math.max(0, Math.min(n - 1, Math.round(((event.clientX - box.left) * n) / box.width) - 1)))
            }}
          />
        </div>
      </div>
    </div>
  )
}

export function PortfolioOverview({
  holdings,
  series,
  periods,
  inspect,
}: {
  holdings: Holding[]
  series: number[][]
  periods: Period[]
  inspect: (symbol: string) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [hidden, setHidden] = useState<Key[]>([])
  const [source, setSource] = useState<'current' | 'proposal' | 'rounded'>('proposal')
  const [length, setLength] = useState(0)
  const [cursor, setCursor] = useState<number>()
  const [active, setActive] = useState(false)
  const labels = {
    goal: t`目标权重`,
    actual: t`实际权重`,
    current: t`含在途`,
    rounded: t`按交易规则`,
    proposal: t`求解权重`,
  }
  const visible = keys.filter((k) => !hidden.includes(k))
  const scale = Math.ceil(Math.max(0.1, ...holdings.flatMap((h) => visible.map((k) => h[k] ?? 0))) * 10) / 10
  const dates = periods.slice(-length)
  const data = series.map((s) => s.slice(-length))
  const weights = holdings.map((h) => h[source])
  const goal = holdings.map((h) => h.goal)
  const path = exposurePath(data, weights)
  const reference = exposurePath(data, goal)
  const risk = factorRisk(data, covariance(data), weights, goal)
  const i = Math.min(cursor ?? dates.length - 1, dates.length - 1)
  const point = path.points[i]
  const date = formatDate(dates[i].end, zone)
  const changes = path.points.map((p) => p.change)
  const draw = path.points.map((p) => p.drawdown)
  const format = (n: number) => (n * 100).toFixed(2) + '%'
  const duration = t`水下期数`
  const gain = t`收益贡献`
  const relative = t`相对目标`
  return (
    <section className="kc-p19" aria-label={t`组合配置与归因`}>
      <div className="kc-p19-controls kc-cost-chips">
        <strong>{t`固定权重试算`}</strong>
        <Segmented
          size="sm"
          label={t`归因权重`}
          value={source}
          options={['current', 'proposal', 'rounded'].map((k) => [k, labels[k as Key]] as const)}
          onValue={(v) => {
            if (v === 'current' || v === 'proposal' || v === 'rounded') setSource(v)
          }}
        />
        <span>
          {formatDate(dates[0].start, zone)} – {formatDate(dates[dates.length - 1].end, zone)}
        </span>
        <Segmented
          size="sm"
          label={t`归因窗口`}
          value={String(length)}
          options={[
            ['0', t`全部`],
            ...[20, 60].filter((n) => n < periods.length).map((n) => [String(n), t`近 ${n} 期`] as const),
          ]}
          onValue={(v) => {
            setLength(Number(v))
            setCursor(undefined)
          }}
        />
      </div>
      <div className="kc-p19-left">
        <div className="kc-cost-chips kc-portfolio-key">
          {keys.map((key, k) => (
            <Button
              size="sm"
              variant="ghost"
              key={key}
              aria-pressed={visible.includes(key)}
              disabled={visible.length === 1 && visible.includes(key)}
              onClick={() => setHidden((old) => (old.includes(key) ? old.filter((x) => x !== key) : [...old, key]))}
            >
              <i aria-hidden="true" style={{ background: colors[k] }} />
              {labels[key]}
            </Button>
          ))}
        </div>
        <div className="kc-portfolio-chart">
          <div className="kc-portfolio-scale">
            {[1, 0.75, 0.5, 0.25, 0].map((x) => (
              <span key={x}>{pct(scale * x)}</span>
            ))}
          </div>
          <div className="kc-portfolio-clusters">
            {holdings.map((h) => (
              <Button
                key={h.symbol}
                variant="ghost"
                className="kc-portfolio-column"
                onClick={() => inspect(h.symbol)}
                title={h.symbol + ' · ' + visible.map((k) => labels[k] + ' ' + pct(h[k])).join(' · ')}
              >
                <span className="kc-portfolio-bars">
                  {visible.map((k) => (
                    <i
                      key={k}
                      style={{ height: ((h[k] ?? 0) / scale) * 100 + '%', background: colors[keys.indexOf(k)] }}
                    />
                  ))}
                </span>
                <span>{codeOf(h.symbol)}</span>
              </Button>
            ))}
          </div>
        </div>
        <div className="kc-cost-chips">
          <strong>{t`收益与风险归因`}</strong>
          <Segmented
            size="sm"
            label={t`贡献口径`}
            value={active ? 'relative' : 'absolute'}
            options={[
              ['absolute', t`绝对收益`],
              ['relative', relative],
            ]}
            onValue={(v) => setActive(v === 'relative')}
          />
          <span>{t`共同因子为组合目标，波动贡献按日计`}</span>
        </div>
        <div className="kc-exec-scroll">
          <table aria-label={t`组合贡献分解`}>
            <thead>
              <tr>
                <th>{t`品种`}</th>
                <th>{t`目标`}</th>
                <th>{labels[source]}</th>
                <th>{active ? relative : gain} · bp</th>
                <th>{t`共同因子`} · bp</th>
                <th>{t`剩余贡献`} · bp</th>
                <th>{t`波动贡献`} · bp</th>
              </tr>
            </thead>
            <tbody>
              {holdings.map((h, k) => {
                const value = path.gains[k] - (active ? reference.gains[k] : 0)
                const r = risk.parts[k]
                return (
                  <tr key={h.symbol}>
                    <td>
                      <Button size="sm" variant="ghost" onClick={() => inspect(h.symbol)}>
                        {h.symbol}
                      </Button>
                    </td>
                    <td>{pct(h.goal)}</td>
                    <td>{pct(weights[k])}</td>
                    <td data-gain={value} className={value < 0 ? 'kc-negative' : 'kc-positive'}>
                      {bp(value)}
                    </td>
                    <td>{bp(r.first)}</td>
                    <td>{bp(r.remainder)}</td>
                    <td>{bp(r.contribution)}</td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>{t`合计`}</td>
                <td>{pct(goal.reduce((a, b) => a + b, 0))}</td>
                <td>{pct(weights.reduce((a, b) => a + b, 0))}</td>
                <td data-total-gain={path.total - (active ? reference.total : 0)}>
                  {bp(path.total - (active ? reference.total : 0))}
                </td>
                <td>{bp(risk.explained === null ? null : risk.explained * risk.risk)}</td>
                <td>{bp(risk.explained === null ? null : (1 - risk.explained) * risk.risk)}</td>
                <td>{bp(risk.risk)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      <div className="kc-p19-right">
        <Band
          caption={t`回撤`}
          gold
          top={path.points.map((p) => p.duration)}
          bottom={draw}
          up={duration + ' ' + point.duration}
          down={format(point.drawdown)}
          reading={date + ' ' + format(point.drawdown) + ' ' + duration + ' ' + point.duration}
          index={i}
          move={setCursor}
          unit={format}
        />
        <Band
          caption={t`区间收益`}
          top={changes}
          bottom={changes}
          up={date}
          down={format(point.change)}
          reading={date + ' ' + format(point.change)}
          index={i}
          move={setCursor}
          unit={format}
        />
        <div className="kc-path-axis">
          {[0, 0.5, 1].map((x) => (
            <span key={x}>
              {formatDate(x === 0 ? dates[0].start : dates[Math.ceil(dates.length * x) - 1].end, zone)}
            </span>
          ))}
        </div>
      </div>
    </section>
  )
}
