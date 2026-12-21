// SPDX-License-Identifier: AGPL-3.0-only
import { auctionPhase } from '@katanaview/market/cn-auction'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useState } from 'react'
import { AuctionRecapCard } from '../../analysis/adapters/AuctionRecapCard'
import { recapOf } from '../../analysis/auction-model'
import { loadAuction, type AuctionLoad } from './auction-context'
import '../../styles/auction.css'

// 复盘总结格顶上的竞价对照（#2666，TSP R08）：取那天的 cn.auction，画同「竞价」件上面那张卡；点名字联动品种。
// 取不到写一行原因（不挡稿）；没连提供 cn.auction 的源就不画。收盘定稿前后数会变（现价 → 日线），跨过 15:05 重取一次。

type Query = (dataset: string, params: Record<string, unknown>, signal: AbortSignal) => Promise<DatasetTable>

export function AuctionRecapStrip({
  date,
  time,
  query,
  source,
  onLink,
}: {
  date: string
  time: number
  query: Query | null
  /** 提供 cn.auction 的连接（换了重取）。 */
  source: string | null
  onLink: (symbol: string) => void
}) {
  const { t } = useLingui()
  const [load, setLoad] = useState<AuctionLoad | null>(null)
  const phase = auctionPhase(date, time)
  useEffect(() => {
    if (!query) return
    const abort = new AbortController()
    void loadAuction(query, date, abort.signal).then((result) => {
      if (!abort.signal.aborted) setLoad(result)
    })
    return () => abort.abort()
    // 换了日子、连接或过了收盘定稿才重取（query 每次渲染是新函数）。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [date, source, phase])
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
      onLink={onLink}
      compact
    />
  )
}
