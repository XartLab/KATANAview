// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { OPEN_PENDING_TTL_MS, peekOpenPending, requestOpenPending, takeOpenPending } from './connections/entry-request'
import { LAST_SEEN_KEY, readLastSeen, writeLastSeen } from './last-seen'

const memory = () => {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  }
}

describe('最后在场的时刻（#2353）', () => {
  it('写了能读回来；没写、写坏了、不是正数都是 null（第一次打开不编一个时刻）', () => {
    const storage = memory()
    expect(readLastSeen(storage)).toBeNull()
    writeLastSeen(1234, storage)
    expect(readLastSeen(storage)).toBe(1234)
    storage.setItem(LAST_SEEN_KEY, 'abc')
    expect(readLastSeen(storage)).toBeNull()
    storage.setItem(LAST_SEEN_KEY, '-5')
    expect(readLastSeen(storage)).toBeNull()
  })

  it('存储抛错时不崩', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    }
    expect(readLastSeen(broken)).toBeNull()
    expect(() => writeLastSeen(1, broken)).not.toThrow()
  })
})

describe('请顶栏打开待确认（#2353）', () => {
  it('请求有效期内能看见、取走后没有；过期当没有', () => {
    requestOpenPending(1000)
    expect(peekOpenPending(1000 + OPEN_PENDING_TTL_MS)).toBe(true)
    expect(takeOpenPending(1000 + 1)).toBe(true)
    expect(takeOpenPending(1000 + 2)).toBe(false)
    requestOpenPending(1000)
    expect(takeOpenPending(1000 + OPEN_PENDING_TTL_MS + 1)).toBe(false)
  })
})
