// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useRef, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { formatQty, formatMoneyAmount, type Account } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { accountClassOf, type TargetPortfolio } from '../../kit/order/targets'
import { PortfolioOptimizer } from './PortfolioOptimizer'
import type { PlanFunding } from './portfolio-plan'
import type { Rebalance, RebalanceInput } from '../../ledger-tables/rebalance'
import {
  barScale,
  codeOf,
  driftText,
  pct,
  sortRows,
  stateTag,
  targetPct,
  venueOf,
} from '../../ledger-tables/rebalance-rows'
import { marketColor } from './market-breakdown'
import { PortfolioMatrix } from './PortfolioMatrix'
import './portfolio-assets.css'

const series = ['actualWeight', 'projectedWeight', 'targetWeight'] as const
type Series = (typeof series)[number]

// 账户资产表只列当前账户。目标可以覆盖多个账户，比较时必须显示整个目标范围及其估值基数。
export function PortfolioWeights({
  target,
  accounts,
  now,
  book,
  rules,
  result,
  initialInstrument,
  positionAccount,
  inspectReference,
}: {
  target: TargetPortfolio
  accounts: readonly Account[]
  now: number
  book: RebalanceInput['book'] & Pick<PlanFunding, 'margins'>
  positionAccount?: PlanFunding['positionAccount']
  rules: RebalanceInput['rules']
  result: Rebalance
  initialInstrument?: string
  inspectReference: (id: string, instrument: string) => void
}) {
  const { t } = useLingui()
  const [picked, setPicked] = useState(initialInstrument)
  const [hidden, setHidden] = useState<Series[]>([])
  const [view, setView] = useState('detail')
  const selectedRow = useRef<HTMLTableRowElement>(null)
  const inspecting = useRef(!!initialInstrument)
  const inspect = (instrument: string) => {
    inspecting.current = true
    setPicked(instrument)
    setView('detail')
  }
  useLayoutEffect(() => {
    if (view !== 'detail' || !inspecting.current) return
    inspecting.current = false
    selectedRow.current?.focus({ preventScroll: true })
    selectedRow.current?.scrollIntoView({ block: 'nearest' })
  }, [view, picked])
  const members = accounts.filter((account) => target.accountIds.includes(account.id))
  if (
    members.length !== target.accountIds.length ||
    members.some((account) => account.currency !== target.currency) ||
    new Set(members.map((account) => accountClassOf(account.source))).size !== 1
  )
    return <div className="kc-gate-missing">{t`目标账户缺失、已归档或范围不一致，请在再平衡台检查`}</div>

  const { summary } = result
  const rows = result.rows.filter((row) => row.state !== 'otherCurrency' && (row.inTarget || row.state !== 'notional'))
  const ranked = sortRows(rows, null)
  const foreign = result.rows.some((row) => row.state === 'otherCurrency' && row.inTarget)
  const canSolve =
    target.mode === 'weights' && !foreign && !!target.items.length && !members.some((a) => a.source === 'replay')
  const solving = view === 'solve' && canSolve
  const labels = { actualWeight: t`实际权重`, projectedWeight: t`含在途权重`, targetWeight: t`目标权重` }
  // 柱组按目标原顺序排列，避免行情更新后指针下的品种跟着偏离排名跳动。
  const chart = rows.filter((row) => series.some((key) => row[key] !== null))
  const scale = barScale(chart, null)
  const current = rows.find((row) => row.instrument === picked)
  const visible = series.filter((key) => !hidden.includes(key))
  const offline = members
    .filter((a) => a.venue?.link === 'disconnected')
    .map((a) => a.name)
    .join(' / ')
  const names = members.map((a) => a.name).join(' / ')
  const base = summary.base === null ? null : formatMoneyAmount(summary.base, summary.currency)
  return (
    <section className="kc-asset-group kc-portfolio-weights">
      <div className="kc-cost-chips">
        <strong>{target.name}</strong>
        {result.rows.length > 0 && (
          <Segmented
            size="sm"
            label={t`权重视图`}
            value={view === 'solve' && !canSolve ? 'detail' : view}
            options={[
              ['detail', t`明细`],
              ['matrix', t`矩阵`],
              ['drift', t`偏离归因`],
              ...(canSolve ? [['solve', t`权重试算`] as const] : []),
            ]}
            onValue={(value) => {
              if (value) setView(value)
            }}
          />
        )}
        {!chart.length && current && <Button size="sm" onClick={() => setPicked(undefined)}>{t`显示全部品种`}</Button>}
        <span>{target.mode === 'weights' ? t`按权重` : t`按数量`}</span>
        <span>
          {names} · {target.currency}
        </span>
        <span title={t`范围内同币种、有行情的现货及股票持仓市值，不含现金`}>
          {base === null ? t`暂无估值基数` : t`基数 ${base}`}
        </span>
        {offline && <span className="kc-gate-missing">{t`账户已断线，持仓及在途可能过期 · ${offline}`}</span>}
        {view !== 'drift' && summary.cashTarget !== null && !foreign && target.items.length > 0 && (
          <span>
            {t`目标现金`} {pct(summary.cashTarget)}
          </span>
        )}
        {!target.items.length && <span>{t`请在再平衡台填写目标权重或数量`}</span>}
        {foreign && <span className="kc-gate-missing">{t`已排除不同币种的目标项`}</span>}
        {rows.some((row) => row.state !== 'ok') && <span className="kc-gate-missing">{t`不可估值项未计入基数`}</span>}
      </div>
      {solving && (
        <PortfolioOptimizer
          funding={{ margins: book.margins, positionAccount }}
          input={{ target, book, rules, threshold: 0 }}
          result={{ ...result, rows }}
          now={now}
          inspect={inspect}
        />
      )}
      {chart.length > 0 && view !== 'drift' && !solving && (
        <div role="group" aria-label={t`按品种比较权重`}>
          <div className="kc-cost-chips kc-portfolio-key">
            {series.map((key, index) => (
              <Button
                key={key}
                size="sm"
                variant="ghost"
                aria-pressed={!hidden.includes(key)}
                disabled={visible.length === 1 && visible.includes(key)}
                onClick={() => setHidden((old) => (old.includes(key) ? old.filter((x) => x !== key) : [...old, key]))}
              >
                <i aria-hidden="true" style={{ backgroundColor: marketColor(index) }} />
                {labels[key]}
              </Button>
            ))}
            {current && <Button size="sm" onClick={() => setPicked(undefined)}>{t`显示全部品种`}</Button>}
          </div>
          <div className="kc-portfolio-chart">
            <div aria-hidden="true" className="kc-portfolio-scale">
              <span>{pct(scale)}</span>
              <span>{pct(scale / 2)}</span>
              <span>0%</span>
            </div>
            <div className="kc-portfolio-clusters">
              {chart.map((row) => {
                const title = [row.instrument, ...series.map((key) => labels[key] + ' ' + pct(row[key]))].join(' · ')
                const selected = current?.instrument === row.instrument
                return (
                  <Button
                    key={row.instrument}
                    variant="ghost"
                    className="kc-portfolio-column"
                    title={title}
                    aria-label={title}
                    aria-pressed={selected}
                    onClick={() => setPicked(selected ? undefined : row.instrument)}
                  >
                    <span className="kc-portfolio-bars" aria-hidden="true">
                      {visible.map((key) => (
                        <i
                          key={key}
                          style={{
                            height: ((row[key] ?? 0) / scale) * 100 + '%',
                            backgroundColor: marketColor(series.indexOf(key)),
                          }}
                        />
                      ))}
                    </span>
                    <span>{codeOf(row.instrument)}</span>
                  </Button>
                )
              })}
            </div>
          </div>
        </div>
      )}
      {result.rows.length > 0 && (
        <div hidden={view !== 'matrix' && view !== 'drift'}>
          <PortfolioMatrix
            target={target}
            rows={rows}
            result={result}
            drift={view === 'drift'}
            picked={current?.instrument}
            inspect={inspect}
            inspectReference={inspectReference}
          />
        </div>
      )}
      {rows.length > 0 && (
        <div className="kc-exec-scroll" hidden={view === 'matrix' || view === 'drift' || solving}>
          <table aria-label={t`组合权重对比`}>
            <thead>
              <tr>
                <th>{t`品种`}</th>
                <th>{t`场所`}</th>
                {series.map((key) => (
                  <th key={key}>{labels[key]}</th>
                ))}
                <th title={t`含在途权重减目标权重，正值表示超配`}>{t`偏离（百分点）`}</th>
                <th>{t`实际数量`}</th>
                <th>{t`在途`}</th>
                <th>{t`目标数量`}</th>
              </tr>
            </thead>
            <tbody>
              {(current ? [current] : ranked).map((row) => {
                const tag = row.state !== 'ok' ? stateTag(row.state) : null
                // 行情缺失时仍展示用户填写的值，不推导另一项，也不计算偏离。
                const rawQty = target.mode === 'qty' ? row.targetItem : null
                return (
                  <tr
                    key={row.instrument}
                    data-selected={current?.instrument === row.instrument}
                    ref={current?.instrument === row.instrument ? selectedRow : undefined}
                    tabIndex={current?.instrument === row.instrument ? -1 : undefined}
                  >
                    <td title={row.instrument}>
                      {codeOf(row.instrument)}{' '}
                      {tag && (
                        <span className="kc-gate-missing" title={tag.hint}>
                          {tag.text}
                        </span>
                      )}
                    </td>
                    <td>{venueOf(row.instrument)}</td>
                    <td>{pct(row.actualWeight)}</td>
                    <td>{pct(row.projectedWeight)}</td>
                    <td>{row.inTarget ? targetPct(row, target.mode) : t`未设目标`}</td>
                    <td>{driftText(row.drift)}</td>
                    <td>{row.actual}</td>
                    <td>{row.inflight}</td>
                    <td title={row.target ?? undefined}>
                      {rawQty ?? (row.target === null ? '—' : formatQty(row.target, row.qtyPlaces))}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
