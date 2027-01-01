// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { createFetchRegistry } from './fetching'
import { OPENING_MS, whenOpened } from './opening'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.stubGlobal('requestAnimationFrame', (run: (at: number) => void) => setTimeout(() => run(0), 16))
  vi.stubGlobal('cancelAnimationFrame', clearTimeout)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('数据到齐就亮相；靠第一份结果再去取的也等', () => {
  const fetching = createFetchRegistry()
  const open = vi.fn()
  const first = fetching.begin({ name: '甲', source: null })
  whenOpened(fetching, open)
  vi.advanceTimersByTime(100)
  first()
  vi.advanceTimersByTime(16)
  const second = fetching.begin({ name: '乙', source: null })
  vi.advanceTimersByTime(100)
  expect(open).not.toHaveBeenCalled()
  second()
  vi.advanceTimersByTime(40)
  expect(open).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(OPENING_MS)
  expect(open).toHaveBeenCalledTimes(1)
})

it('过了半秒还没到也亮相，不一直藏着；没有要取的马上亮相；收掉以后不再叫', () => {
  const slow = createFetchRegistry()
  slow.begin({ name: '慢', source: null })
  const open = vi.fn()
  whenOpened(slow, open)
  vi.advanceTimersByTime(OPENING_MS - 1)
  expect(open).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(open).toHaveBeenCalledTimes(1)

  const idle = vi.fn()
  whenOpened(createFetchRegistry(), idle)
  vi.advanceTimersByTime(40)
  expect(idle).toHaveBeenCalledTimes(1)

  const gone = vi.fn()
  whenOpened(createFetchRegistry(), gone)()
  vi.advanceTimersByTime(OPENING_MS)
  expect(gone).not.toHaveBeenCalled()
})
