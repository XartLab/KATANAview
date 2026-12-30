// SPDX-License-Identifier: AGPL-3.0-only
import { dec, type Account, type Trade } from '@katanaview/ledger'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { openSourceIds } from '../../connections/connect/connection'
import { liveSourceFor } from '../../connections/sources/sources'
import { useDisplayZone } from '../../time/use-display-zone'
import { StatStrip } from '../../ui/StatStrip'
import { usePanelHost } from '../kit/host'
import { DataTable } from '../kit/table/DataTable'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { readOrderOwners, tradeRows } from '../ledger-tables/ledger-view'
import { readTraceData } from '../ledger-tables/order-trace-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import {
  bpsText,
  edgeTone,
  QUALITY_SORT,
  qualityColumns,
  qualityColumnSpecs,
  rateText,
  shareText,
} from './quality-columns'
import { qualityRows, qualityTotals, VWAP_BAR, VWAP_FRAME, VWAP_PAD, vwapOf, type QualityRow } from './quality-model'
import { createLoader } from './trip-loader'

/** 只给最近这么多张委托取行情，免得一打开就向交易所发几千个请求。 */
const VWAP_LIMIT = 60
/** 成交后不到 5 分钟的那一段还在走，取失败的也该再试：结果一分钟后作废。 */
const RETRY_TTL = 60_000

type Vwap = { price: string | null }
const loader = createLoader<Vwap>({ concurrency: 3 })

export function QualityPage({
  ctx,
  trades,
  accounts,
}: {
  ctx: PanelContext
  trades: readonly Trade[]
  accounts: readonly Account[]
}) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const zone = useDisplayZone()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const places = useInstrumentPlaces()
  const owners = useLedgerRead(readOrderOwners)
  const data = useLedgerRead(readTraceData)
  const rows = useMemo(
    () => qualityRows(tradeRows(trades, accounts, places, owners), data),
    [trades, accounts, places, owners, data],
  )
  const recent = useMemo(() => [...rows].sort((a, b) => b.time - a.time).slice(0, VWAP_LIMIT), [rows])
  const version = useSyncExternalStore(loader.subscribeAny, loader.version, loader.version)
  const keyOf = useMemo(
    () => (row: QualityRow) => {
      const source = liveSourceFor(row.instrument, connections)
      return source && `${source.id}|${row.instrument}|${row.start}|${row.time}`
    },
    [connections],
  )
  // 作废了的结果要有人再去取：每分钟重新要一遍，还在缓存里的不会重取
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), RETRY_TTL)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    const stops = recent.map((row) => {
      const key = keyOf(row)
      const source = liveSourceFor(row.instrument, connections)
      if (!key || !source) return
      return loader.subscribe(
        key,
        async () => {
          try {
            const start = Math.floor((row.start - VWAP_PAD) / VWAP_BAR) * VWAP_BAR
            const end = Math.min(row.time + VWAP_PAD, source.now())
            const bars = await source.feed().getBars({
              symbol: row.instrument,
              interval: VWAP_FRAME,
              start,
              end,
              limit: Math.min(1500, Math.ceil((end - start) / VWAP_BAR) + 1),
              signal: new AbortController().signal,
            })
            // 挂了很久的单子一次取不全：少了前半段就不算，不拿半段当整段
            const whole = bars.length > 0 && bars[0]!.time <= row.start
            return { price: whole ? vwapOf(bars) : null }
          } catch {
            return { price: null }
          }
        },
        () => {},
        source.now() - row.time < VWAP_PAD + VWAP_BAR ? RETRY_TTL : RETRY_TTL * 30,
      )
    })
    return () => stops.forEach((stop) => stop?.())
  }, [recent, connections, keyOf, tick])
  const vwap = useMemo(() => {
    const asked = new Set(recent.map((row) => row.id))
    return (row: QualityRow) => {
      const key = asked.has(row.id) ? keyOf(row) : null
      if (!key) return null
      const found = loader.peek(key)
      return found && found.price
    }
    // version：缓存里落进新结果就重算
    // oxlint-disable-next-line react/exhaustive-deps
  }, [recent, keyOf, version])
  const totals = useMemo(() => qualityTotals(rows, vwap), [rows, vwap])
  // 列里的字在取值时翻，换了语言要重建
  // oxlint-disable-next-line react/exhaustive-deps
  const columns = useMemo(() => qualityColumns(vwap, zone), [vwap, zone, i18n.locale])
  if (rows.length === 0) return <PanelState title={t`没有成交记录`} />
  const share = (covered: number, orders: number) =>
    covered === orders ? undefined : t`${orders} 张里 ${covered} 张算得出`
  const tone = (bps: number | undefined) => (edgeTone(bps) === 'down' ? ('danger' as const) : undefined)
  return (
    <div className="kc-quality">
      {totals.map((total) => (
        <StatStrip
          key={total.quote}
          label={t`成交质量合计（${total.quote}）`}
          items={[
            {
              id: 'orders',
              label: t`成交额`,
              value: `${dec(total.notional).toFormat(2)} ${total.quote}`,
              hint: t`${plural(total.orders, { other: '# 张委托' })}`,
            },
            {
              id: 'mid',
              label: t`比中间价`,
              value: bpsText(total.mid?.bps),
              hint: total.mid ? share(total.mid.covered, total.orders) : t`没记到下单那一刻的价`,
              tone: tone(total.mid?.bps),
            },
            {
              id: 'vwap',
              label: t`比 VWAP`,
              value: bpsText(total.vwap?.bps),
              hint: total.vwap ? share(total.vwap.covered, total.orders) : undefined,
              tone: tone(total.vwap?.bps),
            },
            {
              id: 'fee',
              label: t`实际费率`,
              value: rateText(total.feeBps?.bps),
              hint: total.feeBps ? share(total.feeBps.covered, total.orders) : undefined,
            },
            {
              id: 'taker',
              label: t`吃单占比`,
              value: shareText(total.taker?.share),
              hint: total.taker ? share(total.taker.covered, total.orders) : t`来源没写`,
            },
          ]}
        />
      ))}
      <DataTable
        ctx={ctx}
        columns={columns}
        columnSpecs={qualityColumnSpecs}
        sortKey="sortQuality"
        rows={rows}
        rowId={(row) => row.id}
        label={t`成交质量表`}
        exportName="quality"
        defaultSort={QUALITY_SORT}
        foot={
          rows.length > VWAP_LIMIT
            ? t`正数是买得更低或卖得更高，负数是多付了。比 VWAP 只算最近 ${VWAP_LIMIT} 张委托。`
            : t`正数是买得更低或卖得更高，负数是多付了。`
        }
      />
    </div>
  )
}
