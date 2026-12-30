// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { AttributionBars } from '@katana-ui/react/blocks'
import { dec, parseDec, ZERO } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { byKey } from './market-breakdown'
import type { StrategyInstance } from './types'

// 只汇总引擎明确给出的日盈亏。同账号也保留实例编号，未知币种的行不并入合计。
export function StrategyContributions({
  instances,
  select,
}: {
  instances: StrategyInstance[]
  select: (id: string) => void
}) {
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
            onSelect={select}
          />
        )
      })}
    </div>
  )
}
