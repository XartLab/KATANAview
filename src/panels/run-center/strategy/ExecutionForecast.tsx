// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { dec, ZERO } from '@katanaview/ledger'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { executionForecast, parentForecast } from './execution-forecast'
import type { ExecutionRow } from './execution-monitor'
import type { StrategyInstance } from './types'

function money(v: string | null, places = 8) {
  if (v == null) return '—'
  const amount = dec(v)
  const rounded = amount.decimalPlaces(places)
  return rounded.isZero() && !amount.isZero() ? amount.toPrecision(3) : rounded.toFormat()
}

export function ExecutionForecast({
  instance,
  rows,
  current,
}: {
  instance: StrategyInstance
  rows: readonly ExecutionRow[]
  current: ExecutionRow
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { parent, versions, gaps, filled } = executionForecast(instance, rows, current)
  const parts = { fee: t`交易费用`, spread: t`价差`, timing: t`等待`, impact: t`冲击`, total: t`总成本` }
  const reasons = {
    identity: t`无法核对母单或所属实例`,
    spec: t`缺少可靠的计价币或基础数量，反向合约不参与比较`,
    freeze: t`提交前预测缺失、版本冲突或与委托不符`,
    missing: t`此单没有下单前冻结的预测`,
    receipt: t`部分成交未核对到对应版本，未计入偏差`,
    quantity: t`回报超过委托或预测数量，已排除该版本`,
    truncated: t`部分成交历史未返回`,
  }
  const summary = parentForecast(versions)
  const matched = versions.reduce((n, v) => n.plus(v.quantity), ZERO)
  const coverage = filled && dec(filled).gt(0) ? matched.times(100).div(filled).toFixed(2) + '%' : '—'
  return (
    <div className="kc-exec-detail">
      {parent && (
        <div>
          {instance.account} · {parent.clientOrderId} · {parent.instrumentId}
        </div>
      )}
      {Array.from(gaps, (gap) => (
        <div className="kc-cost-note" key={gap}>
          {reasons[gap]}
        </div>
      ))}
      {!!versions.length && (
        <>
          <div>
            {t`版本匹配量`} {matched.toFormat()} / {money(filled)} · {t`成交覆盖率`} {coverage}
          </div>
          <div className="kc-exec-scroll">
            <table aria-label={t`预测与实际执行成本`}>
              <thead>
                <tr>
                  <th>{t`成本项`}</th>
                  <th>{t`整版预测`}</th>
                  <th>{t`覆盖数量`}</th>
                  <th>{t`同量预测`}</th>
                  <th>{t`实际成本`}</th>
                  <th>{t`实际减预测`}</th>
                </tr>
              </thead>
              {versions.map(({ forecast: p, parts: items, quantity, fills }) => (
                <tbody key={p.version}>
                  <tr>
                    <th colSpan={6} scope="rowgroup">
                      {t`版本`} {p.version} · {formatDateTime(p.at, zone)} · {p.side === 'BUY' ? t`买入` : t`卖出`}{' '}
                      {quantity} / {p.qty} · {fills} {t`笔`} · {t`限价`} {p.limit} · {t`中价`} {p.mid} {p.currency}
                    </th>
                  </tr>
                  {items.map((r) => (
                    <tr key={r.key}>
                      <td>
                        {parts[r.key]} · {money(r.bp, 4)} bp
                      </td>
                      <td>{money(r.projected)}</td>
                      <td>
                        {r.qty} / {quantity}
                      </td>
                      <td>{money(r.expected)}</td>
                      <td>{money(r.actual)}</td>
                      <td>{money(r.delta)}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
              {summary && (
                <tfoot>
                  <tr>
                    <th scope="row">{t`母单可比合计`}</th>
                    <td>—</td>
                    <td>
                      {summary.qty} / {money(filled)}
                    </td>
                    <td>{money(summary.expected)}</td>
                    <td>{money(summary.actual)}</td>
                    <td>{money(summary.delta)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          <div className="kc-cost-note">{t`按各版冻结中价和费率折算同量预测，改量前后的整版预测不相加。总成本按成交滑点加同币手续费计算。冲击仅反映成交前后中价变化。`}</div>
          {versions.some((v) => v.parts.some((r) => !dec(r.qty).eq(v.quantity))) && (
            <div className="kc-cost-note">{t`缺少前后中价或同币手续费的成交不参与对应项比较。`}</div>
          )}
        </>
      )}
    </div>
  )
}
