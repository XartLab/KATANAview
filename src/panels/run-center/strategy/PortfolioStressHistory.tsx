// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec, type BookLeaf, type Dec, type InstrumentSpec } from '@katanaview/ledger'
import type { DirectoryState } from '../../../connections/sources/data-sources'
import { now as clockNow } from '../../../connections/clock'
import { useNow } from '../../../ui/use-now'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { useManyDayCloses } from '../../ledger-tables/use-day-closes'
import type { UsdRates } from '../../ledger-tables/book-overview'
import { settleKey } from '../../ledger-tables/nav-view'
import type { StressBy } from './portfolio-exposure'
import { MIN_RETURNS } from './portfolio-optimizer'
import { stressPairs, stressHistory, type HistoryBasis } from './portfolio-stress-history'

export function PortfolioStressHistory({
  leaves,
  specs,
  directory,
  replayUntil,
  unit,
  ratesOf,
  by,
  select,
  inspect,
  amount,
}: {
  leaves: readonly BookLeaf[]
  specs: ReadonlyMap<string, InstrumentSpec>
  directory: DirectoryState | null
  replayUntil: number | undefined
  unit: string
  ratesOf: (codes: readonly string[]) => UsdRates
  by: StressBy
  select: (key: string) => void
  inspect: (leaf: BookLeaf) => void
  amount: (value: Dec | null, unit: string) => string
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const now = useNow(60_000, clockNow)
  const until = Math.min(now, replayUntil ?? now)
  const [basis, setBasis] = useState<HistoryBasis>('history')
  const held = leaves.filter((leaf) => basis !== 'native' || leaf.currency === unit)
  const currencies = [...new Set(held.map((leaf) => leaf.currency))].sort().join(',')
  const routes = stressPairs(
    basis === 'history' ? currencies.split(',') : [],
    unit,
    directory?.instruments ?? [],
    directory?.referenceRefs,
  )
  const refs = until > 0 ? [...new Set([...held.map((leaf) => leaf.instrument), ...routes.refs])].sort() : []
  const history = useManyDayCloses(
    refs,
    Math.max(0, until - 120 * 86_400_000),
    until,
    refs.map((s) => settleKey(until, s)).join('/'),
  )
  const pending = refs.some((s) => {
    const state = history.get(s)
    return state?.state === 'pending' && state.reason === 'loading'
  })
  const closes = new Map(
    refs.map((s) => {
      const state = history.get(s)
      return [s, state?.state === 'ready' ? state.closes : []] as const
    }),
  )
  const rates = basis === 'fixed' ? ratesOf([...currencies.split(','), unit]) : new Map()
  const result = stressHistory({ leaves, specs, closes, paths: routes.paths, until, rates, basis, unit, by })
  const { report, periods, issues, count, sources } = result
  const reasons = {
    price: t`缺历史收盘`,
    position: t`持仓不可核对`,
    spec: t`缺品种单位`,
    history: t`缺同步历史汇率`,
    rate: t`缺汇率`,
    sync: t`没有同步收盘区间`,
  }
  const account = (leaf: BookLeaf) => leaf.account.code + ' · ' + leaf.account.name
  const show = (n: number | null) => amount(n === null ? null : dec(String(n)), unit)
  const labels = { history: t`历史汇率`, native: t`同币持仓`, fixed: t`恒汇率情景` }
  const options = [
    ['history', labels.history],
    ['native', labels.native],
  ] as [HistoryBasis, string][]
  if (replayUntil === undefined) options.push(['fixed', labels.fixed])
  const complete = !pending && !issues.length
  return (
    <div data-history-basis={basis}>
      <div className="kc-cost-chips">
        <Segmented
          size="sm"
          label={t`历史归因口径`}
          value={basis}
          options={options}
          onValue={(next) => {
            if (next) setBasis(next as HistoryBasis)
          }}
        />
        <span>
          {t`计入持仓`} {count}/{leaves.length} · {unit}
        </span>
        {basis === 'fixed' && <span className="kc-gate-missing">{t`固定当前汇率，仅模拟价格变化`}</span>}
        {basis === 'native' && <span>{t`仅计结算币与展示币相同的持仓`}</span>}
      </div>
      <div
        role="status"
        aria-label={t`历史风险汇总`}
        data-history-samples={complete ? periods.length : 0}
        data-history-risk={complete ? report?.risk : undefined}
        data-history-loss={complete ? report?.loss : undefined}
      >
        {!(until > 0) ? (
          t`缺回放时间`
        ) : !count ? (
          t`没有符合口径的持仓`
        ) : pending ? (
          t`读取收盘与汇率`
        ) : issues.length ? (
          <span className="kc-gate-missing">
            {[...new Set(issues.map((issue) => reasons[issue.kind] + ' · ' + issue.id))].join(' / ')}
          </span>
        ) : (
          <>
            <strong>
              {labels[basis]} · {t`同步区间`} {periods.length}/{result.aligned}
            </strong>
            {periods.length > 0 && (
              <>
                {' '}
                · {formatDateTime(periods[0].start, zone)} – {formatDateTime(periods[periods.length - 1].end, zone)}
              </>
            )}
            {report ? (
              <>
                {' '}
                · {t`组合波动`} {show(report.risk)} · {t`尾部损失`} {show(report.loss)} · {t`最差的 ${report.count} 段`}
              </>
            ) : (
              <span className="kc-gate-missing"> · {t`至少需要 ${MIN_RETURNS} 段同步收益`}</span>
            )}
          </>
        )}
      </div>
      {complete && sources.length > 0 && (
        <div className="kc-cost-note">
          {labels[basis]} · {sources.map((s) => s.currency + ' → ' + unit + ' ' + s.source).join(' / ')}
        </div>
      )}
      {complete && report && (
        <div className="kc-exec-scroll">
          <table aria-label={t`历史波动与尾部损失贡献`}>
            <thead>
              <tr>
                <th>{by === 'asset' ? t`资产` : t`账户`}</th>
                <th>{by === 'position' ? t`品种` : t`持仓数`}</th>
                <th>
                  {t`波动贡献`} · {unit}
                </th>
                <th>
                  {t`尾部损失贡献`} · {unit}
                </th>
              </tr>
            </thead>
            <tbody>
              {report.groups.map((g) => {
                const first = g.members[0].leaf
                return (
                  <tr key={g.key} data-history-risk={g.risk ?? undefined} data-history-loss={g.loss}>
                    <td>
                      <Button
                        variant="link"
                        size="sm"
                        onClick={() => (by === 'position' ? inspect(first) : select(g.key))}
                      >
                        {by === 'asset' ? g.key : account(first)}
                      </Button>
                    </td>
                    <td>{by === 'position' ? first.instrument : g.members.length}</td>
                    <td>{show(g.risk)}</td>
                    <td>{show(g.loss)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="kc-cost-note">{t`固定当前数量，取近 120 天相隔 24 小时的同步收盘。股票和现货按两端市值差，合约按期末汇率折算区间盈亏。波动为样本标准差，尾部损失取组合最差 5% 的平均损失。`}</div>
    </div>
  )
}
