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

  it.each(['{"date":', '{"other":1}'])('内容认不出来（%s）：不盖掉', async (text) => {
    await writeFile(file, text)
    const store = createSeriesStore({ dataDir })
    await store.fail(failure('2026-12-28', 0))
    expect(await readFile(file, 'utf8')).toBe(text)
    expect((await store.failures()).map((item) => item.date)).toEqual(['2026-12-28'])
  })
})
