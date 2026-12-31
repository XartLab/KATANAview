// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type ReactNode } from 'react'
import { useLingui } from '@lingui/react/macro'
import { formatMoneyAmount, type BookLeaf, type Dec } from '@katanaview/ledger'
import { textOptions } from '../../../i18n/text'
import { translateText } from '../../../i18n/translate-message'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip } from '../../../ui/StatStrip'
import { BOOK_SCOPES, type BookScope } from '../../ledger-tables/book-overview'
import { ownerText, type Owner } from '../../ledger-tables/attribution'
import { strategyLots } from '../../ledger-tables/strategy-lots'
import { BookNotes } from '../../ledger-tables/BookNotes'
import { useBookOverview } from '../../ledger-tables/use-book-overview'
import { PortfolioCurrency } from './PortfolioCurrency'
import { PortfolioStress } from './PortfolioStress'
import { venueLabel } from './market-breakdown'
import { exposureCategory, exposureLeaves, portfolioExposure, type ExposureBy } from './portfolio-exposure'

// 与仓位簿共享账户范围、行情、权益及汇率。只在打开跨账户视图后订阅，穿透只切换本页所选账户。
export function AccountExposure({
  lead,
  initialScope,
  inspect,
}: {
  lead: ReactNode
  initialScope?: BookScope
  inspect: (leaf: BookLeaf) => void
}) {
  const { t } = useLingui()
  const [wanted, setWanted] = useState(initialScope)
  const [by, setBy] = useState<ExposureBy>('base')
  const [only, setOnly] = useState<string>()
  const [defects, setDefects] = useState(false)
  const [picked, setPicked] = useState<string>()
  const [showPnl, setShowPnl] = useState(false)
  const [showStress, setShowStress] = useState(false)
  const { input, scope, scopes, overviewOf, summaries, ratesOf, directory } = useBookOverview(wanted, by)
  const all = exposureLeaves(input, scope)
  const choices = [...new Map(all.map(({ account }) => [account.id, account])).values()]
  const selected = choices.find((a) => a.id === only)
  const leaves = selected ? all.filter((l) => l.account.id === selected.id) : all
  const overview = overviewOf(leaves, input.margins, selected?.id)
  const split = by === 'strategy' ? strategyLots(input.positions, input.specs, input.ownerOf) : undefined
  const { groups: allGroups, included, totals } = portfolioExposure(leaves, input.specs, overview, by, split)
  const groups = defects ? allGroups.filter((g) => g.members.some((m) => m.issues.length)) : allGroups
  const issueText = {
    spec: t`无规格`,
    unit: t`乘数缺失`,
    price: t`无行情`,
    currency: t`币种未知`,
    link: t`账户断线`,
    mismatch: t`对账不符`,
    stale: t`行情已停`,
    rate: t`未折算`,
    owner: t`未归因`,
  }
  const current = groups.find((row) => row.key === picked)
  const dimension = {
    base: t`标的`,
    market: t`市场`,
    instrument: t`品种`,
    assetClass: t`资产类别`,
    currency: t`原计价币`,
    strategy: t`策略 / 来源`,
  }[by]
  const label = (name: string, owner: Owner) => {
    if (by === 'strategy')
      return owner.kind === 'unknown' || (owner.kind === 'strategy' && !owner.name) ? t`未归因` : ownerText(owner)
    if (by === 'market') return venueLabel(name, t`场所未知`)
    if (by === 'assetClass') {
      const category = exposureCategory(name)
      return category ? translateText(category[1]) : t`未分类`
    }
    return name || t`币种未知`
  }
  const amount = (value: Dec | null | undefined, unit: string) =>
    value == null ? '—' : formatMoneyAmount(value.toFixed(), unit).replace('-', '−')
  const unit = overview.currency
  const count = included + '/' + leaves.length
  return (
    <section className="kc-asset-group kc-account-exposure" data-exposure-scope={scope} data-exposure-by={by}>
      <div className="kc-cost-chips">
        {lead}
        <Segmented
          size="sm"
          label={t`敞口账户范围`}
          value={scope}
          options={textOptions(BOOK_SCOPES.filter(([id]) => scopes.includes(id)))}
          onValue={(next) => {
            if (!next) return
            setWanted(next as BookScope)
            setOnly(undefined)
            setDefects(false)
            setPicked(undefined)
          }}
        />
        <Segmented
          size="sm"
          label={t`敞口分组`}
          value={by}
          options={[
            ['base', t`按标的`],
            ['market', t`按市场`],
            ['instrument', t`按品种`],
            ['assetClass', t`按资产类别`],
            ['currency', t`按计价币`],
            ['strategy', t`按策略`],
          ]}
          onValue={(next) => {
            if (!next) return
            setBy(next as ExposureBy)
            setPicked(undefined)
          }}
        />
        {choices.length > 1 && (
          <Select
            label={t`敞口成分账户`}
            width={156}
            value={selected ? 'id:' + selected.id : 'all'}
            options={[
              ['all', t`所有持仓账户`],
              ...choices.map((a) => ['id:' + a.id, a.code + ' · ' + a.name] as const),
            ]}
            onValue={(id) => {
              setOnly(id === 'all' ? undefined : id.slice(3))
              setPicked(undefined)
            }}
          />
        )}
        <Button
          size="sm"
          aria-pressed={defects}
          onClick={() => {
            setDefects(!defects)
            setPicked(undefined)
          }}
        >
          {defects ? t`显示全部分组` : t`仅显示有缺口的分组`}
        </Button>
        <Button size="sm" aria-pressed={showPnl} onClick={() => setShowPnl(!showPnl)}>{t`跨币种损益`}</Button>
        <Button
          size="sm"
          aria-pressed={showStress}
          onClick={() => setShowStress(!showStress)}
        >{t`跨币种持仓压力`}</Button>
      </div>
      <StatStrip
        label={t`账户敞口汇总`}
        items={[
          { id: 'equity', label: t`合计权益`, value: amount(overview.equity, unit), hint: unit },
          { id: 'long', label: t`多头`, value: amount(totals?.long, unit), hint: unit },
          { id: 'short', label: t`空头`, value: amount(totals?.short, unit), hint: unit },
          { id: 'net', label: t`净敞口`, value: amount(totals?.net, unit), hint: unit },
          { id: 'gross', label: t`总敞口`, value: amount(totals?.gross, unit), hint: unit },
          {
            id: 'included',
            label: t`计入持仓`,
            value: count,
            hint: t`不含在途委托`,
            tone: included < leaves.length ? 'warn' : 'neutral',
          },
        ]}
      />
      <BookNotes overview={overview} privacy={false} />
      {showStress && (
        <PortfolioStress
          key={scope}
          leaves={leaves}
          specs={input.specs}
          defaultUnit={unit}
          directory={directory}
          replayUntil={
            scope === 'replay'
              ? leaves.reduce(
                  (time, leaf) =>
                    Math.min(time, input.accounts.find((a) => a.id === leaf.account.id)?.replay?.lastTime ?? 0),
                  Infinity,
                )
              : undefined
          }
          ratesOf={ratesOf}
          amount={amount}
          inspect={inspect}
        />
      )}
      {showPnl && (
        <PortfolioCurrency
          key={scope}
          accounts={overview.accounts}
          leaves={leaves}
          summaries={summaries}
          ratesOf={ratesOf}
          amount={amount}
        />
      )}
      {by === 'strategy' && <span className="kc-cost-note">{t`按未平批次分摊，数量或方向不符的不归因。`}</span>}
      {groups.length === 0 ? (
        <span>{defects && allGroups.length ? t`所选账户没有估值或归属缺口` : t`当前账户范围没有持仓`}</span>
      ) : (
        <div className="kc-exec-scroll">
          <table aria-label={t`跨账户敞口`}>
            <thead>
              <tr>
                <th>{dimension}</th>
                <th>{t`账户数`}</th>
                <th>{by === 'currency' ? t`展示币` : t`计价`}</th>
                <th title={t`多头金额减去空头金额绝对值`}>{t`净敞口`}</th>
                <th title={t`每笔持仓金额的绝对值之和，合约按名义价值`}>{t`总敞口`}</th>
                <th>{t`多头`}</th>
                <th>{t`空头`}</th>
                <th>{t`已估值`}</th>
                <th>{t`折算浮盈`}</th>
              </tr>
            </thead>
            <tbody>
              {groups.map(({ key, name, currency, apart, totals: sums, accounts, members, missing, floating }) => (
                <tr
                  key={key}
                  data-selected={current?.key === key}
                  data-exposure-key={name}
                  data-currency={currency}
                  data-exposure-apart={apart}
                >
                  <td>
                    <Button
                      size="sm"
                      variant="link"
                      aria-expanded={current?.key === key}
                      onClick={() => setPicked(current?.key === key ? undefined : key)}
                    >
                      {label(name, members[0].owner)}
                    </Button>
                  </td>
                  <td>{accounts}</td>
                  <td>
                    {currency} {apart && <span className="kc-gate-missing">{t`原币单列`}</span>}
                  </td>
                  <td>{amount(sums?.net, currency)}</td>
                  <td>{amount(sums?.gross, currency)}</td>
                  <td>{amount(sums?.long, currency)}</td>
                  <td>{amount(sums?.short, currency)}</td>
                  <td className={missing ? 'kc-gate-missing' : undefined}>
                    {members.length - missing}/{members.length}
                  </td>
                  <td>{amount(floating, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {current && (
        <>
          <strong>
            {label(current.name, current.members[0].owner)} · {t`敞口成分`}
          </strong>
          <div className="kc-exec-scroll">
            <table aria-label={t`敞口成分`}>
              <thead>
                <tr>
                  <th>{t`成分账户`}</th>
                  <th>{t`品种`}</th>
                  <th>{t`市场`}</th>
                  <th>{t`持仓数量`}</th>
                  <th>{t`原币金额`}</th>
                  <th>
                    {t`敞口`} · {current.currency}
                  </th>
                  <th>{t`状态`}</th>
                  <th>{t`原币浮盈`}</th>
                </tr>
              </thead>
              <tbody>
                {current.members.map(
                  ({ holding, leaf, native, value, market, assetClass, sourceCurrency, issues: reasons }) => {
                    const { account, instrument } = leaf
                    const issues = reasons.map((reason) => issueText[reason])
                    return (
                      <tr
                        key={leaf.id}
                        data-exposure-account={account.id}
                        data-exposure-instrument={instrument}
                        data-asset-class={assetClass}
                        data-source-currency={sourceCurrency}
                      >
                        <td>
                          <Button
                            size="sm"
                            variant="link"
                            title={t`定位 ${instrument} 持仓`}
                            onClick={() => inspect(holding)}
                          >
                            {account.code} · {account.name}
                          </Button>
                        </td>
                        <td>{instrument}</td>
                        <td>{venueLabel(market, t`场所未知`)}</td>
                        <td>{leaf.qty}</td>
                        <td>
                          {native?.currency
                            ? formatMoneyAmount(native.amount, native.currency) + ' ' + native.currency
                            : '—'}
                        </td>
                        <td>{amount(value, current.currency)}</td>
                        <td className={issues.length ? 'kc-gate-missing' : undefined}>{issues.join(' · ') || '—'}</td>
                        <td>
                          {leaf.openPnl != null && leaf.currency
                            ? formatMoneyAmount(leaf.openPnl, leaf.currency) + ' ' + leaf.currency
                            : '—'}
                        </td>
                      </tr>
                    )
                  },
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}
