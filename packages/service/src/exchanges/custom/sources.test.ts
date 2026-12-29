// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源进 hub（#450 第 2 步）：存了就进清单并通知、取得到表；校验不过、id 被内置数据源占了不存；
// 存进数据目录、重开读回来，坏文件跳过不拦别的；同一个 id 再存是换掉；删了就不在了。不连外网。
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { adapterSet, createScope } from '../../sources.ts'
import { createCustomSources } from './sources.ts'

const clock: ServiceClock = { now: () => 1_000, every: () => () => {} }
const signal = new AbortController().signal

let folder: string | undefined
afterEach(async () => {
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

const config = (id: string, name = 'Indices') => `
id: ${id}
name: ${name}
datasets:
  cn.indices:
    url: https://api.example.com/indices
    response_path: data
    field_map: { code: symbol, title: name, pct: changePercent }
    formats: { symbol: suffix, changePercent: percent }
    rpm: 6000
`

const fetch = (async () =>
  new Response(JSON.stringify({ data: [{ code: '000001.SH', title: 'SSE Composite', pct: 0.5 }] }), {
    headers: { 'content-type': 'application/json' },
  })) as unknown as typeof globalThis.fetch

describe('限速快照（#3002）', () => {
  it('每个数据集一个请求口，rpm 是配置里的；取过一次记一次发出；删了连接就不在了', async () => {
    const custom = createCustomSources({ reserved: ['ashare'], fetch })
    expect(custom.rate()).toEqual([])
    await custom.save(config('my-indices'))
    const scope = createScope(adapterSet([], custom), clock)
    expect(custom.rate()).toMatchObject([
      {
        id: 'my-indices:cn.indices',
        source: 'my-indices',
        upstream: 'Indices',
        datasets: ['cn.indices'],
        rpm: 6000,
        queued: 0,
      },
    ])
    await scope.resolve('my-indices', clock)!.query!('cn.indices', {}, signal)
    expect(custom.rate()[0].minute.sent).toBe(1)
    await custom.remove('my-indices')
    expect(custom.rate()).toEqual([])
  })
})

describe('按配置接的数据源进 hub', () => {
  it('存了就进清单、通知订阅的；能取表，来源写连接的 id；删了就不在了', async () => {
    const custom = createCustomSources({ reserved: ['ashare'], fetch })
    const scope = createScope(adapterSet([], custom), clock)
    let changes = 0
    const stop = scope.sources.subscribe(() => changes++)
    const saved = await custom.save(config('my-indices'))
    expect(saved.ok).toBe(true)
    expect(changes).toBe(1)
    const [info] = scope.sources.list()
    expect(info).toMatchObject({ id: 'my-indices', name: 'Indices', venues: ['XSHG', 'XSHE', 'BJSE'], state: 'ready' })
    expect(info.capabilities.query?.ok).toBe(true)
    expect(info.capabilities.bars?.ok).toBe(false)
    expect(info.datasets?.map((spec) => [spec.id, spec.origin.provider])).toEqual([['cn.indices', 'my-indices']])
    const table = await scope.resolve('my-indices', clock)!.query!('cn.indices', {}, signal)
    expect(table).toMatchObject({ asOf: 1_000, source: { provider: 'my-indices' } })
    expect(table.rows[0]).toMatchObject({ symbol: '000001.XSHG', name: 'SSE Composite', changePercent: 0.5 })
    expect(await custom.remove('my-indices')).toBe(true)
    expect(scope.sources.list()).toEqual([])
    expect(scope.resolve('my-indices', clock)).toBeNull()
    expect(changes).toBe(2)
    stop()
  })

  it('校验不过、id 被内置数据源占了：不存，回问题清单', async () => {
    const custom = createCustomSources({ reserved: ['ashare'] })
    const bad = await custom.save(
      'id: x1\nname: x\ndatasets: { cn.indices: { url: https://a.example, field_map: {} } }',
    )
    expect(bad.ok).toBe(false)
    const taken = await custom.save(config('ashare'))
    expect(taken).toEqual({ ok: false, problems: [{ path: ['id'], code: 'reserved_id', detail: 'ashare' }] })
    expect(custom.list()).toEqual([])
  })

  it('同一个 id 再存是换掉：清单里还是一个，取到的是新的数据源对象', async () => {
    const custom = createCustomSources({ reserved: [], fetch })
    const scope = createScope(adapterSet([], custom), clock)
    await custom.save(config('my-indices'))
    const first = scope.resolve('my-indices', clock)
    await custom.save(config('my-indices', 'Renamed'))
    expect(scope.sources.list().map((info) => info.name)).toEqual(['Renamed'])
    expect(scope.resolve('my-indices', clock)).not.toBe(first)
  })

  it('存进数据目录（原文，留着注释）；重开读回来；坏文件、文件名和 id 对不上的跳过并记日志，不拦别的', async () => {
    folder = await mkdtemp(join(tmpdir(), 'custom-sources-'))
    const first = createCustomSources({ dataDir: folder, reserved: [] })
    const text = `# my comment\n${config('my-indices')}`
    await first.save(text)
    expect(await readdir(join(folder, 'data-sources'))).toEqual(['my-indices.yaml'])
    await writeFile(join(folder, 'data-sources', 'broken.yaml'), 'id: [')
    await writeFile(join(folder, 'data-sources', 'other-name.yaml'), config('mismatch'))
    const logs: string[] = []
    const again = createCustomSources({ dataDir: folder, reserved: [], log: (message) => void logs.push(message) })
    let changes = 0
    again.watch(() => changes++)
    await again.load()
    expect(again.list().map((adapter) => adapter.info().id)).toEqual(['my-indices'])
    expect(again.text('my-indices')).toBe(text)
    expect(logs).toHaveLength(2)
    expect(changes).toBe(1)
    await again.remove('my-indices')
    expect(await readdir(join(folder, 'data-sources'))).toEqual(['broken.yaml', 'other-name.yaml'])
  })

  it('要 token 的连接：没给 token 回 not_configured；给了就带上', async () => {
    const seen: string[] = []
    const capture = (async (_url: string, init: RequestInit) => {
      seen.push((init.headers as Record<string, string>).Authorization ?? '')
      return new Response(JSON.stringify({ data: [] }), { headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof globalThis.fetch
    let token: string | undefined
    const custom = createCustomSources({ reserved: [], fetch: capture, tokenOf: async () => token })
    await custom.save(config('my-indices').replace('datasets:', 'auth: { type: bearer }\ndatasets:'))
    const source = createScope(adapterSet([], custom), clock).resolve('my-indices', clock)!
    await expect(source.query!('cn.indices', {}, signal)).rejects.toMatchObject({ reason: { code: 'not_configured' } })
    token = 'abc'
    await source.query!('cn.indices', {}, signal)
    expect(seen).toEqual(['Bearer abc'])
  })
})
