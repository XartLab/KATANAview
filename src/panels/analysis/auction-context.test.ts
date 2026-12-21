// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { querySimCnPremarket } from '@katanaview/market/sim'
import { describe, expect, it } from 'vite-plus/test'
import { auctionLines, loadAuction } from './auction-context'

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
