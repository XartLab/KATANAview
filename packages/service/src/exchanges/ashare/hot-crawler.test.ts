// SPDX-License-Identifier: AGPL-3.0-only
// 快讯的两条路（#3164）：本机 hot-crawler 的存档与直接抓取。响应样例是 news.fixture.json，不连网。
import { readFileSync } from 'node:fs'
import { hasNativeEngine } from '@katanaview/data-engine'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { parseHotCrawler } from './hot-crawler.ts'
import { ASHARE_ENDPOINTS, ashareAdapter } from './index.ts'
import { createNews } from './news.ts'

const host = 'http://127.0.0.1:8787'
const board = 'cn-eastmoney-kuaixun'
const now = Date.parse('2026-12-26T00:10:00+08:00')
const fixture = JSON.parse(readFileSync(new URL('./news.fixture.json', import.meta.url), 'utf8')) as {
  jin10: unknown
  cls: unknown
  eastmoney: {
    data: { fastNewsList: { code: string; title: string; summary: string; showTime: string }[] }
  }
}
const direct = fixture.eastmoney.data.fastNewsList
/** 同一批快讯存进爬虫的样子：时刻截到分钟，没有标红与股票。 */
const kept = direct.map((item) => ({
  board,
  source: 'eastmoney',
  uid: item.code,
  code: 'ee7febfe45b1',
  title: item.title,
  text: item.summary,
  source_at: item.showTime.slice(0, 16),
  created_at: item.showTime.slice(0, 16),
}))
const item = { ...kept[0], uid: '600519', title: 'Headline', text: '【Headline】Body', source_at: '2026-12-26 00:08' }

type Reply = () => Response | Promise<Response>
const rows =
  (list: unknown): Reply =>
  () =>
    Response.json({ rows: list })
const offline: Reply = () => Promise.reject(new Error('offline'))

/** 三家直接抓取与存档各自怎么回；calls 记各条路问了几次。 */
function web(archive: Reply, eastmoney: Reply = () => Response.json(fixture.eastmoney)) {
  const calls = { archive: 0, eastmoney: 0, others: 0 }
  const fetch = vi.fn(
    async (input: Parameters<typeof globalThis.fetch>[0], _init?: Parameters<typeof globalThis.fetch>[1]) => {
      const url = input instanceof Request ? input.url : String(input)
      if (url.startsWith(host)) {
        calls.archive++
        return archive()
      }
      if (url.includes('getFastNewsList')) {
        calls.eastmoney++
        return eastmoney()
      }
      calls.others++
      if (url.includes('jin10')) return new Response(`var newest = ${JSON.stringify(fixture.jin10)};`)
      if (url.includes('cls.cn')) return Response.json(fixture.cls)
      return new Response(null, { status: 503 })
    },
  )
  return { fetch, calls }
}
type Web = ReturnType<typeof web>
const open = ({ fetch }: Web, crawlerUrl?: string, at = () => now) =>
  createNews({
    endpoints: ASHARE_ENDPOINTS,
    fetch: fetch as typeof globalThis.fetch,
    now: at,
    sleep: async () => {},
    crawlerUrl,
  })
const eastmoneyOf = async (net: Web, url: string | undefined = host, at = () => now) => {
  const way = (await open(net, url, at).ways()).find(({ provider }) => provider === 'eastmoney')!
  if (way.result.status === 'rejected') throw way.result.reason
  return way.result.value
}

afterEach(() => vi.unstubAllEnvs())

describe('hot-crawler 的存档', () => {
  it('按编号去重留最新、发布时间倒排；标红、股票没有就留空', () => {
    const parsed = parseHotCrawler({
      rows: [
        item,
        { ...item, uid: '2', source_at: null, title: 'New', text: '' },
        { ...item, source_at: '2026-12-26 00:07' },
      ],
    })
    expect(parsed).toHaveLength(2)
    expect(parsed.find((row) => row.id === '600519')).toEqual({
      id: '600519',
      time: Date.parse('2026-12-26T00:08:00+08:00'),
      title: 'Headline',
      summary: 'Body',
      important: null,
      symbols: null,
      subjects: null,
    })
    const nameless = { ...item, uid: '' }
    expect(parseHotCrawler({ rows: [nameless, nameless] })).toMatchObject([{ id: 'hot-crawler:ee7febfe45b1' }])
  })

  it.each([{ board: 'other' }, { source: 'other' }, { uid: '', code: '' }, { source_at: '2026-02-30 12:00' }])(
    '来源或格式不符的行 %o 不收',
    (patch) => expect(() => parseHotCrawler({ rows: [{ ...item, ...patch }] })).toThrow('格式不对'),
  )
})

describe('走哪条路', () => {
  it('没配：三家都直接抓，不碰本机', async () => {
    const net = web(rows(kept))
    const table = await eastmoneyOf(net, '')
    expect(net.calls).toEqual({ archive: 0, eastmoney: 1, others: 2 })
    expect(table.source).toEqual({ provider: 'eastmoney', fallback: false })
  })

  it('配了且新鲜：东方财富只读存档，金十、财联社照旧直接抓；一分钟内不再问', async () => {
    const net = web(rows(kept))
    const news = open(net, host)
    const [first] = [await news.ways(), await news.ways()]
    expect(first.map(({ provider }) => provider)).toEqual(['jin10', 'cls', 'eastmoney'])
    expect(net.calls).toEqual({ archive: 1, eastmoney: 0, others: 2 })
    expect(net.fetch).toHaveBeenCalledWith(
      `${host}/api/rows?board=${board}&limit=50`,
      expect.objectContaining({ method: 'GET', redirect: 'error', signal: expect.any(AbortSignal) }),
    )
    const table = await eastmoneyOf(web(rows(kept)))
    expect(table.source).toEqual({ provider: 'eastmoney', fallback: false })
    expect(table.rows).toHaveLength(direct.length)
  })

  it.each<[string, Reply, RegExp]>([
    ['连不上', offline, /hot-crawler/],
    ['没有记录', rows([]), /还没有东方财富快讯/],
    ['格式不对', rows([{ ...item, board: 'other' }]), /格式不对/],
    [
      '最新一条过了 30 分钟',
      rows([{ ...item, source_at: '2026-12-25 23:39' }]),
      /newest record is from 2026-12-25T15:39/,
    ],
    ['时刻写到了以后', rows([{ ...item, source_at: '2026-12-26 08:00' }]), /future time/],
  ])('存档%s：这一家改为直接抓，写明为什么', async (_, archive, why) => {
    const net = web(archive)
    const table = await eastmoneyOf(net)
    expect(net.calls).toMatchObject({ archive: 1, eastmoney: 1 })
    expect(table.source).toEqual({
      provider: 'eastmoney',
      fallback: true,
      difference: expect.stringMatching(why),
    })
    expect(new Set(table.rows.map((row) => row.id))).toEqual(new Set(direct.map(({ code }) => code)))
  })

  it('刚好 30 分钟还算新；写错的以后时刻不会盖住「已经停了」', async () => {
    const edge = web(rows([{ ...item, source_at: '2026-12-25 23:40' }]))
    expect((await eastmoneyOf(edge)).source.fallback).toBe(false)
    const mixed = web(
      rows([
        { ...item, source_at: '2026-12-25 20:00' },
        { ...item, uid: '9', source_at: '2026-12-26 08:00' },
      ]),
    )
    expect((await eastmoneyOf(mixed)).source.fallback).toBe(true)
  })

  it('过期又抓不到：照给存档并写明停在什么时候；两条路都没有才算这家没取到', async () => {
    const stale = await eastmoneyOf(web(rows([{ ...item, source_at: '2026-12-25 20:00' }]), offline))
    expect(stale.rows).toHaveLength(1)
    expect(stale.source).toMatchObject({
      fallback: false,
      incomplete: expect.stringMatching(/Stale.*12:00.*东方财富快讯/),
    })
    await expect(eastmoneyOf(web(offline, offline))).rejects.toThrow(/东方财富快讯.*本机存档也没读到：hot-crawler/)
  })

  it('爬虫恢复后下一分钟就用回存档', async () => {
    let at = now
    let up = false
    const net = web(() => (up ? rows(kept)() : offline()))
    const news = open(net, host, () => at)
    await news.ways()
    up = true
    at += 60_000
    await news.ways()
    expect(net.calls).toMatchObject({ archive: 2, eastmoney: 1 })
  })

  it.each(['http://127.0.0.1.example.com', 'http://127.0.0.1@remote.invalid', 'file:///etc', 'invalid'])(
    '不是本机的地址 %s 不问，改为直接抓',
    async (url) => {
      const net = web(rows(kept))
      const table = await eastmoneyOf(net, url)
      expect(net.calls).toMatchObject({ archive: 0, eastmoney: 1 })
      expect(table.source).toMatchObject({ difference: expect.stringContaining('KATANA_HOT_CRAWLER_URL') })
    },
  )
})

describe.skipIf(!hasNativeEngine())('两条路走同一套归并', () => {
  it('时刻差到分钟也合得上：每件事一行，来源、行数跟直接抓的一样，不写爬虫', async () => {
    const live = await open(web(offline)).query()
    const local = await open(web(rows(kept)), host).query()
    const outline = (table: typeof live) => new Set(table.rows.map((row) => `${row.title}|${row.sources}`))
    expect(outline(local)).toEqual(outline(live))
    expect(local.rows).toHaveLength(live.rows.length)
    expect(local.source).toEqual({ provider: 'jin10+cls+eastmoney', fallback: false })
    expect(local.rows.filter((row) => String(row.title).includes('沪铜'))).toEqual([
      expect.objectContaining({ sources: 'jin10,cls,eastmoney', important: true }),
    ])
    expect(JSON.stringify(local.rows)).not.toContain('hot-crawler')
  })

  it('只有存档报的事，重点留空；别家也报的照别家的', async () => {
    const table = await open(web(rows([...kept, item])), host).query()
    expect(table.rows.find((row) => row.title === 'Headline')).toMatchObject({ important: null, sources: 'eastmoney' })
    expect(table.rows.find((row) => String(row.title).includes('外贸银行'))?.important).not.toBeNull()
  })

  it('环境变量接到数据源上；重点资讯用同一批，改走直接抓的也写明', async () => {
    vi.stubEnv('KATANA_HOT_CRAWLER_URL', host)
    const read = async (net: Web, id: string) => {
      const adapter = ashareAdapter({
        fetch: net.fetch as typeof globalThis.fetch,
        now: () => now,
      })
      const source = adapter.open({ now: () => now, every: () => () => {} })
      return source.query!(id, {}, new AbortController().signal)
    }
    const good = web(rows(kept))
    const table = await read(good, 'cn.keyNews')
    expect(good.calls).toMatchObject({ archive: 1, eastmoney: 0 })
    expect(table.source).toMatchObject({
      provider: 'jin10+cls+eastmoney',
      incomplete: expect.stringMatching(/^Announcements/),
    })
    expect((await read(web(offline), 'cn.keyNews')).source).toMatchObject({ fallback: true })
    expect((await read(web(offline), 'cn.news')).source).toMatchObject({ fallback: true })
  })
})
