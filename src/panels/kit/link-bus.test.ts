// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { createLinkBus, type LinkMessage } from './link-bus'
import type { SyncFlag } from './types'

const crosshair: LinkMessage = { type: 'crosshair', at: { time: 1, symbol: 'A@x', price: 10 } }
const range: LinkMessage = { type: 'range', from: 1, to: 2 }
const priceRange: LinkMessage = { type: 'priceRange', symbol: 'A@x', low: 1, high: 2 }

describe('联动组内的短暂通道', () => {
  it('已删除的图表仍能让原组盘口释放旧价轴，剩余图表可重新应答', () => {
    const bus = createLinkBus((id) => (id === 'book' ? ['chart'] : id === 'chart' ? ['book'] : []))
    const listener = vi.fn()
    bus.subscribe('book', (m) => {
      listener(m)
      if (m.type === 'priceRangeEnd') bus.publish('book', { type: 'priceRangeAsk', symbol: m.symbol })
    })
    const off = bus.subscribe('chart', (m) => {
      if (m.type === 'priceRangeAsk') bus.publish('chart', priceRange)
    })
    const end = { type: 'priceRangeEnd', symbol: 'A@x', group: 'A' } as const
    bus.publish('removed', end)
    expect(listener.mock.calls).toEqual([[end], [priceRange]])
    off()
    listener.mockClear()
    bus.publish('removed', end)
    expect(listener.mock.calls).toEqual([[end]])
  })
  it('发给宿主说的同组面板，发的人自己收不到，别的面板收不到', () => {
    const peers = vi.fn((_from: string, _flag: SyncFlag | null) => ['b', 'c'])
    const bus = createLinkBus(peers)
    const received: Record<string, LinkMessage[]> = { a: [], b: [], c: [], d: [] }
    for (const id of Object.keys(received)) bus.subscribe(id, (message) => received[id].push(message))
    bus.publish('a', crosshair)
    expect(received).toEqual({ a: [], b: [crosshair], c: [crosshair], d: [] })
  })

  it('下单面板与图表之间的草稿、改单发给同组所有面板（不只同类）', () => {
    const peers = vi.fn((_from: string, _flag: SyncFlag | null, _across: boolean) => [])
    const bus = createLinkBus(peers)
    bus.publish('ticket', { type: 'orderDraftAsk' })
    bus.publish('chart', { type: 'orderDraftDismiss', symbol: 'A', accountId: 'paper' })
    bus.publish('chart', { type: 'orderEdit', symbol: 'A', edit: null })
    expect(peers.mock.calls).toEqual([
      ['ticket', null, true],
      ['chart', null, true],
      ['chart', null, true],
    ])
  })

  it('宿主要的消息归哪个开关：十字线归「十字线」，可见范围归「时间」，价格范围不归工作区开关管', () => {
    const peers = vi.fn((_from: string, _flag: SyncFlag | null) => [])
    const bus = createLinkBus(peers)
    bus.publish('a', crosshair)
    bus.publish('a', range)
    bus.publish('a', priceRange)
    bus.publish('a', { type: 'priceRangeAsk', symbol: 'A@x' })
    expect(peers.mock.calls).toEqual([
      ['a', 'crosshair', true],
      ['a', 'time', false],
      ['a', null, true],
      ['a', null, true],
    ])
  })

  it('宿主说没人（开关关着、没进联动组）就谁也收不到', () => {
    const bus = createLinkBus(() => [])
    const listener = vi.fn()
    bus.subscribe('b', listener)
    bus.publish('a', crosshair)
    expect(listener).not.toHaveBeenCalled()
  })

  it('宿主把发的人自己列进来也不回给他（不回声）', () => {
    const bus = createLinkBus(() => ['a', 'b'])
    const mine = vi.fn()
    bus.subscribe('a', mine)
    bus.publish('a', crosshair)
    expect(mine).not.toHaveBeenCalled()
  })

  it('一个面板可以有几个监听，退订只退自己的', () => {
    const bus = createLinkBus(() => ['b'])
    const first = vi.fn()
    const second = vi.fn()
    const stop = bus.subscribe('b', first)
    bus.subscribe('b', second)
    bus.publish('a', range)
    stop()
    bus.publish('a', range)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(2)
  })

  it('投递不留任何东西：后来才订阅的收不到之前发的', () => {
    const bus = createLinkBus(() => ['b'])
    bus.publish('a', crosshair)
    const late = vi.fn()
    bus.subscribe('b', late)
    expect(late).not.toHaveBeenCalled()
  })
})

describe('跨窗口：outbound 与 deliver', () => {
  it('每次发都交给 outbound，本窗口没有同组的面板也交；deliver 进来的不再交出去', () => {
    const outbound = vi.fn()
    const bus = createLinkBus(() => [], outbound)
    bus.publish('a', crosshair)
    expect(outbound).toHaveBeenCalledWith('a', crosshair)
    const got = vi.fn()
    bus.subscribe('b', got)
    bus.deliver(['b', 'c'], range)
    expect(got).toHaveBeenCalledWith(range)
    expect(outbound).toHaveBeenCalledTimes(1)
  })
})

describe('跨面板悬停价（hoverPrice）', () => {
  it('发给同组所有类型的面板且不受时间/十字线工作区开关阻挡，不回声', () => {
    const peers = vi.fn((_from: string, _flag: SyncFlag | null, _across: boolean) => ['book', 'ticket', 'chart'])
    const bus = createLinkBus(peers)
    const got: Record<string, LinkMessage[]> = { chart: [], book: [], ticket: [] }
    for (const id of Object.keys(got)) bus.subscribe(id, (m) => got[id].push(m))
    const msg: LinkMessage = { type: 'hoverPrice', at: { symbol: 'SIM1USDT.P', price: 100.5 } }
    bus.publish('chart', msg)
    expect(peers).toHaveBeenCalledWith('chart', null, true)
    expect(got).toEqual({ chart: [], book: [msg], ticket: [msg] })
  })
})
