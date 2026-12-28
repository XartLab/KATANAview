// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { querySimCnPremarket } from '@katanaview/market/sim'
import { describe, expect, it } from 'vite-plus/test'
import { AUCTION_RETRY_MS, auctionLines, loadAuction, pollAuction, type AuctionLoad } from './auction-context'

// 复盘里的竞价对照（#2666，TSP R08）：写进「让 Agent 写」请求的几行带来源、行情时刻与拿到时刻；取不到写原因，不悄悄不写。

const signal = new AbortController().signal
const sim = (iso: string) => (dataset: string, params: Record<string, unknown>) =>
  querySimCnPremarket({ now: () => Date.parse(iso) }, dataset, params)

describe('复盘请求里的竞价对照', () => {
  it('往日：来源、时点、风向标的命中与均值、全部竞价票参照、名单与引法', async () => {
    const lines = auctionLines(await loadAuction(sim('2026-12-22T20:00:00+08:00'), '2026-12-18', signal))
    const text = lines.join('\n')
    expect(lines[0]).toContain('cn.auctionRecap，2026-12-18')
    expect(lines[0]).toContain('腾讯行情')
    expect(lines[0]).toContain('行情时刻 2026-12-18 09:25')
    expect(text).toMatch(/风向标 10 只.*开盘买入收红 \d+\/\d+/)
    expect(text).toContain('全部竞价票')
    expect(text).toContain('模拟机器人(605989.XSHG)')
    expect(text).toContain('次日停牌')
    expect(text).toContain('key 写 vane 或 all')
  })

  it('当天盘中：次日还没有数', async () => {
    const text = auctionLines(await loadAuction(sim('2026-12-22T10:30:00+08:00'), '2026-12-22', signal)).join('\n')
    expect(text).toContain('次日还没有数')
    expect(text).toContain('次日未收盘')
  })

  it('取不到写原因', async () => {
    const lines = auctionLines(await loadAuction(sim('2026-12-22T09:00:00+08:00'), '2026-12-22', signal))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('取不到')
    expect(lines[0]).toContain('还没到 2026-12-22 的集合竞价')
    expect(auctionLines(await loadAuction(null, '2026-12-22', signal))[0]).toContain('没有连接提供 cn.auction')
  })
})

// 复盘对照卡的重取（#2976 评审 5009555338）：按数据集的刷新周期重取（同分析组件 query 的做法，functions.ts），
// 同一时段里数也会变（09:25 → 09:30 开盘后有了开盘到收盘；看往日时次日收盘后补上次日）；取不到也按周期再试，不用换日子或重开面板。
describe('复盘对照卡的重取', () => {
  /** 手拨的定时器：记下排了哪些、多久以后，run() 跑最早的那个。 */
  function fakeTimers() {
    const queue: { fn: () => void; ms: number }[] = []
    return {
      queue,
      timers: {
        set: (fn: () => void, ms: number) => (queue.push({ fn, ms }), queue.length),
        clear: (handle: unknown) => void queue.splice(Number(handle) - 1, 1, { fn: () => {}, ms: -1 }),
      },
      run: async () => {
        const next = queue.shift()!
        next.fn()
        await new Promise((resolve) => setTimeout(resolve, 0))
      },
    }
  }
  const ok = (stamp: number): AuctionLoad => ({
    ok: true,
    items: [],
    asOf: stamp,
    availableAt: stamp,
    date: '2026-12-22',
  })

  it('取到了按数据集的刷新周期再取，每次都报新的', async () => {
    const results = [ok(1), ok(2)]
    const seen: AuctionLoad[] = []
    const { queue, timers, run } = fakeTimers()
    pollAuction(
      async () => results.shift()!,
      60,
      (load) => seen.push(load),
      timers,
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(seen).toEqual([ok(1)])
    expect(queue.map((item) => item.ms)).toEqual([60_000])
    await run()
    expect(seen).toEqual([ok(1), ok(2)])
  })

  it('头一次取不到也会再试（周期与 30 秒取大的），取到了就换成数', async () => {
    const results: AuctionLoad[] = [{ ok: false, reason: '还没到' }, ok(3)]
    const seen: AuctionLoad[] = []
    const { queue, timers, run } = fakeTimers()
    pollAuction(
      async () => results.shift()!,
      5,
      (load) => seen.push(load),
      timers,
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(queue.map((item) => item.ms)).toEqual([AUCTION_RETRY_MS])
    await run()
    expect(seen.at(-1)).toEqual(ok(3))
  })

  it('停了就不再排', async () => {
    const { queue, timers } = fakeTimers()
    const stop = pollAuction(
      async () => ok(1),
      60,
      () => {},
      timers,
    )
    stop()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(queue).toEqual([])
  })
})
