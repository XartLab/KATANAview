// SPDX-License-Identifier: AGPL-3.0-only

import { expect, it, vi } from 'vite-plus/test'
import { runInBackground } from '../../priority.ts'
import { createBoardMembers } from './board-members.ts'

type Provider = Parameters<typeof createBoardMembers>[0]

it.each(['gn_hwqc', 'new_blhy', 'gn_5Ggn'])('板块代码 %s 直接拿去问上游，不当板块名去清单里找', async (code) => {
  const boards = vi.fn(async () => [])
  const asked: string[] = []
  // 只看问的是哪个地址，上游怎么回不要紧。
  const provider = new Proxy({} as Provider, {
    get: () => (url: unknown) => {
      asked.push(String(url))
      return Promise.reject(new Error('停在这里'))
    },
  })
  await expect(createBoardMembers(provider, { boards }).members(code)).rejects.toThrow('停在这里')
  expect(boards).not.toHaveBeenCalled()
  expect(asked[0]).toContain(code)
})

it('翻页时同一只出现在两页（名单在动，漏掉了别的）：表带「没取齐」的记号；缓存里这份可以用 fresh 绕开重取', async () => {
  const hundred = Array.from({ length: 100 }, (_, index) => `sh${600001 + index}`)
  let moving = true
  let requests = 0
  const provider = {
    request: async (url: string, parse: (body: Uint8Array) => unknown) => {
      requests++
      const page = new URL(url).searchParams.get('page')
      const symbols = page === '1' ? hundred : moving ? ['sh600100'] : ['sh600101']
      return parse(new TextEncoder().encode(JSON.stringify(symbols.map((symbol) => ({ symbol })))))
    },
  } as unknown as Provider
  const source = createBoardMembers(provider)
  const first = await source.members('gn_hwqc')
  expect(first.rows).toHaveLength(100)
  expect(first.source.incomplete).toContain('翻页')
  moving = false
  await expect(source.members('gn_hwqc')).resolves.toBe(first)
  const again = await source.members('gn_hwqc', { fresh: true })
  expect(again.rows).toHaveLength(101)
  expect(again.source.incomplete).toBeUndefined()
  expect(requests).toBe(4)
})

it('后台在取的那份：缓存期内前台共用，过了期前台自己另发，不跟着后台等', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.parse('2026-12-29T10:00:00+08:00'))
  const stalled: (() => void)[] = []
  let requests = 0
  const provider = {
    request: async (_url: string, parse: (body: Uint8Array) => unknown) => {
      // 第一次（后台的那次）一直挂着。
      if (requests++ === 0) await new Promise<void>((resolve) => stalled.push(resolve))
      return parse(new TextEncoder().encode(JSON.stringify([{ symbol: 'sh600001' }])))
    },
  } as unknown as Provider
  const source = createBoardMembers(provider, { now: () => Date.now() })
  const background = runInBackground(() => source.members('gn_hwqc'))
  const shared = source.members('gn_hwqc')
  await vi.advanceTimersByTimeAsync(0)
  expect(requests).toBe(1)
  vi.setSystemTime(Date.now() + 61_000)
  await expect(source.members('gn_hwqc')).resolves.toMatchObject({ rows: [{ symbol: '600001.XSHG' }] })
  expect(requests).toBe(2)
  stalled[0]!()
  await expect(Promise.all([background, shared])).resolves.toHaveLength(2)
  vi.useRealTimers()
})
