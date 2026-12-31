// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import type { BookLeaf, Dec, InstrumentSpec } from '@katanaview/ledger'
import type { UsdRates } from '../../ledger-tables/book-overview'
import { Button } from '../../../ui/Button'
import { NumberInput } from '../../../ui/NumberInput'
import { Segmented } from '../../../ui/Segmented'
import { Select } from '../../../ui/Select'
import type { DirectoryState } from '../../../connections/sources/data-sources'
import { PortfolioStressHistory } from './PortfolioStressHistory'
import { portfolioStress, type StressBy } from './portfolio-exposure'

export function PortfolioStress({
  leaves,
  specs,
  defaultUnit,
  directory,
  replayUntil,
  ratesOf,
  amount,
  inspect,
}: {
  leaves: readonly BookLeaf[]
  specs: ReadonlyMap<string, InstrumentSpec>
  defaultUnit: string
  directory: DirectoryState | null
  replayUntil: number | undefined
  ratesOf: (currencies: readonly string[]) => UsdRates
  amount: (value: Dec | null | undefined, unit: string) => string
  inspect: (leaf: BookLeaf) => void
}) {
  const { t } = useLingui()
  const [history, setHistory] = useState(false)
  const [pricePct, setPricePct] = useState(-10)
  const [fxPct, setFxPct] = useState(-5)
  const [by, setBy] = useState<StressBy>('position')
  const [selected, setSelected] = useState<string>()
  const [unit, setUnit] = useState(defaultUnit || 'USD')
  const units = [...new Set([unit, 'USD', defaultUnit, ...leaves.map((leaf) => leaf.currency)].filter(Boolean))]
  const summary = portfolioStress(leaves, specs, ratesOf(units), { unit, pricePct, fxPct, by })
  const issues = {
    spec: t`无规格`,
    unit: t`数量或乘数缺失`,
    currency: t`结算币不符`,
    link: t`账户断线`,
    stale: t`行情已停`,
    mismatch: t`对账不符`,
    price: t`无行情`,
    rate: t`缺汇率`,
    pnl: t`缺浮盈`,
  }
  const group = summary?.groups.find((g) => g.key === selected)
  const account = (leaf: BookLeaf) => leaf.account.code + ' · ' + leaf.account.name
  const positions = by === 'position' || !!group
  const rows = group
    ? group.members.map((member) => ({ key: member.leaf.id, members: [member], result: member.result }))
    : summary?.groups
  const loss = group ? group.result : summary?.total
  const missing = group ? group.members.filter((member) => !member.result).length : (summary?.missing ?? 0)
  const count = group?.members.length ?? summary?.count ?? 0
  return (
    <section className="kc-asset-group" data-stress-by={positions ? 'position' : by} data-stress-unit={unit}>
      <div className="kc-cost-chips">
        <Button size="sm" aria-pressed={history} onClick={() => setHistory(!history)}>{t`历史风险贡献`}</Button>
        {!history && (
          <>
            {t`价格冲击`}{' '}
            <NumberInput
              size="sm"
              label={t`价格冲击`}
              value={pricePct}
              width={102}
              min={-99.99}
              step={1}
              unit="%"
              onValue={setPricePct}
            />
            {t`汇率冲击`}{' '}
            <NumberInput
              size="sm"
              label={t`汇率冲击`}
              value={fxPct}
              width={102}
              min={-99.99}
              step={1}
              unit="%"
              onValue={setFxPct}
            />
          </>
        )}
        <Select
          label={t`压力展示币`}
          width={98}
          value={unit}
          options={units.map((u) => [u, u] as const)}
          onValue={setUnit}
        />
        <Segmented
          size="sm"
          label={t`压力归因维度`}
          value={by}
          options={[
            ['position', t`按持仓`],
            ['account', t`按账户`],
            ['asset', t`按资产`],
          ]}
          onValue={(next) => {
            if (next) {
              setBy(next as StressBy)
              setSelected(undefined)
            }
          }}
        />
        {group && (
          <Button size="sm" onClick={() => setSelected(undefined)}>
            {t`返回分组`} · {by === 'account' ? account(group.members[0].leaf) : group.key}
          </Button>
        )}
      </div>
      {history ? (
        <PortfolioStressHistory
          leaves={group ? group.members.map((m) => m.leaf) : leaves}
          specs={specs}
          directory={directory}
          replayUntil={replayUntil}
          unit={unit}
          ratesOf={ratesOf}
          by={positions ? 'position' : by}
          select={setSelected}
          inspect={inspect}
          amount={amount}
        />
      ) : (
        <>
          <div className="kc-cost-note">{t`情景假设，非历史波动率。先变动标记价，再冲击外币兑展示币的汇率。股票和现货重估市值，合约只重估结算币浮盈。正数为损失，负数为收益。`}</div>
          <div
            role="status"
            aria-label={t`压力损失汇总`}
            data-stress-loss={loss?.loss.toFixed()}
            data-stress-missing={missing}
          >
            {!summary ? (
              t`价格和汇率变化须大于 −100%`
            ) : !count ? (
              t`当前账户范围没有持仓`
            ) : (
              <>
                {group ? t`分组损失` : t`合计损失`}{' '}
                <strong>
                  {amount(loss?.loss, unit)} {unit}
                </strong>
                {' · '}
                {t`价格损失`} {amount(loss?.price, unit)}
                {' · '}
                {t`汇率损失`} {amount(loss?.fx, unit)}
                {' · '}
                {t`已估值`} {count - missing}/{count}
                {missing > 0 && <span className="kc-gate-missing"> · {t`缺数据，暂停合计`}</span>}
              </>
            )}
          </div>
          {rows && rows.length > 0 && (
            <div className="kc-exec-scroll">
              <table aria-label={t`压力损失贡献`}>
                <thead>
                  <tr>
                    {positions ? (
                      <>
                        <th>{t`成分账户`}</th>
                        <th>{t`品种`}</th>
                        <th>{t`持仓数量`}</th>
                        <th>{t`标记价 → 压力价`}</th>
                        <th>{t`结算币`}</th>
                        <th>{t`原汇率`}</th>
                      </>
                    ) : (
                      <>
                        <th>{by === 'account' ? t`账户` : t`资产`}</th>
                        <th>{t`已估值`}</th>
                      </>
                    )}
                    <th>{t`价格损失`}</th>
                    <th>{t`汇率损失`}</th>
                    <th>
                      {t`损失贡献`} · {unit}
                    </th>
                    <th>{t`状态`}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ key, members, result }) => {
                    const { leaf, rate, target } = members[0]
                    const reasons = members.flatMap((m) => (m.issue ? [issues[m.issue]] : []))
                    return (
                      <tr
                        key={key}
                        data-stress-loss={result?.loss.toFixed()}
                        data-stress-missing={reasons.length}
                        data-stress-account={positions || by === 'account' ? leaf.account.id : undefined}
                        data-stress-instrument={positions ? leaf.instrument : undefined}
                        data-stress-asset={positions || by === 'asset' ? members[0].asset : undefined}
                      >
                        {positions ? (
                          <>
                            <td>
                              <Button size="sm" variant="link" onClick={() => inspect(leaf)}>
                                {account(leaf)}
                              </Button>
                            </td>
                            <td>{leaf.instrument}</td>
                            <td>{leaf.qty}</td>
                            <td>{target ? leaf.mark + ' → ' + target.toFixed() : '—'}</td>
                            <td>{leaf.currency || '—'}</td>
                            <td>{rate?.gt(0) ? rate.toPrecision(6) : '—'}</td>
                          </>
                        ) : (
                          <>
                            <td>
                              <Button size="sm" variant="link" onClick={() => setSelected(key)}>
                                {by === 'account' ? account(leaf) : key}
                              </Button>
                            </td>
                            <td>
                              {members.length - reasons.length}/{members.length}
                            </td>
                          </>
                        )}
                        <td>{amount(result?.price, unit)}</td>
                        <td>{amount(result?.fx, unit)}</td>
                        <td>{amount(result?.loss, unit)}</td>
                        <td className={reasons.length ? 'kc-gate-missing' : undefined}>
                          {[...new Set(reasons)].join(' · ') || '—'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  )
}
