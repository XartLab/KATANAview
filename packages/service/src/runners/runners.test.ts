// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetTable } from '@katanaview/market/wire/dataset'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createScope, mergeAdapterSets, systemClock } from '../sources.ts'
import { createDefaultPackRegistry } from '../packs/index.ts'
import type { PackItem } from '../packs/types.ts'
import { runnerDatasets, runnersCategory } from './category.ts'
import { createRunnerHost, sourceIdOf, type RunnerHost } from './host.ts'
import { runnerEntrySchema, type RunnerEntry } from './manifest.ts'
import { PROGRESS_INTERVAL_MS, type Runner, type RunnerEvent } from './runner.ts'
import { sweepDir, trackDir } from './test-sweep.ts'

// 夹具运行器是 Node 写的（官方 MCP SDK 的服务端）：门禁跑的机器不一定装了 Python 与 mcp 包；Python 写的那一个在 python-runner.test.ts，没装就跳过。
const FIXTURES = fileURLToPath(new URL('./fixtures', import.meta.url))
const PACK = 'test'
const MARKETS = ['XSHG']

let dir: string
// 每个用例起真进程；机器忙时（别的 worktree 在跑浏览器）5 秒默认值不够，起步值待定（#2063）。
vi.setConfig({ testTimeout: 30_000 })
let pidFile: string
let untrack: () => void
let host: RunnerHost

const entryOf = (patch: Partial<Record<keyof RunnerEntry, unknown>> = {}): RunnerEntry =>
  runnerEntrySchema.parse({
    id: 'fixture',
    markets: MARKETS,
    command: process.execPath,
    args: ['runner-fixture.mjs', pidFile],
    timeoutMs: 20_000,
    maxTotalMs: 60_000,
    concurrency: 2,
    ...patch,
  })

const load = (patch: Partial<Record<keyof RunnerEntry, unknown>> = {}) =>
  host.load(entryOf(patch), { packId: PACK, packDir: FIXTURES })

const sourceId = (id = 'fixture') => sourceIdOf(PACK, id)
const runnerOf = (id = 'fixture') => {
  const found = host.runners().find((one) => one.source === sourceId(id))
  if (!found) throw new Error('runner not loaded')
  return found.runner
}
/** 等这个任务的进程真的开始干活（发出第一条进度）：握手完成之后杀它才是「运行中崩了」。 */
const started = (runner: Runner, dataset: string): Promise<void> =>
  new Promise((resolve) => {
    const stop = runner.watch((event) => {
      if (event.type === 'progress' && event.dataset === dataset) {
        stop()
        resolve()
      }
    })
  })
const pids = (): number[] => readFileSync(pidFile, 'utf8').split('\n').filter(Boolean).map(Number)
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 15_000
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
/** 经数据源范围走一遍取数（和前端请求同一条路）。 */
const query = (dataset: string, params: Record<string, unknown> = {}, id = 'fixture'): Promise<DatasetTable> => {
  const scope = createScope(host.adapters, systemClock)
  const source = scope.resolve(sourceId(id), systemClock)
  if (!source?.query) throw new Error('not a query source')
  return source.query(dataset, params, new AbortController().signal)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'katana-runners-'))
  pidFile = join(dir, 'pids')
  writeFileSync(pidFile, '')
  untrack = trackDir(dir)
  host = createRunnerHost()
})
afterEach(async () => {
  await host.close()
  sweepDir(dir)
  untrack()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

describe('清单', () => {
  const base = { id: 'a', markets: ['XSHG'], command: 'node', timeoutMs: 1000, maxTotalMs: 5000, concurrency: 1 }
  it('超时与并发必填，没有默认值', () => {
    expect(runnerEntrySchema.safeParse({ id: 'a', command: 'node' }).success).toBe(false)
    expect(runnerEntrySchema.safeParse(base).success).toBe(true)
  })
  it('env 里不许有密钥类名字与 KATANA_ 开头的名字', () => {
    for (const name of ['OKX_API_KEY', 'DB_PASSWORD', 'my_secret', 'GH_TOKEN', 'KATANA_GATEWAY_URL'])
      expect(runnerEntrySchema.safeParse({ ...base, env: { [name]: 'x' } }).success).toBe(false)
    expect(runnerEntrySchema.safeParse({ ...base, env: { LANG: 'C' } }).success).toBe(true)
  })
  it('maxTotalMs 必填且不小于 timeoutMs', () => {
    const { maxTotalMs: _omit, ...without } = base
    expect(runnerEntrySchema.safeParse(without).success).toBe(false)
    expect(runnerEntrySchema.safeParse({ ...base, maxTotalMs: 999 }).success).toBe(false)
  })
  it('缓存键的实体不能同时在不进键的参数里', () => {
    const cacheKey = { entity: 'symbol', ignore: ['symbol'], ttlMs: 1 }
    expect(runnerEntrySchema.safeParse({ ...base, cacheKey }).success).toBe(false)
    expect(runnerEntrySchema.safeParse({ ...base, cacheKey: { ...cacheKey, ignore: ['day'] } }).success).toBe(true)
  })
  it('工作目录跳出扩展目录就拒绝装载', async () => {
    await expect(load({ cwd: '../..' })).rejects.toThrow(/leaves the pack directory/)
  })
})

describe('登记与取数', () => {
  it('列出 tool 登记成数据源与数据集，能 query 到一张带时点与来源的表', async () => {
    await load()
    const scope = createScope(host.adapters, systemClock)
    const [info] = scope.sources.list()
    expect(info).toMatchObject({ id: sourceId(), venues: MARKETS, state: 'ready' })
    expect(info.capabilities.query).toEqual({ ok: true })
    expect(info.datasets?.map((spec) => spec.id)).toEqual(['test.quotes', 'test.slow', 'test.env'])
    expect(info.datasets?.[0]?.fields.map((field) => field.unit)).toEqual([undefined, 'CNY'])

    const table = await query('test.quotes', { symbol: 'ZZZ' })
    expect(table).toMatchObject({
      dataset: 'test.quotes',
      asOf: 1_700_000_000_000,
      availableAt: 1_700_000_001_000,
      source: { provider: 'fixture', fallback: false },
      rows: [
        { symbol: 'ZZZ', price: 1.5 },
        { symbol: 'BBB', price: 2.5 },
      ],
    })
    // 一个调用一个进程：探测一个、取数一个，都已经退出。
    const started = pids()
    expect(started).toHaveLength(2)
    expect(started.some(alive)).toBe(false)
    expect(runnerOf().status('test.quotes')).toMatchObject({ state: 'done', asOf: 1_700_000_000_000, cached: false })
  })

  it('不认识的数据集是 not_found', async () => {
    await load()
    await expect(query('test.nope')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('撤销后数据源从清单里消失，进程不留', async () => {
    const revoke = await load()
    const seen: number[] = []
    host.adapters.watch(() => seen.push(host.adapters.list().length))
    const running = started(runnerOf(), 'test.slow')
    const job = runnerOf().submit('test.slow', { steps: 100, stepMs: 50 })
    await running
    await revoke()
    expect(host.adapters.list()).toEqual([])
    expect(seen).toEqual([0])
    await expect(job.result).rejects.toMatchObject({ code: 'closed' })
    expect(pids().some(alive)).toBe(false)
  })
})

describe('扩展包类别（contributes.runners）', () => {
  const section = (...patches: Array<Record<string, unknown>>) => [
    {
      id: 'fixture',
      markets: MARKETS,
      command: process.execPath,
      args: ['runner-fixture.mjs', pidFile],
      timeoutMs: 20_000,
      maxTotalMs: 60_000,
      concurrency: 1,
      network: ['example.com'],
    },
    ...patches,
  ]
  const unused = () => Promise.reject(new Error('unused'))
  const quiet = { info: () => {}, warn: () => {}, error: () => {} }
  const identity = (update: (items: readonly PackItem[]) => void = () => {}) => ({
    pack: { id: PACK, version: '1', dir: FIXTURES, permissions: { network: [], runner: [] } },
    files: { readText: unused, readBytes: unused, resolve: unused, hash: unused },
    log: quiet,
    signal: new AbortController().signal,
    update,
  })

  it('schema 校验一段清单，needs 列出域名与命令，load 登记项、dispose 撤销', async () => {
    const { files } = identity()
    const category = runnersCategory(host)
    const value = category.schema.parse(section())
    expect(await category.needs?.(value, files)).toEqual({ network: ['example.com'], runner: [process.execPath] })
    const result = await category.load(value, identity())
    expect(result.items).toEqual([
      {
        id: 'fixture',
        data: expect.objectContaining({
          source: sourceId(),
          runner: 'fixture',
        }),
      },
    ])
    expect(
      runnerDatasets(result.items.map((item) => ({ category: 'runners', data: item.data }))).map((one) => [
        one.spec.id,
        one.status.state,
      ]),
    ).toEqual([
      ['test.quotes', 'idle'],
      ['test.slow', 'idle'],
      ['test.env', 'idle'],
    ])
    expect(host.adapters.list()).toHaveLength(1)
    await result.dispose?.()
    expect(host.adapters.list()).toHaveLength(0)
  })

  it('经真实的注册表：装包 → 数据源与数据集出现 → 能 query → 卸载什么都不留', async () => {
    const packDir = join(dir, 'pack')
    mkdirSync(packDir)
    const manifest = {
      id: 'test',
      version: '1.0.0',
      api: '1',
      markets: MARKETS,
      permissions: { network: [], runner: ['node'] },
      contributes: {
        runners: [
          {
            id: 'fixture',
            markets: MARKETS,
            command: 'node',
            args: [join(FIXTURES, 'runner-fixture.mjs'), pidFile],
            timeoutMs: 20_000,
            maxTotalMs: 60_000,
            concurrency: 1,
          },
        ],
      },
    }
    writeFileSync(join(packDir, 'package.json'), JSON.stringify({ name: 'test', version: '1.0.0', katana: manifest }))
    const registry = createDefaultPackRegistry({}, host)
    try {
      await registry.load(packDir)
      expect(registry.items('runners').map((item) => item.id)).toEqual(['fixture'])
      const scope = createScope(host.adapters, systemClock)
      const source = scope.resolve(sourceIdOf('test', 'fixture'), systemClock)
      await expect(source?.query?.('test.quotes', {}, new AbortController().signal)).resolves.toMatchObject({
        dataset: 'test.quotes',
      })
      await registry.unload('test')
      expect(host.adapters.list()).toHaveLength(0)
      expect(registry.items('runners')).toEqual([])
    } finally {
      await registry.dispose()
    }
  })

  it('清单没声明命令就拒绝装载', async () => {
    const packDir = join(dir, 'pack2')
    mkdirSync(packDir)
    const entry = {
      id: 'fixture',
      markets: MARKETS,
      command: 'node',
      timeoutMs: 1000,
      maxTotalMs: 1000,
      concurrency: 1,
    }
    writeFileSync(
      join(packDir, 'package.json'),
      JSON.stringify({
        name: 'p2',
        version: '1.0.0',
        katana: {
          id: 'p2',
          version: '1.0.0',
          api: '1',
          markets: MARKETS,
          permissions: { network: [], runner: [] },
          contributes: { runners: [entry] },
        },
      }),
    )
    const registry = createDefaultPackRegistry({}, host)
    try {
      await expect(registry.load(packDir)).rejects.toThrow()
      expect(host.adapters.list()).toHaveLength(0)
    } finally {
      await registry.dispose()
    }
  })

  it('数据集状态变了就用 update 替换本包的项（崩溃写原因、恢复回完成）', async () => {
    const category = runnersCategory(host)
    const value = category.schema.parse(section())
    const updates: unknown[][] = []
    const context = identity((items) => void updates.push([...items]))
    const { dispose } = await category.load(value, context)
    const statesOf = (items: unknown[]) =>
      runnerDatasets((items as Array<{ data: unknown }>).map((item) => ({ category: 'runners', data: item.data })))
        .filter((one) => one.spec.id === 'test.slow')
        .map((one) => one.status.state)
    const running = started(runnerOf(), 'test.slow')
    const job = runnerOf().submit('test.slow', { steps: 100, stepMs: 50 })
    await running
    process.kill(pids()[1], 'SIGKILL')
    await expect(job.result).rejects.toMatchObject({ code: 'crashed' })
    await expect(query('test.slow', { steps: 1, stepMs: 1 })).resolves.toBeDefined()
    expect(updates.map(statesOf).flat()).toEqual(['running', 'failed', 'running', 'done'])
    await dispose?.()
  })

  it('同一段里运行器编号重复就不合格', () => {
    expect(runnersCategory(host).schema.safeParse(section({ ...section()[0] })).success).toBe(false)
  })

  it('中途装不上：已装的都撤销，不留半个包', async () => {
    const category = runnersCategory(host)
    const value = category.schema.parse(section({ ...section()[0], id: 'escape', cwd: '../..' }))
    await expect(category.load(value, identity())).rejects.toThrow(/leaves the pack directory/)
    expect(host.adapters.list()).toHaveLength(0)
  })

  it('命令起不来：照常登记，项里写明原因', async () => {
    const category = runnersCategory(host)
    const value = category.schema.parse([{ ...section()[0], command: join(dir, 'no-such-command') }])
    const { items } = await category.load(value, identity())
    expect(items[0]?.data).toMatchObject({ datasets: [], failure: expect.stringContaining('did not start') })
  })
})

describe('并进数据源清单', () => {
  it('并集里任何一组变了都通知，两组的数据源都在', async () => {
    const other = createRunnerHost()
    const merged = mergeAdapterSets(host.adapters, other.adapters)
    let heard = 0
    const stop = merged.watch(() => (heard += 1))
    await load()
    await other.load(entryOf({ id: 'second' }), { packId: PACK, packDir: FIXTURES })
    expect(heard).toBe(2)
    expect(merged.list().map((adapter) => adapter.info().id)).toEqual([sourceId(), sourceId('second')])
    stop()
    await other.close()
  })
})

describe('崩溃、超时与恢复', () => {
  it('杀掉运行器：这个数据集写明原因，别的数据集与别的运行器照常，下一次取数恢复', async () => {
    await load()
    const otherPids = join(dir, 'other-pids')
    writeFileSync(otherPids, '')
    await load({ id: 'other', args: ['runner-fixture.mjs', otherPids, 'B'] })

    const running = started(runnerOf(), 'test.slow')
    const job = runnerOf().submit('test.slow', { steps: 100, stepMs: 50 })
    await running
    process.kill(pids()[1], 'SIGKILL')
    await expect(job.result).rejects.toMatchObject({ code: 'crashed' })

    const failed = runnerOf().status('test.slow')
    expect(failed).toMatchObject({ state: 'failed', reason: { code: 'disconnected' } })
    expect(failed.state === 'failed' && failed.reason.text).toMatch(/exited unexpectedly/)
    // 同一个运行器的别的数据集、别的运行器都不受影响。
    await expect(query('test.quotes')).resolves.toMatchObject({ dataset: 'test.quotes' })
    await expect(query('test.quotesB', {}, 'other')).resolves.toMatchObject({ dataset: 'test.quotesB' })
    expect(runnerOf('other').status('test.quotesB')).toMatchObject({ state: 'done' })

    // 重新取：状态回到完成。
    await expect(query('test.slow', { steps: 2, stepMs: 1 })).resolves.toMatchObject({
      rows: [{ step: 1 }, { step: 2 }],
    })
    expect(runnerOf().status('test.slow')).toMatchObject({ state: 'done' })
  })

  it('超时：杀进程，状态写 timeout', async () => {
    await load({ timeoutMs: 2500 })
    const error = await query('test.quotes', { delayMs: 60_000 }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(WireError)
    expect(error).toMatchObject({ code: 'source_error', reason: { code: 'timeout' } })
    expect(runnerOf().status('test.quotes')).toMatchObject({ state: 'failed', reason: { code: 'timeout' } })
    expect(pids().some(alive)).toBe(false)
  })

  it('命令起不来：数据源不可用并写原因，别的运行器照常装载', async () => {
    await load({ id: 'broken', command: join(dir, 'no-such-command') })
    await load()
    const infos = createScope(host.adapters, systemClock).sources.list()
    const broken = infos.find((info) => info.id === sourceId('broken'))
    expect(broken).toMatchObject({
      state: 'unavailable',
      capabilities: { query: { ok: false, reason: { code: 'disconnected' } } },
    })
    await expect(query('test.quotes', {}, 'broken')).rejects.toMatchObject({
      code: 'source_error',
      reason: { code: 'disconnected' },
    })
    await expect(query('test.quotes')).resolves.toMatchObject({ dataset: 'test.quotes' })
  })
})

describe('长任务', () => {
  it('进度事件按序到达，状态是 计算中 → 完成', async () => {
    await load()
    const events: RunnerEvent[] = []
    runnerOf().watch((event) => events.push(event))
    // 步间隔比合并间隔（PROGRESS_INTERVAL_MS）长，每一步都发得出去。
    const job = runnerOf().submit('test.slow', { steps: 3, stepMs: PROGRESS_INTERVAL_MS + 100 })
    const table = await job.result
    expect(table.rows).toHaveLength(3)
    const progress = events
      .filter((event) => event.type === 'progress')
      .map((event) => event.type === 'progress' && event.progress)
    // 最后一条进度紧贴着结果发出时，SDK 可能已经在收到结果时撤掉了进度回调（它按异步分发通知），所以只保证按序、不乱、不丢中间的。
    expect(progress.length).toBeGreaterThanOrEqual(2)
    expect(progress).toEqual(
      [1, 2, 3].slice(0, progress.length).map((step) => ({ progress: step, total: 3, message: `step ${step}` })),
    )
    const states = events
      .filter((event) => event.type === 'status')
      .map((event) => event.type === 'status' && event.status.state)
    expect(states).toEqual(['running', 'done'])
    expect(events.at(-1)).toMatchObject({ type: 'status', status: { state: 'done' } })
  })

  it('进度合并：运行器一秒发几十条，服务只发合并后的几条，最后状态照常完成', async () => {
    await load()
    let count = 0
    runnerOf().watch((event) => {
      if (event.type === 'progress') count += 1
    })
    const began = Date.now()
    const table = await runnerOf().submit('test.slow', { steps: 60, stepMs: 10 }).result
    const elapsed = Date.now() - began
    expect(table.rows).toHaveLength(60)
    // 上限按实际用时算（负载下 60 步可能拖到几秒，不绑墙钟）：每 250 ms 最多一条，再加首条与收尾那条各一。
    expect(count).toBeGreaterThanOrEqual(1)
    expect(count).toBeLessThanOrEqual(Math.floor(elapsed / PROGRESS_INTERVAL_MS) + 2)
    expect(count).toBeLessThan(60)
  })

  it('取消：进程退出，状态写已取消，不留进程', async () => {
    await load()
    const running = started(runnerOf(), 'test.slow')
    const job = runnerOf().submit('test.slow', { steps: 200, stepMs: 50 })
    await running
    const pid = pids()[1]
    expect(alive(pid)).toBe(true)
    expect(runnerOf().cancel(job.id)).toBe(true)
    await expect(job.result).rejects.toMatchObject({ code: 'cancelled' })
    expect(alive(pid)).toBe(false)
    expect(runnerOf().status('test.slow')).toMatchObject({ state: 'failed', reason: { text: 'Cancelled' } })
    expect(runnerOf().cancel(job.id)).toBe(false)
  })

  it('请求方放弃（AbortSignal）等同取消', async () => {
    await load()
    const scope = createScope(host.adapters, systemClock)
    const source = scope.resolve(sourceId(), systemClock)
    const abort = new AbortController()
    const running = started(runnerOf(), 'test.slow')
    const pending = source?.query?.('test.slow', { steps: 200, stepMs: 50 }, abort.signal)
    await running
    abort.abort()
    await expect(pending).rejects.toMatchObject({ reason: { code: 'error' } })
    expect(alive(pids()[1])).toBe(false)
  })

  it('并发上限：多出来的排队，不多起进程', async () => {
    await load({ concurrency: 1 })
    const first = runnerOf().submit('test.slow', { steps: 3, stepMs: 100 })
    const second = runnerOf().submit('test.slow', { steps: 1, stepMs: 1, other: 1 })
    await until(() => pids().length === 2, 'the first job process')
    // 第一个还没完，第二个还没起进程。
    expect(pids()).toHaveLength(2)
    await first.result
    await second.result
    expect(pids()).toHaveLength(3)
  })
})

describe('缓存', () => {
  const cacheKey = { entity: 'symbol', ignore: ['delayMs'], ttlMs: 60_000 }

  it('命中时不再起进程；键里没有的参数不影响命中；asOf 不同是另一条', async () => {
    await load({ cacheKey })
    await query('test.quotes', { symbol: 'AAA' })
    expect(pids()).toHaveLength(2)
    const hit = await query('test.quotes', { symbol: 'AAA', delayMs: 1 })
    expect(hit.rows[0]).toMatchObject({ symbol: 'AAA' })
    expect(pids()).toHaveLength(2)
    expect(runnerOf().status('test.quotes')).toMatchObject({ state: 'done', cached: true })
    // 实体不同、asOf 不同都是另一条。
    await query('test.quotes', { symbol: 'CCC' })
    expect(pids()).toHaveLength(3)
    await query('test.quotes', { symbol: 'AAA', asOf: 1 })
    expect(pids()).toHaveLength(4)
    await query('test.quotes', { symbol: 'AAA', asOf: 1 })
    expect(pids()).toHaveLength(4)
  })

  it('取最新的结果过了 ttl 就重取；失败不进缓存', async () => {
    const real = Date.now
    let at = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => at)
    try {
      await load({ cacheKey: { ...cacheKey, ttlMs: 5000 } })
      await query('test.quotes', { symbol: 'AAA' })
      at += 4999
      await query('test.quotes', { symbol: 'AAA' })
      expect(pids()).toHaveLength(2)
      at += 1
      await query('test.quotes', { symbol: 'AAA' })
      expect(pids()).toHaveLength(3)
    } finally {
      vi.spyOn(Date, 'now').mockImplementation(real)
    }
  })

  it('最后一人取消后立即重取，旧任务退出不能清掉新任务；后来的人仍能共享结果', async () => {
    await load({ cacheKey: { ...cacheKey, ignore: ['stepMs'] }, concurrency: 1 })
    const runner = runnerOf()
    const running = started(runner, 'test.slow')
    const old = runner.submit('test.slow', { steps: 3, stepMs: 100 })
    await running
    old.cancel()
    const params = { steps: 3, stepMs: 1 }
    const next = runner.submit('test.slow', params)
    await expect(old.result).rejects.toMatchObject({ code: 'cancelled' })
    expect(next.id).not.toBe(old.id)
    expect(runner.status('test.slow')).toMatchObject({ state: 'running' })
    const shared = runner.submit('test.slow', params)
    expect(shared.id).toBe(next.id)
    next.cancel()
    expect((await shared.result).rows).toHaveLength(3)
    expect(runner.status('test.slow')).toMatchObject({ state: 'done', cached: false })
    await runner.submit('test.slow', params).result
    expect(runner.status('test.slow')).toMatchObject({ state: 'done', cached: true })
  })

  it('强制取消后立即重取，同参数请求不继承上次的取消', async () => {
    await load({ cacheKey })
    const runner = runnerOf()
    const params = { symbol: 'AAA' }
    const old = runner.submit('test.quotes', params)
    expect(runner.cancel(old.id)).toBe(true)
    const next = runner.submit('test.quotes', params)
    await expect(old.result).rejects.toMatchObject({ code: 'cancelled' })
    expect((await next.result).rows[0]).toMatchObject({ symbol: 'AAA' })
    expect(runner.status('test.quotes')).toMatchObject({ state: 'done', cached: false })
  })

  it('同一份请求正在跑就共用一个进程；等的人都放弃才取消', async () => {
    await load({ cacheKey: { ttlMs: 60_000 } })
    const params = { steps: 200, stepMs: 50 }
    const running = started(runnerOf(), 'test.slow')
    const a = runnerOf().submit('test.slow', params)
    const b = runnerOf().submit('test.slow', params)
    await running
    expect(pids()).toHaveLength(2)
    a.cancel()
    expect(alive(pids()[1])).toBe(true)
    b.cancel()
    await expect(b.result).rejects.toMatchObject({ code: 'cancelled' })
    expect(alive(pids()[1])).toBe(false)
  })
})

describe('隔离', () => {
  it('运行器的环境里没有服务的密钥、令牌与网关地址', async () => {
    const secrets = {
      KATANA_GATEWAY_URL: 'http://127.0.0.1:1',
      KATANA_SERVICE_TOKEN: 'service-token',
      KATANA_VAULT_MASTER: 'master',
      OKX_API_KEY: 'okx-key',
      ANTHROPIC_API_KEY: 'sk-ant',
      GH_TOKEN: 'ghp',
    }
    for (const [name, value] of Object.entries(secrets)) vi.stubEnv(name, value)
    await load({ env: { FROM_MANIFEST: '1' } })
    const names = (await query('test.env')).rows.map((row) => row.name)
    for (const name of Object.keys(secrets)) expect(names).not.toContain(name)
    // 白名单与清单里写的都在，说明测的是真的环境而不是空的。
    expect(names).toContain('PATH')
    expect(names).toContain('FROM_MANIFEST')
  })
})

// Python 写的夹具（官方 mcp Python SDK 的 MCPServer，几行）：证明约定不挑语言。机器上没有 Python 或没装 mcp 包就跳过（那种机器上只有上面 Node 的夹具在验）。
const hasPython = spawnSync('python3', ['-c', 'import mcp.server.mcpserver'], { stdio: 'ignore' }).status === 0

describe.skipIf(!hasPython)('Python 运行器', () => {
  it('Python 写的运行器交出一张表，进度事件到达', async () => {
    await host.load(entryOf({ id: 'py', command: 'python3', args: ['runner_fixture.py'] }), {
      packId: PACK,
      packDir: FIXTURES,
    })
    const runner = runnerOf('py')
    expect(runner.datasets().map((spec) => spec.id)).toEqual(['test.table'])
    const progress: number[] = []
    runner.watch((event) => {
      if (event.type === 'progress') progress.push(event.progress.progress)
    })
    const table = await query('test.table', { steps: 3 }, 'py')
    expect(table).toMatchObject({
      dataset: 'test.table',
      asOf: 1_700_000_000_000,
      rows: [
        { code: 'X', score: 1.5 },
        { code: 'Y', score: 2.5 },
      ],
    })
    expect(progress.length).toBeGreaterThanOrEqual(1)
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
  }, 30_000)
})
