// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { StatStrip } from '../../../ui/StatStrip'
import { OrderBook } from '@katana-ui/react/blocks'
import { sizeText, type Benchmarks } from './strategy-benchmarks'
import { Slider } from '../../../ui/Slider'
import { Button } from '../../../ui/Button'
import { TextInput } from '../../../ui/TextInput'
import { useStrategyBenchmarks } from './use-strategy-benchmarks'
import { quotedDistribution } from './quoted-depth'
import type { StrategyView } from './types'
import type { ExecutionRow } from './execution-monitor'
import { dec } from '@katanaview/ledger'
import type { DataSource } from '../../../connections/sources/source-types'
import { formatDate, formatTime } from '../../../time/format'
import { Segmented } from '../../../ui/Segmented'
import { bookEventDelta, type BookEvent } from './book-events'
import { useDisplayZone } from '../../../time/use-display-zone'
import {
  type compareDepth,
  type WindowSpec,
  executionList,
  formatExecutionValue as format,
  readExecutionBook,
  type ExecutionBook as Book,
} from './interval-cost'

type Response = { source: DataSource; instrument: string; time: number; book: Book | null; failed: boolean }

export function useSubmissionBook(source: DataSource | null, instrument: string, time: number | null | undefined) {
  const [response, setResponse] = useState<Response>()
  useEffect(() => {
    if (!source || time == null || !Number.isSafeInteger(time)) return
    const controller = new AbortController()
    const done = (book: Book | null, failed: boolean) => {
      if (!controller.signal.aborted) setResponse({ source, instrument, time, book, failed })
    }
    const read = async () => readExecutionBook(source.feed(), instrument, time, controller.signal)
    void read().then(
      (book) => done(book, false),
      () => done(null, true),
    )
    return () => controller.abort()
  }, [source, instrument, time])
  return response && response.source === source && response.instrument === instrument && response.time === time
    ? response
    : null
}

function DepthComparison({ result }: { result: ReturnType<typeof compareDepth> }) {
  const { t } = useLingui()
  if (result.issue !== null) {
    const reason =
      result.issue === 'spec'
        ? t`无法核对成交与市场的数量单位`
        : result.issue === 'time'
          ? t`盘口与成交先后无法核实`
          : result.issue === 'ambiguous'
            ? t`改价记录不全或与成交先后不明`
            : t`成交与委托未对上`
    return (
      <div className="kc-cost-note">
        {t`下单时对手盘对照`} · {reason}
      </div>
    )
  }
  const { covered, quantity, count, buy, limited, price, average, currency } = result
  const difference = result.difference === null ? null : dec(result.difference)
  const label =
    !difference || difference.isZero()
      ? t`成交价差额`
      : difference.gt(0)
        ? buy
          ? t`实际多付`
          : t`实际少收`
        : buy
          ? t`实际少付`
          : t`实际多收`
  return (
    <div className="kc-interval-participation">
      <StatStrip
        label={t`下单时对手盘对照`}
        items={[
          {
            id: 'depth-covered',
            label: buy ? t`卖盘覆盖 / 已成量` : t`买盘覆盖 / 已成量`,
            value: (
              <span title={covered + ' / ' + quantity}>
                {sizeText(covered)} / {sizeText(quantity)}
              </span>
            ),
            hint: limited ? t`下一档超出限价` : price === null ? t`已记录的深度不足` : t`用到第 ${count} 档`,
          },
          {
            id: 'depth-average',
            label: t`对手盘均价`,
            value: format(price),
            hint: t`实际均价` + ' ' + format(average),
          },
          {
            id: 'depth-difference',
            label,
            value: difference ? format(difference.abs().toFixed()) + ' ' + currency : '—',
            hint: t`按已成量，不含费用`,
          },
        ]}
      />
    </div>
  )
}

type QuoteHistory = {
  rows: ExecutionRow[]
  view: StrategyView
  lookup: (spec: WindowSpec | null) => Benchmarks | undefined
}

function DailyQuotes({
  history,
  response,
  comparison,
}: {
  history: QuoteHistory
  response: Response
  comparison: Extract<ReturnType<typeof compareDepth>, { issue: null }>
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [size, setSize] = useState(comparison.quantity)
  const [cash, setCash] = useState('')
  const [position, setPosition] = useState('')
  const side = comparison.buy ? 'buy' : 'sell'
  const { rows, view, lookup } = history
  const samples = executionList(rows, rows, view.costFills).flatMap(({ sample }) => {
    if (
      !sample ||
      sample.issue ||
      sample.window?.instrument !== response.instrument ||
      sample.window.side !== side ||
      sample.fills[0]?.spec?.quote !== comparison.currency
    )
      return []
    return [sample]
  })
  // 复用策略基准已有的同来源快照，仅在用户展开后补查未读窗口，不额外请求成交后观察价。
  const missing = samples.filter((s) => !lookup(s.window) && s.window?.start !== response.time)
  const loaded = useStrategyBenchmarks(missing, [response.source.id], new Set(), undefined)
  const records = samples.map((sample) => ({
    sample,
    book:
      sample.window!.start === response.time
        ? response.book
        : (lookup(sample.window) ?? loaded.lookup(sample.window))?.book,
  }))
  const values = quotedDistribution(records, response.instrument, side, comparison.currency, zone, size, cash, position)
  const field = (label: string, value: string, change: (next: string) => void) => (
    <>
      {label}
      <TextInput
        size="sm"
        inputMode="decimal"
        aria-label={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </>
  )
  return (
    <>
      <div className="kc-cost-chips">
        {field(t`基准数量`, size, setSize)}
        {field(t`买入资金上限`, cash, setCash)} {comparison.currency}
        {field(t`卖出数量上限`, position, setPosition)}
      </div>
      <p className="kc-cost-note">{t`按本实例同品种、同方向母单提交时的盘口，取一半、原量和两倍数量。双边均价差除以当时中价，原委托方向遵守限价。数量用盘口单位，上限留空则不限制，不含费用。点击分位值查看原单。`}</p>
      {loaded.pending > 0 && <span role="status">{t`待读取 ${loaded.pending} 个窗口`}</span>}
      {!values ? (
        <span role="alert">{t`数量必须大于零，资金和持仓上限不能为负。`}</span>
      ) : !values.length ? (
        <span>{t`暂无可核对的已结束母单`}</span>
      ) : (
        <div className="kc-exec-scroll">
          <table aria-label={t`逐日双边报价分布`}>
            <thead>
              <tr>
                <th>{t`日期`}</th>
                <th>{t`数量`}</th>
                <th>{t`覆盖`}</th>
                <th>P50 · bp</th>
                <th>P95 · bp</th>
                <th>{t`缺盘口`}</th>
                <th>{t`深度不足`}</th>
                <th>{t`超出限价`}</th>
                <th>{t`资金或持仓不足`}</th>
              </tr>
            </thead>
            <tbody>
              {values.map((row) => (
                <tr key={row.day + '|' + row.qty}>
                  <td>{row.day}</td>
                  <td>{row.qty}</td>
                  <td>
                    {row.covered}/{row.total}
                  </td>
                  {([row.p50, row.p95] as const).map((item, i) => (
                    <td key={i === 0 ? 'p50' : 'p95'}>
                      {item ? (
                        <Button
                          size="sm"
                          title={item.order.clientOrderId + ' · ' + item.bid + ' / ' + item.ask}
                          onClick={() => view.pickOrder(item.order)}
                        >
                          {item.bp.toFormat(2)}
                        </Button>
                      ) : (
                        '—'
                      )}
                    </td>
                  ))}
                  <td>{row.skipped.missing}</td>
                  <td>{row.skipped.depth}</td>
                  <td>{row.skipped.limit}</td>
                  <td>{row.skipped.funds}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

function EventComparison({
  result,
  buy,
  quantity,
}: {
  result: NonNullable<ReturnType<typeof bookEventDelta>>
  buy: boolean
  quantity: string | null
}) {
  const { t } = useLingui()
  const { before, after, delta } = result
  const hint = (key: keyof typeof delta) => {
    const change = delta[key]
    return (
      <>
        {t`提交`} {format(before[key])} · Δ {change && dec(change).gt(0) ? '+' : ''}
        {format(change)}
      </>
    )
  }
  return (
    <div className="kc-interval-participation">
      <StatStrip
        label={t`与提交时盘口对照`}
        items={[
          { id: 'event-mid', label: t`中价`, value: format(after.mid), hint: hint('mid') },
          { id: 'event-spread', label: t`买卖价差`, value: format(after.spread), hint: hint('spread') },
          {
            id: 'event-depth',
            label: buy ? t`可见卖量` : t`可见买量`,
            value: sizeText(after.depth),
            hint: hint('depth'),
          },
          ...(quantity
            ? [{ id: 'event-average', label: t`同量对手盘均价`, value: format(after.average), hint: hint('average') }]
            : []),
        ]}
      />
      <div className="kc-cost-note">
        {quantity && (
          <>
            {t`同量覆盖`} {sizeText(before.covered)} → {sizeText(after.covered)} / {sizeText(quantity)} ·{' '}
          </>
        )}
        {t`仅比较两帧可见挂单，不套用委托限价或推断撮合先后。`}
      </div>
    </div>
  )
}

export function ExecutionBook({
  history,
  response,
  comparison,
  events,
  buy,
}: {
  history: QuoteHistory
  response: Response
  comparison: ReturnType<typeof compareDepth> | null
  events: BookEvent[]
  buy: boolean
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [daily, setDaily] = useState(false)
  const [moment, setMoment] = useState('submit')
  const [cursor, setCursor] = useState(0)
  const labels = { ack: t`确认`, first: t`首笔成交`, last: t`末笔成交`, latest: t`最近成交`, cursor: t`区间回放` }
  const max = Math.max(0, ...events.map((e) => e.time - response.time))
  const event =
    moment === 'cursor' && cursor > 0 && cursor <= max
      ? { kind: 'cursor' as const, time: response.time + cursor }
      : events.find((e) => e.kind === moment)
  const target = useSubmissionBook(event ? response.source : null, response.instrument, event?.time)
  const selected = event ? target : response
  const book = selected?.book
  const time = event?.time ?? response.time
  const quantity = comparison?.issue === null ? comparison.quantity : null
  const delta = event && target ? bookEventDelta(response, target, event.time, buy, quantity) : null
  const unavailable = response.failed ? t`下单时盘口读取失败` : t`下单时刻没有可核实的双边盘口`
  if (!response.book && !events.length) return <div className="kc-cost-note">{unavailable}</div>
  return (
    <details
      className="kc-exec-snapshot"
      data-book-account={history.view.selected?.account}
      data-book-source={response.source.id}
      data-book-time={book?.time}
    >
      <summary>
        {event ? labels[event.kind] : t`下单时盘口`} · {formatDate(time, zone)} {formatTime(time, true, zone)}
        {book && (
          <>
            {' '}
            · {t`中价`} {book.mid}
          </>
        )}
      </summary>
      {events.length > 0 && (
        <Segmented
          size="sm"
          label={t`盘口时点`}
          value={event?.kind ?? 'submit'}
          options={[['submit', t`提交`], ...events.map(({ kind }) => [kind, labels[kind]] as const)]}
          onValue={(id) => {
            if (id) {
              setMoment(id)
              setDaily(false)
            }
          }}
        />
      )}
      {max > 1 && (
        <Slider
          plain
          label={t`距提交毫秒`}
          min={0}
          max={max}
          step={1}
          value={time - response.time}
          onValue={(offset) => {
            setMoment(offset ? 'cursor' : 'submit')
            setCursor(offset)
            setDaily(false)
          }}
        />
      )}
      {!book && (
        <div role="status" className="kc-cost-note">
          {!event
            ? unavailable
            : !selected
              ? t`正在读取该时点盘口`
              : selected.failed
                ? t`该时点盘口读取失败`
                : t`该时点没有可核实的双边盘口`}
        </div>
      )}
      {event && book && !delta && <div className="kc-cost-note">{unavailable}</div>}
      {delta && <EventComparison result={delta} buy={buy} quantity={quantity} />}
      {!event && comparison && <DepthComparison result={comparison} />}
      {!event && comparison?.issue === null && (
        <>
          <Button size="sm" aria-pressed={daily} onClick={() => setDaily(!daily)}>{t`跨规模逐日价差`}</Button>
          {daily && <DailyQuotes history={history} response={response} comparison={comparison} />}
        </>
      )}
      {book && <HistoricalBook book={book} />}
    </details>
  )
}

function HistoricalBook({ book }: { book: Book }) {
  const { t } = useLingui()
  const levels = (rows: Book['bids']) => rows.map(({ price, amount }) => ({ price, size: amount }))
  const all = [...book.bids, ...book.asks]
  const places = (key: 'price' | 'amount') => Math.max(...all.map((row) => dec(String(row[key])).decimalPlaces() ?? 0))
  return (
    <OrderBook
      bids={levels(book.bids)}
      asks={levels(book.asks)}
      priceDecimals={places('price')}
      sizeDecimals={places('amount')}
      formatSize={(value) => sizeText(String(value))}
      depth={5}
      labels={{
        list: t`历史盘口`,
        modes: { group: t`显示方向`, both: t`买卖`, bids: t`买盘`, asks: t`卖盘` },
        tick: t`合并价位`,
        columns: { price: t`价格`, size: t`挂单量`, total: t`累计量` },
        bid: t`买`,
        ask: t`卖`,
        spread: t`价差`,
        share: (bid, ask) => t`买 ${bid} · 卖 ${ask}`,
        empty: t`无挂单`,
      }}
    />
  )
}
