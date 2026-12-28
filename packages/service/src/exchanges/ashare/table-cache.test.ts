// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { runInBackground } from '../../priority.ts'
import { createTableCache } from './table-cache.ts'

describe('按键缓存', () => {
  it('还没取回来的，过了期限也不叠着再起一遍；取回来以后才按期限重取', async () => {
    let at = 0
    let loads = 0
    let done = (_: number) => {}
    const cache = createTableCache<number>(() => at)
    const load = () => {
      loads++
      return new Promise<number>((resolve) => {
        done = resolve
      })
    }
    const first = cache('k', 60_000, load)
    at = 90_000
    const second = cache('k', 60_000, load)
    expect(loads).toBe(1)
    done(7)
    expect(await Promise.all([first, second])).toEqual([7, 7])
    void cache('k', 60_000, load)
    expect(loads).toBe(2)
  })

  it('后台起的那次过了期还没回来：前台自己再起一次，不跟着等；没过期的照样共用', () => {
    let at = 0
    let loads = 0
    const cache = createTableCache<number>(() => at)
    const load = () => (loads++, new Promise<number>(() => {}))
    void runInBackground(() => cache('k', 60_000, load))
    void cache('k', 60_000, load)
    expect(loads).toBe(1)
    at = 90_000
    void runInBackground(() => cache('k', 60_000, load))
    expect(loads).toBe(1)
    void cache('k', 60_000, load)
    expect(loads).toBe(2)
  })

  it('没取到的不留，下一次马上重取', async () => {
    const cache = createTableCache<number>(() => 0)
    await expect(cache('k', 60_000, () => Promise.reject(new Error('断了')))).rejects.toThrow('断了')
    expect(await cache('k', 60_000, () => Promise.resolve(3))).toBe(3)
  })
})
