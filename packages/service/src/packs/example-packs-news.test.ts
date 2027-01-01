// SPDX-License-Identifier: AGPL-3.0-only
// 新闻包：映射用夹具测；运行器经 MCP 真起一个进程，对着测试里起的假新闻服务取表。
// 夹具是 scripts/record-news-fixtures.mjs 在 newsnow 真服务（2233admin/newsnow 提交 eba18ff，node-server 构建）上录下的响应
// （e2e/fixtures/news/before.json、after.json，文件头写着提交号与录制时间；标注是写进库的，不是模型的输出）。
// 旧的单页夹具（06acca5）不再用：它没有 align、tags，契约已变。
import { listenHttp } from '../listen-http.ts'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio'
import { datasetsOf } from '../runners/table.ts'
import { loadNewsTape, startFakeNewsnow, type NewsPhase, type RecordedEntry } from '../dev/fake-newsnow.ts'
import { checkPack } from './author.ts'

const NEWS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'example-packs', 'news')
const load = async (name: string) => (await import(join(NEWS, name))) as Record<string, any>
const sortedQuery = (query: Record<string, string>) =>
  Object.fromEntries(Object.entries(query).sort(([a], [b]) => (a < b ? -1 : 1)))
/** 录下的一条响应；找不到就让测试红（不是静默地用 undefined）。 */
function recorded(path: string, query: Record<string, string> = {}, phase: NewsPhase = 'before'): RecordedEntry {
  const want = JSON.stringify(sortedQuery(query))
  const found = loadNewsTape(phase).entries.find((entry) => entry.path === path && JSON.stringify(entry.query) === want)
  if (!found) throw new Error(`夹具里没有 ${path} ${want}`)
  return found
}
const SYMBOL = '605990.XSHG'
/** checkPack 试取每个数据集用的参数：都是录过的请求。 */
const TRIAL_PARAMS = {
  'news.feed': { category: 'finance,财经' },
  'news.days': { market: 'cn', symbol: '605990.XSHG', tradeDateFrom: '2026-06-01', tradeDateTo: '2026-11-27' },
  'news.themes': { market: 'cn', tradeDate: '2026-11-26' },
  'news.meta': {},
}
const trialOf = (report: { trials: string[] }, id: string) =>
  report.trials.find((trial) => trial.includes(`› ${id}：`)) ?? ''
const DEFAULT_FEED = { category: 'finance,财经', limit: '200' }
const DAY = (tradeDate: string) => ({ symbol: SYMBOL, market: 'cn', tradeDate, limit: '200' })
const recordedBody = (path: string, query: Record<string, string> = {}, phase: NewsPhase = 'before') =>
  recorded(path, query, phase).response as Record<string, any>
/** 单页夹具：录下的默认时间流的前 4 条，加一个按 newsnow 的 encodeCursor 编出的游标（最后一条）。 */
const fixture = async () => {
  const page = recordedBody('/api/feed', DEFAULT_FEED)
  const items = page.items.slice(0, 4)
  const last = items.at(-1)
  return {
    ...page,
    items,
    nextCursor: Buffer.from(JSON.stringify([last.feedTs, last.sourceId, last.itemId])).toString('base64url'),
  }
}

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
  await listenHttp(server)
  cleanup.push(() => server.close())
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests }
}

/** 一台收了请求就不答的服务（测超时）。 */
async function silentService(): Promise<string> {
  const server: Server = createServer(() => {})
  await listenHttp(server)
  cleanup.push(() => {
    server.closeAllConnections()
    server.close()
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/**
 * 直接用 MCP 客户端起运行器调一次 feed，拿原始的 structuredContent（checkPack 只给「取到几行」，看不到 source 里写了什么）。
 * 默认钉死现代（2026-07-28）：serveStdio 的现代路必须真被 SDK 客户端走过，不是只靠老 initialize 连上；
 * 传 'legacy' 走 2025-11-25 的 initialize，证明同一个 server.mjs 两代都答得上。
 */
async function openRunner(url: string, era: 'modern' | 'legacy' = 'modern') {
  const client = new Client(
    { name: 'news-pack-test', version: '0' },
    era === 'modern' ? { capabilities: {}, versionNegotiation: { mode: { pin: '2026-07-28' } } } : { capabilities: {} },
  )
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
  it('按 FeedItemView 取字段：标题用 cleanTitle；feedTs 等于发布时间的标 published；key 是 groupId', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    const page = recordedBody('/api/feed', DAY('2026-11-23'))
    const [row] = parseFeed(page, { market: 'cn' }).rows
    const [item] = page.items
    expect(row).toMatchObject({
      time: item.feedTs,
      firstSeenAt: item.firstSeenAt,
      source: item.sourceName,
      sourceId: item.sourceId,
      title: item.cleanTitle,
      url: item.url,
      timeBasis: 'published',
      seq: item.seq,
      groupId: item.groupId,
      key: String(item.groupId),
    })
  })
  it('金样例 11-24（日线上点那一天）：4 行，3 行标过、1 行没标；列都是服务给的值', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    const { rows } = parseFeed(recordedBody('/api/feed', DAY('2026-11-24')), { market: 'cn' })
    expect(rows).toHaveLength(4)
    expect(rows.map((row: { tagged: boolean }) => row.tagged).sort()).toEqual([false, true, true, true])
    const [untagged] = rows.filter((row: { tagged: boolean }) => !row.tagged)
    // 没标：四个标注列都是 null（不是空串，不是 neutral），themes 也是 null
    expect(untagged).toMatchObject({ impact: null, direction: null, gist: null, themes: null, tagged: false })
    const announcements = rows.filter((row: { impact: string | null }) => row.impact === '公告')
    expect(announcements).toHaveLength(2)
    for (const row of rows)
      expect(row).toMatchObject({ symbols: SYMBOL, market: 'cn', tradeDate: '2026-11-24', session: 'open' })
    // themes：[] 写空串（模型给了但没有），不是 null
    expect(rows.find((row: { impact: string | null }) => row.impact === '市场情绪').themes).toBe('')
  })
  it('金样例 11-25：11-24 15:40 发的新闻，对齐到 11-25，时段盘后', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    const { rows } = parseFeed(recordedBody('/api/feed', DAY('2026-11-25')), { market: 'cn' })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      tradeDate: '2026-11-25',
      session: 'post',
      impact: '行业与题材',
      direction: 'neutral',
    })
    expect(new Date(rows[0].time).toISOString()).toBe('2026-11-24T07:40:00.000Z')
  })
  it('两个来源报道同一件事：sourcesCount 是 2，memberSources 只写另一个来源的名字，不含自己', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    const { rows } = parseFeed(recordedBody('/api/feed', DAY('2026-11-23')), { market: 'cn' })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      sourcesCount: 2,
      source: '同花顺 快讯',
      memberSources: '金十数据',
      impact: '公告',
      direction: 'positive',
      tagged: true,
      themes: '增持',
    })
  })
  it('market 列：参数带了就用它；没带、align 正好一项就用那一项；多于一项是 null。tradeDate、session 按那个市场取 align', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    const [item] = recordedBody('/api/feed', DAY('2026-11-24')).items
    const us = { market: 'us', tradeDate: '2026-11-24', session: 'post' }
    const two = { ...item, align: [...item.align, us] }
    // 没带 market、两项 align：不猜
    expect(parseFeed({ items: [two] }).rows[0]).toMatchObject({ market: null, tradeDate: null, session: null })
    // 带了 market：按它取，不是取第一项（align 取错市场会让这一条红）
    expect(parseFeed({ items: [two] }, { market: 'us' }).rows[0]).toMatchObject({
      market: 'us',
      tradeDate: '2026-11-24',
      session: 'post',
    })
    expect(parseFeed({ items: [two] }, { market: 'cn' }).rows[0]).toMatchObject({ market: 'cn', session: 'open' })
    // 没带 market、一项 align：用那一项
    expect(parseFeed({ items: [item] }).rows[0]).toMatchObject({
      market: 'cn',
      tradeDate: '2026-11-24',
      session: 'open',
    })
    // 带了 market 但这一条没对齐到它：market 列仍是参数，交易日与时段是 null
    expect(parseFeed({ items: [item] }, { market: 'crypto' }).rows[0]).toMatchObject({
      market: 'crypto',
      tradeDate: null,
      session: null,
    })
  })
  it('nextCursor 只放在最后一行，其余行是 null', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    const page = await fixture()
    const { rows } = parseFeed(page)
    expect(rows.map((row: { nextCursor: string | null }) => row.nextCursor)).toEqual([
      null,
      null,
      null,
      page.nextCursor,
    ])
  })
  it('服务缺 tags 或 align（比 eba18ff 旧的服务）：抛错，不把全部条目当成「没标」', async () => {
    const { parseFeed } = await load('runner/map.mjs')
    const [item] = (await fixture()).items
    const { tags: _tags, ...withoutTags } = item
    const { align: _align, ...withoutAlign } = item
    expect(() => parseFeed({ items: [withoutTags] })).toThrow('older than newsnow eba18ff')
    expect(() => parseFeed({ items: [withoutAlign] })).toThrow('older than newsnow eba18ff')
  })
  it('days：一天展开成一行 total、每种影响类型一行、每种方向一行、一行 untagged（为 0 也写）', async () => {
    const { parseDays } = await load('runner/map.mjs')
    const page = recordedBody('/api/feed/days', {
      market: 'cn',
      symbol: SYMBOL,
      tradeDateFrom: '2026-06-01',
      tradeDateTo: '2026-11-27',
    })
    const { rows } = parseDays(page)
    const of = (tradeDate: string) =>
      rows
        .filter((row: { tradeDate: string }) => row.tradeDate === tradeDate)
        .map((row: { key: string; count: number }) => [row.key, row.count])
    expect(of('2026-11-24')).toEqual([
      ['2026-11-24|total|', 4],
      ['2026-11-24|impact|公告', 2],
      ['2026-11-24|impact|市场情绪', 1],
      ['2026-11-24|direction|positive', 2],
      ['2026-11-24|direction|negative', 1],
      ['2026-11-24|untagged|', 1],
    ])
    // 全标过的那天 untagged 也写一行，值是 0
    expect(of('2026-11-23')).toContainEqual(['2026-11-23|untagged|', 0])
    expect(rows.map((row: { tradeDate: string }) => row.tradeDate)).toEqual(
      rows.map((row: { tradeDate: string }) => row.tradeDate).sort(),
    )
    // 与同一天的 /api/feed 条数一致（服务的口径，规格补充验收）
    for (const tradeDate of ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26']) {
      const total = rows.find((row: { key: string }) => row.key === `${tradeDate}|total|`).count
      expect(recordedBody('/api/feed', DAY(tradeDate)).items).toHaveLength(total)
    }
    expect(() => parseDays({})).toThrow('days is not an array')
  })
  it('meta：一个（市场，影响类型）一行，order 是表里的序号，tagging 是模型配没配', async () => {
    const { parseMeta } = await load('runner/map.mjs')
    const { rows } = parseMeta(recordedBody('/api/feed/meta'))
    const cn = rows.filter((row: { market: string }) => row.market === 'cn')
    expect(cn.map((row: { impact: string; order: number }) => [row.order, row.impact])).toEqual([
      [0, '公告'],
      [1, '政策与监管'],
      [2, '行业与题材'],
      [3, '公司经营'],
      [4, '外盘与宏观'],
      [5, '市场情绪'],
      [6, '其他'],
    ])
    expect(rows.filter((row: { market: string }) => row.market === 'us')).toHaveLength(8)
    expect(new Set(rows.map((row: { tagging: boolean }) => row.tagging))).toEqual(new Set([false]))
    expect(parseMeta({ ...recordedBody('/api/feed/meta'), tagging: { configured: true } }).rows[0].tagging).toBe(true)
  })
  it('themes：一组新闻有几个题材就拆几行；题材是 null 或 [] 的出一行，theme 是 null', async () => {
    const { themeRows } = await load('runner/map.mjs')
    const rows = themeRows(
      recordedBody('/api/feed', { market: 'cn', tradeDate: '2026-11-26', limit: '200' }).items,
      'cn',
    )
    const counts = (theme: string | null) => rows.filter((row: { theme: string | null }) => row.theme === theme).length
    expect({ 白酒: counts('白酒'), AI: counts('AI'), none: counts(null) }).toEqual({ 白酒: 2, AI: 1, none: 2 })
    // 同一组有两个题材：两行，key 带题材
    const item = recordedBody('/api/feed', DAY('2026-11-24')).items.find((one: { tags: unknown }) => one.tags !== null)
    const two = themeRows([{ ...item, tags: { ...item.tags, themes: ['白酒', 'AI'] } }], 'cn')
    expect(two.map((row: { key: string }) => row.key)).toEqual([`${item.groupId}|白酒`, `${item.groupId}|AI`])
    expect(two[0]).toMatchObject({ groupId: item.groupId, session: 'open', impact: item.tags.impact })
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
    const page = await fixture()
    expect(asOfOf(parseFeed(page).rows, 1)).toBe(Math.max(...page.items.map((item: { feedTs: number }) => item.feedTs)))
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
    await listenHttp(closed)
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
    expect(first.rows.map((row) => [row.key, row.seq, row.groupId, row.sourcesCount])).toEqual(
      body.items.map((item: Record<string, number>) => [
        String(item.groupId),
        item.seq,
        item.groupId,
        item.sourcesCount,
      ]),
    )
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
    const report = await checkPack(stagePack(service.url), { params: TRIAL_PARAMS })
    expect(trialOf(report, 'news.feed')).toContain('运行器 news › news.feed：试取失败')
    expect(trialOf(report, 'news.feed')).toContain('unexpected shape')
  }, 120_000)
  it('服务答 200、有条目但全不合格：试取失败，不回空表', async () => {
    const service = await fakeService(200, { items: [{ source: 'jin10', id: '1', title: 'old contract', time: 1 }] })
    const report = await checkPack(stagePack(service.url), { params: TRIAL_PARAMS })
    expect(trialOf(report, 'news.feed')).toContain('试取失败')
    expect(trialOf(report, 'news.feed')).toContain('none has a title, a time and an id')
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
  it('经 MCP 起进程，对着录下的真服务响应取到四张表；假服务收到的请求都录过', async () => {
    const { FIELDS } = await load('runner/map.mjs')
    const fake = await startFakeNewsnow()
    cleanup.push(() => void fake.close())
    const report = await checkPack(stagePack(fake.url), { params: TRIAL_PARAMS })
    expect(report.errors).toEqual([])
    expect(report.trials).toHaveLength(4)
    expect(trialOf(report, 'news.feed')).toBe(`运行器 news › news.feed：取到 60 行，${FIELDS.length} 列`)
    for (const id of ['news.days', 'news.themes', 'news.meta']) expect(trialOf(report, id)).toContain('取到')
    expect(fake.received.filter((request) => !request.recorded)).toEqual([])
    // feed 默认一页 200 条；themes 带 market 与交易日、不带别的
    expect(fake.received.map((request) => [request.path, request.query.limit])).toContainEqual(['/api/feed', '200'])
  }, 120_000)
  it('feed 的新参数原样进查询串：market、交易日、impact、direction、theme、category（含中文）、q', async () => {
    const service = await fakeService(200, await fixture())
    const args = {
      market: 'cn',
      tradeDate: '2026-11-24',
      tradeDateFrom: '2026-11-01',
      tradeDateTo: '2026-11-30',
      impact: '公告,政策与监管',
      direction: 'positive,neutral',
      theme: '白酒,AI 芯片',
      category: 'finance,财经',
      q: '增持 回购',
      symbol: SYMBOL,
    }
    expect((await callFeed(service.url, args)).isError).toBeFalsy()
    expect(Object.fromEntries(new URL(service.requests[0], 'http://x').searchParams)).toEqual({ limit: '200', ...args })
  }, 120_000)
  it('feed 的新参数不合格式的被拒、服务收不到请求', async () => {
    const service = await fakeService(200, await fixture())
    const { KEYWORDS_MAX, KEYWORD_LENGTH_MAX, ITEM_LENGTH_MAX } = await load('runner/client.mjs')
    const bad: Record<string, unknown>[] = [
      { market: 'hk' },
      { tradeDate: '2026-1-5' },
      { tradeDateFrom: '20261105' },
      { tradeDateTo: '2026-11-05T00:00' },
      { impact: 'a\nb' },
      { impact: 'x'.repeat(513) },
      { impact: 'ok,' + 'y'.repeat(ITEM_LENGTH_MAX + 1) },
      { theme: '\u0000' },
      { direction: 'bull' },
      { direction: 'positive,bear' },
      { direction: 'Positive' },
      { category: 'a b' },
      { category: '../x' },
      { q: Array.from({ length: KEYWORDS_MAX + 1 }, (_, index) => `w${index}`).join(' ') },
      { q: 'z'.repeat(KEYWORD_LENGTH_MAX + 1) },
      { q: `${'a'.repeat(60)} ${'b'.repeat(60)}` },
    ]
    for (const args of bad) expect((await callFeed(service.url, args)).isError, JSON.stringify(args)).toBe(true)
    expect(service.requests).toEqual([])
    // 边界上的放行：5 个词、64 字的词
    expect((await callFeed(service.url, { q: 'a b c d e' })).isError).toBeFalsy()
    expect((await callFeed(service.url, { q: 'z'.repeat(KEYWORD_LENGTH_MAX) })).isError).toBeFalsy()
  }, 120_000)
  it('上限与服务一致：录制时从 newsnow 源码里读到的 MAX_LIMIT、MAX_KEYWORDS、MAX_KEYWORD_LENGTH、MAX_ITEM_LENGTH', async () => {
    const { LIMIT_MAX, KEYWORDS_MAX, KEYWORD_LENGTH_MAX, ITEM_LENGTH_MAX } = await load('runner/client.mjs')
    const fake = await startFakeNewsnow()
    cleanup.push(() => void fake.close())
    expect(fake.constants()).toMatchObject({
      MAX_LIMIT: LIMIT_MAX,
      MAX_KEYWORDS: KEYWORDS_MAX,
      MAX_KEYWORD_LENGTH: KEYWORD_LENGTH_MAX,
      MAX_ITEM_LENGTH: ITEM_LENGTH_MAX,
    })
  })
  it('登记出四个数据集：news.feed 与 news.themes 是 event，news.days 与 news.meta 是 table；前三个每 60 秒刷新', async () => {
    const client = await openRunner('http://127.0.0.1:3000')
    // 默认钉死现代版：确实用 server/discover 谈成了 2026-07-28，而不是悄悄退回老握手
    expect(client.getProtocolEra()).toBe('modern')
    expect(client.getNegotiatedProtocolVersion()).toBe('2026-07-28')
    const { tools } = await client.listTools()
    const found = datasetsOf('news', 'news', tools).map((dataset) => [
      dataset.spec.id,
      dataset.spec.shape,
      dataset.spec.refresh,
    ])
    expect(found).toEqual([
      ['news.feed', 'event', { kind: 'interval', seconds: 60 }],
      ['news.days', 'table', { kind: 'interval', seconds: 60 }],
      ['news.themes', 'event', { kind: 'interval', seconds: 60 }],
      ['news.meta', 'table', { kind: 'once' }],
    ])
    const feed = datasetsOf('news', 'news', tools)[0].spec.fields
    // 几行的来源数加起来没有意义：角色是 label，不是 value（不变量「能不能相加」）
    expect(feed.find((field) => field.name === 'sourcesCount')?.role).toBe('label')
  }, 120_000)
  it('老客户端（2025-11-25 initialize）连同一个运行器：era 是 legacy，四个数据集照样列得出', async () => {
    const client = await openRunner('http://127.0.0.1:3000', 'legacy')
    expect(client.getProtocolEra()).toBe('legacy')
    expect(client.getNegotiatedProtocolVersion()).toBe('2025-11-25')
    const { tools } = await client.listTools()
    expect(datasetsOf('news', 'news', tools).map((dataset) => dataset.spec.id)).toEqual([
      'news.feed',
      'news.days',
      'news.themes',
      'news.meta',
    ])
  }, 120_000)
  it('days：参数进查询串，返回长表；区间缺了、市场不对被拒', async () => {
    const fake = await startFakeNewsnow()
    cleanup.push(() => void fake.close())
    const args = { market: 'cn', symbol: SYMBOL, tradeDateFrom: '2026-06-01', tradeDateTo: '2026-11-27' }
    const result = await (await openRunner(fake.url)).callTool({ name: 'days', arguments: args })
    expect(result.isError).toBeFalsy()
    const rows = (result.structuredContent as { rows: { key: string; count: number }[] }).rows
    expect(rows.find((row) => row.key === '2026-11-24|total|')?.count).toBe(4)
    expect(fake.received[0]).toMatchObject({ path: '/api/feed/days', query: args })
    for (const bad of [
      { market: 'cn', symbol: SYMBOL },
      { ...args, market: 'hk' },
      { ...args, tradeDateFrom: 'x' },
    ])
      expect((await (await openRunner(fake.url)).callTool({ name: 'days', arguments: bad })).isError).toBe(true)
    expect(fake.received).toHaveLength(1)
  }, 120_000)
  it('themes：一个交易日的新闻按题材拆行，带 market 与交易日；题材是 null 的也有一行', async () => {
    const fake = await startFakeNewsnow()
    cleanup.push(() => void fake.close())
    const result = await (
      await openRunner(fake.url)
    ).callTool({
      name: 'themes',
      arguments: { market: 'cn', tradeDate: '2026-11-26' },
    })
    expect(result.isError).toBeFalsy()
    const table = result.structuredContent as { rows: { theme: string | null }[]; source: { incomplete?: string } }
    const count = (theme: string | null) => table.rows.filter((row) => row.theme === theme).length
    expect({ 白酒: count('白酒'), AI: count('AI'), none: count(null) }).toEqual({ 白酒: 2, AI: 1, none: 2 })
    expect(table.source.incomplete).toBeUndefined()
    expect(fake.received[0].query).toEqual({ limit: '200', market: 'cn', tradeDate: '2026-11-26' })
  }, 120_000)
  it('themes 翻满 10 页还没到底：source.incomplete 写「另有约 N 条没取」，N 是同参数 days 的条数减去已取的', async () => {
    const page = await fixture()
    const requests: string[] = []
    const server: Server = createServer((request, response) => {
      requests.push(request.url ?? '')
      response.writeHead(200, { 'content-type': 'application/json' })
      if (request.url?.startsWith('/api/feed/days'))
        response.end(
          JSON.stringify({
            days: [{ tradeDate: '2026-11-26', count: 2_345, byImpact: {}, byDirection: {}, untagged: 2_345 }],
            now: 1,
          }),
        )
      else response.end(JSON.stringify({ ...page, items: page.items.slice(0, 2) }))
    })
    await listenHttp(server)
    cleanup.push(() => server.close())
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const result = await (
      await openRunner(url)
    ).callTool({ name: 'themes', arguments: { market: 'cn', tradeDate: '2026-11-26' } })
    expect(result.isError).toBeFalsy()
    const feedRequests = requests.filter((one) => one.startsWith('/api/feed?'))
    expect(feedRequests).toHaveLength(10)
    // 翻页带的是上一页给的游标
    expect(new URL(feedRequests[1], 'http://x').searchParams.get('cursor')).toBe(page.nextCursor)
    const incomplete = (result.structuredContent as { source: { incomplete?: string } }).source.incomplete
    // 10 页 × 2 条 = 20 条已取；2345 - 20
    expect(incomplete).toBe('另有约 2325 条没取')
  }, 120_000)
  it('新闻服务答错：试取失败，不回空表', async () => {
    const service = await fakeService(503, { message: 'down' })
    const report = await checkPack(stagePack(service.url), { params: TRIAL_PARAMS })
    expect(report.trials).toHaveLength(4)
    expect(trialOf(report, 'news.feed')).toContain('运行器 news › news.feed：试取失败')
  }, 120_000)
})
