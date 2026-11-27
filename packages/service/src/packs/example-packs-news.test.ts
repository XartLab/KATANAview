// SPDX-License-Identifier: AGPL-3.0-only
// 新闻样板包：映射用夹具测；运行器经 MCP 真起一个进程，对着测试里起的一台假新闻服务取表。
// 夹具 example-packs/news/fixtures/feed.json 是真实响应裁出来的：2026-11-27 在 newsnow main（2233admin/newsnow 提交 06acca5，
// 本机 node-server 构建、真采集）上 GET /api/feed?limit=200，挑 4 条（同花顺快讯带标的、豆瓣与腾讯热榜无发布时间、Steam 的 title 与 cleanTitle 不同），
// 条目原样保留；nextCursor 按该服务的 encodeCursor（server/feed/params.ts）对最后一条重新编码。
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js'
import { datasetsOf } from '../runners/table.ts'
import { checkPack } from './author.ts'

const NEWS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'example-packs', 'news')
const load = async (name: string) => (await import(join(NEWS, name))) as Record<string, any>
const fixture = async () => JSON.parse(await readFile(join(NEWS, 'fixtures', 'feed.json'), 'utf8'))

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const undo of cleanup.splice(0)) undo()
})

/** 一台只会答 /api/feed 的假新闻服务。 */
async function fakeService(status: number, body: unknown): Promise<{ url: string; requests: string[] }> {
  const requests: string[] = []
  const server: Server = createServer((request, response) => {
    requests.push(request.url ?? '')
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(body))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(() => server.close())
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests }
}

/** 一台收了请求就不答的服务（测超时）。 */
async function silentService(): Promise<string> {
  const server: Server = createServer(() => {})
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(() => {
    server.closeAllConnections()
    server.close()
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/** 直接用 MCP 客户端起运行器调一次 feed，拿原始的 structuredContent（checkPack 只给「取到几行」，看不到 source 里写了什么）。 */
async function openRunner(url: string) {
  const client = new Client({ name: 'news-pack-test', version: '0' })
  cleanup.push(() => void client.close())
  await client.connect(
    new StdioClientTransport({
      command: 'node',
      args: ['runner/server.mjs'],
      cwd: NEWS,
      env: { ...getDefaultEnvironment(), NEWSNOW_URL: url },
    }),
  )
  return client
}
async function callFeed(url: string, args: Record<string, unknown> = {}) {
  return (await openRunner(url)).callTool({ name: 'feed', arguments: args })
}

/** 把样板包拷到临时目录，清单里的服务地址换成假服务的。 */
function stagePack(url: string): string {
  const work = mkdtempSync(join(tmpdir(), 'katana-news-'))
  cleanup.push(() => rmSync(work, { recursive: true, force: true }))
  const pack = join(work, 'news')
  cpSync(NEWS, pack, { recursive: true, filter: (source) => !source.includes('node_modules') })
  cpSync(join(NEWS, '..', '..', 'node_modules'), join(pack, 'node_modules'), { recursive: true, dereference: false })
  const manifestPath = join(pack, 'package.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  manifest.katana.contributes.runners[0].env.NEWSNOW_URL = url
  writeFileSync(manifestPath, JSON.stringify(manifest))
  return pack
}

describe('新闻样板包的映射', () => {
  it('按 FeedItemView 取字段：标题用 cleanTitle；feedTs 等于发布时间的标 published，其余标 firstSeen', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    expect(parseFeed(await fixture()).rows).toEqual([
      {
        time: 1795777929000,
        firstSeenAt: 1795777983170,
        source: '同花顺 快讯',
        sourceId: 'ths',
        title: 'ST葫芦娃：获沙库巴曲缬沙坦钠片药品注册证书',
        url: 'https://news.10jqka.com.cn/20261127/c682314331.shtml',
        timeBasis: 'published',
        seq: 2042,
        groupId: 2042,
        sourcesCount: 1,
        key: '2042',
      },
      {
        time: 1795777875253,
        firstSeenAt: 1795777875253,
        source: '豆瓣 热门电影',
        sourceId: 'douban',
        title: '电影 假面骑士Zeztz 告别的任务',
        url: 'https://movie.douban.com/subject/38405371',
        timeBasis: 'firstSeen',
        seq: 2022,
        groupId: 2022,
        sourcesCount: 1,
        key: '2022',
      },
      {
        time: 1795777873709,
        firstSeenAt: 1795777873709,
        source: '腾讯新闻 综合早报',
        sourceId: 'tencent-hot',
        title: 'MiniMax创始人：加快采用华为和阿里AI芯片，减少对英伟达依赖',
        url: 'https://view.inews.qq.com/a/20261126A0FNMG00',
        timeBasis: 'firstSeen',
        seq: 1959,
        groupId: 1959,
        sourcesCount: 1,
        key: '1959',
      },
      {
        time: 1795777872614,
        firstSeenAt: 1795777872615,
        source: 'Steam 在线人数',
        sourceId: 'steam',
        // 夹具里这条的 title 比 cleanTitle 多一个空格：用的是 cleanTitle
        title: 'Yu-Gi-Oh! Master Duel',
        url: 'https://store.steampowered.com/app/1449850/YuGiOh_Master_Duel/',
        timeBasis: 'published',
        seq: 1903,
        groupId: 1903,
        sourcesCount: 1,
        key: '1903',
      },
    ])
  })
  it('来源给了未来的发布时间：服务按首见时间排，timeBasis 写 firstSeen，不写 published', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    const [ths] = (await fixture()).items
    // 在真实条目上改：服务的 feedTs 规则（service.ts 的注释）——晚于首见的发布时间按首见时间算
    const future = { ...ths, pubDate: ths.firstSeenAt + 3_600_000, feedTs: ths.firstSeenAt }
    const [row] = parseFeed({ items: [future] }).rows
    expect(row.time).toBe(ths.firstSeenAt)
    expect(row.timeBasis).toBe('firstSeen')
  })
  it('服务没给链接（null）：url 列是 null，不是空串', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    const [ths] = (await fixture()).items
    // 在真实条目上改：service.ts 的 safeUrl 对非 http(s) 链接给 null
    const rows = parseFeed({
      items: [
        { ...ths, url: null },
        { ...ths, url: '' },
      ],
    }).rows
    expect(rows.map((row: { url: unknown }) => row.url)).toEqual([null, null])
  })
  it('没有 cleanTitle 就退回 title；缺标题或缺时间的丢掉，并数出丢了几条', async () => {
    const { parseFeed, incompleteOf } = await load('runner/map.mjs')
    const [ths] = (await fixture()).items
    const parsed = parseFeed({
      items: [
        { ...ths, cleanTitle: undefined, title: 'raw only' },
        { ...ths, cleanTitle: '', title: '' },
        { ...ths, feedTs: null },
      ],
    })
    expect(parsed.rows.map((row: { title: string }) => row.title)).toEqual(['raw only'])
    expect({ total: parsed.total, dropped: parsed.dropped }).toEqual({ total: 3, dropped: 2 })
    expect(incompleteOf(parsed)).toBe('2 of 3 items left out: no title, no time or no id')
    expect(incompleteOf({ total: 3, dropped: 0 })).toBeUndefined()
  })
  it('行的键是 groupId（同一事件的多条报道共用主条目的 seq），没有 groupId 用 seq，两个都没有的丢掉', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    const [ths] = (await fixture()).items
    const parsed = parseFeed({
      items: [
        { ...ths, seq: 2050, groupId: 2042, sourcesCount: 3 },
        { ...ths, seq: 2051, groupId: undefined },
        { ...ths, seq: undefined, groupId: undefined },
      ],
    })
    expect(parsed.rows.map((row: { key: string; sourcesCount: unknown }) => [row.key, row.sourcesCount])).toEqual([
      ['2042', 3],
      ['2051', 1],
    ])
    expect(parsed.dropped).toBe(1)
  })
  it('nextCursor：字符串原样带出，null 或缺省是到底了，别的类型是契约变了', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    const body = await fixture()
    expect(parseFeed(body).nextCursor).toBe(body.nextCursor)
    expect(parseFeed({ ...body, nextCursor: null }).nextCursor).toBeNull()
    expect(parseFeed({ items: body.items }).nextCursor).toBeNull()
    expect(() => parseFeed({ ...body, nextCursor: 12 })).toThrow('nextCursor is not a string')
  })
  it('source.incomplete：丢了几条与「后面还有下一页」都写；游标太长放不下就只写还有下一页', async () => {
    const { incompleteOf } = await load('runner/map.mjs')
    expect(incompleteOf({ total: 4, dropped: 0, nextCursor: null })).toBeUndefined()
    expect(incompleteOf({ total: 4, dropped: 1, nextCursor: 'abc' })).toBe(
      '1 of 4 items left out: no title, no time or no id; more rows after this page, pass cursor abc',
    )
    const long = incompleteOf({ total: 4, dropped: 0, nextCursor: 'x'.repeat(600) })
    expect(long).toBe('more rows after this page (cursor too long for this note)')
  })
  it('服务答的不是预期的形状：抛错，不回空表', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    for (const payload of [null, {}, { items: 'nope' }, { items: { 0: 1 } }, [{ cleanTitle: 'x', feedTs: 1 }]])
      expect(() => parseFeed(payload)).toThrow('unexpected shape')
  })
  it('有条目却一条都用不了（比如契约又改了字段名）：抛错；服务真的没有新闻才是空表', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    const oldShape = [{ source: 'jin10', id: '1', title: 'old contract', time: 1, rank: 1 }]
    expect(() => parseFeed({ items: oldShape })).toThrow('none has a title, a time and an id')
    expect(parseFeed({ items: [] })).toEqual({ rows: [], total: 0, dropped: 0, nextCursor: null })
  })
  it('时点是最新一条的时间；一条都没有就是现在', async () => {
    const { parseFeed, asOfOf } = await load('runner/map.mjs')
    expect(asOfOf(parseFeed(await fixture()).rows, 1)).toBe(1795777929000)
    expect(asOfOf([], 42)).toBe(42)
  })
})

describe('新闻样板包的取数', () => {
  it('服务的 400 / 403 带的 message 进错误信息；非 JSON 的响应体取开头', async () => {
    const { fetchFeed } = await load('runner/client.mjs')
    const denied = await fakeService(403, { error: true, statusCode: 403, message: '用户源接口只允许本机访问' })
    await expect(fetchFeed(denied.url, {})).rejects.toThrow('news service answered 403: 用户源接口只允许本机访问')
    const bad = await fakeService(400, { message: 'from 必须早于 to' })
    await expect(fetchFeed(bad.url, { from: 2, to: 1 })).rejects.toThrow('news service answered 400: from 必须早于 to')
    expect(bad.requests).toEqual(['/api/feed?from=2&to=1'])
    const long = await fakeService(500, { message: 'x'.repeat(1000) })
    await expect(fetchFeed(long.url, {})).rejects.toThrow(new RegExp(`^news service answered 500: x{200}$`))
  })
  it('服务不答：到点抛错，写明是哪台服务、等了多久', async () => {
    const { fetchFeed } = await load('runner/client.mjs')
    const url = await silentService()
    await expect(fetchFeed(url, {}, { timeoutMs: 200 })).rejects.toThrow(
      `news service at ${new URL(url).host} did not answer within 200 ms`,
    )
  })
  it('连不上：错误信息写明地址与原因', async () => {
    const { fetchFeed } = await load('runner/client.mjs')
    // 拿一个刚关掉的端口：fetch 对 1 这类端口直接报 bad port，不是连接被拒
    const closed = createServer()
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve))
    const { port } = closed.address() as AddressInfo
    await new Promise<void>((resolve) => closed.close(() => resolve()))
    await expect(fetchFeed(`http://127.0.0.1:${port}`, {})).rejects.toThrow(
      `news service at 127.0.0.1:${port} is not reachable (ECONNREFUSED)`,
    )
  })
  it('provider 不超过表允许的 64 个字符，长域名截断', async () => {
    const { providerOf } = await load('runner/client.mjs')
    expect(providerOf('http://127.0.0.1:3000')).toBe('newsnow fork at 127.0.0.1:3000')
    const long = providerOf(`http://${'a'.repeat(60)}.example.com:3000`)
    expect(long).toHaveLength(64)
    expect(long.startsWith('newsnow fork at aaaa')).toBe(true)
  })
  it('取数的超时与清单里这个运行器的 timeoutMs 是同一个数', async () => {
    const { FETCH_TIMEOUT_MS } = await load('runner/client.mjs')
    const manifest = JSON.parse(readFileSync(join(NEWS, 'package.json'), 'utf8'))
    expect(manifest.katana.contributes.runners[0].timeoutMs).toBe(FETCH_TIMEOUT_MS)
  })
})

describe('新闻样板包的运行器', () => {
  it('symbol、from、to、cursor 原样进查询串；不合格式的被拒、服务收不到请求', async () => {
    const service = await fakeService(200, await fixture())
    const args = {
      symbol: '600519.XSHG,AAPL.XNAS',
      from: 1795700000000,
      to: 1795800000000,
      cursor: (await fixture()).nextCursor,
      limit: 50,
    }
    const result = await callFeed(service.url, args)
    expect(result.isError).toBeFalsy()
    expect(service.requests).toHaveLength(1)
    expect(Object.fromEntries(new URL(service.requests[0], 'http://x').searchParams)).toEqual({
      limit: '50',
      symbol: '600519.XSHG,AAPL.XNAS',
      from: '1795700000000',
      to: '1795800000000',
      cursor: (await fixture()).nextCursor,
    })
    for (const bad of [
      { symbol: '600519' },
      { symbol: 'a&b=1.XSHG' },
      { from: -1 },
      { from: 1.5 },
      { cursor: '../x' },
      { cursor: 'a b' },
    ]) {
      expect((await callFeed(service.url, bad)).isError, JSON.stringify(bad)).toBe(true)
    }
    expect(service.requests).toHaveLength(1)
  }, 120_000)
  it('服务回了下一页的游标：工具返回里带 nextCursor，source.incomplete 也写；到底了就不写', async () => {
    const body = await fixture()
    const more = await fakeService(200, body)
    const first = (await callFeed(more.url)).structuredContent as {
      nextCursor: string | null
      source: { incomplete?: string }
      rows: { groupId: number; seq: number; firstSeenAt: number; sourcesCount: number; key: string }[]
    }
    expect(first.nextCursor).toBe(body.nextCursor)
    expect(first.source.incomplete).toBe(`more rows after this page, pass cursor ${body.nextCursor}`)
    expect(first.rows.map((row) => [row.key, row.seq, row.groupId, row.sourcesCount])).toEqual([
      ['2042', 2042, 2042, 1],
      ['2022', 2022, 2022, 1],
      ['1959', 1959, 1959, 1],
      ['1903', 1903, 1903, 1],
    ])
    const end = await fakeService(200, { ...body, nextCursor: null })
    const last = (await callFeed(end.url)).structuredContent as { nextCursor: string | null; source: object }
    expect(last.nextCursor).toBeNull()
    expect(last.source).toEqual({ provider: `newsnow fork at ${new URL(end.url).host}`, fallback: false })
  }, 120_000)
  it('登记出的数据集是 event 形状、每 60 秒刷新（不写就是 table、只取一次）', async () => {
    const client = await openRunner('http://127.0.0.1:3000')
    const { tools } = await client.listTools()
    const [dataset] = datasetsOf('news', 'news', tools)
    expect(dataset.spec.id).toBe('news.feed')
    expect(dataset.spec.shape).toBe('event')
    expect(dataset.spec.refresh).toEqual({ kind: 'interval', seconds: 60 })
  }, 120_000)
  it('source：来源编号、user:<slug>、前缀 user:* 与逗号分隔都放行并原样进查询串；路径之类的被拒、不发请求', async () => {
    const service = await fakeService(200, await fixture())
    for (const source of ['jin10,cls-telegraph', 'user:my-feed', 'user:*', 'jin10,user:*']) {
      const result = await callFeed(service.url, { source })
      expect(result.isError, source).toBeFalsy()
    }
    expect(service.requests.map((request) => new URL(request, 'http://x').searchParams.get('source'))).toEqual([
      'jin10,cls-telegraph',
      'user:my-feed',
      'user:*',
      'jin10,user:*',
    ])
    const before = service.requests.length
    for (const source of ['../etc', 'jin10/../x', 'a b', 'jin10,', '?x=1']) {
      const result = await callFeed(service.url, { source })
      expect(result.isError, source).toBe(true)
    }
    expect(service.requests).toHaveLength(before)
  }, 120_000)
  it('经运行器调用：服务答 403，工具报错并带上服务给的原因', async () => {
    const service = await fakeService(403, { message: '用户源接口只允许本机访问' })
    const result = await callFeed(service.url)
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('news service answered 403: 用户源接口只允许本机访问')
  }, 120_000)
  it('服务答 200 但形状不对：试取失败，不回空表', async () => {
    const service = await fakeService(200, { entries: [] })
    const report = await checkPack(stagePack(service.url), { params: { 'news.feed': {} } })
    expect(report.trials).toHaveLength(1)
    expect(report.trials[0]).toContain('运行器 news › news.feed：试取失败')
    expect(report.trials[0]).toContain('unexpected shape')
  }, 120_000)
  it('服务答 200、有条目但全不合格：试取失败，不回空表', async () => {
    const service = await fakeService(200, { items: [{ source: 'jin10', id: '1', title: 'old contract', time: 1 }] })
    const report = await checkPack(stagePack(service.url), { params: { 'news.feed': {} } })
    expect(report.trials[0]).toContain('试取失败')
    expect(report.trials[0]).toContain('none has a title, a time and an id')
  }, 120_000)
  it('丢了几条不合格的：表照给，source.incomplete 写明丢了几条', async () => {
    const fixtureBody = await fixture()
    const service = await fakeService(200, {
      ...fixtureBody,
      items: [...fixtureBody.items, { ...fixtureBody.items[0], cleanTitle: '', title: '' }],
    })
    const result = await callFeed(service.url)
    const table = result.structuredContent as { rows: unknown[]; source: { incomplete?: string } }
    expect(table.rows).toHaveLength(4)
    expect(table.source.incomplete).toBe(
      `1 of 5 items left out: no title, no time or no id; more rows after this page, pass cursor ${fixtureBody.nextCursor}`,
    )
  }, 120_000)
  it('经 MCP 起进程，从新闻服务取到 news.feed 的表', async () => {
    const service = await fakeService(200, await fixture())
    const report = await checkPack(stagePack(service.url), { params: { 'news.feed': {} } })
    expect(report.errors).toEqual([])
    expect(report.trials).toEqual(['运行器 news › news.feed：取到 4 行，11 列'])
    expect(service.requests).toEqual(['/api/feed?limit=200'])
  }, 120_000)
  it('新闻服务答错：试取失败，不回空表', async () => {
    const service = await fakeService(503, { message: 'down' })
    const report = await checkPack(stagePack(service.url), { params: { 'news.feed': {} } })
    expect(report.trials).toHaveLength(1)
    expect(report.trials[0]).toContain('运行器 news › news.feed：试取失败')
  }, 120_000)
})
