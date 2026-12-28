// SPDX-License-Identifier: AGPL-3.0-only
import { auctionPhase, auctionSnapshotState } from '@katanaview/market/cn-auction'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useState } from 'react'
import { AuctionRecapCard } from '../../analysis/adapters/AuctionRecapCard'
import { recapOf } from '../../analysis/auction-model'
import { loadAuction, pollAuction, type AuctionLoad } from './auction-context'
import '../../styles/auction.css'

// 复盘总结格顶上的竞价对照（#2666，TSP R08）：取那天的 cn.auction，画同「竞价」件上面那张卡；点名字联动品种。
// 取不到写一行原因（不挡稿）；没连提供 cn.auction 的源就不画。按数据集的刷新周期重取，取不到也再试（auction-context.ts 的 pollAuction）。

type Query = (dataset: string, params: Record<string, unknown>, signal: AbortSignal) => Promise<DatasetTable>

const missed = (asOf: number, now: number): string | null => {
  // 全市场没成交额的那份，本机服务的竞价对照直接不给（auction.ts 的 recap），到这儿的都是撮合过的。
  const snapshot = auctionSnapshotState(asOf, now, true)
  return snapshot.state === 'missed' ? snapshot.clock : null
}

export function AuctionRecapStrip({
  date,
  time,
  query,
  source,
  seconds,
  onLink,
}: {
  date: string
  time: number
  query: Query | null
  /** 提供 cn.auction 的连接（换了重取）。 */
  source: string | null
  /** cn.auction 的刷新周期（秒，数据集声明的 spec.refresh）；不是定时刷新的是 null。 */
  seconds: number | null
  onLink: (symbol: string) => void
}) {
  const { t } = useLingui()
  const [load, setLoad] = useState<AuctionLoad | null>(null)
  const phase = auctionPhase(date, time)
  useEffect(() => {
    if (!query) return
    // 按数据集的刷新周期重取（pollAuction）；重取失败时留着上一次取到的数，不换成原因（决策记录 0037 的停住口径）。
    return pollAuction(
      (signal) => loadAuction(query, date, signal),
      seconds,
      (next) => setLoad((current) => (!next.ok && current?.ok ? current : next)),
    )
    // 换了日子、连接、刷新周期，或跨过收盘定稿，才从头取（query 每次渲染是新函数）。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [date, source, seconds, phase])
  const recap = useMemo(() => (load?.ok ? recapOf(load.items) : null), [load])
  if (!query || !load) return null
  if (!load.ok)
    return (
      <p className="kc-auc-recap-reason" role="status">
        {t`竞价对照取不到：${load.reason}`}
      </p>
    )
  return (
    <AuctionRecapCard
      vane={recap!.vane}
      all={recap!.all}
      date={load.date}
      phase={auctionPhase(load.date, time)}
      missedAt={missed(load.asOf, time)}
      onLink={onLink}
      compact
    />
  )
}
