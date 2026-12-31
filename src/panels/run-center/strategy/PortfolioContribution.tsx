// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { AttributionBars } from '@katana-ui/react/blocks'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { StatStrip } from '../../../ui/StatStrip'
import { ownerText } from '../../ledger-tables/attribution'
import { FEE_KIND_NAMES } from '../../ledger-tables/ledger-view'

import { useState } from 'react'
import { dec } from '@katanaview/ledger'
import { contributionGroups, type periodAttribution, type PeriodEntry } from './portfolio-performance'
const money = (value: string | null) => (value === null ? '—' : dec(value).toFormat(2))
const pct = (value: number | string | null) => (value === null ? '—' : (Number(value) * 100).toFixed(2) + '%')
export function PortfolioContribution({
  initial,
  section,
  dimension,
}: {
  initial?: string
  section: ReturnType<typeof periodAttribution>['sections'][number]
  dimension: string
}) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const [pick, setPick] = useState<string | undefined>(initial)
  const { unit, rows } = section
  const kinds = {
    deposit: t`入金`,
    withdraw: t`出金`,
    funding: t`资金费`,
    interest: t`利息`,
    dividend: t`股息`,
    fee_adjust: t`费用调整`,
    platform_cover: t`平台补偿`,
    other: t`其他`,
    fee: t`手续费`,
    close: t`平仓毛盈亏`,
  }
  const item = (entry: PeriodEntry) => (entry.fee ? i18n._(FEE_KIND_NAMES[entry.fee]) : kinds[entry.kind])
  const owner = (entry: PeriodEntry) => (entry.owner.kind === 'unknown' ? t`未归属` : ownerText(entry.owner))
  const grouped = contributionGroups(rows, dimension).map((g) => {
    const first = g.items[0]
    return {
      ...g,
      label:
        dimension === 'instrument'
          ? (first.instrument ?? t`账户级`)
          : dimension === 'item'
            ? item(first)
            : owner(first),
    }
  })
  const selected = grouped.find((g) => g.key === pick)
  const items = grouped.flatMap((g) =>
    g.net === null
      ? []
      : [
          {
            key: g.key,
            label: g.label,
            value: Number(g.net),
            detail: [{ label: t`记录数`, value: String(g.items.length) }],
          },
        ],
  )
  const label = t`已记账贡献` + ' · ' + unit
  const detail = (selected?.items ?? (pick && initial === pick ? [] : rows)).slice().sort((a, b) => b.time - a.time)
  return (
    <>
      <StatStrip
        label={t`收支拆分` + ' · ' + unit}
        items={[
          { id: 'external', label: t`净出入金` + ' · ' + unit, value: money(section.external) },
          { id: 'realized', label: kinds.close, value: money(section.gross) },
          { id: 'paid-fees', label: t`成交费用`, value: money(section.fees) },
          { id: 'trading', label: t`交易净额`, value: money(section.trading) },
          { id: 'other', label: t`其余收支`, value: money(section.other) },
        ]}
      />
      {items.length > 0 && (
        <AttributionBars
          title={label}
          label={label}
          items={items}
          maxItems={items.length}
          formatValue={(v) => money(String(v))}
          formatShare={pct}
          labels={{ other: (n) => t`其他` + ' ×' + n, share: t`占总绝对值` }}
          heads={{ index: '#', item: t`来源`, value: t`净额`, share: t`占比`, shareTitle: t`占总绝对值` }}
          footer={{ count: String(items.length), source: t`不含出入金和浮盈变动` }}
          actionLabels={{ group: t`视图`, table: t`表格`, exportCsv: t`导出`, fullscreen: t`全屏` }}
          onSelect={(key) => setPick(key === pick ? undefined : key)}
        />
      )}
      {items.length < grouped.length && <div className="kc-cost-chips">{t`缺少平仓成本的分组仅列明细`}</div>}
      {selected && (
        <div className="kc-cost-chips">
          {selected.label} · {money(selected.net)} {unit}
          <Button size="sm" onClick={() => setPick(undefined)}>{t`全部收支`}</Button>
        </div>
      )}
      {pick && pick === initial && !selected && (
        <div className="kc-cost-chips">
          {t`该来源在此期间没有入账`}
          <Button size="sm" onClick={() => setPick(undefined)}>{t`全部收支`}</Button>
        </div>
      )}
      {!!detail.length && (
        <div className="kc-exec-scroll">
          <table aria-label={t`收支明细` + ' · ' + unit}>
            <thead>
              <tr>
                <th>{t`时间`}</th>
                <th>{t`来源`}</th>
                <th>{t`品种`}</th>
                <th>{t`收支项`}</th>
                <th>
                  {t`金额`} · {unit}
                </th>
                <th>{t`记录编号`}</th>
              </tr>
            </thead>
            <tbody>
              {detail.map((entry, index) => (
                <tr key={entry.id + '-' + index}>
                  <td>{formatDateTime(entry.time, zone)}</td>
                  <td>{owner(entry)}</td>
                  <td>{entry.instrument ?? '—'}</td>
                  <td>{item(entry)}</td>
                  <td title={entry.amount ?? undefined}>{money(entry.amount)}</td>
                  <td>{entry.id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
