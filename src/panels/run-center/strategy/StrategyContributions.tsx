// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { AttributionBars } from '@katana-ui/react/blocks'
import { dec, parseDec, ZERO } from '@katanaview/ledger'
import { useDirectoryView } from '../../../connections/sources/data-sources'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { pnlTone, sideName } from '../run-center-model'
import { strategyPositionRows } from './strategy-positions'
import { byKey } from './market-breakdown'
import type { StrategyInstance } from './types'

import './strategy-positions.css'

type ContributionProps = {
  instances: StrategyInstance[]
  select: (id: string, symbol?: string) => void
}

// 只汇总引擎明确给出的日盈亏。同账号也保留实例编号，未知币种的行不并入合计。
export function StrategyContributions({ instances, select }: ContributionProps) {
  const { t } = useLingui()
  const grouped = byKey(instances, (x) => (x.daily?.currency && parseDec(x.daily.value) ? x.daily.currency : ''))
  const formatter = Intl.NumberFormat(undefined, { maximumFractionDigits: 8, signDisplay: 'exceptZero' })
  return (
    <div className="kc-exec-contributions">
      {grouped.map(([currency, rows]) => {
        if (!currency)
          return (
            <div key="missing" className="kc-cost-chips">
              <span>{t`未计入合计`}</span>
              {rows.map((x) => (
                <Button key={x.id} size="sm" onClick={() => select(x.id)}>
                  {x.id} · {x.daily?.value ?? '—'} {x.daily?.currency ?? t`币种未知`}
                </Button>
              ))}
            </div>
          )
        const items = rows.map((x) => ({
          key: x.id,
          label: x.id,
          value: Number(x.daily!.value),
          detail: [
            { label: t`账户`, value: x.account },
            { label: t`状态`, value: x.state },
          ],
        }))
        const sum = (sign: number) =>
          rows.reduce((v, x) => {
            const n = dec(x.daily!.value!)
            return !sign || n.times(sign).gt(0) ? v.plus(n) : v
          }, ZERO)
        return (
          <AttributionBars
            key={currency}
            title={t`今日盈亏` + ' · ' + currency}
            items={items}
            maxItems={items.length}
            label={t`策略盈亏归因`}
            formatValue={(n) => formatter.format(n)}
            formatShare={(n) => (n * 100).toFixed(1) + '%'}
            labels={{ other: (n) => t`其他` + ' ×' + n, share: t`占总绝对值` }}
            heads={{ index: '#', item: t`策略实例`, value: t`今日盈亏`, share: t`占比`, shareTitle: t`占总绝对值` }}
            footer={{ count: String(items.length), source: t`引擎日报 · UTC` }}
            actionLabels={{ group: t`视图`, table: t`表格`, exportCsv: t`导出`, fullscreen: t`全屏` }}
            readouts={[t`合计`, t`盈利`, t`亏损`].map((label, i) => {
              const n = sum([0, 1, -1][i]!)
              return { key: label, label, text: n.toFormat(2), value: n.toNumber() }
            })}
            onSelect={(id) => select(id)}
          />
        )
      })}
      <StrategyPositions instances={instances} select={select} />
    </div>
  )
}

function StrategyPositions({ instances, select }: ContributionProps) {
  const { t } = useLingui()
  const { byRef } = useDirectoryView()
  const zone = useDisplayZone()
  const rows = strategyPositionRows(instances, byRef)
  const amount = (value: string | null, currency: string | null) =>
    value === null ? '—' : value + ' ' + (currency || t`币种未知`)
  return (
    <section className="kc-asset-group kc-strategy-positions">
      <div className="kc-cost-chips">
        <strong>{t`策略持仓归属`}</strong>
        <span>{rows.length ? t`持仓期盈亏单列，不计入上方日盈亏` : t`暂无已归属持仓`}</span>
      </div>
      {rows.length > 0 && (
        <div className="kc-exec-scroll">
          <table aria-label={t`策略持仓归属`}>
            <thead>
              <tr>
                <th>{t`账户`}</th>
                <th>{t`品种`}</th>
                <th>{t`策略实例`}</th>
                <th>{t`方向`}</th>
                <th>{t`持仓数量`}</th>
                <th>{t`成本价`}</th>
                <th>{t`浮动盈亏`}</th>
                <th>{t`持仓期已实现`}</th>
                <th>{t`估值时间`}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const { strategy, instrument } = row
                const inspect = () => select(strategy, instrument)
                const size =
                  row.size?.text ??
                  (row.quantity === null ? '—' : row.quantity + ' ' + (row.unit || (row.shares ? t`股` : t`原量`)))
                return (
                  <tr key={row.key}>
                    <td title={row.ledgerAccountId}>{row.account ?? t`账户未知`}</td>
                    <td>
                      <Button size="sm" variant="link" onClick={inspect}>
                        {instrument}
                      </Button>
                    </td>
                    <td>
                      <Button size="sm" variant="link" onClick={inspect}>{t`查看 ${strategy}`}</Button>
                    </td>
                    <td>{sideName(row.side)}</td>
                    <td title={row.size?.hint}>{size}</td>
                    <td>{amount(row.cost, row.quote)}</td>
                    <td className={'kc-run-pnl is-' + (pnlTone(row.unrealized) ?? 'flat')}>
                      {row.aggregateOnly ? (
                        <span title={t`旧引擎只返回品种浮盈合计，无法按策略拆分`}>{t`仅品种合计`}</span>
                      ) : (
                        amount(row.unrealized, row.currency)
                      )}
                    </td>
                    <td className={'kc-run-pnl is-' + (pnlTone(row.realized) ?? 'flat')}>
                      {amount(row.realized, row.currency)}
                    </td>
                    <td>{row.priceTs == null ? '—' : formatDateTime(row.priceTs, zone)}</td>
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
