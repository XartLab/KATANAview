// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { OrderBook } from '@katana-ui/react/blocks'
import { sizeText } from './strategy-benchmarks'
import { dec } from '@katanaview/ledger'
import type { DataSource } from '../../../connections/sources/source-types'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { readExecutionBook, type ExecutionBook as Book } from './interval-cost'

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

export function ExecutionBook({ response }: { response: Response }) {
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
