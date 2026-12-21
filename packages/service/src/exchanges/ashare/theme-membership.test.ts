// SPDX-License-Identifier: AGPL-3.0-only
// 概念与行业成分的全量映射（#2969）：判据、翻页取全才换、什么时候重取。响应照 2026-12-22 从东方财富取到的形状造。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createProvider } from '../http.ts'
import { createThemeMembership, membershipOf } from './theme-membership.ts'

type Item = [code: string, board: string, type: string | null, level: string | null, precise: string | null]
/** 板块代码：同一个名字同一个代码。 */
const CODES = new Map<string, string>()
const codeOf = (board: string) => {
  if (!CODES.has(board)) CODES.set(board, `BK${String(CODES.size + 1).padStart(4, '0')}`)
  return CODES.get(board)!
}
const rowOf = ([code, board, type, level, precise]: Item) => ({
  SECUCODE: code,
  NEW_BOARD_CODE: codeOf(board),
  BOARD_NAME: board,
  BOARD_TYPE: type,
  BOARD_LEVEL: level,
  IS_PRECISE: precise,
})
const PINGAN: Item[] = [
  ['000001.SZ', '广东板块', '板块', null, '0'],
  ['000001.SZ', '银行', '行业', '1', null],
  ['000001.SZ', '银行Ⅱ', '行业', '2', null],
  ['000001.SZ', '股份制银行Ⅲ', '行业', '3', null],
  ['000001.SZ', '融资融券', null, null, '0'],
  ['000001.SZ', '大盘价值', null, null, null],
  ['000001.SZ', '互联网金融', null, null, '1'],
]
const CHIP: Item[] = [
  ['688981.SH', '电子', '行业', '1', null],
  ['688981.SH', '半导体', '行业', '2', '0'],
  ['688981.SH', '芯片概念', null, null, '1'],
  ['900901.SH', '芯片概念', null, null, '1'],
]
const NOW = Date.parse('2026-12-22T00:30:00+08:00')

let folder: string | undefined
afterEach(async () => {
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

/** 一页一组行；total 给上游声称的总行数。 */
function setup(
  pages: () => (Item[] | 'fail')[],
  options: { now?: () => number; dataDir?: string; total?: number } = {},
) {
  let asked = 0
  const now = options.now ?? (() => NOW)
  const fetcher = async (url: string) => {
    asked++
    const page = Number(new URL(url).searchParams.get('pageNumber'))
    const all = pages()
    const items = all[page - 1]
    if (items === 'fail') return new Response('busy', { status: 503 })
    const count = options.total ?? all.flatMap((group) => (group === 'fail' ? [] : group)).length
    return Response.json({ code: 0, result: { pages: all.length, count, data: items!.map(rowOf) } })
  }
  const provider = createProvider({
    name: '东方财富数据中心',
    gapMs: 0,
    fetch: fetcher as unknown as typeof fetch,
    now,
    sleep: async () => {},
  })
  const store = createThemeMembership(provider, { url: 'https://example.test/get', now, dataDir: options.dataDir })
  return { store, asked: () => asked }
}

describe('成分的判据', () => {
  it('题材只收 IS_PRECISE 是 1 的，行业写前两级、去掉尾巴上的 Ⅱ、同名只写一级；地域、名单、风格、B 股不收', () => {
    expect(membershipOf([...PINGAN, ...CHIP].map(rowOf), 5)).toMatchObject({
      fetchedAt: 5,
      concept: [
        ['000001.XSHE', '互联网金融'],
        ['688981.XSHG', '芯片概念'],
      ],
      industry: [
        ['000001.XSHE', '银行'],
        ['688981.XSHG', '电子-半导体'],
      ],
    })
  })

  it('全部板块另存一份不筛的：名单、风格、地域、三级行业都在，按板块代码；B 股不进成分，名字尾巴的空格去掉', () => {
    const { boards, symbols } = membershipOf(
      [
        ...PINGAN,
        ...CHIP,
        ['900901.SH', 'B股', null, null, '0'] as Item,
        ['000001.SZ', '百日新高 ', null, null, null] as Item,
      ].map(rowOf),
      5,
    )
    const listed = Object.fromEntries(
      boards.map((b) => [b.name, [b.kind, b.level, b.members.map((at) => symbols[at])]]),
    )
    expect(listed).toEqual({
      广东板块: ['region', null, ['000001.XSHE']],
      银行: ['industry', 1, ['000001.XSHE']],
      银行Ⅱ: ['industry', 2, ['000001.XSHE']],
      股份制银行Ⅲ: ['industry', 3, ['000001.XSHE']],
      融资融券: ['concept', null, ['000001.XSHE']],
      大盘价值: ['concept', null, ['000001.XSHE']],
      互联网金融: ['concept', null, ['000001.XSHE']],
      电子: ['industry', 1, ['688981.XSHG']],
      半导体: ['industry', 2, ['688981.XSHG']],
      芯片概念: ['concept', null, ['688981.XSHG']],
      B股: ['concept', null, []],
      百日新高: ['concept', null, ['000001.XSHE']],
    })
  })

  it('一个题材都认不出是上游改了格式，不当成没有题材', () => {
    expect(() => membershipOf(PINGAN.slice(0, 6).map(rowOf), 5)).toThrow('格式不对')
  })
})

describe('取全才换', () => {
  it('翻页取全存下来，重开还在；当天 17:30 之后又取一次，之间不再问', async () => {
    folder = await mkdtemp(join(tmpdir(), 'katana-membership-'))
    let now = NOW
    const first = setup(() => [PINGAN, CHIP], { now: () => now, dataDir: folder })
    expect(await first.store.load()).toBeNull()
    await first.store.sync()
    await first.store.sync()
    expect(first.asked()).toBe(2)

    const again = setup(() => [PINGAN, CHIP], { now: () => now, dataDir: folder })
    expect((await again.store.load())?.concept).toHaveLength(2)
    now = Date.parse('2026-12-22T17:00:00+08:00')
    await again.store.sync()
    expect(again.asked()).toBe(0)
    now = Date.parse('2026-12-22T17:31:00+08:00')
    await again.store.sync()
    expect(again.asked()).toBe(2)
    expect((await again.store.load())?.fetchedAt).toBe(now)
  })

  it.each([
    ['有一页没取到', () => [PINGAN, 'fail'] as (Item[] | 'fail')[], undefined],
    ['行数对不上', () => [PINGAN] as (Item[] | 'fail')[], 99],
  ])('%s：留着旧的、写原因，30 分钟内不再问', async (_, broken, total) => {
    let now = NOW
    folder = await mkdtemp(join(tmpdir(), 'katana-membership-'))
    await setup(() => [PINGAN, CHIP], { dataDir: folder }).store.sync()
    now += 86_400_000
    const { store, asked } = setup(broken, { now: () => now, dataDir: folder, total })
    await store.sync()
    expect((await store.load())?.fetchedAt).toBe(NOW)
    expect(store.failure()).not.toBeNull()
    const before = asked()
    now += 29 * 60_000
    await store.sync()
    expect(asked()).toBe(before)
    now += 2 * 60_000
    await store.sync()
    expect(asked()).toBeGreaterThan(before)
  })
})
