// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createBookSync, type DepthEvent, type RawLevel } from './book-sync.ts'
import { eventFromStream, snapshotFromRest } from './depth.ts'
import { futuresRest, spotRest, wsMessages } from '../../dev/binance-test-support.ts'

// 订单簿对齐：现货、U 本位各一遍，用真实样本里的快照与差量，加上在样本上做的改动（造缺口、造过旧的快照），
// 步骤的出处与规则见 book-sync.ts。

const ev = (
  first: number,
  last: number,
  bids: RawLevel[] = [],
  asks: RawLevel[] = [],
  previous?: number,
): DepthEvent => ({
  first,
  last,
  ...(previous === undefined ? {} : { previous }),
  time: 1,
  bids,
  asks,
})
const snap = (lastUpdateId: number, bids: RawLevel[], asks: RawLevel[]) => ({ lastUpdateId, time: 1, bids, asks })

describe('现货订单簿对齐', () => {
  it('缓冲 → 快照 → 丢掉已经包含在快照里的事件 → 第一个留下的事件跨过快照 id → 套用', () => {
    const sync = createBookSync('spot')
    expect(sync.event(ev(95, 100, [['10', '1']])).type).toBe('none') // u ≤ 快照 id：已含在快照里
    expect(sync.event(ev(101, 103, [['10', '5']], [['11', '2']])).type).toBe('none')
    const ready = sync.snapshot(
      snap(
        100,
        [
          ['10', '9'],
          ['9', '3'],
        ],
        [['11', '1']],
      ),
    )
    // 快照 + 缓冲里第二个事件：10 档变成 5，卖一 11 变成 2。
    expect(ready).toMatchObject({
      type: 'ready',
      bids: [
        { price: 10, amount: 5 },
        { price: 9, amount: 3 },
      ],
      asks: [{ price: 11, amount: 2 }],
    })
    expect(sync.ready()).toBe(true)
  })

  it('快照比缓冲里第一个事件的 U 还旧：要求重取（缓冲留着）', () => {
    const sync = createBookSync('spot')
    sync.event(ev(200, 205))
    const step = sync.snapshot(snap(150, [], []))
    expect(step.type).toBe('refetch')
    expect(sync.buffered()).toBe(1)
    expect(sync.snapshot(snap(203, [['1', '1']], [])).type).toBe('ready')
  })

  it('快照 id 比第一个缓冲事件的 U 小（哪怕只小 1）：按文档第 4 步重取，不拿这份快照', () => {
    const sync = createBookSync('spot')
    sync.event(ev(101, 102, [['10', '2']]))
    const step = sync.snapshot(snap(100, [['10', '1']], []))
    expect(step.type).toBe('refetch')
    expect(sync.ready()).toBe(false)
    // 下一份快照 id 落进事件的 [U, u] 里就可以。
    expect(sync.snapshot(snap(101, [['10', '1']], [])).type).toBe('ready')
  })

  it('缓冲里的第一个留下的事件没有跨过快照 id（U > 快照 id + 1）：这份快照不能用，重取', () => {
    const sync = createBookSync('spot')
    sync.event(ev(120, 130))
    expect(sync.snapshot(snap(120, [], [])).type).toBe('ready') // U=120 ≤ 121 ≤ 130
    sync.reset()
    sync.event(ev(120, 130))
    // 快照 id 119：U 120 ≤ 120 ≤ 130 可以。快照 id 110 < U 走「比第一个缓冲事件还旧」那条。
    expect(sync.snapshot(snap(110, [], [])).type).toBe('refetch')
  })

  it('对齐之后：事件接得上（U ≤ 本地 id + 1）就套用，漏了（U > 本地 id + 1）就 resync，旧事件忽略', () => {
    const sync = createBookSync('spot')
    sync.snapshot(snap(100, [['10', '1']], []))
    expect(sync.event(ev(101, 102, [['10', '2']]))).toMatchObject({ type: 'delta', bids: [{ price: 10, amount: 2 }] })
    expect(sync.event(ev(90, 99)).type).toBe('none')
    expect(sync.event(ev(103, 103, [['10', '0']]))).toMatchObject({ type: 'delta', bids: [{ price: 10, amount: 0 }] })
    expect(sync.book().bids).toEqual([])
    const gap = sync.event(ev(110, 111))
    expect(gap.type).toBe('resync')
    expect(sync.ready()).toBe(false)
  })

  it('删一个本地簿里没有的价位是正常的，不算错', () => {
    const sync = createBookSync('spot')
    sync.snapshot(snap(1, [], []))
    expect(sync.event(ev(2, 2, [['5', '0']])).type).toBe('delta')
  })

  it('真实样本：现货快照 + 两条真实差量，对齐后簿里是快照加上差量的结果', () => {
    const events = (wsMessages.spot_ws['btcusdt@depth@100ms'] as { data: unknown }[]).map((item) =>
      eventFromStream(item.data)!,
    )
    expect(events).toHaveLength(2)
    expect(events[1].first).toBe(events[0].last + 1) // 真实流里下一个事件的 U 紧接上一个的 u
    // 样本里的快照 id（101561652453）比这两条差量早得多，拿它对不上，这是真实情况：快照要在流之后取。
    // 所以这里用「在第一条差量里面」的快照 id 造一份对得上的快照（价位用真实样本的），验证套用。
    const real = snapshotFromRest({ ...spotRest.spot_depth_limit5, lastUpdateId: events[0].last }, 0)!
    const sync = createBookSync('spot')
    for (const event of events) sync.event(event)
    const step = sync.snapshot(real)
    expect(step.type).toBe('ready')
    const bids = new Map(sync.book().bids.map((level) => [level.price, level.amount]))
    // 第二条差量里的 81661.61 买盘进了簿，73495.00 被删（数量 0）。
    expect(bids.get(81661.61)).toBe(0.0142)
    expect(bids.has(73495)).toBe(false)
  })
})

describe('U 本位订单簿对齐', () => {
  it('第一个事件必须 U ≤ 快照 id ≤ u，之后每个事件的 pu 必须等于上一个的 u', () => {
    const sync = createBookSync('futures')
    sync.event(ev(95, 99, [], [], 90)) // u < 快照 id：丢掉
    sync.event(ev(100, 110, [['10', '4']], [], 99))
    expect(sync.snapshot(snap(105, [['10', '1']], [])).type).toBe('ready')
    expect(sync.book().bids).toEqual([{ price: 10, amount: 4 }])
    expect(sync.event(ev(111, 115, [['10', '6']], [], 110))).toMatchObject({ type: 'delta' })
    const broken = sync.event(ev(120, 125, [], [], 116)) // pu 应该是 115
    expect(broken.type).toBe('resync')
  })

  it('第一个事件够不着快照（U > 快照 id）：resync', () => {
    const sync = createBookSync('futures')
    sync.snapshot(snap(100, [], []))
    expect(sync.event(ev(150, 160, [], [], 140)).type).toBe('resync')
  })

  it('快照比缓冲里第一个事件的 U 还旧：重取', () => {
    const sync = createBookSync('futures')
    sync.event(ev(200, 210, [], [], 190))
    expect(sync.snapshot(snap(150, [], [])).type).toBe('refetch')
  })

  it('真实样本：两条真实差量首尾相接（pu = 上一条的 u），快照 id 落在第一条里就对得上', () => {
    const events = (wsMessages.fut_ws['btcusdt@depth@100ms'] as { data: unknown }[]).map((item) =>
      eventFromStream(item.data)!,
    )
    expect(events[1].previous).toBe(events[0].last)
    const real = snapshotFromRest({ ...futuresRest.fut_depth_limit5, lastUpdateId: events[0].last }, 0)!
    const sync = createBookSync('futures')
    sync.event(events[0])
    expect(sync.snapshot(real).type).toBe('ready')
    expect(sync.event(events[1]).type).toBe('delta')
    // 把第二条的 pu 改错一位（造序号断开）：resync。
    const fresh = createBookSync('futures')
    fresh.snapshot(real)
    fresh.event({ ...events[0], first: real.lastUpdateId })
    expect(fresh.event({ ...events[1], previous: events[0].last + 1 }).type).toBe('resync')
  })
})
