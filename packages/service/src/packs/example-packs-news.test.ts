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
    const { feedRows } = await load('runner/map.mjs')
    expect(feedRows(await fixture())).toEqual([
      {
        time: 1795777929000,
        source: '同花顺 快讯',
        sourceId: 'ths',
        title: 'ST葫芦娃：获沙库巴曲缬沙坦钠片药品注册证书',
        url: 'https://news.10jqka.com.cn/20261127/c682314331.shtml',
        timeBasis: 'published',
        key: 'ths:5775883',
      },
      {
        time: 1795777875253,
        source: '豆瓣 热门电影',
        sourceId: 'douban',
        title: '电影 假面骑士Zeztz 告别的任务',
        url: 'https://movie.douban.com/subject/38405371',
        timeBasis: 'firstSeen',
        key: 'douban:38405371',
      },
      {
        time: 1795777873709,
        source: '腾讯新闻 综合早报',
        sourceId: 'tencent-hot',
        title: 'MiniMax创始人：加快采用华为和阿里AI芯片，减少对英伟达依赖',
        url: 'https://view.inews.qq.com/a/20261126A0FNMG00',
        timeBasis: 'firstSeen',
        key: 'tencent-hot:20261126A0FNMG00',
      },
      {
        time: 1795777872614,
        source: 'Steam 在线人数',
        sourceId: 'steam',
        // 夹具里这条的 title 比 cleanTitle 多一个空格：用的是 cleanTitle
        title: 'Yu-Gi-Oh! Master Duel',
        url: 'https://store.steampowered.com/app/1449850/YuGiOh_Master_Duel/',
        timeBasis: 'published',
        key: 'steam:https://store.steampowered.com/app/1449850/YuGiOh_Master_Duel/',
      },
    ])
  })
  it('来源给了未来的发布时间：服务按首见时间排，timeBasis 写 firstSeen，不写 published', async () => {
    const { feedRows } = await load('runner/map.mjs')
    const [ths] = (await fixture()).items
    // 在真实条目上改：服务的 feedTs 规则（service.ts 的注释）——晚于首见的发布时间按首见时间算
    const future = { ...ths, pubDate: ths.firstSeenAt + 3_600_000, feedTs: ths.firstSeenAt }
    const [row] = feedRows({ items: [future] })
    expect(row.time).toBe(ths.firstSeenAt)
    expect(row.timeBasis).toBe('firstSeen')
  })
  it('没有 cleanTitle 就退回 title；缺标题或缺时间的丢掉', async () => {
    const { feedRows } = await load('runner/map.mjs')
    const [ths] = (await fixture()).items
    const rows = feedRows({
      items: [
        { ...ths, cleanTitle: undefined, title: 'raw only' },
        { ...ths, cleanTitle: '', title: '' },
        { ...ths, feedTs: null },
      ],
    })
    expect(rows.map((row: { title: string }) => row.title)).toEqual(['raw only'])
  })
  it('时点是最新一条的时间；一条都没有就是现在', async () => {
    const { feedRows, asOfOf } = await load('runner/map.mjs')
    expect(asOfOf(feedRows(await fixture()), 1)).toBe(1795777929000)
    expect(asOfOf([], 42)).toBe(42)
  })
})

describe('新闻样板包的运行器', () => {
  it('经 MCP 起进程，从新闻服务取到 news.feed 的表', async () => {
    const service = await fakeService(200, await fixture())
    const report = await checkPack(stagePack(service.url), { params: { 'news.feed': {} } })
    expect(report.errors).toEqual([])
    expect(report.trials).toEqual(['运行器 news › news.feed：取到 4 行，7 列'])
    expect(service.requests).toEqual(['/api/feed?limit=200'])
  }, 120_000)
  it('新闻服务答错：试取失败，不回空表', async () => {
    const service = await fakeService(503, { message: 'down' })
    const report = await checkPack(stagePack(service.url), { params: { 'news.feed': {} } })
    expect(report.trials).toHaveLength(1)
    expect(report.trials[0]).toContain('运行器 news › news.feed：试取失败')
  }, 120_000)
})
