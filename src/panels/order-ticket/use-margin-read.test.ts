// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { estimateReader } from './use-margin-read'

const estimate = {
  notional: '100',
  initialMargin: '10',
  liquidationPrice: null,
  liquidationReason: 'never' as const,
  crossPeers: 0,
  availableBefore: '200',
  availableAfter: '190',
}

const slow = () => new Promise<typeof estimate>((resolve) => setTimeout(() => resolve(estimate), 900))

describe('下单栏保证金估算', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('每 50ms 跳价时仍每 200ms 查询，行情停后不轮询', async () => {
    const query = vi.fn(async () => estimate)
    const receive = vi.fn()
    const refresh = estimateReader(query, receive)
    for (let i = 0; i < 12; i++) {
      refresh('账户甲/买一张')
      await vi.advanceTimersByTimeAsync(50)
    }
    expect(query).toHaveBeenCalledTimes(3)
    expect(receive).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(500)
    expect(query).toHaveBeenCalledTimes(3)
  })

  it('慢回包期间不并发，换账户和数量时只交付最新一笔', async () => {
    const query = vi.fn(async () => estimate).mockImplementationOnce(slow)
    const receive = vi.fn()
    const refresh = estimateReader(query, receive)
    refresh('账户甲/买一张')
    await vi.advanceTimersByTimeAsync(200)
    refresh('账户乙/买一张')
    refresh('账户乙/买两张')
    await vi.advanceTimersByTimeAsync(800)
    expect(query).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(query).toHaveBeenCalledTimes(2)
    expect(receive).toHaveBeenCalledExactlyOnceWith('账户乙/买两张', estimate)
  })

  it('读不到返回空值，清空草稿后不交付在途结果', async () => {
    const query = vi.fn(slow).mockResolvedValueOnce(estimate).mockRejectedValueOnce(new Error('断线'))
    const receive = vi.fn()
    const refresh = estimateReader(query, receive)
    for (let i = 0; i < 3; i++) {
      refresh('甲')
      await vi.advanceTimersByTimeAsync(200)
    }
    refresh(null)
    await vi.advanceTimersByTimeAsync(1000)
    expect(receive.mock.calls).toEqual([
      ['甲', estimate],
      ['甲', null],
    ])
  })
})
