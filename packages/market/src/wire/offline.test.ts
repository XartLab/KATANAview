// SPDX-License-Identifier: AGPL-3.0-only
// 离线历史的许可与标记经线路往返（#2499）：只有界面看图的请求带得到数据源，标记随结果回来。
import { describe, expect, it, vi } from 'vite-plus/test'
import { createHarness, signal, SIM1 } from './test-support.ts'
import type { ServedFeed } from './source.ts'
import type { Role } from './trading.ts'

const MARK = { source: '离线源', through: '2024-10-15' }

function setup(role: Role) {
  const allowed: boolean[] = []
  const subscribed: (boolean | undefined)[] = []
  let reset = () => {}
  const h = createHarness({
    role,
    feed: (feed): ServedFeed => ({
      ...feed,
      getBars: async (request) => {
        allowed.push(request.offline !== undefined)
        request.offline?.(MARK)
        return feed.getBars(request)
      },
      subscribeBars: (request, onBar, onStatus, onReset) => {
        subscribed.push(request.offline)
        reset = () => onReset?.()
        return feed.subscribeBars(request, onBar, onStatus)
      },
    }),
  })
  return { h, feed: h.remote().feed, allowed, subscribed, reset: () => reset() }
}

const request = { symbol: SIM1, interval: 'M1', limit: 5 }

describe('离线历史经线路', () => {
  it('看图的带着许可：数据源收到，标记单独带回来，K 线不多不少', async () => {
    const { h, feed, allowed } = setup('ui')
    const seen = vi.fn()
    const bars = await feed.getBars({ ...request, signal: signal(), offline: seen })
    expect(allowed).toEqual([true])
    expect(seen).toHaveBeenCalledExactlyOnceWith(MARK)
    expect(bars).toEqual(await h.direct.feed.getBars({ ...request, signal: signal() }))
  })

  it('不带的就是没有', async () => {
    const { feed, allowed, subscribed } = setup('ui')
    await feed.getBars({ ...request, signal: signal() })
    feed.subscribeBars({ symbol: SIM1, interval: 'M1' }, () => {})
    expect(allowed).toEqual([false])
    await vi.waitFor(() => expect(subscribed).toEqual([undefined]))
  })

  it('agent 角色（MCP 工具）带了也不算', async () => {
    const { feed, allowed, subscribed } = setup('agent')
    const seen = vi.fn()
    await feed.getBars({ ...request, signal: signal(), offline: seen })
    feed.subscribeBars({ symbol: SIM1, interval: 'M1', offline: true }, () => {})
    expect(allowed).toEqual([false])
    await vi.waitFor(() => expect(subscribed).toEqual([undefined]))
    expect(seen).not.toHaveBeenCalled()
  })

  it('订阅带着许可；数据源叫重取时界面收得到', async () => {
    const { feed, subscribed, reset } = setup('ui')
    const onReset = vi.fn()
    const stop = feed.subscribeBars({ symbol: SIM1, interval: 'M1', offline: true }, () => {}, undefined, onReset)
    await vi.waitFor(() => expect(subscribed).toEqual([true]))
    reset()
    await vi.waitFor(() => expect(onReset).toHaveBeenCalledTimes(1))
    stop()
  })
})
