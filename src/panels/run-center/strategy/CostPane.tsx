// SPDX-License-Identifier: AGPL-3.0-only
import { dec, type Dec, type Fee } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, type ReactNode } from 'react'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { localZoneName } from '../../../time/zone'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip, type StatItem } from '../../../ui/StatStrip'
import { instrumentCode } from '../../ledger-tables/ledger-view'
import {
  costConclusion,
  costReport,
  groupCosts,
  groupOrders,
  hourIn,
  type CostBasis,
  type CostGroup,
  type CostOrder,
  type CostSection,
  type CostStats,
  type Dimension,
} from './execution-cost'
import { fillKey } from './selection'
import type { BoardFill, StrategyView } from './types'

const DIMENSIONS: Dimension[] = ['venue', 'side', 'size', 'hour']
const dash = '—'

const grouped = (value: Dec, places: number) => value.toFormat(places)
/** 金额：够一个单位的取两位小数，更小的留 4 位有效数字，不让小额变成 0。 */
const money = (value: string) => {
  const number = dec(value)
  if (number.abs().gte(1) || number.isZero()) return grouped(number, 2)
  const text = number.toPrecision(4).replace(/(\.\d*?[1-9])0+$/, '$1')
  return (text.split('.')[1]?.length ?? 0) < 2 ? number.toFixed(2) : text
}
const bps = (value: string) => {
  const number = dec(value)
  return `${number.gt(0) ? '+' : ''}${grouped(number, 1)}`
}
const feeList = (fees: readonly Fee[]) =>
  fees
    .filter((fee) => !dec(fee.amount).isZero())
    .map((fee) => `${money(fee.amount)} ${fee.currency}`)
    .join(' · ')
const tone = (value: string) => (dec(value).gt(0) ? 'danger' : dec(value).lt(0) ? 'ok' : undefined)

/** 从已平仓的毛盈亏里取这个计价币的。没有就是 null，不拿别的币种顶替。 */
export type GrossByCurrency = ReadonlyMap<string, Dec>

// 「成交与成本」：先给一句成本结论和分组，点进去看订单和成交；逐笔成交表在旁边一键切过去。
export function CostPane({ view, gross, fills }: { view: StrategyView; gross: GrossByCurrency; fills: ReactNode }) {
  const { t } = useLingui()
  const [mode, setMode] = useState<'cost' | 'fills'>('cost')
  return (
    <>
      <div className="kc-cost-mode">
        <Segmented
          size="sm"
          label={t`成交与成本视图`}
          value={mode}
          options={[
            ['cost', t`成本`],
            ['fills', t`成交明细`],
          ]}
          onValue={(next) => next && setMode(next as 'cost' | 'fills')}
        />
      </div>
      {mode === 'cost' ? <CostView view={view} gross={gross} openFills={() => setMode('fills')} /> : fills}
    </>
  )
}

function CostView({ view, gross, openFills }: { view: StrategyView; gross: GrossByCurrency; openFills: () => void }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const timeZone = zone === 'local' ? localZoneName() : zone === 'utc' ? 'UTC' : zone
  const { selected, costFills } = view
  const report = useMemo(
    () => costReport(costFills, { truncated: !!selected?.fillsTruncated }),
    [costFills, selected?.fillsTruncated],
  )
  const [sectionKey, setSectionKey] = useState<string | null>(null)
  const [dimensions, setDimensions] = useState<Dimension[]>(['venue', 'side', 'size'])
  const [drill, setDrill] = useState<{ group: string | null; order: string | null }>({ group: null, order: null })
  const sectionId = (section: CostSection) => `${section.basis}:${section.currency}`
  // 一笔滑点都算不出时，退到只算手续费的那几节，同样能分批、点进去。
  const feeMode = report.sections.length === 0
  const sections = feeMode ? report.feeSections : report.sections
  const section = sections.find((item) => sectionId(item) === sectionKey) ?? sections[0]
  const hourOf = useMemo(() => hourIn(timeZone), [timeZone])
  const groups = useMemo(
    () => (section ? groupCosts(section.rows, dimensions, hourOf) : []),
    [section, dimensions, hourOf],
  )
  const group = groups.find((item) => item.key === drill.group)
  const orders = useMemo(() => (group ? groupOrders(group) : []), [group])
  const order = orders.find((item) => item.key === drill.order)
  const fills = useMemo(() => new Map(selected?.fills.map((fill) => [fillKey(fill), fill])), [selected?.fills])

  const basisName: Record<CostBasis, string> = {
    mid: t`下单时中间价`,
    last: t`最新成交价`,
    mark: t`标记价`,
    before_fill: t`成交前最近的市价（事后查的）`,
  }
  const basisText = (basis: CostBasis | 'none') => (basis === 'none' ? t`只算手续费` : basisName[basis])
  const dimensionName: Record<Dimension, string> = {
    venue: t`场所`,
    side: t`方向`,
    size: t`订单大小`,
    hour: t`时段`,
  }
  const sizeName = (code: string, currency: string) => {
    const unit = currency
    switch (code) {
      case '<1k':
        return t`订单 <1千 ${unit}`
      case '1k-10k':
        return t`订单 1千–1万 ${unit}`
      case '10k-100k':
        return t`订单 1万–10万 ${unit}`
      default:
        return t`订单 >10万 ${unit}`
    }
  }
  const labelOf = (labels: CostGroup['labels'], currency: string) => {
    const parts: string[] = []
    if (labels.venue) parts.push(labels.venue)
    if (labels.side) parts.push(labels.side === 'buy' ? t`买单` : t`卖单`)
    if (labels.size) parts.push(sizeName(labels.size, currency))
    if (labels.hour) parts.push(labels.hour === 'none' ? t`时间未知` : t`${labels.hour} 点`)
    return parts.join(' · ') || t`全部成交`
  }
  const sentence = (labels: CostGroup['labels'], currency: string) => {
    const parts: string[] = []
    const side = labels.side === 'buy' ? t`买单` : labels.side === 'sell' ? t`卖单` : ''
    if (labels.venue || side) parts.push(`${labels.venue ?? ''}${labels.venue && side ? ' ' : ''}${side}`)
    if (labels.size) parts.push(sizeName(labels.size, currency))
    if (labels.hour) parts.push(labels.hour === 'none' ? t`时间未知` : t`${labels.hour} 点`)
    return parts.join(t`、`) || t`全部成交`
  }

  const { skipped } = report
  const reasons = [
    skipped.no_benchmark > 0 && t`缺基准价 ${skipped.no_benchmark}`,
    skipped.not_stored > 0 && t`当时的成交没存到 ${skipped.not_stored}`,
    skipped.no_spec > 0 && t`缺合约规格 ${skipped.no_spec}`,
    skipped.inverse > 0 && t`币本位合约不算金额 ${skipped.inverse}`,
  ].filter(Boolean)

  if (!report.total)
    return (
      <p className="kc-cost-empty" role="status">
        {t`该实例暂无成交`}
      </p>
    )

  const coverage = (
    <p className="kc-cost-note" data-part="coverage">
      {t`${report.usable}/${report.total} 笔能算`}
      {reasons.length > 0 && ` · ${reasons.join(' · ')}`}
      {report.truncated && ` · ${t`只含已知成交`}`}
    </p>
  )

  if (!section)
    return (
      <p className="kc-cost-empty" role="status">
        {t`该实例暂无成交`}
      </p>
    )

  const { stats, currency } = section
  const conclusion = costConclusion(section, groups)
  const closed = gross.get(currency)
  const share = closed && closed.gt(0) ? `${grouped(dec(stats.cost).div(closed).times(100), 1)}%` : dash
  const headline = feeMode
    ? share === dash
      ? t`手续费共 ${money(stats.fee)} ${currency}，没有已平仓的毛盈亏，不算占比`
      : t`手续费共 ${money(stats.fee)} ${currency}，占毛盈亏 ${share}`
    : conclusion.kind === 'few'
      ? t`只有 ${stats.count} 笔能算，不到 5 笔，先不下结论`
      : conclusion.kind === 'thin'
        ? t`每一批都不到 5 笔，先不下结论，可以少分几项再看`
        : conclusion.kind === 'none'
          ? t`各批的滑点加手续费合计都没有多付`
          : t`多付最多的是 ${sentence(conclusion.group.labels, currency)} 的那批，平均 ${bps(conclusion.group.stats.costBps)} 基点`
  const items: StatItem[] = [
    {
      id: 'cost',
      label: feeMode ? t`手续费` : t`共花`,
      value: `${money(stats.cost)} ${currency}`,
      hint: feeMode ? t`滑点算不出` : t`滑点 ${money(stats.slippage)} + 手续费 ${money(stats.fee)}`,
      tone: !feeMode && tone(stats.cost) === 'danger' ? 'danger' : 'neutral',
    },
    {
      id: 'bps',
      label: t`合基点`,
      value: dec(stats.notional).isZero() ? dash : bps(stats.costBps),
      hint: feeMode ? t`只含手续费` : t`滑点 ${bps(stats.bps)}`,
      tone: !feeMode && tone(stats.costBps) === 'danger' ? 'danger' : 'neutral',
    },
    {
      id: 'share',
      label: t`占毛盈亏`,
      value: share,
      hint: !closed
        ? t`没有已平仓的毛盈亏`
        : closed.gt(0)
          ? t`已平仓毛盈亏 ${money(closed.toFixed())} ${currency}`
          : t`毛盈亏 ${money(closed.toFixed())}，不算占比`,
      tone: 'neutral',
    },
  ]

  const toggleDimension = (dimension: Dimension) => {
    setDimensions((current) =>
      current.includes(dimension) ? current.filter((item) => item !== dimension) : [...current, dimension],
    )
    setDrill({ group: null, order: null })
  }

  return (
    <div className="kc-cost">
      <p className="kc-cost-headline" role="status">
        {headline}
      </p>
      <StatStrip items={items} label={t`成本合计`} />
      {coverage}
      {view.costPending && (
        <p className="kc-cost-note" data-part="pending" role="status">
          {t`正在查下单前的成交价…`}
        </p>
      )}
      <p className="kc-cost-note" data-part="basis">
        {feeMode ? t`滑点算不出，下面只算手续费` : t`基准：${basisText(section.basis)}`}
        {section.basis === 'mark' && ` · ${t`标记价不是成交价`}`}
        {section.basis === 'before_fill' && ` · ${t`按成交时刻，只反映盘口跨价，不含等待成本`}`}
        {` · ${t`${stats.count} 笔 · ${stats.orders} 单`}`}
      </p>
      {sections.length > 1 && (
        <div className="kc-cost-chips" role="group" aria-label={t`基准类型`}>
          {sections.map((item) => (
            <Button
              key={sectionId(item)}
              size="sm"
              variant="ghost"
              aria-pressed={item === section}
              onClick={() => {
                setSectionKey(sectionId(item))
                setDrill({ group: null, order: null })
              }}
            >
              {`${basisText(item.basis)} · ${item.currency} · ${item.stats.count}`}
            </Button>
          ))}
        </div>
      )}
      {(stats.otherFees.length > 0 || (!feeMode && report.skippedFees.length > 0)) && (
        <p className="kc-cost-note" data-part="other-fees">
          {stats.otherFees.length > 0 && t`异币手续费 ${feeList(stats.otherFees)} 单列，未并入`}
          {stats.otherFees.length > 0 && !feeMode && report.skippedFees.length > 0 && ' · '}
          {!feeMode && report.skippedFees.length > 0 && t`不能算的成交另付 ${feeList(report.skippedFees)}，未并入`}
        </p>
      )}

      {!group && (
        <>
          <div className="kc-cost-chips" role="group" aria-label={t`分组方式`}>
            <span className="kc-cost-note">{t`按`}</span>
            {DIMENSIONS.map((dimension) => (
              <Button
                key={dimension}
                size="sm"
                variant="ghost"
                aria-pressed={dimensions.includes(dimension)}
                onClick={() => toggleDimension(dimension)}
              >
                {dimensionName[dimension]}
              </Button>
            ))}
          </div>
          <CostRows
            label={t`同类订单成本`}
            head={[t`批次`, t`笔数`, t`基点`, t`花费`]}
            rows={groups.map((item) => ({
              key: item.key,
              title: labelOf(item.labels, currency),
              tag: item.enough ? undefined : t`样本少`,
              stats: item.stats,
              open: () => setDrill({ group: item.key, order: null }),
            }))}
          />
        </>
      )}

      {group && !order && (
        <>
          <Crumb
            back={() => setDrill({ group: null, order: null })}
            backLabel={t`全部批次`}
            title={labelOf(group.labels, currency)}
          />
          <CostRows
            label={t`这一批的订单`}
            head={[t`订单`, t`笔数`, t`基点`, t`花费`]}
            rows={orders.map((item) => ({
              key: item.key,
              title: orderTitle(item, fills),
              stats: item.stats,
              open: () => setDrill({ group: group.key, order: item.key }),
            }))}
          />
        </>
      )}

      {group && order && (
        <OrderDetail
          order={order}
          fills={fills}
          view={view}
          title={orderTitle(order, fills)}
          back={() => setDrill({ group: group.key, order: null })}
          backLabel={labelOf(group.labels, currency)}
          basis={section.basis}
          basisName={basisText(section.basis)}
          currency={currency}
        />
      )}
      <Button size="sm" variant="ghost" onClick={openFills}>
        {t`看成交明细`}
      </Button>
    </div>
  )
}

function orderTitle(order: CostOrder, fills: ReadonlyMap<string, BoardFill>) {
  const fill = fills.get(order.rows[0].fill.key)
  return fill ? `${instrumentCode(fill.instrumentId)} · ${fill.clientOrderId}` : order.key
}

function Crumb({ back, backLabel, title }: { back: () => void; backLabel: string; title: string }) {
  const { t } = useLingui()
  return (
    <div className="kc-cost-crumb">
      <Button size="sm" onClick={back} aria-label={t`返回 ${backLabel}`}>
        {t`返回`}
      </Button>
      <span>{title}</span>
    </div>
  )
}

type RowItem = { key: string; title: string; tag?: string; stats: CostStats; open: () => void }

function CostRows({ rows, head, label }: { rows: RowItem[]; head: [string, string, string, string]; label: string }) {
  return (
    <div className="kc-cost-table" role="group" aria-label={label}>
      <div className="kc-cost-row" data-head>
        {head.map((text, index) => (
          <span key={text} data-end={index > 0 || undefined}>
            {text}
          </span>
        ))}
      </div>
      {rows.map((row) => (
        <button key={row.key} type="button" className="kc-cost-row" onClick={row.open}>
          <span className="kc-cost-name" data-inline>
            <span>{row.title}</span>
            {row.tag && <small>{row.tag}</small>}
          </span>
          <span data-end>{row.stats.count}</span>
          <span data-end data-tone={tone(row.stats.costBps)}>
            {bps(row.stats.costBps)}
          </span>
          <span data-end data-tone={tone(row.stats.cost)}>
            {money(row.stats.cost)}
          </span>
        </button>
      ))}
    </div>
  )
}

function OrderDetail({
  order,
  fills,
  view,
  title,
  back,
  backLabel,
  basis,
  basisName,
  currency,
}: {
  order: CostOrder
  fills: ReadonlyMap<string, BoardFill>
  view: StrategyView
  title: string
  back: () => void
  backLabel: string
  basis: CostBasis | 'none'
  basisName: string
  currency: string
}) {
  const { t } = useLingui()
  const [first] = order.rows
  const bench = first.fill.bench
  const board = fills.get(first.fill.key)
  const rows = [...order.rows].sort((a, b) => (a.fill.time ?? 0) - (b.fill.time ?? 0))
  const age = first.ageMs
  const ageText =
    age === null
      ? t`报价时间未记`
      : age < 0
        ? t`报价时间晚于取价时刻，不可靠`
        : basis === 'before_fill'
          ? age < 1000
            ? t`这笔成交价比成交早 ${age} 毫秒`
            : t`这笔成交价比成交早 ${(age / 1000).toFixed(1)} 秒`
          : age < 1000
            ? t`取价时报价已有 ${age} 毫秒`
            : t`取价时报价已有 ${(age / 1000).toFixed(1)} 秒`
  return (
    <div className="kc-cost-order">
      <Crumb back={back} backLabel={backLabel} title={title} />
      {basis === 'none' ? (
        <p className="kc-cost-note">{t`滑点算不出 · 手续费 ${money(order.stats.fee)} ${currency}`}</p>
      ) : (
        <>
          <p className="kc-cost-note" data-part="bench">
            {t`基准价 ${first.benchPrice}（${basisName}）`}
            {bench && ` · ${t`取价 ${formatDateTime(bench.time)}`}`}
            {` · ${ageText}`}
          </p>
          <p className="kc-cost-note">
            {t`滑点 ${bps(order.stats.bps)} 基点 · 手续费 ${money(order.stats.fee)} ${currency} · 合 ${bps(order.stats.costBps)} 基点`}
          </p>
        </>
      )}
      <div className="kc-cost-table" role="group" aria-label={t`这张订单的成交`}>
        <div className="kc-cost-row" data-head data-fill>
          <span>{t`成交`}</span>
          <span data-end>{t`基点`}</span>
          <span data-end>{t`手续费`}</span>
        </div>
        {rows.map((row) => {
          const fill = fills.get(row.fill.key)
          return (
            <button
              key={row.fill.key}
              type="button"
              className="kc-cost-row"
              data-fill
              disabled={!fill}
              title={t`在图上看这一刻`}
              aria-label={t`在图上看这一刻：${row.fill.qty} @ ${row.fill.price}`}
              onClick={() => fill && view.pickFill(fill)}
            >
              <span className="kc-cost-name">
                {row.fill.time === null ? dash : formatDateTime(row.fill.time)}
                <small>
                  {row.fill.side === 'buy' ? t`买` : t`卖`} {row.fill.qty} @ {row.fill.price}
                </small>
              </span>
              <span data-end data-tone={basis === 'none' ? undefined : tone(row.bps)}>
                {basis === 'none' ? dash : bps(row.bps)}
              </span>
              <span data-end>{feeList(row.fill.fees) || dash}</span>
            </button>
          )
        })}
      </div>
      {board && (
        <Button size="sm" onClick={() => view.pickOrder(board)}>
          {t`在图上看这张订单`}
        </Button>
      )}
    </div>
  )
}
