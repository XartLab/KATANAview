// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { createHoverPriceCoalescer, resolveIncomingHoverPrice, type FrameSchedule } from './use-hover-price'

function makeScheduler() {
  let nextId = 1
  const pending = new Map<number, () => void>()
  const schedule: FrameSchedule = (cb) => {
    const id = nextId++
    pending.set(id, cb)
    return () => {
      pending.delete(id)
    }
  }
  const flushFrame = () => {
    const callbacks = [...pending.values()]
    pending.clear()
    for (const cb of callbacks) cb()
  }
  return { schedule, flushFrame, pendingCount: () => pending.size }
}

describe('跨面板悬停价按帧合并（createHoverPriceCoalescer）', () => {
  it('同一动画帧内多次移动只保留最后一次价格，每帧最多发出一次', () => {
    const emit = vi.fn()
    const { schedule, flushFrame, pendingCount } = makeScheduler()
    const coalescer = createHoverPriceCoalescer(emit, schedule)

    coalescer.push(100.1)
    coalescer.push(100.2)
    coalescer.push(100.3)
    expect(pendingCount()).toBe(1)
    expect(emit).not.toHaveBeenCalled()

    flushFrame()
    expect(emit).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledWith(100.3)
  })

  it('连续两帧悬停在同一价格时不重复广播；挪到新价或离开时立即广播', () => {
    const emit = vi.fn()
    const { schedule, flushFrame } = makeScheduler()
    const coalescer = createHoverPriceCoalescer(emit, schedule)

    coalescer.push(64250.5)
    flushFrame()
    coalescer.push(64250.5)
    flushFrame()
    expect(emit).toHaveBeenCalledTimes(1)

    coalescer.push(64251.0)
    flushFrame()
    coalescer.push(null)
    flushFrame()
    expect(emit.mock.calls).toEqual([[64250.5], [64251.0], [null]])
  })

  it('非有限数值（NaN、Infinity）归一化为 null，不会污染其他面板', () => {
    const emit = vi.fn()
    const { schedule, flushFrame } = makeScheduler()
    const coalescer = createHoverPriceCoalescer(emit, schedule)

    coalescer.push(100)
    flushFrame()
    coalescer.push(Number.NaN)
    flushFrame()
    coalescer.push(Number.POSITIVE_INFINITY)
    flushFrame()
    expect(emit.mock.calls).toEqual([[100], [null]])
  })

  it('reset 取消尚未刷新的帧并在之前发过有效价时立即收起（发一次 null）', () => {
    const emit = vi.fn()
    const { schedule, flushFrame, pendingCount } = makeScheduler()
    const coalescer = createHoverPriceCoalescer(emit, schedule)

    coalescer.push(500)
    coalescer.reset()
    expect(pendingCount()).toBe(0)
    flushFrame()
    expect(emit).not.toHaveBeenCalled()

    coalescer.push(500)
    flushFrame()
    coalescer.push(505)
    coalescer.reset()
    expect(emit.mock.calls).toEqual([[500], [null]])

    coalescer.reset()
    expect(emit).toHaveBeenCalledTimes(2)
  })
})

describe('跨面板直接切换的悬停归属保护（resolveIncomingHoverPrice）', () => {
  it('鼠标从图表直接滑进订单簿时，图表晚到的清空不会抹掉订单簿的新悬停价', () => {
    let owner: string | null = null
    let price: number | null = null
    const apply = (msg: { source?: string; at: { symbol: string; price: number } | null }) => {
      const res = resolveIncomingHoverPrice(owner, 'BTCUSDT.P', msg)
      if (res.changed) {
        owner = res.owner
        price = res.price
      }
    }

    // 图表先悬停
    apply({ source: 'chart-1', at: { symbol: 'BTCUSDT.P', price: 90500 } })
    expect(owner).toBe('chart-1')
    expect(price).toBe(90500)

    // 鼠标直接滑进订单簿，订单簿先发出新价
    apply({ source: 'book-1', at: { symbol: 'BTCUSDT.P', price: 90640 } })
    expect(owner).toBe('book-1')
    expect(price).toBe(90640)

    // 图表的 pointerleave 同帧晚一拍到达：来源不是当前归属者，忽略
    apply({ source: 'chart-1', at: null })
    expect(owner).toBe('book-1')
    expect(price).toBe(90640)

    // 鼠标真正移出订单簿：当前归属者发出清空，立即收起
    apply({ source: 'book-1', at: null })
    expect(owner).toBeNull()
    expect(price).toBeNull()
  })
})
