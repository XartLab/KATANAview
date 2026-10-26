// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createLoader } from './keyed-loader'

// 可见行按需取、取到的缓存、同时取的个数、没人要了的排队项不取（keyed-loader.ts）。

/** 手动放行的取数：start 被调了几次、谁在取；resolve 才算取完。 */
function manual() {
  const started: string[] = []
  const resolvers = new Map<string, (value: string) => void>()
  const start = (key: string) => () => {
    started.push(key)
    return new Promise<string>((resolve) => resolvers.set(key, resolve))
  }
  const finish = async (key: string, value = `值:${key}`) => {
    resolvers.get(key)!(value)
    await Promise.resolve()
    await Promise.resolve()
  }
  return { started, start, finish }
}

describe('按需取', () => {
  it('没人要的不取；要了才取，取完叫订阅的人，结果进缓存', async () => {
    const m = manual()
    const loader = createLoader<string>({ concurrency: 3 })
    expect(m.started).toEqual([])
    let notified = 0
    loader.subscribe('a', m.start('a'), () => notified++)
    expect(m.started).toEqual(['a'])
    expect(loader.peek('a')).toBeUndefined()
    await m.finish('a')
    expect(notified).toBe(1)
    expect(loader.peek('a')).toBe('值:a')
    expect(loader.version()).toBe(1)
  })

  it('取过的在缓存里：再要不再取（滚走再滚回来），同时要同一个只取一次', async () => {
    const m = manual()
    const loader = createLoader<string>({ concurrency: 3 })
    loader.subscribe('a', m.start('a'), () => {})
    loader.subscribe('a', m.start('a'), () => {})
    expect(m.started).toEqual(['a'])
    await m.finish('a')
    const stop = loader.subscribe('a', m.start('a'), () => {})
    stop()
    expect(m.started).toEqual(['a'])
  })

  it('同时最多取 concurrency 个，其余排队，一个取完补上一个', async () => {
    const m = manual()
    const loader = createLoader<string>({ concurrency: 2 })
    for (const key of ['a', 'b', 'c', 'd']) loader.subscribe(key, m.start(key), () => {})
    expect(m.started).toEqual(['a', 'b'])
    await m.finish('a')
    expect(m.started).toEqual(['a', 'b', 'c'])
    await m.finish('b')
    expect(m.started).toEqual(['a', 'b', 'c', 'd'])
  })

  it('排队中、格子已经滚走（退订）的不取；已经在取的取完仍进缓存', async () => {
    const m = manual()
    const loader = createLoader<string>({ concurrency: 1 })
    loader.subscribe('a', m.start('a'), () => {})
    const stopB = loader.subscribe('b', m.start('b'), () => {})
    const stopA = loader.subscribe('a', m.start('a'), () => {})
    stopB()
    stopA()
    await m.finish('a')
    expect(m.started).toEqual(['a'])
    expect(loader.peek('a')).toBe('值:a')
    expect(loader.peek('b')).toBeUndefined()
  })

  it('进行中的一笔缓存有保质期，过了再要就重取；已平的永久', async () => {
    const m = manual()
    let clock = 1000
    const loader = createLoader<string>({ concurrency: 3, now: () => clock })
    loader.subscribe('open', m.start('open'), () => {}, 30_000)
    loader.subscribe('closed', m.start('closed'), () => {})
    await m.finish('open')
    await m.finish('closed')
    clock += 29_000
    expect(loader.peek('open')).toBe('值:open')
    clock += 2_000
    expect(loader.peek('open')).toBeUndefined()
    expect(loader.peek('closed')).toBe('值:closed')
    loader.subscribe('open', m.start('open'), () => {}, 30_000)
    expect(m.started.filter((key) => key === 'open')).toHaveLength(2)
  })

  it('取失败（start 被拒）不进缓存，不卡住后面排队的', async () => {
    const loader = createLoader<string>({ concurrency: 1 })
    const order: string[] = []
    loader.subscribe(
      'bad',
      () => Promise.reject(new Error('x')),
      () => order.push('bad'),
    )
    loader.subscribe(
      'ok',
      () => Promise.resolve('好'),
      () => order.push('ok'),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(order).toEqual(['bad', 'ok'])
    expect(loader.peek('bad')).toBeUndefined()
    expect(loader.peek('ok')).toBe('好')
  })
})
