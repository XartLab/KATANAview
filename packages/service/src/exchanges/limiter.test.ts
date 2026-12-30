// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { runInBackground } from '../priority.ts'
import { createLimiter } from './limiter.ts'

// 限频排队：用假定时器，窗口怎么滑看得见。
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(1_000_000)
})
afterEach(() => vi.useRealTimers())

const WINDOW = 60_000

describe('按权重的限频器', () => {
  it('容量够就马上放行，不够就排队，窗口滑过去以后按先后放', async () => {
    const limiter = createLimiter({ capacity: 10, windowMs: WINDOW })
    const order: string[] = []
    const run = (name: string, weight: number) => limiter.acquire(weight).then(() => void order.push(name))
    const all = [run('a', 6), run('b', 4), run('c', 5), run('d', 1)]
    await vi.advanceTimersByTimeAsync(0)
    // a、b 用满了 10：c、d 排着（d 很轻也不插队，免得 c 一直等）。
    expect(order).toEqual(['a', 'b'])
    expect(limiter.state()).toMatchObject({ used: 10, queued: 2 })
    await vi.advanceTimersByTimeAsync(WINDOW - 1)
    expect(order).toEqual(['a', 'b'])
    await vi.advanceTimersByTimeAsync(2)
    await Promise.all(all)
    expect(order).toEqual(['a', 'b', 'c', 'd'])
  })

  it('一次比整个容量还重的请求，在窗口是空的时候放行', async () => {
    const limiter = createLimiter({ capacity: 5, windowMs: WINDOW })
    await limiter.acquire(50)
    expect(limiter.state().used).toBe(50)
  })

  it('交易所报的已用权重比自己记的大：以它为准，别的程序也在用这个 IP', async () => {
    const limiter = createLimiter({ capacity: 100, windowMs: WINDOW })
    await limiter.acquire(10)
    limiter.observe(95)
    expect(limiter.state().used).toBe(95)
    let granted = false
    void limiter.acquire(10).then(() => (granted = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(granted).toBe(false)
    await vi.advanceTimersByTimeAsync(WINDOW + 1)
    expect(granted).toBe(true)
    // 报得比自己记的小：不往下减（保守）。
    limiter.observe(1)
    expect(limiter.state().used).toBe(10)
  })

  it('暂停（429 / 418 之后）：到点之前一个请求都不放，哪怕容量是空的', async () => {
    const limiter = createLimiter({ capacity: 100, windowMs: WINDOW })
    limiter.pause(Date.now() + 5000)
    let granted = false
    void limiter.acquire(1).then(() => (granted = true))
    await vi.advanceTimersByTimeAsync(4999)
    expect(granted).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(granted).toBe(true)
  })

  it('取消：排队的请求退出队列，不占后面的位置', async () => {
    const limiter = createLimiter({ capacity: 10, windowMs: WINDOW })
    await limiter.acquire(10)
    const abort = new AbortController()
    const queued = limiter.acquire(5, abort.signal)
    const rejected = expect(queued).rejects.toThrow('取消了')
    const later = limiter.acquire(5)
    abort.abort(new Error('取消了'))
    await rejected
    expect(limiter.state().queued).toBe(1)
    await vi.advanceTimersByTimeAsync(WINDOW + 1)
    await later
  })

  it('改容量会重新排：调大以后排着的马上放行', async () => {
    const limiter = createLimiter({ capacity: 10, windowMs: WINDOW })
    await limiter.acquire(10)
    let granted = false
    void limiter.acquire(10).then(() => (granted = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(granted).toBe(false)
    limiter.setCapacity(30)
    await vi.advanceTimersByTimeAsync(0)
    expect(granted).toBe(true)
  })

  it('后台请求（回补）排在所有前台请求后面，前台、后台各自仍先进先出', async () => {
    const limiter = createLimiter({ capacity: 10, windowMs: WINDOW })
    const order: string[] = []
    const run = (name: string, weight: number, background = false) => {
      const call = () => limiter.acquire(weight).then(() => void order.push(name))
      return background ? runInBackground(call) : call()
    }
    const all = [run('a', 10), run('bg1', 5, true), run('bg2', 5, true), run('live1', 5), run('live2', 5)]
    await vi.advanceTimersByTimeAsync(0)
    expect(order).toEqual(['a'])
    for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(WINDOW + 1)
    await Promise.all(all)
    expect(order).toEqual(['a', 'live1', 'live2', 'bg1', 'bg2'])
  })

  it('给前台留了一份：后台排了一长串，前台来了马上放行', async () => {
    const limiter = createLimiter({ capacity: 10, windowMs: WINDOW, reserve: () => 4 })
    let done = 0
    for (let i = 0; i < 9; i++) void runInBackground(() => limiter.acquire(1).then(() => (done += 1)))
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toBe(6)
    let granted = false
    void limiter.acquire(4).then(() => (granted = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(granted).toBe(true)
    await vi.advanceTimersByTimeAsync(WINDOW + 1)
    expect(done).toBe(9)
  })
})
