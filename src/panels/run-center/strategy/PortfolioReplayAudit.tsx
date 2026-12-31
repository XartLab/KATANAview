// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec } from '@katanaview/ledger'
import { useDisplayZone } from '../../../time/use-display-zone'
import { formatDate } from '../../../time/format'
import { Button } from '../../../ui/Button'
import { ListTable } from '../../kit/table/ListTable'
import { pct } from '../../ledger-tables/rebalance-rows'
import { capacityProfile, freezeAllocation, replayEvents, type ReplayInputs } from './portfolio-replay-audit'

function snapshot(input: ReplayInputs) {
  const frame = freezeAllocation(input)
  if (!frame) return null
  const profile = capacityProfile(frame)
  if (input.capacity && !profile) return null
  return { frame, profile }
}
const money = (x: number) => dec(String(x)).toFormat(2)
export function PortfolioReplayAudit({ input }: { input: ReplayInputs }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [review, setReview] = useState<ReturnType<typeof snapshot>>()
  const [scale, setScale] = useState(1)
  const [index, setIndex] = useState(0)
  const control = (
    <Button
      size="sm"
      aria-pressed={!!review}
      onClick={() => {
        setReview(review ? undefined : snapshot(input))
        setScale(1)
        setIndex(0)
      }}
    >{t`冻结策略与训练区间`}</Button>
  )
  if (!review)
    return (
      <>
        {control}
        {review === null && <div role="status">{t`无法冻结该组参数，请核对成交量与费率`}</div>}
      </>
    )
  const { frame, profile } = review
  const selected = profile?.rows.find((r) => r.scale === scale)
  const result = selected?.result ?? frame.baseline
  const events = replayEvents(result, frame.initial)
  if (!events)
    return (
      <>
        {control}
        <div role="alert">{t`逐事件现金和市值无法与日终对账`}</div>
      </>
    )
  const labels = { mark: t`收盘估值`, sell: t`卖出成交`, buy: t`买入成交`, close: t`日终结账` }
  const event = events[index]
  const windowStart = Math.max(0, index - 7)
  const visible = events.slice(windowStart, index + 1).map((e, i) => ({ ...e, index: windowStart + i }))
  const date = (n: number) => formatDate(n, zone)
  const start = frame.periods[0].start
  const last = frame.periods[frame.periods.length - 1].end
  return (
    <section aria-label={t`固定策略样本外回放`}>
      {control}
      <div
        role="status"
        aria-label={t`冻结策略版本`}
        data-version={frame.version}
        data-training-end={frame.cutoff}
        data-replay-start={start}
        data-replay-end={last}
        data-fee-bp={frame.rules.feeBp}
      >
        {frame.version} · {t`训练`} {date(frame.start)} – {date(frame.cutoff)} · {t`样本外`} {date(start)} –{' '}
        {date(last)}
        {' · '}
        {frame.adjusted ? t`后复权` : t`原始价格`} · {frame.rules.feeBp} bp · {frame.currency}
        {frame.capacity && (
          <>
            {' '}
            · {t`参与率`} {frame.capacity.participation}% · {t`保留日量`} {frame.capacity.liquidityPct}% ·{' '}
            {t`满参与冲击`} {frame.capacity.impactBp} bp
          </>
        )}
      </div>
      <div className="kc-cost-note">
        {t`冻结权重`} {frame.symbols.map((s, i) => s + ' ' + pct(frame.weights[i])).join(' · ')}
      </div>
      {profile && (
        <>
          <ListTable
            label={t`固定策略本金与瓶颈`}
            rows={profile.rows}
            rowId={(r) => String(r.scale)}
            columns={[
              {
                id: 'capital',
                label: t`起始资金`,
                width: 150,
                cell: (r) => (
                  <Button
                    size="sm"
                    aria-pressed={scale === r.scale}
                    onClick={() => {
                      setScale(r.scale)
                      setIndex(0)
                    }}
                  >
                    {r.scale}× {money(r.amount)}
                  </Button>
                ),
              },
              { id: 'gross', label: t`毛盈亏`, width: 103, align: 'end', cell: (r) => money(r.gross) },
              {
                id: 'cost',
                label: t`费用与冲击`,
                width: 110,
                align: 'end',
                cell: (r) => money(r.commission + r.impact),
              },
              {
                id: 'net',
                label: t`净盈亏`,
                width: 116,
                align: 'end',
                cell: (r) => (
                  <span
                    data-amount={r.amount}
                    data-net={r.net}
                    data-nav={r.nav}
                    data-gross={r.gross}
                    data-fee={r.commission}
                    data-impact={r.impact}
                    data-gaps={r.gaps.join(',')}
                    data-largest={r.largest}
                    data-limiting={r.instrument ?? ''}
                  >
                    {money(r.net)}
                  </span>
                ),
              },
              { id: 'change', label: t`净收益率`, width: 98, align: 'end', cell: (r) => pct(r.result.change) },
              {
                id: 'bottleneck',
                label: t`累计日量缺口最大品种`,
                width: 186,
                cell: (r) => (r.instrument ? r.instrument + ' ' + money(r.largest) : '—'),
              },
            ]}
          />
          <div
            role="status"
            aria-label={t`本金与净收益转折`}
            data-peak={profile.peak.amount}
            data-crossings={profile.crossings.length}
          >
            {t`档内最高净盈亏`} {money(profile.peak.net)} · {t`本金`} {money(profile.peak.amount)}
            {!profile.crossings.length && <> · {t`相邻档位未观察到净盈亏过零`}</>}
            {profile.crossings.map((c) => (
              <span key={c.left + '-' + c.right}>
                {' '}
                · {t`净盈亏过零估计`} {money(c.estimate)} [{money(c.left)}, {money(c.right)}]
              </span>
            ))}
          </div>
        </>
      )}
      <div className="kc-cost-chips">
        <Button size="sm" disabled={!index} onClick={() => setIndex(0)}>{t`回到首事件`}</Button>
        <Button size="sm" disabled={!index} onClick={() => setIndex(index - 1)}>{t`上一事件`}</Button>
        <Button
          size="sm"
          disabled={index >= events.length - 1}
          onClick={() => setIndex(index + 1)}
        >{t`下一事件`}</Button>
        <Button
          size="sm"
          disabled={index >= events.length - 1}
          onClick={() => setIndex(events.length - 1)}
        >{t`回放至末事件`}</Button>
      </div>
      <div
        role="status"
        aria-label={t`事件净值`}
        data-event-index={index}
        data-events={events.length}
        data-market={event.market}
        data-cash={event.cash}
        data-nav={event.nav}
        data-kind={event.kind}
        data-initial={selected?.amount ?? frame.capital}
        data-change={result.change}
      >
        {index + 1}/{events.length} · {labels[event.kind]} · {t`净值`} {money(event.nav)} {frame.currency} ·{' '}
        {t`按日收盘估值及模拟成交顺序回放`}
      </div>
      <ListTable
        label={t`样本外估值与模拟成交事件`}
        rows={visible}
        rowId={(r) => String(r.index)}
        columns={[
          { id: 'date', label: t`日期`, width: 105, cell: (r) => date(frame.periods[r.day].end) },
          {
            id: 'event',
            label: t`事件`,
            width: 173,
            cell: (r) => labels[r.kind] + (r.asset === null ? '' : ' ' + frame.symbols[r.asset]),
          },
          { id: 'trade', label: t`成交额`, width: 106, align: 'end', cell: (r) => money(r.trade) },
          { id: 'fee', label: t`费用与冲击`, width: 103, align: 'end', cell: (r) => money(r.commission + r.impact) },
          { id: 'cash', label: t`现金`, width: 111, align: 'end', cell: (r) => money(r.cash) },
          { id: 'market', label: t`持仓市值`, width: 111, align: 'end', cell: (r) => money(r.market) },
          { id: 'nav', label: t`净值`, width: 111, align: 'end', cell: (r) => money(r.nav) },
        ]}
      />
    </section>
  )
}
