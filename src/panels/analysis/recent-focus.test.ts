// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { forgetRecent, pushRecent, readRecent, RECENT_MAX, writeRecent } from './recent-focus'

// 最近用过的关注方向（#3014）：新的放最前、去重、最多 RECENT_MAX 个；存储坏了、存不了都不抛。

const memory = () => {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  }
}

describe('最近用过的关注方向（#3014）', () => {
  it('新的放最前，重复的挪到最前不重复，超出的从尾巴丢；空的不记', () => {
    let list: string[] = []
    for (const item of ['a', 'b', 'c', 'd', 'e', 'f']) list = pushRecent(list, item)
    expect(list).toEqual(['f', 'e', 'd', 'c', 'b'])
    expect(list).toHaveLength(RECENT_MAX)
    expect(pushRecent(list, ' c ')).toEqual(['c', 'f', 'e', 'd', 'b'])
    expect(pushRecent(list, '   ')).toEqual(list)
    expect(forgetRecent(list, 'e')).toEqual(['f', 'd', 'c', 'b'])
  })

  it('读写一来一回；存的不是数组、JSON 坏了、读写抛错都当空的，不抛', () => {
    const storage = memory()
    writeRecent(['半导体能否持续', '量能是否放大'], storage)
    expect(readRecent(storage)).toEqual(['半导体能否持续', '量能是否放大'])
    storage.setItem('katana.console.briefs.recentFocus', '{"a":1}')
    expect(readRecent(storage)).toEqual([])
    storage.setItem('katana.console.briefs.recentFocus', '[1, "", "  x  "')
    expect(readRecent(storage)).toEqual([])
    storage.setItem('katana.console.briefs.recentFocus', '[1, "", "  x  "]')
    expect(readRecent(storage)).toEqual(['x'])
    const broken = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(readRecent(broken)).toEqual([])
    expect(() => writeRecent(['a'], broken)).not.toThrow()
  })
})
