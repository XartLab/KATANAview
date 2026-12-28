// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { auctionSnapshotState, beijingClock, type AuctionRecap } from '@katanaview/market/cn-auction'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { fractionRows, itemsOf, recapOf, type AuctionItem } from '../../analysis/auction-model'

// 复盘里的竞价对照（#2666，TSP R08「复盘里注入竞价对照」）：复盘总结格取那天的 cn.auction，算风向标后来怎样（同 cn.auctionRecap 的算法），
// 画在稿的上面（AuctionRecapCard），「让 Agent 写」时把同一份数连同来源与时点写进请求。
// TSP 的做法（backend/app/services/market_recap.py 340–380 行附近、auction_benchmark.py 的 build_recap_context，2fcd397）：
// 复盘 prompt 里拼一段「(数据日期) 盘前风向标名单 … → 当日开收 …, 次日 …；名单当日开收均值」，失败给空串不影响复盘。
// 我们照这个形状，另外写明来源、行情时刻与拿到的时刻（PIT），取不到时写原因而不是不写；Agent 引数仍要用槽位引 cn.auctionRecap / cn.auction。

type Query = (dataset: string, params: Record<string, unknown>, signal: AbortSignal) => Promise<DatasetTable>

export type AuctionLoad =
  | { ok: true; items: AuctionItem[]; asOf: number; availableAt: number; date: string }
  | { ok: false; reason: string }

/** 取那天的竞价榜（原表，单位是 % 的列换成小数再整形）；取不到给原因的字。 */
export async function loadAuction(query: Query | null, date: string, signal: AbortSignal): Promise<AuctionLoad> {
  if (!query) return { ok: false, reason: t`没有连接提供 cn.auction` }
  try {
    const table = await query('cn.auction', { date }, signal)
    return {
      ok: true,
      items: itemsOf(fractionRows(table.rows), new Set()),
      asOf: table.asOf,
      availableAt: table.availableAt,
      date: beijingClock(table.asOf).date,
    }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
}

const clock = (at: number) => {
  const { date, minute } = beijingClock(at)
  return `${date} ${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}
const pct = (value: number | null) => (value === null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(2)}%`)

/** 名单一只一段：名字(代码) 竞价 +x% → 开收 +y%，次日 +z%（没有写原因）。 */
function memberText(recap: AuctionRecap): string {
  return recap.members
    .map((member) => {
      const open = member.role === 'sealed' ? t`竞价封涨停` : t`开收 ${pct(member.fromOpen)}`
      const next =
        member.nextChange !== null
          ? t`次日 ${pct(member.nextChange)}`
          : member.nextNote === 'suspended'
            ? t`次日停牌`
            : member.nextNote === 'pending'
              ? t`次日未收盘`
              : t`次日没有数`
      const auction = t`竞价 ${pct(member.changePercent)}`
      return t`${member.name}(${member.symbol}) ${auction} → ${open}，${next}`
    })
    .join(t({ message: '；', context: '名单里各只之间的分隔符' }))
}

/** 写进「让 Agent 写」请求的几行：来源与时点、风向标汇总、全部竞价票参照、名单；取不到写原因。 */
export function auctionLines(load: AuctionLoad): string[] {
  if (!load.ok) return [t`竞价对照（cn.auctionRecap）取不到：${load.reason}。稿里不要写竞价对照。`]
  const snapshot = auctionSnapshotState(load.asOf, Date.now(), true)
  if (snapshot.state !== 'final')
    return [
      t`竞价对照（cn.auctionRecap，${load.date}）取不到：没有 09:25 的竞价结果（最后一份是 ${snapshot.clock}）。稿里不要写竞价对照。`,
    ]
  const { vane, all } = recapOf(load.items)
  const head = t`竞价对照（cn.auctionRecap，${load.date}）：来源是本机服务 09:15–09:25 每分钟存的竞价快照（腾讯行情），收益取本机全市场日线存档，收盘 15:05 前按现价；行情时刻 ${clock(load.asOf)}，拿到时刻 ${clock(load.availableAt)}（北京时间）。`
  if (vane.count === 0)
    return [head, t`风向标（竞价涨幅 ≥3% 里按竞价金额前 10）是空的；全部竞价票开盘到收盘平均 ${pct(all.avgFromOpen)}。`]
  const next =
    vane.nextCount === 0
      ? t`次日还没有数`
      : t`次日 ${vane.nextUp}/${vane.nextCount} 只收红、平均 ${pct(vane.avgNextChange)}`
  return [
    head,
    t`风向标 ${vane.count} 只（竞价涨幅 ≥3% 里按竞价金额前 10）：开盘买入收红 ${vane.hits}/${vane.buyable}（${vane.hitRate === null ? '—' : `${vane.hitRate}%`}），开盘到收盘平均 ${pct(vane.avgFromOpen)}（全部竞价票 ${pct(all.avgFromOpen)}）；竞价封涨停买不进 ${vane.sealed} 只；${next}。`,
    t`名单：${memberText(vane)}。`,
    t`引这些数用槽位：汇总引 cn.auctionRecap（key 写 vane 或 all），个股引 cn.auction（key 写品种代码）。`,
  ]
}

/** 取不到时多久再试：同 kit/table/use-cn-columns.ts 的 RETRY_MS（30 秒），数据集的刷新周期更长就按周期。 */
export const AUCTION_RETRY_MS = 30_000

type Timers = { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void }
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (handle) => clearTimeout(handle as number) }

/**
 * 复盘对照卡的取数（#2976 评审）：先取一次，之后按数据集的刷新周期（spec.refresh 的秒数，cn.auction 是 60 秒）再取，
 * 同分析组件 query 的定时重取（analysis/functions.ts）：同一时段里数也会变（09:30 开盘后才有开盘到收盘、看往日时次日收盘后补次日）。
 * 取不到也再试（周期与 30 秒取大的；周期不是定时的也按 30 秒），首次失败、存档晚到都能自己恢复。返回停止的函数。
 */
export function pollAuction(
  load: (signal: AbortSignal) => Promise<AuctionLoad>,
  seconds: number | null,
  onLoad: (load: AuctionLoad) => void,
  timers: Timers = realTimers,
): () => void {
  const controller = new AbortController()
  let handle: unknown
  const run = () => {
    void load(controller.signal).then((result) => {
      if (controller.signal.aborted) return
      onLoad(result)
      const period = seconds === null ? null : seconds * 1000
      const wait = result.ok ? period : Math.max(period ?? 0, AUCTION_RETRY_MS)
      if (wait !== null) handle = timers.set(run, wait)
    })
  }
  run()
  return () => {
    controller.abort()
    if (handle !== undefined) timers.clear(handle)
  }
}
