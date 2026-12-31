// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { StatStrip } from '../../../ui/StatStrip'
import { OrderBook } from '@katana-ui/react/blocks'
import { sizeText } from './strategy-benchmarks'
import { dec } from '@katanaview/ledger'
import type { DataSource } from '../../../connections/sources/source-types'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import {
  type compareDepth,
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

export function ExecutionBook({
  response,
  comparison,
}: {
  response: Response
  comparison: ReturnType<typeof compareDepth> | null
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { book, failed, time } = response
  if (!book)
    return <div className="kc-cost-note">{failed ? t`下单时盘口读取失败` : t`下单时刻没有可核实的双边盘口`}</div>
  const levels = (rows: Book['bids']) => rows.map(({ price, amount }) => ({ price, size: amount }))
  const all = [...book.bids, ...book.asks]
  const places = (key: 'price' | 'amount') => Math.max(...all.map((row) => dec(String(row[key])).decimalPlaces() ?? 0))
  return (
    <details className="kc-exec-snapshot">
      <summary>
        {t`下单时盘口`} · {formatDateTime(time, zone)} · {t`中价`} {book.mid}
      </summary>
      {comparison && <DepthComparison result={comparison} />}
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
    </details>
  )
}
