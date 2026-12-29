// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const broken = vi.hoisted(() => ({ next: false }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return {
    ...real,
    readFile: (...args: Parameters<typeof real.readFile>) => {
      if (broken.next && typeof args[0] === 'string' && args[0].endsWith('failures.json')) {
        broken.next = false
        return Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' }))
      }
      return real.readFile(...args)
    },
  }
})
const { createSeriesStore } = await import('./day-series')

const failure = (date: string, attempts: number) => ({
  date,
  key: 'cn.breadth',
  at: 1,
  reason: 'upstream offline',
  attempts,
})

describe('日序列失败记录：旧的读不出来时不盖掉', () => {
  let dataDir: string
  let file: string
  beforeEach(async () => {
    broken.next = false
    dataDir = await mkdtemp(join(tmpdir(), 'kv-day-failures-'))
    file = join(dataDir, 'ashare', 'day-series', 'failures.json')
    await mkdir(dirname(file), { recursive: true })
  })
  afterEach(() => rm(dataDir, { recursive: true, force: true }))
  const onDisk = async () => (JSON.parse(await readFile(file, 'utf8')) as { date: string }[]).map((item) => item.date)

  it('写前读错一次：原文件不变，查得到新的；下一次写把两条都补上', async () => {
    const store = createSeriesStore({ dataDir })
    await store.fail(failure('2026-12-24', 4))
    const before = await readFile(file, 'utf8')
    broken.next = true
    await store.fail(failure('2026-12-28', 0))
    expect(await readFile(file, 'utf8')).toBe(before)
    expect((await store.failures()).map((item) => item.date)).toEqual(['2026-12-24', '2026-12-28'])
    await store.fail(failure('2026-12-29', 1))
    expect(await onDisk()).toEqual(['2026-12-24', '2026-12-28', '2026-12-29'])
  })

  it('占位和新增次数都加在盘上的记录上，不管写前查没查到', async () => {
    const store = createSeriesStore({ dataDir })
    await store.fail(failure('2026-12-28', 4))
    broken.next = true
    // 占位这次读错没写成，下一条写时一起补：已有的 4 次不能变成 0 次。
    await store.fail({ ...failure('2026-12-28', 0), reason: '没轮到取' })
    await store.fail(failure('2026-12-29', 1))
    expect(await store.failures()).toEqual([failure('2026-12-28', 4), failure('2026-12-29', 1)])
    broken.next = true
    await store.fail({ ...failure('2026-12-28', 1), reason: '超时' })
    expect(await store.failures()).toContainEqual({ ...failure('2026-12-28', 5), reason: '超时' })
    await store.clearFailure('2026-12-28', 'cn.breadth')
    await store.fail(failure('2026-12-28', 1))
    expect(await store.failures()).toContainEqual(failure('2026-12-28', 1))
  })

  it.each([0, 1])('没锁时记的不补进盘：接过锁以后同一条再记 %i 次，只加在别的服务记的上面', async (attempts) => {
    let held = false
    const other = createSeriesStore({ dataDir })
    const store = createSeriesStore({
      dataDir,
      writer: { held: () => held, write: async (work) => (held ? work() : undefined) },
    })
    await other.fail({ ...failure('2026-12-28', 8), reason: 'A' })
    await store.fail({ ...failure('2026-12-28', 1), reason: 'B 没锁时' })
    await other.fail({ ...failure('2026-12-28', 1), reason: 'A 更新的', at: 2 })
    held = true
    await store.fail({ ...failure('2026-12-28', attempts), reason: 'B 接手后', at: 3 })
    const expected =
      attempts === 0
        ? { ...failure('2026-12-28', 9), reason: 'A 更新的', at: 2 }
        : { ...failure('2026-12-28', 10), reason: 'B 接手后', at: 3 }
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual([expected])
    expect(await store.failures()).toEqual([expected])
  })

  it('没锁时真失败过，别的服务后来只补了占位：查到的是真失败的原因和时刻', async () => {
    const other = createSeriesStore({ dataDir })
    const store = createSeriesStore({ dataDir, writer: { held: () => false, write: async () => undefined } })
    await store.fail({ ...failure('2026-12-28', 1), reason: '超时', at: 1 })
    await other.fail({ ...failure('2026-12-28', 0), reason: '没轮到取', at: 2 })
    expect(await store.failures()).toEqual([{ ...failure('2026-12-28', 1), reason: '超时', at: 1 }])
  })

  const good = JSON.stringify(failure('2026-12-24', 4))
  it.each(['{"date":', '{"other":1}', `[${good},{"date":["2026-12-24"],"key":"cn.breadth"}]`, `[${good},${good}]`])(
    '内容认不出来（%s）：不盖掉',
    async (text) => {
      await writeFile(file, text)
      const store = createSeriesStore({ dataDir })
      await store.fail(failure('2026-12-28', 0))
      expect(await readFile(file, 'utf8')).toBe(text)
      expect((await store.failures()).map((item) => item.date)).toEqual(['2026-12-28'])
    },
  )
})
