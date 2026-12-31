// SPDX-License-Identifier: AGPL-3.0-only
import { useRef, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { StatStrip } from '../../../ui/StatStrip'
import { Segmented } from '../../../ui/Segmented'
import { feeItemsText } from '../../ledger-tables/ledger-view'
import type { CostStats } from './execution-cost'
import type { ExecutionSample, LimitObservation } from './interval-cost'
import { afterFills, compareBenchmarks, type After, type AfterPrice } from './strategy-benchmarks'
import { MARKOUT_MS, type useExecutionPrices } from './use-strategy-benchmarks'
import { CostScenarios } from './CostScenarios'
import { useCostBasisLabels } from './use-cost-exclusions'

type Props = {
  summary: ReturnType<typeof useBenchmarkComparison>
  select: (row: ExecutionSample['row']) => void
}

const periodLabel = (ms: number) => (ms < 1000 ? ms + ' ms' : ms / 1000 + ' s')

function Movement({ after, ms }: { after: After; ms?: number }) {
  const { t } = useLingui()
  return (
    <td
      data-markout-ms={ms}
      data-mark-coverage={after.covered + '/' + after.count}
      title={t`已核对成交` + ' ' + after.covered + '/' + after.count}
    >
      {after.bp === null ? '—' : dec(after.bp).toFormat(2)}
      {after.covered !== after.count && (
        <span className="kc-cost-note">
          {' '}
          {after.covered}/{after.count}
        </span>
      )}
    </td>
  )
}

function Numbers({ stats, after }: { stats: CostStats; after: After }) {
  const { t } = useLingui()
  return (
    <>
      <td>{dec(stats.slippage).toFormat(2)}</td>
      <td>{dec(stats.bps).toFormat(2)}</td>
      <td>
        {stats.missingFees
          ? t`缺 ${stats.missingFees} 笔手续费`
          : stats.feesComplete
            ? dec(stats.fee).toFormat(2)
            : t`异币费用未折算`}
      </td>
      <td>{!stats.feesComplete ? '—' : dec(stats.cost).toFormat(2)}</td>
      <Movement after={after} />
    </>
  )
}

export function useBenchmarkComparison(
  samples: ExecutionSample[],
  prices: ReturnType<typeof useExecutionPrices>['prices'],
  current: ExecutionSample['row'] | undefined,
) {
  const [basis, setBasis] = useState<'recorded' | 'vwap' | 'twap'>('vwap')
  const [field, setField] = useState<keyof AfterPrice>('tradePrice')
  const { t } = useLingui()
  const [byLimit, setByLimit] = useState(false)
  const constraints = { blocked: t`曾受限`, sampled: t`采样时未受限`, market: t`无限价`, unknown: t`盘口不足` }
  const { pending, retry, lookup } = prices
  const entries = samples.map((sample) => ({ sample, value: lookup(sample.window) }))
  const { groups, missing } = compareBenchmarks(entries, basis, field, byLimit)
  const active = groups.find((g) => g.items.some((i) => i.sample.row === current))
  const selected = active?.items.find((i) => i.sample.row === current)?.section
  return {
    basis,
    setBasis,
    prices,
    byLimit,
    setByLimit,
    constraints,
    field,
    setField,
    pending,
    retry,
    groups,
    missing,
    entries,
    total: samples.length,
    current,
    selected,
    group: active ?? (groups.length === 1 ? groups[0] : undefined),
  }
}

export function BenchmarkSummary({ summary }: { summary: Props['summary'] }) {
  const { t } = useLingui()
  const labels = useCostBasisLabels()
  const { group, total, missing, field } = summary
  const stats = group?.stats,
    after = group?.after
  const amount = (v?: string | null) => (v == null ? '—' : dec(v).toFormat(2))
  const title = group
    ? [labels[group.basis], group.currency, group.constraint && summary.constraints[group.constraint]]
        .filter(Boolean)
        .join(' · ')
    : undefined
  const unknown = stats && !stats.feesComplete
  return (
    <StatStrip
      label={t`策略基准汇总`}
      items={[
        {
          id: 'covered',
          label: t`计入委托`,
          value: total - missing.length + ' / ' + total,
          hint: group ? title : summary.byLimit ? t`按币种、基准与限价分组` : t`按币种与基准分组`,
        },
        {
          id: 'compared',
          label: t`本组委托`,
          value: group?.items.length ?? '—',
          hint: stats ? t`成交 ${stats.count} 笔` : undefined,
        },
        {
          id: 'slippage',
          label: t`滑点`,
          value: amount(stats?.slippage),
          hint: stats ? amount(stats.bps) + ' bp' : undefined,
        },
        {
          id: 'fees',
          label: t`手续费`,
          value: unknown ? '—' : amount(stats?.fee),
          hint: stats?.missingFees
            ? t`缺 ${stats.missingFees} 笔手续费`
            : unknown
              ? t`异币费用未折算`
              : group?.currency,
        },
        {
          id: 'cost',
          label: t`本组损耗`,
          value: unknown ? '—' : amount(stats?.cost),
          hint: !unknown && stats?.costBps ? amount(stats.costBps) + ' bp' : undefined,
        },
        {
          id: 'after',
          label: (field === 'mid' ? t`盘口中价` : t`逐笔价`) + ' +' + periodLabel(summary.prices.horizon) + ' · bp',
          value: amount(after?.bp),
          hint: after ? t`覆盖 ${after.covered}/${after.count} 笔` : undefined,
        },
      ]}
    />
  )
}

export function StrategyBenchmarks({ summary, select }: Props) {
  const { t } = useLingui()
  const labels = useCostBasisLabels()
  const { basis, setBasis, field, setField, pending, retry, groups, missing, total, current } = summary
  const skipped = useRef<HTMLTableRowElement>(null)
  const why = {
    quantity: t`成交量不符`,
    identity: t`成交编号冲突`,
    limit: t`成交超出限价`,
    ambiguous: t`改价顺序不明`,
    empty: t`未成交`,
    window: t`成交与委托不符`,
    spec: t`缺适用合约规格`,
    invalid: t`缺母单、时段或限价记录`,
    incomplete: t`筛选未包含母单`,
    running: t`仍在执行`,
    pending: t`正在读取逐笔`,
    failed: t`逐笔读取失败`,
    offline: t`缺存档且行情离线`,
    duration: t`起止时间无效`,
    unsupported: t`未提供历史逐笔`,
    coverage: t`逐笔覆盖不全`,
    emptyMarket: t`区间内无逐笔`,
    limitOnly: t`限价内无成交`,
    tooMany: t`超出逐笔读取上限`,
    noDuration: t`缺持续时间`,
    inconsistent: t`基准缺失或不一致`,
  }
  const zone = useDisplayZone()
  const { byLimit, setByLimit, constraints } = summary
  const moment = { start: t`下单时`, before: t`逐笔成交前`, after: t`逐笔成交后` }
  const open = ({ row }: ExecutionSample, detail?: LimitObservation) => (
    <td>
      <Button size="sm" onClick={() => select(row)}>
        {row.order.clientOrderId}
      </Button>
      <div className="kc-cost-note">{row.order.instrumentId}</div>
      {byLimit && detail?.kind === 'blocked' && (
        <div className="kc-cost-note">
          {formatDateTime(detail.time, zone)} · {moment[detail.moment]}
          <br />
          {detail.side === 'buy'
            ? t`卖一 ${detail.price} 高于买入限价 ${detail.limit}`
            : t`买一 ${detail.price} 低于卖出限价 ${detail.limit}`}
        </div>
      )}
    </td>
  )
  const { curve, setCurve, setFocusMs, horizon } = summary.prices
  const movements = (samples: ExecutionSample[]) =>
    MARKOUT_MS.map((ms) => (
      <Movement
        key={ms}
        ms={ms}
        after={afterFills(
          samples.map((sample) => ({ sample, value: summary.prices.lookup(sample.window, ms) })),
          field,
        )}
      />
    ))
  const [scenarios, setScenarios] = useState(false)
  if (scenarios)
    return (
      <CostScenarios
        entries={summary.entries}
        close={() => setScenarios(false)}
        select={(row) => {
          setScenarios(false)
          select(row)
        }}
      />
    )
  const n = total - missing.length
  return (
    <>
      <div className="kc-cost-chips">
        <Segmented
          size="sm"
          label={t`策略对照价`}
          value={basis}
          options={[
            ['recorded', t`原始基准`],
            ['vwap', t`区间均价 · 按量`],
            ['twap', t`区间均价 · 按时`],
          ]}
          onValue={(value) => {
            if (value === 'recorded' || value === 'vwap' || value === 'twap') setBasis(value)
          }}
        />
        <Segmented
          size="sm"
          label={t`成交后观察价`}
          value={field}
          options={[
            ['tradePrice', t`逐笔价`],
            ['mid', t`盘口中价`],
          ]}
          onValue={(v) => {
            if (v === 'tradePrice' || v === 'mid') setField(v)
          }}
        />
        <Button size="sm" aria-pressed={curve} onClick={() => setCurve(!curve)}>{t`时点对照`}</Button>
        <Button size="sm" onClick={() => setScenarios(true)}>{t`交易前试算`}</Button>
        <Button size="sm" aria-pressed={byLimit} onClick={() => setByLimit(!byLimit)}>{t`按限价分组`}</Button>
        <span role="status">{t`已计入 ${n}/${total} 单`}</span>
        {!!missing.length && (
          <Button
            size="sm"
            variant="link"
            onClick={() => {
              skipped.current?.focus({ preventScroll: true })
              skipped.current?.scrollIntoView({ block: 'start', inline: 'nearest' })
            }}
          >{t`未计入 ${missing.length} 单`}</Button>
        )}
        {pending > 0 && curve && <span className="kc-cost-note">{t`待读取 ${pending} 组`}</span>}
        {!pending &&
          (missing.some(({ issue }) => ['failed', 'offline', 'coverage'].includes(issue)) ||
            groups.some(({ after }) => after.covered < after.count)) && (
            <Button size="sm" onClick={retry}>{t`重试行情`}</Button>
          )}
      </div>
      <div className="kc-exec-scroll kc-order-list">
        <table aria-label={t`策略基准对照`}>
          <thead>
            <tr>
              <th>{t`委托 / 基准`}</th>
              {curve ? (
                MARKOUT_MS.map((ms) => (
                  <th key={ms} scope="col">
                    <Button size="sm" aria-pressed={ms === horizon} onClick={() => setFocusMs(ms)}>
                      {periodLabel(ms)}
                    </Button>
                  </th>
                ))
              ) : (
                <>
                  <th>{t`滑点金额`}</th>
                  <th>{t`滑点`} · bp</th>
                  <th>{t`手续费`}</th>
                  <th>{t`损耗`}</th>
                  <th>{t`成交后`} 500 ms · bp</th>
                </>
              )}
            </tr>
          </thead>
          {groups.map(({ currency, basis: label, constraint, items, stats, after, matched }) => (
            <tbody key={JSON.stringify([currency, label, constraint])} data-constraint={constraint}>
              <tr data-total="">
                <th scope="row">
                  {constraint && constraints[constraint] + ' · '}
                  {labels[label]} · {currency} · {items.length} {t`单`}
                </th>
                {curve ? movements(items.map((item) => item.sample)) : <Numbers stats={stats} after={after} />}
              </tr>
              {!curve &&
                matched?.pairs.map((pair) => (
                  <tr key={pair.basis} data-same-basis={pair.basis}>
                    <td colSpan={6}>
                      {t`同批 ${pair.count} 笔`} · {labels[pair.basis]} {dec(pair.original).toFormat(2)} →{' '}
                      {labels[label]} {dec(pair.interval).toFormat(2)}
                      {' · '}
                      {t`损耗差`} {dec(pair.delta).toFormat(2)} {currency}
                    </td>
                  </tr>
                ))}
              {!curve && !!matched?.excluded && (
                <tr>
                  <td colSpan={6}>{t`${matched.excluded} 笔缺统一基准或同币费用，未对照`}</td>
                </tr>
              )}
              {!curve && !!stats.otherFees.length && (
                <tr>
                  <td colSpan={6}>
                    {t`异币手续费单列`} · {feeItemsText(stats.otherFees)}
                  </td>
                </tr>
              )}
              {items.map(({ sample, section, value, after: movement }) => (
                <tr key={sample.row.key} data-selected={current === sample.row}>
                  {open(sample, value?.constraint)}
                  {curve ? movements([sample]) : <Numbers stats={section.stats} after={movement} />}
                </tr>
              ))}
            </tbody>
          ))}
          {!!missing.length && (
            <tbody>
              <tr ref={skipped} tabIndex={-1}>
                <th colSpan={6} scope="rowgroup">
                  {t`未计入`} · {missing.length}
                </th>
              </tr>
              {missing.map(({ sample, issue }, i) => (
                <tr key={JSON.stringify([sample.row.key, i])} data-selected={current === sample.row}>
                  {open(sample)}
                  <td colSpan={5}>{why[issue]}</td>
                </tr>
              ))}
            </tbody>
          )}
        </table>
        {!total && <p>{t`当前筛选没有订单`}</p>}
      </div>
      <span className="kc-cost-note">
        {curve
          ? t`正值有利。按有报价的成交额加权。点列头看明细。`
          : byLimit
            ? t`采样时对手价在限价内，仍可能需要排队。`
            : t`滑点为正表示多付。成交后为正表示有利，按成交额加权。`}
      </span>
    </>
  )
}
