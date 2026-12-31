// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useRef, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { bookLeaves, dec, sumMoney, type Money } from '@katanaview/ledger'
import { isCnVenue, parseSymbolRef } from '@katanaview/market/catalog'
import { settlementBasis } from '@katanaview/market/rules'
import { GaugeBar } from '@katana-ui/react/quotes'
import { useDirectoryView } from '../../../connections/sources/data-sources'
import { translateText } from '../../../i18n/translate-message'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { Select } from '../../../ui/Select'
import { StatStrip } from '../../../ui/StatStrip'
import { usePanelHost } from '../../kit/host'
import { scopeOf, BOOK_SCOPES } from '../../ledger-tables/book-overview'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { sellableNow } from '../../ledger-tables/position-book'
import { useRebalance } from '../../ledger-tables/use-rebalance'
import { PortfolioWeights } from './PortfolioWeights'
import { pnlTone } from '../run-center-model'
import { byKey } from './market-breakdown'
import { PortfolioCapital } from './PortfolioCapital'
import { AccountExposure } from './AccountExposure'
import { PortfolioPerformance } from './PortfolioPerformance'
import './portfolio-exposure.css'
import type { StrategyView } from './types'

const money = (n: string | null) => (n === null ? '—' : dec(n).toFormat(2))
const amounts = (values: Money[], currency: string) =>
  values.map((v) => money(v.amount) + (v.currency === currency ? '' : ' ' + v.currency)).join(' / ') || '—'

// 资产按账户取台账，不把同账户的仓位全部归给当前策略。切换账户不改变工作区的交易账户。
export function PortfolioAssets({
  view,
  inspect,
}: {
  view: StrategyView
  inspect: (id: string, symbol: string) => void
}) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const directory = useDirectoryView().byRef
  const targets = useSelector(host.store, (s) => s.prefs.targets)
  const [chosen, setChosen] = useState(view.selected?.ledgerAccountId)
  const [selectedTarget, setSelectedTarget] = useState<{ id: string; instrument?: string }>()
  const [openError, setOpenError] = useState<string>()
  const accountId = chosen ?? view.selected?.ledgerAccountId
  const portfolios = targets.filter((x) => accountId && x.accountIds.includes(accountId))
  const target = portfolios.find((x) => x.id === selectedTarget?.id) ?? portfolios[0] ?? null
  const { input, result, book, rules } = useRebalance(target)
  const accounts = input.accounts.filter((a) => a.archivedAt === null)
  const account = accounts.find((a) => a.id === accountId)
  const id = account?.id
  const [modeId, setModeId] = useState('account')
  const exposure = modeId === 'exposure'
  const [pickedLeaf, setPickedLeaf] = useState<string>()
  const selectedRow = useRef<HTMLTableRowElement>(null)
  useLayoutEffect(() => {
    if (exposure || !pickedLeaf) return
    selectedRow.current?.focus({ preventScroll: true })
    selectedRow.current?.scrollIntoView({ block: 'nearest' })
  }, [exposure, pickedLeaf])
  const choose = (next: string, leafId?: string) => {
    if (next !== id) {
      setSelectedTarget(undefined)
      setOpenError(undefined)
      setChosen(next)
    }
    setPickedLeaf(leafId)
    if (exposure || modeId === 'funds') setModeId('account')
  }
  const mode = (
    <Segmented
      size="sm"
      label={t`组合资产视图`}
      value={modeId}
      options={[
        ['account', t`账户持仓`],
        ['exposure', t`跨账户敞口`],
        ['performance', t`区间归因`],
        ['funds', t`资金与权限`],
      ]}
      onValue={(value) => {
        if (value) setModeId(value)
      }}
    />
  )
  const leaves = bookLeaves({
    ...input,
    positions: input.positions.filter((p) => p.accountId === id),
    liveOrders: input.liveOrders.filter((o) => o.accountId === id),
  })
  const zone = useDisplayZone()
  const recorded = new Set(leaves.filter((x) => x.held).map((x) => x.instrument))
  const unposted = (view.instances ?? [])
    .filter((x) => (id ? x.ledgerAccountId === id : !chosen && x === view.selected))
    .flatMap((instance) =>
      instance.positions
        .filter((p) => p.positionSide !== 'FLAT' && !dec(p.quantity).isZero() && !recorded.has(p.instrumentId))
        .map((position) => ({ instance, position })),
    )
  const groups = byKey(leaves, (x) =>
    JSON.stringify([x.currency, x.notional, isCnVenue(parseSymbolRef(x.instrument).venue?.id ?? '')]),
  )
  const label = (a: (typeof accounts)[number]) =>
    i18n._(BOOK_SCOPES.find(([key]) => key === scopeOf(a))![1]) + ' · ' + a.name
  const open = (kind: 'positions' | 'rebalanceDesk') => {
    setOpenError(undefined)
    const shown = host.showPanel(kind)
    if (!shown.ok) return setOpenError(shown.message)
    if (!shown.id || !account) return
    const applied =
      kind === 'positions'
        ? host.panelAction(shown.id, { type: 'set', key: 'scope', value: scopeOf(account) })
        : target && host.panelAction(shown.id, { type: 'set', key: 'target', value: target.id })
    if (applied && !applied.ok) setOpenError(applied.message)
  }
  const accountControls = (
    <>
      {mode}
      <Select
        label={t`资产账户`}
        width={240}
        value={id ?? null}
        options={accounts.map((a) => [a.id, label(a)])}
        onValue={(next) => choose(next)}
      />
    </>
  )
  const details = (
    <>
      <div className="kc-cost-chips" data-portfolio-account={id}>
        {modeId === 'account' && accountControls}
        {account && target && (
          <Select
            label={t`目标组合`}
            width={200}
            value={target.id}
            options={portfolios.map((x) => [x.id, x.name + ' · ' + x.currency])}
            onValue={(id) => setSelectedTarget({ id })}
          />
        )}
        <Button size="sm" onClick={() => open('positions')}>{t`仓位簿`}</Button>
        <Button size="sm" onClick={() => open('rebalanceDesk')}>{t`再平衡台`}</Button>
        {account && !target && <span>{t`在再平衡台新建目标组合，选择当前账户`}</span>}
        {openError && <span role="alert">{openError}</span>}
        {!account ? (
          <span>{accounts.length ? t`请选择台账账户` : t`还没有台账账户`}</span>
        ) : (
          !leaves.length && <span>{t`暂无持仓或在途订单`}</span>
        )}
      </div>
      {account && target && result && (
        <PortfolioWeights
          key={target.id}
          positionAccount={view.positionAccount}
          now={view.now ?? 0}
          book={book}
          rules={rules}
          target={target}
          accounts={accounts}
          result={result}
          initialInstrument={selectedTarget?.id === target.id ? selectedTarget.instrument : undefined}
          inspectReference={(id, instrument) => setSelectedTarget({ id, instrument })}
        />
      )}
      {groups.map(([key, rows]) => {
        const { currency, notional } = rows[0]
        const stocks = isCnVenue(parseSymbolRef(rows[0].instrument).venue?.id ?? '')
        const held = rows.filter((x) => x.held)
        const missing = held.some((x) => x.mv === null)
        const mv =
          missing || !held.length
            ? null
            : held.reduce((v, x) => v.plus(notional ? dec(x.mv!).abs() : dec(x.mv!)), dec('0')).toFixed()
        const pnl =
          held.length && held.every((x) => x.openPnl !== null)
            ? held.reduce((v, x) => v.plus(x.openPnl!), dec('0')).toFixed()
            : null
        const total = held.reduce((v, x) => v.plus(dec(x.mv ?? '0').abs()), dec('0'))
        const heading = (stocks ? t`A 股` : notional ? t`合约` : t`资产`) + ' · ' + (currency || t`币种未知`)
        return (
          <section key={key} className="kc-asset-group">
            <StatStrip
              label={heading}
              items={[
                { id: 'assets', label: heading, value: String(held.length), hint: missing ? t`缺行情或规格` : t`持仓` },
                { id: 'value', label: notional ? t`名义敞口` : t`持仓市值`, value: money(mv) },
                { id: 'open', label: t`浮动盈亏`, value: money(pnl) },
                {
                  id: 'closed',
                  label: t`已实现盈亏`,
                  value: amounts(sumMoney(held.flatMap((x) => x.closedPnl)), currency),
                },
                { id: 'fees', label: t`持仓手续费`, value: amounts(sumMoney(held.flatMap((x) => x.fees)), currency) },
                { id: 'flight', label: t`在途订单`, value: rows.reduce((v, x) => v + x.flightOrders, 0) },
              ]}
            />
            <div className="kc-exec-scroll">
              <table aria-label={heading}>
                <thead>
                  <tr>
                    <th>{t`品种`}</th>
                    <th>{t`场所`}</th>
                    <th>{stocks ? t`持仓股数` : t`持仓数量`}</th>
                    {stocks && (
                      <>
                        <th>{t`可卖`}</th>
                        <th>{t`T+1 锁定`}</th>
                        <th>{t`挂卖占用`}</th>
                      </>
                    )}
                    <th>{t`在途`}</th>
                    <th>{t`成本价`}</th>
                    <th>{t`估值价`}</th>
                    <th>{notional ? t`名义价值` : t`市值`}</th>
                    <th>{t`组内权重`}</th>
                    <th>{t`浮动盈亏`}</th>
                    <th>{t`手续费`}</th>
                    <th>{t`策略成交`}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const ref = row.instrument
                    const spec = directory.get(ref)
                    const { code, venue } = parseSymbolRef(ref)
                    const problem = row.account.stale
                      ? t`账户断线`
                      : row.account.mismatch.has(ref)
                        ? t`对账不符`
                        : row.stoppedAt !== null
                          ? t`行情已停`
                          : null
                    const settled = !problem && row.held && spec && settlementBasis(spec, view.now ?? 0)
                    const weight =
                      missing || total.isZero() || row.mv === null ? null : dec(row.mv).abs().div(total).toNumber()
                    const price = (v: string | null) => (v === null ? '—' : dec(v).toFormat(row.pricePlaces ?? 2))
                    return (
                      <tr
                        key={row.id}
                        ref={row.id === pickedLeaf ? selectedRow : undefined}
                        tabIndex={row.id === pickedLeaf ? -1 : undefined}
                        data-selected={row.id === pickedLeaf}
                        data-asset-instrument={ref}
                      >
                        <td title={ref}>
                          {code} {spec?.name !== code && spec?.name}{' '}
                          {problem && <span className="kc-gate-missing">{problem}</span>}
                        </td>
                        <td>{translateText(venue?.name ?? '')}</td>
                        <td>
                          {row.qty} {!stocks && row.leg !== 'net' && (row.leg === 'long' ? t`多` : t`空`)}
                        </td>
                        {stocks && (
                          <>
                            <td>{settled ? sellableNow(row) : '—'}</td>
                            <td>{settled ? row.t1Locked : '—'}</td>
                            <td>{settled ? row.reserved : '—'}</td>
                          </>
                        )}
                        <td>{row.inflight}</td>
                        <td>{price(row.avgPrice)}</td>
                        <td>{price(row.mark)}</td>
                        <td>{money(row.mv)}</td>
                        <td className="kc-order-bar">
                          {weight === null ? (
                            '—'
                          ) : (
                            <GaugeBar label={t`权重`} value={(100 * weight).toFixed(1) + '%'} share={weight} />
                          )}
                        </td>
                        <td className={'kc-run-pnl is-' + (pnlTone(row.openPnl) ?? 'flat')}>{money(row.openPnl)}</td>
                        <td>{amounts(row.fees, currency)}</td>
                        <td>
                          {view.instances
                            ?.filter((x) => x.ledgerAccountId === id && x.fills.some((f) => f.instrumentId === ref))
                            .map((x) => (
                              <Button size="sm" key={x.id} onClick={() => inspect(x.id, ref)}>
                                {x.id}
                              </Button>
                            ))}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )
      })}
      {unposted.length > 0 && (
        <section className="kc-asset-group">
          <strong>{t`引擎持仓 · 台账未列，未计入合计`}</strong>
          <div className="kc-exec-scroll">
            <table aria-label={t`台账未列的引擎持仓`}>
              <thead>
                <tr>
                  <th>{t`品种`}</th>
                  <th>{t`策略`}</th>
                  <th>{t`持仓数量`}</th>
                  <th>{t`成本价`}</th>
                  <th>{t`浮动盈亏`}</th>
                  <th>{t`估值时间`}</th>
                </tr>
              </thead>
              <tbody>
                {unposted.map(({ instance: x, position: p }) => {
                  const ref = p.instrumentId
                  const quote = x.costSpecs?.get(ref)?.quote
                  return (
                    <tr key={JSON.stringify([x.id, ref, p.positionSide])}>
                      <td>{ref}</td>
                      <td>
                        <Button size="sm" onClick={() => inspect(x.id, ref)}>
                          {x.id}
                        </Button>
                      </td>
                      <td>
                        {p.positionSide === 'SHORT' ? '−' : ''}
                        {p.quantity} {x.quantityUnits?.get(ref) ?? t`原量`}
                      </td>
                      <td>{p.avgPxOpen ?? '—'}</td>
                      <td>
                        {p.unrealizedPnl ?? '—'} {quote ?? t`币种未知`}
                      </td>
                      <td>{p.priceTs ? formatDateTime(p.priceTs, zone) : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  )
  return (
    <>
      <div hidden={modeId !== 'account'} className="kc-asset-details">
        {details}
      </div>
      {modeId === 'performance' && (
        <div className="kc-asset-details">
          <div className="kc-cost-chips">
            {accountControls}
            {!account && <span>{accounts.length ? t`请选择台账账户` : t`还没有台账账户`}</span>}
          </div>
          {account && (
            <PortfolioPerformance
              leaves={leaves}
              specs={book.specs}
              key={account.id}
              account={account}
              accounts={accounts}
              view={view}
              margins={input.margins}
              inspectAccount={choose}
              now={view.now ?? 0}
            />
          )}
        </div>
      )}
      {modeId === 'funds' && <PortfolioCapital lead={mode} view={view} initial={account} inspect={choose} />}
      {exposure && (
        <AccountExposure
          lead={mode}
          initialScope={account && scopeOf(account)}
          inspect={(leaf) => choose(leaf.account.id, leaf.id)}
        />
      )}
    </>
  )
}
