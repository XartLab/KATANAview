// SPDX-License-Identifier: AGPL-3.0-only
// 新闻样板包：映射用夹具测；运行器经 MCP 真起一个进程，对着测试里起的一台假新闻服务取表。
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
  it('有发布时间的标 published，没有的标 firstSeen；缺标题的丢掉', async () => {
    const { feedRows } = await load('runner/map.mjs')
    expect(feedRows(await fixture())).toEqual([
      {
        time: 1795183260000,
        source: 'jin10',
        title: 'Flash headline with a publish time',
        url: 'https://example.test/flash/1',
        rank: 1,
        timeBasis: 'published',
        key: 'jin10:20261120220100',
      },
      {
        time: 1795183200000,
        source: 'zhihu',
        title: 'Hot-list entry without a publish time',
        url: 'https://example.test/hot/1',
        rank: 5,
        timeBasis: 'firstSeen',
        key: 'zhihu:527454391',
      },
    ])
  })
  it('答的不是预期的形状：没有行', async () => {
    const { feedRows } = await load('runner/map.mjs')
    expect(feedRows(null)).toEqual([])
    expect(feedRows({ items: 'nope' })).toEqual([])
  })
  it('时点是最新一条的时间；一条都没有就是现在', async () => {
    const { feedRows, asOfOf } = await load('runner/map.mjs')
    expect(asOfOf(feedRows(await fixture()), 1)).toBe(1795183260000)
    expect(asOfOf([], 42)).toBe(42)
  })
})

describe('新闻样板包的运行器', () => {
  it('经 MCP 起进程，从新闻服务取到 news.feed 的表', async () => {
    const service = await fakeService(200, await fixture())
    const report = await checkPack(stagePack(service.url), { params: { 'news.feed': {} } })
    expect(report.errors).toEqual([])
    expect(report.trials).toEqual(['运行器 news › news.feed：取到 2 行，7 列'])
    expect(service.requests).toEqual(['/api/feed?limit=200'])
  }, 120_000)
  it('新闻服务答错：试取失败，不回空表', async () => {
    const service = await fakeService(503, { message: 'down' })
    const report = await checkPack(stagePack(service.url), { params: { 'news.feed': {} } })
    expect(report.trials).toHaveLength(1)
    expect(report.trials[0]).toContain('运行器 news › news.feed：试取失败')
  }, 120_000)
})
